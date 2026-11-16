import { getRuntimeFormation, stockMemberId, isOperatingFormation, type StockMember } from "../simulation/fleet";
import type { MapState } from "../simulation/model";
import type { MapCommand } from "../simulation/commands";
import { formatServiceDateUtc, type OperationPart } from "../simulation/serviceModel";

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export function renderOperatingFormationEditor(state: MapState): string {
  return `<section class="panel-section operating-formation-editor"><h3>運転編成</h3>
    <p class="muted">核は物理的な先頭とは別。固定組成は解除するまで一体で配置・充当する。</p>
    ${state.fleet.trains.map(t => `<div class="card"><strong>${esc(t.name)}</strong> · ${t.retired ? "解除済み（履歴）" : isOperatingFormation(t) ? (t.couplingPolicy === "fixed" ? "固定" : "組替可") : "旧併結計画"}<p>${t.formations.map(m => esc(getRuntimeFormation(state.fleet,stockMemberId(m))?.name ?? stockMemberId(m)) + (stockMemberId(m) === (t.coreFormationId ?? t.coreVehicleId) ? "（核）" : "")).join("＋")}</p><button class="operating-formation-edit" data-id="${esc(t.id)}" ${t.retired ? "disabled" : ""}>組成編集</button><button class="operating-formation-release" data-id="${esc(t.id)}">解除</button></div>`).join("")}
    <details class="operating-formation-form"><summary>運転編成を作成・編集</summary>
      <label>名前<input class="operating-formation-name" placeholder="例：固定4＋6"></label>
      <label>組成方針<select class="operating-formation-policy"><option value="fixed">固定</option><option value="reconfigurable">組替可能</option></select></label>
      <p>構成に使う編成、核、前からの順序、向きを指定する。</p>
      ${[...state.fleet.formations,...state.fleet.vehicleUnits.filter(v=>!state.fleet.formations.some(f=>f.vehicles.some(m=>m.vehicleId===v.id))).map(v=>getRuntimeFormation(state.fleet,v.id)!)].map((f,i) => `<div class="operating-member" data-id="${esc(f.id)}" data-kind="${state.fleet.vehicleUnits.some(v=>v.id===f.id) ? "vehicle" : "formation"}" style="display:flex;gap:4px;flex-wrap:wrap;margin:6px 0"><label><input type="checkbox" class="member-use">${esc(f.name)}</label><label>核<input type="radio" name="operating-core" class="member-core"></label><label>順序<input type="number" min="1" class="member-order" value="${i+1}" style="width:45px"></label><select class="member-orientation" aria-label="${esc(f.name)}の向き"><option value="forward">正向き</option><option value="reversed">逆向き</option></select></div>`).join("")}
      <button class="operating-formation-save primary">組成を保存</button><p class="operating-formation-error" role="status"></p>
    </details>
    <details><summary>管理編成と車両列</summary>
    <p>解結しても管理編成の所属は変わらない。停止中の車両列を選び、管理編成への所属を更新できる。</p>
    ${state.fleet.formations.map(f=>`<p>${esc(f.name)} · ${f.compositionPolicy==="fixed"?"固定":"組替可"} <button class="stock-policy" data-id="${esc(f.id)}" data-policy="${f.compositionPolicy==="fixed"?"reconfigurable":"fixed"}">${f.compositionPolicy==="fixed"?"固定解除":"固定する"}</button></p>`).join("")}
    <label>停止中の車両列<select class="stock-row">${(state.yard?.cuts??[]).filter(c=>!c.move).map(c=>`<option value="${esc(c.id)}">${esc(c.name??c.id)}</option>`).join("")}</select></label>
    <label>更新先<select class="stock-target"><option value="">新しい管理編成</option>${state.fleet.formations.map(f=>`<option value="${esc(f.id)}">${esc(f.name)}</option>`).join("")}</select></label>
    <label>編成名<input class="stock-name"></label><button class="stock-from-row">この車両列で管理編成を組み直す</button>
    <p class="stock-error" role="status"></p></details></section>`;
}

