import { resolveStop } from "./stopPosition";
import type { MapState, Station, StationSection, TrackRange, StopPositionRule } from "./model";
import { findSection, validateStopRules } from "./stopPosition";
import { analyzeLine, sampleTrack } from "./geometry";
import { assignSectionIds, mergeRanges, placeCenterPosition, validateStationPlaces } from "./stationPlaces";

export type StationSectionEditCommand =
  | { type: "station.section.setStopRules"; sectionId: string; rules: StopPositionRule[] }
  // 追加は線路ごとの範囲をまとめて受ける。分岐をまたぐホームを一度に作るためである。
  | { type: "station.section.add"; stationId: string; ranges: TrackRange[] }
  | { type: "station.section.resize"; stationId: string; sectionId: string; startM: number; endM: number }
  | { type: "station.section.delete"; stationId: string; sectionId: string };

const overlaps = (a: TrackRange, b: TrackRange) => a.trackId === b.trackId && Math.min(a.endM, b.endM) - Math.max(a.startM, b.startM) > .001;

function assertEditable(state: MapState, stationId: string): Station {
  const station = state.stations.find((s) => s.id === stationId);
  if (!station) throw new Error("停車場がありません");
  const route = Object.values(state.operations).find((r) => r.stops.some((stop) => resolveStop(state, stop).stationId === stationId));
  if (route) throw new Error(`停車場「${station.name}」は経路「${route.name}」から参照されているため、停車区間を変更できません。先に対象駅の経路参照を外してください`);
  return station;
}

export function executeStationSectionEdit(state: MapState, command: StationSectionEditCommand): string {
  if (command.type === "station.section.setStopRules") {
    const { section } = findSection(state, command.sectionId);
    if (state.operatingTrains.some((t) => t.state !== "completed" && state.operations[t.operationId]?.stops.some((s) => s.sectionId === section.id))) throw new Error("運行中の停車区間の停止位置ルールは変更できません");
    section.stopRules = structuredClone(command.rules);
    validateStopRules(state, section);
    return "停止位置ルールを更新しました";
  }
  const station = assertEditable(state, command.stationId);
  const old = command.type === "station.section.add" ? undefined : station.sections.find((section) => section.id === command.sectionId);
  if (command.type !== "station.section.add" && !old) throw new Error("編集する停車区間がありません");

  // 追加・伸縮で新しく占める範囲。追加は複数の線路にまたがることがある。
  const incoming: TrackRange[] = command.type === "station.section.add"
    ? command.ranges.map((range) => ({ trackId: range.trackId, startM: range.startM, endM: range.endM }))
    : command.type === "station.section.resize"
      ? [{ trackId: old!.trackId, startM: command.startM, endM: command.endM }]
      : [];
  if (command.type === "station.section.add" && !incoming.length) throw new Error("追加する停車区間の範囲がありません");
  // 編集で消える範囲と新しく占める範囲。どちらも操車中の編成と重ねられない。
  const affected: TrackRange[] = old ? [{ trackId: old.trackId, startM: old.startM, endM: old.endM }] : [];
  affected.push(...incoming);
  if (state.yard?.cuts.some((cut) => [...cut.spans, ...(cut.move?.spans ?? [])].some((span) => affected.some((range) => overlaps(range, { trackId: span.trackId, startM: Math.min(span.fromM, span.toM), endM: Math.max(span.fromM, span.toM) }))))) {
    throw new Error(`停車場「${station.name}」の編集部分に操車編成または移動経路が重なっています`);
  }

  if (command.type === "station.section.delete") {
    station.sections = station.sections.filter((section) => section.id !== old!.id);
  } else {
    // 1本でも通らなければ命令全体が失敗する（呼び出し側が成功時にだけ反映する）。
    for (const range of incoming) {
      const track = state.tracks.find((t) => t.id === range.trackId);
      if (!track || !Number.isFinite(range.startM) || !Number.isFinite(range.endM) || range.startM < 0 || range.endM - range.startM < 1 || range.endM > analyzeLine(sampleTrack(track)).lengthM + .001) throw new Error("停車区間は線路内で1 m以上にしてください");
      for (const other of state.stations) {
        for (const section of other.sections) {
          if (other.id === station.id && section.id === old?.id) continue;
          if (!overlaps(section, range)) continue;
          if (other.id === station.id) throw new Error("同じ停車場の別の停車区間と重複しています");
          if (other.complexId) throw new Error("別の停車場の停車区間と重複しています");
        }
      }
      const next: StationSection = old
        ? { ...old, startM: range.startM, endM: range.endM }
        : assignSectionIds(station, [range])[0];
      station.sections = old
        ? station.sections.map((section) => (section.id === old.id ? next : section))
        : [...station.sections, next];
    }
  }

  // 同じ線路で連続した区間はまとめる。IDは残った側のものを引き継ぐ。
  station.sections = mergeSections(station);
  for (const section of station.sections) validateStopRules(state, section);

  for (const placement of state.vehiclePlacements.filter((p) => p.stationId === station.id)) {
    if (!station.sections.some((section) => section.trackId === placement.trackId && section.startM <= placement.occupiedStartDistanceM + .001 && section.endM >= placement.occupiedEndDistanceM - .001)) {
      throw new Error(`停車場「${station.name}」の短縮・削除で配置車両「${placement.formationId}」が停車区間外になります。車両を移動するか、区間を残してください`);
    }
  }

  station.basis = "layout";
  if (station.sections.length) delete station.unresolvedReason;
  else station.unresolvedReason = "停車区間が未設定。駅編集で線路上の二点を指定してください。";
  // 最後の区間を消しても、駅の存在と最後の代表位置を維持する。
  if (station.sections.length) station.position = placeCenterPosition(state, station.sections);
  validateStationPlaces(state);
  return command.type === "station.section.add" ? (incoming.length > 1 ? `停車場に${incoming.length}本の線路へまたがる停車区間を追加しました` : "停車場に新しい停車区間を追加しました")
    : command.type === "station.section.resize" ? "停車区間の長さを変更しました"
      : "停車区間を削除しました（停車場と線路は保持）";
}

/** 重なり・隣接した停車区間を1本へまとめる。残す側のIDを引き継ぐ。 */
function mergeSections(station: Station): StationSection[] {
  const merged = mergeRanges(station.sections);
  return merged.map((range) => {
    const members = station.sections.filter((section) => section.trackId === range.trackId && section.startM >= range.startM - .002 && section.endM <= range.endM + .002);
    if (members.length > 1 && members.some((s) => s.stopRules?.length)) throw new Error("停止位置ルールがある区間の結合はできません。先にルールを解除してください");
    const source = station.sections.find((section) => section.trackId === range.trackId && section.startM >= range.startM - .002 && section.endM <= range.endM + .002);
    return source ? { ...source, startM: range.startM, endM: range.endM } : assignSectionIds(station, [range])[0];
  });
}
