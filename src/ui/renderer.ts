import { PLACE_COLORS, bufferedHull, complexRanges, placeRangePoints, stationComplexBounds, usableSpans } from "../simulation/stationPlaces";
import { yardFormation, yardVehicle, yardVehicleIds } from "../simulation/yardFleet";
import { SPECIAL_FACILITY_LABELS, getFormationOperationalStatus, worldToScreen, type Camera, type MapState, type Point, type Viewport } from "../simulation/model";
import { closestPointOnSegment, createParallelLines, sampleTrack, analyzeTrackLines } from "../simulation/geometry";
import type { TrackGeometry } from "../simulation/model";
import { trackCatalog } from "../data/trackCatalog";
import { yardPoint, spanLength } from "../simulation/yard";
import { alignPathEndsToConnection, alignPathsToConnection, findTrackGroup } from "../simulation/trackBundle";

export interface PlacementPreviewState {
  formationId: string;
  formationName: string;
  formationLengthM: number;
  trackId: string;
  stationId: string;
  stationName: string;
  centerDistanceM: number;
  occupiedStartDistanceM: number;
  occupiedEndDistanceM: number;
  orientation: "forward" | "reversed";
  isValid: boolean;
  errorMessage?: string;
}

export interface RenderState {
  stationEditId?: string | null;
  showStationEditHandles?: boolean;
  stationStopDraft?: { stationId?: string; trackId: string; fixedM: number; sectionId?: string } | null;
  showStationPlaces?: boolean;
  selectedStationComplexId?: string | null;
  selectedPlaceId?: string | null;
  draftPoints: Point[];
  pointerWorld: Point | null;
  selectedTrackIds: string[];
  selectedStationIds: string[];
  draftGeometry: TrackGeometry;
  snapPoint: Point | null;
  draftStartTangent: Point | null;
  draftEndTangent: Point | null;
  draftTrackCount: number;
  draftTrackSpacing: number;
  draftGaugeMm: number;
  draftStartConnectionTrackId: string | null;
  draftEndConnectionTrackId: string | null;
  draftEndConnectionFixed: boolean;
  draftConnectionAlignmentIndex: number;
  draftEndConnectionAlignmentIndex: number;
  stationRangeStart: { trackId: string; position: Point } | null;
  stationScope: "single" | "bundle";
  placementPreview?: PlacementPreviewState | null;
  routeBuilderPreview?: { legs: any[]; isValid: boolean } | null;
  /** 運行の作成・編集で選んでいる停車地点。停車区間と駅の印を線路色で囲う。 */
  routeStops?: { stationId?: string; sectionId?: string }[] | null;
  /** ドラッグ中の範囲選択の矩形（画面座標）。 */
  selectionBox?: { start: Point; current: Point } | null;
}

/** 経路の線と同じ緑。運行で選んだ停車地点の囲みに使う。 */
const ROUTE_COLOR = "#10b981";

