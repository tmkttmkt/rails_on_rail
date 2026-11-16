import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { analyzeLine, sampleTrack } from "../src/simulation/geometry";
import { findStationRoute } from "../src/simulation/operations";

const run = (state: MapState, command: MapCommand) => executeCommand(state, command).state;
const lengthOf = (state: MapState, id: string) => analyzeLine(sampleTrack(state.tracks.find((t) => t.id === id)!)).lengthM;

/** 1000 mの本線1本。 */
function line() {
  return run(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] });
}

describe("線路の分割", () => {
  it("形状を変えずに2本へ分け、切り口へ継目を作る", () => {
    let state = line();
    const before = sampleTrack(state.tracks[0]);
    state = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    expect(state.tracks.map((t) => t.id)).toEqual(["track-1", "track-2"]);
    expect(lengthOf(state, "track-1")).toBeCloseTo(400, 6);
    expect(lengthOf(state, "track-2")).toBeCloseTo(600, 6);
    // 端点は元の線形のまま。
    expect(sampleTrack(state.tracks[0])[0]).toEqual(before[0]);
    expect(sampleTrack(state.tracks[1]).at(-1)).toEqual(before.at(-1));
    const joint = state.junctions.find((j) => j.kind === "joint")!;
    expect(joint.position).toMatchObject({ x: 400, y: 0 });
    expect(joint.ports.map((p) => [p.trackId, p.location])).toEqual([["track-1", "end"], ["track-2", "start"]]);
    expect(state.tracks[0].endConnection).toMatchObject({ trackId: "track-2", junctionId: joint.id });
    expect(state.tracks[1].startConnection).toMatchObject({ trackId: "track-1", junctionId: joint.id });
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("分割しても両端の駅は行き来できる", () => {
    let state = line();
    for (const [name, x] of [["A", 50], ["B", 800]] as const) {
      state = run(state, { type: "station.createRange", name, trackId: "track-1", startPosition: { x, y: 0 }, endPosition: { x: x + 100, y: 0 } });
    }
    const [a, b] = state.stations.map((s) => s.id);
    const before = findStationRoute(state, a, b).reduce((sum, t) => sum + Math.abs(t.toDistanceM - t.fromDistanceM), 0);
    state = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    const after = findStationRoute(state, a, b);
    expect(after.map((t) => t.trackId)).toEqual(["track-1", "track-2"]);
    expect(after.reduce((sum, t) => sum + Math.abs(t.toDistanceM - t.fromDistanceM), 0)).toBeCloseTo(before, 6);
  });

  it("停車区間と接続点の距離を分割後の線路へ読み替える", () => {
    let state = line();
    state = run(state, { type: "turnout.create", trackId: "track-1", position: { x: 700, y: 0 }, typeId: "turnout-no12", side: "left" });
    state = run(state, { type: "station.createRange", name: "先", trackId: "track-1", startPosition: { x: 100, y: 0 }, endPosition: { x: 200, y: 0 } });
    state = run(state, { type: "station.createRange", name: "後", trackId: "track-1", startPosition: { x: 500, y: 0 }, endPosition: { x: 600, y: 0 } });
    state = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    const section = (name: string) => state.stations.find((s) => s.name === name)!.sections[0];
    expect(section("先")).toMatchObject({ trackId: "track-1", startM: 100, endM: 200 });
    // 分岐側のスタブが track-2 なので、分割でできる尾側は track-3 になる。
    expect(section("後")).toMatchObject({ trackId: "track-3", startM: 100, endM: 200 });
    const turnout = state.junctions.find((j) => j.kind === "turnout")!;
    const port = turnout.ports.find((p) => p.location === "interior")!;
    expect(port).toMatchObject({ trackId: "track-3", distanceM: 300 });
    expect(turnout.kind === "turnout" && turnout.throughTrackId).toBe("track-3");
  });

  it("分割位置をまたぐ停車区間は線路ごとに分け、元のIDを手前へ残す", () => {
    let state = line();
    state = run(state, { type: "station.createRange", name: "またぎ", trackId: "track-1", startPosition: { x: 300, y: 0 }, endPosition: { x: 600, y: 0 } });
    const sectionId = state.stations[0].sections[0].id;
    state = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    const sections = state.stations[0].sections;
    expect(sections).toHaveLength(2);
    expect(sections[0]).toMatchObject({ id: sectionId, trackId: "track-1", startM: 300, endM: 400 });
    expect(sections[1]).toMatchObject({ trackId: "track-2", startM: 0, endM: 200 });
    expect(sections[1].id).not.toBe(sectionId);
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("配置車両は分割後の線路の距離で保ち、またぐ場合は拒否する", () => {
    let state = line();
    state = run(state, { type: "station.createRange", name: "留置", trackId: "track-1", startPosition: { x: 500, y: 0 }, endPosition: { x: 800, y: 0 } });
    state = run(state, { type: "station.setRole", stationId: state.stations[0].id, role: "stabling" });
    state = run(state, { type: "fleet.formation-template.acquire", templateId: "test-single-locomotive" });
    state = run(state, { type: "fleet.formation.place", formationId: state.fleet.formations[0].id, stationId: state.stations[0].id, trackId: "track-1", distanceM: 600 });
    const placement = state.vehiclePlacements[0];
    const occupiedLength = placement.occupiedEndDistanceM - placement.occupiedStartDistanceM;
    // 車両の上で切ろうとすると拒否する。
    expect(() => run(state, { type: "track.split", trackId: "track-1", distanceM: placement.centerDistanceM })).toThrow("またいでいます");
    const split = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    const moved = split.vehiclePlacements[0];
    expect(moved.trackId).toBe("track-2");
    expect(moved.centerDistanceM).toBeCloseTo(placement.centerDistanceM - 400, 6);
    expect(moved.occupiedEndDistanceM - moved.occupiedStartDistanceM).toBeCloseTo(occupiedLength, 6);
  });

  it("両端に寄りすぎた位置と、存在しない線路を拒否する", () => {
    const state = line();
    for (const distanceM of [0, 0.5, 1000, 1200, NaN]) {
      expect(() => run(state, { type: "track.split", trackId: "track-1", distanceM })).toThrow("分割位置");
    }
    expect(() => run(state, { type: "track.split", trackId: "track-9", distanceM: 100 })).toThrow("線路が存在しません");
  });

  it("停止位置ルールのある停車区間の上では分割しない", () => {
    let state = line();
    state = run(state, { type: "station.createRange", name: "ルール付き", trackId: "track-1", startPosition: { x: 300, y: 0 }, endPosition: { x: 600, y: 0 } });
    const sectionId = state.stations[0].sections[0].id;
    state = run(state, { type: "station.section.setStopRules", sectionId, rules: [{ direction: "forward", anchor: "center", offsetM: 150 }] });
    const before = structuredClone(state);
    expect(() => run(state, { type: "track.split", trackId: "track-1", distanceM: 400 })).toThrow("停止位置ルール");
    expect(state).toEqual(before);
    // ルールの外で切るのは通る。
    expect(() => run(state, { type: "track.split", trackId: "track-1", distanceM: 800 })).not.toThrow();
  });

  it("線路群へ入っていれば分割後の線路も同じ群に入る", () => {
    let state = line();
    state = run(state, { type: "track.create", geometry: "straight", points: [{ x: 0, y: 5 }, { x: 1000, y: 5 }] });
    state = run(state, { type: "trackGroup.create", trackIds: ["track-1", "track-2"] });
    state = run(state, { type: "track.split", trackId: "track-1", distanceM: 400 });
    expect(state.trackGroups[0].trackIds).toEqual(["track-1", "track-3", "track-2"]);
  });
});
