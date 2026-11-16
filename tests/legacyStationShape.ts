/**
 * 旧版の保存形式を作るための補助。停車区間（v19）を、v18以前の
 * 所有区間 ranges と停車可能区間 stopPoints の形へ戻す。
 * 座標は直線・y=0のテスト用地図を前提に距離から作る。
 */
export function toLegacyStationShape(state: any): void {
  toLegacyOperationShape(state);
  for (const route of Object.values<any>(state.operations ?? {})) for (const stop of route.stops ?? []) {
    const station = state.stations.find((s: any) => s.sections?.some((section: any) => section.id === stop.sectionId));
    const section = station?.sections.find((s: any) => s.id === stop.sectionId);
    if (section) Object.assign(stop, { stationId: station.id, trackId: section.trackId, distanceM: (section.startM + section.endM) / 2 });
  }
  for (const station of state.stations) {
    const sections = station.sections ?? [];
    station.ranges = sections.map((section: any) => ({ trackId: section.trackId, startM: section.startM, endM: section.endM }));
    station.stopPoints = sections.map((section: any, index: number) => ({
      id: `${station.id}-sp-${index + 1}`,
      trackId: section.trackId,
      startDistanceM: section.startM,
      endDistanceM: section.endM,
      startPosition: { x: section.startM, y: 0 },
      endPosition: { x: section.endM, y: 0 },
      direction: "both",
    }));
    delete station.sections;
  }
}

/** Reconstruct actual v21 storage when testing migrations from older versions. */
export function toLegacyOperationShape(state: any): void {
  toLegacyMembershipShape(state);
  if (state.routes) return;
  state.routes = {};
  state.nextRouteId = state.nextOperationId;
  for (const op of Object.values<any>(state.operations)) {
    state.routes[op.id] = {
      id: op.id, name: op.name, directionName: op.directionName,
      stops: op.stops.map((s: any) => {
        const { arrivalTime, departureTime, dayOffset, ...stop } = s;
        return stop;
      }),
      legs: structuredClone(op.legs), status: op.status,
      lengthM: op.lengthM, totalDistanceM: op.totalDistanceM,
    };
    op.stopTimes = op.stops.some((s: any) => s.arrivalTime || s.departureTime)
      ? op.stops.map((s: any) => ({ routeStopId: s.id, arrivalTime: s.arrivalTime, departureTime: s.departureTime, dayOffset: s.dayOffset ?? 0 })) : [];
    op.routeId = op.stops.length ? op.id : undefined;
    delete op.stops; delete op.legs; delete op.directionName;
    delete op.status; delete op.lengthM; delete op.totalDistanceM;
  }
  for (const train of state.operatingTrains) { train.routeId = train.operationId; delete train.operationId; }
}

export function toLegacyMembershipShape(state: any): void {
  for (const op of Object.values<any>(state.operations)) {
    if (op.serviceSystemId) {
      const sys = state.serviceSystems[op.serviceSystemId];
      op.lineAssignments = (sys.lineIds ?? [sys.lineId]).map((lineId: string) => ({ lineId, serviceSystemId: sys.id }));
    }
    delete op.serviceSystemId;
  }
  for (const sys of Object.values<any>(state.serviceSystems)) {
    if (sys.lineIds) { sys.lineId = sys.lineIds[0]; delete sys.lineIds; }
  }
}
