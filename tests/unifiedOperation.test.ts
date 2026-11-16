import { describe, expect, it } from "vitest";
import { executeCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { getStopDwellSeconds } from "../src/simulation/serviceModel";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { duplicateOperation } from "../src/simulation/operationSchedule";
import { toLegacyOperationShape } from "./legacyStationShape";
import { renderRouteRightPanel } from "../src/ui/routePanel";
import { renderScheduleRightPanel } from "../src/ui/schedulePanel";

function fixture(): MapState {
  let s = executeCommand(createInitialState(), { type: "track.create", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 1500, y: 0 }] }).state;
  for (const [name, startM] of [["A", 0], ["B", 600], ["C", 1200]] as const) {
    s = executeCommand(s, { type: "station.register", station: { name, role: "platform", basis: "layout", sections: [{ trackId: "track-1", startM, endM: startM + 300 }] } }).state;
  }
  return executeCommand(s, { type: "operation.create", payload: {
    id: "morning", name: "朝便", calendar: { weekdays: [1, 2, 3, 4, 5] },
    stops: s.stations.map((station, i) => ({
      sectionId: station.sections[0].id,
      arrivalTime: i ? `08:${i * 10}:00` : undefined,
      departureTime: i < 2 ? `08:${i ? "12" : "00"}:00` : undefined,
      dayOffset: 0,
    })),
  } }).state;
}

