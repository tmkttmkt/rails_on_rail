import { validateVehicleRows } from "./vehicleRows";
import { validateProcurement } from "./procurement";
import { validateCoupledRuntime } from "./coupledRuntime";
import { validateOperatingFormations } from "./operatingFormation";
import { validateOperationParts } from "./operationParts";
import { getRuntimeFormation } from "./fleet";
import { importMembership, validateSystemLines } from "./serviceMembership";
import { assignSectionIds, mergeRanges, placeCenterPosition, validateStationPlaces } from "./stationPlaces";
import { findSection, validateStopRules } from "./stopPosition";
import { validateSpecialFacilities } from "./specialFacilities";
import { validateFacilityTrial } from "./facilities";
import { trackCatalog } from "../data/trackCatalog";
import { vehicleCatalog } from "../data/vehicleCatalog";
import { validateYard } from "./yard";
import { createInitialFleetState } from "./fleet";
import { analyzeLine, createParallelLines, recommendedCantMm, sampleTrack } from "./geometry";
import {
  SIMULATION_SPEEDS,
  createInitialClock,
  type MapState,
  type Point,
  type Track,
  TRACK_KINDS,
  type VehiclePlacement,
} from "./model";
import { validatePlannedStops, validateServiceCalendar } from "./operationSchedule";
import { formatServiceDateUtc } from "./serviceModel";

export interface SaveMetadata { name: string; createdAt: string; updatedAt: string }
export interface SaveFile { formatVersion: 1; metadata: SaveMetadata; state: MapState }
export interface SaveSlot extends SaveFile { id: string }

export function serializeMapState(state: MapState): string {
  validateMapState(state);
  return JSON.stringify(state, null, 2);
}

export function parseMapState(json: string): MapState {
  return coerceMapState(parseJson(json));
}

export function createSaveFile(name: string, state: MapState, createdAt = new Date().toISOString(), updatedAt = createdAt): SaveFile {
  const normalizedName = validateSaveName(name);
  validateTimestamp(createdAt);
  validateTimestamp(updatedAt);
  validateMapState(state);
  return { formatVersion: 1, metadata: { name: normalizedName, createdAt, updatedAt }, state: structuredClone(state) };
}

export function serializeSaveFile(save: SaveFile): string {
  validateSaveEnvelope(save);
  validateMapState(save.state);
  return JSON.stringify(save, null, 2);
}

export function parseSaveFile(json: string, legacyName = "取り込んだマップ"): SaveFile {
  const value = parseJson(json);
  if (isRecord(value) && value.formatVersion !== undefined) {
    validateSaveEnvelope(value);
    return { formatVersion: 1, metadata: structuredClone(value.metadata), state: coerceMapState(value.state) };
  }
  return createSaveFile(legacyName, coerceMapState(value));
}

export function validateSaveName(name: string): string {
  const normalized = name.trim();
  if (normalized.length < 1 || normalized.length > 80) throw new Error("セーブ名は1〜80文字で入力してください");
  return normalized;
}

function parseJson(json: string): unknown {
  try { return JSON.parse(json); } catch { throw new Error("セーブデータが正しいJSONではありません"); }
}

function validateSaveEnvelope(value: unknown): asserts value is { formatVersion: 1; metadata: SaveMetadata; state: unknown } {
  if (!isRecord(value) || value.formatVersion !== 1) throw new Error(`対応していないセーブファイル形式です: ${String(isRecord(value) ? value.formatVersion : undefined)}`);
  if (!isRecord(value.metadata) || typeof value.metadata.name !== "string") throw new Error("セーブの管理情報が正しくありません");
  validateSaveName(value.metadata.name);
  if (typeof value.metadata.createdAt !== "string" || typeof value.metadata.updatedAt !== "string") throw new Error("セーブ日時が正しくありません");
  validateTimestamp(value.metadata.createdAt);
  validateTimestamp(value.metadata.updatedAt);
}

function validateTimestamp(value: string): void {
  if (!Number.isFinite(Date.parse(value))) throw new Error("セーブ日時が正しくありません");
}

function coerceMapState(value: unknown): MapState {
  if (!isRecord(value)) throw new Error("セーブデータの形式が正しくありません");
  if (value.version === 1) return migrateVersion1(value);
  if (value.version === 2) return migrateVersion2(value);
  if (value.version === 3) return migrateVersion3(value);
  if (value.version === 4) return migrateVersion4(value);
  if (value.version === 5) return migrateVersion5(value);
  if (value.version === 6) return migrateVersion6(value);
  if (value.version === 7) return migrateVersion7(value);
  if (value.version === 8) return migrateVersion8(value);
  if (value.version === 9) return migrateVersion9(value);
  if (value.version === 10) return migrateVersion10(value);
  if (value.version === 11) return normalizeVersion11(value);
  if (value.version === 12) return normalizeVersion12(value);
  if (value.version === 13) return normalizeVersion13(value);
  if (value.version === 14) return normalizeVersion14(value);
  if (value.version === 15) return normalizeVersion15(value);
  if (value.version === 16) return normalizeVersion16(value);
  if (value.version === 17) return normalizeVersion17(value);
  if (value.version === 18) return normalizeVersion18(value);
  if (value.version === 19) return normalizeVersion19(value);
  if (value.version === 20) return normalizeVersion20(value);
  if (value.version === 21) return normalizeVersion21(value);
  if (value.version === 22) return normalizeVersion22(value);
  if (value.version === 23) return normalizeVersion23(value);
  if (value.version === 24) return normalizeVersion24(value);
  validateMapState(value);
  return structuredClone(value);
}

