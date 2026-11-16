import type { MapState } from "./model";

export function assertStationCanBeDeleted(state: MapState, stationId: string): void {
  const station = state.stations.find((s) => s.id === stationId);
  const stationName = station?.name || stationId;

  // Check Routes
  for (const route of Object.values(state.operations || {})) {
    if (route.stops?.some((stop) => station?.sections.some((section) => section.id === stop.sectionId))) {
      throw new Error(
        `ERR_REFERENCED_BY_ROUTE: 駅「${stationName}」は経路「${route.name}」から参照されているため削除できません。先に経路を削除してください。`
      );
    }
  }
}
export function assertTrackCanBeDeletedOrShortened(state: MapState, trackId: string, _newLengthM?: number): void {
  // Check Routes stops and legs
  for (const route of Object.values(state.operations || {})) {
    if (route.stops?.some((stop) => state.stations.some((s) => s.sections.some((section) => section.id === stop.sectionId && section.trackId === trackId)))) {
      throw new Error(`ERR_TRACK_REFERENCED: 線路 ${trackId} は経路「${route.name}」の停車線路に含まれているため削除・短縮できません。`);
    }
    for (const leg of route.legs || []) {
      if (leg.tracks?.some((tr) => tr.trackId === trackId)) {
        throw new Error(`ERR_TRACK_REFERENCED: 線路 ${trackId} は経路「${route.name}」の走行区間に含まれているため削除・短縮できません。`);
      }
    }
  }

  // Check OperatingTrains
  for (const train of state.operatingTrains || []) {
    if (train.state !== "completed") {
      const route = state.operations?.[train.operationId];
      if (route) {
        const currentLeg = route.legs?.[train.legIndex];
        const currentTrack = currentLeg?.tracks?.[train.traversalIndex];
        if (currentTrack && currentTrack.trackId === trackId) {
          throw new Error(`ERR_TRACK_REFERENCED: 線路 ${trackId} は運行中列車「${train.name}」が走行中のため削除・短縮できません。`);
        }
      }
    }
  }
}

export function assertJunctionCanBeDeleted(state: MapState, junctionId: string): void {
  for (const route of Object.values(state.operations || {})) {
    for (const leg of route.legs || []) {
      if (leg.junctionIds?.includes(junctionId)) {
        throw new Error(`ERR_JUNCTION_REFERENCED: 接続点 ${junctionId} は経路「${route.name}」の走行区間から参照されているため削除できません。`);
      }
    }
  }
}

export function assertLineCanBeDeleted(state: MapState, lineId: string): void {
  const line = state.lines?.[lineId];
  if (!line) return;

  // Active execution / train run protection
  for (const exec of Object.values(state.operationExecutions || {})) {
    if (exec.status === "reserved" || exec.status === "operating") {
      const op = state.operations[exec.operationId];
      if (op?.serviceSystemId && state.serviceSystems[op.serviceSystemId]?.lineIds.includes(lineId)) {
        throw new Error(`ERR_REFERENCED_BY_ACTIVE_RUN: 路線「${line.name}」は予約中・運行中の列車実行「${exec.id}」から参照されているため削除できません。`);
      }
    }
  }

  const childSystems = Object.values(state.serviceSystems || {}).filter((s) => s.lineIds.includes(lineId));
  if (childSystems.length > 0) {
    throw new Error(`ERR_LINE_HAS_CHILD_SYSTEMS: 路線「${line.name}」には所属系統が存在するため削除できません。`);
  }

  for (const op of Object.values(state.operations || {})) {
    if (op.serviceSystemId && state.serviceSystems[op.serviceSystemId]?.lineIds.includes(lineId)) {
      throw new Error(`ERR_REFERENCED_BY_OPERATION: 路線「${line.name}」は運行「${op.name}」から参照されているため削除できません。`);
    }
  }
}

export function assertServiceSystemCanBeDeleted(state: MapState, serviceSystemId: string): void {
  if (Object.values(state.serviceSystems).some(s => s.legacyConditionSystemIds?.includes(serviceSystemId))) throw new Error("移行した系統の停止位置条件として参照されているため削除できません");
  const sys = state.serviceSystems?.[serviceSystemId];
  if (state.stations.some((s) => s.sections.some((section) => section.stopRules?.some((r) => r.serviceSystemId === serviceSystemId)))) throw new Error("停止位置ルールが参照する運行系統は削除できません");

  // Active execution / train run protection
  for (const exec of Object.values(state.operationExecutions || {})) {
    if (exec.status === "reserved" || exec.status === "operating") {
      const op = state.operations[exec.operationId];
      if (op?.serviceSystemId === serviceSystemId) {
        throw new Error(`ERR_REFERENCED_BY_ACTIVE_RUN: 系統「${sys?.name || serviceSystemId}」は予約中・運行中の列車実行「${exec.id}」から参照されているため削除できません。`);
      }
    }
  }

  for (const op of Object.values(state.operations || {})) {
    if (op.serviceSystemId === serviceSystemId) {
      throw new Error(`ERR_REFERENCED_BY_OPERATION: 系統「${sys?.name || serviceSystemId}」は運行「${op.name}」から参照されているため削除できません。`);
    }
  }
}