export function drawMap(
  context: CanvasRenderingContext2D,
  state: MapState,
  camera: Camera,
  renderState: RenderState,
): void {
  const viewport = { width: context.canvas.width, height: context.canvas.height };
  context.clearRect(0, 0, viewport.width, viewport.height);
  context.fillStyle = "#d9dde0";
  context.fillRect(0, 0, viewport.width, viewport.height);

  // カメラ回転を Canvas 変換行列で適用
  context.save();
  const cx = viewport.width / 2;
  const cy = viewport.height / 2;
  context.translate(cx, cy);
  context.rotate(-camera.rotation);
  context.translate(-cx, -cy);

  drawGrid(context, camera, viewport);

  // グループの折りたたみは全モード共通の表示判断。用途領域の色面・番号は施設タブだけに保つ。
  const collapsedComplexes = collapsedStationComplexes(state, camera);
  const collapsedStations = collapsedStationIds(state, collapsedComplexes);
  // 色面・番号を実際に描いている停車場だけ、駅部品の代わりに色面表示へ置き換える。
  // 施設タブで他グループを選んでいる間も、そのグループの駅部品は消さない。
  const territoryStations = new Set(visiblePlaces(state, renderState, collapsedComplexes).filter((place) => place.role !== "platform").map((place) => place.id));

  if (renderState.showStationPlaces) drawStationPlaceTerritories(context,state,camera,viewport,renderState,collapsedComplexes);

  for (const track of state.tracks) {
    const gaugeM = trackCatalog.getGauge(track.specification.gaugeId).gaugeMm / 1000;
    drawTrack(context, sampleTrack(track), camera, viewport, gaugeM, renderState.selectedTrackIds.includes(track.id), false);
  }
  for (const plan of Object.values(state.operations)) {
    const route = getResolvedRoute(state, plan.id)!;
    for (const leg of route.legs || []) {
      for (const traversal of leg.tracks || []) {
        const track = state.tracks.find((item) => item.id === traversal.trackId);
        if (!track) continue;
        const points = slicePathByDistance(sampleTrack(track), traversal.startDistanceM, traversal.endDistanceM);
        if (points.length >= 2) strokePolyline(context, points, camera, viewport, "rgba(48,104,158,.55)", 2, [5, 4]);
      }
    }
  }

  // Draw Live Preflight Route Overlay when in Route Builder Mode
  if (renderState.routeBuilderPreview && renderState.routeBuilderPreview.legs) {
    const color = renderState.routeBuilderPreview.isValid ? "#10b981" : "#ef4444";
    for (const leg of renderState.routeBuilderPreview.legs) {
      for (const traversal of leg.tracks || []) {
        const track = state.tracks.find((item) => item.id === traversal.trackId);
        if (!track) continue;
        const points = slicePathByDistance(sampleTrack(track), traversal.startDistanceM, traversal.endDistanceM);
        if (points.length >= 2) strokePolyline(context, points, camera, viewport, color, 6);
      }
    }
  }

  // 停車場ごとに囲む停車区間。番線未指定の地点はその停車場の全区間を囲む。
  const routeStopSections = new Map<string, Set<string> | null>();
  for (const stop of renderState.routeStops ?? []) {
    if (!stop.stationId) continue;
    const current = routeStopSections.get(stop.stationId);
    if (current === null) continue;
    if (!stop.sectionId) { routeStopSections.set(stop.stationId, null); continue; }
    if (current) current.add(stop.sectionId);
    else routeStopSections.set(stop.stationId, new Set([stop.sectionId]));
  }
  for (const station of state.stations) {
    const selected = renderState.selectedStationIds.includes(station.id);
    const inRoute = routeStopSections.has(station.id);
    const routeSections = routeStopSections.get(station.id) ?? null;
    for (const stopPoint of usableSpans(state, station)) {
      const track = state.tracks.find((item) => item.id === stopPoint.trackId);
      if (!track) continue;
      for (const span of [stopPoint]) {
        const stationRange = slicePathByDistance(sampleTrack(track), span.startM, span.endM);
        if (stationRange.length >= 2) {
          // 運行で選んだ停車区間は線路色の緑で囲う。番線まで選んでいる場合はその区間だけ。
          if (inRoute && (routeSections === null || routeSections.has(span.sectionId))) {
            strokePolyline(context, stationRange, camera, viewport, ROUTE_COLOR, station.role === "platform" ? 13 : 9);
          }
          // 旅客の乗降がある駅は強調し、側線の停車場（留置・引上げ・検修・信号場）は
          // 控えめに描く。構内は停車地点が多く、同じ強調では地図が読めなくなる。
          if (station.role === "platform") {
            strokePolyline(context, stationRange, camera, viewport, selected ? "#a8322a" : "#d5a642", 7);
            strokePolyline(context, stationRange, camera, viewport, "#f4f0df", 3);
          } else {
            strokePolyline(context, stationRange, camera, viewport, selected ? "#a8322a" : "#9aa7b4", 3);
          }
        }
      }
    }
    // 折りたたみ中のグループは駅部品の代わりにグループを描く。拡大して展開したら駅部品へ戻す。
    if (collapsedStations.has(station.id)) continue;
    if (renderState.showStationPlaces && territoryStations.has(station.id)) continue;
    drawStation(context, station.position, station.unresolvedReason ? `${station.name}（ホーム未確定）` : station.name, camera, viewport, selected, inRoute);
  }
  drawStationComplexSymbols(context,state,camera,viewport,renderState,collapsedComplexes);
  for (const facility of state.specialFacilities) {
    if (facility.complexId && collapsedComplexes.has(facility.complexId) && facility.id !== renderState.selectedPlaceId) continue;
    if (renderState.showStationPlaces && renderState.selectedStationComplexId && facility.complexId !== renderState.selectedStationComplexId) continue;
    const point = worldToScreen(facility.position, camera, viewport);
    const selected = facility.id === renderState.selectedPlaceId;
    context.beginPath();
    context.rect(point.x - 8, point.y - 8, 16, 16);
    context.fillStyle = selected ? "#a8322a" : "#8c5960";
    context.fill();
    context.strokeStyle = "#fff"; context.lineWidth = 1.5; context.stroke();
    context.font = "bold 11px sans-serif"; context.textAlign = "center"; context.textBaseline = "middle";
    context.fillStyle = "#fff"; context.fillText(SPECIAL_FACILITY_LABELS[facility.kind][0], point.x, point.y);
    context.textAlign = "left"; context.textBaseline = "bottom";
    context.strokeStyle = "#fff"; context.lineWidth = 3; context.strokeText(facility.name, point.x + 12, point.y - 5);
    context.fillStyle = "#6b3840"; context.fillText(facility.name, point.x + 12, point.y - 5);
  }
  if (renderState.showStationPlaces) drawStationPlaceNumbers(context,state,camera,viewport,renderState,collapsedComplexes);
  if (state.yard) {
    for (const role of state.yard.roles) drawStation(context, yardPoint(state, role.trackId, role.distanceM), role.name, camera, viewport, false);
    for (const cut of state.yard.cuts) {
      for (const s of cut.move?.spans ?? []) {
        const track = state.tracks.find((t) => t.id === s.trackId)!;
        strokePolyline(context, slicePathByDistance(sampleTrack(track), Math.min(s.fromM, s.toM), Math.max(s.fromM, s.toM)), camera, viewport, "#8b3fb2", 3, [4, 4]);
      }
      let offset = 0;
      for (const id of yardVehicleIds(state, cut)) {
        const vehicle = yardVehicle(state, id);
        let cursor = 0;
        for (const s of cut.spans) {
          const length = spanLength(s), from = Math.max(offset, cursor), to = Math.min(offset + vehicle.lengthM, cursor + length);
          if (to > from) {
            const sign = Math.sign(s.toM - s.fromM), track = state.tracks.find((t) => t.id === s.trackId)!;
            const fromM = s.fromM + sign * (from - cursor), toM = s.fromM + sign * (to - cursor);
            const points = slicePathByDistance(sampleTrack(track), Math.min(fromM, toM), Math.max(fromM, toM));
            strokePolyline(context, points, camera, viewport, "#fff", 11);
            strokePolyline(context, points, camera, viewport, vehicle.powered ? "#b42d39" : vehicle.destination === "A方面" ? "#2369bd" : "#c87b16", 8);
          }
          cursor += length;
        }
        offset += vehicle.lengthM;
      }
      const head = cut.spans.at(-1)!;
      drawPlacedFormation(context, yardPoint(state, head.trackId, head.toM), yardFormation(state, cut).name, cut.move ? "operating" : "placed", camera, viewport);
    }
  }
  for (const placement of state.vehiclePlacements) {
    const track = state.tracks.find((item) => item.id === placement.trackId);
    if (!track) continue;
    const formation = getRuntimeFormation(state.fleet, placement.formationId);
    const status = getFormationOperationalStatus(state, placement.formationId);
    const trackPath = sampleTrack(track);
    const occupiedRange = slicePathByDistance(trackPath, placement.occupiedStartDistanceM, placement.occupiedEndDistanceM);
    if (occupiedRange.length >= 2) {
      const color = status === "reserved" ? "#c47b24" : "#2b8a4b";
      strokePolyline(context, occupiedRange, camera, viewport, color, 8);
      strokePolyline(context, occupiedRange, camera, viewport, "#ffffff", 2);
    }
    const centerPoints = slicePathByDistance(trackPath, placement.centerDistanceM, placement.centerDistanceM);
    const centerPoint = centerPoints[0];
    if (centerPoint) {
      drawPlacedFormation(context, centerPoint, formation?.name ?? placement.formationId, status, camera, viewport);
    }
  }
  for (const train of state.operatingTrains) {
    if (train.coupledToTrainId) continue;
    const formation = getCurrentRunFormation(state, train);
    const status = formation ? getFormationOperationalStatus(state, formation.id) : "unplaced";
    drawOperatingTrain(context, train.position, train.name, train.state, status, camera, viewport);
  }

  if (renderState.placementPreview) {
    drawPlacementPreview(context, state, renderState.placementPreview, camera, viewport);
  }

  if (renderState.showStationEditHandles || renderState.stationEditId) {
    const stations = renderState.showStationEditHandles ? state.stations : state.stations.filter((s) => s.id === renderState.stationEditId);
    for (const station of stations) for (const part of usableSpans(state, station)) for (const position of [part.startPosition, part.endPosition]) {
      const screen = worldToScreen(position, camera, viewport);
      context.beginPath(); context.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
      context.fillStyle = "#fff"; context.fill(); context.strokeStyle = "#a8322a"; context.lineWidth = 2; context.stroke();
    }
  }
  if (renderState.stationStopDraft && renderState.pointerWorld) {
    const draft = renderState.stationStopDraft;
    const track = state.tracks.find((t) => t.id === draft.trackId);
    if (track) {
      const path = sampleTrack(track), distance = distanceAlongPathAtPoint(path, renderState.pointerWorld);
      const points = slicePathByDistance(path, Math.min(draft.fixedM, distance), Math.max(draft.fixedM, distance));
      strokePolyline(context, points, camera, viewport, "#278b70", 8, [8,4]);
      const tip = worldToScreen(yardPoint(state, track.id, distance), camera, viewport);
      context.font = "bold 12px sans-serif"; context.textAlign = "left"; context.textBaseline = "bottom";
      const label = `${Math.abs(distance-draft.fixedM).toFixed(1)} m`;
      context.strokeStyle = "#fff"; context.lineWidth = 3; context.strokeText(label, tip.x+10, tip.y-8);
      context.fillStyle = "#14603c"; context.fillText(label, tip.x+10, tip.y-8);
    }
  }
  if (renderState.stationRangeStart && renderState.pointerWorld) {
    const track = state.tracks.find((item) => item.id === renderState.stationRangeStart?.trackId);
    if (track) {
      const trackIds = renderState.stationScope === "bundle" ? findTrackGroup(state, track.id)?.trackIds ?? [track.id] : [track.id];
      for (const trackId of trackIds) {
        const target = state.tracks.find((item) => item.id === trackId);
        if (!target) continue;
        const path = sampleTrack(target);
        const startDistance = distanceAlongPathAtPoint(path, renderState.stationRangeStart.position);
        const endDistance = distanceAlongPathAtPoint(path, renderState.pointerWorld);
        const previewRange = slicePathByDistance(path, Math.min(startDistance, endDistance), Math.max(startDistance, endDistance));
        if (previewRange.length >= 2) strokePolyline(context, previewRange, camera, viewport, "#2b8a4b", 8, [8, 4]);
      }
    }
  }

  const draft = [...renderState.draftPoints];
  const draftEnd = draft.at(-1);
  if (!renderState.draftEndConnectionFixed && renderState.pointerWorld && draft.length > 0 && (!draftEnd || Math.hypot(renderState.pointerWorld.x - draftEnd.x, renderState.pointerWorld.y - draftEnd.y) > 1e-6)) {
    draft.push(renderState.pointerWorld);
  }
  if (draft.length > 1) {
    const preview = sampleTrack({
      geometry: renderState.draftGeometry,
      points: draft,
      ...(renderState.draftStartTangent ? { startTangent: renderState.draftStartTangent } : {}),
      ...(renderState.draftEndTangent ? { endTangent: renderState.draftEndTangent } : {}),
    });
    const previewLines = createParallelLines(preview, renderState.draftTrackCount, renderState.draftTrackSpacing);
    if (renderState.draftStartConnectionTrackId) {
      alignPathsToConnection(state, previewLines, renderState.draftStartConnectionTrackId, renderState.draftConnectionAlignmentIndex, preview[0]);
    }
    if (renderState.draftEndConnectionTrackId) {
      alignPathEndsToConnection(state, previewLines, renderState.draftEndConnectionTrackId, renderState.draftEndConnectionAlignmentIndex, preview.at(-1)!);
    }
    for (const line of previewLines) {
      drawTrack(context, line, camera, viewport, renderState.draftGaugeMm / 1000, false, true);
    }
  }

  for (const point of renderState.draftPoints) {
    const screen = worldToScreen(point, camera, viewport);
    context.beginPath();
    context.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
    context.fillStyle = "#2475ae";
    context.fill();
    context.strokeStyle = "#f3f6f7";
    context.lineWidth = 2;
    context.stroke();
  }

  if (renderState.snapPoint) {
    const screen = worldToScreen(renderState.snapPoint, camera, viewport);
    context.beginPath();
    context.arc(screen.x, screen.y, 11, 0, Math.PI * 2);
    context.strokeStyle = "#2b8a4b";
    context.lineWidth = 2;
    context.stroke();
    context.beginPath();
    context.arc(screen.x, screen.y, 3, 0, Math.PI * 2);
    context.fillStyle = "#2b8a4b";
    context.fill();
  }

  const origin = worldToScreen({ x: 0, y: 0 }, camera, viewport);
  context.strokeStyle = "rgba(67, 82, 91, .55)";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(origin.x - 8, origin.y);
  context.lineTo(origin.x + 8, origin.y);
  context.moveTo(origin.x, origin.y - 8);
  context.lineTo(origin.x, origin.y + 8);
  context.stroke();

  context.restore();

  // 範囲選択の矩形は画面座標で描く。カメラ回転の変換より後に置く。
  if (renderState.selectionBox) {
    const { start, current } = renderState.selectionBox;
    const left = Math.min(start.x, current.x), top = Math.min(start.y, current.y);
    const width = Math.abs(current.x - start.x), height = Math.abs(current.y - start.y);
    context.save();
    context.fillStyle = "rgba(42, 104, 168, .12)";
    context.fillRect(left, top, width, height);
    context.strokeStyle = "#2a68a8";
    context.lineWidth = 1;
    context.setLineDash([4, 3]);
    context.strokeRect(left + .5, top + .5, width, height);
    context.restore();
  }
}