export function validateMapState(value: unknown): asserts value is MapState {
  if (!isRecord(value)) throw new Error("セーブデータの形式が正しくありません");
  if (value.yard !== undefined) validateYard(value as unknown as MapState);
  if (value.version !== 25) throw new Error(`対応していないセーブ形式です: ${String(value.version)}`);
  if ("turnouts" in value || "nextTurnoutId" in value) throw new Error("分岐器は接続点の種類として保存してください");
  if (!isRecord(value.clock) || !Number.isSafeInteger(value.clock.currentTimeMs) || Math.abs(value.clock.currentTimeMs as number) > 8_640_000_000_000_000 || typeof value.clock.paused !== "boolean" || !(SIMULATION_SPEEDS as readonly unknown[]).includes(value.clock.speedMultiplier)) throw new Error("ゲーム内時計が正しくありません");
  if (!Number.isInteger(value.nextTrackId) || (value.nextTrackId as number) < 1) throw new Error("次の線路IDが正しくありません");
  if (!Number.isInteger(value.nextTrackGroupId) || (value.nextTrackGroupId as number) < 1) throw new Error("次の線路群IDが正しくありません");
  if (!Number.isInteger(value.nextJunctionId) || (value.nextJunctionId as number) < 1) throw new Error("次の接続点IDが正しくありません");
  if (!Number.isInteger(value.nextStationId) || (value.nextStationId as number) < 1) throw new Error("次の駅IDが正しくありません");
  if (!Number.isInteger(value.nextLineId) || (value.nextLineId as number) < 1) throw new Error("次の路線IDが正しくありません");
  if (!Number.isInteger(value.nextServiceSystemId) || (value.nextServiceSystemId as number) < 1) throw new Error("次の系統IDが正しくありません");
  if ("routes" in value || "nextRouteId" in value) throw new Error("経路は運行へ統合してください");
  if (!Number.isInteger(value.nextOperationId) || (value.nextOperationId as number) < 1) throw new Error("次の運行IDが正しくありません");
  if (!Number.isInteger(value.nextVehicleDutyId) || (value.nextVehicleDutyId as number) < 1) throw new Error("次の運用IDが正しくありません");
  if (!Number.isInteger(value.nextVehicleDutyExecutionId) || (value.nextVehicleDutyExecutionId as number) < 1) throw new Error("次の運用実施IDが正しくありません");
  if (!Number.isInteger(value.nextOperationExecutionId) || (value.nextOperationExecutionId as number) < 1) throw new Error("次の運行実行IDが正しくありません");
  if (!Number.isInteger(value.nextOperatingTrainId) || (value.nextOperatingTrainId as number) < 1) throw new Error("次の運行列車IDが正しくありません");
  if (!Number.isInteger(value.nextOperatorClassId) || (value.nextOperatorClassId as number) < 1) throw new Error("次の運行会社形式IDが正しくありません");
  if (!Number.isInteger(value.nextVehicleUnitId) || (value.nextVehicleUnitId as number) < 1) throw new Error("次の車両個体IDが正しくありません");
  if (!Number.isInteger(value.nextFormationId) || (value.nextFormationId as number) < 1) throw new Error("次の編成IDが正しくありません");

  if (!Array.isArray(value.tracks) || !Array.isArray(value.trackGroups) || !Array.isArray(value.junctions) || !Array.isArray(value.stations) || !Array.isArray(value.operatingTrains)) throw new Error("地図または運行の一覧がありません");
  if (!isRecord(value.fleet) || !Array.isArray(value.fleet.operatorClasses) || !Array.isArray(value.fleet.vehicleUnits) || !Array.isArray(value.fleet.formations) || !Array.isArray(value.fleet.trains)) throw new Error("車両状態が正しくありません");
  if (!Array.isArray(value.vehiclePlacements)) throw new Error("車両配置の一覧がありません");
  if (!isRecord(value.lines) || !isRecord(value.serviceSystems) || !isRecord(value.operations) || !isRecord(value.vehicleDuties) || !isRecord(value.vehicleDutyExecutions) || !isRecord(value.operationExecutions)) throw new Error("路線・系統・運行モデルの構造が正しくありません");

  const ids = new Set<string>();
  for (const item of value.tracks) validateTrack(item, ids);
  const junctionIds = new Set<string>();
  for (const junction of value.junctions) {
    if (!isRecord(junction) || typeof junction.id !== "string" || junctionIds.has(junction.id) || !isPoint(junction.position) || !Array.isArray(junction.ports) || junction.ports.length < 2) throw new Error("接続点が正しくありません");
    if (!["joint", "turnout"].includes(junction.kind)) throw new Error("接続点の種類が正しくありません");
    if (junction.kind === "joint" && ["typeId", "throughTrackId", "divergingTrackId", "side"].some((key) => key in junction)) throw new Error("継目に分岐器情報は保存できません");
    junctionIds.add(junction.id);
    const portTrackIds = new Set<string>();
    for (const port of junction.ports) {
      if (!isRecord(port) || typeof port.trackId !== "string" || !ids.has(port.trackId) || !["start", "end", "interior"].includes(port.location) || !isFiniteNumber(port.distanceM) || port.distanceM < 0) throw new Error(`${junction.id}の接続口が正しくありません`);
      if (portTrackIds.has(port.trackId)) throw new Error(`${junction.id}に同じ線路が重複しています`);
      portTrackIds.add(port.trackId);
    }
  }
  for (const turnout of value.junctions.filter((j: any) => j.kind === "turnout")) {
    if (!isRecord(turnout) || typeof turnout.id !== "string" || turnout.id.length === 0) throw new Error("転てつ器IDが正しくありません");
    if (typeof turnout.throughTrackId !== "string" || !ids.has(turnout.throughTrackId)) throw new Error(`${turnout.id}の直進側線路が存在しません`);
    if (typeof turnout.divergingTrackId !== "string" || !ids.has(turnout.divergingTrackId)) throw new Error(`${turnout.id}の分岐側線路が存在しません`);
    if (turnout.throughTrackId === turnout.divergingTrackId) throw new Error(`${turnout.id}の直進側と分岐側が同じ線路です`);
    if (turnout.side !== "left" && turnout.side !== "right") throw new Error(`${turnout.id}の分岐方向が正しくありません`);
    if (typeof turnout.typeId !== "string") throw new Error(`${turnout.id}の転てつ器形式が正しくありません`);
    trackCatalog.getTurnoutType(turnout.typeId);
    if (turnout.note !== undefined && typeof turnout.note !== "string") throw new Error("分岐器の注記が正しくありません");
    const junction = turnout;
    for (const trackId of [turnout.throughTrackId, turnout.divergingTrackId]) {
      if (!junction.ports.some((port: any) => port.trackId === trackId)) throw new Error(`${turnout.id}の接続点に${trackId}が参加していません`);
    }
  }
  for (const item of value.tracks as Track[]) for (const connection of [item.startConnection, item.endConnection]) {
    if (connection && !ids.has(connection.trackId)) throw new Error(`接続先線路が存在しません: ${connection.trackId}`);
    if (connection && !connection.junctionId) throw new Error(`${item.id}の接続点情報がありません`);
    if (connection?.junctionId && !junctionIds.has(connection.junctionId)) throw new Error(`接続点が存在しません: ${connection.junctionId}`);
    if (connection?.junctionId) {
      const junction = value.junctions.find((candidate: any) => candidate.id === connection.junctionId);
      if (!junction.ports.some((port: any) => port.trackId === item.id) || !junction.ports.some((port: any) => port.trackId === connection.trackId)) throw new Error(`${item.id}の接続点に参加線路がありません`);
    }
  }
  const grouped = new Set<string>();
  const groupIds = new Set<string>();
  for (const group of value.trackGroups) {
    if (!isRecord(group) || typeof group.id !== "string" || typeof group.name !== "string" || !Array.isArray(group.trackIds) || group.trackIds.length < 2 || !group.trackIds.every((id) => typeof id === "string")) throw new Error("線路群が正しくありません");
    if (groupIds.has(group.id)) throw new Error(`線路群IDが重複しています: ${group.id}`);
    groupIds.add(group.id);
    for (const id of group.trackIds) {
      if (!ids.has(id)) throw new Error(`線路群の線路が存在しません: ${id}`);
      if (grouped.has(id)) throw new Error(`${id}が複数の線路群へ所属しています`);
      grouped.add(id);
    }
  }
  const stationIds = new Set<string>();
  const allStopPointIds = new Set<string>();
  for (const station of value.stations) {
    if (!isRecord(station) || typeof station.id !== "string" || stationIds.has(station.id) || typeof station.name !== "string" || station.name.trim().length < 1 || station.name.length > 60 || !isPoint(station.position) || !Array.isArray(station.sections)) throw new Error("駅が正しくありません");
    if (station.unresolvedReason !== undefined && (typeof station.unresolvedReason !== "string" || !station.unresolvedReason.trim() || station.unresolvedReason.length > 1000 || station.role !== "platform")) throw new Error("未確定駅の理由が正しくありません");
    // 所有区間はあるが止められる区間が取れない停車場を許す。範囲の代用は作らない。
    if (!station.sections.length && !station.unresolvedReason) throw new Error("停車場には停車区間か未確定理由が必要です");
    stationIds.add(station.id);
    const trackRanges = new Map<string, { start: number; end: number }[]>();
    for (const section of station.sections) {
      if (!isRecord(section) || typeof section.id !== "string" || typeof section.trackId !== "string" || !ids.has(section.trackId) || !isFiniteNumber(section.startM) || section.startM < 0 || !isFiniteNumber(section.endM) || section.endM <= section.startM) throw new Error(`${station.id}の停車区間が正しくありません`);
      const ranges = trackRanges.get(section.trackId) ?? [];
      if (ranges.some((r) => Math.min(r.end, section.endM as number) > Math.max(r.start, section.startM as number) + 0.001)) throw new Error(`${station.id}に同じ線路の停車区間が重複しています`);
      if (allStopPointIds.has(section.id)) throw new Error(`停車区間IDが重複しています: ${section.id}`);
      ranges.push({ start: section.startM, end: section.endM }); trackRanges.set(section.trackId, ranges);
      allStopPointIds.add(section.id);
      validateStopRules(value as MapState, section as any);
      const track = (value.tracks as Track[]).find((item) => item.id === section.trackId)!;
      if (section.endM > analyzeLine(sampleTrack(track)).lengthM + 0.001) throw new Error(`${station.id}の停車区間が線路長を超えています`);
    }
  }
  validateStationPlaces(value as unknown as MapState);
  validateSpecialFacilities(value as unknown as MapState);
  validateFacilityTrial(value as unknown as MapState);
  assertNextIdIsUnused(value.nextTrackId as number, ids, "track-", "次の線路ID");
  assertNextIdIsUnused(value.nextTrackGroupId as number, groupIds, "track-group-", "次の線路群ID");
  assertNextIdIsUnused(value.nextJunctionId as number, junctionIds, "junction-", "次の接続点ID");
  assertNextIdIsUnused(value.nextStationId as number, stationIds, "station-", "次の駅ID");

  // Fleet Validation
  const operatorClassIds = new Set<string>();
  const operatorIdNumbers = new Set<string>();
  for (const opClass of value.fleet.operatorClasses) {
    if (!isRecord(opClass) || typeof opClass.id !== "string" || typeof opClass.operatorId !== "string" || typeof opClass.className !== "string" || typeof opClass.baseVehicleDesignId !== "string") throw new Error("運行会社形式が正しくありません");
    if (operatorClassIds.has(opClass.id)) throw new Error(`運行会社形式IDが重複しています: ${opClass.id}`);
    operatorClassIds.add(opClass.id);
    vehicleCatalog.getVehicleDesign(opClass.baseVehicleDesignId);
    if (opClass.connectionOverrides) {
      if (!isRecord(opClass.connectionOverrides)) throw new Error("接続オーバーライドが正しくありません");
      for (const end of Object.values(opClass.connectionOverrides)) {
        if (end) vehicleCatalog.validateConnectionEnd(end as any, "運行会社形式の接続端");
      }
    }
  }

  const vehicleUnitIds = new Set<string>();
  for (const unit of value.fleet.vehicleUnits) {
    if (!isRecord(unit) || typeof unit.id !== "string" || typeof unit.operatorClassId !== "string" || typeof unit.operatorNumber !== "string") throw new Error("車両個体が正しくありません");
    if (unit.cargoDestination !== undefined && typeof unit.cargoDestination !== "string") throw new Error("貨車の行先が不正です");
    if (vehicleUnitIds.has(unit.id)) throw new Error(`車両個体IDが重複しています: ${unit.id}`);
    if (!operatorClassIds.has(unit.operatorClassId)) throw new Error(`車両個体の運行会社形式が存在しません: ${unit.operatorClassId}`);
    const opClass = value.fleet.operatorClasses.find((c: any) => c.id === unit.operatorClassId);
    const key = `${opClass.operatorId}:${unit.operatorNumber}`;
    if (operatorIdNumbers.has(key)) throw new Error(`運行会社車両番号が重複しています: ${unit.operatorNumber}`);
    operatorIdNumbers.add(key);
    vehicleUnitIds.add(unit.id);
  }

  const formationIds = new Set<string>();
  const assignedVehicleIds = new Set<string>();
  for (const formation of value.fleet.formations) {
    if (!isRecord(formation) || typeof formation.id !== "string" || typeof formation.name !== "string" || !Array.isArray(formation.vehicles) || !Array.isArray(formation.warnings)) throw new Error("編成が正しくありません");
    if (formationIds.has(formation.id)) throw new Error(`編成IDが重複しています: ${formation.id}`);
    formationIds.add(formation.id);
    if(formation.compositionPolicy!==undefined&&!["fixed","reconfigurable"].includes(formation.compositionPolicy))throw new Error("管理編成の固定方針が不正です");
    for (const v of formation.vehicles) {
      if (!isRecord(v) || typeof v.vehicleId !== "string" || !["forward", "reversed"].includes(v.orientation)) throw new Error("編成内車両が正しくありません");
      if (!vehicleUnitIds.has(v.vehicleId)) throw new Error(`編成内車両が存在しません: ${v.vehicleId}`);
      if (assignedVehicleIds.has(v.vehicleId)) throw new Error(`車両が複数の編成へ重複所属しています: ${v.vehicleId}`);
      assignedVehicleIds.add(v.vehicleId);
    }
  }

  assertNextIdIsUnused(value.nextOperatorClassId as number, operatorClassIds, "class-", "次の運行会社形式ID");
  assertNextIdIsUnused(value.nextVehicleUnitId as number, vehicleUnitIds, "vehicle-", "次の車両個体ID");
  assertNextIdIsUnused(value.nextFormationId as number, formationIds, "formation-", "次の編成ID");

  validateOperatingFormations(value as MapState);
  for (const group of value.fleet.trains) if (group.coreFormationId || group.coreVehicleId) formationIds.add(group.id);

  for (const id of vehicleUnitIds) formationIds.add(id);

  // Validate Line, ServiceSystem, Route, Operation, VehicleDuty, VehicleDutyExecution, OperationExecution
  const lineIds = new Set(Object.keys(value.lines));
  const serviceSystemIds = new Set(Object.keys(value.serviceSystems));
  const routeIds = new Set(Object.keys(value.operations));
  const operationIds = new Set(Object.keys(value.operations));
  const vehicleDutyIds = new Set(Object.keys(value.vehicleDuties));

  for (const [lineId, line] of Object.entries(value.lines)) {
    if (!isRecord(line) || line.id !== lineId || typeof line.name !== "string" || typeof line.color !== "string" || !Number.isFinite(line.displayOrder)) {
      throw new Error(`路線 ${lineId} の情報が正しくありません`);
    }
  }

  for (const [sysId, sys] of Object.entries(value.serviceSystems)) {
    if (!isRecord(sys) || sys.id !== sysId || typeof sys.name !== "string" || "lineId" in sys || !Number.isFinite(sys.displayOrder)) {
      throw new Error(`系統 ${sysId} の情報が正しくありません`);
    }
    validateSystemLines(sys.lineIds, value.lines as MapState["lines"]);
    if (sys.legacyConditionSystemIds !== undefined && (!Array.isArray(sys.legacyConditionSystemIds) || sys.legacyConditionSystemIds.some((id: unknown) => typeof id !== "string" || !serviceSystemIds.has(id)))) throw new Error("移行元の停止位置条件系統がありません");
  }

  for (const [routeId, route] of Object.entries(value.operations)) {
    if (!isRecord(route) || route.id !== routeId || typeof route.name !== "string" || typeof route.directionName !== "string" || !Array.isArray(route.stops) || !Array.isArray(route.legs)) {
      throw new Error(`経路 ${routeId} の構造が正しくありません`);
    }
    if ("couplings" in route) throw new Error("展開した併結区間は保存できません");
    if ("stationIds" in route) throw new Error("経路の停車場は停車区間から取得してください");
    const stopIds = new Set<string>();
    for (const stop of route.stops) {
      if (!isRecord(stop) || typeof stop.id !== "string" || stopIds.has(stop.id) || !Number.isInteger(stop.sequence) || typeof stop.sectionId !== "string" || !allStopPointIds.has(stop.sectionId) || ["stationId", "trackId", "distanceM"].some((key) => key in stop) || !["stop", "pass"].includes(stop.commercialType)) {
        throw new Error(`経路 ${routeId} の停車地点情報が正しくありません`);
      }
      stopIds.add(stop.id);
    }
    for (const leg of route.legs) {
      if (!isRecord(leg) || !Array.isArray(leg.tracks)) throw new Error(`経路 ${routeId} の区間走行情報が正しくありません`);
      for (const trTrack of leg.tracks) {
        if (!isRecord(trTrack) || !ids.has(trTrack.trackId) || !["forward", "reversed"].includes(trTrack.direction)) {
          throw new Error(`経路 ${routeId} の走行線路情報が正しくありません`);
        }
      }
    }
  }

  for (const [opId, op] of Object.entries(value.operations)) {
    if (!isRecord(op) || op.id !== opId || typeof op.name !== "string" || !isRecord(op.calendar) || !Array.isArray(op.stops) || !Array.isArray(op.legs) || "routeId" in op || "stopTimes" in op) {
      throw new Error(`運行 ${opId} の構造が正しくありません`);
    }
    validateServiceCalendar(op.calendar as any);
    if (op.parts === undefined) validatePlannedStops(op.stops, op.requiresReview === true && op.status === "invalid");
    if (op.legs.length !== (op.parts !== undefined ? 0 : Math.max(0, op.stops.length - 1))) throw new Error("停車予定と走行区間の件数が一致しません");
    op.stops.forEach((st: any, i: number) => {
      if (st.sequence !== i + 1 || !Number.isInteger(st.dayOffset) || st.dayOffset < 0 || "routeStopId" in st) throw new Error("停車予定の順序・日跨ぎが不正です");
    });
    op.legs.forEach((leg: any, i: number) => {
      if (leg.fromStopSequence !== i + 1 || leg.toStopSequence !== i + 2) throw new Error("走行区間の順序が不正です");
    });
    if ("lineAssignments" in op) throw new Error("所属指定は廃止されました");
    if (op.serviceSystemId !== undefined && (typeof op.serviceSystemId !== "string" || !serviceSystemIds.has(op.serviceSystemId))) throw new Error("運行の所属系統がありません");
  }

  validateOperationParts(value as MapState);

  for (const [dutyId, duty] of Object.entries(value.vehicleDuties)) {
    if (!isRecord(duty) || duty.id !== dutyId || typeof duty.name !== "string" || !Array.isArray(duty.assignments)) {
      throw new Error(`運用 ${dutyId} の構造が正しくありません`);
    }
    if (duty.defaultFormationId && !formationIds.has(duty.defaultFormationId)) {
      throw new Error(`運用 ${dutyId} の通常編成 ${duty.defaultFormationId} が存在しません`);
    }
    for (const a of duty.assignments) {
      if (!isRecord(a) || typeof a.operationId !== "string" || !operationIds.has(a.operationId) || !Number.isInteger(a.sequence) || !Number.isInteger(a.serviceDayOffset) || a.serviceDayOffset < 0) {
        throw new Error(`運用 ${dutyId} の運行割当が正しくありません`);
      }
    }
  }

  for (const [execId, exec] of Object.entries(value.vehicleDutyExecutions)) {
    if (!isRecord(exec) || exec.id !== execId || typeof exec.vehicleDutyId !== "string" || !vehicleDutyIds.has(exec.vehicleDutyId) || typeof exec.serviceDate !== "string") {
      throw new Error(`運用実施 ${execId} の情報が正しくありません`);
    }
    if (exec.formationId && !formationIds.has(exec.formationId)) {
      throw new Error(`運用実施 ${execId} の差し替え編成が存在しません: ${exec.formationId}`);
    }
  }

  for (const [opExecId, opExec] of Object.entries(value.operationExecutions)) {
    if (!isRecord(opExec) || opExec.id !== opExecId || typeof opExec.operationId !== "string" || !operationIds.has(opExec.operationId) || typeof opExec.formationId !== "string" || !formationIds.has(opExec.formationId) || typeof opExec.serviceDate !== "string" || !Number.isFinite(opExec.scheduledDepartureTimeMs) || !["planned", "reserved", "operating", "completed", "cancelled", "failed"].includes(opExec.status)) {
      throw new Error(`運行実行 ${opExecId} の情報が正しくありません`);
    }
  }

  assertNextIdIsUnused(value.nextLineId as number, lineIds, "line-", "次の路線ID");
  assertNextIdIsUnused(value.nextServiceSystemId as number, serviceSystemIds, "sys-", "次の系統ID");

  assertNextIdIsUnused(value.nextOperationId as number, operationIds, "op-", "次の運行ID");
  assertNextIdIsUnused(value.nextVehicleDutyId as number, vehicleDutyIds, "duty-", "次の運用ID");

  const placementIds = new Set<string>();
  const placedFormationIds = new Set<string>();
  for (const placement of value.vehiclePlacements as VehiclePlacement[]) {
    if (!isRecord(placement) || typeof placement.id !== "string" || typeof placement.formationId !== "string" || typeof placement.stationId !== "string" || typeof placement.trackId !== "string" || !isFiniteNumber(placement.centerDistanceM) || !isFiniteNumber(placement.occupiedStartDistanceM) || !isFiniteNumber(placement.occupiedEndDistanceM) || !["forward", "reversed"].includes(placement.orientation)) throw new Error("車両配置が正しくありません");
    if (placementIds.has(placement.id)) throw new Error(`配置IDが重複しています: ${placement.id}`);
    placementIds.add(placement.id);
    if (!formationIds.has(placement.formationId)) throw new Error(`配置対象の編成が存在しません: ${placement.formationId}`);
    if (placedFormationIds.has(placement.formationId)) throw new Error(`編成が複数の場所へ重複配置されています: ${placement.formationId}`);
    placedFormationIds.add(placement.formationId);
    if (!stationIds.has(placement.stationId)) throw new Error(`配置先の駅が存在しません: ${placement.stationId}`);
    if (!ids.has(placement.trackId)) throw new Error(`配置先の線路が存在しません: ${placement.trackId}`);
    const station = (value.stations as any[]).find((s) => s.id === placement.stationId)!;
    const section = station.sections.find((item: any) => item.trackId === placement.trackId && placement.centerDistanceM >= item.startM - 0.001 && placement.centerDistanceM <= item.endM + 0.001);
    if (!section) throw new Error(`配置先の駅に指定線路の停車区間がありません: ${placement.stationId}`);
    const formation = getRuntimeFormation(value.fleet as any, placement.formationId)!;
    if (!Array.isArray(formation.vehicles) || formation.vehicles.length === 0) {
      throw new Error("空の編成は配置できません");
    }
    if (placement.occupiedStartDistanceM < 0 || placement.occupiedEndDistanceM <= placement.occupiedStartDistanceM) throw new Error("配置占有距離が正しくありません");
    const track = (value.tracks as Track[]).find((t) => t.id === placement.trackId)!;
    const trackLength = analyzeLine(sampleTrack(track)).lengthM;
    if (placement.occupiedEndDistanceM > trackLength + 0.001) throw new Error("配置占有距離が線路長を超えています");
  }

  for (let i = 0; i < value.vehiclePlacements.length; i += 1) {
    for (let j = i + 1; j < value.vehiclePlacements.length; j += 1) {
      const p1 = value.vehiclePlacements[i];
      const p2 = value.vehiclePlacements[j];
      if (p1.trackId === p2.trackId) {
        if (p1.occupiedStartDistanceM <= p2.occupiedEndDistanceM && p2.occupiedStartDistanceM <= p1.occupiedEndDistanceM) {
          throw new Error(`同一線路上で編成の配置位置が重複しています: ${p1.trackId}`);
        }
      }
    }
  }

  const trainIds = new Set<string>();
  const operatingFormationIds = new Set<string>();
  for (const train of value.operatingTrains) {
    if (!isRecord(train) || typeof train.id !== "string" || trainIds.has(train.id) || typeof train.name !== "string" || typeof train.formationId !== "string" || typeof train.operationId !== "string" || !routeIds.has(train.operationId) || !isFiniteNumber(train.speedKph) || !isFiniteNumber(train.dwellSeconds) || !["running", "dwelling", "completed"].includes(String(train.state)) || !Number.isInteger(train.legIndex) || !Number.isInteger(train.traversalIndex) || !isFiniteNumber(train.distanceOnTraversalM) || !isFiniteNumber(train.remainingDwellSeconds) || !isPoint(train.position)) throw new Error("運行列車が正しくありません");
    if (!formationIds.has(train.formationId)) throw new Error(`運行列車の編成が存在しません: ${train.formationId}`);
    trainIds.add(train.id);
    if (train.state !== "completed") {
      if (operatingFormationIds.has(train.formationId)) throw new Error(`編成が複数の運行列車へ重複登録されています: ${train.formationId}`);
      operatingFormationIds.add(train.formationId);
    }
  }

  for (const formationId of operatingFormationIds) {
    if (placedFormationIds.has(formationId)) throw new Error(`運行中の編成が配置状態に重複して存在しています: ${formationId}`);
  }

  for(const train of value.operatingTrains)if(train.currentSpeedKph!==undefined&&(!Number.isFinite(train.currentSpeedKph)||train.currentSpeedKph<0))throw new Error("列車の現在速度が不正です");

  validateCoupledRuntime(value as MapState);
  validateVehicleRows(value as MapState);
  validateProcurement(value as MapState);
  assertNextIdIsUnused(value.nextOperatingTrainId as number, trainIds, "operating-train-", "次の運行列車ID");
}

