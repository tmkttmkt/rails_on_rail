import { executeStockEditing, type StockEditingCommand } from "./stockEditing";
import { purchaseVehicles,type PurchaseCommand } from "./procurement";
import { assertStockUnplaced, getVehicleLocation } from "./vehicleRows";
import { allocateDuties, type AllocationReport } from "./dutyAllocation";
import { executeOperatingFormationCommand, type OperatingFormationCommand } from "./operatingFormation";
import { assertOperationCanChange, setOperationParts, validateOperationParts } from "./operationParts";
import { getRuntimeFormation,requireAssignableFormation } from "./fleet";
import { assertPlaceAllowsStabling, assignSectionIds, executeStationPlaceCommand, mergeRanges, placeCenterPosition, stationOwnsRanges, type StationPlaceCommand } from "./stationPlaces";
import { executeFacilityCommand, type FacilityCommand } from "./facilities";
import { executeStationSectionEdit, type StationSectionEditCommand } from "./stationStopEditing";
import { splitTrack } from "./trackSplit";
import { executeSpecialFacilityCommand, type SpecialFacilityCommand } from "./specialFacilities";
import { SIMULATION_SPEEDS, createInitialState, getFormationOperationalStatus, type MapState, type Point, type SimulationSpeed, type Track, type TrackGeometry, type TrackGroup, type TrackJunctionPortLocation, type TurnoutSide, type StationRole, type TrackKind, STABLING_ROLES, STATION_ROLES, TRACK_KINDS } from "./model";
import { trackCatalog, type TrackSpecification } from "../data/trackCatalog";
import { vehicleCatalog } from "../data/vehicleCatalog";
import { assertStablingClearOfJunctions } from "./stabling";
import { formationTemplateCatalog } from "../data/formationTemplateCatalog";
import { alignPathEndsToConnection, alignPathsToConnection, centeredConnectionCandidateIndex, findTrackGroup, groupTrackIds, orderedEndTargetIds, pairByAlignment } from "./trackBundle";
import { TANGENT_ANGLE_TOLERANCE_RAD, TURNOUT_TANGENT_BASELINE_M, analyzeLine, calculateTangentAngleDifferenceRad, closestPointOnSegment, createParallelLines, getTrackPortTangent, getTrackTangentAtPosition, isTangentContinuous, polylineOverlapLength, recommendedCantMm, sampleTrack } from "./geometry";
import { advanceOperatingTrains, createOperationRoute } from "./operations";
import { assertAllAdjacentConnections, assertMechanicalConnection, formationWarnings, getFormationLengthM, type Formation, type Orientation, type Placement, type VehicleUnit } from "./fleet";
import { assertStationCanBeDeleted, assertTrackCanBeDeletedOrShortened } from "./guards";
import { cancelOperationExecution, reserveOperationExecution, tickOperationExecutions } from "./trainRun";
import {
  createLine,
  updateLine,
  deleteLine,
  createServiceSystem,
  updateServiceSystem,
  deleteServiceSystem,
} from "./lineServiceSystem";
import {
  createRoute,
  updateRoute,
  deleteRoute,
  duplicateReverseRoute,
} from "./routeDomain";
import {
  createOperation,
  updateOperation,
  deleteOperation,
  duplicateOperation,
  assignOperationClassification,
  unassignOperationClassification,
} from "./operationSchedule";
import {
  createVehicleDuty,
  updateVehicleDuty,
  deleteVehicleDuty,
  assignDutyFormation,
  createVehicleDutyExecution,
  replaceDutyExecutionFormation,
  cancelDutyExecutionOperation,
} from "./vehicleDuty";
import type { ServiceDomainCommand } from "./serviceCommands";
import { advanceYard, executeYardCommand, type YardCommand } from "./yard";

/** stationPlaces.ts が受け持つ命令。station.* は建設側にも残るため、接頭辞ではなく名前で振り分ける。 */
const STATION_PLACE_COMMANDS = new Set(["station.register", "station.setRole", "station.setComplex", "station.split"]);

export type MapCommand =
  | PurchaseCommand
  | StationPlaceCommand
  | StationSectionEditCommand
  | SpecialFacilityCommand
  | FacilityCommand
  | StockEditingCommand
  | {type:"shunting.order";rowId:string;trackId:string;distanceM:number;speedKph?:number;mode?:"powered"|"rolling"}
  | YardCommand
  | { type: "track.create"; kind?: TrackKind; geometry: TrackGeometry; points: Point[]; trackCount?: number; trackSpacing?: number; specification?: TrackSpecification; designSpeedKmh?: number; connectionAlignmentIndex?: number; endConnectionAlignmentIndex?: number; startTangent?: Point; endTangent?: Point; startConnectionTrackId?: string; endConnectionTrackId?: string }
  | { type: "track.delete"; trackId: string }
  | { type: "track.setKind"; trackId: string; kind: TrackKind }
  | { type: "track.split"; trackId: string; distanceM: number }
  | { type: "turnout.create"; trackId: string; position: Point; typeId: string; side: TurnoutSide; divergingLengthM?: number }
  | { type: "track.connect"; trackId: string; otherTrackId: string; position: Point }
  | { type: "turnout.attach"; trackId: string; divergingTrackId: string; position: Point; typeId?: string }
  | { type: "turnout.delete"; junctionId: string }
  | { type: "trackGroup.create"; trackIds: string[]; name?: string }
  | { type: "trackGroup.addTrack"; groupId: string; trackId: string }
  | { type: "trackGroup.removeTrack"; groupId: string; trackId: string }
  | { type: "trackGroup.dissolve"; groupId: string }
  | { type: "station.createRange"; name: string; trackId: string; startPosition: Point; endPosition: Point; includeTrackGroup?: boolean; role?: StationRole }
  | { type: "station.createUnresolved"; name: string; position: Point; reason: string }
  | { type: "station.rename"; stationId: string; name: string }
  | { type: "station.extend"; stationId: string; trackId: string; position: Point }
  | { type: "station.merge"; stationIds: string[] }
  | { type: "station.delete"; stationId: string }
  | { type: "route.create"; name: string; stationIds: string[] }
  | { type: "train.dispatch"; routeId: string; formationId: string; name: string; speedKph?: number; dwellSeconds?: number }
  | { type: "fleet.vehicle.acquire"; designId: string; operatorNumber?: string }
  | { type: "fleet.formation-template.acquire"; templateId: string; name?: string }
  | { type: "fleet.formation.create"; name: string }
  | { type: "fleet.formation.rename"; formationId: string; name: string }
  | { type: "fleet.formation.delete"; formationId: string }
  | { type: "fleet.formation.vehicle.add"; formationId: string; vehicleId: string; orientation: Orientation; placement?: Placement }
  | { type: "fleet.formation.vehicle.remove"; formationId: string; vehicleId: string }
  | { type: "fleet.formation.vehicle.move"; formationId: string; vehicleId: string; targetIndex: number }
  | { type: "fleet.formation.vehicle.reverse"; formationId: string; vehicleId: string }
  | { type: "fleet.formation.place"; formationId: string; stationId: string; trackId: string; distanceM: number; orientation?: Orientation }
  | { type: "fleet.formation.unplace"; formationId: string }
  | { type: "fleet.dispatch.reserve"; formationId: string; routeId: string; departureTimeMs: number; dwellSeconds?: number; requestedSpeedKph?: number }
  | { type: "fleet.dispatch.cancel"; reservationId: string }
  | OperatingFormationCommand
  | { type: "operation.setParts"; operationId: string; parts: import("./serviceModel").OperationPart[] | null }
  | { type: "vehicleDuty.allocate"; serviceDate: string; dutyIds?: string[] }
  | ServiceDomainCommand
  | { type: "simulation.tick"; elapsedSeconds: number }
  | { type: "simulation.setPaused"; paused: boolean }
  | { type: "simulation.setSpeed"; speedMultiplier: SimulationSpeed }
  | { type: "map.clear" };

export interface CommandResult {
  state: MapState;
  message: string;
  allocationReport?: AllocationReport;
}