function drawOperatingTrain(
  context: CanvasRenderingContext2D,
  point: Point,
  name: string,
  state: "running" | "dwelling" | "completed",
  formationStatus: string,
  camera: Camera,
  viewport: Viewport
): void {
  const screen = worldToScreen(point, camera, viewport);
  const isAwaitingPlacement = state === "completed" && formationStatus === "awaiting-placement";
  context.beginPath();
  context.arc(screen.x, screen.y, 6, 0, Math.PI * 2);
  context.fillStyle = isAwaitingPlacement ? "#d9534f" : state === "completed" ? "#6c7377" : state === "dwelling" ? "#c47b24" : "#246eb0";
  context.fill();
  context.strokeStyle = isAwaitingPlacement ? "#ffd700" : "#f4f5f5";
  context.lineWidth = 2;
  context.stroke();
  context.fillStyle = isAwaitingPlacement ? "#a8322a" : "#172027";
  context.font = "bold 9px Tahoma, 'Yu Gothic UI', sans-serif";
  const displayName = isAwaitingPlacement ? `${name} [配置回収待ち]` : name;
  context.fillText(displayName, screen.x + 9, screen.y + 3);
}

function drawPlacementPreview(
  context: CanvasRenderingContext2D,
  state: MapState,
  preview: PlacementPreviewState,
  camera: Camera,
  viewport: Viewport
): void {
  const track = state.tracks.find((t) => t.id === preview.trackId);
  if (!track) return;
  const trackPath = sampleTrack(track);
  const occupiedRange = slicePathByDistance(
    trackPath,
    Math.max(0, preview.occupiedStartDistanceM),
    Math.min(analyzeTrackLines([trackPath]).lines[0]?.lengthM ?? 0, preview.occupiedEndDistanceM)
  );
  const color = preview.isValid ? "rgba(43, 138, 75, 0.8)" : "rgba(217, 83, 79, 0.8)";
  if (occupiedRange.length >= 2) {
    strokePolyline(context, occupiedRange, camera, viewport, color, 10, [6, 4]);
    strokePolyline(context, occupiedRange, camera, viewport, "#ffffff", 2);
  }
  const centerPoints = slicePathByDistance(trackPath, preview.centerDistanceM, preview.centerDistanceM);
  const center = centerPoints[0];
  if (center) {
    const screen = worldToScreen(center, camera, viewport);
    context.beginPath();
    context.arc(screen.x, screen.y, 7, 0, Math.PI * 2);
    context.fillStyle = preview.isValid ? "#2b8a4b" : "#d9534f";
    context.fill();
    context.strokeStyle = "#ffffff";
    context.lineWidth = 2;
    context.stroke();

    const dirLabel = preview.orientation === "forward" ? "→" : "←";
    const labelText = preview.isValid
      ? `${preview.formationName} [${dirLabel} R:反転]`
      : `${preview.formationName} (${preview.errorMessage ?? "不可"})`;
    context.fillStyle = preview.isValid ? "#172027" : "#a8322a";
    context.font = "bold 10px Tahoma, 'Yu Gothic UI', sans-serif";
    context.fillText(labelText, screen.x + 10, screen.y + 4);
  }
}

