import { SPECIAL_FACILITY_LABELS, STATION_ROLES, type MapState, type Point, type Station, type StationRole } from "../simulation/model";
import { PLACE_COLORS } from "../simulation/stationPlaces";
import type { MapCommand } from "../simulation/commands";
import { attachSpecialFacilityEvents, specialFacilityEditorHtml } from "./specialFacilityPanel";
import { placeRoleLabel } from "./stationPlacePanel";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// 理想の階層のうち今あるもの。施設（転車台・ハンプ・洗車機）、領域（ホーム・駅舎）、信号は未実装。
export const FACILITY_INDEX_CATEGORIES = ["all", "complex", "station", "special"] as const;
export type FacilityIndexCategory = typeof FACILITY_INDEX_CATEGORIES[number];
type EntryCategory = Exclude<FacilityIndexCategory, "all">;
const CATEGORY_LABELS: Record<FacilityIndexCategory, string> = { all: "すべて", complex: "駅グループ", station: "停車場", special: "特殊施設" };
const ENTRY_CATEGORIES: readonly EntryCategory[] = ["complex", "station", "special"];
/** 行の印。役割ごとの一文字で、色は地図の色面と同じ`PLACE_COLORS`を使う。 */
const ROLE_MARKS: Record<StationRole, string> = {
  platform: "駅", stabling: "留", headshunt: "引", maintenance: "保", workshop: "庫", "signal-box": "信", unknown: "？",
};
const COMPLEX_COLOR = "#486c87";
// 46駅規模で毎回全行を作らない。残りは検索で絞り込む。
const MAX_ROWS = 60;

export interface FacilityIndexUiState { query: string; category: FacilityIndexCategory }
export const createInitialFacilityIndexUiState = (): FacilityIndexUiState => ({ query: "", category: "all" });

export interface FacilityIndexEntry { category: EntryCategory; role?: StationRole; mark: string; color: string; name: string; detail: string; keywords: string; complexId?: string; placeId?: string }
type Entry = FacilityIndexEntry;

const lengths = (station: Station): number[] => station.sections.map((section) => section.endM - section.startM);
const extent = (station: Station): string => station.unresolvedReason ? "ホーム未確定"
  : station.sections.length ? `停車区間 ${station.sections.length}本 · 最長 ${Math.max(...lengths(station)).toFixed(0)} m` : "停車区間なし";

export function buildFacilityIndexEntries(state: MapState): Entry[] {
  const entries: Entry[] = [];
  const complexName = (id: string | undefined) => (id ? state.stationComplexes.find((g) => g.id === id)?.name ?? "" : "グループ外");
  for (const group of state.stationComplexes) {
    const stations = state.stations.filter((s) => s.complexId === group.id);
    const facilities = state.specialFacilities.filter((f) => f.complexId === group.id);
    entries.push({ category: "complex", mark: "群", color: COMPLEX_COLOR, name: group.name, detail: `駅グループ · 停車場${stations.length} · 特殊施設${facilities.length}`, keywords: group.name, complexId: group.id });
  }
  // 停車場は役割の並び順で出す。旅客駅も留置線も同じ停車場として扱う。
  for (const role of STATION_ROLES) for (const station of state.stations.filter((s) => s.role === role)) {
    const parent = complexName(station.complexId);
    entries.push({
      category: "station", role, mark: ROLE_MARKS[role], color: PLACE_COLORS[role], name: station.name,
      detail: `${placeRoleLabel(role)} · ${new Set(station.sections.map((section) => section.trackId)).size}線 · ${extent(station)} · ${parent}`,
      keywords: `${station.name} ${placeRoleLabel(role)} ${parent}`, placeId: station.id,
    });
  }
  for (const facility of state.specialFacilities) {
    const parent = complexName(facility.complexId);
    const label = SPECIAL_FACILITY_LABELS[facility.kind];
    entries.push({
      category: "special", mark: label[0], color: "#8c5960", name: facility.name,
      detail: `${label} · ${parent}`,
      keywords: `${facility.name} ${label} ${parent}`, placeId: facility.id,
    });
  }
  return entries;
}

// 検索語と区分の絞り込み。描画と分けて単体で検査できるようにする。
export function selectFacilityIndexEntries(entries: Entry[], ui: FacilityIndexUiState): { matched: Entry[]; counts: Record<EntryCategory, number>; listed: Entry[]; shown: Entry[] } {
  const query = ui.query.trim().toLowerCase();
  const matched = query ? entries.filter((e) => e.keywords.toLowerCase().includes(query)) : entries;
  const counts = Object.fromEntries(ENTRY_CATEGORIES.map((c) => [c, matched.filter((e) => e.category === c).length])) as Record<EntryCategory, number>;
  const listed = ui.category === "all" ? matched : matched.filter((e) => e.category === ui.category);
  return { matched, counts, listed, shown: listed.slice(0, MAX_ROWS) };
}

