import { importMembership, validateOperationSystem } from "./serviceMembership";
import type { MapState } from "./model";
import { buildRouteStops, computeRouteLegs, type CreateRouteStopInput } from "./routeDomain";
import {
  formatTimeWithDayOffset,
  getAbsoluteTimeSeconds,
  type Line,
  type Operation,
  type OperationLineAssignment,
  type OperationStopTime,
  type Route,
  type ServiceCalendar,
  type ServiceSystem,
} from "./serviceModel";

export function validateServiceCalendar(calendar: ServiceCalendar): void {
  if (!calendar || typeof calendar !== "object") {
    throw new Error("ERR_INVALID_CALENDAR: 運行カレンダーが不正です");
  }
  if (!Array.isArray(calendar.weekdays) || calendar.weekdays.length === 0) {
    throw new Error("ERR_INVALID_CALENDAR: 運行曜日を1つ以上指定してください");
  }
  for (const day of calendar.weekdays) {
    if (!Number.isInteger(day) || day < 0 || day > 6) {
      throw new Error(`ERR_INVALID_CALENDAR: 曜日指定が無効です (${day})。0(日)〜6(土)で指定してください`);
    }
  }
  if (calendar.startDate && !Number.isFinite(Date.parse(calendar.startDate))) {
    throw new Error(`ERR_INVALID_CALENDAR: 開始日フォーマットが無効です (${calendar.startDate})`);
  }
  if (calendar.endDate && !Number.isFinite(Date.parse(calendar.endDate))) {
    throw new Error(`ERR_INVALID_CALENDAR: 終了日フォーマットが無効です (${calendar.endDate})`);
  }
  if (calendar.startDate && calendar.endDate && calendar.startDate > calendar.endDate) {
    throw new Error("ERR_INVALID_CALENDAR: 開始日は終了日以前である必要があります");
  }
}

export function validateOperationLineAssignments(
  assignments: OperationLineAssignment[] | undefined,
  lines: Record<string, Line>,
  serviceSystems: Record<string, ServiceSystem>
): void {
  if (!assignments || assignments.length === 0) return;

  const seenLineIds = new Set<string>();
  for (const a of assignments) {
    if (!a || typeof a !== "object" || !a.lineId) {
      throw new Error("ERR_INVALID_ASSIGNMENT: 路線IDが不正です");
    }
    if (seenLineIds.has(a.lineId)) {
      throw new Error(`ERR_DUPLICATE_LINE_ASSIGNMENT: 路線 (${a.lineId}) への重複所属はできません`);
    }
    seenLineIds.add(a.lineId);

    const line = lines[a.lineId];
    if (!line) {
      throw new Error(`ERR_LINE_NOT_FOUND: 所属先路線 (${a.lineId}) が存在しません`);
    }

    if (a.serviceSystemId) {
      const sys = serviceSystems[a.serviceSystemId];
      if (!sys) {
        throw new Error(`ERR_SERVICE_SYSTEM_NOT_FOUND: 所属先系統 (${a.serviceSystemId}) が存在しません`);
      }
      if (!sys.lineIds.includes(a.lineId)) {
        throw new Error(
          `ERR_SYSTEM_LINE_MISMATCH: 系統「${sys.name}」の所属路線 (${sys.lineIds.join(", ")}) に指定路線 (${a.lineId}) が含まれていません`
        );
      }
    }
  }
}

