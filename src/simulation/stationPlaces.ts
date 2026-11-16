import {
  STABLING_ROLES,
  STATION_ROLES,
  type MapState,
  type Point,
  type Station,
  type StationComplex,
  type StationRole,
  type StationSection,
  type TrackRange,
} from "./model";
import { analyzeLine, sampleTrack } from "./geometry";
import { getUsableStablingSpans } from "./stabling";
import { yardPoint } from "./yard";
import { findYardPath } from "./directedPath";
import { assertStationCanBeDeleted } from "./guards";

/** 停車場の表示色。地図の色面と一覧の印で同じ区別を使う。 */
export const PLACE_COLORS: Record<StationRole, string> = {
  platform: "#d99a20", stabling: "#278b70", headshunt: "#3a74b5", workshop: "#9b5dba",
  maintenance: "#b57838", "signal-box": "#5d7f8c", unknown: "#93908a",
};
/** 停車範囲の算出に使う寸法。他停車場との間隔と、停車場として成立する最短長。 */
const CLEARANCE_M = 5, MINIMUM_SPAN_M = 20;

export type StationInput = Omit<Station, "id" | "position" | "sections"> & {
  id?: string;
  position?: Point;
  /** 停車区間。IDは登録時に振るため、入力では範囲だけを渡す。 */
  sections: TrackRange[];
};

/** 停車区間のうち実際に止められる範囲。保存しない算出結果である。 */
export interface UsableSpan {
  sectionId: string;
  trackId: string;
  startM: number;
  endM: number;
  startPosition: Point;
  endPosition: Point;
}
/** 停車場の分割先。 */
export interface SplitPart { id?: string; name: string; role: StationRole; sections: TrackRange[] }

export type StationPlaceCommand =
  | { type: "stationComplex.create"; id?: string; name: string }
  | { type: "stationComplex.rename"; complexId: string; name: string }
  | { type: "stationComplex.delete"; complexId: string }
  | { type: "station.register"; station: StationInput }
  | { type: "station.setRole"; stationId: string; role: StationRole }
  | { type: "station.setComplex"; stationId: string; complexId?: string }
  | { type: "station.split"; stationId: string; parts: SplitPart[] };

const overlap = (a: TrackRange, b: TrackRange) => a.trackId === b.trackId && Math.min(a.endM, b.endM) - Math.max(a.startM, b.startM) > 0.001;
const cleanName = (name: string) => { if (typeof name !== "string" || !name.trim() || name.trim().length > 60) throw new Error("名称は1〜60文字です"); return name.trim(); };

function editable(state: MapState): void {
  if (state.yard?.cuts.length || state.vehiclePlacements.length || state.operatingTrains.some((t) => t.state !== "completed") || Object.values(state.operationExecutions).some((e) => !["completed", "cancelled"].includes(e.status))) throw new Error("車両配置・運転を解除してから停車場を編集してください");
}
function requireStation(state: MapState, id: string): Station { const station = state.stations.find((s) => s.id === id); if (!station) throw new Error("停車場がありません"); return station; }
function requireComplex(state: MapState, id: string): StationComplex { const group = state.stationComplexes.find((g) => g.id === id); if (!group) throw new Error("駅グループがありません"); return group; }
function checkRange(state: MapState, range: TrackRange): void {
  const track = state.tracks.find((t) => t.id === range?.trackId);
  if (!track || !Number.isFinite(range.startM) || !Number.isFinite(range.endM) || range.startM < 0 || range.endM <= range.startM || range.endM > analyzeLine(sampleTrack(track)).lengthM + 0.001) throw new Error("線路区間が不正です");
}
function covered(range: TrackRange, ranges: TrackRange[]): boolean {
  let cursor = range.startM;
  for (const part of ranges.filter((r) => r.trackId === range.trackId).sort((a, b) => a.startM - b.startM)) {
    if (part.endM <= cursor) continue;
    if (part.startM > cursor + 0.002) break;
    cursor = Math.max(cursor, part.endM);
    if (cursor >= range.endM - 0.002) return true;
  }
  return false;
}
/**
  * 駅グループに所属する場所が所有している線路区間。排他と編集ロックはこの範囲で効かせる。
  * グループ外の停車場は従来の単独の駅と同じ扱いで、範囲の重なりも線路の撤去も妨げない。
  */
