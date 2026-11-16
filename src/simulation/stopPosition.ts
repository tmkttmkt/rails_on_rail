import { getRunFormation } from "./coupledRuntime";
import { expandOperation } from "./operationParts";
import { getRuntimeFormation } from "./fleet";
import { conditionSystemIds } from "./serviceMembership";
import type { MapState, Route, RouteStop, StationSection } from "./model";
import { getFormationLengthM } from "./fleet";
import { usableSpans } from "./stationPlaces";

export function findSection(state: MapState, sectionId: string) {
  for (const station of state.stations) {
    const section = station.sections.find((s) => s.id === sectionId);
    if (section) return { station, section };
  }
  throw new Error(`停車区間がありません: ${sectionId}`);
}

export type ResolvedStop = RouteStop & { stationId: string; trackId: string; distanceM: number };
export type ResolvedRoute = Omit<Route, "stops"> & { stops: ResolvedStop[] };

/** 保存しない計画上の位置。番線・所属停車場は区間から求める。 */
export function resolveStop(state: MapState, stop: RouteStop): ResolvedStop {
  const { station, section } = findSection(state, stop.sectionId);
  return { ...stop, stationId: station.id, trackId: section.trackId, distanceM: (section.startM + section.endM) / 2 };
}
export function resolveRoute(state: MapState, route: Route): ResolvedRoute {
  const expanded = expandOperation(state, route);
  return { ...expanded, stops: expanded.stops.map((s) => resolveStop(state, s)) };
}
export function getResolvedRoute(state: MapState, id?: string): ResolvedRoute | undefined {
  return id && state.operations[id] ? resolveRoute(state, state.operations[id]) : undefined;
}

export function validateStopRules(state: MapState, section: StationSection): void {
  const rules = section.stopRules === undefined ? [] : section.stopRules;
  if (!Array.isArray(rules)) throw new Error("停止位置ルールは配列で指定してください");
  for (const rule of rules) {
    if (!rule || !["forward", "reversed"].includes(rule.direction) || !["front", "center", "rear"].includes(rule.anchor)
      || !Number.isFinite(rule.offsetM) || rule.offsetM < 0 || rule.offsetM > section.endM - section.startM
      || (rule.serviceSystemId !== undefined && (typeof rule.serviceSystemId !== "string" || !state.serviceSystems[rule.serviceSystemId]))
      || (rule.carCount !== undefined && (!Number.isSafeInteger(rule.carCount) || rule.carCount < 1))
      || (rule.minLengthM !== undefined && (!Number.isFinite(rule.minLengthM) || rule.minLengthM < 0))
      || (rule.maxLengthM !== undefined && (!Number.isFinite(rule.maxLengthM) || rule.maxLengthM <= 0))
      || (rule.minLengthM ?? 0) > (rule.maxLengthM ?? Infinity)) throw new Error("停止位置ルールの条件・位置が不正です");
  }
  for (let i = 0; i < rules.length; i++) for (const other of rules.slice(0, i)) {
    const rule = rules[i];
    if (rule.direction === other.direction
      && (!rule.serviceSystemId || !other.serviceSystemId || rule.serviceSystemId === other.serviceSystemId)
      && (!rule.carCount || !other.carCount || rule.carCount === other.carCount)
      && Math.max(rule.minLengthM ?? 0, other.minLengthM ?? 0) <= Math.min(rule.maxLengthM ?? Infinity, other.maxLengthM ?? Infinity)) {
      throw new Error("停止位置ルールの条件が重複しています。条件を分けてください");
    }
  }
}

