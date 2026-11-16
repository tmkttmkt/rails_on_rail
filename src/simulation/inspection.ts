import { analyzeLine, TANGENT_ANGLE_TOLERANCE_RAD, TURNOUT_JUNCTION_ANGLE_TOLERANCE_RAD, TURNOUT_TANGENT_BASELINE_M, calculateTangentAngleDifferenceRad, closestPointOnSegment, getTrackPortTangent, isTangentContinuous, sampleTrack } from "./geometry";
import type { MapState, Point, TrackJunctionPortLocation } from "./model";

export interface TrackRadiusInspection {
  trackId: string;
  geometry: "straight" | "curve";
  minimumRadiusM: number | null;
}

export interface MapRadiusInspection {
  tracks: TrackRadiusInspection[];
  minimumRadiusM: number | null;
  topology: MapTopologyInspection;
}

export interface UnconnectedEndpointInspection {
  trackId: string;
  endpoint: "start" | "end";
  point: Point;
}

export interface NearMissInspection extends UnconnectedEndpointInspection {
  nearTrackId: string;
  distanceM: number;
}

export interface InvalidConnectionDetail {
  junctionId: string;
  trackId1: string;
  location1: TrackJunctionPortLocation;
  trackId2: string;
  location2: TrackJunctionPortLocation;
  angleDifferenceDeg: number;
}

export interface MapTopologyInspection {
  connectedComponents: string[][];
  isolatedTrackIds: string[];
  unconnectedEndpoints: UnconnectedEndpointInspection[];
  nearMisses: NearMissInspection[];
  invalidConnections: InvalidConnectionDetail[];
}

export function inspectTrackRadii(state: Pick<MapState, "tracks" | "junctions">): MapRadiusInspection {
  const tracks = state.tracks.map((track): TrackRadiusInspection => ({
    trackId: track.id,
    geometry: track.geometry,
    minimumRadiusM: analyzeLine(sampleTrack(track)).minimumRadiusM,
  }));
  const finiteRadii = tracks.flatMap((track) => track.minimumRadiusM === null ? [] : [track.minimumRadiusM]);
  return {
    tracks,
    minimumRadiusM: finiteRadii.length > 0 ? Math.min(...finiteRadii) : null,
    topology: inspectTopology(state),
  };
}

// 転てつ器が受け持つ接続点では角度変化を許容する。平坦な継目の5度制限は
// 角度を扱う装置が無いことを前提としており、転てつ器はその装置そのものである。
//
// ここでは最も急な番数を包含する一律の許容を使う。番数ごとの精密な判定は
// 転てつ器カタログを持つコマンド層（turnout.attach）が行う。検査層を
// カタログから切り離すのは、vite.config.ts がこのモジュールを取り込んでおり
// YAML依存を持ち込めないためでもある。
function junctionToleranceRad(state: Pick<MapState, "junctions">, junctionId: string): number {
  const governed = state.junctions.some((item) => item.id === junctionId && item.kind === "turnout");
  return governed ? TURNOUT_JUNCTION_ANGLE_TOLERANCE_RAD : TANGENT_ANGLE_TOLERANCE_RAD;
}

