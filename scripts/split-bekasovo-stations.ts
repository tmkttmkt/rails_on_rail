import fs from "node:fs";
import path from "node:path";
import { parseSaveFile, serializeSaveFile } from "../src/simulation/persistence";
import { partitionSpans } from "../src/simulation/stationPartition";
import { yardPoint } from "../src/simulation/yard";
import { requireSave } from "./_requireSave";

const input = path.resolve(process.argv[2] ?? "saves/osm-bekasovo.json");
const output = path.resolve(process.argv[3] ?? "saves/osm-bekasovo-split.json");
if (input === output || fs.existsSync(output)) throw new Error("元データや既存の分割版を上書きしない。別の出力名を指定すること");
const save = requireSave(input);
const state = save.state;
// 暫定マップ編集値。実施設の境界・用途を保証するものではない。
const options = { maximumAngleDegrees: 12, maximumLateralDistanceM: 80, minimumOverlapRatio: 0.5 };
const target = state.stations.find((station) => station.role !== "platform" && station.sections.length > 100);
if (!target) throw new Error("分割対象の巨大な構内停車場がない");
// この編集スクリプトは未運用マップ専用。既存運用の参照を黙って壊さない。
if (state.vehiclePlacements.length || Object.keys(state.operations).length || Object.keys(state.operations).length || state.operatingTrains.length) {
  throw new Error("配置・運行・経路があるマップは自動分割できない");
}
const groups = partitionSpans(target.sections.map((s) => ({ ...s, startPosition: yardPoint(state, s.trackId, s.startM), endPosition: yardPoint(state, s.trackId, s.endM) })), options)
  .sort((a, b) => Math.min(...a.map((p) => p.startPosition.y)) - Math.min(...b.map((p) => p.startPosition.y)));
const stations = groups.map((sections, index) => {
  const id = index === 0 ? target.id : `station-${state.nextStationId++}`;
  return { ...target, id, name: `ベカソヴォ構内・線群${String(index + 1).padStart(2, "0")}`,
    position: { x: sections.reduce((s, p) => s + (p.startPosition.x + p.endPosition.x) / 2, 0) / sections.length,
      y: sections.reduce((s, p) => s + (p.startPosition.y + p.endPosition.y) / 2, 0) / sections.length },
    sections: sections.map((p, i) => ({ id: `${id}-s-${i + 1}`, trackId: p.trackId, startM: p.startM, endM: p.endM })) };
});
state.stations = state.stations.flatMap((station) => station.id === target.id ? stations : [station]);
save.metadata.name = "ベカソヴォ (OSM・停車場分割版)";
save.metadata.updatedAt = new Date().toISOString();
const serialized = serializeSaveFile(save);
parseSaveFile(serialized);
fs.writeFileSync(output, serialized, { flag: "wx" });
console.log(`${target.sections.length}線路を${stations.length}停車場へ分割: ${stations.map((s) => s.sections.length).join(", ")}`);
console.log(output);