export function executeCommand(state: MapState, command: MapCommand): CommandResult {
  if(command.type==="fleet.purchase")return purchaseVehicles(state,command,(current,product,name)=>executeCommand(current,product.kind==="template"?{type:"fleet.formation-template.acquire",templateId:product.referenceId,name}:{type:"fleet.vehicle.acquire",designId:product.referenceId}).state);
  const next = structuredClone(state);
  if(command.type==="vehicleDuty.allocate"&&state.yard?.cuts.length)throw new Error("操車車両列を撤収してから本線へ充当してください");
  if(command.type==="formation.setPolicy"||command.type==="formation.recompose"||command.type==="formation.fromRow")return {state:next,message:executeStockEditing(next,command)};
  if(command.type==="shunting.order")return {state:next,message:executeYardCommand(next,{type:"yard.move",cutId:command.rowId,trackId:command.trackId,distanceM:command.distanceM,speedKph:command.speedKph,mode:command.mode})};
  if(command.type.startsWith("fleet.formation.vehicle.")&&"formationId" in command){
    if(getFormationOperationalStatus(next,command.formationId)==="unplaced")assertStockUnplaced(next,command.formationId);
    if(next.fleet.formations.find(f=>f.id===command.formationId)?.compositionPolicy==="fixed")throw new Error("固定編成の方針を解除してから編集してください");
    if(getFormationOperationalStatus(next,command.formationId)==="unplaced"&&"vehicleId" in command&&getVehicleLocation(next,command.vehicleId))throw new Error("車両は線路上で使用中です");
  }
  if(command.type==="fleet.formation.place"&&getFormationOperationalStatus(next,command.formationId)==="unplaced")assertStockUnplaced(next,command.formationId);
  if (command.type === "operatingFormation.set" || command.type === "operatingFormation.release") return { state: next, message: executeOperatingFormationCommand(next, command) };
  if (command.type === "operation.setParts") { setOperationParts(next, command.operationId, command.parts); return { state: next, message: "運行の区間参照を保存しました" }; }
  if (command.type === "vehicleDuty.allocate") { const allocationReport = allocateDuties(next, command.serviceDate, command.dutyIds); return { state: next, allocationReport, message: `自動充当 ${allocationReport.assigned.length}運用、不足 ${allocationReport.unassigned.length}運用` + allocationReport.unassigned.map(r => `\n${next.vehicleDuties[r.dutyId].name}: ${r.reasons.join("、")}`).join("") }; }
  if (command.type.startsWith("fleet.") && "formationId" in command && next.fleet.trains.some(t => (t.coreFormationId || t.coreVehicleId) && !t.retired && t.formations.some(f => (f.formationId ?? f.vehicleId) === command.formationId))) throw new Error("固定組成の構成編成は単独で配置・編集・充当できません。先に運転編成を解除してください");
  if (command.type.startsWith("facility.")) return { state: next, message: executeFacilityCommand(next, command as FacilityCommand) };
  if (command.type.startsWith("yard.")) return { state: next, message: executeYardCommand(next, command as YardCommand) };
  if (state.yard?.cuts.length && /^(train\.|track\.|turnout\.|vehicleDutyExecution\.|operationExecution\.|execution\.|trainRun\.|fleet\.dispatch\.)/.test(command.type)) throw new Error("操車中の線路編集・本線との同時運転は未対応");
  if (command.type.startsWith("fleet.") && "formationId" in command && typeof command.formationId === "string" && state.yard?.cuts.some((c) => c.id === command.formationId) && command.type !== "fleet.formation.rename") throw new Error("線路上の編成は操車画面から連結・解結する");

  const placeOwned = (id: string | undefined) => !!id && stationOwnsRanges(state, id);
  if ((command.type === "track.connect" && (placeOwned(command.trackId) || placeOwned(command.otherTrackId))) || (command.type === "turnout.create" && placeOwned(command.trackId)) || (command.type === "turnout.attach" && (placeOwned(command.trackId) || placeOwned(command.divergingTrackId))) || (command.type === "track.create" && (placeOwned(command.startConnectionTrackId) || placeOwned(command.endConnectionTrackId))) || (command.type === "turnout.delete" && state.junctions.some((t)=>t.kind === "turnout" && t.id===command.junctionId && (placeOwned(t.throughTrackId) || placeOwned(t.divergingTrackId))))) throw new Error("停車場を再編してから接続・分岐を編集してください");
  if (state.yard?.facilityTrial && command.type.startsWith("station.") && command.type !== "station.rename" && (("stationId" in command && command.stationId === state.yard.facilityTrial.stationId) || ("stationIds" in command && command.stationIds.includes(state.yard.facilityTrial.stationId)))) throw new Error("試験車を撤収してから施設を編集してください");
  if (STATION_PLACE_COMMANDS.has(command.type) || command.type.startsWith("stationComplex.")) return { state: next, message: executeStationPlaceCommand(next, command as StationPlaceCommand) };
  if (command.type.startsWith("station.section.")) return { state: next, message: executeStationSectionEdit(next, command as StationSectionEditCommand) };
  if (command.type === "route.update" && command.payload.stops && (state.operatingTrains.some((t) => t.operationId === command.payload.id && t.state !== "completed") || Object.values(state.operationExecutions).some(e => e.operationId === command.payload.id && e.status === "operating"))) throw new Error("運行中の経路の停車区間は変更できません");
  if (command.type === "operation.update" && (command.payload.stops !== undefined || command.payload.routeId !== undefined || command.payload.directionName !== undefined) && Object.values(state.operationExecutions).some(e => e.operationId === command.payload.id && e.status === "operating")) throw new Error("運行中の停車予定・走行区間は変更できません");
  const classificationOperationId = command.type === "operation.update" && (command.payload.lineAssignments !== undefined || command.payload.serviceSystemId !== undefined) ? command.payload.id
    : command.type === "operation.assignClassification" || command.type === "operation.unassignClassification" ? command.payload.operationId : undefined;
  if (classificationOperationId && Object.values(state.operationExecutions).some((e) => e.operationId === classificationOperationId && e.status === "operating")) throw new Error("運行中の所属系統は停止位置に影響するため変更できません");
  if (command.type.startsWith("specialFacility.")) return { state: next, message: executeSpecialFacilityCommand(next, command as SpecialFacilityCommand) };
  switch (command.type) {
    case "track.create":
      return createTracks(next, command);
    case "track.setKind": {
      const track = requireTrack(next, command.trackId);
      if (!TRACK_KINDS.includes(command.kind)) throw new Error("線路の区分が正しくありません");
      track.kind = command.kind;
      return { state: next, message: `${track.id}を${command.kind === "main" ? "本線" : "側線"}にしました` };
    }
    case "turnout.create":
      return createTurnout(next, command);
    case "track.split":
      return { state: next, message: splitTrack(next, command.trackId, command.distanceM) };
    case "track.connect":
      return connectTrackEnds(next, command);
    case "turnout.attach":
      return attachTurnout(next, command);
    case "turnout.delete":
      return deleteTurnout(next, command);
    case "track.delete": {
      if (stationOwnsRanges(next, command.trackId)) throw new Error("停車場の区分を解除してから線路を撤去してください");
      const track = next.tracks.find((t) => t.id === command.trackId);
      if (!track) throw new Error("線路が存在しません");
      const placed = next.vehiclePlacements.find((p) => p.trackId === command.trackId);
      if (placed) {
        const formation = getRuntimeFormation(next.fleet, placed.formationId);
        throw new Error(`配置されている編成（${formation?.name ?? placed.formationId}）があるため線路${command.trackId}を撤去できません`);
      }
      assertTrackCanBeDeletedOrShortened(next, command.trackId);
      const index = next.tracks.findIndex((item) => item.id === command.trackId);
      next.tracks.splice(index, 1);
      next.junctions = next.junctions.flatMap((junction) => {
        const ports = junction.ports.filter((port) => port.trackId !== command.trackId);
        return ports.length >= 2 ? [{ ...junction, ports }] : [];
      });
      next.trackGroups = next.trackGroups.flatMap((group) => {
        const trackIds = group.trackIds.filter((id) => id !== command.trackId);
        return trackIds.length >= 2 ? [{ ...group, trackIds }] : [];
      });
      for (const track of next.tracks) {
        if (track.startConnection?.trackId === command.trackId || (track.startConnection?.junctionId && !next.junctions.some((item) => item.id === track.startConnection?.junctionId))) delete track.startConnection;
        if (track.endConnection?.trackId === command.trackId || (track.endConnection?.junctionId && !next.junctions.some((item) => item.id === track.endConnection?.junctionId))) delete track.endConnection;
      }
      next.stations = next.stations.flatMap((station) => {
        const sections = station.sections.filter((section) => section.trackId !== command.trackId);
        return sections.length > 0 || station.unresolvedReason ? [{ ...station, sections }] : [];
      });
      removeInvalidRoutesAndTrains(next);
      return { state: next, message: "線路を撤去しました" };
    }
    case "trackGroup.create": {
      const trackIds = uniqueTrackIds(command.trackIds);
      if (trackIds.length < 2) throw new Error("線路群には2本以上の線路が必要です");
      assertTracksExist(next, trackIds);
      assertTracksUngrouped(next, trackIds);
      const group = createGroup(next, trackIds, command.name);
      return { state: next, message: `「${group.name}」を作成しました` };
    }
    case "trackGroup.addTrack": {
      const group = requireGroup(next, command.groupId);
      assertTracksExist(next, [command.trackId]);
      assertTracksUngrouped(next, [command.trackId]);
      group.trackIds.push(command.trackId);
      group.trackIds = orderTrackIdsSpatially(next, group.trackIds);
      return { state: next, message: `${group.name}へ線路を追加しました` };
    }
    case "trackGroup.removeTrack": {
      const group = requireGroup(next, command.groupId);
      if (!group.trackIds.includes(command.trackId)) throw new Error("線路群に指定線路がありません");
      group.trackIds = group.trackIds.filter((id) => id !== command.trackId);
      if (group.trackIds.length < 2) {
        next.trackGroups = next.trackGroups.filter((item) => item.id !== group.id);
        return { state: next, message: `${group.name}から線路を外し、残り1本のため束を解体しました` };
      }
      return { state: next, message: `${group.name}から線路を外しました` };
    }
    case "trackGroup.dissolve": {
      const group = requireGroup(next, command.groupId);
      next.trackGroups = next.trackGroups.filter((item) => item.id !== group.id);
      return { state: next, message: `「${group.name}」を解体しました。線路は残っています` };
    }
    case "station.createUnresolved": {
      const name = normalizeStationName(command.name), reason = command.reason.trim();
      if (!Number.isFinite(command.position.x) || !Number.isFinite(command.position.y) || !reason || reason.length > 1000) throw new Error("未確定駅の位置または理由が不正です");
      next.stations.push({ id: `station-${next.nextStationId++}`, name, role: "platform", position: { ...command.position }, sections: [], basis: "source", unresolvedReason: reason });
      return { state: next, message: `駅「${name}」をホーム未確定として保持しました` };
    }
    case "station.createRange": {
      const name = normalizeStationName(command.name);
      const track = requireTrack(next, command.trackId);
      const path = sampleTrack(track);
      const first = locateOnPath(path, command.startPosition);
      const second = locateOnPath(path, command.endPosition);
      const startDistanceM = Math.min(first.distanceM, second.distanceM);
      const endDistanceM = Math.max(first.distanceM, second.distanceM);
      if (endDistanceM - startDistanceM < 1) throw new Error("駅範囲は1 m以上にしてください");
      const midpoint = pointAtPathDistance(path, (startDistanceM + endDistanceM) / 2);
      const group = command.includeTrackGroup ? groupTrackIds(next, track.id) : [track.id];
      const number = next.nextStationId++;
      const stationId = `station-${number}`;
      const stationRole: StationRole = command.role ?? "platform";
      if (!STATION_ROLES.includes(stationRole)) throw new Error("停車場の役割が正しくありません");
      const sections = group.map((trackId, idx) => {
        const targetPath = sampleTrack(requireTrack(next, trackId));
        const targetStart = locateOnPath(targetPath, first.point);
        const targetEnd = locateOnPath(targetPath, second.point);
        const targetStartDistanceM = Math.min(targetStart.distanceM, targetEnd.distanceM);
        const targetEndDistanceM = Math.max(targetStart.distanceM, targetEnd.distanceM);
        if (targetEndDistanceM - targetStartDistanceM < 1) throw new Error(`${trackId}へ駅範囲を設定できません`);
        return { id: `${stationId}-s-${idx + 1}`, trackId, startM: targetStartDistanceM, endM: targetEndDistanceM };
      });
      // 構内として区分された他の停車場と重なる区間は持てない。
      for (const section of sections) {
        const owner = next.stations.find((station) => station.complexId && station.sections.some((other) => other.trackId === section.trackId && Math.min(other.endM, section.endM) - Math.max(other.startM, section.startM) > 0.001));
        if (owner) throw new Error(`「${owner.name}」の停車区間と重なります`);
      }
      next.stations.push({ id: stationId, name, role: stationRole, position: midpoint, sections, basis: "layout" });
      return { state: next, message: `停車場「${name}」を${sections.length}本の線路へ設置しました` };
    }
    case "station.rename": {
      const station = next.stations.find((item) => item.id === command.stationId);
      if (!station) throw new Error("駅が存在しません");
      station.name = normalizeStationName(command.name);
      return { state: next, message: `駅名を「${station.name}」へ変更しました` };
    }
    case "station.extend": {
      const station = next.stations.find((item) => item.id === command.stationId);
      if (!station) throw new Error("駅が存在しません");
      if (station.sections.some((s) => s.stopRules?.length)) throw new Error("停止位置ルールを解除してから停車場を延長してください");
      if (!station.sections.some((item) => item.trackId === command.trackId)) throw new Error("選択した駅はこの線路に停車区間を持ちません");
      const groupIds = new Set(groupTrackIds(next, command.trackId));
      for (const trackId of groupIds) {
        const candidates = station.sections.filter((item) => item.trackId === trackId);
        if (!candidates.length) continue;
        const distance = locateOnPath(sampleTrack(requireTrack(next, trackId)), command.position).distanceM;
        const gap = (section: typeof candidates[number]) => Math.max(section.startM - distance, distance - section.endM, 0);
        const target = candidates.reduce((a, b) => gap(a) <= gap(b) ? a : b);
        const located = locateOnPath(sampleTrack(requireTrack(next, target.trackId)), command.position);
        const lower = Math.min(target.startM, located.distanceM), upper = Math.max(target.endM, located.distanceM);
        if (candidates.some((section) => section !== target && Math.min(upper, section.endM) > Math.max(lower, section.startM))) throw new Error("別の停車区間をまたいで延長できません");
        target.startM = lower;
        target.endM = upper;
      }
      station.sections = assignSectionIds(station, mergeRanges(station.sections));
      station.position = placeCenterPosition(next, station.sections);
      return { state: next, message: `停車場「${station.name}」を延長しました` };
    }
    case "station.merge": {
      const stationIds = [...new Set(command.stationIds)];
      if (stationIds.length < 2) throw new Error("統合する停車場を2つ以上選択してください");
      const stations = stationIds.map((id) => {
        const station = next.stations.find((item) => item.id === id);
        if (!station) throw new Error("統合対象の駅が存在しません");
        return station;
      });
      const target = stations[0];
      for (const station of stations) assertStationCanBeDeleted(next, station.id);
      if (stations.some((s) => s.sections.some((section) => section.stopRules?.length))) throw new Error("停止位置ルールを解除してから停車場を統合してください");
      const centers = mergeRanges(stations.flatMap((station) => station.sections));
      if (centers.length) delete target.unresolvedReason;
      // 役割も統合する。役割が混ざると運転上の区分が決まらないため拒否する。
      if (stations.some((station) => station.role !== target.role)) throw new Error("役割が同じ停車場どうしで統合してください");
      target.sections = assignSectionIds(target, centers);
      target.position = placeCenterPosition(next, target.sections);
      const removedIds = new Set(stationIds.slice(1));
      next.stations = next.stations.filter((station) => !removedIds.has(station.id));
      removeInvalidRoutesAndTrains(next);
      return { state: next, message: `${stationIds.length}箇所を「${target.name}」へ統合しました` };
    }
    case "station.delete": {
      const station = next.stations.find((item) => item.id === command.stationId);
      if (!station) throw new Error("駅が存在しません");
      const placed = next.vehiclePlacements.find((p) => p.stationId === command.stationId);
      if (placed) {
        const formation = getRuntimeFormation(next.fleet, placed.formationId);
        throw new Error(`配置されている編成（${formation?.name ?? placed.formationId}）があるため駅「${station.name}」を撤去できません`);
      }
      assertStationCanBeDeleted(next, command.stationId);
      const index = next.stations.findIndex((item) => item.id === command.stationId);
      const [removedStation] = next.stations.splice(index, 1);
      removeInvalidRoutesAndTrains(next);
      return { state: next, message: `駅「${removedStation.name}」を撤去しました` };
    }

    // --- Line Commands ---
    case "line.create": {
      const { line } = createLine(next, command.payload);
      return { state: next, message: `路線「${line.name}」を作成しました` };
    }
    case "line.update": {
      const { line } = updateLine(next, command.payload);
      return { state: next, message: `路線「${line.name}」を更新しました` };
    }
    case "line.delete": {
      const lineName = next.lines[command.payload.id]?.name || command.payload.id;
      deleteLine(next, command.payload.id);
      return { state: next, message: `路線「${lineName}」を削除しました` };
    }

    // --- ServiceSystem Commands ---
    case "serviceSystem.create": {
      const { serviceSystem } = createServiceSystem(next, command.payload);
      return { state: next, message: `系統「${serviceSystem.name}」を作成しました` };
    }
    case "serviceSystem.update": {
      const { serviceSystem } = updateServiceSystem(next, command.payload);
      return { state: next, message: `系統「${serviceSystem.name}」を更新しました` };
    }
    case "serviceSystem.delete": {
      const sysName = next.serviceSystems[command.payload.id]?.name || command.payload.id;
      deleteServiceSystem(next, command.payload.id);
      return { state: next, message: `系統「${sysName}」を削除しました` };
    }

    // --- Route Commands ---
    case "route.create": {
      if ("stationIds" in command) {
        // Legacy route creation
        const route = createOperationRoute(next, command.name, command.stationIds);
        next.nextOperationId += 1;
        next.operations[route.id] = { ...route, calendar: { weekdays: [0,1,2,3,4,5,6] } };
        return { state: next, message: `経路「${route.name}」を作成しました` };
      }
      const { route } = createRoute(next, command.payload);
      return { state: next, message: `経路「${route.name}」を作成しました` };
    }
    case "route.update": {
      if (command.payload.stops) assertOperationCanChange(next, command.payload.id);
      const { route, reviewRequiredOperationIds } = updateRoute(next, command.payload);
      validateOperationParts(next);
      const reviewMsg = reviewRequiredOperationIds.length > 0 ? ` (${reviewRequiredOperationIds.length}件の運行が要確認)` : "";
      return { state: next, message: `経路「${route.name}」を更新しました${reviewMsg}` };
    }
    case "route.delete": {
      const routeName = next.operations[command.payload.id]?.name || command.payload.id;
      assertOperationCanChange(next, command.payload.id, true);
      deleteRoute(next, command.payload.id);
      return { state: next, message: `経路「${routeName}」を削除しました` };
    }
    case "route.duplicateReverse": {
      const { route } = duplicateReverseRoute(next, command.payload);
      return { state: next, message: `復路経路「${route.name}」を生成しました` };
    }

    // --- Operation Commands ---
    case "operation.create": {
      const { operation } = createOperation(next, command.payload);
      return { state: next, message: `運行「${operation.name}」を作成しました` };
    }
    case "operation.update": {
      if (command.payload.stops || command.payload.stopTimes || command.payload.routeId) assertOperationCanChange(next, command.payload.id);
      const { operation } = updateOperation(next, command.payload);
      validateOperationParts(next);
      return { state: next, message: `運行「${operation.name}」を更新しました` };
    }
    case "operation.assignClassification": {
      const { operation } = assignOperationClassification(next, command.payload);
      return { state: next, message: `運行「${operation.name}」の路線・系統所属を設定しました` };
    }
    case "operation.unassignClassification": {
      const { operation } = unassignOperationClassification(next, command.payload);
      return { state: next, message: `運行「${operation.name}」の路線所属を解除しました` };
    }
    case "operation.delete": {
      const opName = next.operations[command.payload.id]?.name || command.payload.id;
      assertOperationCanChange(next, command.payload.id, true);
      deleteOperation(next, command.payload.id);
      return { state: next, message: `運行「${opName}」を削除しました` };
    }
    case "operation.duplicate": {
      const { operation } = duplicateOperation(next, command.payload);
      return { state: next, message: `運行「${operation.name}」を複製しました` };
    }

    // --- VehicleDuty Commands ---
    case "vehicleDuty.create": {
      const { vehicleDuty } = createVehicleDuty(next, command.payload);
      return { state: next, message: `運用「${vehicleDuty.name}」を作成しました` };
    }
    case "vehicleDuty.update": {
      const { vehicleDuty } = updateVehicleDuty(next, command.payload);
      return { state: next, message: `運用「${vehicleDuty.name}」を更新しました` };
    }
    case "vehicleDuty.delete": {
      const dutyName = next.vehicleDuties[command.payload.id]?.name || command.payload.id;
      deleteVehicleDuty(next, command.payload.id);
      return { state: next, message: `運用「${dutyName}」を削除しました` };
    }
    case "vehicleDuty.assignFormation": {
      const { vehicleDuty } = assignDutyFormation(next, command.payload.dutyId, command.payload.formationId);
      return { state: next, message: `運用「${vehicleDuty.name}」に編成を割り当てました` };
    }
    case "vehicleDuty.unassignFormation": {
      const { vehicleDuty } = assignDutyFormation(next, command.payload.dutyId, undefined);
      return { state: next, message: `運用「${vehicleDuty.name}」の編成割当を解除しました` };
    }
    case "vehicleDutyExecution.create": {
      const { execution } = createVehicleDutyExecution(next, command.payload);
      return { state: next, message: `日付 ${execution.serviceDate} の運用実施情報を設定しました` };
    }
    case "vehicleDutyExecution.replaceFormation": {
      const { execution } = replaceDutyExecutionFormation(
        next,
        command.payload.vehicleDutyId,
        command.payload.serviceDate,
        command.payload.formationId
      );
      return { state: next, message: `日付 ${execution.serviceDate} の充当編成を差し替えました` };
    }
    case "vehicleDutyExecution.cancelOperation": {
      const { execution } = cancelDutyExecutionOperation(
        next,
        command.payload.vehicleDutyId,
        command.payload.serviceDate,
        command.payload.operationId
      );
      return { state: next, message: `日付 ${execution.serviceDate} の特定運行を運休に設定しました` };
    }

    // --- Execution Commands ---
    case "execution.reserve": {
      const { execution, operatingTrain } = reserveOperationExecution(next, command.payload);
      const msg = operatingTrain
        ? `列車「${operatingTrain.name}」を即時発車しました`
        : `運行実行「${execution.id}」の発車予約を作成しました`;
      return { state: next, message: msg };
    }
    case "execution.cancel": {
      const exec = cancelOperationExecution(next, command.payload.executionId);
      return { state: next, message: `運行実行「${exec.id}」をキャンセルしました` };
    }
    case "execution.dispatch": {
      const { execution, operatingTrain } = reserveOperationExecution(next, {
        ...command.payload,
        scheduledDepartureTimeMs: next.clock.currentTimeMs,
      });
      const msg = operatingTrain
        ? `列車「${operatingTrain.name}」を発車しました`
        : `運行実行「${execution.id}」を発車しました`;
      return { state: next, message: msg };
    }

    // --- Legacy / compatibility wrappers ---
    case "train.dispatch": {
      const formation = getRuntimeFormation(next.fleet, command.formationId);
      if (!formation) throw new Error("指定された編成が存在しません (ERR_FORMATION_NOT_FOUND)");
      if (formation.vehicles.length === 0) throw new Error("空の編成は発車できません (編成に車両が含まれていません)");
      const placement = next.vehiclePlacements.find((p) => p.formationId === command.formationId);
      if (!placement) throw new Error("編成が駅に配置されていません");

      const op = next.operations[command.routeId];
      if (!op) throw new Error("指定された運行経路が存在しません");
      reserveOperationExecution(next, {
        operationId: op.id,
        formationId: command.formationId,
        scheduledDepartureTimeMs: next.clock.currentTimeMs,
        requestedSpeedKph: command.speedKph ?? 80,
        dwellSeconds: command.dwellSeconds,
      });
      return {
        state: next,
        message: `列車「${command.name || formation?.name || command.formationId}」を発車しました`,
      };
    }
    case "fleet.dispatch.reserve": {
      const op = next.operations[command.routeId];
      const { execution, operatingTrain } = reserveOperationExecution(next, {
        operationId: op?.id || command.routeId,
        formationId: command.formationId,
        scheduledDepartureTimeMs: command.departureTimeMs,
        requestedSpeedKph: command.requestedSpeedKph,
        dwellSeconds: command.dwellSeconds,
      });
      const msg = operatingTrain
        ? `列車「${operatingTrain.name}」を即時発車しました`
        : `発車予約を作成しました (予約ID: ${execution.id})`;
      return { state: next, message: msg };
    }
    case "fleet.dispatch.cancel": {
      const exec = cancelOperationExecution(next, command.reservationId);
      return { state: next, message: `予約「${exec.id}」をキャンセルしました` };
    }
    case "fleet.vehicle.acquire": {
      const design = vehicleCatalog.getVehicleDesign(command.designId);
      let operatorClass = next.fleet.operatorClasses.find((cls) => cls.baseVehicleDesignId === command.designId);
      if (!operatorClass) {
        operatorClass = {
          id: `class-${next.nextOperatorClassId++}`,
          operatorId: "op-default",
          className: design.name,
          baseVehicleDesignId: command.designId,
        };
        next.fleet.operatorClasses.push(operatorClass);
      }
      let numStr: string;
      if (command.operatorNumber !== undefined) {
        const trimmed = command.operatorNumber.trim();
        if (trimmed.length === 0) throw new Error("運行会社車両番号を空文字列にすることはできません");
        if (next.fleet.vehicleUnits.some((unit) => {
          const candidateClass = next.fleet.operatorClasses.find((cls) => cls.id === unit.operatorClassId);
          return candidateClass?.operatorId === operatorClass.operatorId && unit.operatorNumber === trimmed;
        })) {
          throw new Error(`運行会社車両番号が重複しています: ${trimmed}`);
        }
        numStr = trimmed;
      } else {
        const existingNumbers = new Set(
          next.fleet.vehicleUnits
            .filter((unit) => {
              const candidateClass = next.fleet.operatorClasses.find((cls) => cls.id === unit.operatorClassId);
              return candidateClass?.operatorId === operatorClass.operatorId;
            })
            .map((unit) => unit.operatorNumber)
        );
        let count = 1;
        while (existingNumbers.has(String(count))) {
          count += 1;
        }
        numStr = String(count);
      }
      const vehicleUnitId = `vehicle-${next.nextVehicleUnitId++}`;
      next.fleet.vehicleUnits.push({
        id: vehicleUnitId,
        operatorClassId: operatorClass.id,
        operatorNumber: numStr,
      });
      return { state: next, message: `車両「${design.name}」（${numStr}）を取得しました` };
    }
    case "fleet.formation-template.acquire": {
      const template = formationTemplateCatalog.getTemplate(command.templateId);
      const name = command.name?.trim() || template.name;
      const formationId = `formation-${next.nextFormationId++}`;
      const newFormation: Formation = {
        id: formationId,
        name,
        vehicles: [],
        warnings: [],
        compositionPolicy: template.compositionPolicy,
      };
      next.fleet.formations.push(newFormation);
      for (const item of template.vehicles) {
        const design = vehicleCatalog.getVehicleDesign(item.designId);
        let operatorClass = next.fleet.operatorClasses.find((cls) => cls.baseVehicleDesignId === item.designId);
        if (!operatorClass) {
          operatorClass = {
            id: `class-${next.nextOperatorClassId++}`,
            operatorId: "op-default",
            className: design.name,
            baseVehicleDesignId: item.designId,
          };
          next.fleet.operatorClasses.push(operatorClass);
        }
        const existingNumbers = new Set(
          next.fleet.vehicleUnits
            .filter((unit) => {
              const candidateClass = next.fleet.operatorClasses.find((cls) => cls.id === unit.operatorClassId);
              return candidateClass?.operatorId === operatorClass.operatorId;
            })
            .map((unit) => unit.operatorNumber)
        );
        let count = 1;
        while (existingNumbers.has(String(count))) {
          count += 1;
        }
        const numStr = String(count);
        const vehicleUnitId = `vehicle-${next.nextVehicleUnitId++}`;
        const unit: VehicleUnit = {
          id: vehicleUnitId,
          operatorClassId: operatorClass.id,
          operatorNumber: numStr,
        };
        next.fleet.vehicleUnits.push(unit);
        newFormation.vehicles.push({
          vehicleId: unit.id,
          orientation: item.orientation,
        });
      }
      assertAllAdjacentConnections(next.fleet, newFormation);
      newFormation.warnings = formationWarnings(next.fleet, newFormation);
      if(template.operatingComposition){
        const composition=template.operatingComposition,allVehicles=newFormation.vehicles;
        let offset=0;
        const members=composition.parts.map((part,index)=>{
          const component=index===0?newFormation:{id:`formation-${next.nextFormationId++}`,name:"",vehicles:[],warnings:[]} as Formation;
          component.name=`${name} ${part.name}`;
          component.compositionPolicy=template.compositionPolicy;
          component.vehicles=allVehicles.slice(offset,offset+part.carCount);offset+=part.carCount;
          component.warnings=formationWarnings(next.fleet,component);
          if(index)next.fleet.formations.push(component);
          return {formationId:component.id,orientation:"forward" as const};
        });
        executeOperatingFormationCommand(next,{type:"operatingFormation.set",id:`operating-${formationId}`,name,coreFormationId:members[composition.corePartIndex].formationId,members,couplingPolicy:composition.couplingPolicy});
      }
      return { state: next, message: `完成編成「${name}」を取得しました` };
    }
    case "fleet.formation.create": {
      const name = command.name.trim();
      if (name.length < 1 || name.length > 80) throw new Error("編成名は1〜80文字で入力してください");
      const formationId = `formation-${next.nextFormationId++}`;
      next.fleet.formations.push({
        id: formationId,
        name,
        vehicles: [],
        warnings: [],
      });
      return { state: next, message: `編成「${name}」を作成しました` };
    }
    case "fleet.formation.rename": {
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      const name = command.name.trim();
      if (name.length < 1 || name.length > 80) throw new Error("編成名は1〜80文字で入力してください");
      formation.name = name;
      return { state: next, message: `編成名を「${name}」へ変更しました` };
    }
    case "fleet.formation.delete": {
      const index = next.fleet.formations.findIndex((item) => item.id === command.formationId);
      if (index < 0) throw new Error("編成が存在しません");
      const formation = next.fleet.formations[index];
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced") throw new Error("配置・予約・運行・回収待ちの編成は削除できません");
      if (formation.vehicles.length > 0) throw new Error("車両が含まれる編成は削除できません。先に車両を外してください");
      next.fleet.formations.splice(index, 1);
      return { state: next, message: `編成「${formation.name}」を削除しました` };
    }
    case "fleet.formation.vehicle.add": {
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced") throw new Error("配置・予約・運行・回収待ちの編成は編集できません");
      const vehicle = next.fleet.vehicleUnits.find((item) => item.id === command.vehicleId);
      if (!vehicle) throw new Error("車両個体が存在しません");
      const owner = next.fleet.formations.find((candidate) => candidate.vehicles.some((item) => item.vehicleId === vehicle.id));
      if (owner) throw new Error(`${vehicle.id}は既に${owner.id}へ所属しています`);
      const assignment = { vehicleId: vehicle.id, orientation: command.orientation };
      const placement = command.placement ?? "rear";
      if (formation.vehicles.length > 0) {
        const first = placement === "rear" ? formation.vehicles.at(-1)! : assignment;
        const second = placement === "rear" ? assignment : formation.vehicles[0];
        assertMechanicalConnection(next.fleet, first, "rear", second, "front");
      }
      if (placement === "rear") formation.vehicles.push(assignment);
      else formation.vehicles.unshift(assignment);
      formation.warnings = formationWarnings(next.fleet, formation);
      return { state: next, message: `車両を編成「${formation.name}」へ追加しました` };
    }
    case "fleet.formation.vehicle.remove": {
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced") throw new Error("配置・予約・運行・回収待ちの編成は編集できません");
      const index = formation.vehicles.findIndex((item) => item.vehicleId === command.vehicleId);
      if (index < 0) throw new Error("指定された車両は編成に含まれていません");
      formation.vehicles.splice(index, 1);
      assertAllAdjacentConnections(next.fleet, formation);
      formation.warnings = formationWarnings(next.fleet, formation);
      return { state: next, message: `車両を編成「${formation.name}」から外しました` };
    }
    case "fleet.formation.vehicle.move": {
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced") throw new Error("配置・予約・運行・回収待ちの編成は編集できません");
      const currentIndex = formation.vehicles.findIndex((item) => item.vehicleId === command.vehicleId);
      if (currentIndex < 0) throw new Error("指定された車両は編成に含まれていません");
      if (!Number.isInteger(command.targetIndex) || command.targetIndex < 0 || command.targetIndex >= formation.vehicles.length) {
        throw new Error("移動先の位置が無効です");
      }
      const [item] = formation.vehicles.splice(currentIndex, 1);
      formation.vehicles.splice(command.targetIndex, 0, item);
      assertAllAdjacentConnections(next.fleet, formation);
      formation.warnings = formationWarnings(next.fleet, formation);
      return { state: next, message: `車両の位置を変更しました` };
    }
    case "fleet.formation.vehicle.reverse": {
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced") throw new Error("配置・予約・運行・回収待ちの編成は編集できません");
      const item = formation.vehicles.find((v) => v.vehicleId === command.vehicleId);
      if (!item) throw new Error("指定された車両は編成に含まれていません");
      item.orientation = item.orientation === "forward" ? "reversed" : "forward";
      assertAllAdjacentConnections(next.fleet, formation);
      formation.warnings = formationWarnings(next.fleet, formation);
      return { state: next, message: `車両の向きを反転しました` };
    }
    case "fleet.formation.place": {
      requireAssignableFormation(next.fleet,command.formationId);
      const formation = getRuntimeFormation(next.fleet, command.formationId);
      if (!formation) throw new Error("編成が存在しません");
      if (formation.vehicles.length === 0) throw new Error("空の編成は配置できません");
      const status = getFormationOperationalStatus(next, formation.id);
      if (status !== "unplaced" && status !== "awaiting-placement") throw new Error("配置済み・予約中・運行中の編成は配置できません");
      const station = next.stations.find((item) => item.id === command.stationId);
      if (!station) throw new Error("駅が存在しません");
      if (!STABLING_ROLES.includes(station.role)) throw new Error("用途未確認・引上げ線・信号場には留置配置できません");
      const track = next.tracks.find((item) => item.id === command.trackId);
      if (!track) throw new Error("線路が存在しません");
      // まず停車区間（宣言した範囲）で可否を見る。止められない理由は後続の
      // 分岐支障・必要間隔の検査が具体的に答える。順序を逆にすると
      // 「範囲外です」だけが返り、なぜ置けないのかが分からなくなる。
      const sectionsOnTrack = station.sections.filter((section) => section.trackId === command.trackId);
      const stopPoint = sectionsOnTrack.find((section) => command.distanceM >= section.startM - 0.001 && command.distanceM <= section.endM + 0.001);
      if (!stopPoint) throw new Error(sectionsOnTrack.length ? "配置位置が駅の停車範囲外です" : "選択した駅はこの線路に停車区間を持ちません");
      const { lengthM: formationLengthM } = getFormationLengthM(next.fleet, formation);
      const occupiedStartDistanceM = command.distanceM - formationLengthM / 2;
      const occupiedEndDistanceM = command.distanceM + formationLengthM / 2;
      const trackLengthM = analyzeLine(sampleTrack(track)).lengthM;
      if (occupiedStartDistanceM < -0.001 || occupiedEndDistanceM > trackLengthM + 0.001) {
        throw new Error("配置占有範囲が線路の長さ外へはみ出しています");
      }
      if (occupiedStartDistanceM < stopPoint.startM - 0.001 || occupiedEndDistanceM > stopPoint.endM + 0.001) {
        throw new Error("編成全体が駅の停車範囲に収まりません");
      }
      assertPlaceAllowsStabling(next, track.id, occupiedStartDistanceM, occupiedEndDistanceM);
      assertStablingClearOfJunctions(next, track, occupiedStartDistanceM, occupiedEndDistanceM);
      for (const placement of next.vehiclePlacements) {
        if (placement.trackId === command.trackId) {
          if (occupiedStartDistanceM <= placement.occupiedEndDistanceM && placement.occupiedStartDistanceM <= occupiedEndDistanceM) {
            throw new Error("同一線路上で他の配置編成と占有範囲が重複しています");
          }
        }
      }
      let orientation: Orientation;
      if (command.orientation) {
        orientation = command.orientation;
      } else {
        const stationCenterDistanceM = (stopPoint.startM + stopPoint.endM) / 2;
        orientation = command.distanceM >= stationCenterDistanceM ? "forward" : "reversed";
      }
      const placementId = `placement-${formation.id}`;
      next.vehiclePlacements.push({
        id: placementId,
        formationId: formation.id,
        stationId: station.id,
        trackId: track.id,
        centerDistanceM: command.distanceM,
        occupiedStartDistanceM,
        occupiedEndDistanceM,
        orientation,
      });
      return { state: next, message: `編成「${formation.name}」を駅「${station.name}」の線路 ${track.id} へ配置しました` };
    }
    case "fleet.formation.unplace": {
      const index = next.vehiclePlacements.findIndex((item) => item.formationId === command.formationId);
      if (index < 0) throw new Error("指定された編成は配置されていません");
      const status = getFormationOperationalStatus(next, command.formationId);
      if (status === "reserved" || status === "operating") {
        throw new Error("予約中または運行中の編成は配置解除できません");
      }
      next.vehiclePlacements.splice(index, 1);
      const formation = next.fleet.formations.find((item) => item.id === command.formationId);
      return { state: next, message: `編成「${formation?.name ?? command.formationId}」の配置を解除しました` };
    }
    case "simulation.tick": {
      if (!Number.isFinite(command.elapsedSeconds) || command.elapsedSeconds < 0) throw new Error("経過時間は0以上の有限値で指定してください");
      tickOperationExecutions(next, 0);
      const totalTargetTimeMs = Math.round(next.clock.currentTimeMs + command.elapsedSeconds * 1000);
      if (!Number.isSafeInteger(totalTargetTimeMs) || Math.abs(totalTargetTimeMs) > 8_640_000_000_000_000) throw new Error("ゲーム内時刻が表現可能な範囲を超えています");

      while (next.clock.currentTimeMs < totalTargetTimeMs) {
        const currentTimeMs = next.clock.currentTimeMs;
        const candidateRuns = Object.values(next.operationExecutions).filter(
          (r) => (r.status === "reserved" || r.status === "planned") && r.scheduledDepartureTimeMs > currentTimeMs && r.scheduledDepartureTimeMs <= totalTargetTimeMs
        );

        let nextStepTargetMs = Math.min(totalTargetTimeMs, currentTimeMs + 60 * 1000);
        if (candidateRuns.length > 0) {
          const earliestRunTimeMs = Math.min(...candidateRuns.map((r) => r.scheduledDepartureTimeMs));
          nextStepTargetMs = Math.min(nextStepTargetMs, earliestRunTimeMs);
        }

        const stepSeconds = (nextStepTargetMs - currentTimeMs) / 1000;
        next.clock.currentTimeMs = nextStepTargetMs;

        if (stepSeconds > 0) {
          advanceYard(next, stepSeconds);
          advanceOperatingTrains(next, stepSeconds);
          tickOperationExecutions(next, stepSeconds);
        }
      }

      return { state: next, message: "時間を進めました" };
    }
    case "simulation.setPaused":
      next.clock.paused = command.paused;
      return { state: next, message: command.paused ? "時間を一時停止しました" : "時間を進行します" };
    case "simulation.setSpeed":
      if (!(SIMULATION_SPEEDS as readonly number[]).includes(command.speedMultiplier)) throw new Error("対応していない時間速度です");
      next.clock.speedMultiplier = command.speedMultiplier;
      return { state: next, message: `時間速度を${command.speedMultiplier}倍へ変更しました` };
    case "map.clear":
      return { state: { ...createInitialState(), clock: structuredClone(next.clock) }, message: "マップを空にしました" };
  }
  throw new Error(`未対応の操作: ${command.type}`);
}