export function attachOperatingFormationEditor(root: HTMLElement, state: MapState, dispatch: (c: MapCommand) => boolean): void {
  root.querySelectorAll<HTMLButtonElement>(".stock-policy").forEach(button=>button.addEventListener("click",()=>dispatch({type:"formation.setPolicy",formationId:button.dataset.id!,policy:button.dataset.policy as "fixed"|"reconfigurable"})));
  root.querySelector(".stock-from-row")?.addEventListener("click",()=>{
    const field=(selector:string)=>(root.querySelector(selector) as HTMLInputElement).value;
    let id=field(".stock-target")||`managed-${state.fleet.formations.length+1}`;
    while(!field(".stock-target")&&state.fleet.formations.some(f=>f.id===id))id+="-new";
    dispatch({type:"formation.fromRow",formationId:id,name:field(".stock-name"),rowId:field(".stock-row")});
  });
  const form = root.querySelector<HTMLElement>(".operating-formation-form"); if (!form) return;
  root.querySelectorAll<HTMLButtonElement>(".operating-formation-edit").forEach(button => button.addEventListener("click", () => {
    const group = state.fleet.trains.find(t => t.id === button.dataset.id)!;
    form.dataset.id = group.id; form.setAttribute("open", "");
    form.querySelector<HTMLInputElement>(".operating-formation-name")!.value = group.name;
    form.querySelector<HTMLSelectElement>(".operating-formation-policy")!.value = group.couplingPolicy ?? "reconfigurable";
    form.querySelectorAll<HTMLElement>(".operating-member").forEach(row => {
      const index = group.formations.findIndex(m => stockMemberId(m) === row.dataset.id), member = group.formations[index];
      row.querySelector<HTMLInputElement>(".member-use")!.checked = !!member;
      row.querySelector<HTMLInputElement>(".member-core")!.checked = row.dataset.id === (group.coreFormationId ?? group.coreVehicleId ?? (group.formations[0] ? stockMemberId(group.formations[0]) : undefined));
      row.querySelector<HTMLInputElement>(".member-order")!.value = String(index+1);
      row.querySelector<HTMLSelectElement>(".member-orientation")!.value = member?.orientation ?? "forward";
    });
  }));
  root.querySelectorAll<HTMLButtonElement>(".operating-formation-release").forEach(button => button.addEventListener("click", () => dispatch({type:"operatingFormation.release",id:button.dataset.id!})));
  form.querySelector(".operating-formation-save")!.addEventListener("click", () => {
    try {
      const rows = [...form.querySelectorAll<HTMLElement>(".operating-member")].filter(row => row.querySelector<HTMLInputElement>(".member-use")!.checked);
      const order = (row: HTMLElement) => Number(row.querySelector<HTMLInputElement>(".member-order")!.value);
      if (rows.some(row => !Number.isInteger(order(row)) || order(row)<1) || new Set(rows.map(order)).size !== rows.length) throw new Error("連結順序は重複しない正整数で指定してください");
      const core = rows.find(row => row.querySelector<HTMLInputElement>(".member-core")!.checked)?.dataset.id;
      if (!core) throw new Error("構成に含まれる核編成を選んでください");
      let id = form.dataset.id ?? `operating-${state.fleet.trains.length+1}`;
      while (!form.dataset.id && state.fleet.trains.some(t => t.id === id)) id += "-new";
      dispatch({type:"operatingFormation.set",id,name:form.querySelector<HTMLInputElement>(".operating-formation-name")!.value,coreFormationId:state.fleet.formations.some(f=>f.id===core) ? core : undefined,coreVehicleId:state.fleet.vehicleUnits.some(v=>v.id===core) ? core : undefined,couplingPolicy:form.querySelector<HTMLSelectElement>(".operating-formation-policy")!.value as "fixed"|"reconfigurable",members:rows.sort((a,b)=>order(a)-order(b)).map((row):StockMember=>row.dataset.kind==="vehicle"?{kind:"vehicle",vehicleId:row.dataset.id!,orientation:row.querySelector<HTMLSelectElement>(".member-orientation")!.value as "forward"|"reversed"}:{formationId:row.dataset.id!,orientation:row.querySelector<HTMLSelectElement>(".member-orientation")!.value as "forward"|"reversed"})});
    } catch(error) { form.querySelector(".operating-formation-error")!.textContent=(error as Error).message; }
  });
}

export function renderDutyAllocator(state: MapState, report = ""): string {
  return `<section class="panel-section"><h3>運用へ自動充当</h3><label>運用開始日<input id="auto-duty-date" type="date" value="${formatServiceDateUtc(state.clock.currentTimeMs)}"></label><button id="auto-duty-allocate" class="primary">編成を自動充当して運行を予定</button><p>配置・全長・軌間・運転日を検査し、同じ運用には同じ編成を充当する。</p><pre style="white-space:pre-wrap" role="status">${esc(report)}</pre></section>`;
}

