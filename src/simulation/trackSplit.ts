import { analyzeLine, sampleTrack } from "./geometry";
import { assignSectionIds } from "./stationPlaces";
import { getRuntimeFormation } from "./fleet";
import type { CantPoint, MapState, Point, Track, TrackJunctionPortLocation } from "./model";
import type { RouteTraversalTrack } from "./serviceModel";

/** 分割でできる各線路の最小長。これ未満になる位置では分けない。 */
export const MIN_SPLIT_PART_M = 1;

function pathDistances(points: Point[]): number[] {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  return distances;
}

function pointAt(points: Point[], distances: number[], distance: number): Point {
  for (let index = 0; index < points.length - 1; index += 1) {
    if (distance > distances[index + 1]) continue;
    const segment = distances[index + 1] - distances[index];
    const ratio = segment <= 1e-9 ? 0 : (distance - distances[index]) / segment;
    return {
      x: points[index].x + (points[index + 1].x - points[index].x) * ratio,
      y: points[index].y + (points[index + 1].y - points[index].y) * ratio,
    };
  }
  return { ...points[points.length - 1] };
}

/** 距離で切った部分の線形。切り口には点を作る。 */
function slicePath(points: Point[], distances: number[], startM: number, endM: number): Point[] {
  const result = [pointAt(points, distances, startM)];
  for (let index = 1; index < points.length - 1; index += 1) {
    if (distances[index] > startM && distances[index] < endM) result.push({ ...points[index] });
  }
  result.push(pointAt(points, distances, endM));
  return result;
}

/** 切り口のカントを補間し、前後へ分ける。後ろ側は距離を詰める。 */
function splitCant(profile: CantPoint[], cutM: number): { before: CantPoint[]; after: CantPoint[] } {
  const sorted = [...profile].sort((a, b) => a.distanceM - b.distanceM);
  const cantAt = (distance: number): number => {
    if (!sorted.length) return 0;
    if (distance <= sorted[0].distanceM) return sorted[0].cantMm;
    for (let index = 0; index < sorted.length - 1; index += 1) {
      const current = sorted[index], next = sorted[index + 1];
      if (distance > next.distanceM) continue;
      const span = next.distanceM - current.distanceM;
      return span <= 1e-9 ? next.cantMm : current.cantMm + (next.cantMm - current.cantMm) * (distance - current.distanceM) / span;
    }
    return sorted[sorted.length - 1].cantMm;
  };
  const cutCant = cantAt(cutM);
  return {
    before: [...sorted.filter((point) => point.distanceM < cutM), { distanceM: cutM, cantMm: cutCant }],
    after: [{ distanceM: 0, cantMm: cutCant }, ...sorted.filter((point) => point.distanceM > cutM).map((point) => ({ ...point, distanceM: point.distanceM - cutM }))],
  };
}

const portLocation = (distanceM: number, lengthM: number): TrackJunctionPortLocation =>
  distanceM <= 1e-6 ? "start" : distanceM >= lengthM - 1e-6 ? "end" : "interior";

/**
 * 1本の線路を指定の距離で2本に分ける。形状は変えず、切り口へ継目の接続点を作る。
 *
 * 線路の距離を参照しているもの（接続点・停車区間・配置車両・走行区間）は、
 * どちらの線路の距離かへ読み替える。またいでいるものは分けられる場合だけ分け、
 * 分けられないものは理由を出して拒否する。
 */
