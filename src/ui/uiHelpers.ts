import type { MapState, Station, StationSection } from "../simulation/model";
import { findStationRoute } from "../simulation/operations";
import { sampleTrack } from "../simulation/geometry";
import { usableSpans } from "../simulation/stationPlaces";
import type { Point } from "../simulation/model";
import { inspectOperationCreation, inspectRouteCreation, inspectVehicleDutyCreation, type InspectionResult } from "../simulation/serviceInspection";
import type { CreateRouteStopInput } from "../simulation/routeDomain";
import type { OperationLineAssignment, OperationStopTime, ServiceCalendar, VehicleDutyAssignment } from "../simulation/serviceModel";

export function getRoutePreflightInspection(
  state: MapState,
  params: {
    stops: CreateRouteStopInput[];
  }
): InspectionResult {
  return inspectRouteCreation(state, params);
}

export function getOperationPreflightInspection(
  state: MapState,
  params: {
    routeId: string;
    calendar: ServiceCalendar;
    stopTimes: OperationStopTime[];
    lineAssignments?: OperationLineAssignment[];
    serviceSystemId?: string;
  }
): InspectionResult {
  return inspectOperationCreation(state, params);
}

export function getVehicleDutyPreflightInspection(
  state: MapState,
  params: {
    assignments: VehicleDutyAssignment[];
    defaultFormationId?: string;
  }
): InspectionResult {
  return inspectVehicleDutyCreation(state, params);
}

export function getExactStopPointOptions(
  state: MapState,
  stationId: string
): Array<{ id: string; trackId: string; sectionId: string; label: string }> {
  const station = state.stations.find((s) => s.id === stationId);
  if (!station) return [];

  return station.sections.map((section, idx) => {
    const track = state.tracks.find((t) => t.id === section.trackId);
    const speed = track?.engineering?.designSpeedKmh ? `${track.engineering.designSpeedKmh}km/h` : "";
    return {
      id: section.id,
      trackId: section.trackId,
      sectionId: section.id,
      label: `${station.name} 線路 ${section.trackId} (番線 ${idx + 1}${speed ? ` · ${speed}` : ""})`,
    };
  });
}

export function toggleLineMembership(lineIds: string[], lineId: string, enabled: boolean): string[] {
  const set = new Set(lineIds);
  if (enabled) set.add(lineId);
  else set.delete(lineId);
  return Array.from(set);
}

export function addStopPatternEntry(
  entries: Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }>,
  stationId: string,
  commercialType: "stop" | "pass" = "stop",
  dwellSeconds: number = commercialType === "pass" ? 0 : 30
): Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }> {
  return [...entries, { stationId, commercialType, dwellSeconds: commercialType === "pass" ? 0 : dwellSeconds }];
}

export function reorderStopPatternEntries(
  entries: Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }>,
  index: number,
  direction: "up" | "down"
): Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }> {
  const next = [...entries];
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= next.length) return next;
  const [removed] = next.splice(index, 1);
  next.splice(targetIndex, 0, removed);
  return next;
}

export function updateStopPatternEntry(
  entries: Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }>,
  index: number,
  patch: Partial<{ commercialType: "stop" | "pass"; dwellSeconds: number }>
): Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }> {
  return entries.map((entry, idx) => {
    if (idx !== index) return entry;
    const commercialType = patch.commercialType ?? entry.commercialType;
    let dwellSeconds = patch.dwellSeconds ?? entry.dwellSeconds;
    if (commercialType === "pass") dwellSeconds = 0;
    return { ...entry, ...patch, commercialType, dwellSeconds };
  });
}

export function removeStopPatternEntry(
  entries: Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }>,
  index: number
): Array<{ stationId: string; commercialType: "stop" | "pass"; dwellSeconds: number }> {
  return entries.filter((_, idx) => idx !== index);
}

export function buildRouteStopsInput(
  selectedTracks: Record<string, { trackId?: string; sectionId?: string; commercialType?: "stop" | "pass"; dwellSeconds?: number }>,
  stopEntries: Array<{ stationId: string; commercialType: "stop" | "pass"; defaultDwellSeconds?: number }>
): CreateRouteStopInput[] {
  return stopEntries.map((spStop) => {
    const sel = selectedTracks[spStop.stationId] || {};
    return {
      stationId: spStop.stationId,
      trackId: sel.trackId || "",
      sectionId: sel.sectionId,
      commercialType: sel.commercialType ?? spStop.commercialType,
      dwellSeconds: sel.dwellSeconds ?? spStop.defaultDwellSeconds ?? 30,
    };
  });
}

/** 停車地点に使う番線の候補。本線を先に、同じ種別なら長い区間を先に見る。 */
export function stopSectionCandidates(state: MapState, station: Station): StationSection[] {
  const rank = (section: StationSection) => (state.tracks.find((track) => track.id === section.trackId)?.kind === "main" ? 0 : 1);
  return [...station.sections].sort((a, b) => rank(a) - rank(b) || (b.endM - b.startM) - (a.endM - a.startM));
}

