import { SPECIAL_FACILITY_KINDS, SPECIAL_FACILITY_LABELS, type MapState, type Point, type SpecialFacility, type SpecialFacilityKind } from "../simulation/model";
import type { MapCommand } from "../simulation/commands";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function specialFacilityEditorHtml(state: MapState, position: Point, facility?: SpecialFacility, complexId?: string): string {
  const current = facility?.position ?? position;
  const parent = facility ? facility.complexId : complexId;
  return `<h3>${facility ? "特殊施設の編集" : "特殊施設を配置"}</h3>`
    + `<p class="complex-help">転車台・ハンプ・洗車機の配置を管理する。回転・仕分け・洗浄の動作は未実装。</p>`
    + `<label>名称<input id="special-name" maxlength="60" value="${esc(facility?.name ?? "")}" placeholder="特殊施設の名称"></label>`
    + `<label>種類<select id="special-kind">${SPECIAL_FACILITY_KINDS.map((kind) => `<option value="${kind}" ${kind === facility?.kind ? "selected" : ""}>${SPECIAL_FACILITY_LABELS[kind]}</option>`).join("")}</select></label>`
    + `<label>X（m）<input id="special-x" type="number" step="any" value="${current.x}"></label>`
    + `<label>Y（m）<input id="special-y" type="number" step="any" value="${current.y}"></label>`
    + `<button id="special-camera">地図中央の座標を使う</button>`
    + `<label>所属グループ<select id="special-parent"><option value="">グループ外</option>${state.stationComplexes.map((g) => `<option value="${esc(g.id)}" ${parent === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label>`
    + `<button id="special-save">${facility ? "変更を保存" : "配置する"}</button>`
    + (facility ? `<details><summary>この特殊施設を撤去</summary><p>線路と停車場は残る。</p><button id="special-delete" class="danger">撤去する</button></details>` : "");
}

export function attachSpecialFacilityEvents(root: HTMLElement, cameraPosition: () => Point, command: (c: MapCommand) => void, facility?: SpecialFacility): void {
  root.querySelector("#special-camera")?.addEventListener("click", () => {
    const position = cameraPosition();
    root.querySelector<HTMLInputElement>("#special-x")!.value = String(position.x);
    root.querySelector<HTMLInputElement>("#special-y")!.value = String(position.y);
  });
  root.querySelector("#special-save")?.addEventListener("click", () => {
    const kind = root.querySelector<HTMLSelectElement>("#special-kind")!.value as SpecialFacilityKind;
    const name = root.querySelector<HTMLInputElement>("#special-name")!.value.trim() || SPECIAL_FACILITY_LABELS[kind];
    const x = root.querySelector<HTMLInputElement>("#special-x")!, y = root.querySelector<HTMLInputElement>("#special-y")!;
    const input = { name, kind, position: { x: x.valueAsNumber, y: y.valueAsNumber }, complexId: root.querySelector<HTMLSelectElement>("#special-parent")!.value || undefined };
    command(facility ? { type: "specialFacility.update", facilityId: facility.id, facility: input } : { type: "specialFacility.create", facility: input });
  });
  root.querySelector("#special-delete")?.addEventListener("click", () => command({ type: "specialFacility.delete", facilityId: facility!.id }));
}

export function renderSpecialFacilityPanel(root: HTMLElement, state: MapState, facility: SpecialFacility, cameraPosition: () => Point, command: (c: MapCommand) => void, back: () => void, openComplex: (id: string) => void): void {
  root.hidden = false; root.classList.remove("empty");
  const signature = JSON.stringify(["special", facility, state.stationComplexes]);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  const group = state.stationComplexes.find((g) => g.id === facility.complexId);
  root.innerHTML = `<div class="facility-head"><h2>特殊施設</h2><button id="special-back" class="facility-close" aria-label="施設一覧へ戻る">×</button></div>`
    + (group ? `<button id="special-open-group">所属グループ「${esc(group.name)}」を開く</button>` : "")
    + specialFacilityEditorHtml(state, cameraPosition(), facility);
  root.querySelector("#special-back")!.addEventListener("click", back);
  root.querySelector("#special-open-group")?.addEventListener("click", () => openComplex(group!.id));
  attachSpecialFacilityEvents(root, cameraPosition, command, facility);
}
