import type { MapState, Station, StopPositionRule } from "../simulation/model";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function row(state: MapState, rule: StopPositionRule): string {
  const number = (name: string, label: string, value?: number) => `<label>${label}<input name="${name}" type="number" min="0" step="${name === "carCount" ? "1" : "0.1"}" value="${value ?? ""}" placeholder="指定なし"></label>`;
  return `<div class="stop-rule-row" style="border-top:1px solid #aab4bc;padding:8px 0"><div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
    <label>進入方向<select name="direction"><option value="forward" ${rule.direction === "forward" ? "selected" : ""}>距離が増える向き</option><option value="reversed" ${rule.direction === "reversed" ? "selected" : ""}>距離が減る向き</option></select></label>
    <label>運行系統<select name="serviceSystemId"><option value="">指定なし</option>${Object.values(state.serviceSystems).map((s) => `<option value="${esc(s.id)}" ${s.id === rule.serviceSystemId ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
    ${number("carCount", "両数", rule.carCount)}${number("minLengthM", "編成実長の下限（m）", rule.minLengthM)}${number("maxLengthM", "編成実長の上限（m）", rule.maxLengthM)}
    <label>合わせる位置<select name="anchor">${[["front", "先頭"], ["center", "編成中央"], ["rear", "最後尾"]].map(([key, label]) => `<option value="${key}" ${key === rule.anchor ? "selected" : ""}>${label}</option>`).join("")}</select></label>
    ${number("offsetM", "区間始端からの距離（m）", rule.offsetM)}</div><button type="button" class="stop-rule-remove">このルールを削除</button></div>`;
}

export function renderStopRulesEditor(state: MapState, station: Station): string {
  return `<h3>停止位置</h3><p class="complex-help">一致するルールがなければ編成中央を停車区間中央へ合わせる。区間始端は線路距離が小さい端。空欄の条件は指定なし。条件が重なるルールは保存できない。</p>` + station.sections.map((s) => `<details class="stop-rule-editor" data-section="${esc(s.id)}"><summary>線路 ${esc(s.trackId)} · ${s.startM.toFixed(1)}〜${s.endM.toFixed(1)} m · ルール${s.stopRules?.length ?? 0}件</summary><div class="stop-rule-rows">${(s.stopRules ?? []).map((r) => row(state, r)).join("")}</div><button type="button" class="stop-rule-add">ルールを追加</button><button type="button" class="stop-rule-save">停止位置を保存</button><p role="status" class="stop-rule-error"></p></details>`).join("");
}

export function attachStopRulesEditor(root: HTMLElement, state: MapState, save: (sectionId: string, rules: StopPositionRule[]) => void): void {
  for (const editor of root.querySelectorAll<HTMLElement>(".stop-rule-editor")) {
    editor.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (target.classList.contains("stop-rule-remove")) target.closest(".stop-rule-row")?.remove();
      if (target.classList.contains("stop-rule-add")) {
        const section = state.stations.flatMap((s) => s.sections).find((s) => s.id === editor.dataset.section)!;
        editor.querySelector(".stop-rule-rows")!.insertAdjacentHTML("beforeend", row(state, { direction: "forward", anchor: "center", offsetM: (section.endM - section.startM) / 2 }));
      }
      if (!target.classList.contains("stop-rule-save")) return;
      try {
        const rules = [...editor.querySelectorAll<HTMLElement>(".stop-rule-row")].map((element) => {
          const value = (name: string) => element.querySelector<HTMLInputElement | HTMLSelectElement>(`[name="${name}"]`)!.value;
          const rule: StopPositionRule = { direction: value("direction") as StopPositionRule["direction"], anchor: value("anchor") as StopPositionRule["anchor"], offsetM: value("offsetM") === "" ? NaN : Number(value("offsetM")) };
          const system = value("serviceSystemId");
          if (system) rule.serviceSystemId = system;
          for (const key of ["carCount", "minLengthM", "maxLengthM"] as const) if (value(key) !== "") rule[key] = Number(value(key));
          return rule;
        });
        save(editor.dataset.section!, rules);
      } catch (error) { editor.querySelector(".stop-rule-error")!.textContent = error instanceof Error ? error.message : String(error); }
    });
  }
}