function reachable(state: MapState, from: { stationId: string; trackId: string }, to: { stationId: string; trackId: string }): boolean {
  try {
    findStationRoute(state, from.stationId, to.stationId, { from: { trackId: from.trackId }, to: { trackId: to.trackId } });
    return true;
  } catch { return false; }
}

/**
 * 末尾へ足す停車地点の番線を決める。直前の地点から到達できる番線を選ぶ。
 * どれも繋がらない場合は直前の地点の番線も選び直す（1段だけ戻る）。
 * 和光市のように会社ごとに番線が分かれる駅では、直前の地点だけを見て決めると
 * 次の地点へ繋がらない番線を選んでしまうためである。
 * それでも繋がらなければ候補の先頭を返し、理由は経路の事前検査で見せる。
 */
export function resolveAppendedStop(
  state: MapState,
  stops: readonly { stationId?: string; trackId?: string }[],
  station: Station,
): { section: StationSection; previousSection?: StationSection } | null {
  const candidates = stopSectionCandidates(state, station);
  if (!candidates.length) return null;
  const previous = stops.at(-1);
  if (!previous?.stationId || !previous.trackId || previous.stationId === station.id) return { section: candidates[0] };
  const from = { stationId: previous.stationId, trackId: previous.trackId };
  for (const section of candidates) {
    if (reachable(state, from, { stationId: station.id, trackId: section.trackId })) return { section };
  }
  // 直前の地点の番線を選び直す。その手前の地点からも到達できる組だけを採る。
  const previousStation = state.stations.find((item) => item.id === previous.stationId);
  const beforePrevious = stops.at(-2);
  if (previousStation) {
    for (const previousSection of stopSectionCandidates(state, previousStation)) {
      if (previousSection.trackId === previous.trackId) continue;
      if (beforePrevious?.stationId && beforePrevious.trackId
        && !reachable(state, { stationId: beforePrevious.stationId, trackId: beforePrevious.trackId }, { stationId: previousStation.id, trackId: previousSection.trackId })) continue;
      for (const section of candidates) {
        if (reachable(state, { stationId: previousStation.id, trackId: previousSection.trackId }, { stationId: station.id, trackId: section.trackId })) {
          return { section, previousSection };
        }
      }
    }
  }
  return { section: candidates[0] };
}

/**
 * 運行名の仮入力。始発駅と終着駅をつなぎ、同じ名前の運行があれば番号を付ける。
 * 停車地点が1つだけならその駅名、まだ無ければ空にする。
 * 編集中の運行自身は重複の対象にしない。
 */
export function autoOperationName(
  state: MapState,
  stops: readonly { stationId?: string }[],
  excludeOperationId?: string,
): string {
  const nameOf = (stationId?: string) => state.stations.find((station) => station.id === stationId)?.name;
  const first = nameOf(stops[0]?.stationId), last = nameOf(stops.at(-1)?.stationId);
  if (!first) return "";
  const base = stops.length < 2 || !last || first === last ? first : `${first}-${last}`;
  const taken = new Set(Object.values(state.operations).filter((operation) => operation.id !== excludeOperationId).map((operation) => operation.name));
  if (!taken.has(base)) return base;
  for (let number = 2; ; number += 1) {
    const candidate = `${base}(${number})`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** 画面上の矩形。範囲選択の判定は画面で行う。回転していても見た通りに選べる。 */
export interface ScreenBox { left: number; top: number; right: number; bottom: number }

export function normalizeBox(a: Point, b: Point): ScreenBox {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

const inBox = (box: ScreenBox, point: Point) => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;

/** 線分が矩形に掛かるか。端が外でも横切っていれば選ぶ（Liang-Barskyの可視判定）。 */
function segmentCrossesBox(box: ScreenBox, from: Point, to: Point): boolean {
  if (inBox(box, from) || inBox(box, to)) return true;
  const dx = to.x - from.x, dy = to.y - from.y;
  let enter = 0, exit = 1;
  for (const [p, q] of [[-dx, from.x - box.left], [dx, box.right - from.x], [-dy, from.y - box.top], [dy, box.bottom - from.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > exit) return false; if (t > enter) enter = t; }
    else { if (t < enter) return false; if (t < exit) exit = t; }
  }
  return enter <= exit;
}

/**
 * 画面上の矩形に掛かる線路と停車場。
 * 線路は中心線が矩形を横切れば選ぶ。停車場は印か停車区間が掛かれば選ぶ。
 * 判定を画面で行うため、視点の回転や倍率と見た目が一致する。
 */
export function selectWithinBox(
  state: MapState,
  box: ScreenBox,
  toScreen: (point: Point) => Point,
): { trackIds: string[]; stationIds: string[] } {
  const trackIds: string[] = [];
  for (const track of state.tracks) {
    const points = sampleTrack(track).map(toScreen);
    if (points.some((point, index) => index > 0 && segmentCrossesBox(box, points[index - 1], point))) trackIds.push(track.id);
  }
  const stationIds: string[] = [];
  for (const station of state.stations) {
    if (inBox(box, toScreen(station.position))
      || usableSpans(state, station).some((span) => segmentCrossesBox(box, toScreen(span.startPosition), toScreen(span.endPosition)))) {
      stationIds.push(station.id);
    }
  }
  return { trackIds, stationIds };
}
