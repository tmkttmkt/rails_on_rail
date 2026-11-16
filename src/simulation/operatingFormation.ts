import type { MapState } from "./model";
import { assertAllAdjacentConnections, formationWarnings, getRuntimeFormation, isOperatingFormation, stockMemberId, type TrainFormationAssignment } from "./fleet";

export type OperatingFormationCommand =
  | { type: "operatingFormation.set"; id: string; name: string; coreFormationId?: string; coreVehicleId?: string; members: TrainFormationAssignment[]; couplingPolicy: "fixed" | "reconfigurable" }
  | { type: "operatingFormation.release"; id: string };

export function validateOperatingFormations(state: MapState): void {
  const owned = new Set<string>();
  const ids = new Set<string>();
  const occupiedVehicles = new Set<string>();
  for (const group of state.fleet.trains) {
    if (!isOperatingFormation(group)) continue; // Unactivated legacy coupling plan.
    if (!group.id || !group.name.trim() || !Array.isArray(group.formations)) throw new Error("運転編成の形式が不正です");
    if (ids.has(group.id)) throw new Error("運転編成IDが重複しています");
    ids.add(group.id);
    if (group.retired !== undefined && typeof group.retired !== "boolean") throw new Error("組成の解除状態が不正です");
    if (state.fleet.formations.some(f => f.id === group.id)) throw new Error("編成と運転編成のIDが重複しています");
    if (group.retired) {
      if (Object.values(state.operationExecutions).some(e => e.formationId === group.id && ["planned", "reserved", "operating"].includes(e.status))) throw new Error("解除済みの運転編成を充当できません");
      continue;
    }
    if (!group.formations.length) continue; // Legacy empty planning draft.
    if (!!group.coreFormationId === !!group.coreVehicleId || !group.formations.some(f => stockMemberId(f) === (group.coreFormationId ?? group.coreVehicleId))) throw new Error("核となる車両・編成を構成から1つ指定してください");
    if (group.couplingPolicy !== undefined && !["fixed", "reconfigurable"].includes(group.couplingPolicy)) throw new Error("組成方針が不正です");
    for (const member of group.formations) {
      const id = stockMemberId(member);
      if(member.kind==="vehicle" ? typeof member.vehicleId!=="string"||!state.fleet.vehicleUnits.some(v=>v.id===member.vehicleId) : typeof member.formationId!=="string")throw new Error("構成の種類と参照先が一致していません");
      if (typeof id !== "string" || !id || (member.kind !== undefined && !["vehicle", "formation"].includes(member.kind)) || (member.vehicleId !== undefined && member.formationId !== undefined)) throw new Error("構成参照が不正です");
      if (owned.has(id)) throw new Error("構成車両・編成が複数の組成に重複しています");
      owned.add(id);
      const formation = member.kind === "vehicle" ? getRuntimeFormation(state.fleet,id) : state.fleet.formations.find(f=>f.id===id);
      if (!["forward", "reversed"].includes(member.orientation) || !formation?.vehicles.length) throw new Error("構成車両・編成の参照・向きが不正です");
      if (member.kind === "vehicle" && state.fleet.formations.some(f=>f.vehicles.some(v=>v.vehicleId===id))) throw new Error("管理編成に所属中の個体は、編成から外してから単独で組成へ追加してください");
      for (const vehicle of formation.vehicles) { if (occupiedVehicles.has(vehicle.vehicleId)) throw new Error("同じ車両が複数の組成に含まれています"); occupiedVehicles.add(vehicle.vehicleId); }
    }
    assertAllAdjacentConnections(state.fleet, getRuntimeFormation(state.fleet, group.id)!);
    if(group.coreVehicleId&&!group.formations.some(m=>m.kind==="vehicle"&&m.vehicleId===group.coreVehicleId))throw new Error("核の個体参照が不正です");
    if(group.coreFormationId&&!group.formations.some(m=>m.kind!=="vehicle"&&m.formationId===group.coreFormationId))throw new Error("核の編成参照が不正です");
  }
  for (const id of owned) if (state.vehiclePlacements.some(p => p.formationId === id) || Object.values(state.vehicleDuties).some(d => d.defaultFormationId === id) || Object.values(state.operationExecutions).some(e => e.formationId === id && ["planned", "reserved", "operating"].includes(e.status))) throw new Error("構成編成を運転編成と別に配置・充当できません");
}

export function executeOperatingFormationCommand(state: MapState, command: OperatingFormationCommand): string {
  const group = state.fleet.trains.find(t => t.id === command.id);
  const stock=getRuntimeFormation(state.fleet,command.id);
  const usedIds=new Set(stock?.vehicles.map(v=>v.vehicleId)??[]);
  if(state.yard?.cuts.some(c=>c.vehicles?.some(v=>usedIds.has(v.vehicleId))))throw new Error("操車車両列で使用中の組成は変更できません");
  if(command.type==="operatingFormation.set")for(const member of command.members){const component=getRuntimeFormation(state.fleet,stockMemberId(member));if(state.yard?.cuts.some(c=>c.vehicles?.some(v=>component?.vehicles.some(m=>m.vehicleId===v.vehicleId))))throw new Error("操車中の車両は組成できません");}
  const history = Object.values(state.operationExecutions).some(e => e.formationId === command.id);
  if (state.vehiclePlacements.some(p => p.formationId === command.id) || Object.values(state.operationExecutions).some(e => e.formationId === command.id && ["planned", "reserved", "operating"].includes(e.status)) || Object.values(state.vehicleDuties).some(d => d.defaultFormationId === command.id) || (command.type === "operatingFormation.set" && history)) throw new Error("配置・運用・実行で使用されている運転編成は組成変更・解除できません");
  if (command.type === "operatingFormation.release") {
    if (!group) throw new Error("運転編成がありません");
    if (history || Object.values(state.vehicleDutyExecutions).some(e => e.formationId === group.id)) group.retired = true;
    else state.fleet.trains.splice(state.fleet.trains.indexOf(group), 1);
    return "固定組成を明示的に解除しました";
  }
  if (!command.id || !command.name.trim() || !command.members.length) throw new Error("運転編成のID・名前・構成が必要です");
  if (!command.coreFormationId && !command.coreVehicleId) throw new Error("核となる車両・編成を選んでください");
  const updated: import("./fleet").Train = { id: command.id, name: command.name.trim(), formations: structuredClone(command.members), coreFormationId: command.coreFormationId, coreVehicleId: command.coreVehicleId, couplingPolicy: command.couplingPolicy, warnings: [] };
  if (group) state.fleet.trains[state.fleet.trains.indexOf(group)] = updated;
  else state.fleet.trains.push(updated);
  validateOperatingFormations(state);
  updated.warnings = formationWarnings(state.fleet, getRuntimeFormation(state.fleet, updated.id)!);
  return "運転編成の組成を保存しました";
}
