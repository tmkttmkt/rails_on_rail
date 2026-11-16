import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { buildFacilityIndexEntries, createInitialFacilityIndexUiState, selectFacilityIndexEntries } from "../src/ui/facilityIndexPanel";

const run = (s: MapState, c: MapCommand) => executeCommand(s, c).state;

// 旅客ホーム・留置線・グループ外の停車場・駅グループをすべて含む状態。
function mixed(): MapState {
  let s = run(createInitialState(), { type: "track.create", kind: "main", geometry: "straight", points: [{ x: 0, y: 0 }, { x: 600, y: 0 }] });
  s = run(s, { type: "track.create", kind: "side", geometry: "straight", points: [{ x: 0, y: 40 }, { x: 600, y: 40 }] });
  s = run(s, { type: "track.create", kind: "side", geometry: "straight", points: [{ x: 0, y: 80 }, { x: 600, y: 80 }] });
  s = run(s, { type: "track.create", kind: "side", geometry: "straight", points: [{ x: 0, y: 120 }, { x: 600, y: 120 }] });
  s = run(s, { type: "station.createRange", name: "池袋", role: "platform", trackId: "track-1", startPosition: { x: 100, y: 0 }, endPosition: { x: 300, y: 0 } });
  s = run(s, { type: "facility.registerTrack", trackId: "track-2", name: "上福岡留置線" });
  s = run(s, { type: "stationComplex.create", name: "川越市駅構内側線" });
  const complexId = s.stationComplexes[0].id;
  s = run(s, { type: "station.register", station: { complexId, name: "西側待機線群", role: "stabling", basis: "layout", sections: [{ trackId: "track-3", startM: 0, endM: 600 }] } });
  s = run(s, { type: "specialFacility.create", facility: { complexId, name: "南側洗車機", kind: "washer", position: { x: 300, y: 120 } } });
  return s;
}

describe("施設一覧", () => {
  it("駅グループ・停車場・特殊施設を一度ずつ並べ、停車場は役割順にする", () => {
    const s = mixed();
    const entries = buildFacilityIndexEntries(s);
    // 同じ場所が二度出ない。停車場は停車場として一度だけ数える。
    expect(entries).toHaveLength(1 + s.stations.length + s.specialFacilities.length);
    expect(entries.filter((e) => e.name === "西側待機線群")).toHaveLength(1);

    expect(entries.filter((e) => e.category === "complex").map((e) => e.name)).toEqual(["川越市駅構内側線"]);
    // 停車場はSTATION_ROLESの順。旅客ホームが先、用途未確認が後になる。
    expect(entries.filter((e) => e.category === "station").map((e) => e.role)).toEqual(["platform", "stabling", "unknown"]);

    const platform = entries.find((e) => e.name === "池袋")!;
    expect(platform.category).toBe("station");
    expect(platform.detail).toContain("旅客ホーム");
    expect(platform.detail).toContain("グループ外");
    expect(platform.placeId).toBe(s.stations.find((st) => st.name === "池袋")!.id);

    const stabling = entries.find((e) => e.name === "西側待機線群")!;
    expect(stabling.detail).toContain("留置線");
    expect(stabling.detail).toContain("川越市駅構内側線");

    const facility = entries.find((e) => e.name === "南側洗車機")!;
    expect(facility.category).toBe("special");
    expect(facility.detail).toContain("洗車機");

    // 建設タブで登録した側線は役割が未設定のまま停車場として並ぶ。
    const registered = entries.find((e) => e.name === "上福岡留置線")!;
    expect(registered.category).toBe("station");
    expect(registered.role).toBe("unknown");
  });

  it("名称と区分で絞り込み、件数を区分ごとに数える", () => {
    const entries = buildFacilityIndexEntries(mixed());
    const all = selectFacilityIndexEntries(entries, createInitialFacilityIndexUiState());
    expect(all.counts).toEqual({ complex: 1, station: 3, special: 1 });
    expect(all.listed).toHaveLength(5);

    const onlyFacilities = selectFacilityIndexEntries(entries, { query: "", category: "special" });
    expect(onlyFacilities.listed.map((e) => e.name)).toEqual(["南側洗車機"]);
    // 区分で絞っても、件数は全区分を数え続ける。
    expect(onlyFacilities.counts.station).toBe(3);

    // 名称だけでなく役割・所属グループの語でも当たる。並びは区分の順を保つ。
    expect(selectFacilityIndexEntries(entries, { query: "上福岡", category: "all" }).listed.map((e) => e.name)).toEqual(["上福岡留置線"]);
    expect(selectFacilityIndexEntries(entries, { query: "川越市", category: "all" }).listed.map((e) => e.category)).toEqual(["complex", "station", "special"]);
    expect(selectFacilityIndexEntries(entries, { query: "存在しない", category: "all" }).listed).toHaveLength(0);
  });
});
