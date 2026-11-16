import { findPhysicalRouteBetweenStops } from "./pathfinding";
import type { MapState } from "./model";
import { deleteOperation, validatePlannedStops } from "./operationSchedule";
import { findSection, resolveStop } from "./stopPosition";
import type {
  CommercialStopType,
  Route,
  RouteLeg,
  RouteStop,
} from "./serviceModel";

export interface CreateRouteStopInput {
  id?: string;
  stationId?: string;
  trackId?: string;
  /** 停車区間の指定。省略時はその線路の最初の区間。 */
  sectionId?: string;
  commercialType?: CommercialStopType;
  dwellSeconds?: number;
  arrivalTime?: string;
  departureTime?: string;
  dayOffset?: number;
}

export function buildRouteStops(state: MapState, stopInputs: CreateRouteStopInput[]): RouteStop[] {
  if (stopInputs.length < 2) {
    throw new Error("経路には2駅以上を指定してください");
  }

  const stops = stopInputs.map((input, index) => {
    const sectionId = input.sectionId ?? state.stations.find((s) => s.id === input.stationId)?.sections.find((s) => s.trackId === input.trackId)?.id;
    if (!sectionId) throw new Error("停車区間がありません。停車区間を指定してください");
    const { station, section } = findSection(state, sectionId);
    if ((input.stationId && station.id !== input.stationId) || (input.trackId && section.trackId !== input.trackId)) throw new Error("指定された停車場・線路の停車区間がありません");
    const commType: CommercialStopType = input.commercialType ?? "stop";
    const dwell = commType === "pass" ? 0 : (input.dwellSeconds ?? 30);

    return {
      id: input.id ?? `rstop-${index + 1}-${station.id}`,
      sequence: index + 1,
      sectionId,
      commercialType: commType,
      dwellSeconds: input.arrivalTime || input.departureTime ? undefined : dwell,
      arrivalTime: input.arrivalTime,
      departureTime: input.departureTime,
      dayOffset: input.dayOffset ?? 0,
    };
  });
  if (new Set(stops.map(stop => stop.id)).size !== stops.length) throw new Error("停車予定IDが重複しています");
  return stops;
}

export function computeRouteLegs(state: MapState, stops: RouteStop[]): { legs: RouteLeg[]; totalDistanceM: number } {
  const legs: RouteLeg[] = [];
  let totalDistanceM = 0;

  for (let i = 0; i < stops.length - 1; i++) {
    const from = resolveStop(state, stops[i]);
    const to = resolveStop(state, stops[i + 1]);

    if (from.stationId === to.stationId) {
      throw new Error("同じ駅を連続して指定することはできません");
    }

    const legResult = findPhysicalRouteBetweenStops(state, from, to);
    legs.push({
      fromStopSequence: from.sequence,
      toStopSequence: to.sequence,
      tracks: legResult.tracks,
      junctionIds: legResult.junctionIds,
      totalDistanceM: legResult.totalDistanceM,
    });
    totalDistanceM += legResult.totalDistanceM;
  }

  return { legs, totalDistanceM };
}

export function createRoute(
  state: MapState,
  payload: {
    id?: string;
    name: string;
    directionName?: string;
    stops: CreateRouteStopInput[];
  }
): { state: MapState; route: Route } {
  const name = payload.name.trim();
  if (!name) throw new Error("経路名を入力してください");

  const directionName = (payload.directionName ?? "下り").trim() || "下り";

  const id = payload.id || `route-${state.nextOperationId++}`;
  if (state.operations[id]) throw new Error(`経路ID ${id} は既に存在します`);

  const stops = buildRouteStops(state, payload.stops);
  const { legs, totalDistanceM } = computeRouteLegs(state, stops);
  validatePlannedStops(stops);

  const now = state.clock.currentTimeMs;
  const route: import('./serviceModel').Operation = {
    calendar: { weekdays: [0,1,2,3,4,5,6] },
    id,
    name,
    directionName,
    stops,
    legs,
    totalDistanceM,
    lengthM: totalDistanceM,
    status: "active",
    createdAtGameTimeMs: now,
    updatedAtGameTimeMs: now,
  };

  state.operations[id] = route;
  return { state, route };
}

export function updateRoute(
  state: MapState,
  payload: {
    id: string;
    name?: string;
    directionName?: string;
    stops?: CreateRouteStopInput[];
  }
): { state: MapState; route: Route; reviewRequiredOperationIds: string[] } {
  const route = state.operations[payload.id];
  if (!route) throw new Error(`ERR_ROUTE_NOT_FOUND: 指定された経路 (${payload.id}) が存在しません`);

  const reviewRequiredOperationIds: string[] = [];

  if (payload.name !== undefined) {
    const name = payload.name.trim();
    if (!name) throw new Error("経路名を空にすることはできません");
    route.name = name;
  }
  if (payload.directionName !== undefined) {
    const dir = payload.directionName.trim();
    if (!dir) throw new Error("方向名を空にすることはできません");
    route.directionName = dir;
  }

  if (payload.stops) {
    const newStops = buildRouteStops(state, payload.stops);
    if (!route.parts) validatePlannedStops(newStops);
    const { legs, totalDistanceM } = route.parts ? { legs: [], totalDistanceM: 0 } : computeRouteLegs(state, newStops);

    route.status = "active";
    route.stops = newStops;
    route.legs = legs;
    route.totalDistanceM = totalDistanceM;
    route.lengthM = totalDistanceM;

    // Flag all dependent operations as requiring review
    for (const op of Object.values(state.operations || {})) {
      if (op.id === route.id) {
        op.requiresReview = true;
        reviewRequiredOperationIds.push(op.id);
      }
    }
  }

  route.updatedAtGameTimeMs = state.clock.currentTimeMs;
  return { state, route, reviewRequiredOperationIds };
}

export function deleteRoute(state: MapState, routeId: string): { state: MapState } {
  const route = state.operations[routeId];
  if (!route) throw new Error(`ERR_ROUTE_NOT_FOUND: 指定された経路 (${routeId}) が存在しません`);

  deleteOperation(state, routeId);
  return { state };
}

export function duplicateReverseRoute(
  state: MapState,
  payload: {
    sourceRouteId: string;
    name?: string;
    directionName?: string;
  }
): { state: MapState; route: Route } {
  const source = state.operations[payload.sourceRouteId];
  if (!source) throw new Error(`ERR_ROUTE_NOT_FOUND: 複製元の経路 (${payload.sourceRouteId}) が存在しません`);
  if (source.parts) throw new Error("参照区間を持つ運行の復路は基準運行の復路を作ってから設定してください");

  const reverseStopsInput: CreateRouteStopInput[] = [...source.stops].reverse().map((st) => ({
    sectionId: st.sectionId,
    commercialType: st.commercialType,
    dwellSeconds: st.dwellSeconds,
  }));

  const name = payload.name?.trim() || `${source.name} (復路)`;
  const directionName = payload.directionName?.trim() || (source.directionName === "下り" ? "上り" : "下り");

  return createRoute(state, {
    name,
    directionName,
    stops: reverseStopsInput,
  });
}