// 施設タブの入口。駅グループ・停車場を同じ一覧で扱い、選択は呼び出し側の移動処理へ渡す。
export function renderFacilityIndexPanel(
  root: HTMLElement,
  state: MapState,
  ui: FacilityIndexUiState,
  selectedPlaceId: string | null,
  selectComplex: (complexId: string) => void,
  selectPlace: (placeId: string) => void,
  command: (c: MapCommand) => void,
  refresh: () => void,
  cameraPosition: () => Point,
): void {
  const entries = buildFacilityIndexEntries(state);
  const { matched, counts, listed, shown } = selectFacilityIndexEntries(entries, ui);
  root.hidden = false;
  root.classList.toggle("empty", entries.length === 0);
  const signature = JSON.stringify(["index", ui.query, ui.category, selectedPlaceId, counts, listed.length, shown.map((e) => [e.category, e.role, e.complexId, e.placeId, e.name, e.detail])]);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;

  const rowHtml = (entry: Entry) => `<button class="area-row facility-row ${entry.placeId && entry.placeId === selectedPlaceId ? "active" : ""}"`
    + (entry.complexId ? ` data-complex-id="${esc(entry.complexId)}"` : ` data-place-id="${esc(entry.placeId!)}"`)
    + `><span class="area-number" style="background:${entry.color}">${esc(entry.mark)}</span><span><strong>${esc(entry.name)}</strong><small>${esc(entry.detail)}</small></span></button>`;
  // 停車場は数が多いため、区分見出しの下をさらに役割で小見出しに分ける。
  const section = (category: EntryCategory): string => {
    const rows = shown.filter((entry) => entry.category === category);
    if (!rows.length) return "";
    const heading = ui.category === "all" ? `<p class="facility-section">${CATEGORY_LABELS[category]} ${counts[category]}</p>` : "";
    if (category !== "station") return heading + rows.map(rowHtml).join("");
    let html = heading, role: string | undefined;
    for (const entry of rows) {
      if (entry.role !== role) { role = entry.role; html += `<p class="facility-subsection">${placeRoleLabel(role!)} ${rows.filter((e) => e.role === role).length}</p>`; }
      html += rowHtml(entry);
    }
    return html;
  };

  const sections = ENTRY_CATEGORIES.map(section).join("");
  root.innerHTML = `<div class="facility-head"><h2>施設</h2></div>`
    + `<p class="complex-help">駅グループ・停車場・特殊施設を探す。選ぶと地図がその場所へ移動し、内容を編集できる。</p>`
    + `<input id="facility-search" type="search" aria-label="施設を名称で絞り込む" placeholder="名称で絞り込む" maxlength="60" value="${esc(ui.query)}">`
    + `<div class="facility-filter" role="group" aria-label="施設の区分">${FACILITY_INDEX_CATEGORIES.map((category) => `<button data-facility-category="${category}" class="${category === ui.category ? "active" : ""}">${CATEGORY_LABELS[category]} ${category === "all" ? matched.length : counts[category]}</button>`).join("")}</div>`
    + (entries.length
      ? `<div class="area-list facility-index-list">${sections || `<p class="complex-help">該当する場所がない。</p>`}</div>`
        + (listed.length > shown.length ? `<small>他 ${listed.length - shown.length} 件。検索で絞り込む。</small>` : "")
      : `<p class="complex-help">まだ停車場がない。駅・側線の新設は「建設」タブで行う。</p>`)
    + `<details><summary>特殊施設を配置する</summary>${specialFacilityEditorHtml(state, cameraPosition())}</details>`
    + `<details><summary>新しい駅グループを作る</summary><input id="new-complex-name" placeholder="駅グループの名称" maxlength="60"><button id="complex-create">グループを作成</button></details>`;
  attachSpecialFacilityEvents(root, cameraPosition, command);

  const search = root.querySelector<HTMLInputElement>("#facility-search")!;
  search.addEventListener("input", () => {
    ui.query = search.value;
    const caret = search.selectionStart ?? search.value.length;
    refresh();
    // 再構築で入力欄が差し替わるため、キャレット位置を復元する。
    const next = root.querySelector<HTMLInputElement>("#facility-search");
    if (next) { next.focus(); next.setSelectionRange(caret, caret); }
  });
  root.querySelectorAll<HTMLButtonElement>("[data-facility-category]").forEach((button) => button.addEventListener("click", () => {
    ui.category = button.dataset.facilityCategory as FacilityIndexCategory;
    refresh();
  }));
  root.querySelectorAll<HTMLButtonElement>("[data-place-id]").forEach((button) => button.addEventListener("click", () => selectPlace(button.dataset.placeId!)));
  root.querySelectorAll<HTMLButtonElement>("[data-complex-id]").forEach((button) => button.addEventListener("click", () => selectComplex(button.dataset.complexId!)));
  root.querySelector("#complex-create")!.addEventListener("click", () => command({ type: "stationComplex.create", name: root.querySelector<HTMLInputElement>("#new-complex-name")!.value }));
}
