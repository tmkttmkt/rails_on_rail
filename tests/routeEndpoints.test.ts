import { describe, expect, it } from "vitest";
import { executeCommand } from "../src/simulation/commands";
import { createInitialState } from "../src/simulation/model";
import { findPhysicalRouteBetweenStops, buildOperationRoute } from "../src/simulation/pathfinding";
import { buildRouteStops } from "../src/simulation/routeDomain";
import { autoOperationName, resolveAppendedStop, stopSectionCandidates } from "../src/ui/uiHelpers";

function parallelPlatforms() {
  let state = createInitialState();
  for (const y of [0, 10]) state = executeCommand(state, {
    type: "track.create", geometry: "straight", points: [{ x: 0, y }, { x: 1000, y }],
  }).state;
  for (const [name, x] of [["A", 100], ["B", 800]] as const) state = executeCommand(state, {
    type: "station.createRange", name, trackId: "track-1", startPosition: { x, y: 0 }, endPosition: { x: x + 100, y: 0 },
  }).state;
  for (const station of state.stations) station.sections.push({ ...station.sections[0], id: `${station.id}-second`, trackId: "track-2" });
  return state;
}

describe("指定した停車線路と距離を使う経路", () => {
  for (const reverseBranch of [false, true]) it(`分岐での暗黙反転を拒否し、正しい向きは通す（分岐線の定義反転=${reverseBranch}）`, () => {
    let state = createInitialState();
    state = executeCommand(state, { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] }).state;
    const branchPoints = [{ x: 500, y: 0 }, { x: 1000, y: 20 }];
    state = executeCommand(state, { type: "track.create", geometry: "straight", points: reverseBranch ? [...branchPoints].reverse() : branchPoints,
      ...(reverseBranch ? { endConnectionTrackId: "track-1" } : { startConnectionTrackId: "track-1" }) }).state;
    for (const [name, trackId, x, y] of [["本線右", "track-1", 800, 0], ["分岐線右", "track-2", 800, 12], ["本線左", "track-1", 100, 0]] as const) {
      state = executeCommand(state, { type: "station.createRange", name, trackId,
        startPosition: { x: x - 10, y }, endPosition: { x: x + 10, y } }).state;
    }
    // Both right-hand arms meet at the left-hand toe: they cannot directly turn into each other.
    expect(() => findPhysicalRouteBetweenStops(state, { stationId: "station-1", trackId: "track-1" }, { stationId: "station-2", trackId: "track-2" })).toThrow("進行方向");
    expect(() => findPhysicalRouteBetweenStops(state, { stationId: "station-2", trackId: "track-2" }, { stationId: "station-1", trackId: "track-1" })).toThrow("進行方向");
    const path = findPhysicalRouteBetweenStops(state, { stationId: "station-3", trackId: "track-1" }, { stationId: "station-2", trackId: "track-2" });
    expect(path.tracks.map((t) => t.trackId)).toEqual(["track-1", "track-2"]);
    expect(path.tracks[0].direction).toBe("forward");
    expect(path.tracks[1].direction).toBe(reverseBranch ? "reversed" : "forward");
    expect(findPhysicalRouteBetweenStops(state, { stationId: "station-2", trackId: "track-2" }, { stationId: "station-3", trackId: "track-1" }).tracks.at(-1)!.direction).toBe("reversed");
  });
  it("駅の先頭ホームより指定ホームを優先し、指定距離で始終する", () => {
    const state = parallelPlatforms();
    const path = findPhysicalRouteBetweenStops(state,
      { stationId: "station-1", trackId: "track-2", distanceM: 170 },
      { stationId: "station-2", trackId: "track-2", distanceM: 820 });
    expect(path.tracks).toEqual([{ trackId: "track-2", direction: "forward", startDistanceM: 170, endDistanceM: 820, lengthM: 650 }]);
    expect(path.totalDistanceM).toBe(650);
  });
  it("指定ホーム間が未接続なら別ホームへ逃げない", () => {
    const state = parallelPlatforms();
    expect(() => findPhysicalRouteBetweenStops(state,
      { stationId: "station-1", trackId: "track-1" }, { stationId: "station-2", trackId: "track-2" })).toThrow("到達できません");
  });
  it("逆方向と駅だけの従来指定も維持する", () => {
    const state = parallelPlatforms();
    const path = findPhysicalRouteBetweenStops(state,
      { stationId: "station-2", trackId: "track-2", distanceM: 820 },
      { stationId: "station-1", trackId: "track-2", distanceM: 170 });
    expect(path.tracks[0].direction).toBe("reversed");
    expect(findPhysicalRouteBetweenStops(state, { stationId: "station-1" }, { stationId: "station-2" }).totalDistanceM).toBe(700);
  });
  it("他ホームの停車区間IDや範囲外距離を拒否する", () => {
    const state = parallelPlatforms();
    const stops = [{ stationId: "station-1", trackId: "track-2", sectionId: state.stations[0].sections[0].id },
      { stationId: "station-2", trackId: "track-2" }];
    expect(() => buildRouteStops(state, stops)).toThrow("停車区間がありません");
    expect(() => buildOperationRoute(state, { name: "不一致", stops })).toThrow("停車区間がありません");
    expect(() => findPhysicalRouteBetweenStops(state,
      { stationId: "station-1", trackId: "track-2", distanceM: 500 }, { stationId: "station-2", trackId: "track-2" })).toThrow("範囲外");
  });
});
describe("停車地点を足すときの番線選び", () => {
  /** 繋がっていない並行2線。A・Bは両線にホームを持ち、Cは線路2だけにある。 */
  function twoLines() {
    let state = createInitialState();
    for (const y of [0, 10]) state = executeCommand(state, { type: "track.create", kind: "main", geometry: "straight", points: [{ x: 0, y }, { x: 1000, y }] }).state;
    for (const [name, x] of [["A", 100], ["B", 500]] as const) {
      state = executeCommand(state, { type: "station.createRange", name, trackId: "track-1", startPosition: { x, y: 0 }, endPosition: { x: x + 200, y: 0 } }).state;
      const station = state.stations.find((s) => s.name === name)!;
      state = executeCommand(state, { type: "station.section.add", stationId: station.id, ranges: [{ trackId: "track-2", startM: x, endM: x + 100 }] }).state;
    }
    state = executeCommand(state, { type: "station.createRange", name: "C", trackId: "track-2", startPosition: { x: 800, y: 10 }, endPosition: { x: 900, y: 10 } }).state;
    return state;
  }
  const byName = (state: ReturnType<typeof twoLines>, name: string) => state.stations.find((s) => s.name === name)!;

  it("候補は本線を先に、同じ種別なら長い区間を先に見る", () => {
    const state = twoLines();
    expect(stopSectionCandidates(state, byName(state, "A")).map((s) => s.trackId)).toEqual(["track-1", "track-2"]);
  });

  it("直前の地点から到達できる番線を選ぶ", () => {
    const state = twoLines();
    const chosen = resolveAppendedStop(state, [{ stationId: byName(state, "A").id, trackId: "track-2" }], byName(state, "B"))!;
    // 長い track-1 が候補の先頭だが、line 2 から繋がるのは track-2 である。
    expect(chosen.section.trackId).toBe("track-2");
    expect(chosen.previousSection).toBeUndefined();
  });

  it("どの番線も繋がらなければ直前の地点の番線を選び直す", () => {
    const state = twoLines();
    const chosen = resolveAppendedStop(state, [{ stationId: byName(state, "B").id, trackId: "track-1" }], byName(state, "C"))!;
    expect(chosen.section.trackId).toBe("track-2");
    expect(chosen.previousSection?.trackId).toBe("track-2");
  });

  it("手前の地点から到達できない選び直しはしない", () => {
    const state = twoLines();
    const stops = [{ stationId: byName(state, "A").id, trackId: "track-1" }, { stationId: byName(state, "B").id, trackId: "track-1" }];
    const chosen = resolveAppendedStop(state, stops, byName(state, "C"))!;
    // Bをtrack-2へ直すとAから繋がらなくなるため、候補の先頭を返して検査で理由を見せる。
    expect(chosen.previousSection).toBeUndefined();
    expect(chosen.section.trackId).toBe("track-2");
  });
});
describe("運行名の仮入力", () => {
  function twoStations() {
    let state = createInitialState();
    state = executeCommand(state, { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] }).state;
    for (const [name, x] of [["池袋", 100], ["森林公園", 700]] as const) state = executeCommand(state, {
      type: "station.createRange", name, trackId: "track-1", startPosition: { x, y: 0 }, endPosition: { x: x + 200, y: 0 },
    }).state;
    return state;
  }

  it("始発-終着をつなぎ、1駅ならその駅名、無ければ空", () => {
    const state = twoStations();
    const [first, last] = state.stations;
    expect(autoOperationName(state, [])).toBe("");
    expect(autoOperationName(state, [{ stationId: first.id }])).toBe("池袋");
    expect(autoOperationName(state, [{ stationId: first.id }, { stationId: last.id }])).toBe("池袋-森林公園");
    // 往復のように始終が同じなら駅名ひとつ。
    expect(autoOperationName(state, [{ stationId: first.id }, { stationId: last.id }, { stationId: first.id }])).toBe("池袋");
  });

  it("同じ名前の運行があれば番号を足し、自分自身は数えない", () => {
    let state = twoStations();
    const stops = state.stations.map((station) => ({ sectionId: station.sections[0].id }));
    state = executeCommand(state, { type: "route.create", payload: { id: "r1", name: "池袋-森林公園", stops } }).state;
    const draft = state.stations.map((station) => ({ stationId: station.id }));
    expect(autoOperationName(state, draft)).toBe("池袋-森林公園(2)");
    state = executeCommand(state, { type: "route.create", payload: { id: "r2", name: "池袋-森林公園(2)", stops } }).state;
    expect(autoOperationName(state, draft)).toBe("池袋-森林公園(3)");
    // 編集中の運行自身とは重複しない。
    expect(autoOperationName(state, draft, "r1")).toBe("池袋-森林公園");
  });
});