function inspectTopology(state: Pick<MapState, "tracks" | "junctions">): MapTopologyInspection {
  const adjacency = new Map(state.tracks.map((track) => [track.id, new Set<string>()]));
  const connectedEnds = new Set<string>();
  const invalidConnections: InvalidConnectionDetail[] = [];
  const recordedInvalidPairs = new Set<string>();

  for (const junction of state.junctions ?? []) {
    const governedByTurnout = junction.kind === "turnout";
    for (let i = 0; i < junction.ports.length; i += 1) {
      const port = junction.ports[i];
      const track1 = state.tracks.find((t) => t.id === port.trackId);
      for (let j = i + 1; j < junction.ports.length; j += 1) {
        const other = junction.ports[j];
        if (port.trackId === other.trackId) continue;
        const track2 = state.tracks.find((t) => t.id === other.trackId);

        let isContinuous = true;
        let angleDiffDeg = 0;

        if (track1 && track2) {
          // 転てつ器が受け持つ接続点では、コマンド層と同じ基線長で向きを測る
          const baseline = governedByTurnout ? TURNOUT_TANGENT_BASELINE_M : 0;
          const tangent1 = getTrackPortTangent(track1, port.location, port.distanceM, baseline);
          const tangent2 = getTrackPortTangent(track2, other.location, other.distanceM, baseline);
          const angleDiffRad = calculateTangentAngleDifferenceRad(tangent1, tangent2);
          angleDiffDeg = angleDiffRad * (180 / Math.PI);
          isContinuous = isTangentContinuous(tangent1, tangent2, junctionToleranceRad(state, junction.id));
        }

        if (isContinuous) {
          adjacency.get(port.trackId)?.add(other.trackId);
          adjacency.get(other.trackId)?.add(port.trackId);
          if (port.location === "start" || port.location === "end") connectedEnds.add(`${port.trackId}:${port.location}`);
          if (other.location === "start" || other.location === "end") connectedEnds.add(`${other.trackId}:${other.location}`);
        } else {
          const pairKey = `${junction.id}:${[port.trackId, other.trackId].sort().join(":")}`;
          if (!recordedInvalidPairs.has(pairKey)) {
            recordedInvalidPairs.add(pairKey);
            invalidConnections.push({
              junctionId: junction.id,
              trackId1: port.trackId,
              location1: port.location,
              trackId2: other.trackId,
              location2: other.location,
              angleDifferenceDeg: Math.round(angleDiffDeg * 10) / 10,
            });
          }
        }
      }
    }
  }

  const connectedComponents: string[][] = [];
  const visited = new Set<string>();
  for (const track of state.tracks) {
    if (visited.has(track.id)) continue;
    const component: string[] = [];
    const pending = [track.id];
    visited.add(track.id);
    while (pending.length > 0) {
      const current = pending.pop()!;
      component.push(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) { visited.add(neighbor); pending.push(neighbor); }
      }
    }
    connectedComponents.push(component.sort(trackIdOrder));
  }
  const componentByTrackId = new Map<string, number>();
  connectedComponents.forEach((component, componentIndex) => component.forEach((trackId) => componentByTrackId.set(trackId, componentIndex)));
  const unconnectedEndpoints = state.tracks.flatMap((track): UnconnectedEndpointInspection[] => {
    const path = sampleTrack(track);
    return (["start", "end"] as const).flatMap((endpoint) => connectedEnds.has(`${track.id}:${endpoint}`) ? [] : [{
      trackId: track.id,
      endpoint,
      point: { ...(endpoint === "start" ? path[0] : path.at(-1)!) },
    }]);
  });
  const nearMisses = unconnectedEndpoints.flatMap((endpoint): NearMissInspection[] => {
    let nearest: { trackId: string; distanceM: number } | null = null;
    for (const track of state.tracks) {
      if (track.id === endpoint.trackId) continue;
      if (componentByTrackId.get(track.id) === componentByTrackId.get(endpoint.trackId)) continue;
      const path = sampleTrack(track);
      for (let index = 0; index < path.length - 1; index += 1) {
        const distanceM = closestPointOnSegment(endpoint.point, path[index], path[index + 1]).distance;
        if (!nearest || distanceM < nearest.distanceM) nearest = { trackId: track.id, distanceM };
      }
    }
    return nearest && nearest.distanceM <= 2
      ? [{ ...endpoint, nearTrackId: nearest.trackId, distanceM: nearest.distanceM }]
      : [];
  });
  return {
    connectedComponents: connectedComponents.sort((a, b) => b.length - a.length),
    isolatedTrackIds: state.tracks.filter((track) => (adjacency.get(track.id)?.size ?? 0) === 0).map((track) => track.id),
    unconnectedEndpoints,
    nearMisses,
    invalidConnections,
  };
}

function trackIdOrder(first: string, second: string): number {
  return Number(first.match(/\d+$/)?.[0] ?? 0) - Number(second.match(/\d+$/)?.[0] ?? 0) || first.localeCompare(second);
}