function drawPlacedFormation(context: CanvasRenderingContext2D, point: Point, name: string, status: string, camera: Camera, viewport: Viewport): void {
  const screen = worldToScreen(point, camera, viewport);
  context.beginPath();
  context.arc(screen.x, screen.y, 5, 0, Math.PI * 2);
  context.fillStyle = status === "reserved" ? "#c47b24" : "#2b8a4b";
  context.fill();
  context.strokeStyle = "#ffffff";
  context.lineWidth = 1.5;
  context.stroke();
  context.fillStyle = "#172027";
  context.font = "bold 9px Tahoma, 'Yu Gothic UI', sans-serif";
  context.fillText(name, screen.x + 7, screen.y + 3);
}

function drawStation(context: CanvasRenderingContext2D, point: Point, name: string, camera: Camera, viewport: Viewport, selected: boolean, inRoute = false): void {
  const screen = worldToScreen(point, camera, viewport);
  if (inRoute) {
    // 運行で選んだ駅は印も線路色で囲う。番線まで確定していなくても分かるようにする。
    context.beginPath();
    context.rect(screen.x - 8, screen.y - 8, 16, 16);
    context.strokeStyle = ROUTE_COLOR;
    context.lineWidth = 3;
    context.stroke();
  }
  context.beginPath();
  context.rect(screen.x - 5, screen.y - 5, 10, 10);
  context.fillStyle = selected ? "#a8322a" : "#f4f5f5";
  context.fill();
  context.strokeStyle = selected ? "#7e1f1a" : "#20272b";
  context.lineWidth = selected ? 2 : 1.5;
  context.stroke();
  context.font = "bold 11px Tahoma, 'Yu Gothic UI', sans-serif";
  context.textBaseline = "bottom";
  context.lineWidth = 3;
  context.strokeStyle = "rgba(244,245,245,.95)";
  context.strokeText(name, screen.x + 8, screen.y - 3);
  context.fillStyle = selected ? "#8a251f" : "#20272b";
  context.fillText(name, screen.x + 8, screen.y - 3);
}

