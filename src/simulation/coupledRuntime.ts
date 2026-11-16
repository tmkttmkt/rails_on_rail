import type { MapState, OperatingTrain } from "./model";
import { assertAllAdjacentConnections, formationWarnings, getRuntimeFormation, type Formation } from "./fleet";
import { getResolvedRoute } from "./stopPosition";
import type { ResolvedCoupling } from "./serviceModel";
import { vehicleCatalog } from "../data/vehicleCatalog";

export function hasTraction(state:MapState,formation:Formation):boolean {
  return formation.vehicles.some(v=>{
    const unit=state.fleet.vehicleUnits.find(u=>u.id===v.vehicleId)!;
    const cls=state.fleet.operatorClasses.find(c=>c.id===unit.operatorClassId)!;
    return vehicleCatalog.getVehicleDesign(cls.baseVehicleDesignId).capabilities?.selfPropelled;
  });
}

function executionDate(state: MapState, train: OperatingTrain) { return state.operationExecutions[train.operationExecutionId ?? ""]?.serviceDate; }
function leaderFor(state: MapState, follower: OperatingTrain, segment: ResolvedCoupling) {
  return state.operatingTrains.find(t => t.operationId === segment.operationId && executionDate(state, t) === executionDate(state, follower) && t.state !== "completed");
}

/** Actual physical composition excludes assigned units that have not joined yet. */
export function getCurrentRunFormation(state: MapState, train: OperatingTrain): Formation {
  const leader = train.coupledToTrainId ? state.operatingTrains.find(t=>t.id===train.coupledToTrainId)! : train;
  const own = getRuntimeFormation(state.fleet,leader.formationId);
  if(!own)throw new Error("走行中の車両・編成がありません");
  const members=[{order:0,formation:own,reversed:false}];
  for(const follower of state.operatingTrains.filter(t=>t.coupledToTrainId===leader.id)) {
    const segment=getResolvedRoute(state,follower.operationId)?.couplings?.find(c=>c.operationId===leader.operationId&&c.startIndex<=follower.legIndex&&follower.legIndex<c.endIndex);
    if(!segment)throw new Error("走行中の連結区間がありません");
    members.push({order:segment.couplingOrder,formation:getRuntimeFormation(state.fleet,follower.formationId)!,reversed:segment.orientation==="reversed"});
  }
  const vehicles=members.sort((a,b)=>a.order-b.order).flatMap(m=>m.reversed?[...m.formation.vehicles].reverse().map(v=>({...v,orientation:v.orientation==="forward"?"reversed" as const:"forward" as const})):m.formation.vehicles);
  return {...own,vehicles,warnings:formationWarnings(state.fleet,{...own,vehicles})};
}

/** Includes units assigned to a shared section; validation uses combined length. */
export function getRunFormation(state: MapState, formationId: string, operationId: string | undefined, stopIndex: number): Formation {
  const own = getRuntimeFormation(state.fleet, formationId);
  if (!own) throw new Error(`編成がありません: ${formationId}`);
  if (!operationId) return own;
  const base = Object.values(state.operationExecutions).filter(e => e.operationId === operationId && e.formationId === formationId && ["planned", "reserved", "operating"].includes(e.status)).sort((a,b) => (a.status === "operating" ? -1 : 1) - (b.status === "operating" ? -1 : 1) || a.scheduledDepartureTimeMs-b.scheduledDepartureTimeMs)[0];
  if (!base) return own;
  const ownSegment = getResolvedRoute(state, operationId)?.couplings?.find(c => c.startIndex <= stopIndex && stopIndex <= c.endIndex);
  const leaderId = ownSegment?.operationId ?? operationId;
  const leaderStop = ownSegment ? ownSegment.leaderStartIndex + stopIndex - ownSegment.startIndex : stopIndex;
  const incoming = ownSegment ? stopIndex === ownSegment.endIndex : leaderStop === getResolvedRoute(state,leaderId)!.legs.length;
  const leaderExec = Object.values(state.operationExecutions).find(e => e.operationId === leaderId && e.serviceDate === base.serviceDate && !["cancelled", "failed"].includes(e.status));
  if (!leaderExec) return own;
  const members: { order: number; formation: Formation; reversed: boolean }[] = [{ order: 0, formation: getRuntimeFormation(state.fleet, leaderExec.formationId)!, reversed: false }];
  for (const exec of Object.values(state.operationExecutions)) {
    if (exec.serviceDate !== base.serviceDate || ["cancelled", "failed"].includes(exec.status)) continue;
    for (const c of getResolvedRoute(state, exec.operationId)?.couplings ?? []) if (c.operationId === leaderId && (incoming ? c.leaderStartIndex < leaderStop && leaderStop <= c.leaderEndIndex : c.leaderStartIndex <= leaderStop && leaderStop < c.leaderEndIndex)) members.push({ order: c.couplingOrder, formation: getRuntimeFormation(state.fleet, exec.formationId)!, reversed: c.orientation === "reversed" });
  }
  if (members.length === 1) return own;
  if (new Set(members.map(m => m.order)).size !== members.length || new Set(members.map(m => m.formation?.id)).size !== members.length) throw new Error("併結する編成・連結順が重複しています");
  const vehicles = members.sort((a,b) => a.order-b.order).flatMap(m => m.reversed ? [...m.formation.vehicles].reverse().map(v => ({ ...v, orientation: v.orientation === "forward" ? "reversed" as const : "forward" as const })) : m.formation.vehicles);
  const result = { ...own, vehicles };
  assertAllAdjacentConnections(state.fleet, result);
  result.warnings = formationWarnings(state.fleet, result);
  return result;
}

