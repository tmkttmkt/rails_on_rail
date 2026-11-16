import type { TrackSpecification } from "../data/trackCatalog";
import type { YardState } from "./yard";
import { createInitialFleetState, type FleetState } from "./fleet";
import type {
  CommercialStopType,
  Line,
  Operation,
  OperationExecution,
  OperationExecutionStatus,
  OperationLineAssignment,
  OperationStop,
  OperationStopTime,
  Route,
  RouteLeg,
  RouteStop,
  RouteTraversal,
  RouteTraversalLeg,
  RouteTraversalTrack,
  ServiceCalendar,
  ServiceSystem,
  VehicleDuty,
  VehicleDutyAssignment,
  VehicleDutyExecution,
} from "./serviceModel";

export type {
  CommercialStopType,
  Line,
  Operation,
  OperationExecution,
  OperationExecutionStatus,
  OperationLineAssignment,
  OperationStop,
  OperationStopTime,
  Route,
  RouteLeg,
  RouteStop,
  RouteTraversal,
  RouteTraversalLeg,
  RouteTraversalTrack,
  ServiceCalendar,
  ServiceSystem,
  VehicleDuty,
  VehicleDutyAssignment,
  VehicleDutyExecution,
};

// Aliases for compatibility

export interface Point {
  x: number;
  y: number;
}

// 線路の運転上の区分。設備規格とは別で、規格の上に乗る運用の制約である。
export type TrackKind = "main" | "side";
export const TRACK_KINDS: readonly TrackKind[] = ["main", "side"];
export const TRACK_KIND_LABELS: Record<TrackKind, string> = { main: "本線", side: "側線" };

export interface Track {
  id: string;
  kind: TrackKind;
  geometry: TrackGeometry;
  points: Point[];
  resolvedPath: boolean;
  specification: TrackSpecification;
  startConnection?: TrackConnection;
  endConnection?: TrackConnection;
  startTangent?: Point;
  endTangent?: Point;
  engineering: TrackEngineering;
}

export interface TrackEngineering {
  designSpeedKmh: number;
  builtMinimumRadiusM: number | null;
  cantProfile: CantPoint[];
}

export interface CantPoint {
  distanceM: number;
  cantMm: number;
}

export interface TrackConnection {
  trackId: string;
  junctionId?: string;
}

export type TrackJunctionPortLocation = "start" | "end" | "interior";

export interface TrackJunctionPort {
  trackId: string;
  location: TrackJunctionPortLocation;
  distanceM: number;
}

interface JunctionBase {
  id: string;
  position: Point;
  ports: TrackJunctionPort[];
}

export interface JointJunction extends JunctionBase { kind: "joint" }
export interface TurnoutJunction extends JunctionBase {
  kind: "turnout";
  typeId: string;
  /** 旧暗黙分岐など、形式を仮設定した場合の根拠。 */
  note?: string;
  /** 接続口のtrackIdをキーとする参照。 */
  throughTrackId: string;
  divergingTrackId: string;
  side: TurnoutSide;
}
export type TrackJunction = JointJunction | TurnoutJunction;

export type TurnoutSide = "left" | "right";



// 停車場の役割。車両を止められる場所の区分で、駅・信号場・留置線・引上げ線などを一つの軸で表す。
// 日本の鉄道では停車場が上位区分であり、駅・信号場はその種類である。構内の性格（操車場・車両基地）は
// 停車場ではなく駅グループが受け持つため、ここには入れない。
export const STATION_ROLES = ["platform", "stabling", "headshunt", "maintenance", "workshop", "signal-box", "unknown"] as const;
export type StationRole = typeof STATION_ROLES[number];
export const STATION_ROLE_LABELS: Record<StationRole, string> = {
  platform: "旅客ホーム",
  stabling: "留置線",
  headshunt: "引上げ線",
  maintenance: "保守用側線",
  workshop: "検修・作業線",
  "signal-box": "信号場",
  unknown: "用途未確認",
};
/** 車両を留置できる役割。引上げ線と用途未確認は一時的な入換停止用で、長期留置を割り当てない。 */
export const STABLING_ROLES: readonly StationRole[] = ["platform", "stabling", "maintenance", "workshop"];

/** 線路上の区間。幾何計算と表示で共通に使う。 */
export interface TrackRange { trackId: string; startM: number; endM: number }

/**
 * 停車区間。停車場が持つ線路上の1区間で、番線ごとに1本以上を持つ。
 * IDは作成時に決め、算出で振り直さない。経路の停車はこのIDを指す。
 */