function removeInvalidRoutesAndTrains(state: MapState): void {
  // 地図参照を失った運行は下書きへ戻す。運用・実行からの運行参照を保持する。
  const trackIds = new Set(state.tracks.map((track) => track.id));
  for (const [routeId, route] of Object.entries(state.operations)) {
    const sectionIds = new Set(state.stations.flatMap((s) => s.sections.map((section) => section.id)));
    const stopsIntact = route.stops.every((stop) => sectionIds.has(stop.sectionId));
    const legsIntact = (route.legs ?? []).every((leg) => (leg.tracks ?? []).every((traversal) => trackIds.has(traversal.trackId)));
    if (stopsIntact && legsIntact) continue;
    Object.assign(route, { stops: [], legs: [], status: "invalid", requiresReview: true, lengthM: 0, totalDistanceM: 0 });
    for (const exec of Object.values(state.operationExecutions)) if (exec.operationId === routeId && ["reserved", "planned", "operating"].includes(exec.status)) {
      exec.status = "failed"; exec.failureReason = "停車区間または線路が失われました"; exec.updatedAtGameTimeMs = state.clock.currentTimeMs;
    }
  }
  const routeIds = new Set(Object.keys(state.operations));
  state.operatingTrains = state.operatingTrains.filter((train) => routeIds.has(train.operationId) && state.operations[train.operationId].status !== "invalid");
}