function validateTrack(value: unknown, ids: Set<string>): asserts value is Track {
  if (!isRecord(value) || typeof value.id !== "string" || value.id.length === 0) throw new Error("線路IDが正しくありません");
  if (ids.has(value.id)) throw new Error(`線路IDが重複しています: ${value.id}`);
  ids.add(value.id);
  if (value.geometry !== "straight" && value.geometry !== "curve") throw new Error(`${value.id}の線形種別が正しくありません`);
  if (value.resolvedPath !== true) throw new Error(`${value.id}の完成線形がありません`);
  if (!Array.isArray(value.points) || value.points.length < 2 || !value.points.every(isPoint)) throw new Error(`${value.id}の座標が正しくありません`);
  validateSpecification(value.specification, value.id);
  if (!isRecord(value.engineering) || !isFiniteNumber(value.engineering.designSpeedKmh)) throw new Error(`${value.id}の工学状態が正しくありません`);
  if (!TRACK_KINDS.includes(value.kind as never)) throw new Error(`${value.id}の線路区分が正しくありません`);
  if (value.engineering.builtMinimumRadiusM !== null && !isFiniteNumber(value.engineering.builtMinimumRadiusM)) throw new Error(`${value.id}の最小半径が正しくありません`);
  if (!Array.isArray(value.engineering.cantProfile) || !value.engineering.cantProfile.every((point) => isRecord(point) && isFiniteNumber(point.distanceM) && isFiniteNumber(point.cantMm))) throw new Error(`${value.id}のカントが正しくありません`);
  if (value.startConnection !== undefined) validateConnection(value.startConnection, value.id);
  if (value.endConnection !== undefined) validateConnection(value.endConnection, value.id);
}

