import type { MapState } from "./model";
import { getRunFormation,hasTraction } from "./coupledRuntime";
import { getAssignableFormations } from "./fleet";
import { getResolvedRoute, resolveRunRoute } from "./stopPosition";
import { formatServiceDateUtc, serviceTimeToEpochMs, type OperationExecution } from "./serviceModel";
import { validateDutyContinuity } from "./vehicleDuty";
import { trackCatalog } from "../data/trackCatalog";
import { vehicleCatalog } from "../data/vehicleCatalog";

export interface AllocationReport { assigned: { dutyId: string; formationId: string }[]; unassigned: { dutyId: string; reasons: string[] }[] }
export function allocateDuties(state: MapState, serviceDate: string, dutyIds = Object.keys(state.vehicleDuties)): AllocationReport {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate) || !Number.isFinite(Date.parse(serviceDate)) || formatServiceDateUtc(Date.parse(serviceDate)) !== serviceDate) throw new Error("運用日をYYYY-MM-DDで指定してください");
  if (new Set(dutyIds).size !== dutyIds.length) throw new Error("運用が重複しています");
  const scheduled = new Set<string>();
  for (const id of dutyIds) {
    const duty = state.vehicleDuties[id];
    if (!duty) throw new Error(`運用がありません: ${id}`);
    for (const assignment of duty.assignments) {
      const key = `${assignment.operationId}:${assignment.serviceDayOffset}`;
      if (scheduled.has(key)) throw new Error("同じ日の同じ運行を複数の運用へ二重充当できません");
      scheduled.add(key);
    }
  }
  const report: AllocationReport = { assigned: [], unassigned: [] };
  const formations = getAssignableFormations(state.fleet).filter(f => f.vehicles.length);
  const used = new Set(Object.values(state.vehicleDutyExecutions).filter(e => e.serviceDate === serviceDate).flatMap(e => e.formationId ? [e.formationId] : []));
  for (const e of Object.values(state.operationExecutions)) if (["planned", "reserved", "operating"].includes(e.status)) used.add(e.formationId);
  const choices = new Map<string, string[]>(), errors = new Map<string, string[]>();
  const schedules = new Map<string, { operationId: string; start: number; end: number; date: string }[]>();
  for (const dutyId of dutyIds) {
    const duty = state.vehicleDuties[dutyId];
    if (!duty) throw new Error(`運用がありません: ${dutyId}`);
    const existing = Object.values(state.vehicleDutyExecutions).find(e => e.vehicleDutyId === dutyId && e.serviceDate === serviceDate);
    if (existing?.formationId && Object.values(state.operationExecutions).some(e => e.vehicleDutyExecutionId === existing.id || (e.vehicleDutyId === dutyId && e.serviceDate === serviceDate))) { report.assigned.push({ dutyId, formationId: existing.formationId }); continue; }
    const reasons: string[] = []; errors.set(dutyId, reasons);
    try {
      validateDutyContinuity(duty.assignments, state.operations, state);
      const schedule = duty.assignments.slice().sort((a,b) => a.sequence-b.sequence).map(a => {
        const op = state.operations[a.operationId], route = getResolvedRoute(state, op.id)!;
        const date = formatServiceDateUtc(Date.parse(serviceDate) + a.serviceDayOffset * 86400000);
        const calendar = op.calendar;
        const active = calendar.includedDates?.includes(date) || (!calendar.excludedDates?.includes(date) && (!calendar.startDate || date >= calendar.startDate) && (!calendar.endDate || date <= calendar.endDate) && calendar.weekdays.includes(new Date(date).getUTCDay()));
        if (!active) throw new Error(`運行「${op.name}」は${date}の運転日ではありません`);
        const first = route.stops[0], last = route.stops.at(-1)!;
        if (!first.departureTime || !last.arrivalTime) throw new Error(`運行「${op.name}」の始終着時刻が未設定です`);
        return { operationId: op.id, start: serviceTimeToEpochMs(date, first.departureTime, first.dayOffset), end: serviceTimeToEpochMs(date, last.arrivalTime, last.dayOffset), date };
      });
      if (schedule[0].start < state.clock.currentTimeMs) throw new Error("運用の開始時刻を過ぎています");
      schedules.set(dutyId, schedule);
      const first = getResolvedRoute(state, schedule[0].operationId)!;
      const pin = existing?.formationId ?? duty.defaultFormationId;
      const candidates = formations.filter(f => (!used.has(f.id) || (existing?.formationId === f.id && !Object.values(state.vehicleDutyExecutions).some(e => e.id !== existing.id && e.serviceDate === serviceDate && e.formationId === f.id) && !Object.values(state.operationExecutions).some(e => e.formationId === f.id && ["planned", "reserved", "operating"].includes(e.status)))) && (!pin || pin === f.id)).filter(f => {
        try {
          const placement = state.vehiclePlacements.find(p => p.formationId === f.id);
          if (!placement || placement.stationId !== first.stops[0].stationId || placement.trackId !== first.stops[0].trackId) throw new Error("始発地点に配置されていません");
          for (const item of schedule) {
            const route = resolveRunRoute(state, state.operations[item.operationId], f.id, item.operationId);
            for (const vehicle of f.vehicles) {
              const unit = state.fleet.vehicleUnits.find(u => u.id === vehicle.vehicleId)!;
              const cls = state.fleet.operatorClasses.find(c => c.id === unit.operatorClassId)!;
              const gauge = vehicleCatalog.getVehicleDesign(cls.baseVehicleDesignId).runningGear?.gaugeMm;
              if (gauge && route.legs.some(l => l.tracks.some(t => trackCatalog.getGauge(state.tracks.find(track => track.id === t.trackId)!.specification.gaugeId).gaugeMm !== gauge))) throw new Error("車両と線路の軌間が一致しません");
            }
          }
          return true;
        } catch (error) { reasons.push(`${f.name}: ${error instanceof Error ? error.message : String(error)}`); return false; }
      }).map(f => f.id).sort();
      choices.set(dutyId, candidates);
    } catch (error) { reasons.push(error instanceof Error ? error.message : String(error)); choices.set(dutyId, []); }
  }
  // Augmenting paths keep flexible duties from consuming the only suitable unit.
  const owner = new Map<string,string>();
  const match = (dutyId: string, visited: Set<string>): boolean => {
    for (const id of choices.get(dutyId) ?? []) if (!visited.has(id)) {
      visited.add(id);
      if (!owner.has(id) || match(owner.get(id)!, visited)) { owner.set(id, dutyId); return true; }
    }
    return false;
  };
  for (const id of [...choices.keys()].sort((a,b) => choices.get(a)!.length-choices.get(b)!.length || a.localeCompare(b))) match(id, new Set());
  for (const [dutyId] of choices) {
    const formationId = [...owner].find(([,d]) => d === dutyId)?.[0];
    if (!formationId) { report.unassigned.push({ dutyId, reasons: errors.get(dutyId)!.length ? errors.get(dutyId)! : ["必要な編成が不足しています（他運用・実行との重複を除外）"] }); continue; }
    const existing = Object.values(state.vehicleDutyExecutions).find(e => e.vehicleDutyId === dutyId && e.serviceDate === serviceDate);
    const id = existing?.id ?? `duty-exec-${state.nextVehicleDutyExecutionId++}`;
    state.vehicleDutyExecutions[id] = { ...existing, id, vehicleDutyId: dutyId, serviceDate, formationId };
    for (const schedule of schedules.get(dutyId)!) {
      if (existing?.cancelledOperationIds?.includes(schedule.operationId)) continue;
      const execId = `exec-${state.nextOperationExecutionId++}`;
      const exec: OperationExecution = { id: execId, operationId: schedule.operationId, vehicleDutyId: dutyId, vehicleDutyExecutionId: id, formationId, serviceDate: schedule.date, scheduledDepartureTimeMs: schedule.start, requestedSpeedKph: 80, status: "planned", currentStopSequence: 1, createdAtGameTimeMs: state.clock.currentTimeMs, updatedAtGameTimeMs: state.clock.currentTimeMs };
      state.operationExecutions[execId] = exec;
    }
    report.assigned.push({ dutyId, formationId });
  }
  for (const assignment of report.assigned) for (const exec of Object.values(state.operationExecutions).filter(e => e.vehicleDutyId === assignment.dutyId && e.status === "planned")) {
    const route = getResolvedRoute(state, exec.operationId)!;
    for (const segment of route.couplings ?? []) if (!Object.values(state.operationExecutions).some(e => e.operationId === segment.operationId && e.serviceDate === exec.serviceDate && ["planned", "reserved", "operating"].includes(e.status))) throw new Error("併結相手の運用も同時に充当してください");
    resolveRunRoute(state, state.operations[exec.operationId], exec.formationId, exec.operationId);
    for(let i=0;i<route.legs.length;i++)if(!hasTraction(state,getRunFormation(state,exec.formationId,exec.operationId,i)))throw new Error("走行区間に動力車がありません。機関車の参照運行も充当してください");
  }
  return report;
}