/** Returns false when waiting or following; only the leader advances physically. */
export function prepareCoupledMovement(state: MapState, train: OperatingTrain, seconds: number): boolean {
  if (train.coupledToTrainId) return false;
  if (train.state === "completed") return true;
  const route = getResolvedRoute(state, train.operationId)!;
  const boundary = train.traversalIndex === 0 && train.distanceOnTraversalM === 0;
  if (!boundary) return hasTraction(state,getCurrentRunFormation(state,train));
  const segment = route.couplings?.find(c => c.startIndex === train.legIndex);
  if (segment) {
    const leader = leaderFor(state, train, segment);
    if (!leader || leader.legIndex !== segment.leaderStartIndex || leader.traversalIndex !== 0 || leader.distanceOnTraversalM !== 0) {
      train.remainingDwellSeconds = Math.max(0, train.remainingDwellSeconds - seconds); return false;
    }
    train.coupledToTrainId = leader.id;
    return false;
  }
  const expected = Object.values(state.operationExecutions).filter(e => e.serviceDate === executionDate(state, train) && !["failed", "cancelled", "completed"].includes(e.status)).filter(e => getResolvedRoute(state, e.operationId)?.couplings?.some(c => c.operationId === train.operationId && c.leaderStartIndex === train.legIndex));
  if (expected.some(e => !state.operatingTrains.some(t => t.operationExecutionId === e.id && t.legIndex === getResolvedRoute(state, e.operationId)!.couplings!.find(c => c.operationId === train.operationId && c.leaderStartIndex === train.legIndex)!.startIndex && t.traversalIndex === 0 && t.distanceOnTraversalM === 0))) {
    train.remainingDwellSeconds = Math.max(0, train.remainingDwellSeconds - seconds); return false;
  }
  for (const exec of expected) {
    const follower = state.operatingTrains.find(t => t.operationExecutionId === exec.id)!;
    follower.coupledToTrainId = train.id;
    train.remainingDwellSeconds = Math.max(train.remainingDwellSeconds, follower.remainingDwellSeconds);
  }
  return hasTraction(state,getCurrentRunFormation(state,train));
}

export function synchronizeCoupledTrains(state: MapState): void {
  for (const follower of state.operatingTrains) if (follower.coupledToTrainId) {
    const leader = state.operatingTrains.find(t => t.id === follower.coupledToTrainId);
    const segment = getResolvedRoute(state, follower.operationId)?.couplings?.find(c => c.startIndex <= follower.legIndex && follower.legIndex < c.endIndex);
    if (!leader || !segment) throw new Error("併結追従の参照が失われました");
    follower.position = { ...leader.position };
    follower.legIndex = segment.startIndex + Math.min(leader.legIndex, segment.leaderEndIndex) - segment.leaderStartIndex;
    follower.traversalIndex = leader.traversalIndex;
    follower.distanceOnTraversalM = leader.distanceOnTraversalM;
    follower.remainingDwellSeconds = leader.remainingDwellSeconds;
    follower.currentSpeedKph = leader.currentSpeedKph;
    follower.state = leader.state;
    if (leader.legIndex >= segment.leaderEndIndex) {
      follower.coupledToTrainId = undefined;
      follower.traversalIndex = 0; follower.distanceOnTraversalM = 0;
      follower.state = follower.legIndex >= getResolvedRoute(state, follower.operationId)!.legs.length ? "completed" : "dwelling";
    }
  }
}

export function validateCoupledRuntime(state: MapState): void {
  for (const train of state.operatingTrains) {
    if (train.completionPlacementHandled !== undefined && typeof train.completionPlacementHandled !== "boolean") throw new Error("終着配置状態が不正です");
    if (!train.coupledToTrainId) continue;
    const leader = state.operatingTrains.find(t => t.id === train.coupledToTrainId);
    if (!leader || leader === train || leader.coupledToTrainId || executionDate(state, leader) !== executionDate(state, train) || !getResolvedRoute(state, train.operationId)?.couplings?.some(c => c.operationId === leader.operationId && c.startIndex <= train.legIndex && train.legIndex < c.endIndex)) throw new Error("併結中の列車参照が不正です");
  }
}
