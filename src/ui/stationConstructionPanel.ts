import { STATION_ROLE_LABELS, type MapState } from "../simulation/model";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export interface StationConstructionActions {
  select: (stationId: string) => void;
  cancel: () => void;
  merge: () => void;
  remove: () => void;
  openFacility: (stationId: string) => void;
}

export function renderStationConstructionPanel(root: HTMLElement, state: MapState, selectedId: string | null, selectedIds: Set<string>, draftLabel: string | null, actions: StationConstructionActions): void {
  const station = state.stations.find((s) => s.id === selectedId);
  const selected = state.stations.filter((s) => selectedIds.has(s.id));
  const signature = JSON.stringify([station, selected.map((s) => [s.id, s.name]), draftLabel, state.stations.map((s) => [s.id, s.name]), state.serviceSystems]);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  root.innerHTML = `<h2>駅を編集</h2><p class="complex-help">事前の駅選択は不要。端の丸→同じ線路上の新しい端で伸縮。部分のダブルクリックで削除確認。線路上の二点で部分を追加し（分岐をまたぐと線路ごとに分かれる）、対象未指定なら範囲指定後に追加先を選ぶ。Escapeで取消。</p>`
    + `<label>追加先の停車場（任意）<select id="construction-station-select"><option value="">未指定（範囲指定後に選ぶ）</option>${state.stations.map((s) => `<option value="${esc(s.id)}" ${s.id === station?.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>`
    + (station ? `<h3>${esc(station.name)}</h3><p>${STATION_ROLE_LABELS[station.role]} · 停車区間 ${station.sections.length}本</p>`
      + `<div class="area-list">${station.sections.map((section) => `<p class="complex-help">線路 ${esc(section.trackId.replace("track-", ""))}：${section.startM.toFixed(1)}〜${section.endM.toFixed(1)} m（${(section.endM-section.startM).toFixed(1)} m）</p>`).join("") || "<p>停車区間は未設定。</p>"}</div>`
      + `<button id="construction-station-facility">施設の駅ページへ</button>` : `<p>駅の端や部分を直接クリックできる。追加先は後から指定してもよい。</p>`)
    + (draftLabel ? `<p role="status">${esc(draftLabel)}</p><button id="construction-station-cancel">範囲指定を取り消す</button>` : "")
    + (selected.length > 1 ? `<p class="complex-help">選択中：${selected.map((s) => esc(s.name)).join("・")}</p><button id="construction-station-merge">選択した${selected.length}駅を統合</button>` : "")
    // 撤去は一押しで実行する。開いてから押す二段構えにしない。
    + (selected.length ? `<button id="construction-station-delete" class="danger">選択した${selected.length}駅を撤去（線路は残る）</button>` : "");
  root.querySelector<HTMLSelectElement>("#construction-station-select")!.addEventListener("change", (event) => actions.select((event.target as HTMLSelectElement).value));
  root.querySelector("#construction-station-cancel")?.addEventListener("click", actions.cancel);
  root.querySelector("#construction-station-merge")?.addEventListener("click", actions.merge);
  root.querySelector("#construction-station-delete")?.addEventListener("click", actions.remove);
  root.querySelector("#construction-station-facility")?.addEventListener("click", () => actions.openFacility(station!.id));
}