export function renderOperationCouplingEditor(state: MapState, id: string): string {
  const op=state.operations[id]; if(!op) return "";
  const label=(operationId:string,stopId:string)=>{
    const stop=state.operations[operationId]?.stops.find(s=>s.id===stopId);
    return state.stations.find(s=>s.sections.some(section=>section.id===stop?.sectionId))?.name??stopId;
  };
  return `<section class="panel-section coupling-editor"><h3>区間併結</h3><p>合流地点は自前の停車予定を使い、参照先の分割地点から自分の次地点へ続ける。</p>
    ${(op.parts??[]).filter(p=>p.kind==="coupled").map(p=>`<p>${esc(state.operations[p.operationId]?.name??p.operationId)}：${esc(label(p.operationId,p.fromStopId))} → ${esc(label(p.operationId,p.toStopId))}</p>`).join("")}
    ${op.parts?'<button class="coupling-clear">区間参照を解除</button>':''}
    <label><input type="checkbox" class="coupling-reference-only"> 基準運行の区間だけを参照（機関車交換など）</label>
    <label>自分の合流地点<select class="coupling-after">${op.stops.map(s=>`<option value="${esc(s.id)}">${esc(label(id,s.id))}</option>`).join("")}</select></label>
    <label>基準となる運行<select class="coupling-operation"><option value="">選択</option>${Object.values(state.operations).filter(o=>o.id!==id).map(o=>`<option value="${esc(o.id)}">${esc(o.name)}</option>`).join("")}</select></label>
    <label>基準運行の合流地点<select class="coupling-from"></select></label><label>基準運行の分割地点<select class="coupling-to"></select></label>
    <label>連結順（基準0、前方は負、後方は正）<input type="number" value="1" class="coupling-order"></label>
    <label>編成の向き<select class="coupling-orientation"><option value="forward">正向き</option><option value="reversed">逆向き</option></select></label>
    <button class="coupling-save primary">併結区間を追加</button><p class="coupling-error" role="status"></p></section>`;
}

export function attachOperationCouplingEditor(root: HTMLElement,state:MapState,id:string,dispatch:(c:MapCommand)=>boolean):void {
  const editor=root.querySelector<HTMLElement>(".coupling-editor");if(!editor)return;
  const field=(name:string)=>editor.querySelector<HTMLInputElement|HTMLSelectElement>(name)!;
  field(".coupling-operation").addEventListener("change",()=>{
    const target=state.operations[field(".coupling-operation").value];
    const options=(target?.stops??[]).map(s=>`<option value="${esc(s.id)}">${esc(state.stations.find(st=>st.sections.some(sec=>sec.id===s.sectionId))?.name??s.id)}</option>`).join("");
    field(".coupling-from").innerHTML=options;field(".coupling-to").innerHTML=options;
  });
  editor.querySelector(".coupling-clear")?.addEventListener("click",()=>dispatch({type:"operation.setParts",operationId:id,parts:null}));
  editor.querySelector(".coupling-save")!.addEventListener("click",()=>{
    try{
      const op=state.operations[id],anchor=field(".coupling-after").value;
      if((editor.querySelector(".coupling-reference-only") as HTMLInputElement).checked){
        dispatch({type:"operation.setParts",operationId:id,parts:[{kind:"coupled",operationId:field(".coupling-operation").value,fromStopId:field(".coupling-from").value,toStopId:field(".coupling-to").value,couplingOrder:Number(field(".coupling-order").value),orientation:field(".coupling-orientation").value as "forward"|"reversed"}]});return;
      }
      const existing:{anchor:string;part:OperationPart}[]=[];
      for(let i=0;i<(op.parts?.length??0);i++)if(op.parts![i].kind==="coupled") {
        const previous=op.parts![i-1];if(previous?.kind!=="own")throw new Error("連続する参照区間の編集は、先に参照を解除してください");
        existing.push({anchor:previous.stopIds.at(-1)!,part:op.parts![i]});
      }
      if(existing.some(e=>e.anchor===anchor))throw new Error("同じ合流地点に参照区間があります");
      existing.push({anchor,part:{kind:"coupled",operationId:field(".coupling-operation").value,fromStopId:field(".coupling-from").value,toStopId:field(".coupling-to").value,couplingOrder:Number(field(".coupling-order").value),orientation:field(".coupling-orientation").value as "forward"|"reversed"}});
      existing.sort((a,b)=>op.stops.findIndex(s=>s.id===a.anchor)-op.stops.findIndex(s=>s.id===b.anchor));
      const parts:OperationPart[]=[];let cursor=0;
      for(const entry of existing){const end=op.stops.findIndex(s=>s.id===entry.anchor);parts.push({kind:"own",stopIds:op.stops.slice(cursor,end+1).map(s=>s.id)},entry.part);cursor=end+1;}
      if(cursor<op.stops.length)parts.push({kind:"own",stopIds:op.stops.slice(cursor).map(s=>s.id)});
      dispatch({type:"operation.setParts",operationId:id,parts});
    }catch(error){editor.querySelector(".coupling-error")!.textContent=(error as Error).message;}
  });
}