function createTracks(next: MapState, command: Extract<MapCommand, { type: "track.create" }>): CommandResult {
  if (command.points.length < 2) throw new Error("線路には2点以上が必要です");
  const trackCount = command.trackCount ?? 1;
  if (!Number.isInteger(trackCount) || trackCount < 1 || trackCount > 8) throw new Error("線路本数は1〜8本で指定してください");
  const trackSpacing = command.trackSpacing ?? 12;
  if (!Number.isFinite(trackSpacing) || trackSpacing <= 0) throw new Error("線路間隔は0より大きい値にしてください");
  const specification = command.specification ?? trackCatalog.defaultSpecification();
  trackCatalog.validateSpecification(specification);
  const designSpeedKmh = command.designSpeedKmh ?? 80;
  if (!Number.isFinite(designSpeedKmh) || designSpeedKmh < 0 || designSpeedKmh > 500) throw new Error("設計速度は0〜500 km/hで指定してください");

  const startTarget = command.startConnectionTrackId ? requireTrack(next, command.startConnectionTrackId) : undefined;
  const endTarget = command.endConnectionTrackId ? requireTrack(next, command.endConnectionTrackId) : undefined;

  let startTangent = command.startTangent;
  let endTangent = command.endTangent;

  if (startTarget) {
    const targetStartTangent = getTrackTangentAtPosition(startTarget, command.points[0]);
    if (command.geometry === "straight") {
      const proposedStartTangent = { x: command.points[1].x - command.points[0].x, y: command.points[1].y - command.points[0].y };
      if (!isTangentContinuous(proposedStartTangent, targetStartTangent)) {
        throw new Error("指定された接続先線路と接線方向が一致しない直線線路は接続できません。角度を合わせるか曲線線路を使用してください");
      }
    } else {
      if (!startTangent || !isTangentContinuous(startTangent, targetStartTangent)) {
        startTangent = targetStartTangent;
      }
    }
  }

  if (endTarget) {
    const lastIdx = command.points.length - 1;
    const targetEndTangent = getTrackTangentAtPosition(endTarget, command.points[lastIdx]);
    if (command.geometry === "straight") {
      const proposedEndTangent = { x: command.points[lastIdx].x - command.points[lastIdx - 1].x, y: command.points[lastIdx].y - command.points[lastIdx - 1].y };
      if (!isTangentContinuous(proposedEndTangent, targetEndTangent)) {
        throw new Error("指定された接続先線路と接線方向が一致しない直線線路は接続できません。角度を合わせるか曲線線路を使用してください");
      }
    } else {
      if (!endTangent || !isTangentContinuous(endTangent, targetEndTangent)) {
        endTangent = targetEndTangent;
      }
    }
  }

  const centerLine = sampleTrack({
    geometry: command.geometry,
    points: command.points,
    ...(startTangent ? { startTangent } : {}),
    ...(endTangent ? { endTangent } : {}),
  });
  const paths = createParallelLines(centerLine, trackCount, trackSpacing);
  const newIds = paths.map(() => `track-${next.nextTrackId++}`);
  const startTargetIds = startTarget ? groupTrackIds(next, startTarget.id) : [];
  const alignmentIndex = command.connectionAlignmentIndex ?? centeredConnectionCandidateIndex(newIds.length, startTargetIds.length);
  const startPairs = startTarget ? pairByAlignment(newIds, startTargetIds, alignmentIndex) : [];
  if (startTarget) {
    alignPathsToConnection(next, paths, startTarget.id, alignmentIndex, centerLine[0]);
  }
  const endTargetIds = endTarget ? orderedEndTargetIds(next, endTarget.id, paths, centerLine.at(-1)!) : [];
  const endAlignmentIndex = command.endConnectionAlignmentIndex ?? centeredConnectionCandidateIndex(newIds.length, endTargetIds.length);
  const endPairs = endTarget ? pairByAlignment(newIds, endTargetIds, endAlignmentIndex) : [];
  if (endTarget) {
    alignPathEndsToConnection(next, paths, endTarget.id, endAlignmentIndex, centerLine.at(-1)!);
  }
  for (const path of paths) {
    for (const existing of next.tracks) {
      if (polylineOverlapLength(path, sampleTrack(existing)) > 0.0001) throw new Error(`既設線路${existing.id}と同じ区間へ線路を重ねることはできません`);
    }
  }
  const gaugeMm = trackCatalog.getGauge(specification.gaugeId).gaugeMm;
  const startJunctionIds = new Map(startPairs.flatMap((pair) => {
    const ownIndex = newIds.indexOf(pair.ownId);
    const jId = createConnectionJunction(next, pair.ownId, paths[ownIndex], "start", pair.otherId, paths[ownIndex][0], command.geometry);
    return jId ? [[pair.ownId, jId] as const] : [];
  }));
  const endJunctionIds = new Map(endPairs.flatMap((pair) => {
    const ownIndex = newIds.indexOf(pair.ownId);
    const jId = createConnectionJunction(next, pair.ownId, paths[ownIndex], "end", pair.otherId, paths[ownIndex].at(-1)!, command.geometry);
    return jId ? [[pair.ownId, jId] as const] : [];
  }));

  paths.forEach((path, index) => {
    const alignment = analyzeLine(path);
    const cantMm = recommendedCantMm(gaugeMm, designSpeedKmh, alignment.minimumRadiusM);
    const startJunctionId = startJunctionIds.get(newIds[index]);
    const endJunctionId = endJunctionIds.get(newIds[index]);
    const startConnection = startPairs.find((pair) => pair.ownId === newIds[index]);
    const endConnection = endPairs.find((pair) => pair.ownId === newIds[index]);
    next.tracks.push({
      id: newIds[index],
      kind: command.kind ?? "main",
      geometry: command.geometry,
      points: path.map((point) => ({ ...point })),
      resolvedPath: true,
      specification: structuredClone(specification),
      ...(startTangent ? { startTangent: { ...startTangent } } : {}),
      ...(endTangent ? { endTangent: { ...endTangent } } : {}),
      ...(startConnection && startJunctionId ? { startConnection: { trackId: startConnection.otherId, junctionId: startJunctionId } } : {}),
      ...(endConnection && endJunctionId ? { endConnection: { trackId: endConnection.otherId, junctionId: endJunctionId } } : {}),
      engineering: {
        designSpeedKmh,
        builtMinimumRadiusM: alignment.minimumRadiusM,
        cantProfile: [{ distanceM: 0, cantMm }, { distanceM: alignment.lengthM, cantMm }],
      },
    });
  });

  if (newIds.length >= 2) createGroup(next, newIds);
  return { state: next, message: `${trackCount}本の独立した${command.geometry === "curve" ? "曲線" : "直線"}線路を敷設しました` };
}