function slicePathByDistance(points: Point[], requestedStart: number, requestedEnd: number): Point[] {
  if (points.length < 2) return [];
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  const total = distances.at(-1) ?? 0;
  const start = Math.max(0, Math.min(total, requestedStart));
  const end = Math.max(start, Math.min(total, requestedEnd));
  const result = [pointAtPathDistance(points, distances, start)];
  for (let index = 1; index < points.length - 1; index += 1) if (distances[index] > start && distances[index] < end) result.push({ ...points[index] });
  result.push(pointAtPathDistance(points, distances, end));
  return result;
}

function pointAtPathDistance(points: Point[], distances: number[], distance: number): Point {
  for (let index = 0; index < points.length - 1; index += 1) {
    if (distance > distances[index + 1]) continue;
    const segmentLength = distances[index + 1] - distances[index];
    const ratio = segmentLength <= 0 ? 0 : (distance - distances[index]) / segmentLength;
    return { x: points[index].x + (points[index + 1].x - points[index].x) * ratio, y: points[index].y + (points[index + 1].y - points[index].y) * ratio };
  }
  return { ...points.at(-1)! };
}

function distanceAlongPathAtPoint(points: Point[], point: Point): number {
  let traversed = 0;
  let best = { distanceM: 0, gap: Infinity };
  for (let index = 0; index < points.length - 1; index += 1) {
    const candidate = closestPointOnSegment(point, points[index], points[index + 1]);
    const partial = Math.hypot(candidate.point.x - points[index].x, candidate.point.y - points[index].y);
    if (candidate.distance < best.gap) best = { distanceM: traversed + partial, gap: candidate.distance };
    traversed += Math.hypot(points[index + 1].x - points[index].x, points[index + 1].y - points[index].y);
  }
  return best.distanceM;
}