function validateSpecification(value: unknown, trackId: string): void {
  if (!isRecord(value) || typeof value.gaugeId !== "string" || typeof value.railProfileId !== "string" || typeof value.supportSystemId !== "string" || typeof value.roadbedId !== "string") throw new Error(`${trackId}の軌道構成が正しくありません`);
  trackCatalog.validateSpecification({ gaugeId: value.gaugeId, railProfileId: value.railProfileId, supportSystemId: value.supportSystemId, roadbedId: value.roadbedId });
}

function validateConnection(value: unknown, trackId: string): void {
  if (!isRecord(value) || typeof value.trackId !== "string") throw new Error(`${trackId}の接続情報が正しくありません`);
  if (typeof value.junctionId !== "string") throw new Error(`${trackId}の接続点情報が正しくありません`);
}

function migrateVersion1(value: Record<string, any>): MapState {
  if (!Array.isArray(value.tracks)) throw new Error("旧セーブに線路一覧がありません");
  const state: any = { version: 8, clock: createInitialClock(), tracks: [], trackGroups: [], junctions: [], stations: [], routes: [], operatingTrains: [], nextTrackId: 1, nextTrackGroupId: 1, nextJunctionId: 1, nextStationId: 1, nextRouteId: 1, nextOperatingTrainId: 1 };
  const laneIdMap = new Map<string, string>();
  const legacyTracks: { source: Record<string, any>; newIds: string[] }[] = [];

  for (const source of value.tracks) {
    if (!isRecord(source) || (source.geometry !== "straight" && source.geometry !== "curve") || !Array.isArray(source.points) || !source.points.every(isPoint)) throw new Error("旧セーブの線路が正しくありません");
    const count = Number.isInteger(source.trackCount) && source.trackCount > 0 ? source.trackCount : 1;
    const spacing = isFiniteNumber(source.trackSpacing) && source.trackSpacing > 0 ? source.trackSpacing : 12;
    validateSpecification(source.specification, String(source.id));
    const center = sampleTrack({ geometry: source.geometry, points: source.points, startTangent: source.startTangent, endTangent: source.endTangent });
    const paths = createParallelLines(center, count, spacing);
    const newIds = paths.map(() => `track-${state.nextTrackId++}`);
    legacyTracks.push({ source, newIds });
    const oldLanes = Array.isArray(source.lanes) ? source.lanes : [];
    newIds.forEach((id, index) => laneIdMap.set(typeof oldLanes[index]?.id === "string" ? oldLanes[index].id : `${source.id}-lane-${index + 1}`, id));
    paths.forEach((path, index) => {
      const alignment = analyzeLine(path);
      const speed = isFiniteNumber(source.engineering?.designSpeedKmh) ? source.engineering.designSpeedKmh : 80;
      const gaugeMm = trackCatalog.getGauge(source.specification.gaugeId).gaugeMm;
      const cantMm = recommendedCantMm(gaugeMm, speed, alignment.minimumRadiusM);
      state.tracks.push({ id: newIds[index], kind: "main", geometry: source.geometry, points: path, resolvedPath: true, specification: structuredClone(source.specification), engineering: { designSpeedKmh: speed, builtMinimumRadiusM: alignment.minimumRadiusM, cantProfile: [{ distanceM: 0, cantMm }, { distanceM: alignment.lengthM, cantMm }] } });
    });
    if (newIds.length >= 2) state.trackGroups.push({ id: `track-group-${state.nextTrackGroupId}`, name: `線路群 ${state.nextTrackGroupId++}`, trackIds: newIds });
  }

  legacyTracks.forEach(({ source, newIds }) => {
    for (const key of ["startConnection", "endConnection"] as const) {
      const connection = source[key];
      if (!isRecord(connection) || !Array.isArray(connection.lanePairs)) continue;
      for (const pair of connection.lanePairs) {
        if (!isRecord(pair)) continue;
        const ownId = laneIdMap.get(String(pair.ownLaneId));
        const otherId = laneIdMap.get(String(pair.otherLaneId));
        const track = state.tracks.find((item: any) => item.id === ownId);
        if (track && otherId) track[key] = { trackId: otherId };
      }
      if (connection.lanePairs.length === 0 && newIds[0]) {
        const legacyTarget = legacyTracks.find((item) => item.source.id === connection.trackId)?.newIds[0];
        const track = state.tracks.find((item: any) => item.id === newIds[0]);
        if (track && legacyTarget) track[key] = { trackId: legacyTarget };
      }
    }
  });
  addMigratedJunctions(state);
  return migrateVersion8(state);
}

