import { toLegacyOperationShape } from "./legacyStationShape";
import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { usableSpans } from "../src/simulation/stationPlaces";

const run = (state: MapState, command: MapCommand) => executeCommand(state, command).state;
function fixture() {
  return run(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 600, y: 0 }] });
}

describe("停車区間の正本と保存形式v19", () => {
  it("v18の所有区間を失わずに統合し、経路の参照を対応する停車区間へ移す", () => {
    let state = fixture();
    for (const [name, startM, endM] of [["A", 0, 200], ["B", 400, 600]] as const) {
      state = run(state, { type: "station.register", station: { name, role: "platform", basis: "source", sections: [{ trackId: "track-1", startM, endM }] } });
    }
    state = run(state, { type: "route.create", name: "A-B", stationIds: state.stations.map((s) => s.id) });
    const legacy = JSON.parse(serializeMapState(state));
    legacy.version = 18;
    toLegacyOperationShape(legacy);
    for (const route of Object.values<any>(legacy.routes)) for (const stop of route.stops) {
      const station = state.stations.find((s) => s.sections.some((section) => section.id === stop.sectionId))!;
      const section = station.sections.find((s) => s.id === stop.sectionId)!;
      Object.assign(stop, { stationId: station.id, trackId: section.trackId, distanceM: (section.startM + section.endM) / 2 });
    }
    for (const station of legacy.stations) {
      station.ranges = station.sections.map(({ trackId, startM, endM }: { trackId: string; startM: number; endM: number }) => ({ trackId, startM, endM }));
      station.stopPoints = station.sections.map((s: { id: string; trackId: string; startM: number; endM: number }) => ({ id: s.id, trackId: s.trackId, startDistanceM: s.startM + 10, endDistanceM: s.endM - 10 }));
      delete station.sections;
    }
    for (const stop of legacy.routes[Object.keys(legacy.routes)[0]].stops) {
      stop.stopPointId = stop.sectionId;
      stop.stopPointIndex = 0;
      delete stop.sectionId;
    }
    const loaded = parseMapState(JSON.stringify(legacy));
    expect(loaded.version).toBe(25);
    expect(loaded.stations.map((s) => s.sections.map(({ startM, endM }) => [startM, endM]))).toEqual([[[0, 200]], [[400, 600]]]);
    for (const station of loaded.stations) {
      expect(station).not.toHaveProperty("ranges");
      expect(station).not.toHaveProperty("stopPoints");
    }
    for (const stop of Object.values(loaded.operations)[0].stops) {
      expect(stop.sectionId).toBe(loaded.stations.find((s) => s.sections.some((section) => section.id === stop.sectionId))!.sections[0].id);
      expect(stop).not.toHaveProperty("stopPointId");
      expect(stop).not.toHaveProperty("stopPointIndex");
    }
    expect(parseMapState(serializeMapState(loaded))).toEqual(loaded);
  });

  it("他停車場の停車区間から利用可能範囲を計算し、保存した区間とIDを変えない", () => {
    let state = fixture();
    for (const [name, role, startM, endM] of [["留置線", "stabling", 0, 600], ["ホーム", "platform", 200, 300]] as const) {
      state = run(state, { type: "station.register", station: { name, role, basis: "layout", sections: [{ trackId: "track-1", startM, endM }] } });
    }
    const before = serializeMapState(state);
    const spans = usableSpans(state, state.stations[0]);
    expect(spans.map(({ startM, endM }) => [startM, endM])).toEqual([[0, 195], [305, 600]]);
    expect(new Set(spans.map((s) => s.sectionId))).toEqual(new Set([state.stations[0].sections[0].id]));
    expect(usableSpans(state, state.stations[1]).map(({ startM, endM }) => [startM, endM])).toEqual([[200, 300]]);
    expect(serializeMapState(state)).toBe(before);
    expect(parseMapState(before)).toEqual(state);
  });
});
