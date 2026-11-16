import type { MapState, Route, RouteTraversalTrack } from "./model";
import { findStationRoute } from "./operations";
import { buildRouteStops, computeRouteLegs, type CreateRouteStopInput } from "./routeDomain";
export type { CreateRouteStopInput } from "./routeDomain";


export function findPhysicalRouteBetweenStops(
  state: MapState,
  fromStop: { stationId: string; trackId?: string; distanceM?: number },
  toStop: { stationId: string; trackId?: string; distanceM?: number }
): { tracks: RouteTraversalTrack[]; junctionIds: string[]; totalDistanceM: number } {
  const traversals = findStationRoute(state, fromStop.stationId, toStop.stationId, { from: fromStop, to: toStop });
  const tracks: RouteTraversalTrack[] = traversals.map((t) => {
    const dir: "forward" | "reversed" = t.fromDistanceM <= t.toDistanceM ? "forward" : "reversed";
    const startM = Math.min(t.fromDistanceM, t.toDistanceM);
    const endM = Math.max(t.fromDistanceM, t.toDistanceM);
    const len = endM - startM;
    return {
      trackId: t.trackId,
      direction: dir,
      startDistanceM: startM,
      endDistanceM: endM,
      lengthM: len,
    };
  });
  const totalDistanceM = tracks.reduce((sum, tr) => sum + tr.lengthM, 0);
  return { tracks, junctionIds: [], totalDistanceM };
}

export function buildOperationRoute(state: MapState, payload: { id?: string; directionName?: string; name: string; stops: CreateRouteStopInput[] }): Route {
  const name = payload.name.trim();
  if (!name) throw new Error("運行経路名を入力してください");
  const stops = buildRouteStops(state, payload.stops);
  const { legs, totalDistanceM } = computeRouteLegs(state, stops);
  return { id: payload.id || `route-${state.nextOperationId}`, name, directionName: payload.directionName || "下り", stops, legs, lengthM: totalDistanceM, totalDistanceM, status: "active" };
}