function migrateVersion2(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 8;
  state.clock = createInitialClock();
  state.junctions = [];
  state.nextJunctionId = 1;
  state.stations = [];
  state.nextStationId = 1;
  state.routes = [];
  state.operatingTrains = [];
  state.nextRouteId = 1;
  state.nextOperatingTrainId = 1;
  addMigratedJunctions(state);
  return migrateVersion8(state);
}

function migrateVersion3(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 8;
  state.clock = createInitialClock();
  state.stations = [];
  state.nextStationId = 1;
  state.routes = [];
  state.operatingTrains = [];
  state.nextRouteId = 1;
  state.nextOperatingTrainId = 1;
  return migrateVersion8(state);
}

function migrateVersion4(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  for (const station of state.stations ?? []) station.stopPoints = (station.stopPoints ?? []).map((stopPoint: any) => ({ ...stopPoint, lengthM: 120 }));
  state.version = 5;
  return migrateVersion5(state);
}

function migrateVersion5(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 8;
  state.clock = createInitialClock();
  for (const station of state.stations) {
    station.stopPoints = station.stopPoints.map((legacy: any) => {
      const track = state.tracks.find((item: any) => item.id === legacy.trackId);
      if (!track) throw new Error(`${station.id}の停車地点線路が存在しません`);
      const path = sampleTrack(track);
      const total = analyzeLine(path).lengthM;
      const startDistanceM = Math.max(0, legacy.distanceM - legacy.lengthM / 2);
      const endDistanceM = Math.min(total, legacy.distanceM + legacy.lengthM / 2);
      return { trackId: legacy.trackId, startDistanceM, endDistanceM, startPosition: pointAtDistance(path, startDistanceM), endPosition: pointAtDistance(path, endDistanceM), direction: "both" as const };
    });
    const stopPoint = station.stopPoints[0];
    if (stopPoint) station.position = pointAtDistance(sampleTrack(state.tracks.find((item: any) => item.id === stopPoint.trackId)!), (stopPoint.startDistanceM + stopPoint.endDistanceM) / 2);
  }
  state.routes = [];
  state.operatingTrains = [];
  state.nextRouteId = 1;
  state.nextOperatingTrainId = 1;
  return migrateVersion8(state);
}

function migrateVersion6(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 8;
  state.clock = createInitialClock();
  state.routes = [];
  state.operatingTrains = [];
  state.nextRouteId = 1;
  state.nextOperatingTrainId = 1;
  return migrateVersion8(state);
}

function migrateVersion7(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 8;
  state.clock = createInitialClock();
  return migrateVersion8(state);
}

function migrateVersion8(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 9;
  state.fleet = createInitialFleetState();
  state.vehiclePlacements = [];
  state.dispatchReservations = [];
  state.nextOperatorClassId = 1;
  state.nextVehicleUnitId = 1;
  state.nextFormationId = 1;
  state.nextDispatchReservationId = 1;
  state.operatingTrains = [];
  return migrateVersion9(state);
}

function migrateVersion9(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 10;

  state.lines = isRecord(state.lines) ? state.lines : {};
  state.servicePatterns = isRecord(state.servicePatterns) ? state.servicePatterns : {};
  state.stopPatterns = isRecord(state.stopPatterns) ? state.stopPatterns : {};
  state.operationRoutes = isRecord(state.operationRoutes) ? state.operationRoutes : {};
  state.trainRuns = isRecord(state.trainRuns) ? state.trainRuns : {};

  state.nextLineId = Number.isInteger(state.nextLineId) ? state.nextLineId : 1;
  state.nextServicePatternId = Number.isInteger(state.nextServicePatternId) ? state.nextServicePatternId : 1;
  state.nextStopPatternId = Number.isInteger(state.nextStopPatternId) ? state.nextStopPatternId : 1;
  state.nextOperationRouteId = Number.isInteger(state.nextOperationRouteId) ? state.nextOperationRouteId : 1;
  state.nextTrainRunId = Number.isInteger(state.nextTrainRunId) ? state.nextTrainRunId : 1;

  const now = state.clock?.currentTimeMs ?? Date.now();

  // Ensure all station stopPoints have stable id
  if (Array.isArray(state.stations)) {
    for (const station of state.stations) {
      if (Array.isArray(station.stopPoints)) {
        station.stopPoints.forEach((sp: any, index: number) => {
          if (!sp.id) sp.id = `${station.id}-sp-${index + 1}`;
        });
      }
    }
  }

  let defaultLineId = "line-default";
  if (Object.keys(state.lines).length === 0) {
    state.lines[defaultLineId] = {
      id: defaultLineId,
      name: "既定路線",
      code: "DEF",
      color: "#4B5563",
      servicePatternIds: ["sp-default"],
      createdAtGameTimeMs: now,
      updatedAtGameTimeMs: now,
    };
    state.nextLineId = Math.max(state.nextLineId, 2);
  } else {
    defaultLineId = Object.keys(state.lines)[0];
  }

  let defaultSpId = "sp-default";
  if (Object.keys(state.servicePatterns).length === 0) {
    state.servicePatterns[defaultSpId] = {
      id: defaultSpId,
      name: "既定運行系統",
      type: "local",
      lineIds: [defaultLineId],
      directions: [
        {
          id: "dir-default",
          name: "下り",
          stopPatternId: "spat-default",
          routeIds: [],
        },
      ],
      createdAtGameTimeMs: now,
      updatedAtGameTimeMs: now,
    };
    state.stopPatterns["spat-default"] = {
      id: "spat-default",
      servicePatternId: defaultSpId,
      directionId: "dir-default",
      stops: [],
    };
    state.nextServicePatternId = Math.max(state.nextServicePatternId, 2);
    state.nextStopPatternId = Math.max(state.nextStopPatternId, 2);
    if (!state.lines[defaultLineId].servicePatternIds.includes(defaultSpId)) {
      state.lines[defaultLineId].servicePatternIds.push(defaultSpId);
    }
  } else {
    defaultSpId = Object.keys(state.servicePatterns)[0];
  }

  const sp = state.servicePatterns[defaultSpId];

  // Upgrade legacy routes array into operationRoutes & stopPatterns
  const legacyRoutes: any[] = Array.isArray(state.routes) ? state.routes : [];
  for (const oldRoute of legacyRoutes) {
    if (!oldRoute || typeof oldRoute.id !== "string") continue;
    if (state.operationRoutes[oldRoute.id]) continue;

    const dirId = `dir-default-${oldRoute.id}`;
    const spatId = `spat-default-${oldRoute.id}`;

    const stationIds: string[] = Array.isArray(oldRoute.stationIds) ? oldRoute.stationIds : [];
    const stopPatternStops: any[] = stationIds.map((stId, index) => ({
      sequence: index + 1,
      stationId: stId,
      commercialType: "stop",
      defaultDwellSeconds: 5,
    }));
    state.stopPatterns[spatId] = {
      id: spatId,
      servicePatternId: defaultSpId,
      directionId: dirId,
      stops: stopPatternStops,
    };
    state.nextStopPatternId += 1;

    const routeStops: any[] = stationIds.map((stId, index) => {
      const station = (state.stations as any[])?.find((s) => s.id === stId);
      const leg = oldRoute.legs?.[index];
      const prevLeg = oldRoute.legs?.[index - 1];
      const legTrack = Array.isArray(leg) ? leg[0] : (leg as any)?.tracks?.[0];
      const prevLegTrack = Array.isArray(prevLeg) ? prevLeg.at(-1) : (prevLeg as any)?.tracks?.at(-1);
      const trackId = legTrack?.trackId || prevLegTrack?.trackId || station?.stopPoints?.[0]?.trackId || "";
      const stopPoint = station?.stopPoints?.find((sp: any) => sp.trackId === trackId) || station?.stopPoints?.[0];
      return {
        sequence: index + 1,
        stationId: stId,
        trackId,
        stopPointId: stopPoint?.id || `${stId}-sp-1`,
        stopPointIndex: 0,
        distanceM: 0,
        commercialType: "stop",
        dwellSeconds: 5,
      };
    });

    const legacyLegs: any[][] = Array.isArray(oldRoute.legs) ? oldRoute.legs : [];
    const routeLegs: any[] = legacyLegs.map((oldLeg, legIndex) => {
      const tracks = (Array.isArray(oldLeg) ? oldLeg : []).map((t: any) => {
        const from = t.fromDistanceM ?? 0;
        const to = t.toDistanceM ?? 0;
        return {
          trackId: t.trackId,
          direction: from <= to ? "forward" : "reversed",
          startDistanceM: Math.min(from, to),
          endDistanceM: Math.max(from, to),
          lengthM: Math.abs(to - from),
        };
      });
      const legDist = tracks.reduce((sum: number, tr: any) => sum + tr.lengthM, 0);
      return {
        fromStopSequence: legIndex + 1,
        toStopSequence: legIndex + 2,
        tracks,
        junctionIds: [],
        totalDistanceM: legDist,
      };
    });

    const totalDist = oldRoute.lengthM ?? routeLegs.reduce((sum: number, leg: any) => sum + leg.totalDistanceM, 0);

    const newOpRoute = {
      id: oldRoute.id,
      servicePatternId: defaultSpId,
      directionId: dirId,
      stopPatternId: spatId,
      name: oldRoute.name || `運行経路 ${oldRoute.id}`,
      stationIds,
      stops: routeStops,
      legs: routeLegs,
      totalDistanceM: totalDist,
      lengthM: totalDist,
      status: "active" as const,
      createdAtGameTimeMs: now,
    };
    state.operationRoutes[oldRoute.id] = newOpRoute;

    if (!sp.directions.some((d: any) => d.id === dirId)) {
      sp.directions.push({
        id: dirId,
        name: "下り",
        stopPatternId: spatId,
        routeIds: [oldRoute.id],
      });
    }
  }

  // Convert dispatchReservations to trainRuns
  if (Array.isArray(state.dispatchReservations)) {
    for (const res of state.dispatchReservations) {
      const runId = `run-${res.id}`;
      state.trainRuns[runId] = {
        id: runId,
        servicePatternId: defaultSpId,
        directionId: "dir-default",
        routeId: res.routeId,
        formationId: res.formationId,
        scheduledDepartureTimeMs: res.departureTimeMs,
        requestedSpeedKph: 80,
        status: res.status === "pending" ? "reserved" : (res.status || "planned"),
        createdAtGameTimeMs: res.createdAtGameTimeMs ?? now,
      };
    }
  }

  // Remove legacy properties from MapState
  delete state.routes;
  delete state.dispatchReservations;

  return migrateVersion10(state);
}

