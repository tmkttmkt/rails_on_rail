import { closestPointOnSegment, sampleTrack } from "./geometry";
import type { MapState, Point, TrackGroup } from "./model";

/**
 * 平行敷設された線路の束どうしを突き合わせる幾何計算。
 * どの線を何番目に繋ぐか（候補の数え方と対応付け）と、
 * プレビュー経路を接続先へ寄せる座標補正だけを持つ。状態は変えない。
 */
export function pairByCenter(ownIds: string[], otherIds: string[]): { ownId: string; otherId: string }[] {
  return pairByAlignment(ownIds, otherIds, centeredConnectionCandidateIndex(ownIds.length, otherIds.length));
}

export function connectionCandidateCount(ownCount: number, otherCount: number): number {
  return ownCount + otherCount - 1;
}

export function centeredConnectionCandidateIndex(ownCount: number, otherCount: number): number {
  return Math.floor((connectionCandidateCount(ownCount, otherCount) - 1) / 2);
}

export function connectionCandidateIndexFromSelectedTrack(ownCount: number, otherIds: string[], selectedTrackId: string): number {
  const selectedIndex = otherIds.indexOf(selectedTrackId);
  if (selectedIndex < 0) return centeredConnectionCandidateIndex(ownCount, otherIds.length);
  const center = (otherIds.length - 1) / 2;
  if (selectedIndex < center) return selectedIndex + ownCount - 1;
  if (selectedIndex > center) return selectedIndex;
  return centeredConnectionCandidateIndex(ownCount, otherIds.length);
}

export function pairByAlignment(ownIds: string[], otherIds: string[], candidateIndex: number): { ownId: string; otherId: string }[] {
  const maximum = connectionCandidateCount(ownIds.length, otherIds.length) - 1;
  const selected = Math.max(0, Math.min(maximum, Math.round(candidateIndex)));
  const shift = selected - (ownIds.length - 1);
  return ownIds.flatMap((ownId, ownIndex) => {
    const otherIndex = ownIndex + shift;
    return otherIndex >= 0 && otherIndex < otherIds.length
      ? [{ ownId, otherId: otherIds[otherIndex] }]
      : [];
  });
}

export function alignPathsToConnection(state: MapState, paths: Point[][], targetTrackId: string, candidateIndex: number, anchor: Point): void {
  const targetIds = groupTrackIds(state, targetTrackId);
  const ownIds = paths.map((_, index) => `preview-${index}`);
  const pairs = pairByAlignment(ownIds, targetIds, candidateIndex);
  if (pairs.length === 0) return;
  const clickedIndex = targetIds.indexOf(targetTrackId);
  const pair = [...pairs].sort((a, b) => Math.abs(targetIds.indexOf(a.otherId) - clickedIndex) - Math.abs(targetIds.indexOf(b.otherId) - clickedIndex))[0];
  const ownIndex = ownIds.indexOf(pair.ownId);
  const target = state.tracks.find((track) => track.id === pair.otherId);
  if (ownIndex < 0 || !target) return;
  const targetPoint = nearestPointOnPath(sampleTrack(target), anchor);
  const shift = { x: targetPoint.x - paths[ownIndex][0].x, y: targetPoint.y - paths[ownIndex][0].y };
  for (const path of paths) for (const point of path) { point.x += shift.x; point.y += shift.y; }
}

export function alignPathEndsToConnection(state: MapState, paths: Point[][], targetTrackId: string, candidateIndex: number, anchor: Point): void {
  const targetIds = orderedEndTargetIds(state, targetTrackId, paths, anchor);
  const targetPoints = targetIds.map((id) => {
    const target = state.tracks.find((track) => track.id === id);
    return target ? nearestPointOnPath(sampleTrack(target), anchor) : anchor;
  });
  const shift = Math.max(0, Math.min(connectionCandidateCount(paths.length, targetIds.length) - 1, Math.round(candidateIndex))) - (paths.length - 1);
  for (let ownIndex = 0; ownIndex < paths.length; ownIndex += 1) {
    if (paths[ownIndex].length === 0) continue;
    const path = paths[ownIndex];
    const targetIndex = ownIndex + shift;
    const targetPoint = extrapolatedBundlePoint(targetPoints, targetIndex, paths, ownIndex);
    const currentEnd = path.at(-1)!;
    const correction = { x: targetPoint.x - currentEnd.x, y: targetPoint.y - currentEnd.y };
    const distances = [0];
    for (let index = 1; index < path.length; index += 1) {
      distances.push(distances[index - 1] + Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y));
    }
    const totalLength = distances.at(-1)!;
    for (let index = 0; index < path.length; index += 1) {
      const progress = totalLength > 1e-9 ? distances[index] / totalLength : index / Math.max(1, path.length - 1);
      // Smoothstep has zero slope at both ends, so distributing the lateral
      // correction does not create a kink at either connection tangent.
      const weight = progress * progress * (3 - 2 * progress);
      path[index] = {
        x: path[index].x + correction.x * weight,
        y: path[index].y + correction.y * weight,
      };
    }
  }
}

