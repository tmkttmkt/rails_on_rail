import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { getOperationsByLine, getOperationsByServiceSystem, getServiceSystemsByLine, getUnassignedOperations } from "../src/simulation/selectors";
import { conditionSystemIds } from "../src/simulation/serviceMembership";
import { renderLineRightPanel } from "../src/ui/linePanel";
import { renderScheduleRightPanel } from "../src/ui/schedulePanel";
import { toLegacyMembershipShape } from "./legacyStationShape";

const run = (s: MapState, command: MapCommand) => executeCommand(s, command).state;
function fixture() {
  let s = createInitialState();
  for (const [id, name] of [["tojo", "東上線"], ["metro", "副都心線"], ["toyoko", "東横線"]]) s = run(s, { type: "line.create", payload: { id, name, color: "#cc5500" } });
  s = run(s, { type: "serviceSystem.create", payload: { id: "through", name: "副都心線直通", lineIds: ["tojo", "metro", "toyoko"] } });
  for (const id of ["morning", "evening"]) s = run(s, { type: "operation.create", payload: { id, name: id, calendar: { weekdays: [1] }, serviceSystemId: "through" } });
  return s;
}

describe("路線―運行系統―運行", () => {
  it("1系統が複数路線にまたがり、複数運行をまとめる", () => {
    const s = fixture();
    for (const id of ["tojo", "metro", "toyoko"]) {
      expect(getServiceSystemsByLine(s, id).map(sys => sys.id)).toEqual(["through"]);
      expect(getOperationsByLine(s, id).map(op => op.id)).toEqual(["morning", "evening"]);
    }
    expect(getOperationsByServiceSystem(s, "through")).toHaveLength(2);
    const raw = JSON.parse(serializeMapState(s));
    expect(raw.serviceSystems.through.lineIds).toHaveLength(3);
    expect(raw.serviceSystems.through).not.toHaveProperty("lineId");
    expect(raw.operations.morning.serviceSystemId).toBe("through");
    expect(raw.operations.morning).not.toHaveProperty("lineAssignments");
    expect(parseMapState(JSON.stringify(raw))).toEqual(s);
  });

  it("同じ路線へ複数系統を作れ、系統の路線変更は所属運行へ反映する", () => {
    let s = fixture();
    s = run(s, { type: "serviceSystem.create", payload: { id: "local", name: "池袋発着", lineIds: ["tojo"] } });
    expect(getServiceSystemsByLine(s, "tojo")).toHaveLength(2);
    s = run(s, { type: "serviceSystem.update", payload: { id: "through", lineIds: ["tojo", "metro"] } });
    expect(getOperationsByLine(s, "toyoko")).toEqual([]);
    expect(getOperationsByLine(s, "metro")).toHaveLength(2);
  });

  it("所属先を変更すると前系統から外れ、解除すると未所属になる", () => {
    let s = fixture();
    s = run(s, { type: "serviceSystem.create", payload: { id: "other", name: "別系統", lineIds: ["tojo"] } });
    s = run(s, { type: "operation.update", payload: { id: "morning", serviceSystemId: "other" } });
    expect(getOperationsByServiceSystem(s, "through").map(op => op.id)).toEqual(["evening"]);
    expect(getOperationsByServiceSystem(s, "other").map(op => op.id)).toEqual(["morning"]);
    s = run(s, { type: "operation.update", payload: { id: "morning", serviceSystemId: null } });
    expect(getUnassignedOperations(s).map(op => op.id)).toEqual(["morning"]);
  });

  it("路線なし・重複路線・不明参照を原子的に拒否する", () => {
    const s = fixture(), before = serializeMapState(s);
    for (const lineIds of [[], ["tojo", "tojo"], ["missing"]]) {
      expect(() => run(s, { type: "serviceSystem.update", payload: { id: "through", lineIds } })).toThrow();
      expect(serializeMapState(s)).toBe(before);
    }
    expect(() => run(s, { type: "operation.update", payload: { id: "morning", serviceSystemId: "missing" } })).toThrow();
    expect(() => run(s, { type: "serviceSystem.delete", payload: { id: "through" } })).toThrow();
    expect(() => run(s, { type: "line.delete", payload: { id: "metro" } })).toThrow();
  });

  it("v22の単一路線・単一系統所属をv23へ移す", () => {
    let s = createInitialState();
    s = run(s, { type: "line.create", payload: { id: "tojo", name: "東上線", color: "#cc5500" } });
    s = run(s, { type: "serviceSystem.create", payload: { id: "old", name: "旧系統", lineIds: ["tojo"] } });
    s = run(s, { type: "operation.create", payload: { id: "op", name: "運行", calendar: { weekdays: [1] }, serviceSystemId: "old" } });
    const raw = JSON.parse(serializeMapState(s));
    toLegacyMembershipShape(raw); raw.version = 22;
    const migrated = parseMapState(JSON.stringify(raw));
    expect(migrated.version).toBe(25);
    expect(migrated.serviceSystems.old.lineIds).toEqual(["tojo"]);
    expect(migrated.operations.op.serviceSystemId).toBe("old");
    expect(parseMapState(serializeMapState(migrated))).toEqual(migrated);
  });

  it("旧路線直接所属・複数系統は統合系統へ移し、停止位置条件を保つ", () => {
    const raw = JSON.parse(serializeMapState(fixture()));
    raw.version = 22;
    raw.serviceSystems = {
      a: { id: "a", name: "A", lineId: "tojo", displayOrder: 1 },
      b: { id: "b", name: "B", lineId: "metro", displayOrder: 2 },
    };
    for (const op of Object.values<any>(raw.operations)) { delete op.serviceSystemId; op.lineAssignments = [{ lineId: "tojo", serviceSystemId: "a" }, { lineId: "metro", serviceSystemId: "b" }]; }
    raw.operations.evening.lineAssignments = [{ lineId: "toyoko" }];
    const s = parseMapState(JSON.stringify(raw));
    const combined = s.serviceSystems[s.operations.morning.serviceSystemId!];
    expect(combined.lineIds).toEqual(["tojo", "metro"]);
    expect(conditionSystemIds(combined)).toEqual(expect.arrayContaining(["a", "b"]));
    expect(getOperationsByLine(s, "toyoko").map(op => op.id)).toEqual(["evening"]);
    expect(() => run(s, { type: "serviceSystem.delete", payload: { id: "a" } })).toThrow();
    expect(parseMapState(serializeMapState(s))).toEqual(s);
  });

  it("最新保存に旧所属指定・単一親路線を混入できない", () => {
    for (const mutate of [
      (raw: any) => raw.operations.morning.lineAssignments = [],
      (raw: any) => raw.operations.morning.serviceSystemId = "missing",
      (raw: any) => raw.serviceSystems.through.lineId = "tojo",
      (raw: any) => raw.serviceSystems.through.lineIds = [],
    ]) {
      const raw = JSON.parse(serializeMapState(fixture())); mutate(raw);
      expect(() => parseMapState(JSON.stringify(raw))).toThrow();
    }
  });

  it("系統編集で複数路線を選べ、運行編集は単一系統を選ぶ", () => {
    const s = fixture();
    const line = renderLineRightPanel(s, { selectedLineId: "tojo", editingServiceSystemId: "through", isCreatingLine: false, isCreatingServiceSystem: false });
    expect(line.match(/class="sys-line-checkbox"/g)).toHaveLength(3);
    expect(line).not.toContain("路線直属運行");
    const op = renderScheduleRightPanel(s, { editingOperationId: "morning", isCreatingOperation: false });
    expect(op).toContain('id="op-system-select"');
    expect(op).toContain("副都心線直通");
    expect(op).not.toContain("所属追加");
  });
});