export function validateOperationStopTimes(stopTimes: OperationStopTime[], route: Route): void {
  if (!stopTimes || !Array.isArray(stopTimes) || stopTimes.length === 0) {
    throw new Error("ERR_INVALID_STOP_TIME_ORDER: 各停車地点の着発時刻が必要です");
  }

  if (stopTimes.length !== route.stops.length) {
    throw new Error(
      `ERR_INVALID_STOP_TIME_ORDER: 経路の停車地点数 (${route.stops.length}) と時刻設定数 (${stopTimes.length}) が一致しません`
    );
  }

  // Ensure all route stops are referenced in exact order
  for (let i = 0; i < route.stops.length; i++) {
    const routeStop = route.stops[i];
    const stTime = stopTimes[i];
    if (stTime.routeStopId !== routeStop.id) {
      throw new Error(
        `ERR_INVALID_STOP_TIME_ORDER: 時刻設定 ${i + 1} の地点ID (${stTime.routeStopId}) が経路地点 (${routeStop.id}) と一致しません`
      );
    }
    if (!Number.isInteger(stTime.dayOffset) || stTime.dayOffset < 0) {
      throw new Error(`ERR_INVALID_STOP_TIME_ORDER: dayOffset は0以上の整数である必要があります (${stTime.dayOffset})`);
    }
  }

  // Monotonic time validation across stops
  let lastDepSec = -1;

  for (let i = 0; i < route.stops.length; i++) {
    const routeStop = route.stops[i];
    const stTime = stopTimes[i];
    const isFirst = i === 0;
    const isLast = i === route.stops.length - 1;

    let arrSec: number | null = null;
    let depSec: number | null = null;

    if (stTime.arrivalTime) {
      arrSec = getAbsoluteTimeSeconds(stTime.arrivalTime, stTime.dayOffset);
    }
    if (stTime.departureTime) {
      depSec = getAbsoluteTimeSeconds(stTime.departureTime, stTime.dayOffset);
    }

    if (isFirst && depSec === null) {
      throw new Error("ERR_INVALID_STOP_TIME_ORDER: 始発駅の発車時刻を指定してください");
    }
    if (isLast && arrSec === null) {
      throw new Error("ERR_INVALID_STOP_TIME_ORDER: 終着駅の到着時刻を指定してください");
    }

    // Pass stop defaults
    if (routeStop.commercialType === "pass") {
      const timeSec = depSec ?? arrSec;
      if (timeSec === null) {
        throw new Error(`ERR_INVALID_STOP_TIME_ORDER: 通過駅「${routeStop.sectionId}」の通過時刻を指定してください`);
      }
      arrSec = timeSec;
      depSec = timeSec;
    } else {
      if (!isFirst && arrSec === null) {
        throw new Error(`ERR_INVALID_STOP_TIME_ORDER: 停車駅「${routeStop.sectionId}」の到着時刻を指定してください`);
      }
      if (!isLast && depSec === null) {
        throw new Error(`ERR_INVALID_STOP_TIME_ORDER: 停車駅「${routeStop.sectionId}」の発車時刻を指定してください`);
      }
    }

    if (arrSec !== null && depSec !== null && arrSec > depSec) {
      throw new Error(
        `ERR_INVALID_STOP_TIME_ORDER: 地点「${routeStop.sectionId}」で到着時刻 (${formatTimeWithDayOffset(stTime.arrivalTime, stTime.dayOffset)}) が発車時刻 (${formatTimeWithDayOffset(stTime.departureTime, stTime.dayOffset)}) より後になっています`
      );
    }

    const currentStartSec = arrSec ?? depSec!;
    if (lastDepSec > currentStartSec) {
      throw new Error(
        `ERR_INVALID_STOP_TIME_ORDER: 前地点の発車時刻より後続地点の到着・通過時刻が過去になっています (前: ${lastDepSec}s, 現: ${currentStartSec}s)`
      );
    }

    lastDepSec = depSec ?? arrSec!;
  }
}