export function orderedEndTargetIds(state: MapState, targetTrackId: string, paths: Point[][], anchor: Point): string[] {
  const targetIds = groupTrackIds(state, targetTrackId);
  if (targetIds.length < 2 || paths.length < 2) return targetIds;
  const targetPoints = targetIds.map((id) => {
    const target = state.tracks.find((track) => track.id === id);
    return target ? nearestPointOnPath(sampleTrack(target), anchor) : anchor;
  });
  const firstPathEnd = paths[0].at(-1)!;
  const lastPathEnd = paths.at(-1)!.at(-1)!;
  const directCost = pointDistance(firstPathEnd, targetPoints[0]) + pointDistance(lastPathEnd, targetPoints.at(-1)!);
  const reverseCost = pointDistance(firstPathEnd, targetPoints.at(-1)!) + pointDistance(lastPathEnd, targetPoints[0]);
  return reverseCost < directCost ? [...targetIds].reverse() : targetIds;
}

function pointDistance(first: Point, second: Point): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function extrapolatedBundlePoint(targetPoints: Point[], targetIndex: number, paths: Point[][], ownIndex: number): Point {
  if (targetPoints.length === 0) return paths[ownIndex].at(-1)!;
  if (targetIndex >= 0 && targetIndex < targetPoints.length) return targetPoints[targetIndex];
  let spacing: Point;
  let edgeIndex: number;
  if (targetPoints.length >= 2 && targetIndex < 0) {
    spacing = { x: targetPoints[1].x - targetPoints[0].x, y: targetPoints[1].y - targetPoints[0].y };
    edgeIndex = 0;
  } else if (targetPoints.length >= 2) {
    const last = targetPoints.length - 1;
    spacing = { x: targetPoints[last].x - targetPoints[last - 1].x, y: targetPoints[last].y - targetPoints[last - 1].y };
    edgeIndex = last;
  } else {
    const neighborIndex = ownIndex > 0 ? ownIndex - 1 : ownIndex + 1;
    const ownEnd = paths[ownIndex].at(-1)!;
    const neighborEnd = paths[neighborIndex]?.at(-1);
    spacing = neighborEnd
      ? ownIndex > 0
        ? { x: ownEnd.x - neighborEnd.x, y: ownEnd.y - neighborEnd.y }
        : { x: neighborEnd.x - ownEnd.x, y: neighborEnd.y - ownEnd.y }
      : { x: 0, y: 0 };
    edgeIndex = 0;
  }
  const edge = targetPoints[edgeIndex];
  const offset = targetIndex - edgeIndex;
  return { x: edge.x + spacing.x * offset, y: edge.y + spacing.y * offset };
}

export function findTrackGroup(state: MapState, trackId: string): TrackGroup | undefined {
  return state.trackGroups.find((group) => group.trackIds.includes(trackId));
}

export function groupTrackIds(state: MapState, trackId: string): string[] {
  return findTrackGroup(state, trackId)?.trackIds ?? [trackId];
}

function nearestPointOnPath(points: Point[], point: Point): Point {
  let nearest = points[0] ?? point;
  let distance = Infinity;
  for (let index = 0; index < points.length - 1; index += 1) {
    const candidate = closestPointOnSegment(point, points[index], points[index + 1]);
    if (candidate.distance < distance) { nearest = candidate.point; distance = candidate.distance; }
  }
  return nearest;
}
