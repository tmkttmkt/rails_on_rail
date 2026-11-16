import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { SPECIAL_FACILITY_KINDS, createInitialState, type MapState } from "../src/simulation/model";
import { createSaveFile, parseMapState, parseSaveFile, serializeMapState, serializeSaveFile } from "../src/simulation/persistence";
import { stationComplexBounds } from "../src/simulation/stationPlaces";
import { toLegacyStationShape } from "./legacyStationShape";

const run = (state: MapState, command: MapCommand) => executeCommand(state, command).state;

describe("特殊施設と旧通路の廃止", () => {
  it("3種類を配置し、編集・所属解除・保存復元・撤去できる", () => {
    let state = run(createInitialState(), { type: "stationComplex.create", name: "設備構内" });
    const complexId = state.stationComplexes[0].id;
    for (const kind of SPECIAL_FACILITY_KINDS) state = run(state, { type: "specialFacility.create", facility: { name: kind, kind, position: { x: 10, y: 20 }, complexId } });
    expect(state.specialFacilities.map((f) => f.kind)).toEqual([...SPECIAL_FACILITY_KINDS]);
    expect(stationComplexBounds(state, complexId)?.center).toEqual({ x: 10, y: 20 });
    expect(() => run(state, { type: "stationComplex.delete", complexId })).toThrow("特殊施設");
    const id = state.specialFacilities[0].id;
    state = run(state, { type: "specialFacility.update", facilityId: id, facility: { name: "  更新した洗車機  ", kind: "washer", position: { x: -50, y: 100 } } });
    expect(state.specialFacilities[0]).toEqual({ id, name: "更新した洗車機", kind: "washer", position: { x: -50, y: 100 } });
    const save = createSaveFile("特殊施設", state);
    expect(parseSaveFile(serializeSaveFile(save)).state).toEqual(state);
    const tracks = structuredClone(state.tracks);
    for (const facility of [...state.specialFacilities]) state = run(state, { type: "specialFacility.delete", facilityId: facility.id });
    expect(state.specialFacilities).toEqual([]);
    expect(state.tracks).toEqual(tracks);
    expect(run(state, { type: "stationComplex.delete", complexId }).stationComplexes).toEqual([]);
  });

  it("不正な種類・位置・所属を原子的に拒否し、壊れた保存も拒否する", () => {
    const state = createInitialState(), original = structuredClone(state);
    const facility = { name: "設備", kind: "turntable" as const, position: { x: 0, y: 0 } };
    expect(() => run(state, { type: "specialFacility.create", facility: { ...facility, position: { x: NaN, y: 1 } } })).toThrow("位置");
    expect(() => run(state, { type: "specialFacility.create", facility: { ...facility, complexId: "missing" } })).toThrow("駅グループ");
    expect(state).toEqual(original);
    const saved = JSON.parse(serializeMapState(run(state, { type: "specialFacility.create", facility })));
    for (const kind of ["throat", null]) {
      const invalid = structuredClone(saved); invalid.specialFacilities[0].kind = kind;
      expect(() => parseMapState(JSON.stringify(invalid))).toThrow("種類");
    }
    const duplicate = structuredClone(saved); duplicate.specialFacilities.push(duplicate.specialFacilities[0]);
    expect(() => parseMapState(JSON.stringify(duplicate))).toThrow("ID");
    const badPosition = structuredClone(saved); badPosition.specialFacilities[0].position.x = null;
    expect(() => parseMapState(JSON.stringify(badPosition))).toThrow("位置");
  });

  it("v16の通路割り当てだけを破棄し、線路・接続・停車場を保持する", () => {
    let state = run(createInitialState(), { type: "track.create", kind: "side", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 600, y: 0 }] });
    state = run(state, { type: "station.createRange", name: "既存駅", trackId: "track-1", startPosition: { x: 0, y: 0 }, endPosition: { x: 100, y: 0 } });
    state = run(state, { type: "stationComplex.create", name: "構内" });
    const raw: any = JSON.parse(serializeMapState(state));
    raw.version = 16; delete raw.specialFacilities; delete raw.nextSpecialFacilityId;
    toLegacyStationShape(raw);
    raw.stationPassages = [{ id: "passage-1", name: "旧通路", complexId: raw.stationComplexes[0].id, role: "transit", sections: [{ trackId: "track-1", startM: 300, endM: 600 }], basis: "layout" }];
    raw.nextStationPassageId = 2;
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated).toEqual(state);
    expect(migrated).not.toHaveProperty("stationPassages");
    expect(migrated).not.toHaveProperty("nextStationPassageId");
    expect(run(migrated, { type: "station.register", station: { name: "新しい留置線", role: "stabling", complexId: raw.stationComplexes[0].id, basis: "layout", sections: [{ trackId: "track-1", startM: 300, endM: 600 }] } }).stations).toHaveLength(2);
    expect(run(migrated, { type: "track.delete", trackId: "track-1" }).tracks).toEqual([]);
    const v15 = structuredClone(raw); v15.version = 15; delete v15.stationPassages; delete v15.nextStationPassageId;
    v15.stations[0].kind = "station";
    delete v15.stations[0].role; delete v15.stations[0].sections; delete v15.stations[0].basis;
    v15.stationAreas = [{ id: "area-1", name: "旧咽喉部", complexId: raw.stationComplexes[0].id, role: "throat", sections: [{ trackId: "track-1", startM: 300, endM: 600 }], basis: "layout" }];
    v15.nextStationAreaId = 2;
    // v15の単独旅客駅にはbasisがなく、既存の移行規則がsourceを補う。
    expect(parseMapState(JSON.stringify(v15))).toEqual({ ...state, stations: state.stations.map((station) => ({ ...station, basis: "source" })) });
  });
});