describe("運行に停車予定と走行区間を統合", () => {
  it("運行が3停車予定と2走行区間を直接所有し、旧リストや参照を保存しない", () => {
    const s = fixture(), op = s.operations.morning;
    expect(op.stops).toHaveLength(3);
    expect(op.legs).toHaveLength(2);
    expect(op.stops[1]).toMatchObject({ arrivalTime: "08:10:00", departureTime: "08:12:00", sequence: 2 });
    expect(getStopDwellSeconds(op.stops[1])).toBe(120);
    const raw = JSON.parse(serializeMapState(s));
    expect(raw).not.toHaveProperty("routes");
    expect(raw).not.toHaveProperty("nextRouteId");
    expect(raw.operations.morning).not.toHaveProperty("routeId");
    expect(raw.operations.morning).not.toHaveProperty("stopTimes");
    expect(raw.operations.morning.stops[1]).not.toHaveProperty("routeStopId");
    expect(raw.operations.morning.stops[1]).not.toHaveProperty("dwellSeconds");
    expect(parseMapState(JSON.stringify(raw))).toEqual(s);
  });

  it("複製・時刻編集で指定済みの走行区間を維持し、元の運行へ影響しない", () => {
    let s = fixture();
    const original = s.operations.morning;
    const track = original.legs[0].tracks[0], mid = (track.startDistanceM + track.endDistanceM) / 2;
    original.legs[0].tracks = [{ ...track, endDistanceM: mid, lengthM: mid - track.startDistanceM }, { ...track, startDistanceM: mid, lengthM: track.endDistanceM - mid }];
    const { operation: copy } = duplicateOperation(s, { sourceOperationId: original.id, timeShiftMinutes: 60 });
    expect(copy.stops[1].arrivalTime).toBe("09:10:00");
    expect(copy.legs).toEqual(original.legs);
    expect(copy.legs).not.toBe(original.legs);
    s = executeCommand(s, { type: "operation.update", payload: { id: copy.id, stops: copy.stops.map(st => ({ ...st, departureTime: st.sequence === 2 ? "09:15:00" : st.departureTime })) } }).state;
    expect(s.operations[copy.id].legs[0].tracks).toHaveLength(2);
    expect(s.operations.morning.stops[1].departureTime).toBe("08:12:00");
    expect(getStopDwellSeconds(s.operations[copy.id].stops[1])).toBe(300);
  });

  it("v21の共有経路を運行ごとにコピーし、未使用経路と下書きも引き継ぐ", () => {
    const raw = JSON.parse(serializeMapState(fixture()));
    toLegacyOperationShape(raw);
    raw.version = 21;
    raw.operations.evening = { ...structuredClone(raw.operations.morning), id: "evening", name: "夕便" };
    raw.operations.evening.stopTimes[0].departureTime = "07:50:00";
    raw.routes.orphan = { ...structuredClone(raw.routes.morning), id: "orphan", name: "未使用経路" };
    raw.operations.draft = { id: "draft", name: "下書き", calendar: { weekdays: [1] }, stopTimes: [] };
    const s = parseMapState(JSON.stringify(raw));
    expect(Object.keys(s.operations).sort()).toEqual(["draft", "evening", "morning", "orphan"]);
    expect(s.operations.draft.stops).toEqual([]);
    expect(s.operations.evening.stops[0].departureTime).toBe("07:50:00");
    s.operations.evening.stops[1].sectionId = s.operations.evening.stops[0].sectionId;
    expect(s.operations.morning.stops[1].sectionId).not.toBe(s.operations.evening.stops[1].sectionId);
    expect(s.operations.orphan.stops).toHaveLength(3);
  });

  it("旧経路の地点追加で未設定になった時刻を失わず、要確認として読み込む", () => {
    const raw = JSON.parse(serializeMapState(fixture()));
    toLegacyOperationShape(raw); raw.version = 21;
    raw.operations.morning.stopTimes.pop();
    raw.operations.morning.requiresReview = true;
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated.operations.morning).toMatchObject({ requiresReview: true, status: "invalid" });
    expect(migrated.operations.morning.stops[1].departureTime).toBe("08:12:00");
    expect(migrated.operations.morning.stops[2].arrivalTime).toBeUndefined();
    expect(parseMapState(serializeMapState(migrated))).toEqual(migrated);
    expect(() => executeCommand(migrated, { type: "operation.update", payload: { id: "morning", markReviewed: true } })).toThrow();
  });

  it("v21の予約・運転中列車を実行が指定する運行へ移行する", () => {
    let s = fixture();
    s = executeCommand(s, { type: "fleet.formation-template.acquire", templateId: "test-single-locomotive" }).state;
    const formationId = s.fleet.formations[0].id;
    s = executeCommand(s, { type: "fleet.formation.place", formationId, stationId: s.stations[0].id, trackId: "track-1", distanceM: 150 }).state;
    s = executeCommand(s, { type: "execution.reserve", payload: { operationId: "morning", formationId, serviceDate: "1900-01-01" } }).state;
    const raw = JSON.parse(serializeMapState(s));
    toLegacyOperationShape(raw); raw.version = 21;
    raw.routes.shared = { ...raw.routes.morning, id: "shared" };
    delete raw.routes.morning;
    raw.operations.morning.routeId = "shared";
    raw.operatingTrains[0].routeId = "shared";
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated.operatingTrains[0].operationId).toBe("morning");
    expect(migrated.operatingTrains[0]).not.toHaveProperty("routeId");
    expect(migrated.operationExecutions[Object.keys(migrated.operationExecutions)[0]].operationId).toBe("morning");
    expect(parseMapState(serializeMapState(migrated))).toEqual(migrated);
    expect(() => executeCommand(migrated, { type: "operation.update", payload: { id: "morning", stops: migrated.operations.morning.stops } })).toThrow("運行中");
    expect(() => executeCommand(migrated, { type: "operation.update", payload: { id: "morning", serviceSystemId: null } })).toThrow("運行中");
  });

  it("下書きを空のリストで保存でき、時刻の不整合は元の状態を変えずに拒否する", () => {
    const s = fixture(), before = serializeMapState(s);
    expect(() => executeCommand(s, { type: "operation.update", payload: { id: "morning", stops: s.operations.morning.stops.map(st => ({ ...st, arrivalTime: st.sequence === 2 ? "07:00:00" : st.arrivalTime })) } })).toThrow();
    expect(serializeMapState(s)).toBe(before);
    const next = executeCommand(s, { type: "operation.create", payload: { id: "draft", name: "未設定", calendar: { weekdays: [1] }, stops: [] } }).state;
    expect(next.operations.draft).toMatchObject({ stops: [], legs: [], status: "invalid" });
    expect(parseMapState(serializeMapState(next))).toEqual(next);
  });

  it("保存時に地点と区間の数・順序の不整合、旧形式の混入を拒否する", () => {
    for (const mutate of [
      (s: any) => s.operations.morning.legs.pop(),
      (s: any) => s.operations.morning.legs[0].toStopSequence = 3,
      (s: any) => s.operations.morning.stops[0].sequence = 2,
      (s: any) => s.routes = {},
      (s: any) => s.operations.morning.stopTimes = [],
      (s: any) => s.operations.morning.stops[1].arrivalTime = "25:99",
    ]) {
      const raw = JSON.parse(serializeMapState(fixture()));
      mutate(raw);
      expect(() => parseMapState(JSON.stringify(raw))).toThrow();
    }
  });

  it("経路編集には地点と着発時刻が一緒に現れ、ダイヤ編集は同じ運行を指す", () => {
    const s = fixture();
    const geometry = renderRouteRightPanel(s, { editingRouteId: "morning", isCreatingRoute: false, draftStops: s.operations.morning.stops });
    expect(geometry).toContain('class="route-stop-arr"');
    expect(geometry).toContain('value="08:12:00"');
    const schedule = renderScheduleRightPanel(s, { editingOperationId: "morning", isCreatingOperation: false });
    expect(schedule).toContain("この運行の停車予定・走行区間");
    expect(schedule).not.toContain("参照経路");
    expect(schedule).toContain('value="08:12:00"');
  });
});
