import { toLegacyOperationShape } from "./legacyStationShape";
import { describe, expect, it } from "vitest";
import { createInitialState, type MapState, type StopPositionRule } from "../src/simulation/model";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { resolveStopPosition, resolveRunRoute } from "../src/simulation/stopPosition";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { getFormationLengthM } from "../src/simulation/fleet";
import { findPlace, placeEditorHtml } from "../src/ui/stationPlacePanel";

const run = (s: MapState, c: MapCommand) => executeCommand(s, c).state;
function fixture() {
  let s = run(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] });
  for (const [name, startM, endM] of [["A", 0, 300], ["B", 700, 1000]] as const) s = run(s, { type: "station.register", station: { name, role: "platform", basis: "layout", sections: [{ trackId: "track-1", startM, endM }] } });
  s = run(s, { type: "route.create", payload: { id: "r", name: "A-B", stops: s.stations.map((st) => ({ sectionId: st.sections[0].id })) } });
  s = run(s, { type: "fleet.formation-template.acquire", templateId: "test-single-locomotive" });
  return s;
}
const section = (s: MapState) => s.stations[0].sections[0].id;
const set = (s: MapState, rules: StopPositionRule[]) => run(s, { type: "station.section.setStopRules", sectionId: section(s), rules });
const context = { direction: "forward" as const, carCount: 10, lengthM: 200, serviceSystemIds: [] as string[] };