export function splitTrack(state: MapState, trackId: string, distanceM: number): string {
  const track = state.tracks.find((item) => item.id === trackId);
  if (!track) throw new Error("線路が存在しません");
  const path = sampleTrack(track);
  const distances = pathDistances(path);
  const totalM = distances.at(-1) ?? 0;
  if (!Number.isFinite(distanceM) || distanceM < MIN_SPLIT_PART_M || distanceM > totalM - MIN_SPLIT_PART_M) {
    throw new Error(`分割位置は線路の両端から${MIN_SPLIT_PART_M} m以上内側にしてください（この線路は${totalM.toFixed(1)} m）`);
  }

  // 運行中の列車が通る線路は、走行位置の参照がずれるため分けない。
  for (const train of state.operatingTrains) {
    if (train.state === "completed") continue;
    const operation = state.operations[train.operationId];
    if (operation?.legs.some((leg) => leg.tracks.some((item) => item.trackId === trackId))) {
      throw new Error(`運行中の列車「${train.name}」がこの線路を通るため分割できません。運行の終了後に分割してください`);
    }
  }
  if (state.yard?.cuts.some((cut) => [...cut.spans, ...(cut.move?.spans ?? [])].some((span) => span.trackId === trackId))) {
    throw new Error("操車中の編成がこの線路にあるため分割できません");
  }
  const straddling = state.vehiclePlacements.find((placement) =>
    placement.trackId === trackId && placement.occupiedStartDistanceM < distanceM && placement.occupiedEndDistanceM > distanceM);
  if (straddling) {
    const formation = getRuntimeFormation(state.fleet, straddling.formationId);
    throw new Error(`配置されている編成（${formation?.name ?? straddling.formationId}）が分割位置をまたいでいます。車両を移動してください`);
  }
  for (const station of state.stations) {
    for (const section of station.sections) {
      if (section.trackId !== trackId || section.startM >= distanceM || section.endM <= distanceM) continue;
      if (section.stopRules?.length) {
        throw new Error(`停車場「${station.name}」の停車区間に停止位置ルールがあり、分割位置がその区間の中にあります。先にルールを解除してください`);
      }
      if (distanceM - section.startM < MIN_SPLIT_PART_M || section.endM - distanceM < MIN_SPLIT_PART_M) {
        throw new Error(`停車場「${station.name}」の停車区間が${MIN_SPLIT_PART_M} m未満に割れます。別の位置で分割してください`);
      }
    }
  }

  const headPath = slicePath(path, distances, 0, distanceM);
  const tailPath = slicePath(path, distances, distanceM, totalM);
  const headLengthM = analyzeLine(headPath).lengthM, tailLengthM = analyzeLine(tailPath).lengthM;
  const cutPoint = pointAt(path, distances, distanceM);
  const previous = pointAt(path, distances, Math.max(0, distanceM - 0.5));
  const tangentLength = Math.hypot(cutPoint.x - previous.x, cutPoint.y - previous.y) || 1;
  const cutTangent: Point = { x: (cutPoint.x - previous.x) / tangentLength, y: (cutPoint.y - previous.y) / tangentLength };
  const cant = splitCant(track.engineering.cantProfile, distanceM);

  const tailId = `track-${state.nextTrackId++}`;
  const junctionId = `junction-${state.nextJunctionId++}`;
  const head: Track = {
    ...structuredClone(track),
    points: headPath,
    resolvedPath: true,
    endTangent: cutTangent,
    endConnection: { trackId: tailId, junctionId },
    engineering: { ...structuredClone(track.engineering), builtMinimumRadiusM: analyzeLine(headPath).minimumRadiusM, cantProfile: cant.before },
  };
  const tail: Track = {
    ...structuredClone(track),
    id: tailId,
    points: tailPath,
    resolvedPath: true,
    startTangent: cutTangent,
    startConnection: { trackId: track.id, junctionId },
    engineering: { ...structuredClone(track.engineering), builtMinimumRadiusM: analyzeLine(tailPath).minimumRadiusM, cantProfile: cant.after },
  };
  if (!track.endConnection) delete tail.endConnection;
  if (!track.startConnection) delete head.startConnection;

  state.tracks.splice(state.tracks.findIndex((item) => item.id === trackId), 1, head, tail);

  // 既存の接続点は、切り口のどちら側かで読み替える。
  for (const junction of state.junctions) {
    for (const port of junction.ports) {
      if (port.trackId !== trackId) continue;
      if (port.distanceM <= distanceM) {
        port.location = portLocation(port.distanceM, headLengthM);
      } else {
        port.trackId = tailId;
        port.distanceM -= distanceM;
        port.location = portLocation(port.distanceM, tailLengthM);
      }
    }
    if (junction.kind !== "turnout") continue;
    const stillHead = junction.ports.some((port) => port.trackId === trackId);
    if (junction.throughTrackId === trackId && !stillHead) junction.throughTrackId = tailId;
    if (junction.divergingTrackId === trackId && !stillHead) junction.divergingTrackId = tailId;
  }
  state.junctions.push({
    id: junctionId,
    kind: "joint",
    position: cutPoint,
    ports: [
      { trackId: head.id, location: "end", distanceM: headLengthM },
      { trackId: tailId, location: "start", distanceM: 0 },
    ],
  });
  // 切り口の向こう側へ繋がっていた線路の参照を、尾側へ付け替える。
  for (const other of state.tracks) {
    if (other.id === head.id || other.id === tailId) continue;
    for (const key of ["startConnection", "endConnection"] as const) {
      const connection = other[key];
      if (!connection || connection.trackId !== trackId) continue;
      const junction = state.junctions.find((item) => item.id === connection.junctionId);
      if (junction?.ports.some((port) => port.trackId === tailId)) connection.trackId = tailId;
    }
  }

  for (const station of state.stations) {
    station.sections = station.sections.flatMap((section) => {
      if (section.trackId !== trackId) return [section];
      if (section.endM <= distanceM) return [section];
      if (section.startM >= distanceM) return [{ ...section, trackId: tailId, startM: section.startM - distanceM, endM: section.endM - distanceM }];
      // またいだ区間は線路ごとに分ける。元のIDは手前側へ残し、経路の参照を保つ。
      const tailSection = assignSectionIds(station, [{ trackId: tailId, startM: 0, endM: section.endM - distanceM }])[0];
      return [{ ...section, endM: distanceM }, tailSection];
    });
  }

  for (const placement of state.vehiclePlacements) {
    if (placement.trackId !== trackId || placement.occupiedStartDistanceM < distanceM) continue;
    placement.trackId = tailId;
    placement.centerDistanceM -= distanceM;
    placement.occupiedStartDistanceM -= distanceM;
    placement.occupiedEndDistanceM -= distanceM;
  }

  for (const operation of Object.values(state.operations)) {
    for (const leg of operation.legs) {
      leg.tracks = leg.tracks.flatMap((item): RouteTraversalTrack[] => {
        if (item.trackId !== trackId) return [item];
        if (item.endDistanceM <= distanceM) return [item];
        if (item.startDistanceM >= distanceM) {
          return [{ ...item, trackId: tailId, startDistanceM: item.startDistanceM - distanceM, endDistanceM: item.endDistanceM - distanceM }];
        }
        const headPart: RouteTraversalTrack = { ...item, endDistanceM: distanceM, lengthM: distanceM - item.startDistanceM };
        const tailPart: RouteTraversalTrack = { ...item, trackId: tailId, startDistanceM: 0, endDistanceM: item.endDistanceM - distanceM, lengthM: item.endDistanceM - distanceM };
        // 進行方向の順に並べる。逆向きは尾側から手前側へ走る。
        return item.direction === "reversed" ? [tailPart, headPart] : [headPart, tailPart];
      });
    }
  }

  for (const group of state.trackGroups) {
    const index = group.trackIds.indexOf(trackId);
    if (index >= 0) group.trackIds.splice(index + 1, 0, tailId);
  }

  return `線路${trackId.replace("track-", "")}を分割しました（${headLengthM.toFixed(1)} m ＋ ${tailLengthM.toFixed(1)} m、切り口に継目を作成）`;
}