function groupedRanges(state: MapState, exclude?: string): TrackRange[] {
  return state.stations.filter((s) => s.complexId && s.id !== exclude).flatMap((s) => s.sections);
}
/** 構内として区分された線路かどうか。接続・分岐・撤去の編集を拒否する判定に使う。 */
export function stationOwnsRanges(state: MapState, trackId: string): boolean {
  return groupedRanges(state).some((r) => r.trackId === trackId);
}
/** 構内の区分として所有できるか。すでに別の所属済みの場所が持つ区間とは重ねられない。 */
function assertRangesFree(state: MapState, ranges: TrackRange[], complexId: string | undefined, exclude?: string): void {
  if (!complexId) return;
  const existing = groupedRanges(state, exclude);
  for (const range of ranges) if (existing.some((r) => overlap(r, range))) throw new Error("線路区間の所有が重複しています");
}
/** 引上げ線・用途未確認の停車場には長期留置を割り当てない。 */
export function assertPlaceAllowsStabling(state: MapState, trackId: string, startM: number, endM: number): void {
  const target = { trackId, startM, endM };
  const station = state.stations.find((s) => !STABLING_ROLES.includes(s.role) && s.sections.some((r) => overlap(r, target)));
  if (station) throw new Error(`「${station.name}」は留置用ではありません`);
}

/**
 * 停車区間のうち実際に止められる範囲を算出する。分岐支障・他停車場との間隔・最短長を除く。
 * 旅客ホームは実測のホーム端をそのまま使うため、削らずに返す。
 * 除外は他停車場の「停車区間」を基準にする。算出結果を参照すると相互再帰になる。
 */
export function usableSpans(state: MapState, station: Station): UsableSpan[] {
  const toSpan = (sectionId: string, trackId: string, startM: number, endM: number): UsableSpan => ({
    sectionId,
    trackId,
    startM,
    endM,
    startPosition: yardPoint(state, trackId, startM),
    endPosition: yardPoint(state, trackId, endM),
  });
  if (station.role === "platform") {
    return station.sections
      .filter((section) => state.tracks.some((t) => t.id === section.trackId))
      .map((section) => toSpan(section.id, section.trackId, section.startM, section.endM));
  }
  return station.sections.flatMap((section) => {
    const track = state.tracks.find((t) => t.id === section.trackId);
    if (!track) return [];
    let result = getUsableStablingSpans(state, track, section.startM, section.endM);
    for (const other of state.stations.filter((s) => s.id !== station.id).flatMap((s) => s.sections).filter((r) => r.trackId === track.id)) {
      result = result.flatMap((r) => [
        { startM: r.startM, endM: Math.min(r.endM, other.startM - CLEARANCE_M) },
        { startM: Math.max(r.startM, other.endM + CLEARANCE_M), endM: r.endM },
      ].filter((span) => span.endM > span.startM));
    }
    return result
      .filter((r) => r.endM - r.startM >= MINIMUM_SPAN_M)
      .map((r) => toSpan(section.id, track.id, r.startM, r.endM));
  });
}

/** 止められる範囲の合計長。一覧と検査の表示に使う。 */
export function usableLengthM(state: MapState, station: Station): number {
  return usableSpans(state, station).reduce((total, span) => total + (span.endM - span.startM), 0);
}

/** 停車場の代表点。最も長い停車区間の中央を使う。 */
export function placeCenterPosition(state: MapState, sections: TrackRange[]): Point {
  const widest = sections.length ? sections.reduce((a, b) => (a.endM - a.startM > b.endM - b.startM ? a : b)) : null;
  return widest ? yardPoint(state, widest.trackId, (widest.startM + widest.endM) / 2) : { x: 0, y: 0 };
}

/**
 * 停車区間の追加先候補を、指定した範囲の代表点に近い順で返す。
 * 停車場の代表点は停車区間から取り、区間が未確定な停車場は駅の位置を使う。
 */