export interface StopPositionRule {
  direction: "forward" | "reversed";
  serviceSystemId?: string;
  carCount?: number;
  minLengthM?: number;
  maxLengthM?: number;
  anchor: "front" | "center" | "rear";
  /** 停車区間の距離が小さい端からの距離。進入方向には依存しない。 */
  offsetM: number;
}
export interface StationSection extends TrackRange { id: string; stopRules?: StopPositionRule[] }

/** 駅グループ。停車場と特殊施設をまとめる構内の単位。 */
export interface StationComplex { id: string; name: string }

/**
 * 停車場。車両を止められる場所。2面4線の駅なら1つの停車場が番線ごとの停車区間を4本持つ。
 * 止められる範囲は保存しない。分岐支障・他停車場との間隔を引いた結果は stationPlaces の
 * usableSpans で算出する。経緯は docs/designs/station-sections.md にある。
 */
export interface Station {
  id: string;
  name: string;
  role: StationRole;
  /** 駅グループ所属。グループ外の停車場を許す。 */
  complexId?: string;
  position: Point;
  /** 停車区間。停車場の存在は確認済みだが範囲が未確定な場合だけ空を許す。 */
  sections: StationSection[];
  /** 駅の存在は確認済みだが旅客停車範囲は未確定。範囲の代用を作らない。 */
  unresolvedReason?: string;
  basis: "source" | "layout";
  note?: string;
}

export const SPECIAL_FACILITY_KINDS = ["turntable", "hump", "washer"] as const;
export type SpecialFacilityKind = typeof SPECIAL_FACILITY_KINDS[number];
export const SPECIAL_FACILITY_LABELS: Record<SpecialFacilityKind, string> = { turntable: "転車台", hump: "ハンプ", washer: "洗車機" };
/** 特殊施設の配置。線路区間の所有や運転動作とは独立して管理する。 */
export interface SpecialFacility {
  id: string;
  name: string;
  kind: SpecialFacilityKind;
  position: Point;
  complexId?: string;
}

export interface TrackGroup {
  id: string;
  name: string;
  trackIds: string[];
}

export interface OperatingTrain {
  id: string;
  name: string;
  formationId: string;
  operationId: string;
  trainRunId?: string;
  operationExecutionId?: string;
  coupledToTrainId?: string;
  completionPlacementHandled?: boolean;
  /** Actual speed for stock with a nominal performance profile. */
  currentSpeedKph?: number;
  speedKph: number;
  dwellSeconds: number;
  state: "running" | "dwelling" | "completed";
  legIndex: number;
  traversalIndex: number;
  distanceOnTraversalM: number;
  remainingDwellSeconds: number;
  position: Point;
}

export interface VehiclePlacement {
  id: string;
  formationId: string;
  stationId: string;
  trackId: string;
  centerDistanceM: number;
  occupiedStartDistanceM: number;
  occupiedEndDistanceM: number;
  orientation: "forward" | "reversed";
}

export type FormationOperationalStatus = "unplaced" | "placed" | "reserved" | "operating" | "awaiting-placement";

export type TrackGeometry = "straight" | "curve";

export const SIMULATION_SPEEDS = [1, 60, 300, 1800] as const;
export type SimulationSpeed = typeof SIMULATION_SPEEDS[number];
export const INITIAL_SIMULATION_TIME_MS = Date.UTC(1900, 0, 1, 6, 0, 0);

export interface SimulationClock {
  currentTimeMs: number;
  paused: boolean;
  speedMultiplier: SimulationSpeed;
}

export interface MapState {
  procurement?: import("./procurement").ProcurementState;
  yard?: YardState;
  version: 25;
  clock: SimulationClock;
  tracks: Track[];
  trackGroups: TrackGroup[];
  junctions: TrackJunction[];
  stations: Station[];
  stationComplexes: StationComplex[];
  specialFacilities: SpecialFacility[];
  nextStationComplexId: number;
  nextSpecialFacilityId: number;
  lines: Record<string, Line>;
  serviceSystems: Record<string, ServiceSystem>;
  operations: Record<string, Operation>;
  vehicleDuties: Record<string, VehicleDuty>;
  vehicleDutyExecutions: Record<string, VehicleDutyExecution>;
  operationExecutions: Record<string, OperationExecution>;
  operatingTrains: OperatingTrain[];
  fleet: FleetState;
  vehiclePlacements: VehiclePlacement[];
  nextTrackId: number;
  nextTrackGroupId: number;
  nextJunctionId: number;
  nextStationId: number;
  nextLineId: number;
  nextServiceSystemId: number;
  nextOperationId: number;
  nextVehicleDutyId: number;
  nextVehicleDutyExecutionId: number;
  nextOperationExecutionId: number;
  nextOperatingTrainId: number;
  nextOperatorClassId: number;
  nextVehicleUnitId: number;
  nextFormationId: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
  rotation: number; // ラジアン、0 = 北向き
}