/** Untimed plans can be edited as drafts; once timed, validate the whole timetable. */
export function validatePlannedStops(stops: import("./serviceModel").RouteStop[], allowIncomplete = false): void {
  if (stops.length === 0) return;
  if (stops.length < 2) throw new Error("運行には2地点以上が必要です");
  for (const stop of stops) {
    if (!Number.isInteger(stop.dayOffset ?? 0) || (stop.dayOffset ?? 0) < 0) throw new Error("日跨ぎは0以上の整数で指定してください");
    for (const time of [stop.arrivalTime, stop.departureTime]) {
      if (time !== undefined && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(time)) throw new Error("着発時刻はHH:mmまたはHH:mm:ssで指定してください");
    }
    if (stop.dwellSeconds !== undefined && (!Number.isFinite(stop.dwellSeconds) || stop.dwellSeconds < 0)) throw new Error("停車秒数は0以上の数値で指定してください");
  }
  if (!allowIncomplete && stops.some(s => s.arrivalTime || s.departureTime)) {
    validateOperationStopTimes(stops.map(s => ({ ...s, routeStopId: s.id, dayOffset: s.dayOffset ?? 0 })), { stops } as Route);
  }
}

function operationGeometry(state: MapState, stops: Route["stops"], source?: Route) {
  if (source && stops.length === source.stops.length && stops.every((stop, i) => stop.sectionId === source.stops[i].sectionId)) {
    return { legs: structuredClone(source.legs), totalDistanceM: source.totalDistanceM ?? source.lengthM ?? 0 };
  }
  return stops.length ? computeRouteLegs(state, stops) : { legs: [], totalDistanceM: 0 };
}

export function createOperation(
  state: MapState,
  payload: {
    id?: string;
    name: string;
    operationNumber?: string;
    routeId?: string;
    calendar: ServiceCalendar;
    stopTimes?: OperationStopTime[];
    stops?: CreateRouteStopInput[];
    directionName?: string;
    lineAssignments?: OperationLineAssignment[];
    serviceSystemId?: string | null;
    description?: string;
  }
): { state: MapState; operation: Operation } {
  const name = payload.name.trim();
  if (!name) throw new Error("運行名を入力してください");

  validateServiceCalendar(payload.calendar);
  const template = payload.routeId ? state.operations[payload.routeId] : undefined;
  if (payload.routeId && !template) throw new Error("ERR_ROUTE_NOT_FOUND: 複製元の運行がありません");
  const stops = payload.stops ? (payload.stops.length ? buildRouteStops(state, payload.stops) : []) : structuredClone(template?.stops ?? []);
  if (payload.stopTimes) {
    validateOperationStopTimes(payload.stopTimes, { stops } as Route);
    stops.forEach((st, i) => { const { routeStopId, ...time } = payload.stopTimes![i]; Object.assign(st, time); if (st.arrivalTime || st.departureTime) delete st.dwellSeconds; });
  }
  const geometry = operationGeometry(state, stops, template);
  validatePlannedStops(stops);
  validateOperationLineAssignments(payload.lineAssignments, state.lines, state.serviceSystems);
  const serviceSystemId = payload.serviceSystemId === null ? undefined : payload.serviceSystemId ?? importMembership(state, payload.lineAssignments);
  validateOperationSystem(state, serviceSystemId);

  const id = payload.id || `op-${state.nextOperationId++}`;
  if (state.operations[id]) throw new Error(`運行ID ${id} は既に存在します`);

  const now = state.clock.currentTimeMs;
  const operation: Operation = {
    id,
    name,
    operationNumber: payload.operationNumber?.trim() || undefined,
    directionName: payload.directionName ?? template?.directionName ?? '下り',
    stops,
    ...geometry,
    lengthM: geometry.totalDistanceM,
    status: stops.length ? 'active' : 'invalid',
    calendar: structuredClone(payload.calendar),
    serviceSystemId,
    description: payload.description?.trim() || undefined,
    requiresReview: false,
    createdAtGameTimeMs: now,
    updatedAtGameTimeMs: now,
  };

  state.operations[id] = operation;
  return { state, operation };
}

