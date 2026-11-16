import type { MapState } from "./model";
import type { OperationLineAssignment, ServiceSystem } from "./serviceModel";

export function validateSystemLines(lineIds: string[], lines: MapState["lines"]): void {
  if (!Array.isArray(lineIds) || !lineIds.length || new Set(lineIds).size !== lineIds.length) throw new Error("系統には重複しない路線を1本以上指定してください");
  for (const id of lineIds) if (typeof id !== "string" || !lines[id]) throw new Error(`ERR_LINE_NOT_FOUND: 路線 (${id}) が存在しません`);
}

export function validateOperationSystem(state: MapState, id: string | undefined): void {
  if (id !== undefined && (typeof id !== "string" || !state.serviceSystems[id])) throw new Error(`ERR_SERVICE_SYSTEM_NOT_FOUND: 運行系統 (${id}) が存在しません`);
}

/** Legacy command/save input is converted once; no assignment list is stored. */
export function importMembership(state: MapState, assignments: OperationLineAssignment[] | undefined): string | undefined {
  if (!assignments?.length) return undefined;
  const seen = new Set<string>();
  for (const a of assignments) {
    if (!a || !state.lines[a.lineId]) throw new Error(`ERR_LINE_NOT_FOUND: 所属路線 (${a?.lineId}) が存在しません`);
    if (seen.has(a.lineId)) throw new Error("ERR_DUPLICATE_LINE_ASSIGNMENT: 路線が重複しています");
    seen.add(a.lineId);
    if (a.serviceSystemId !== undefined) {
      validateOperationSystem(state, a.serviceSystemId);
      if (!state.serviceSystems[a.serviceSystemId].lineIds.includes(a.lineId)) throw new Error("ERR_SYSTEM_LINE_MISMATCH: 系統に指定路線が含まれていません");
    }
  }
  const systemIds = [...new Set(assignments.flatMap(a => a.serviceSystemId ? [a.serviceSystemId] : []))];
  if (systemIds.length === 1 && assignments.every(a => a.serviceSystemId === systemIds[0])) return systemIds[0];
  const lineIds = [...new Set(assignments.flatMap(a => a.serviceSystemId ? state.serviceSystems[a.serviceSystemId].lineIds : [a.lineId]))];
  const key = JSON.stringify(assignments.map(a => [a.lineId, a.serviceSystemId ?? null]).sort());
  const existing = Object.values(state.serviceSystems).find(s => s.legacyMembershipKey === key);
  if (existing) return existing.id;
  let id: string;
  do { id = `sys-${state.nextServiceSystemId++}`; } while (state.serviceSystems[id]);
  state.serviceSystems[id] = {
    id, name: assignments.map(a => a.serviceSystemId ? state.serviceSystems[a.serviceSystemId].name : `${state.lines[a.lineId].name}系統`).join(" / "),
    lineIds, displayOrder: Object.keys(state.serviceSystems).length + 1,
    legacyMembershipKey: key, legacyConditionSystemIds: [...new Set(systemIds.flatMap(id => conditionSystemIds(state.serviceSystems[id])))],
  };
  return id;
}

export function conditionSystemIds(system: ServiceSystem | undefined): string[] {
  return system ? [system.id, ...(system.legacyConditionSystemIds ?? [])] : [];
}