export interface Viewport {
  width: number;
  height: number;
}

export function createInitialState(): MapState {
  const state: MapState = {
    version: 25,
    clock: createInitialClock(),
    tracks: [],
    trackGroups: [],
    junctions: [],
    stations: [],
    stationComplexes: [], specialFacilities: [], nextStationComplexId: 1, nextSpecialFacilityId: 1,
    lines: {},
    serviceSystems: {},
    operations: {},
    vehicleDuties: {},
    vehicleDutyExecutions: {},
    operationExecutions: {},
    operatingTrains: [],
    fleet: createInitialFleetState(),
    vehiclePlacements: [],
    nextTrackId: 1,
    nextTrackGroupId: 1,
    nextJunctionId: 1,
    nextStationId: 1,
    nextLineId: 1,
    nextServiceSystemId: 1,
    nextOperationId: 1,
    nextVehicleDutyId: 1,
    nextVehicleDutyExecutionId: 1,
    nextOperationExecutionId: 1,
    nextOperatingTrainId: 1,
    nextOperatorClassId: 1,
    nextVehicleUnitId: 1,
    nextFormationId: 1,
  };
  return state;
}

export function getFormationOperationalStatus(state: MapState, formationId: string): FormationOperationalStatus {
  const yardCut = state.yard?.cuts.find((c) => c.id === formationId);
  if (yardCut) return yardCut.move ? "operating" : "placed";
  if (
    state.operatingTrains.some((train) => train.formationId === formationId && train.state !== "completed") ||
    Object.values(state.operationExecutions || {}).some(
      (exec) => exec.formationId === formationId && exec.status === "operating"
    )
  ) {
    return "operating";
  }
  if (
    Object.values(state.operationExecutions || {}).some(
      (exec) => exec.formationId === formationId && (exec.status === "reserved" || exec.status === "planned")
    )
  ) {
    return "reserved";
  }
  if (state.vehiclePlacements.some((placement) => placement.formationId === formationId)) {
    return "placed";
  }
  if (
    state.operatingTrains.some((train) => train.formationId === formationId && train.state === "completed") ||
    Object.values(state.operationExecutions || {}).some(
      (exec) => exec.formationId === formationId && exec.status === "completed"
    )
  ) {
    return "awaiting-placement";
  }
  return "unplaced";
}

export function createInitialClock(): SimulationClock {
  return { currentTimeMs: INITIAL_SIMULATION_TIME_MS, paused: true, speedMultiplier: 1 };
}

export function createInitialCamera(): Camera {
  return { x: 0, y: 0, zoom: 1, rotation: 0 };
}

export function worldToScreen(point: Point, camera: Camera, viewport: Viewport): Point {
  return {
    x: (point.x - camera.x) * camera.zoom + viewport.width / 2,
    y: (point.y - camera.y) * camera.zoom + viewport.height / 2,
  };
}

export function screenToWorld(point: Point, camera: Camera, viewport: Viewport): Point {
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const dx = (point.x - viewport.width / 2) / camera.zoom;
  const dy = (point.y - viewport.height / 2) / camera.zoom;
  return {
    x: camera.x + dx * cos - dy * sin,
    y: camera.y + dx * sin + dy * cos,
  };
}

// 拡大率の範囲。1.0 = 1 px/m。
// 転てつ器や軌道の細部を見るため高倍率側を広く取り、
// 数十km規模の取り込みマップを俯瞰するため低倍率側も広げている。
export const CAMERA_MIN_ZOOM = 0.01;
export const CAMERA_MAX_ZOOM = 2000;

export function zoomAt(
  camera: Camera,
  screenPoint: Point,
  nextZoom: number,
  viewport: Viewport,
): Camera {
  const anchor = screenToWorld(screenPoint, camera, viewport);
  const zoom = Math.min(CAMERA_MAX_ZOOM, Math.max(CAMERA_MIN_ZOOM, nextZoom));
  const cos = Math.cos(camera.rotation);
  const sin = Math.sin(camera.rotation);
  const dx = (screenPoint.x - viewport.width / 2) / zoom;
  const dy = (screenPoint.y - viewport.height / 2) / zoom;
  return {
    x: anchor.x - (dx * cos - dy * sin),
    y: anchor.y - (dx * sin + dy * cos),
    zoom,
    rotation: camera.rotation,
  };
}

export function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (dx === 0 && dy === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}