export function stationsNearRange(state: MapState, range: TrackRange): { station: Station; distanceM: number }[] {
  const target = placeCenterPosition(state, [range]);
  return state.stations
    .map((station) => {
      const center = station.sections.length ? placeCenterPosition(state, station.sections) : station.position;
      return { station, distanceM: Math.hypot(center.x - target.x, center.y - target.y) };
    })
    .sort((a, b) => a.distanceM - b.distanceM || a.station.name.localeCompare(b.station.name));
}

/** 停車区間として採用する最短の長さ。分岐の直前にできる端切れを落とす。 */
const MINIMUM_SPAN_FOR_SECTION_M = 1;

/**
 * 線路上の2点を結ぶ連続した範囲を、線路ごとの範囲へ分ける。
 * 分岐をまたぐホームを一度の指定で作るために使う。停車区間は線路1本の範囲なので、
 * またいだ線路の数だけ範囲を返す。
 *
 * 向きは指定させず、両方で探索して通る方を使う（短い方を選ぶ）。折返しを含む経路は
 * `findYardPath`が認めないため、ホームとして連続した範囲だけが返る。
 */
export function sectionRangesBetween(
  state: MapState,
  from: { trackId: string; distanceM: number },
  to: { trackId: string; distanceM: number },
): TrackRange[] {
  if (from.trackId === to.trackId) {
    const startM = Math.min(from.distanceM, to.distanceM), endM = Math.max(from.distanceM, to.distanceM);
    return [{ trackId: from.trackId, startM, endM }];
  }
  const found: TrackRange[][] = [];
  for (const direction of [1, -1]) {
    try {
      const spans = findYardPath(state, { ...from, direction }, to);
      found.push(spans
        .map((span) => ({ trackId: span.trackId, startM: Math.min(span.fromM, span.toM), endM: Math.max(span.fromM, span.toM) }))
        .filter((range) => range.endM - range.startM >= MINIMUM_SPAN_FOR_SECTION_M));
    } catch { /* その向きでは繋がっていない。もう一方を試す。 */ }
  }
  if (!found.length) throw new Error("2点が分岐で繋がっていないため、1本の線路ずつ指定してください");
  const total = (ranges: TrackRange[]) => ranges.reduce((sum, range) => sum + (range.endM - range.startM), 0);
  return found.sort((a, b) => total(a) - total(b))[0];
}

/** 同じ線路の重なり・隣接した区間を一つにまとめる。 */
export function mergeRanges(ranges: TrackRange[]): TrackRange[] {
  const result: TrackRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.trackId.localeCompare(b.trackId) || a.startM - b.startM)) {
    const last = result.at(-1);
    if (last && last.trackId === range.trackId && range.startM <= last.endM + 0.002) { last.endM = Math.max(last.endM, range.endM); continue; }
    result.push({ ...range });
  }
  return result;
}
/** 停車区間へIDを振る。既存のIDと衝突しない番号を使う。 */
export function assignSectionIds(station: { id: string; sections?: StationSection[] }, ranges: TrackRange[]): StationSection[] {
  let number = 1;
  const used = new Set((station.sections ?? []).map((section) => section.id));
  return ranges.map((range) => {
    while (used.has(`${station.id}-s-${number}`)) number += 1;
    const id = `${station.id}-s-${number}`;
    used.add(id);
    return { id, trackId: range.trackId, startM: range.startM, endM: range.endM };
  });
}

export function createStation(state: MapState, input: StationInput): Station {
  if (!STATION_ROLES.includes(input.role) || !["layout", "source"].includes(input.basis) || !Array.isArray(input.sections) || (input.note !== undefined && (typeof input.note !== "string" || input.note.length > 1000))) throw new Error("停車場の役割・根拠・区間が不正です");
  if (!input.sections.length && !input.unresolvedReason) throw new Error("停車場には停車区間が必要です");
  if (input.complexId !== undefined) requireComplex(state, input.complexId);
  const id = input.id ?? `station-${state.nextStationId++}`;
  if (typeof id !== "string" || !id || state.stations.some((s) => s.id === id)) throw new Error("停車場IDが重複または不正です");
  const ranges = mergeRanges(structuredClone(input.sections));
  ranges.forEach((range, index) => { checkRange(state, range); if (ranges.slice(0, index).some((r) => overlap(r, range))) throw new Error("停車区間が重複しています"); });
  assertRangesFree(state, ranges, input.complexId);
  const station: Station = { id, name: cleanName(input.name), role: input.role, position: { x: 0, y: 0 }, sections: assignSectionIds({ id }, ranges), basis: input.basis };
  if (input.complexId !== undefined) station.complexId = input.complexId;
  if (input.unresolvedReason !== undefined) station.unresolvedReason = input.unresolvedReason;
  if (input.note !== undefined) station.note = input.note;
  station.position = input.position ?? placeCenterPosition(state, station.sections);
  state.stations.push(station);
  return station;
}