function migrateVersion10(value: Record<string, any>): MapState {
  const state = structuredClone(value);
  state.version = 11;

  const now = state.clock?.currentTimeMs ?? Date.now();

  state.lines = isRecord(state.lines) ? state.lines : {};
  state.serviceSystems = {};
  state.routes = {};
  state.operations = {};
  state.vehicleDuties = {};
  state.vehicleDutyExecutions = {};
  state.operationExecutions = {};

  let defaultLineId = "line-default";
  if (Object.keys(state.lines).length === 0) {
    state.lines[defaultLineId] = {
      id: defaultLineId,
      name: "既定路線",
      code: "DEF",
      color: "#4B5563",
      displayOrder: 1,
      createdAtGameTimeMs: now,
      updatedAtGameTimeMs: now,
    };
  } else {
    defaultLineId = Object.keys(state.lines)[0];
    Object.values(state.lines).forEach((line: any, idx: number) => {
      line.displayOrder = line.displayOrder ?? idx + 1;
      delete line.servicePatternIds;
    });
  }

  // Migrate ServicePatterns -> ServiceSystems
  const legacyServicePatterns = isRecord(state.servicePatterns) ? state.servicePatterns : {};
  let defaultSystemId = "sys-default";

  if (Object.keys(legacyServicePatterns).length === 0) {
    state.serviceSystems[defaultSystemId] = {
      id: defaultSystemId,
      lineId: defaultLineId,
      name: "既定系統",
      displayOrder: 1,
      createdAtGameTimeMs: now,
      updatedAtGameTimeMs: now,
    };
  } else {
    Object.values(legacyServicePatterns).forEach((sp: any, idx: number) => {
      const lineId = Array.isArray(sp.lineIds) && sp.lineIds[0] ? sp.lineIds[0] : defaultLineId;
      state.serviceSystems[sp.id] = {
        id: sp.id,
        lineId,
        name: sp.name || `系統 ${idx + 1}`,
        shortName: sp.type === "local" ? "各停" : sp.type === "rapid" ? "快速" : undefined,
        displayOrder: idx + 1,
        createdAtGameTimeMs: sp.createdAtGameTimeMs ?? now,
        updatedAtGameTimeMs: sp.updatedAtGameTimeMs ?? now,
      };
      if (idx === 0) defaultSystemId = sp.id;
    });
  }

  // Migrate OperationRoutes -> Routes
  const legacyOpRoutes = isRecord(state.operationRoutes) ? state.operationRoutes : {};
  for (const [routeId, oldRoute] of Object.entries(legacyOpRoutes) as [string, any][]) {
    const sp = legacyServicePatterns[oldRoute.servicePatternId || ""];
    const dir = sp?.directions?.find((d: any) => d.id === oldRoute.directionId);
    const directionName = dir?.name || "下り";

    const stops = (oldRoute.stops || []).map((st: any, idx: number) => ({
      id: st.id || st.stopPointId || `rstop-${idx + 1}-${st.stationId}`,
      sequence: idx + 1,
      stationId: st.stationId,
      trackId: st.trackId,
      stopPointId: st.stopPointId,
      stopPointIndex: st.stopPointIndex ?? 0,
      distanceM: st.distanceM ?? 0,
      commercialType: st.commercialType || "stop",
      dwellSeconds: st.dwellSeconds ?? 5,
    }));

    state.routes[routeId] = {
      id: routeId,
      name: oldRoute.name || `経路 ${routeId}`,
      directionName,
      stops,
      legs: oldRoute.legs || [],
      totalDistanceM: oldRoute.totalDistanceM ?? oldRoute.lengthM ?? 0,
      lengthM: oldRoute.totalDistanceM ?? oldRoute.lengthM ?? 0,
      status: oldRoute.status || "active",
      createdAtGameTimeMs: oldRoute.createdAtGameTimeMs ?? now,
      updatedAtGameTimeMs: now,
    };
  }

  // Migrate TrainRuns -> Operations, VehicleDuties, OperationExecutions
  const legacyTrainRuns = isRecord(state.trainRuns) ? state.trainRuns : {};
  for (const [runId, run] of Object.entries(legacyTrainRuns) as [string, any][]) {
    const route = state.routes[run.routeId];
    if (!route) continue;
    const opId = `op-${runId.replace(/^run-/, "")}`;
    const oldRoute = legacyOpRoutes[run.routeId];
    const sp = oldRoute ? legacyServicePatterns[oldRoute.servicePatternId || ""] : undefined;
    const primaryLineId = sp?.lineIds?.[0] || defaultLineId;
    const primarySystemId = (oldRoute && state.serviceSystems[oldRoute.servicePatternId]) ? oldRoute.servicePatternId : undefined;
    const lineAssignments = primaryLineId ? [{
      lineId: primaryLineId,
      serviceSystemId: primarySystemId,
    }] : undefined;

    // Create stopTimes from scheduledDepartureTimeMs
    const stopTimes = (route?.stops || []).map((st: any, idx: number) => {
      const isFirst = idx === 0;
      const isLast = idx === (route?.stops?.length ?? 1) - 1;
      const baseSec = Math.floor((run.scheduledDepartureTimeMs % 86400000) / 1000);
      const depSec = baseSec + idx * 120;
      const arrSec = isFirst ? undefined : formatSec(depSec - 30);
      return {
        routeStopId: st.id,
        arrivalTime: arrSec,
        departureTime: isLast ? undefined : formatSec(depSec),
        dayOffset: 0,
      };
    });

    state.operations[opId] = {
      id: opId,
      name: `運行 ${opId}`,
      routeId: run.routeId,
      calendar: { weekdays: [0, 1, 2, 3, 4, 5, 6] },
      stopTimes,
      lineAssignments,
      requiresReview: false,
      createdAtGameTimeMs: run.createdAtGameTimeMs ?? now,
      updatedAtGameTimeMs: now,
    };

    const dutyId = `duty-${runId.replace(/^run-/, "")}`;
    state.vehicleDuties[dutyId] = {
      id: dutyId,
      name: `運用 ${dutyId}`,
      assignments: [{ operationId: opId, sequence: 1, serviceDayOffset: 0 }],
      defaultFormationId: run.formationId,
      createdAtGameTimeMs: run.createdAtGameTimeMs ?? now,
      updatedAtGameTimeMs: now,
    };

    state.operationExecutions[runId] = {
      id: runId,
      operationId: opId,
      vehicleDutyId: dutyId,
      formationId: run.formationId,
      serviceDate: formatServiceDateUtc(run.scheduledDepartureTimeMs),
      scheduledDepartureTimeMs: run.scheduledDepartureTimeMs,
      actualDepartureTimeMs: run.actualDepartureTimeMs,
      completedTimeMs: run.completedTimeMs,
      requestedSpeedKph: run.requestedSpeedKph || 80,
      dwellSeconds: run.dwellSeconds,
      status: run.status || "planned",
      currentStopSequence: run.currentStopSequence || 1,
      operatingTrainId: run.operatingTrainId,
      failureReason: run.failureReason,
      createdAtGameTimeMs: run.createdAtGameTimeMs ?? now,
      updatedAtGameTimeMs: run.updatedAtGameTimeMs ?? now,
    };
  }

  // Create default operations for any Route that had no train runs
  for (const [rId, route] of Object.entries(state.routes) as [string, any][]) {
    const hasOp = Object.values(state.operations).some((o: any) => o.routeId === rId);
    if (!hasOp) {
      const opId = `op-default-${rId}`;
      const stopTimes = route.stops.map((st: any, idx: number) => {
        const isFirst = idx === 0;
        const isLast = idx === route.stops.length - 1;
        const depSec = 28800 + idx * 120; // 08:00:00
        return {
          routeStopId: st.id,
          arrivalTime: isFirst ? undefined : formatSec(depSec - 30),
          departureTime: isLast ? undefined : formatSec(depSec),
          dayOffset: 0,
        };
      });
      state.operations[opId] = {
        id: opId,
        name: `運行 ${route.name}`,
        routeId: rId,
        calendar: { weekdays: [0, 1, 2, 3, 4, 5, 6] },
        stopTimes,
        lineAssignments: [{ lineId: defaultLineId, serviceSystemId: defaultSystemId }],
        requiresReview: false,
        createdAtGameTimeMs: now,
        updatedAtGameTimeMs: now,
      };
    }
  }

  // Clean up legacy v10 keys
  delete state.servicePatterns;
  delete state.stopPatterns;
  delete state.operationRoutes;
  delete state.trainRuns;
  delete state.nextServicePatternId;
  delete state.nextStopPatternId;
  delete state.nextOperationRouteId;
  delete state.nextTrainRunId;
  delete state.dispatchReservations;
  delete state.nextDispatchReservationId;

  // Next IDs
  state.nextLineId = Math.max(state.nextLineId || 1, Object.keys(state.lines).length + 1);
  state.nextServiceSystemId = Math.max(Object.keys(state.serviceSystems).length + 1, 1);
  state.nextRouteId = Math.max(state.nextRouteId || 1, Object.keys(state.routes).length + 1);
  state.nextOperationId = Math.max(Object.keys(state.operations).length + 1, 1);
  state.nextVehicleDutyId = Math.max(Object.keys(state.vehicleDuties).length + 1, 1);
  state.nextVehicleDutyExecutionId = 1;
  state.nextOperationExecutionId = Math.max(Object.keys(state.operationExecutions).length + 1, 1);

  return migrateVersion11(state);
}