// 転てつ器の分岐側線形を生成する。
// 分岐点では基準線の接線から始め、カタログの半径で番数ぶんだけ曲げる。
// 生成物であるため、接線連続性は定義上かならず満たされる。
const TURNOUT_ARC_STEPS = 16;
const TURNOUT_DEFAULT_DIVERGING_LENGTH_M = 120;
const TURNOUT_ATTACH_MAX_GAP_M = 5;
const TRACK_CONNECT_MAX_GAP_M = 2;

export function buildDivergingPath(
  origin: Point,
  tangent: Point,
  radiusM: number,
  frogNumber: number,
  side: TurnoutSide,
  divergingLengthM: number
): Point[] {
  const length = Math.hypot(tangent.x, tangent.y);
  if (length <= 0) throw new Error("基準線の接線が取得できません");
  const t = { x: tangent.x / length, y: tangent.y / length };
  const sign = side === "right" ? 1 : -1;
  // 進行方向に対する右手法線（画面座標はyが下向き）
  const normal = { x: -t.y * sign, y: t.x * sign };
  const center = { x: origin.x + normal.x * radiusM, y: origin.y + normal.y * radiusM };
  const theta = Math.atan(1 / frogNumber);

  const points: Point[] = [];
  const rx = origin.x - center.x;
  const ry = origin.y - center.y;
  for (let step = 0; step <= TURNOUT_ARC_STEPS; step += 1) {
    const phi = sign * theta * (step / TURNOUT_ARC_STEPS);
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    points.push({ x: center.x + rx * cos - ry * sin, y: center.y + rx * sin + ry * cos });
  }
  if (divergingLengthM > 0) {
    const endAngle = sign * theta;
    const endTangent = {
      x: t.x * Math.cos(endAngle) - t.y * Math.sin(endAngle),
      y: t.x * Math.sin(endAngle) + t.y * Math.cos(endAngle),
    };
    const last = points[points.length - 1];
    points.push({ x: last.x + endTangent.x * divergingLengthM, y: last.y + endTangent.y * divergingLengthM });
  }
  return points;
}

