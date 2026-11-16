import fs from "node:fs";
import { parseSaveFile, type SaveFile } from "../src/simulation/persistence";

/**
 * 生成・検証スクリプトの入力セーブを読む。
 * ローカルのセーブは成果物であり、リポジトリには置かない。無い場合は
 * 再生成の起点を示して止める。素のENOENTだけでは何から作り直すか分からない。
 */
export function requireSave(path: string): SaveFile {
  if (!fs.existsSync(path)) {
    throw new Error(
      `入力セーブ ${path} がない。ローカルのセーブは成果物のため、OSM取込からの再生成が必要。`
        + `取込手順は docs/features/osm-passenger-import.md、各段の source と output は data/maps/*.yaml にある。`,
    );
  }
  return parseSaveFile(fs.readFileSync(path, "utf8"));
}