/** 役割を変える。停車区間はそのままで、止められる範囲は算出側が役割に従う。 */
function applyRole(state: MapState, station: Station, role: StationRole): void {
  if (station.unresolvedReason && role !== "platform") throw new Error("ホーム未確定の停車場は他の役割へ変更できません");
  assertStationCanBeDeleted(state, station.id);
  station.role = role;
  station.basis = "layout";
  station.position = placeCenterPosition(state, station.sections);
}

export function executeStationPlaceCommand(state: MapState, command: StationPlaceCommand): string {
  if (command.type === "stationComplex.rename") { requireComplex(state, command.complexId).name = cleanName(command.name); return "駅グループ名を変更しました"; }
  editable(state);
  if (command.type === "stationComplex.create") {
    const id = command.id ?? `complex-${state.nextStationComplexId++}`;
    if (typeof id !== "string" || !id || state.stationComplexes.some((g) => g.id === id)) throw new Error("駅グループIDが不正または重複しています");
    state.stationComplexes.push({ id, name: cleanName(command.name) }); return "駅グループを作成しました";
  }
  if (command.type === "stationComplex.delete") {
    requireComplex(state, command.complexId);
    if (state.stations.some((s) => s.complexId === command.complexId) || state.specialFacilities.some((f) => f.complexId === command.complexId)) throw new Error("所属する停車場・特殊施設を外してからグループを削除してください");
    state.stationComplexes = state.stationComplexes.filter((g) => g.id !== command.complexId); return "空の駅グループを削除しました";
  }
  if (command.type === "station.register") { const station = createStation(state, command.station); return `${station.name}を停車場として登録しました`; }
  if (command.type === "station.setComplex") {
    const station = requireStation(state, command.stationId);
    if (command.complexId === undefined) { delete station.complexId; return "停車場をグループから外しました"; }
    requireComplex(state, command.complexId);
    assertRangesFree(state, station.sections, command.complexId, station.id);
    station.complexId = command.complexId; return "停車場の所属グループを変更しました";
  }
  if (command.type === "station.setRole") {
    if (!STATION_ROLES.includes(command.role)) throw new Error("変更する停車場の役割が不正です");
    applyRole(state, requireStation(state, command.stationId), command.role);
    return "停車場の役割を更新しました";
  }
  if (command.type === "station.split") {
    if (requireStation(state, command.stationId).sections.some((s) => s.stopRules?.length)) throw new Error("停止位置ルールを解除してから停車場を分割してください");
    const station = requireStation(state, command.stationId);
    const source = station;
    if (command.parts.length < 2) throw new Error("分割先を2つ以上指定してください");
    const ranges = command.parts.flatMap((p) => p.sections);
    if (!source.sections.every((r) => covered(r, ranges)) || !ranges.every((r) => covered(r, source.sections))) throw new Error("分割後は元の区間を過不足なく覆ってください");
    ranges.forEach((range, index) => { checkRange(state, range); if (ranges.slice(0, index).some((r) => overlap(r, range))) throw new Error("分割先の区間が重複しています"); });
    assertStationCanBeDeleted(state, station.id); state.stations = state.stations.filter((s) => s.id !== station.id);
    for (const part of command.parts) {
      createStation(state, { id: part.id, name: part.name, role: part.role, sections: part.sections, complexId: source.complexId, basis: "layout", note: source.note });
    }
    return "線路を変えずに停車場と停車区間を分割しました";
  }
  throw new Error("未対応の停車場操作です");
}