function createTurnout(next: MapState, command: Extract<MapCommand, { type: "turnout.create" }>): CommandResult {
  const base = requireTrack(next, command.trackId);
  const type = trackCatalog.getTurnoutType(command.typeId);
  const divergingLengthM = command.divergingLengthM ?? TURNOUT_DEFAULT_DIVERGING_LENGTH_M;
  if (!Number.isFinite(divergingLengthM) || divergingLengthM < 0) throw new Error("分岐側の延長は0以上で指定してください");

  const basePath = sampleTrack(base);
  const located = locateOnPath(basePath, command.position);
  const tangent = getTrackTangentAtPosition(base, located.point);
  const path = buildDivergingPath(located.point, tangent, type.divergingRadiusM, type.frogNumber, command.side, divergingLengthM);

  for (const existing of next.tracks) {
    if (polylineOverlapLength(path, sampleTrack(existing)) > 0.0001) {
      throw new Error(`既設線路${existing.id}と同じ区間へ分岐側線路を重ねることはできません`);
    }
  }

  const divergingId = `track-${next.nextTrackId++}`;
  const alignment = analyzeLine(path);
  const gaugeMm = trackCatalog.getGauge(base.specification.gaugeId).gaugeMm;
  const cantMm = recommendedCantMm(gaugeMm, type.divergingSpeedKmh, alignment.minimumRadiusM);
  next.tracks.push({
    id: divergingId,
    kind: base.kind,
    geometry: "curve",
    points: path.map((point) => ({ ...point })),
    resolvedPath: true,
    specification: structuredClone(base.specification),
    engineering: {
      designSpeedKmh: type.divergingSpeedKmh,
      builtMinimumRadiusM: alignment.minimumRadiusM,
      cantProfile: [{ distanceM: 0, cantMm }, { distanceM: alignment.lengthM, cantMm }],
    },
  });

  const junctionId = createConnectionJunction(next, divergingId, path, "start", base.id, path[0], "curve");
  const diverging = next.tracks.find((item) => item.id === divergingId)!;
  diverging.startConnection = { trackId: base.id, junctionId };

  const junction = next.junctions.find((j) => j.id === junctionId)!;
  const turnout = {
    id: junction.id,
    position: junction.position,
    ports: junction.ports,
    kind: "turnout" as const,
    typeId: type.id,
    throughTrackId: base.id,
    divergingTrackId: divergingId,
    side: command.side,
  };
  next.junctions[next.junctions.indexOf(junction)] = turnout;
  return { state: next, message: `${type.name}を${base.id}へ設置しました（分岐側 ${divergingId}）` };
}

