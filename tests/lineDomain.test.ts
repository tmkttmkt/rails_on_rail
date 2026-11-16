import { resolveStop } from "../src/simulation/stopPosition";
import { describe, expect, it } from "vitest";
import { executeCommand } from "../src/simulation/commands";
import { inspectOperationRoute, inspectTrainRun } from "../src/simulation/routeInspection";
import { createInitialState } from "../src/simulation/model";
import {
  getEligibleRoutesForPlacement,
  getIneligibleRouteReasons,
  getLines,
  getServiceSystemsByLine,
} from "../src/simulation/selectors";

/** 直線3本（track-1: 0-200、track-2: 200-400、track-3: 400-600）とA・B・C駅。 */
function setupTestNetwork() {
  let state = executeCommand(createInitialState(), {
    type: "track.create",
    geometry: "straight",
    points: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ],
  }).state;

  state = executeCommand(state, {
    type: "track.create",
    geometry: "straight",
    startConnectionTrackId: "track-1",
    points: [
      { x: 200, y: 0 },
      { x: 400, y: 0 },
    ],
  }).state;

  state = executeCommand(state, {
    type: "track.create",
    geometry: "straight",
    startConnectionTrackId: "track-2",
    points: [
      { x: 400, y: 0 },
      { x: 600, y: 0 },
    ],
  }).state;

  state = executeCommand(state, {
    type: "station.createRange",
    name: "A駅",
    trackId: "track-1",
    startPosition: { x: 20, y: 0 },
    endPosition: { x: 80, y: 0 },
  }).state;

  state = executeCommand(state, {
    type: "station.createRange",
    name: "B駅",
    trackId: "track-2",
    startPosition: { x: 220, y: 0 },
    endPosition: { x: 280, y: 0 },
  }).state;

  state = executeCommand(state, {
    type: "station.createRange",
    name: "C駅",
    trackId: "track-3",
    startPosition: { x: 420, y: 0 },
    endPosition: { x: 480, y: 0 },
  }).state;

  return state;
}

/** 路線「本線」と所属系統「各駅停車」を置く。 */
function setupLineAndSystem(state: ReturnType<typeof setupTestNetwork>) {
  let next = executeCommand(state, {
    type: "line.create",
    payload: { id: "line-main", name: "本線", code: "MN", color: "#FF0000" },
  }).state;

  next = executeCommand(next, {
    type: "serviceSystem.create",
    payload: { id: "sys-local", lineId: "line-main", name: "各駅停車", shortName: "各停" },
  }).state;

  return next;
}

/** A駅→B駅の経路を作る。 */
function createRouteAB(state: ReturnType<typeof setupTestNetwork>) {
  return executeCommand(state, {
    type: "route.create",
    payload: {
      id: "route-ab",
      name: "A-B各停",
      stops: [
        { stationId: "station-1", trackId: "track-1" },
        { stationId: "station-2", trackId: "track-2" },
      ],
    },
  }).state;
}

/** 機関車1両を取得してA駅へ配置する。 */
function placeLocomotiveAtA(state: ReturnType<typeof setupTestNetwork>) {
  let next = executeCommand(state, {
    type: "fleet.formation-template.acquire",
    templateId: "test-single-locomotive",
    name: "101編成",
  }).state;
  const formationId = next.fleet.formations.at(-1)!.id;

  next = executeCommand(next, {
    type: "fleet.formation.place",
    formationId,
    stationId: "station-1",
    trackId: "track-1",
    distanceM: 50,
    orientation: "forward",
  }).state;

  return { state: next, formationId };
}