function drawGrid(context: CanvasRenderingContext2D, camera: Camera, viewport: Viewport): void {
  const targetPixels = 72;
  const powers = [10, 20, 50, 100, 200, 500, 1000, 2000];
  const step = powers.find((candidate) => candidate * camera.zoom >= targetPixels) ?? 5000;
  const topLeftX = camera.x - viewport.width / 2 / camera.zoom;
  const topLeftY = camera.y - viewport.height / 2 / camera.zoom;
  const bottomRightX = camera.x + viewport.width / 2 / camera.zoom;
  const bottomRightY = camera.y + viewport.height / 2 / camera.zoom;

  context.font = "10px ui-monospace, monospace";
  context.fillStyle = "rgba(58, 68, 74, .48)";
  context.strokeStyle = "rgba(72, 85, 93, .14)";
  context.lineWidth = 1;

  for (let x = Math.floor(topLeftX / step) * step; x <= bottomRightX; x += step) {
    const screen = worldToScreen({ x, y: 0 }, camera, viewport);
    context.beginPath();
    context.moveTo(Math.round(screen.x) + 0.5, 0);
    context.lineTo(Math.round(screen.x) + 0.5, viewport.height);
    context.stroke();
    context.fillText(String(x), screen.x + 5, 15);
  }
  for (let y = Math.floor(topLeftY / step) * step; y <= bottomRightY; y += step) {
    const screen = worldToScreen({ x: 0, y }, camera, viewport);
    context.beginPath();
    context.moveTo(0, Math.round(screen.y) + 0.5);
    context.lineTo(viewport.width, Math.round(screen.y) + 0.5);
    context.stroke();
    context.fillText(String(y), 5, screen.y - 5);
  }
}

function drawTrack(
  context: CanvasRenderingContext2D,
  points: Point[],
  camera: Camera,
  viewport: Viewport,
  gaugeM: number,
  selected: boolean,
  draft: boolean,
): void {
  if (points.length < 2) return;
  context.lineJoin = "round";
  context.lineCap = "round";

  if (camera.zoom < 0.65) {
    strokePolyline(context, points, camera, viewport, selected ? "#a8322a" : draft ? "#2475ae" : "#3f484e", selected ? 5 : 3, draft ? [7, 5] : []);
    return;
  }

  const bedWidth = Math.max(6, gaugeM * camera.zoom + 5);
  if (selected) strokePolyline(context, points, camera, viewport, "#a8322a", bedWidth + 5);
  strokePolyline(context, points, camera, viewport, draft ? "rgba(72, 148, 194, .38)" : "#8b8f91", bedWidth, draft ? [10, 6] : []);

  if (!draft && camera.zoom >= 1.35) drawSleepers(context, points, camera, viewport, gaugeM);

  const rails = createParallelLines(points, 2, Math.max(gaugeM, 0.6));
  const railColor = selected ? "#7e1f1a" : draft ? "#176796" : "#242b2f";
  const railWidth = Math.max(1.2, camera.zoom * 0.38);
  for (const rail of rails) strokePolyline(context, rail, camera, viewport, railColor, railWidth, draft ? [9, 5] : []);
}

