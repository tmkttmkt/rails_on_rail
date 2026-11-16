import { describe, expect, it } from "vitest";
import { createInitialState, type MapState } from "../src/simulation/model";
import { executeCommand } from "../src/simulation/commands";
import { parseMapState } from "../src/simulation/persistence";

/**
 * 経路の正本は state.operations である。
 * v17以前は旧世代の別名 operationRoutes を権威にしている箇所があり、
 * 別名が移行で消えたセーブでは「経路が1本もない」と誤判定して
 * 運行中の列車まで消していた。その再発を防ぐ。
 */
function setupDispatchedState(): { state: MapState; routeTrackId: string; spareTrackId: string } {
  let state = createInitialState();

  state = executeCommand(state, {
    type: "track.create",
    geometry: "straight",
    points: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
  }).state;
  const routeTrackId = state.tracks[0].id;

  state = executeCommand(state, {
    type: "track.create",
    geometry: "straight",
    points: [{ x: 0, y: 500 }, { x: 200, y: 500 }],
  }).state;
  const spareTrackId = state.tracks[1].id;

  state = executeCommand(state, {
    type: "station.createRange",
    name: "東京駅",
    trackId: routeTrackId,
    startPosition: { x: 0, y: 0 },
    endPosition: { x: 50, y: 0 },
  }).state;
  state = executeCommand(state, {
    type: "station.createRange",
    name: "品川駅",
    trackId: routeTrackId,
    startPosition: { x: 150, y: 0 },
    endPosition: { x: 200, y: 0 },
  }).state;
  const [station1, station2] = state.stations;

  state = executeCommand(state, {
    type: "route.create",
    name: "東京→品川",
    stationIds: [station1.id, station2.id],
  }).state;

  state = executeCommand(state, {
    type: "fleet.formation-template.acquire",
    templateId: "test-passenger-3car",
    name: "テスト編成A",
  }).state;
  const formationId = state.fleet.formations[0].id;

  state = executeCommand(state, {
    type: "fleet.formation.place",
    formationId,
    stationId: station1.id,
    trackId: routeTrackId,
    distanceM: 25,
    orientation: "forward",
  }).state;

  state = executeCommand(state, {
    type: "fleet.dispatch.reserve",
    formationId,
    routeId: Object.keys(state.operations)[0],
    departureTimeMs: state.clock.currentTimeMs,
    requestedSpeedKph: 80,
  }).state;

  expect(state.operatingTrains).toHaveLength(1);
  return { state, routeTrackId, spareTrackId };
}

describe("経路の整合性回復", () => {
  it("無関係な線路を撤去しても、経路と運行中の列車は残る", () => {
    const { state, spareTrackId } = setupDispatchedState();

    const next = executeCommand(state, { type: "track.delete", trackId: spareTrackId }).state;

    expect(Object.keys(next.operations)).toHaveLength(1);
    expect(next.operatingTrains).toHaveLength(1);
  });

  it("停車駅を失った経路とその列車は片付けられる", () => {
    const { state, spareTrackId } = setupDispatchedState();
    // 経路が使う線路は削除ガードで守られているため、整合性の回復が働くのは
    // 停車場側が先に失われた場合である。その状態を作って掃除を走らせる。
    const broken = structuredClone(state);
    broken.stations = broken.stations.slice(0, 1);

    const next = executeCommand(broken, { type: "track.delete", trackId: spareTrackId }).state;

    expect(Object.values(next.operations)[0]).toMatchObject({ stops: [], legs: [], status: "invalid", requiresReview: true });
    expect(Object.values(next.operationExecutions)[0].status).toBe("failed");
    expect(next.operatingTrains).toHaveLength(0);
  });

  it("旧世代の別名を持つv17のセーブを読み込むと、別名は落ちてv18になる", () => {
    // v17の保存は別名と採番を抱えていた。読み込み時に落ちることを確かめる。
    const legacy = {
      ...structuredClone(createInitialState()),
      version: 17,
      operationRoutes: {},
      servicePatterns: {},
      stopPatterns: {},
      trainRuns: {},
      nextOperationRouteId: 1,
      nextServicePatternId: 1,
      nextStopPatternId: 1,
      nextTrainRunId: 1,
    };

    const loaded = parseMapState(JSON.stringify(legacy)) as unknown as Record<string, unknown>;

    expect(loaded.version).toBe(25);
    for (const key of ["operationRoutes", "servicePatterns", "stopPatterns", "trainRuns",
      "nextOperationRouteId", "nextServicePatternId", "nextStopPatternId", "nextTrainRunId"]) {
      expect(loaded[key]).toBeUndefined();
    }
  });
});
