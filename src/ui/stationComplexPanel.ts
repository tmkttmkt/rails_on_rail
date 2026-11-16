import { SPECIAL_FACILITY_LABELS, type MapState, type Point, type TrackRange } from "../simulation/model";
import { attachSpecialFacilityEvents, specialFacilityEditorHtml } from "./specialFacilityPanel";
import { trackLength } from "../simulation/yard";
import { PLACE_COLORS } from "../simulation/stationPlaces";
import type { MapCommand } from "../simulation/commands";
import { attachPlaceEditorEvents, findPlace, placeEditorHtml, placeRoleLabel, placeTypeLabel } from "./stationPlacePanel";
const esc = (s: string) => s.replace(/[&<>"']/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));

/** グループに所属する停車場。一覧と地図の番号で同じ並びを使う。 */
function members(state: MapState, complexId: string): { id: string; name: string; role: string; ranges: TrackRange[]; stops: number; longest: number }[] {
  return [
    ...state.stations.filter((s) => s.complexId === complexId).map((s) => ({ id: s.id, name: s.name, role: s.role as string, ranges: s.sections, stops: s.sections.length, longest: Math.max(0, ...s.sections.map((section) => section.endM - section.startM)) })),
  ];
}

export function renderStationComplexPanel(root: HTMLElement,state: MapState,complexId: string|null,placeId:string|null,selectedStationId:string|null,selectedTrackIds:string[],select:(complexId:string|null,placeId?:string)=>void,command:(c:MapCommand)=>void,cameraPosition:()=>Point,openConstruction:(stationId:string)=>void):void {
  // グループを選んだときだけの構内編集。未選択の一覧はfacilityIndexPanelが受け持つ。
  const group=state.stationComplexes.find((g)=>g.id===complexId) ?? null;
  if (!group) return;
  root.hidden=false;root.classList.remove("empty");
  const list=members(state,group.id);
  const place=list.some((m)=>m.id===placeId)?findPlace(state,placeId):null;
  const facilities=state.specialFacilities.filter((f)=>f.complexId===group.id);
  const facility=facilities.find((f)=>f.id===placeId);
  // グループ外で選択中の停車場は、このグループへ入れる候補にする。
  const candidate=state.stations.find((s)=>s.id===selectedStationId && !s.complexId);
  // 誰も所有していない側線区間だけを、新しい停車場の候補にする。
  let unowned=state.tracks.filter((t)=>selectedTrackIds.includes(t.id) && t.kind==="side").map((t)=>({trackId:t.id,startM:0,endM:trackLength(state,t.id)}));
  for(const range of state.stations.flatMap((s)=>s.sections))unowned=unowned.flatMap((r)=>r.trackId!==range.trackId?[r]:[{...r,endM:Math.min(r.endM,range.startM)},{...r,startM:Math.max(r.startM,range.endM)}].filter((p)=>p.endM-p.startM>.01));
  const signature=JSON.stringify(["complex",state.stationComplexes,list,place,facilities,facility,candidate?.id,unowned,state.serviceSystems]); if(root.dataset.signature===signature)return;root.dataset.signature=signature;

  const rows=list.map((m,i)=>`<button class="area-row ${m.id===placeId?"active":""}" data-place-id="${esc(m.id)}"><span class="area-number" style="background:${PLACE_COLORS[m.role as keyof typeof PLACE_COLORS]}">${i+1}</span><span><strong>${esc(m.name)}</strong><small>${placeRoleLabel(m.role)} · ${new Set(m.ranges.map((r)=>r.trackId)).size}線 · ${m.stops?`停車地点${m.stops} · 最長${m.longest.toFixed(0)}m`:"停車区間なし"}</small></span></button>`).join("");

  root.innerHTML=`<div class="facility-head"><h2>駅グループ</h2><button id="complex-back" class="facility-close" aria-label="施設一覧へ戻る" title="施設一覧へ戻る">×</button></div>`
    + `<select id="complex-select" aria-label="駅グループ">${state.stationComplexes.map((g)=>`<option value="${esc(g.id)}" ${g.id===group.id?"selected":""}>${esc(g.name)}</option>`).join("")}</select><button id="complex-focus">構内全体を見る</button>`
    + `<label>グループ名<input id="complex-name" value="${esc(group.name)}" maxlength="60"></label><button id="complex-rename">グループ名を変更</button>`
    + `<p class="complex-help">駅グループに停車場と特殊施設をまとめる。停車場の色面は所有する線路区間から作った表示範囲。</p>`
    + (list.length||facilities.length?"":`<details><summary>このグループを削除</summary><p>所属のない空のグループを削除する。</p><button id="complex-delete" class="danger">グループを削除</button></details>`)
    + `<h3>停車場 ${list.length}</h3><div class="area-list">${rows||`<p class="complex-help">所属する停車場がない。</p>`}</div>`
    + `<h3>特殊施設 ${facilities.length}</h3><div class="area-list">${facilities.map((f)=>`<button class="area-row ${f.id===placeId?"active":""}" data-place-id="${esc(f.id)}"><span class="area-number" style="background:#8c5960">${SPECIAL_FACILITY_LABELS[f.kind][0]}</span><span><strong>${esc(f.name)}</strong><small>${SPECIAL_FACILITY_LABELS[f.kind]}</small></span></button>`).join("")||"<p>特殊施設はない。</p>"}</div>`
    + (place?`<div class="area-editor"><h3>選択中の${placeTypeLabel(place)}</h3>${placeEditorHtml(state,place)}</div>`:facility?specialFacilityEditorHtml(state,cameraPosition(),facility):"<p>停車場・特殊施設を選ぶと編集できる。</p>")
    + (facility?"":`<details><summary>特殊施設を配置する</summary>${specialFacilityEditorHtml(state,cameraPosition(),undefined,group.id)}</details>`)
    + (candidate?`<button id="place-attach">選択中の「${esc(candidate.name)}」をこのグループへ入れる</button>`:"")
    + (unowned.length?`<button id="station-from-track">選択中の未所有側線を停車場として登録</button>`:"")
    + `<details><summary>新しい駅グループを作る</summary><input id="new-complex-name" placeholder="駅グループの名称" maxlength="60"><button id="complex-create">グループを作成</button></details>`;

  root.querySelector<HTMLSelectElement>("#complex-select")!.addEventListener("change",(e)=>select((e.target as HTMLSelectElement).value));
  root.querySelector("#complex-back")!.addEventListener("click",()=>select(null));
  root.querySelector("#complex-delete")?.addEventListener("click",()=>command({type:"stationComplex.delete",complexId:group.id}));
  root.querySelector("#complex-rename")!.addEventListener("click",()=>command({type:"stationComplex.rename",complexId:group.id,name:root.querySelector<HTMLInputElement>("#complex-name")!.value}));
  root.querySelector("#complex-focus")!.addEventListener("click",()=>select(group.id));
  root.querySelectorAll<HTMLButtonElement>("[data-place-id]").forEach((button)=>button.addEventListener("click",()=>select(group.id,button.dataset.placeId!)));
  root.querySelector("#complex-create")!.addEventListener("click",()=>command({type:"stationComplex.create",name:root.querySelector<HTMLInputElement>("#new-complex-name")!.value}));
  root.querySelector("#place-attach")?.addEventListener("click",()=>command({type:"station.setComplex",stationId:candidate!.id,complexId:group.id}));
  root.querySelector("#station-from-track")?.addEventListener("click",()=>command({type:"station.register",station:{name:"用途未確認の側線",role:"unknown",complexId:group.id,basis:"layout",sections:unowned}}));
  attachSpecialFacilityEvents(root,cameraPosition,command,facility);
  if(place)attachPlaceEditorEvents(root,state,place,command,openConstruction);
}
