import { describe, expect, it } from "vitest";
import { createInitialState } from "../src/simulation/model";
import { executeCommand } from "../src/simulation/commands";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";

function fixture() {
  let state = executeCommand(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] }).state;
  state = executeCommand(state, { type: "turnout.create", trackId: state.tracks[0].id, position: { x: 400, y: 0 }, typeId: "turnout-no12", side: "left" }).state;
  return state;
}

function legacyFixture() {
  const raw = JSON.parse(serializeMapState(fixture()));
  raw.version = 19;
  raw.turnouts = raw.junctions.map((j: any) => ({ id: "turnout-7", junctionId: j.id, typeId: j.typeId, throughTrackId: j.throughTrackId, divergingTrackId: j.divergingTrackId, side: j.side }));
  raw.nextTurnoutId = 8;
  raw.junctions = raw.junctions.map(({ id, position, ports }: any) => ({ id, position, ports }));
  return raw;
}

describe("接続点の種類", () => {
  it("分岐器情報を接続点へ保存し、接続点IDで撤去できる", () => {
    const state = fixture();
    const junction = state.junctions[0];
    expect(junction).toMatchObject({ kind: "turnout", typeId: "turnout-no12", side: "left" });
    expect(state).not.toHaveProperty("turnouts");
    expect(state).not.toHaveProperty("nextTurnoutId");
    expect(parseMapState(serializeMapState(state))).toEqual(state);
    const removed = executeCommand(state, { type: "turnout.delete", junctionId: junction.id }).state;
    expect(removed.junctions).toEqual([]);
    expect(parseMapState(serializeMapState(removed))).toEqual(removed);
  });

  it("v19の分岐器を統合し、既存の接続点IDと接続参照を保つ", () => {
    const raw = legacyFixture();
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated.version).toBe(25);
    expect(migrated.junctions[0]).toMatchObject({ id: raw.junctions[0].id, kind: "turnout", typeId: "turnout-no12", side: "left" });
    expect(migrated.tracks).toEqual(raw.tracks);
    expect(migrated).not.toHaveProperty("turnouts");
    expect(migrated).not.toHaveProperty("nextTurnoutId");
    expect(parseMapState(serializeMapState(migrated))).toEqual(migrated);
  });

  it("移行時の分岐器の参照切れと二重登録を拒否する", () => {
    const missing = legacyFixture();
    missing.turnouts[0].junctionId = "missing";
    expect(() => parseMapState(JSON.stringify(missing))).toThrow("接続点参照");
    const duplicate = legacyFixture();
    duplicate.turnouts.push({ ...duplicate.turnouts[0], id: "turnout-8" });
    expect(() => parseMapState(JSON.stringify(duplicate))).toThrow("重複");
  });

  it("種類・分岐器必須情報・接続口参照の破損を拒否する", () => {
    for (const change of [
      (j: any) => { delete j.kind; },
      (j: any) => { delete j.typeId; },
      (j: any) => { j.divergingTrackId = j.throughTrackId; },
      (j: any) => { j.ports = j.ports.map((p: any) => ({ ...p, trackId: j.throughTrackId })); },
    ]) {
      const raw = JSON.parse(serializeMapState(fixture()));
      change(raw.junctions[0]);
      expect(() => parseMapState(JSON.stringify(raw))).toThrow();
    }
  });

  it("旧暗黙分岐を仮設定の分岐器へ移す", () => {
    const raw = legacyFixture();
    raw.turnouts = [];
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated.junctions[0]).toMatchObject({ kind: "turnout", note: expect.stringContaining("仮設定") });
  });

  it("継目は追加の分岐器情報を持たず、分岐器撤去命令を受け付けない", () => {
    let state = executeCommand(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }).state;
    state = executeCommand(state, { type: "track.create", geometry: "straight", points: [{ x: 100, y: 0 }, { x: 200, y: 0 }], startConnectionTrackId: state.tracks[0].id }).state;
    expect(state.junctions[0].kind).toBe("joint");
    expect(state.junctions[0]).not.toHaveProperty("typeId");
    const invalid = JSON.parse(serializeMapState(state));
    invalid.junctions[0].typeId = "turnout-no12";
    expect(() => parseMapState(JSON.stringify(invalid))).toThrow("継目に分岐器情報");
    expect(() => executeCommand(state, { type: "turnout.delete", junctionId: state.junctions[0].id })).toThrow();
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("v20で廃止済みの分岐器一覧を再び保存することを拒否する", () => {
    const raw = JSON.parse(serializeMapState(fixture()));
    raw.turnouts = [];
    expect(() => parseMapState(JSON.stringify(raw))).toThrow("接続点の種類");
  });
});