function normalizeVersion11(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  if (isRecord(state.routes) && isRecord(state.operations)) {
    for (const [, op] of Object.entries(state.operations) as [string, any][]) {
      if ((!op.lineAssignments || op.lineAssignments.length === 0) && op.routeId && state.routes[op.routeId]?.lineSections) {
        const sections = state.routes[op.routeId].lineSections;
        if (Array.isArray(sections)) {
          const assignmentMap = new Map<string, { lineId: string; serviceSystemId?: string }>();
          for (const sec of sections) {
            if (sec && sec.lineId) {
              if (!assignmentMap.has(sec.lineId)) {
                assignmentMap.set(sec.lineId, {
                  lineId: sec.lineId,
                  serviceSystemId: sec.serviceSystemId || undefined,
                });
              } else if (sec.serviceSystemId && !assignmentMap.get(sec.lineId)!.serviceSystemId) {
                assignmentMap.get(sec.lineId)!.serviceSystemId = sec.serviceSystemId;
              }
            }
          }
          if (assignmentMap.size > 0) {
            op.lineAssignments = Array.from(assignmentMap.values());
          }
        }
      }
    }
    for (const route of Object.values(state.routes) as any[]) {
      delete route.lineSections;
    }
  }
  return migrateVersion11(state);
}

// version 12 で転てつ器を導入した。既存の接続点はそのまま残り、
// 転てつ器としては記録されない。暗黙の分岐はそのままの扱いとする。
function migrateVersion11(value: Record<string, any>): MapState {
  const state: any = structuredClone(value);
  state.version = 12;
  state.turnouts = [];
  state.nextTurnoutId = 1;
  return normalizeVersion12(state);
}

function normalizeVersion12(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  if (!Array.isArray(state.turnouts)) state.turnouts = [];
  if (!Number.isInteger(state.nextTurnoutId) || state.nextTurnoutId < 1) {
    state.nextTurnoutId = state.turnouts.length + 1;
  }
  return migrateVersion12(state);
}

// version 13 で停車場と線路へ運転上の区分を導入した。
// 既存データは停車場を駅、線路を本線として扱う。
function migrateVersion12(value: Record<string, any>): MapState {
  const state: any = structuredClone(value);
  state.version = 13;
  for (const track of state.tracks ?? []) if (!track.kind) track.kind = "main";
  for (const station of state.stations ?? []) if (!station.kind) station.kind = "station";
  return normalizeVersion13(state);
}

function normalizeVersion13(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 14;
  for (const track of state.tracks ?? []) if (!track.kind) track.kind = "main";
  for (const station of state.stations ?? []) if (!station.kind) station.kind = "station";
  return normalizeVersion14(state);
}

function normalizeVersion14(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 15;
  state.stationComplexes ??= []; state.stationAreas ??= [];
  state.nextStationComplexId ??= 1; state.nextStationAreaId ??= 1;
  return normalizeVersion15(state);
}

// version 16 で停車場を一つの実体へ統合した。v15の「用途領域」は、停車可能な役割なら
// 所有区間と所属を関連停車場へ移し、通過用の区分は捨てる。旧 kind と facilityUse は role へ畳む。
const ROLE_FROM_AREA_ROLE: Record<string, string> = { platform: "platform", stabling: "stabling", headshunt: "headshunt", maintenance: "maintenance", workshop: "workshop", unknown: "unknown" };
const ROLE_FROM_FACILITY_USE: Record<string, string> = { stabling: "stabling", headshunt: "headshunt", maintenance: "maintenance", depot: "workshop", unknown: "unknown" };
function legacyStationRole(station: Record<string, any>): string {
  if (station.kind === "station") return "platform";
  if (station.kind === "signal-box") return "signal-box";
  return ROLE_FROM_FACILITY_USE[station.facilityUse as string] ?? "unknown";
}
function normalizeVersion15(raw: Record<string, any>): MapState {
  const state: any = structuredClone(raw);
  state.version = 16;
  const areas: any[] = Array.isArray(state.stationAreas) ? state.stationAreas : [];
  const areaByStation = new Map<string, any>();
  for (const area of areas) if (typeof area?.stationId === "string") areaByStation.set(area.stationId, area);

  for (const station of state.stations ?? []) {
    const area = areaByStation.get(station.id);
    station.role = (area && ROLE_FROM_AREA_ROLE[area.role]) || legacyStationRole(station);
    station.ranges = Array.isArray(area?.ranges)
      ? structuredClone(area.ranges)
      : (station.stopPoints ?? []).map((point: any) => ({ trackId: point.trackId, startM: point.startDistanceM, endM: point.endDistanceM }));
    // この段ではまだv17の形。停車区間への統合はnormalizeVersion18が行う。
    station.basis = area?.basis ?? (station.role === "platform" ? "source" : "layout");
    if (typeof area?.complexId === "string") station.complexId = area.complexId;
    if (area?.note !== undefined) station.note = area.note;
    delete station.kind; delete station.facilityUse;
  }

  for (const area of areas) {
    if (typeof area?.stationId === "string") continue;
    if (area.role === "throat" || area.role === "transit") continue;
    // 停車場を作れなかった停車可能役割の領域は、所有区間を保つ停車場へ移す。
    const station: any = { id: `station-${state.nextStationId++}`, name: area.name, role: ROLE_FROM_AREA_ROLE[area.role] ?? "unknown", position: { x: 0, y: 0 }, ranges: structuredClone(area.ranges), stopPoints: [], basis: area.basis };
    if (typeof area.complexId === "string") station.complexId = area.complexId;
    if (area.note !== undefined) station.note = area.note;
    state.stations.push(station);
    station.stopPoints = [];
  }
  delete state.stationAreas; delete state.nextStationAreaId;
  return normalizeVersion16(state);
}

// 通路情報だけを捨て、線路・接続・停車場を維持する。
function normalizeVersion16(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 17;
  delete state.stationPassages;
  delete state.nextStationPassageId;
  state.specialFacilities = [];
  state.nextSpecialFacilityId = 1;
  return normalizeVersion17(state);
}

/**
 * v17→v18。旧世代（v10期）の別名 operationRoutes・servicePatterns・stopPatterns・trainRuns と
 * その採番を保存から落とす。正本は routes・serviceSystems・operationExecutions で、
 * 別名は v10→v11 移行の時点で中身を失っていた。
 */
function normalizeVersion17(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 18;
  delete state.operationRoutes;
  delete state.servicePatterns;
  delete state.stopPatterns;
  delete state.trainRuns;
  delete state.nextOperationRouteId;
  delete state.nextServicePatternId;
  delete state.nextStopPatternId;
  delete state.nextTrainRunId;
  return normalizeVersion18(state);
}

/**
 * v18→v19。所有区間 ranges と停車可能区間 stopPoints を停車区間 sections へ統合する。
 * 止められる範囲は保存しない。経路の停車は stopPointId ではなく停車区間のIDを指す。
 * 同名の停車場は自動では統合しない。役割・所属が違う場合に潰れるため、取込側で解決する。
 */
function normalizeVersion18(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 19;
  for (const station of state.stations ?? []) {
    const fromStopPoints = (station.stopPoints ?? []).map((point: any) => ({
      trackId: point.trackId,
      startM: point.startDistanceM,
      endM: point.endDistanceM,
    }));
    const ranges = mergeRanges([...(station.ranges ?? []), ...fromStopPoints]);
    station.sections = assignSectionIds({ id: station.id }, ranges);
    delete station.ranges;
    delete station.stopPoints;
    if (station.sections.length) station.position = placeCenterPosition(state as MapState, station.sections);
  }
  for (const route of Object.values<any>(state.routes ?? {})) {
    for (const stop of route.stops ?? []) {
      const station = (state.stations ?? []).find((item: any) => item.id === stop.stationId);
      const onTrack = (station?.sections ?? []).filter((section: any) => section.trackId === stop.trackId);
      const containing = onTrack.find((section: any) => stop.distanceM >= section.startM - 0.001 && stop.distanceM <= section.endM + 0.001);
      const section = containing ?? onTrack[0];
      if (section) stop.sectionId = section.id;
      delete stop.stopPointId;
      delete stop.stopPointIndex;
    }
  }
  return normalizeVersion19(state);
}