function strokePolyline(
  context: CanvasRenderingContext2D,
  points: Point[],
  camera: Camera,
  viewport: Viewport,
  color: string,
  width: number,
  dash: number[] = [],
): void {
  context.beginPath();
  points.forEach((point, index) => {
    const screen = worldToScreen(point, camera, viewport);
    if (index === 0) context.moveTo(screen.x, screen.y);
    else context.lineTo(screen.x, screen.y);
  });
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(dash);
  context.stroke();
  context.setLineDash([]);
}

function drawSleepers(context: CanvasRenderingContext2D, points: Point[], camera: Camera, viewport: Viewport, gaugeM: number): void {
  const spacingM = Math.max(2, 8 / camera.zoom);
  const halfLengthPx = Math.max(4, (gaugeM * camera.zoom + 5) / 2);
  context.beginPath();
  for (const sample of samplePolylineByDistance(points, spacingM)) {
    const screen = worldToScreen(sample.point, camera, viewport);
    const normal = { x: -sample.tangent.y, y: sample.tangent.x };
    context.moveTo(screen.x - normal.x * halfLengthPx, screen.y - normal.y * halfLengthPx);
    context.lineTo(screen.x + normal.x * halfLengthPx, screen.y + normal.y * halfLengthPx);
  }
  context.strokeStyle = "#655d57";
  context.lineWidth = Math.max(1, camera.zoom * 0.45);
  context.stroke();
}

function samplePolylineByDistance(points: Point[], spacingM: number): { point: Point; tangent: Point }[] {
  const samples: { point: Point; tangent: Point }[] = [];
  let nextDistance = 0;
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-9) continue;
    while (nextDistance <= traversed + length) {
      const ratio = (nextDistance - traversed) / length;
      samples.push({ point: { x: start.x + dx * ratio, y: start.y + dy * ratio }, tangent: { x: dx / length, y: dy / length } });
      nextDistance += spacingM;
    }
    traversed += length;
  }
  return samples;
}

// グループを一つの部品として描くか、所属する駅部品へ展開するかの境目。画面上の広がりで
// 判定するので、広い構内と小さな側線群が同じ倍率で切り替わらない。
export const COMPLEX_EXPAND_PX = 140;

export function collapsedStationComplexes(state: MapState, camera: Camera): Map<string, { center: Point; spanM: number }> {
  const collapsed = new Map<string, { center: Point; spanM: number }>();
  for (const group of state.stationComplexes) {
    const bounds = stationComplexBounds(state, group.id);
    if (bounds && bounds.spanM * camera.zoom < COMPLEX_EXPAND_PX) collapsed.set(group.id, bounds);
  }
  return collapsed;
}

// 折りたたみ中のグループへ所属する停車場。駅部品の代わりにグループを描く対象。
function collapsedStationIds(state: MapState, collapsed: Map<string, unknown>): Set<string> {
  return new Set(state.stations.filter((s) => s.complexId && collapsed.has(s.complexId)).map((s) => s.id));
}

/** 地図に色面で描く対象。停車場を同じ形で扱う。 */
interface MapPlace { id: string; name: string; role: string; complexId?: string; ranges: { trackId: string; startM: number; endM: number }[]; linear: boolean }
function mapPlaces(state: MapState): MapPlace[] {
  return [
    ...state.stations.filter((s) => s.sections.length).map((s) => ({ id: s.id, name: s.name, role: s.role as string, complexId: s.complexId, ranges: s.sections, linear: s.role === "headshunt" || s.role === "unknown" })),
  ];
}

function drawStationComplexSymbols(context:CanvasRenderingContext2D,state:MapState,camera:Camera,viewport:Viewport,view:RenderState,collapsed:Map<string,{center:Point;spanM:number}>):void {
  for (const group of state.stationComplexes) {
    const bounds = collapsed.get(group.id);
    if (!bounds) continue;
    const members = mapPlaces(state).filter((place) => place.complexId === group.id);
    const screen = worldToScreen(bounds.center, camera, viewport);
    const selected = group.id === view.selectedStationComplexId;
    // 所属停車場が運行の停車地点なら、折りたたんでいても分かるよう線路色で囲う。
    if ((view.routeStops ?? []).some((stop) => members.some((place) => place.id === stop.stationId))) {
      context.beginPath();
      context.rect(screen.x - 11, screen.y - 11, 22, 22);
      context.strokeStyle = ROUTE_COLOR;
      context.lineWidth = 3;
      context.stroke();
    }
    // 単独の停車場より一段大きい二重枠で、まとまりであることを示す。
    context.beginPath();
    context.rect(screen.x - 7, screen.y - 7, 14, 14);
    context.fillStyle = selected ? "#a8322a" : "#f4f0df";
    context.fill();
    context.strokeStyle = selected ? "#7e1f1a" : "#aa7929";
    context.lineWidth = selected ? 2.5 : 2;
    context.stroke();
    context.beginPath();
    context.rect(screen.x - 3.5, screen.y - 3.5, 7, 7);
    context.strokeStyle = selected ? "#f4f0df" : "#aa7929";
    context.lineWidth = 1;
    context.stroke();
    const count = members.length + state.specialFacilities.filter((f) => f.complexId === group.id).length;
    const label = `${group.name}（${count}箇所）`;
    context.font = "bold 11px Tahoma, 'Yu Gothic UI', sans-serif";
    context.textBaseline = "bottom";
    context.lineWidth = 3;
    context.strokeStyle = "rgba(244,245,245,.95)";
    context.strokeText(label, screen.x + 10, screen.y - 4);
    context.fillStyle = selected ? "#8a251f" : "#6d4f17";
    context.fillText(label, screen.x + 10, screen.y - 4);
  }
}