export function updateOperation(
  state: MapState,
  payload: {
    id: string;
    name?: string;
    operationNumber?: string;
    routeId?: string;
    calendar?: ServiceCalendar;
    stopTimes?: OperationStopTime[];
    stops?: CreateRouteStopInput[];
    directionName?: string;
    lineAssignments?: OperationLineAssignment[];
    serviceSystemId?: string | null;
    description?: string;
    markReviewed?: boolean;
  }
): { state: MapState; operation: Operation } {
  const operation = state.operations[payload.id];
  if (!operation) {
    throw new Error(`ERR_OPERATION_NOT_FOUND: 指定された運行 (${payload.id}) が存在しません`);
  }

  const template = payload.routeId ? state.operations[payload.routeId] : undefined;
  if (payload.routeId && !template) throw new Error("ERR_ROUTE_NOT_FOUND: 複製元の運行がありません");
  const stops = payload.stops ? (payload.stops.length ? buildRouteStops(state, payload.stops) : []) : structuredClone(template?.stops ?? operation.stops);
  if (payload.stopTimes) {
    validateOperationStopTimes(payload.stopTimes, { stops } as Route);
    stops.forEach((st, i) => { const { routeStopId, ...time } = payload.stopTimes![i]; Object.assign(st, time); if (st.arrivalTime || st.departureTime) delete st.dwellSeconds; });
  }
  if (!operation.parts) validatePlannedStops(stops, operation.requiresReview === true && operation.status === "invalid" && !payload.stops && !payload.stopTimes && !template);
  if (payload.stops || template || payload.stopTimes) {
    const geometry = operation.parts ? { legs: [], totalDistanceM: 0 } : operationGeometry(state, stops, template ?? operation);
    Object.assign(operation, geometry, { stops, lengthM: geometry.totalDistanceM, status: stops.length ? 'active' : 'invalid' });
  }
  if (payload.directionName !== undefined) operation.directionName = payload.directionName;
  if (payload.name !== undefined) {
    const name = payload.name.trim();
    if (!name) throw new Error("運行名を空にすることはできません");
    operation.name = name;
  }
  if (payload.operationNumber !== undefined) {
    operation.operationNumber = payload.operationNumber.trim() || undefined;
  }
  if (payload.description !== undefined) {
    operation.description = payload.description.trim() || undefined;
  }
  if (payload.calendar !== undefined) {
    validateServiceCalendar(payload.calendar);
    operation.calendar = structuredClone(payload.calendar);
  }
  if (payload.lineAssignments !== undefined) {
    validateOperationLineAssignments(payload.lineAssignments, state.lines, state.serviceSystems);
    operation.serviceSystemId = importMembership(state, payload.lineAssignments);
  }

  if (payload.serviceSystemId !== undefined) {
    validateOperationSystem(state, payload.serviceSystemId ?? undefined);
    operation.serviceSystemId = payload.serviceSystemId ?? undefined;
  }

  if (payload.markReviewed === true) {
    validatePlannedStops(operation.stops);
    operation.requiresReview = false;
    operation.status = operation.stops.length ? "active" : "invalid";
  }

  operation.updatedAtGameTimeMs = state.clock.currentTimeMs;
  return { state, operation };
}

export function assignOperationClassification(
  state: MapState,
  payload: {
    operationId: string;
    lineId: string;
    serviceSystemId?: string;
  }
): { state: MapState; operation: Operation } {
  const operation = state.operations[payload.operationId];
  if (!operation) {
    throw new Error(`ERR_OPERATION_NOT_FOUND: 指定された運行 (${payload.operationId}) が存在しません`);
  }
  operation.serviceSystemId = importMembership(state, [{ lineId: payload.lineId, serviceSystemId: payload.serviceSystemId }]);
  operation.updatedAtGameTimeMs = state.clock.currentTimeMs;
  return { state, operation };
}