/** v19の独立した分岐器を接続点へ統合する。接続点のIDを維持する。 */
function normalizeVersion19(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  const assigned = new Set<string>();
  for (const turnout of state.turnouts ?? []) {
    const junction = state.junctions?.find((j: any) => j.id === turnout.junctionId);
    if (!junction || assigned.has(junction.id)) throw new Error("旧分岐器の接続点参照が不正または重複しています");
    assigned.add(junction.id);
    Object.assign(junction, { kind: "turnout", typeId: turnout.typeId, throughTrackId: turnout.throughTrackId, divergingTrackId: turnout.divergingTrackId, side: turnout.side });
  }
  for (const junction of state.junctions ?? []) {
    if (assigned.has(junction.id)) continue;
    const through = junction.ports.find((p: any) => p.location === "interior");
    if (through) {
      const branch = junction.ports.find((p: any) => p.trackId !== through.trackId);
      Object.assign(junction, { kind: "turnout", typeId: "turnout-no18", throughTrackId: through.trackId, divergingTrackId: branch?.trackId, side: "right", note: "旧暗黙分岐からの移行。形式と左右は仮設定" });
    } else junction.kind = "joint";
  }
  delete state.turnouts;
  delete state.nextTurnoutId;
  state.version = 20;
  return normalizeVersion20(state);
}

/** v20→v21。停車順は区間参照だけを保存する。 */
function normalizeVersion20(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  for (const route of Object.values<any>(state.routes ?? {})) {
    for (const stop of route.stops ?? []) {
      if (!stop.sectionId) {
        const station = state.stations.find((s: any) => s.id === stop.stationId);
        const section = station?.sections.find((s: any) => s.trackId === stop.trackId && (stop.distanceM === undefined || (s.startM <= stop.distanceM && stop.distanceM <= s.endM)));
        if (!section) throw new Error("旧停車順の停車区間を特定できません");
        stop.sectionId = section.id;
      }
      findSection(state as MapState, stop.sectionId);
      delete stop.stationId;
      delete stop.trackId;
      delete stop.distanceM;
    }
    delete route.stationIds;
  }
  state.version = 21;
  return normalizeVersion21(state);
}

function formatSec(totalSec: number): string {
  const s = ((totalSec % 86400) + 86400) % 86400;
  const h = String(Math.floor(s / 3600)).padStart(2, "0");
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const sec = String(s % 60).padStart(2, "0");
  return `${h}:${m}:${sec}`;
}

function pointAtDistance(points: Point[], distanceM: number): Point {
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = Math.hypot(points[index + 1].x - points[index].x, points[index + 1].y - points[index].y);
    if (traversed + length >= distanceM) {
      const ratio = length <= 0 ? 0 : (distanceM - traversed) / length;
      return { x: points[index].x + (points[index + 1].x - points[index].x) * ratio, y: points[index].y + (points[index + 1].y - points[index].y) * ratio };
    }
    traversed += length;
  }
  return { ...(points.at(-1) ?? { x: 0, y: 0 }) };
}

function addMigratedJunctions(state: any): void {
  for (const track of state.tracks) {
    for (const [key, location] of [["startConnection", "start"], ["endConnection", "end"]] as const) {
      const connection = track[key];
      if (!connection || connection.junctionId) continue;
      const target = state.tracks.find((item: any) => item.id === connection.trackId);
      if (!target) continue;
      const ownPath = sampleTrack(track);
      const position = location === "start" ? ownPath[0] : ownPath.at(-1)!;
      const targetPath = sampleTrack(target);
      const targetDistance = nearestDistanceOnPath(targetPath, position);
      const targetLength = analyzeLine(targetPath).lengthM;
      const junctionId = `junction-${state.nextJunctionId++}`;
      connection.junctionId = junctionId;
      state.junctions.push({ id: junctionId, position: { ...position }, ports: [
        { trackId: track.id, location, distanceM: location === "start" ? 0 : analyzeLine(ownPath).lengthM },
        { trackId: target.id, location: targetDistance <= 0.001 ? "start" : targetLength - targetDistance <= 0.001 ? "end" : "interior", distanceM: targetDistance },
      ] });
    }
  }
}

function nearestDistanceOnPath(points: Point[], position: Point): number {
  let traversed = 0;
  let bestDistance = 0;
  let bestGap = Infinity;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const ratio = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((position.x - start.x) * dx + (position.y - start.y) * dy) / lengthSquared));
    const candidate = { x: start.x + dx * ratio, y: start.y + dy * ratio };
    const gap = Math.hypot(position.x - candidate.x, position.y - candidate.y);
    const segmentLength = Math.sqrt(lengthSquared);
    if (gap < bestGap) { bestGap = gap; bestDistance = traversed + segmentLength * ratio; }
    traversed += segmentLength;
  }
  return bestDistance;
}

function assertNextIdIsUnused(next: number, ids: Set<string>, prefix: string, label: string): void {
  const maximum = Math.max(0, ...[...ids].flatMap((id) => {
    if (!id.startsWith(prefix)) return [];
    const value = Number(id.slice(prefix.length));
    return Number.isInteger(value) ? [value] : [];
  }));
  if (next <= maximum) throw new Error(`${label}が既存IDと衝突しています`);
}

function isPoint(value: unknown): value is Point { return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y); }
function isFiniteNumber(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }
function isRecord(value: unknown): value is Record<string, any> { return typeof value === "object" && value !== null && !Array.isArray(value); }


/** v21→v22: each operation owns its stops (including times) and legs. */
function normalizeVersion21(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  const legacyRoutes = state.routes ?? {};
  const used = new Set<string>();
  const routeToOperation = new Map<string, string>();
  const merge = (op: any, route: any) => {
    const times = op.stopTimes ?? [];
    const stopIds = new Set(route.stops.map((s: any) => s.id));
    if (times.some((t: any) => !stopIds.has(t.routeStopId)) || new Set(times.map((t: any) => t.routeStopId)).size !== times.length) throw new Error("旧運行の停車時刻の参照が不正です");
    const incomplete = times.length > 0 && times.length !== route.stops.length;
    const stops = structuredClone(route.stops).map((stop: any, index: number) => {
      const time = incomplete ? times.find((t: any) => t.routeStopId === stop.id) : times[index];
      if (time && time.routeStopId !== stop.id) throw new Error("旧運行の停車時刻の順序が一致しません");
      const { routeStopId, ...fields } = time ?? { dayOffset: 0 };
      return { ...stop, ...fields, dwellSeconds: fields.arrivalTime || fields.departureTime ? undefined : stop.dwellSeconds, dayOffset: fields.dayOffset ?? 0 };
    });
    Object.assign(op, {
      directionName: route.directionName ?? "下り", stops,
      legs: structuredClone(route.legs), totalDistanceM: route.totalDistanceM,
      lengthM: route.lengthM, status: route.status ?? "active",
    });
    delete op.routeId;
    delete op.stopTimes;
    if (incomplete) { op.requiresReview = true; op.status = "invalid"; }
  };
  for (const op of Object.values<any>(state.operations ?? {})) {
    if (op.routeId) {
      const route = legacyRoutes[op.routeId];
      if (!route) throw new Error("旧運行の参照経路がありません");
      used.add(op.routeId);
      routeToOperation.set(op.routeId, routeToOperation.get(op.routeId) ?? op.id);
      merge(op, route);
    } else {
      if (op.stopTimes?.length) throw new Error("経路のない旧運行に停車時刻があります");
      merge(op, { stops: [], legs: [], status: "invalid" });
    }
  }
  for (const [id, route] of Object.entries<any>(legacyRoutes)) {
    if (used.has(id)) continue;
    let operationId = id;
    while (state.operations[operationId]) operationId = `op-${state.nextOperationId++}`;
    const op = { id: operationId, name: route.name, calendar: { weekdays: [0,1,2,3,4,5,6] } };
    merge(op, route);
    state.operations[operationId] = op;
    routeToOperation.set(id, operationId);
  }
  for (const train of state.operatingTrains ?? []) {
    const exec = state.operationExecutions[train.operationExecutionId ?? train.trainRunId];
    train.operationId = exec?.operationId ?? routeToOperation.get(train.routeId);
    if (!train.operationId) throw new Error("旧走行列車の運行を特定できません");
    delete train.routeId;
  }
  delete state.routes;
  delete state.nextRouteId;
  for (const id of Object.keys(state.operations)) {
    const match = /^(?:op|route)-(\d+)$/.exec(id);
    if (match) state.nextOperationId = Math.max(state.nextOperationId, Number(match[1]) + 1);
  }
  state.version = 22;
  return normalizeVersion22(state);
}


/** v22→v23: route membership belongs to systems, operations have one system. */
function normalizeVersion22(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  for (const system of Object.values<any>(state.serviceSystems)) {
    system.lineIds = [system.lineId];
    delete system.lineId;
    validateSystemLines(system.lineIds, state.lines);
  }
  for (const op of Object.values<any>(state.operations)) {
    if (op.serviceSystemId !== undefined) throw new Error("旧運行に未知の所属形式があります");
    op.serviceSystemId = importMembership(state as MapState, op.lineAssignments);
    delete op.lineAssignments;
  }
  state.version = 23;
  return normalizeVersion23(state);
}

/** v23→v24 adds optional operating formation/operation parts without duplicating plans. */
function normalizeVersion23(raw: Record<string, any>): MapState {
  const state = structuredClone(raw);
  state.version = 24;
  return normalizeVersion24(state);
}

function normalizeVersion24(raw: Record<string, any>): MapState {
  const state=structuredClone(raw);
  state.version=25;
  if(state.yard?.formatVersion===2){
    for(const cut of state.yard.cuts){
      const formation=state.fleet.formations.find((f:any)=>f.id===cut.id);
      if(!formation)throw new Error("旧操車車両列の編成がありません");
      cut.vehicles=structuredClone(formation.vehicles);cut.name=formation.name;
    }
    state.yard.formatVersion=3;
  }
  validateMapState(state);
  return state as MapState;
}
