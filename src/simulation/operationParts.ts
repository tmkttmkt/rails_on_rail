import type { MapState } from "./model";
import type { Operation, OperationPart, Route, RouteLeg, RouteStop, ResolvedCoupling } from "./serviceModel";
import { computeRouteLegs } from "./routeDomain";
import { validatePlannedStops } from "./operationSchedule";

/** Expand references for execution only. Local stop definitions remain untouched. */
export function expandOperation(state: MapState, operation: Route, visiting = new Set<string>()): Route {
  const parts = (operation as Operation).parts;
  if (!parts) return operation;
  if (!Array.isArray(parts) || !parts.length || visiting.has(operation.id)) throw new Error("併結参照が空または循環しています");
  const nextVisiting = new Set(visiting).add(operation.id);
  const stops: RouteStop[] = [], legs: RouteLeg[] = [], couplings: ResolvedCoupling[] = [];
  const used = new Set<string>();
  const append = (stop: RouteStop, inheritedLeg?: RouteLeg, merge = false) => {
    const previous = stops.at(-1);
    if (merge && previous?.sectionId === stop.sectionId) {
      stops[stops.length - 1] = { ...stop, id: previous.id, arrivalTime: previous.arrivalTime ?? stop.arrivalTime, sequence: stops.length };
      return;
    }
    if (previous) {
      const leg = inheritedLeg ? structuredClone(inheritedLeg) : computeRouteLegs(state, [previous, stop]).legs[0];
      legs.push({ ...leg, fromStopSequence: stops.length, toStopSequence: stops.length + 1 });
    }
    stops.push({ ...stop, sequence: stops.length + 1 });
  };
  parts.forEach((part, partIndex) => {
    if (part.kind === "own") {
      if (!Array.isArray(part.stopIds) || !part.stopIds.length) throw new Error("自前区間には停車予定が必要です");
      for (const id of part.stopIds) {
        const stop = operation.stops.find(s => s.id === id);
        if (!stop || used.has(id)) throw new Error("自前の停車予定が不明または重複しています");
        used.add(id); append(stop);
      }
    } else if (part.kind === "coupled") {
      if ([part.operationId, part.fromStopId, part.toStopId].some(id => typeof id !== "string" || !id)) throw new Error("併結参照の運行・停車予定IDが不正です");
      if (!Number.isInteger(part.couplingOrder) || part.couplingOrder === 0 || !["forward", "reversed"].includes(part.orientation)) throw new Error("併結の連結順・向きが不正です。基準は0、前方は負、後方は正です");
      const target = state.operations[part.operationId];
      if (!target) throw new Error("参照先の運行がありません");
      const route = expandOperation(state, target, nextVisiting);
      const from = route.stops.findIndex(s => s.id === part.fromStopId), to = route.stops.findIndex(s => s.id === part.toStopId);
      if (from < 0 || to <= from || route.stops[from].commercialType !== "stop" || route.stops[to].commercialType !== "stop") throw new Error("併結区間の開始・終了には順序どおりの停車予定が必要です");
      if (route.couplings?.some(c => Math.max(c.startIndex, from) < Math.min(c.endIndex, to))) throw new Error("併結区間の重ね掛けはできません");
      if (stops.length && stops.at(-1)!.sectionId !== route.stops[from].sectionId) throw new Error("併結の開始地点が直前の停車予定と一致しません");
      append({ ...route.stops[from], id: `ref-${partIndex}-${part.fromStopId}` }, undefined, true);
      const startIndex = stops.length - 1;
      for (let i = from + 1; i <= to; i++) append({ ...route.stops[i], id: `ref-${partIndex}-${route.stops[i].id}` }, route.legs[i - 1]);
      couplings.push({ operationId: part.operationId, startIndex, endIndex: stops.length - 1, leaderStartIndex: from, leaderEndIndex: to, couplingOrder: part.couplingOrder, orientation: part.orientation });
    } else throw new Error("運行区間の種類が不正です");
  });
  if (used.size !== operation.stops.length || stops.length < 2) throw new Error("自前の停車予定をすべて区間へ含めてください");
  validatePlannedStops(stops);
  const lengthM = legs.reduce((n, l) => n + l.totalDistanceM, 0);
  return { ...operation, stops, legs, couplings, lengthM, totalDistanceM: lengthM, ...{ parts: undefined } } as Route;
}

export function validateOperationParts(state: MapState): void {
  for (const op of Object.values(state.operations)) if (op.parts !== undefined) expandOperation(state, op);
}

export function assertOperationCanChange(state: MapState, id: string, deleting = false, visited = new Set<string>()): void {
  if (visited.has(id)) return;
  visited.add(id);
  if (Object.values(state.operationExecutions).some(e => e.operationId === id && e.status === "operating")) throw new Error("運行中の参照元・参照先は変更できません");
  for (const op of Object.values(state.operations)) if (op.parts?.some(p => p.kind === "coupled" && p.operationId === id)) {
    if (deleting) throw new Error(`運行「${op.name}」から併結参照されているため削除できません`);
    assertOperationCanChange(state, op.id, false, visited);
  }
}

export function setOperationParts(state: MapState, id: string, parts: OperationPart[] | null): void {
  const op = state.operations[id];
  if (!op) throw new Error("運行がありません");
  assertOperationCanChange(state, id);
  op.parts = parts ? structuredClone(parts) : undefined;
  if(parts?.length && parts.every(p=>p.kind==="coupled"))op.stops=[];
  op.legs = parts ? [] : (op.stops.length ? computeRouteLegs(state, op.stops).legs : []);
  if (parts) expandOperation(state, op);
  op.status = parts || op.stops.length >= 2 ? "active" : "invalid";
  validateOperationParts(state);
}