export function unassignOperationClassification(
  state: MapState,
  payload: {
    operationId: string;
    lineId: string;
  }
): { state: MapState; operation: Operation } {
  const operation = state.operations[payload.operationId];
  if (!operation) {
    throw new Error(`ERR_OPERATION_NOT_FOUND: 指定された運行 (${payload.operationId}) が存在しません`);
  }
  if (operation.serviceSystemId && state.serviceSystems[operation.serviceSystemId]?.lineIds.includes(payload.lineId)) operation.serviceSystemId = undefined;
  operation.updatedAtGameTimeMs = state.clock.currentTimeMs;
  return { state, operation };
}

export function deleteOperation(state: MapState, operationId: string): { state: MapState } {
  const operation = state.operations[operationId];
  if (!operation) {
    throw new Error(`ERR_OPERATION_NOT_FOUND: 指定された運行 (${operationId}) が存在しません`);
  }

  if (Object.values(state.operationExecutions).some(e => e.operationId === operationId)) {
    throw new Error("ERR_REFERENCED_BY_EXECUTION: 運行実行から参照されている運行は削除できません");
  }
  // Check if any VehicleDuty references this operation
  const referencingDuties = Object.values(state.vehicleDuties || {}).filter((duty) =>
    duty.assignments?.some((a) => a.operationId === operationId)
  );
  if (referencingDuties.length > 0) {
    const dutyNames = referencingDuties.map((d) => `「${d.name}」`).join(", ");
    throw new Error(`ERR_REFERENCED_BY_DUTY: 運行「${operation.name}」は運用 ${dutyNames} から参照されているため削除できません`);
  }

  delete state.operations[operationId];
  return { state };
}

export function duplicateOperation(
  state: MapState,
  payload: {
    sourceOperationId: string;
    name?: string;
    timeShiftMinutes?: number;
  }
): { state: MapState; operation: Operation } {
  const source = state.operations[payload.sourceOperationId];
  if (!source) {
    throw new Error(`ERR_OPERATION_NOT_FOUND: 複製元の運行 (${payload.sourceOperationId}) が存在しません`);
  }

  const shiftMinutes = payload.timeShiftMinutes ?? 60;
  if (source.parts) {
    if (shiftMinutes !== 0) throw new Error("参照区間の時刻は基準運行で定義されています。時刻シフト0で複製し、基準運行を選び直してください");
    const id = `op-${state.nextOperationId++}`;
    const operation = { ...structuredClone(source), id, name: payload.name?.trim() || `${source.name} (複製)` };
    state.operations[id] = operation;
    return { state, operation };
  }
  const shiftSeconds = shiftMinutes * 60;

  const shiftedStopTimes: OperationStopTime[] = source.stops.map((st) => {
    const shiftTime = (timeStr?: string, dayOffset = 0): { timeStr?: string; dayOffset: number } => {
      if (!timeStr) return { dayOffset };
      const totalSec = getAbsoluteTimeSeconds(timeStr, dayOffset) + shiftSeconds;
      const newDayOffset = Math.floor(totalSec / 86400);
      const remSec = totalSec % 86400;
      const h = String(Math.floor(remSec / 3600)).padStart(2, "0");
      const m = String(Math.floor((remSec % 3600) / 60)).padStart(2, "0");
      const s = String(remSec % 60).padStart(2, "0");
      return { timeStr: `${h}:${m}:${s}`, dayOffset: newDayOffset };
    };

    const arr = shiftTime(st.arrivalTime, st.dayOffset);
    const dep = shiftTime(st.departureTime, st.dayOffset);
    const effDayOffset = dep.timeStr ? dep.dayOffset : arr.dayOffset;

    return {
      routeStopId: st.id,
      arrivalTime: arr.timeStr,
      departureTime: dep.timeStr,
      dayOffset: effDayOffset,
    };
  });

  const name = payload.name?.trim() || `${source.name} (複製)`;

  return createOperation(state, {
    name,
    routeId: source.id,
    calendar: structuredClone(source.calendar),
    stopTimes: shiftedStopTimes,
    serviceSystemId: source.serviceSystemId,
    description: source.description,
  });
}
