import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSaveFile } from "../src/simulation/persistence";

describe("OSM取込CLIの旅客駅", () => {
  it("ホーム端の220 mを使い、側線を除外し、ホーム未提供時は診断だけ残す", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rails-osm-import-test-"));
    try {
      const geo = (x, y) => ({ lat: 35 - y / 111320, lon: 139 + x / (111320 * Math.cos(35 * Math.PI / 180)) });
      const rails = [];
      for (const [i, y] of [7, -7, 11, -11].entries()) {
        const nodes = [i * 2 + 1, i * 2 + 2];
        rails.push(...nodes.map((id, j) => ({ type: "node", id, ...geo(j ? 400 : -200, y) })));
        rails.push({ type: "way", id: i + 1, nodes, tags: { railway: "rail", operator: "A", ...(i === 2 ? { service: "siding" } : i === 3 ? { service: "yard" } : {}) } });
      }
      const source = path.join(dir, "rails.json"), stations = path.join(dir, "stations.json"), platforms = path.join(dir, "platforms.json");
      writeFileSync(source, JSON.stringify({ elements: rails }));
      writeFileSync(stations, JSON.stringify({ elements: [{ type: "node", id: 100, ...geo(100, 0), tags: { name: "Fixture", railway: "station", operator: "A" } }] }));
      writeFileSync(platforms, JSON.stringify({ elements: [{ type: "way", id: 101, tags: { railway: "platform" }, geometry: [[0, -5], [220, -5], [220, 5], [0, 5], [0, -5]].map(([x, y]) => geo(x, y)) }] }));
      const run = (name, withPlatforms) => {
        const output = path.join(dir, `${name}.json`);
        execFileSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "scripts/import-osm-map.ts", source, output, "Fixture", stations, ...(withPlatforms ? [platforms] : [])], { cwd: process.cwd(), stdio: "pipe" });
        return { state: parseSaveFile(readFileSync(output, "utf8")).state, report: JSON.parse(readFileSync(`${output}.stations.report`, "utf8")) };
      };
      const imported = run("with-platform", true);
      const passenger = imported.state.stations.filter((s) => s.role === "platform");
      expect(passenger).toHaveLength(1);
      expect(passenger[0].sections).toHaveLength(2);
      expect(passenger[0].sections.map((s) => s.trackId).sort()).toEqual(["track-1", "track-2"]);
      for (const section of passenger[0].sections) expect(section.endM - section.startM).toBeCloseTo(220, 1);
      // out body + node参照形式も、geometry形式と同じ結果になる。
      const platformNodes = [[0, -5], [220, -5], [220, 5], [0, 5]].map(([x, y], i) => ({ type: "node", id: 200 + i, ...geo(x, y) }));
      writeFileSync(platforms, JSON.stringify({ elements: [...platformNodes, { type: "way", id: 101, nodes: [200, 201, 202, 203, 200], tags: { public_transport: "platform" } }] }));
      const referenced = run("node-platform", true);
      expect(referenced.state.stations.filter((s) => s.role === "platform")[0].sections.map((s) => s.trackId).sort()).toEqual(["track-1", "track-2"]);
      const missing = run("without-platform", false);
      expect(missing.state.stations.filter((s) => s.role === "platform")).toHaveLength(1);
      expect(missing.state.stations[0]).toMatchObject({ name: "Fixture", sections: [], unresolvedReason: expect.any(String) });
      expect(missing.report.stations[0]).toMatchObject({ status: "unresolved", ranges: [] });
      expect(missing.report.stations[0].warnings).toContain("platform-geometry-missing");
    } finally {
      // mkdtempで作った専用ディレクトリだけを破棄する。
      if (path.dirname(dir) !== path.resolve(tmpdir()) || !path.basename(dir).startsWith("rails-osm-import-test-")) throw new Error("Unexpected temporary directory");
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
  it("同じ場所の同名ノードの番線を既存の停車場へ合流する", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "rails-osm-import-test-"));
    try {
      const geo = (x, y) => ({ lat: 35 - y / 111320, lon: 139 + x / (111320 * Math.cos(35 * Math.PI / 180)) });
      // A社の本線2本（y=±7）とB社の本線1本（y=20）。乗換駅として駅ノードが2つある。
      const rails = [];
      for (const [i, y] of [7, -7, 20].entries()) {
        const nodes = [i * 2 + 1, i * 2 + 2];
        rails.push(...nodes.map((id, j) => ({ type: "node", id, ...geo(j ? 400 : -200, y) })));
        rails.push({ type: "way", id: i + 1, nodes, tags: { railway: "rail", operator: i === 2 ? "B" : "A" } });
      }
      const source = path.join(dir, "rails.json"), stations = path.join(dir, "stations.json"), platforms = path.join(dir, "platforms.json");
      writeFileSync(source, JSON.stringify({ elements: rails }));
      writeFileSync(stations, JSON.stringify({ elements: [
        { type: "node", id: 100, ...geo(100, 0), tags: { name: "乗換", railway: "station", operator: "A" } },
        { type: "node", id: 101, ...geo(100, 1), tags: { name: "乗換", railway: "station", operator: "B" } },
      ] }));
      writeFileSync(platforms, JSON.stringify({ elements: [
        { type: "way", id: 201, tags: { railway: "platform" }, geometry: [[0, -5], [220, -5], [220, 5], [0, 5], [0, -5]].map(([x, y]) => geo(x, y)) },
        { type: "way", id: 202, tags: { railway: "platform", operator: "B" }, geometry: [[0, 15], [220, 15], [220, 18], [0, 18], [0, 15]].map(([x, y]) => geo(x, y)) },
      ] }));
      const output = path.join(dir, "merged.json");
      execFileSync(process.execPath, ["node_modules/vite-node/vite-node.mjs", "scripts/import-osm-map.ts", source, output, "Fixture", stations, platforms], { cwd: process.cwd(), stdio: "pipe" });
      const state = parseSaveFile(readFileSync(output, "utf8")).state;
      const report = JSON.parse(readFileSync(`${output}.stations.report`, "utf8"));
      // 停車場は1つのまま、B社の番線が足される。
      const passenger = state.stations.filter((s) => s.role === "platform");
      expect(passenger).toHaveLength(1);
      expect(passenger[0].sections.map((s) => s.trackId).sort()).toEqual(["track-1", "track-2", "track-3"]);
      // 先に置かれるのは線路へ近い方のノード。もう一方が番線を合流する。
      const merged = report.stations.find((d) => d.status === "merged-into-same-station");
      expect(merged).toMatchObject({ name: "乗換" });
      expect(merged.ranges.length).toBeGreaterThan(0);
      expect(merged.ranges.every((r) => r.mergedInto === passenger[0].id)).toBe(true);
      expect(report.stations.filter((d) => d.status === "skipped-duplicate")).toHaveLength(0);
    } finally {
      if (path.dirname(dir) !== path.resolve(tmpdir()) || !path.basename(dir).startsWith("rails-osm-import-test-")) throw new Error("Unexpected temporary directory");
      rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);
});