// 継目: 既存の2線路を端点どうしで接続する。
// 角度を扱う装置が無いため、接線連続（5度以内）を厳格に要求する。
// 途中へ入る接続は転てつ器の新設であり turnout.attach を使う。
function connectTrackEnds(next: MapState, command: Extract<MapCommand, { type: "track.connect" }>): CommandResult {
  if (command.trackId === command.otherTrackId) throw new Error("同じ線路どうしは接続できません");
  const first = requireTrack(next, command.trackId);
  const second = requireTrack(next, command.otherTrackId);

  const endpointOf = (track: Track): { location: "start" | "end"; distanceM: number; gapM: number } => {
    const path = sampleTrack(track);
    const startGap = Math.hypot(path[0].x - command.position.x, path[0].y - command.position.y);
    const endPoint = path[path.length - 1];
    const endGap = Math.hypot(endPoint.x - command.position.x, endPoint.y - command.position.y);
    return startGap <= endGap
      ? { location: "start", distanceM: 0, gapM: startGap }
      : { location: "end", distanceM: pathLength(path), gapM: endGap };
  };

  const firstEnd = endpointOf(first);
  const secondEnd = endpointOf(second);
  for (const [track, end] of [[first, firstEnd], [second, secondEnd]] as const) {
    if (end.gapM > TRACK_CONNECT_MAX_GAP_M) {
      throw new Error(`${track.id}の端が接続位置から${end.gapM.toFixed(1)} m離れています。${TRACK_CONNECT_MAX_GAP_M} m以内で接続してください`);
    }
  }

  const firstTangent = getTrackPortTangent(first, firstEnd.location, firstEnd.distanceM);
  const secondTangent = getTrackPortTangent(second, secondEnd.location, secondEnd.distanceM);
  if (!isTangentContinuous(firstTangent, secondTangent)) {
    const deg = (calculateTangentAngleDifferenceRad(firstTangent, secondTangent) * 180) / Math.PI;
    throw new Error(`接線方向が${deg.toFixed(1)}度ずれています。継目では接続できません。転てつ器の新設を検討してください`);
  }

  const junctionId = `junction-${next.nextJunctionId++}`;
  next.junctions.push({
    id: junctionId,
    kind: "joint",
    position: { ...command.position },
    ports: [
      { trackId: first.id, location: firstEnd.location, distanceM: firstEnd.distanceM },
      { trackId: second.id, location: secondEnd.location, distanceM: secondEnd.distanceM },
    ],
  });
  if (firstEnd.location === "start") first.startConnection = { trackId: second.id, junctionId };
  else first.endConnection = { trackId: second.id, junctionId };
  if (secondEnd.location === "start") second.startConnection = { trackId: first.id, junctionId };
  else second.endConnection = { trackId: first.id, junctionId };

  return { state: next, message: `${first.id}と${second.id}を継目で接続しました` };
}