// 折りたたみ中のグループは点ほどの大きさしかないため、色面と番号を描かない。
// グループ外の停車場は、グループを選んでいないときだけ描く。
function visiblePlaces(state: MapState,view:RenderState,collapsed:Map<string,unknown>) { return mapPlaces(state).filter((place)=>(!view.selectedStationComplexId || place.complexId===view.selectedStationComplexId) && !(place.complexId && collapsed.has(place.complexId))); }
function drawStationPlaceTerritories(context:CanvasRenderingContext2D,state:MapState,camera:Camera,viewport:Viewport,view:RenderState,collapsed:Map<string,unknown>):void {
  const places=visiblePlaces(state,view,collapsed);
  const polygon=(points:Point[],fill:string,stroke:string,lineWidth:number,dash:number[]=[])=>{
    if(points.length<3)return; const screen=points.map((p)=>worldToScreen(p,camera,viewport));context.beginPath();screen.forEach((p,i)=>i?context.lineTo(p.x,p.y):context.moveTo(p.x,p.y));context.closePath();context.fillStyle=fill;context.fill();context.strokeStyle=stroke;context.lineWidth=lineWidth;context.setLineDash(dash);context.stroke();context.setLineDash([]);
  };
  for(const group of state.stationComplexes.filter((g)=>(!view.selectedStationComplexId || g.id===view.selectedStationComplexId) && !collapsed.has(g.id))) {
    polygon(bufferedHull(placeRangePoints(state,complexRanges(state,group.id)),9),"#c5962910","#aa7929",1.8,[8,5]);
  }
  for(const place of places){
    const color=PLACE_COLORS[place.role as keyof typeof PLACE_COLORS],selected=place.id===view.selectedPlaceId;
    // 引上げ・用途未確認は線状に、留置できる場所は面で描く。
    if(place.linear) {
      for(const range of place.ranges){const track=state.tracks.find((t)=>t.id===range.trackId);if(!track)continue;const points=slicePathByDistance(sampleTrack(track),range.startM,range.endM);strokePolyline(context,points,camera,viewport,color+(selected?"88":"44"),Math.max(selected?10:6,camera.zoom*6));}
    } else polygon(bufferedHull(placeRangePoints(state,place.ranges),3.5),color+(selected?"55":"28"),color,selected?2.5:1.2);
  }
}
function drawStationPlaceNumbers(context:CanvasRenderingContext2D,state:MapState,camera:Camera,viewport:Viewport,view:RenderState,collapsed:Map<string,unknown>):void {
  const places=visiblePlaces(state,view,collapsed);
  const all=mapPlaces(state);
  places.forEach((place)=>{
    // 番号は所属グループ内の順。複数グループが同時に見えても一覧の番号と対応する。
    const index=all.filter((item)=>item.complexId===place.complexId).findIndex((item)=>item.id===place.id);
    const points=placeRangePoints(state,place.ranges);if(!points.length)return;
    const center={x:points.reduce((n,p)=>n+p.x,0)/points.length,y:points.reduce((n,p)=>n+p.y,0)/points.length};
    const color=PLACE_COLORS[place.role as keyof typeof PLACE_COLORS];
    const p=worldToScreen(center,camera,viewport);context.beginPath();context.arc(p.x,p.y,9,0,Math.PI*2);context.fillStyle=color;context.fill();context.strokeStyle="white";context.lineWidth=2;context.stroke();context.font="bold 11px sans-serif";context.textAlign="center";context.textBaseline="middle";context.fillStyle="white";context.fillText(String(index+1),p.x,p.y);
    if(place.id===view.selectedPlaceId){context.textAlign="left";context.font="bold 12px sans-serif";context.lineWidth=4;context.strokeStyle="white";context.strokeText(place.name,p.x+14,p.y-13);context.fillStyle=color;context.fillText(place.name,p.x+14,p.y-13);}
  });context.textAlign="left";context.textBaseline="alphabetic";
}
import { getResolvedRoute } from "../simulation/stopPosition";
import { getRuntimeFormation } from "../simulation/fleet";
import { getCurrentRunFormation } from "../simulation/coupledRuntime";