export function validateStationPlaces(state: MapState): void {
  if (!Array.isArray(state.stationComplexes) || !Number.isInteger(state.nextStationComplexId) || state.nextStationComplexId < 1) throw new Error("駅グループ一覧が不正です");
  const groups = new Set<string>(), groupedSoFar: TrackRange[] = [];
  for (const group of state.stationComplexes) { if (!group || typeof group.id !== "string" || !group.id || groups.has(group.id)) throw new Error("駅グループIDが不正です"); cleanName(group.name); groups.add(group.id); }
  for (const station of state.stations) {
    if (!STATION_ROLES.includes(station.role)) throw new Error("停車場の役割が不正です");
    if (!Array.isArray(station.sections) || (!station.sections.length && !station.unresolvedReason)) throw new Error("停車場に停車区間がありません");
    cleanName(station.name);
    if (station.complexId !== undefined && !groups.has(station.complexId)) throw new Error("所属する駅グループがありません");
    if (!["source", "layout"].includes(station.basis) || (station.note !== undefined && (typeof station.note !== "string" || station.note.length > 1000))) throw new Error("停車場の根拠・注記が不正です");
    const sectionIds = new Set<string>();
    for (const section of station.sections) {
      if (typeof section.id !== "string" || !section.id || sectionIds.has(section.id)) throw new Error("停車区間IDが不正または重複しています");
      sectionIds.add(section.id);
      checkRange(state, section);
      // 停車区間どうしの重なりは、同じ停車場の中では常に許さない。
      if (station.sections.some((other) => other !== section && overlap(other, section))) throw new Error("停車区間が重複しています");
      // 排他は構内として区分された場所どうしで検査する。グループ外の停車場は従来どおり重なりを許す。
      if (!station.complexId) continue;
      if (groupedSoFar.some((r) => overlap(r, section))) throw new Error("停車区間の所有が重複しています");
      groupedSoFar.push(section);
    }
  }
  if (groups.has(`complex-${state.nextStationComplexId}`)) throw new Error("駅グループの次IDが使用済みです");
}

export function placeRangePoints(state: MapState, ranges: TrackRange[]): Point[] {
  return ranges.flatMap((r) => {
    const track = state.tracks.find((t) => t.id === r.trackId);
    if (!track) return [];
    const points = sampleTrack(track), result = [yardPoint(state, r.trackId, r.startM)]; let distance = 0;
    for (let i = 1; i < points.length; i++) { distance += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y); if (distance > r.startM && distance < r.endM) result.push(points[i]); }
    result.push(yardPoint(state, r.trackId, r.endM)); return result;
  });
}
/** グループに所属する停車場の所有区間。 */
export function complexRanges(state: MapState, complexId: string): TrackRange[] {
  return state.stations.filter((s) => s.complexId === complexId).flatMap((s) => s.sections);
}
// グループの外接矩形。表示倍率を持たないので、描画と当たり判定が同じ広がりを使える。
export function stationComplexBounds(state: MapState, complexId: string): { center: Point; spanM: number } | null {
  const points = [...placeRangePoints(state, complexRanges(state, complexId)), ...state.specialFacilities.filter((f) => f.complexId === complexId).map((f) => f.position)];
  if (!points.length) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, spanM: Math.max(maxX - minX, maxY - minY) };
}
export function bufferedHull(points: Point[], padding: number): Point[] {
  const expanded = points.flatMap((p) => [{ x: p.x - padding, y: p.y - padding }, { x: p.x + padding, y: p.y - padding }, { x: p.x + padding, y: p.y + padding }, { x: p.x - padding, y: p.y + padding }]).sort((a, b) => a.x - b.x || a.y - b.y);
  if (expanded.length < 3) return expanded;
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (items: Point[]) => { const hull: Point[] = []; for (const p of items) { while (hull.length > 1 && cross(hull.at(-2)!, hull.at(-1)!, p) <= 0) hull.pop(); hull.push(p); } return hull; };
  return [...half(expanded).slice(0, -1), ...half([...expanded].reverse()).slice(0, -1)];
}