// 既設線へ転てつ器を新設し、既存の線路を分岐側として接続する。
// 分岐側スタブを生成する turnout.create と対になる操作。
// 分岐点での角度は転てつ器が受け持つため、番数ぶんの角度変化を許容する。
function attachTurnout(next: MapState, command: Extract<MapCommand, { type: "turnout.attach" }>): CommandResult {
  const base = requireTrack(next, command.trackId);
  const diverging = requireTrack(next, command.divergingTrackId);
  if (base.id === diverging.id) throw new Error("同じ線路へ転てつ器を接続することはできません");

  const basePath = sampleTrack(base);
  const divergingPath = sampleTrack(diverging);
  const located = locateOnPath(basePath, command.position);

  // 分岐側は、分岐点に近い方の端で接続する
  const startDistance = Math.hypot(divergingPath[0].x - located.point.x, divergingPath[0].y - located.point.y);
  const endPoint = divergingPath[divergingPath.length - 1];
  const endDistance = Math.hypot(endPoint.x - located.point.x, endPoint.y - located.point.y);
  const divergingLocation: "start" | "end" = startDistance <= endDistance ? "start" : "end";
  const divergingDistanceM = divergingLocation === "start" ? 0 : pathLength(divergingPath);
  const gapM = Math.min(startDistance, endDistance);
  if (gapM > TURNOUT_ATTACH_MAX_GAP_M) {
    throw new Error(`分岐側線路の端が分岐点から${gapM.toFixed(1)} m離れています。${TURNOUT_ATTACH_MAX_GAP_M} m以内で接続してください`);
  }

  // 取り込んだ点列では隣接ノードが近いと揺れが角度に化けるため、
  // 一定の基線長ぶん先を見て向きを取る。
  const baseTangent = getTrackPortTangent(base, located.location, located.distanceM, TURNOUT_TANGENT_BASELINE_M);
  const divergingTangent = getTrackPortTangent(diverging, divergingLocation, divergingDistanceM, TURNOUT_TANGENT_BASELINE_M);
  const angleRad = calculateTangentAngleDifferenceRad(baseTangent, divergingTangent);

  const type = command.typeId
    ? trackCatalog.getTurnoutType(command.typeId)
    : selectTurnoutTypeForAngle(angleRad);
  const frogAngleRad = Math.atan(1 / type.frogNumber);
  if (angleRad > frogAngleRad + TANGENT_ANGLE_TOLERANCE_RAD) {
    throw new Error(`分岐角${((angleRad * 180) / Math.PI).toFixed(1)}度は${type.name}では受けられません。より急な番数を指定してください`);
  }

  const junctionId = `junction-${next.nextJunctionId++}`;
  next.junctions.push({
    id: junctionId,
    kind: "joint",
    position: { ...located.point },
    ports: [
      { trackId: base.id, location: located.location, distanceM: located.distanceM },
      { trackId: diverging.id, location: divergingLocation, distanceM: divergingDistanceM },
    ],
  });
  if (divergingLocation === "start") diverging.startConnection = { trackId: base.id, junctionId };
  else diverging.endConnection = { trackId: base.id, junctionId };

  next.junctions[next.junctions.length - 1] = {
    ...next.junctions[next.junctions.length - 1],
    kind: "turnout",
    typeId: type.id,
    throughTrackId: base.id,
    divergingTrackId: diverging.id,
    side: Math.sin(Math.atan2(divergingTangent.y, divergingTangent.x) - Math.atan2(baseTangent.y, baseTangent.x)) >= 0 ? "right" : "left",
  };
  return { state: next, message: `${type.name}を${base.id}へ新設し${diverging.id}を接続しました` };
}

// 分岐角を受けられる最も緩い番数を選ぶ。
// 番数の分岐角そのもので受けられる形式を優先し、どれも届かない場合にのみ
// 測定誤差ぶんの許容を足して再探索する。許容は測定の緩みであって
// 転てつ器の能力ではないため、能力として使わない。
function selectTurnoutTypeForAngle(angleRad: number) {
  const candidates = [...trackCatalog.turnoutTypes].sort((a, b) => b.frogNumber - a.frogNumber);
  for (const type of candidates) {
    if (Math.atan(1 / type.frogNumber) >= angleRad) return type;
  }
  for (const type of candidates) {
    if (Math.atan(1 / type.frogNumber) + TANGENT_ANGLE_TOLERANCE_RAD >= angleRad) return type;
  }
  throw new Error(`分岐角${((angleRad * 180) / Math.PI).toFixed(1)}度を受けられる転てつ器がカタログにありません`);
}

function deleteTurnout(next: MapState, command: Extract<MapCommand, { type: "turnout.delete" }>): CommandResult {
  const index = next.junctions.findIndex((item) => item.kind === "turnout" && item.id === command.junctionId);
  if (index < 0) throw new Error("転てつ器が存在しません");
  const turnout = next.junctions[index];
  if (turnout.kind !== "turnout") throw new Error("分岐器ではありません");
  const placed = next.vehiclePlacements.find((p) => p.trackId === turnout.divergingTrackId);
  if (placed) throw new Error(`配置されている編成があるため転てつ器${turnout.id}を撤去できません`);
  assertTrackCanBeDeletedOrShortened(next, turnout.divergingTrackId);

  next.junctions.splice(index, 1);
  next.tracks = next.tracks.filter((item) => item.id !== turnout.divergingTrackId);
  next.junctions = next.junctions.flatMap((junction) => {
    const ports = junction.ports.filter((port) => port.trackId !== turnout.divergingTrackId);
    return ports.length >= 2 ? [{ ...junction, ports }] : [];
  });
  next.trackGroups = next.trackGroups.flatMap((group) => {
    const trackIds = group.trackIds.filter((id) => id !== turnout.divergingTrackId);
    return trackIds.length > 0 ? [{ ...group, trackIds }] : [];
  });
  for (const item of next.tracks) {
    if (item.startConnection?.trackId === turnout.divergingTrackId) delete item.startConnection;
    if (item.endConnection?.trackId === turnout.divergingTrackId) delete item.endConnection;
  }
  return { state: next, message: `転てつ器${turnout.id}を撤去しました` };
}

function createGroup(state: MapState, trackIds: string[], name?: string): TrackGroup {
  const number = state.nextTrackGroupId++;
  const group = { id: `track-group-${number}`, name: name?.trim() || `線路群 ${number}`, trackIds: orderTrackIdsSpatially(state, trackIds) };
  state.trackGroups.push(group);
  return group;
}

function orderTrackIdsSpatially(state: MapState, trackIds: string[]): string[] {
  const tracks = trackIds.map((id) => requireTrack(state, id));
  const reference = sampleTrack(tracks[0]);
  if (reference.length < 2) return [...trackIds];
  const direction = { x: reference[1].x - reference[0].x, y: reference[1].y - reference[0].y };
  const length = Math.hypot(direction.x, direction.y) || 1;
  const normal = { x: -direction.y / length, y: direction.x / length };
  return [...tracks]
    .sort((first, second) => trackCenter(first).x * normal.x + trackCenter(first).y * normal.y - (trackCenter(second).x * normal.x + trackCenter(second).y * normal.y))
    .map((track) => track.id);
}

function trackCenter(track: Track): Point {
  const points = sampleTrack(track);
  return points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }), { x: 0, y: 0 });
}

function createConnectionJunction(
  state: MapState,
  ownTrackId: string,
  ownPath: Point[],
  ownLocation: "start" | "end",
  otherTrackId: string,
  position: Point,
  geometry?: TrackGeometry
): string {
  const other = requireTrack(state, otherTrackId);
  const otherPath = sampleTrack(other);
  const located = locateOnPath(otherPath, position);
  const ownTangent = getTrackPortTangent(
    { geometry: geometry ?? "straight", points: ownPath, resolvedPath: true },
    ownLocation,
    ownLocation === "start" ? 0 : pathLength(ownPath)
  );
  const otherTangent = getTrackPortTangent(other, located.location, located.distanceM);
  if (!isTangentContinuous(ownTangent, otherTangent)) {
    throw new Error("生成された線路の接線方向が接続先と一致しないため接続できません。接続点または曲線形状を調整してください");
  }
  const id = `junction-${state.nextJunctionId++}`;
  state.junctions.push({
    id,
    ...(located.location === "interior" ? {
      kind: "turnout" as const,
      typeId: "turnout-no18",
      note: "線路途中への接続を分岐器として登録。形式は仮設定",
      throughTrackId: otherTrackId,
      divergingTrackId: ownTrackId,
      side: (otherTangent.x * ownTangent.y - otherTangent.y * ownTangent.x >= 0 ? "right" : "left") as TurnoutSide,
    } : { kind: "joint" as const }),
    position: { ...located.point },
    ports: [
      { trackId: ownTrackId, location: ownLocation, distanceM: ownLocation === "start" ? 0 : pathLength(ownPath) },
      { trackId: otherTrackId, location: located.location, distanceM: located.distanceM },
    ],
  });
  return id;
}

function locateOnPath(points: Point[], position: Point): { point: Point; distanceM: number; location: TrackJunctionPortLocation } {
  let traversed = 0;
  let best = { point: points[0] ?? position, distanceM: 0, distance: Infinity };
  for (let index = 0; index < points.length - 1; index += 1) {
    const candidate = closestPointOnSegment(position, points[index], points[index + 1]);
    const segmentLength = Math.hypot(points[index + 1].x - points[index].x, points[index + 1].y - points[index].y);
    const partial = Math.hypot(candidate.point.x - points[index].x, candidate.point.y - points[index].y);
    if (candidate.distance < best.distance) best = { point: candidate.point, distanceM: traversed + partial, distance: candidate.distance };
    traversed += segmentLength;
  }
  const total = traversed;
  const location = best.distanceM <= 0.001 ? "start" : total - best.distanceM <= 0.001 ? "end" : "interior";
  return { point: best.point, distanceM: best.distanceM, location };
}

function pathLength(points: Point[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);
}

function pointAtPathDistance(points: Point[], distanceM: number): Point {
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (traversed + length >= distanceM) {
      const ratio = length <= 0 ? 0 : (distanceM - traversed) / length;
      return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
    }
    traversed += length;
  }
  return { ...(points.at(-1) ?? { x: 0, y: 0 }) };
}

function normalizeStationName(name: string): string {
  const normalized = name.trim();
  if (normalized.length < 1 || normalized.length > 60) throw new Error("駅名は1〜60文字で入力してください");
  return normalized;
}


function uniqueTrackIds(trackIds: string[]): string[] {
  return [...new Set(trackIds)];
}

function assertTracksExist(state: MapState, trackIds: string[]): void {
  for (const id of trackIds) requireTrack(state, id);
}

function assertTracksUngrouped(state: MapState, trackIds: string[]): void {
  for (const id of trackIds) if (findTrackGroup(state, id)) throw new Error(`${id}は既に線路群へ所属しています`);
}

function requireTrack(state: MapState, trackId: string): Track {
  const track = state.tracks.find((item) => item.id === trackId);
  if (!track) throw new Error(`線路が存在しません: ${trackId}`);
  return track;
}

function requireGroup(state: MapState, groupId: string): TrackGroup {
  const group = state.trackGroups.find((item) => item.id === groupId);
  if (!group) throw new Error(`線路群が存在しません: ${groupId}`);
  return group;
}