describe("路線・運行系統・経路・運行実行 ドメインテスト", () => {
  it("PT-DOM-01: 路線が所属系統を束ねる", () => {
    const state = setupLineAndSystem(setupTestNetwork());

    const lines = getLines(state);
    expect(lines).toHaveLength(1);
    const mainLine = lines.find((l) => l.id === "line-main");
    expect(mainLine?.name).toBe("本線");
    expect(mainLine?.serviceSystemIds).toContain("sys-local");

    const systems = getServiceSystemsByLine(state, "line-main");
    expect(systems).toHaveLength(1);
    expect(systems[0].name).toBe("各駅停車");
  });

  it("PT-PAT-01: 経路探索が停車線路と接線連続性をたどる", () => {
    let state = setupLineAndSystem(setupTestNetwork());

    // A駅 -> C駅。間のB駅は通らず、track-2 を走り抜ける。
    state = executeCommand(state, {
      type: "route.create",
      payload: {
        id: "route-ac",
        name: "A-C各停経路",
        stops: [
          { stationId: "station-1", trackId: "track-1" },
          { stationId: "station-3", trackId: "track-3" },
        ],
      },
    }).state;

    const route = state.operations["route-ac"];
    expect(route).toBeDefined();
    expect(route.stops.map((stop) => resolveStop(state, stop).stationId)).toEqual(["station-1", "station-3"]);
    expect(route.legs).toHaveLength(1);
    expect(route.legs[0].tracks.map((t) => t.trackId)).toEqual(["track-1", "track-2", "track-3"]);
  });

  it("PT-RUN-01: 予約した運行実行が同じIDのまま運行・完了へ進む", () => {
    let state = createRouteAB(setupLineAndSystem(setupTestNetwork()));
    const placed = placeLocomotiveAtA(state);
    state = placed.state;

    const futureTime = state.clock.currentTimeMs + 60_000;
    state = executeCommand(state, {
      type: "fleet.dispatch.reserve",
      formationId: placed.formationId,
      routeId: "route-ab",
      departureTimeMs: futureTime,
      requestedSpeedKph: 72,
    }).state;

    const executionId = Object.keys(state.operationExecutions)[0];
    expect(state.operationExecutions[executionId].status).toBe("reserved");

    // 60秒進めると同じIDのまま運行中へ移る。
    state = executeCommand(state, { type: "simulation.tick", elapsedSeconds: 60 }).state;
    expect(state.operationExecutions[executionId].status).toBe("operating");
    expect(state.operationExecutions[executionId].operatingTrainId).toBeDefined();

    // さらに進めると完了する。
    state = executeCommand(state, { type: "simulation.tick", elapsedSeconds: 60 }).state;
    expect(state.operationExecutions[executionId].status).toBe("completed");
  });

  it("PT-GRD-01 & PT-GRD-02: 経路から参照されている駅と線路は撤去できない", () => {
    const state = createRouteAB(setupLineAndSystem(setupTestNetwork()));

    expect(() =>
      executeCommand(state, { type: "station.delete", stationId: "station-1" })
    ).toThrow("ERR_REFERENCED_BY_ROUTE");

    expect(() =>
      executeCommand(state, { type: "track.delete", trackId: "track-1" })
    ).toThrow("ERR_TRACK_REFERENCED");
  });

  it("PT-GRD-03: 予約中の運行がある路線と系統は削除できない", () => {
    let state = createRouteAB(setupLineAndSystem(setupTestNetwork()));
    const placed = placeLocomotiveAtA(state);
    state = placed.state;

    // 路線・系統への所属を明示した運行を作り、その実行を予約する。
    const routeStops = state.operations["route-ab"].stops;
    state = executeCommand(state, {
      type: "operation.create",
      payload: {
        id: "op-ab",
        name: "A-B運行",
        routeId: "route-ab",
        calendar: { weekdays: [0, 1, 2, 3, 4, 5, 6] },
        stopTimes: [
          { routeStopId: routeStops[0].id, departureTime: "06:01:00", dayOffset: 0 },
          { routeStopId: routeStops[1].id, arrivalTime: "06:10:00", dayOffset: 0 },
        ],
        lineAssignments: [{ lineId: "line-main", serviceSystemId: "sys-local" }],
      },
    }).state;

    state = executeCommand(state, {
      type: "execution.reserve",
      payload: {
        operationId: "op-ab",
        serviceDate: "1900-01-01",
        formationId: placed.formationId,
        scheduledDepartureTimeMs: state.clock.currentTimeMs + 60_000,
        requestedSpeedKph: 80,
      },
    }).state;

    expect(Object.values(state.operationExecutions)[0].status).toBe("reserved");

    expect(() =>
      executeCommand(state, { type: "line.delete", payload: { id: "line-main" } })
    ).toThrow("ERR_REFERENCED_BY_ACTIVE_RUN");

    expect(() =>
      executeCommand(state, { type: "serviceSystem.delete", payload: { id: "sys-local" } })
    ).toThrow("ERR_REFERENCED_BY_ACTIVE_RUN");
  });

  it("PT-AI-01 & PT-AI-02: 発車前検査が経路と列車の成立を判定する", () => {
    let state = setupLineAndSystem(setupTestNetwork());

    const routeInspect = inspectOperationRoute(state, {
      serviceSystemId: "sys-local",
      stops: [
        { stationId: "station-1", trackId: "track-1" },
        { stationId: "station-2", trackId: "track-2" },
      ],
    });
    expect(routeInspect.valid).toBe(true);
    expect(routeInspect.summary?.tangentValid).toBe(true);

    state = createRouteAB(state);
    const placed = placeLocomotiveAtA(state);

    const runInspect = inspectTrainRun(placed.state, {
      routeId: "route-ab",
      formationId: placed.formationId,
    });
    expect(runInspect.valid).toBe(true);
    expect(runInspect.eligibility.stationMatched).toBe(true);
    expect(runInspect.eligibility.orientationMatched).toBe(true);
  });

  it("PT-UI-01: 配置駅が始発でない経路は不適合として理由が出る", () => {
    let state = createRouteAB(setupLineAndSystem(setupTestNetwork()));

    state = executeCommand(state, {
      type: "fleet.formation-template.acquire",
      templateId: "test-single-locomotive",
      name: "101編成",
    }).state;
    const formationId = state.fleet.formations.at(-1)!.id;

    // 経路の始発はA駅。B駅へ置くと不適合になる。
    state = executeCommand(state, {
      type: "fleet.formation.place",
      formationId,
      stationId: "station-2",
      trackId: "track-2",
      distanceM: 50,
      orientation: "forward",
    }).state;

    const eligible = getEligibleRoutesForPlacement(state, formationId);
    expect(eligible).toHaveLength(0);

    const reasons = getIneligibleRouteReasons(state, formationId, "route-ab");
    expect(reasons.some((r) => r.includes("配置駅と経路始発駅"))).toBe(true);
  });
});