export interface StopContext {
  direction: "forward" | "reversed";
  carCount: number;
  lengthM: number;
  serviceSystemIds: string[];
}
export function resolveStopPosition(state: MapState, sectionId: string, context: StopContext): number {
  if (!Number.isFinite(context.lengthM) || context.lengthM <= 0 || !Number.isSafeInteger(context.carCount) || context.carCount < 1 || !["forward", "reversed"].includes(context.direction)) throw new Error("停止位置を決める編成長・両数・方向が不正です");
  const { station, section } = findSection(state, sectionId);
  const matches = (section.stopRules ?? []).filter((r) => r.direction === context.direction
    && (!r.serviceSystemId || context.serviceSystemIds.includes(r.serviceSystemId))
    && (r.carCount === undefined || r.carCount === context.carCount)
    && context.lengthM >= (r.minLengthM ?? 0) && context.lengthM <= (r.maxLengthM ?? Infinity));
  if (matches.length > 1) throw new Error("複数の停止位置ルールに一致するため停止位置を決定できません");
  const rule = matches[0];
  const direction = context.direction === "forward" ? 1 : -1;
  const center = rule ? section.startM + rule.offsetM + (rule.anchor === "front" ? -direction : rule.anchor === "rear" ? direction : 0) * context.lengthM / 2
    : (section.startM + section.endM) / 2;
  if (!usableSpans(state, station).some((span) => span.sectionId === sectionId
    && center - context.lengthM / 2 >= span.startM - .001 && center + context.lengthM / 2 <= span.endM + .001)) {
    throw new Error(`編成が停車区間「${sectionId}」の利用可能範囲に収まりません`);
  }
  return center;
}

/** 編成ごとの停止位置を計画の複製へ適用する。共有経路には書き戻さない。 */
export function resolveRunRoute(state: MapState, route: Route, formationId: string, operationId?: string): ResolvedRoute {
  route = expandOperation(state, route);
  const result = resolveRoute(state, route);
  const formation = getRuntimeFormation(state.fleet, formationId);
  if (!formation) throw new Error(`編成がありません: ${formationId}`);
  const operation = operationId ? state.operations[operationId] : undefined;
  result.stops = result.stops.map((stop, i) => {
    if (stop.commercialType === "pass") return stop;
    const stopFormation = getRunFormation(state, formationId, operationId, i);
    const lengthM = getFormationLengthM(state.fleet, stopFormation).lengthM;
    const shared = route.couplings?.find(c => c.startIndex <= i && i <= c.endIndex);
    const contextOperation = shared ? state.operations[shared.operationId] : operation;
    const serviceSystemIds = conditionSystemIds(contextOperation?.serviceSystemId ? state.serviceSystems[contextOperation.serviceSystemId] : undefined);
    const contextRoute = shared ? getResolvedRoute(state, shared.operationId)! : route;
    const contextIndex = shared ? shared.leaderStartIndex + i - shared.startIndex : i;
    const direction = (contextIndex ? contextRoute.legs[contextIndex - 1]?.tracks.at(-1) : contextRoute.legs[0]?.tracks[0])?.direction;
    if (!direction) throw new Error("停止位置の進入方向を決定できません");
    return { ...stop, distanceM: resolveStopPosition(state, stop.sectionId, { direction, carCount: stopFormation.vehicles.length, lengthM, serviceSystemIds }) };
  });
  result.legs = structuredClone(route.legs);
  for (let i = 0; i < result.legs.length; i++) {
    const leg = result.legs[i], first = leg.tracks[0], last = leg.tracks.at(-1);
    if (!first || !last || first.trackId !== result.stops[i].trackId || last.trackId !== result.stops[i + 1].trackId) throw new Error("経路と停車区間の線路が一致しません");
    if (first.direction === "forward") first.startDistanceM = result.stops[i].distanceM;
    else first.endDistanceM = result.stops[i].distanceM;
    if (last.direction === "forward") last.endDistanceM = result.stops[i + 1].distanceM;
    else last.startDistanceM = result.stops[i + 1].distanceM;
    for (const track of leg.tracks) {
      track.lengthM = track.endDistanceM - track.startDistanceM;
      if (track.lengthM < 0) throw new Error("停止位置により経路の進行方向が逆転します");
    }
    leg.totalDistanceM = leg.tracks.reduce((n, t) => n + t.lengthM, 0);
  }
  result.lengthM = result.totalDistanceM = result.legs.reduce((n, l) => n + l.totalDistanceM, 0);
  return result;
}