describe("停車区間と停止位置ルール", () => {
  it("停車順は停車区間だけを参照し、無指定は編成中央を区間中央へ合わせる", () => {
    const s = fixture();
    expect(s.operations.r.stops[0]).toMatchObject({ sectionId: section(s) });
    for (const key of ["stationId", "trackId", "distanceM"]) expect(s.operations.r.stops[0]).not.toHaveProperty(key);
    expect(resolveStopPosition(s, section(s), context)).toBe(150);
    expect(resolveStopPosition(s, section(s), { ...context, lengthM: 160, carCount: 8, direction: "reversed" })).toBe(150);
    expect(parseMapState(serializeMapState(s))).toEqual(s);
  });

  it.each([
    ["forward", "front", 250], ["forward", "center", 150], ["forward", "rear", 50],
    ["reversed", "front", 50], ["reversed", "center", 150], ["reversed", "rear", 250],
  ] as const)("%s の %s を区間内%s mへ合わせる", (direction, anchor, offsetM) => {
    const s = set(fixture(), [{ direction, anchor, offsetM }]);
    expect(resolveStopPosition(s, section(s), { ...context, direction })).toBe(150);
  });

  it("両数と実長は別条件で、条件不一致と逆方向は中央停止へ戻る", () => {
    const s = set(fixture(), [{ direction: "forward", anchor: "front", offsetM: 270, carCount: 10, minLengthM: 195, maxLengthM: 205 }]);
    expect(resolveStopPosition(s, section(s), context)).toBe(170);
    expect(resolveStopPosition(s, section(s), { ...context, carCount: 8 })).toBe(150);
    expect(resolveStopPosition(s, section(s), { ...context, lengthM: 180 })).toBe(150);
    expect(resolveStopPosition(s, section(s), { ...context, direction: "reversed" })).toBe(150);
  });

  it("種別で位置を変え、複数種別が同時に一致する運行は曖昧として拒否する", () => {
    let s = fixture();
    s = run(s, { type: "line.create", payload: { id: "l", name: "路線", color: "#123456" } });
    for (const id of ["local", "express"]) s = run(s, { type: "serviceSystem.create", payload: { id, name: id, lineId: "l" } });
    s = set(s, [
      { direction: "forward", anchor: "center", offsetM: 140, serviceSystemId: "local" },
      { direction: "forward", anchor: "center", offsetM: 160, serviceSystemId: "express" },
    ]);
    expect(resolveStopPosition(s, section(s), { ...context, serviceSystemIds: ["local"] })).toBe(140);
    expect(resolveStopPosition(s, section(s), { ...context, serviceSystemIds: ["express"] })).toBe(160);
    expect(() => resolveStopPosition(s, section(s), { ...context, serviceSystemIds: ["local", "express"] })).toThrow("複数");
    expect(() => run(s, { type: "serviceSystem.delete", payload: { id: "local" } })).toThrow("停止位置ルール");
  });

  it("条件の重複と不正入力を原子的に拒否する。境界が接する実長条件も重複する", () => {
    const s = fixture(), before = serializeMapState(s);
    const base: StopPositionRule = { direction: "forward", anchor: "center", offsetM: 150 };
    for (const rules of [[base, { ...base, carCount: 8 }], [{ ...base, maxLengthM: 160 }, { ...base, minLengthM: 160 }], [{ ...base, offsetM: -1 }], [{ ...base, carCount: 0 }], [{ ...base, minLengthM: 200, maxLengthM: 100 }], [{ ...base, serviceSystemId: "missing" }]]) expect(() => set(s, rules)).toThrow();
    expect(serializeMapState(s)).toBe(before);
    expect(() => set(s, [{ ...base, carCount: 8 }, { ...base, carCount: 10 }])).not.toThrow();
  });

  it("先頭は区間内でも編成がはみ出す停止位置と、中央に収まらない長編成は拒否する", () => {
    const s = set(fixture(), [{ direction: "forward", anchor: "front", offsetM: 50 }]);
    expect(() => resolveStopPosition(s, section(s), context)).toThrow("収まりません");
    expect(() => resolveStopPosition(fixture(), section(s), { ...context, lengthM: 301 })).toThrow("収まりません");
  });

  it("編成ごとの実行経路だけを変え、実際の終着位置・留置位置と保存再開へ反映する", () => {
    let s = fixture();
    const formation = s.fleet.formations[0];
    const lengthM = getFormationLengthM(s.fleet, formation).lengthM;
    s = run(s, { type: "station.section.setStopRules", sectionId: s.stations[1].sections[0].id, rules: [{ direction: "forward", carCount: 1, anchor: "front", offsetM: 270 }] });
    const original = JSON.stringify(s.operations.r);
    const resolved = resolveRunRoute(s, s.operations.r, formation.id);
    const expected = 970 - lengthM / 2;
    expect(resolved.stops[1].distanceM).toBe(expected);
    expect(resolved.legs[0].tracks.at(-1)!.endDistanceM).toBe(expected);
    expect(JSON.stringify(s.operations.r)).toBe(original);
    s = run(s, { type: "fleet.formation.place", formationId: formation.id, stationId: s.stations[0].id, trackId: "track-1", distanceM: 150, orientation: "forward" });
    s = run(s, { type: "train.dispatch", routeId: "r", formationId: formation.id, name: "停止位置試験", speedKph: 80, dwellSeconds: 0 });
    s = parseMapState(serializeMapState(s));
    for (let i = 0; i < 5; i++) s = run(s, { type: "simulation.tick", elapsedSeconds: 60 });
    expect(s.operatingTrains[0].state).toBe("completed");
    expect(s.operatingTrains[0].position.x).toBeCloseTo(expected);
    expect(s.vehiclePlacements[0].centerDistanceM).toBeCloseTo(expected);
    expect(JSON.stringify(s.operations.r)).toBe(original);
  });

  it("v20の停車順から余剰参照を落とし、ルールのない既存区間を中央停止として読む", () => {
    const s = fixture(), raw = JSON.parse(serializeMapState(s));
    raw.version = 20;
    toLegacyOperationShape(raw);
    for (const [i, stop] of raw.routes.r.stops.entries()) Object.assign(stop, { stationId: s.stations[i].id, trackId: "track-1", distanceM: i ? 850 : 150 });
    const loaded = parseMapState(JSON.stringify(raw));
    expect(loaded.version).toBe(25);
    expect(loaded.operations.r.stops).toEqual(s.operations.r.stops);
    raw.routes.r.stops[0].sectionId = "missing";
    expect(() => parseMapState(JSON.stringify(raw))).toThrow("停車区間");
  });

  it("種別を持つ運行の実行へ適用し、予約後の変更を出発時に再検査する", () => {
    let s = fixture();
    const formationId = s.fleet.formations[0].id;
    s = run(s, { type: "line.create", payload: { id: "l", name: "路線", color: "#123456" } });
    s = run(s, { type: "serviceSystem.create", payload: { id: "express", name: "特急", lineId: "l" } });
    s = set(s, [{ direction: "forward", serviceSystemId: "express", anchor: "center", offsetM: 160 }]);
    s = run(s, { type: "operation.create", payload: { id: "op", name: "特急", routeId: "r", calendar: { weekdays: [0, 1, 2, 3, 4, 5, 6] }, lineAssignments: [{ lineId: "l", serviceSystemId: "express" }], stopTimes: [
      { routeStopId: s.operations.r.stops[0].id, departureTime: "06:00", dayOffset: 0 },
      { routeStopId: s.operations.r.stops[1].id, arrivalTime: "06:10", dayOffset: 0 },
    ] } });
    expect(resolveRunRoute(s, s.operations.r, formationId, "op").stops[0].distanceM).toBe(160);
    s = run(s, { type: "fleet.formation.place", formationId, stationId: s.stations[0].id, trackId: "track-1", distanceM: 150, orientation: "forward" });
    s = run(s, { type: "execution.reserve", payload: { operationId: "op", serviceDate: "1900-01-01", formationId, scheduledDepartureTimeMs: s.clock.currentTimeMs + 5000 } });
    s = set(s, [{ direction: "forward", anchor: "front", offsetM: 0 }]);
    s = run(s, { type: "simulation.tick", elapsedSeconds: 10 });
    expect(Object.values(s.operationExecutions)[0]).toMatchObject({ status: "failed", failureReason: expect.stringContaining("収まりません") });
    expect(s.operatingTrains).toHaveLength(0);
    expect(s.vehiclePlacements).toHaveLength(1);
  });

  it("運行中の停止位置変更と、ルールが失われる区間結合を拒否する", () => {
    let s = set(fixture(), [{ direction: "forward", anchor: "center", offsetM: 150 }]);
    const editable = structuredClone(s); editable.operations = {};
    expect(() => run(editable, { type: "station.section.add", stationId: s.stations[0].id, ranges:[{trackId: "track-1", startM: 300, endM: 400 }]})).toThrow("ルール");
    const formationId = s.fleet.formations[0].id;
    s = run(s, { type: "fleet.formation.place", formationId, stationId: s.stations[0].id, trackId: "track-1", distanceM: 150, orientation: "forward" });
    s = run(s, { type: "train.dispatch", routeId: "r", formationId, name: "運行中" });
    expect(() => set(s, [])).toThrow("運行中");
    expect(() => run(s, { type: "route.update", payload: { id: "r", stops: s.operations.r.stops.map((stop) => ({ sectionId: stop.sectionId })) } })).toThrow("運行中");
    const operationId = Object.values(s.operationExecutions)[0].operationId;
    expect(() => run(s, { type: "operation.update", payload: { id: operationId, lineAssignments: [] } })).toThrow("運行中");
  });
  it("停止位置の編集欄は施設の停車場ページに出る", () => {
    const s = set(fixture(), [{ direction: "forward", anchor: "front", offsetM: 20 }]);
    const place = findPlace(s, s.stations[0].id)!;
    const html = placeEditorHtml(s, place);
    expect(html).toContain("停止位置");
    expect(html).toContain(`data-section="${section(s)}"`);
    expect(html).toContain("ルール1件");
    // 撤去・分割より前に出す（破壊的な操作を下に残す）。
    expect(html.indexOf("停止位置")).toBeLessThan(html.indexOf("この停車場を撤去"));
  });
});
