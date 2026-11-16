import { STATION_ROLES, STATION_ROLE_LABELS, type MapState, type Station, type StationRole, type TrackRange } from "../simulation/model";
import type { MapCommand } from "../simulation/commands";
import { renderStopRulesEditor, attachStopRulesEditor } from "./stopRulesEditor";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** 停車場の編集用参照。 */
export interface PlaceRef { id: string; name: string; role: string; sections: TrackRange[]; complexId?: string; basis: "source" | "layout"; note?: string; station: Station }

export function findPlace(state: MapState, id: string | null): PlaceRef | null {
  if (!id) return null;
  const station = state.stations.find((s) => s.id === id);
  if (station) return { id, name: station.name, role: station.role, sections: station.sections, complexId: station.complexId, basis: station.basis, note: station.note, station };
  return null;
}
export const placeRoleLabel = (role: string): string => (STATION_ROLE_LABELS as Record<string, string>)[role] ?? role;
export const placeTypeLabel = (_place: PlaceRef): string => "停車場";

/** 停車場の編集欄。一覧から開いた単独表示と、グループ編集の中で同じものを使う。 */
export function placeEditorHtml(state: MapState, place: PlaceRef): string {
  const roles: readonly string[] = STATION_ROLES;
  const tracks = [...new Set(place.sections.map((section) => section.trackId))];
  const note = place.note ? `<br>${esc(place.note)}` : "";
  const stops = place.sections;
  const longest = Math.max(0, ...stops.map((section) => section.endM - section.startM));
  return `<button id="place-open-construction">建設で駅を編集</button><label>名称<input id="place-name" value="${esc(place.name)}" maxlength="60"></label><button id="place-rename">名称を変更</button>`
    + `<label>役割<select id="place-role" aria-label="役割">${roles.map((r) => `<option value="${r}" ${r === place.role ? "selected" : ""}>${placeRoleLabel(r)}</option>`).join("")}</select></label>`
    + `<p>${place.role === "headshunt" || place.role === "unknown" ? "引上げ線・用途未確認には長期留置を割り当てない。" : "所有区間から分岐支障を除いた範囲に車両を置ける。"}</p>`
    + `<p class="complex-help">${tracks.length}線 · ${stops.length ? `停車地点 ${stops.length}箇所 · 最長 ${longest.toFixed(0)} m` : "停車区間なし"}</p>`
    + `<small>${place.basis === "source" ? "元の停車範囲に対応。" : "ゲーム上の仮区分。現地用途の確定ではない。"}${note}</small>`
    + `<label>所属グループ<select id="place-parent" aria-label="所属グループ"><option value="">グループ外</option>${state.stationComplexes.map((g) => `<option value="${esc(g.id)}" ${g.id === place.complexId ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label>`
    + renderStopRulesEditor(state, place.station)
    + `<button id="place-delete" class="danger">この停車場を撤去（線路は残る）</button>`
    + (place.role !== "platform"
      ? `<details><summary>さらに分割</summary><p>所有する線路群を二つへ分ける。</p>${tracks.map((id: string, i: number) => `<label class="area-track-choice"><input type="checkbox" class="place-track-check" value="${esc(id)}" ${i === 0 ? "checked" : ""}>線路 ${esc(id.replace("track-", ""))}</label>`).join("")}<button id="place-split-tracks" ${tracks.length < 2 ? "disabled" : ""}>選んだ線路群を分ける</button>${place.sections.length === 1 ? `<label>区間始端からの分割距離（m）<input id="place-cut" type="number" min="1" max="${place.sections[0].endM - place.sections[0].startM - 1}" step="0.1" value="${((place.sections[0].endM - place.sections[0].startM) / 2).toFixed(1)}"></label><button id="place-split-distance">同じ線路の前後を分ける</button>` : ""}</details>`
      : `<small>旅客ホームの分割・役割変更は停車範囲を先に編集する。</small>`);
}

export function attachPlaceEditorEvents(root: HTMLElement, state: MapState, place: PlaceRef, command: (c: MapCommand) => void, openConstruction: (stationId: string) => void): void {
  const station = place.station;
  attachStopRulesEditor(root, state, (sectionId, rules) => command({ type: "station.section.setStopRules", sectionId, rules }));
  root.querySelector("#place-open-construction")?.addEventListener("click", () => openConstruction(station.id));
  root.querySelector("#place-rename")?.addEventListener("click", () => {
    const name = root.querySelector<HTMLInputElement>("#place-name")!.value;
    command({ type: "station.rename", stationId: station.id, name });
  });
  root.querySelector<HTMLSelectElement>("#place-role")?.addEventListener("change", (event) => {
    const role = (event.target as HTMLSelectElement).value;
    command({ type: "station.setRole", stationId: station.id, role: role as StationRole });
  });
  root.querySelector<HTMLSelectElement>("#place-parent")?.addEventListener("change", (event) => {
    const complexId = (event.target as HTMLSelectElement).value || undefined;
    command({ type: "station.setComplex", stationId: station.id, complexId });
  });
  root.querySelector("#place-delete")?.addEventListener("click", () => command({ type: "station.delete", stationId: station.id }));
  const split = (parts: { name: string; sections: TrackRange[] }[]) => command({ type: "station.split", stationId: station.id, parts: parts.map((p) => ({ ...p, role: station.role })) });
  root.querySelector("#place-split-tracks")?.addEventListener("click", () => {
    const ids = new Set([...root.querySelectorAll<HTMLInputElement>(".place-track-check:checked")].map((e) => e.value));
    split([{ name: `${place.name} A`, sections: place.sections.filter((section) => ids.has(section.trackId)) }, { name: `${place.name} B`, sections: place.sections.filter((section) => !ids.has(section.trackId)) }]);
  });
  root.querySelector("#place-split-distance")?.addEventListener("click", () => {
    const range = place.sections[0], cut = range.startM + Number(root.querySelector<HTMLInputElement>("#place-cut")!.value);
    split([{ name: `${place.name} A`, sections: [{ ...range, endM: cut }] }, { name: `${place.name} B`, sections: [{ ...range, startM: cut }] }]);
  });
}

/** 一覧から停車場を選んだときの単独表示。グループに属していれば構内編集へ入れる。 */
export function renderStationPlacePanel(root: HTMLElement, state: MapState, placeId: string, command: (c: MapCommand) => void, back: () => void, openComplex: (complexId: string) => void, openConstruction: (stationId: string) => void): void {
  const place = findPlace(state, placeId);
  if (!place) return;
  root.hidden = false; root.classList.remove("empty");
  const group = state.stationComplexes.find((g) => g.id === place.complexId);
  const signature = JSON.stringify(["place", place, state.stationComplexes, state.serviceSystems]);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  root.innerHTML = `<div class="facility-head"><h2>${placeTypeLabel(place)}</h2><button id="place-back" class="facility-close" aria-label="施設一覧へ戻る" title="施設一覧へ戻る">×</button></div>`
    + `<p class="facility-selected">選択中 <strong>${esc(place.name)}</strong></p>`
    + (group ? `<button id="place-open-complex">所属グループ「${esc(group.name)}」を開く</button>` : `<p class="complex-help">駅グループに属していない。下の所属グループで入れられる。</p>`)
    + placeEditorHtml(state, place);
  root.querySelector("#place-back")!.addEventListener("click", () => back());
  root.querySelector("#place-open-complex")?.addEventListener("click", () => openComplex(group!.id));
  attachPlaceEditorEvents(root, state, place, command, openConstruction);
}
