import { resolveStop, getResolvedRoute } from "../simulation/stopPosition";
import type { MapState } from "../simulation/model";
import { getOperations, getRoutes } from "../simulation/selectors";
import { getOperationPreflightInspection } from "./uiHelpers";
import { formatTimeWithDayOffset, type OperationStopTime, type ServiceCalendar } from "../simulation/serviceModel";

export interface ScheduleUiState {
  selectedOperationId?: string; isCreatingOperation: boolean; editingOperationId?: string;
  draftName?: string; draftOpNumber?: string; draftRouteId?: string; draftCalendar?: ServiceCalendar;
  draftStopTimes?: OperationStopTime[]; draftServiceSystemId?: string; duplicateShiftMinutes?: number;
}
export function createInitialScheduleUiState(): ScheduleUiState {
  return { isCreatingOperation: false, draftCalendar: { weekdays: [1,2,3,4,5] } };
}
const weekdays = ["日","月","火","水","木","金","土"];
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function options(state: MapState, id?: string): string {
  return '<option value="">未所属</option>'+Object.values(state.serviceSystems).map(sys =>
    `<option value="${esc(sys.id)}" ${sys.id===id?'selected':''}>${esc(sys.name)}（${sys.lineIds.map(id=>esc(state.lines[id]?.name??id)).join('・')}）</option>`).join('');
}
function badge(state: MapState, id?: string): string {
  return `<span class="badge">${esc(id ? state.serviceSystems[id]?.name ?? id : '未所属')}</span>`;
}
export function renderScheduleLeftPanel(state: MapState, ui: ScheduleUiState): string {
  const operations=getOperations(state);
  return `<div class="panel-section"><p class="eyebrow">運行一覧 (${operations.length})</p>
    <button id="op-create-open" data-testid="op-create-open" class="flat-action">＋ 運行追加</button>
    ${operations.map(op=>`<div class="card clickable ${ui.selectedOperationId===op.id?'active':''}" data-operation-id="${esc(op.id)}" data-testid="operation-card-${esc(op.id)}" style="padding:10px;margin-top:8px">
      <strong>${esc(op.name)}</strong> ${esc(op.operationNumber??'')} ${badge(state,op.serviceSystemId)}
      ${op.requiresReview?'<span class="badge danger">要確認</span>':''}
      <p>${formatTimeWithDayOffset(op.stops[0]?.departureTime,op.stops[0]?.dayOffset)} → ${formatTimeWithDayOffset(op.stops.at(-1)?.arrivalTime,op.stops.at(-1)?.dayOffset)}</p>
      <small>${op.calendar.weekdays.map(d=>weekdays[d]).join('・')} / ${op.stops.length}地点</small>
    </div>`).join('')}</div>`;
}
export function renderScheduleRightPanel(state: MapState, ui: ScheduleUiState): string {
  const editing=ui.editingOperationId?state.operations[ui.editingOperationId]:undefined;
  if(ui.isCreatingOperation || editing) {
    const routeId=editing?.id??ui.draftRouteId;
    const route=editing?.parts ? { ...editing, stops: editing.stops.map(s => resolveStop(state, s)) } : getResolvedRoute(state,routeId);
    const calendar=ui.draftCalendar??editing?.calendar??{weekdays:[1,2,3,4,5]};
    const systemId=ui.draftServiceSystemId??editing?.serviceSystemId;
    const times=ui.draftStopTimes??route?.stops.map(st=>({...st,routeStopId:st.id,dayOffset:st.dayOffset??0}))??[];
    const inspection=route && route.stops.length>=2 ? getOperationPreflightInspection(state,{routeId:route.id,calendar,stopTimes:times,serviceSystemId:systemId||undefined}):undefined;
    return `<div class="panel-section" style="max-height:calc(100vh - 120px);overflow:auto">
      <p class="eyebrow">${editing?'運行編集':'新規運行作成'}</p>
      <label>運行名<input id="op-name-input" data-testid="op-name-input" value="${esc(ui.draftName??editing?.name??'')}"></label>
      <label>列車番号<input id="op-number-input" data-testid="op-number-input" value="${esc(ui.draftOpNumber??editing?.operationNumber??'')}"></label>
      <p>${editing?'この運行の停車予定・走行区間':'既存運行から停車予定・経路をコピー（任意）'}</p>
      <select id="op-route-select" data-testid="op-route-select" ${editing?'disabled':''} style="width:100%">
        <option value="">空の運行を作成</option>${getRoutes(state).map(r=>`<option value="${esc(r.id)}" ${r.id===routeId?'selected':''}>${esc(r.name)}</option>`).join('')}
      </select>
      <button id="op-create-route-shortcut" class="ghost" ${editing?'':'disabled'}>${editing?'停車予定・経路を編集':'保存後に停車予定を設定'}</button>
      ${!route?.stops.length?'<p>経路未設定（使用不可）。この状態でも運行を保存できます。</p>':''}
      <div style="margin:12px 0"><label for="op-system-select">運行系統（任意）</label><select id="op-system-select" style="width:100%">${options(state,systemId)}</select></div>
      <fieldset><legend>運行日カレンダー</legend>
        ${weekdays.map((label,day)=>`<label style="display:inline-flex;gap:3px"><input type="checkbox" class="op-weekday-checkbox" data-day="${day}" ${calendar.weekdays.includes(day)?'checked':''}>${label}</label>`).join('')}
        <div><button id="op-cal-all" class="ghost">全日</button><button id="op-cal-weekday" class="ghost">平日</button><button id="op-cal-weekend" class="ghost">休日</button></div>
      </fieldset>
      ${inspection?`<p data-testid="op-preflight-status" class="preflight-status ${inspection.valid?'success':'error'}">${inspection.valid?'運行時刻順当':esc(inspection.errors[0]?.message??'時刻を確認してください')}</p>`:''}
      <p class="eyebrow">各駅着発時刻・日跨ぎ設定 (dayOffset)</p>
      <table style="width:100%"><thead><tr><th>駅名</th><th>着</th><th>発</th><th>日跨ぎ</th></tr></thead><tbody>
      ${(route?.stops??[]).map((st,i)=>`<tr><td>${esc(state.stations.find(s=>s.id===st.stationId)?.name??st.stationId)} ${st.commercialType==='pass'?'通過':'停車'}</td>
        <td><input type="time" step="1" class="op-arr-input" data-index="${i}" value="${times[i]?.arrivalTime??''}" ${i===0?'disabled':''}></td>
        <td><input type="time" step="1" class="op-dep-input" data-index="${i}" value="${times[i]?.departureTime??''}" ${i===route!.stops.length-1?'disabled':''}></td>
        <td><input type="number" min="0" class="op-dayoffset-input" data-index="${i}" value="${times[i]?.dayOffset??0}" style="width:45px"></td></tr>`).join('')}
      </tbody></table>
      <div style="display:flex;gap:8px;margin-top:12px"><button id="op-save-submit" data-testid="op-save-submit" class="primary">保存</button><button id="op-save-cancel" data-testid="op-save-cancel" class="ghost">キャンセル</button></div>
    </div>`;
  }
  const op=ui.selectedOperationId?state.operations[ui.selectedOperationId]:undefined;
  if(!op) return '<div class="panel-section"><p class="muted">左パネルから運行を選択してください。</p></div>';
  const route=getResolvedRoute(state,op.id);
  return `<div class="panel-section" style="max-height:calc(100vh - 120px);overflow:auto">
    <h3>${esc(op.name)} ${esc(op.operationNumber??'')}</h3>${badge(state,op.serviceSystemId)}
    <div style="display:flex;gap:4px;flex-wrap:wrap;margin:12px 0">
      <button id="op-add-route-btn" data-testid="op-add-route-btn" class="ghost">停車予定・経路を編集</button>
      <button id="op-duplicate-btn" data-testid="op-duplicate-btn" class="ghost">運行複製</button>
      <button id="op-edit-btn" data-testid="op-edit-btn" class="ghost">編集</button>
      <button id="op-delete-btn" data-testid="op-delete-btn" class="danger">削除</button>
    </div>
    ${op.requiresReview?'<p class="warning">停車予定・時刻の確認が必要です。<button id="op-mark-reviewed-btn" data-testid="op-mark-reviewed-btn">確認済みにする</button></p>':''}
    <label for="op-detail-system-select">運行系統</label><select id="op-detail-system-select" data-op-id="${esc(op.id)}" style="width:100%">${options(state,op.serviceSystemId)}</select>
    <p>運行日：${op.calendar.weekdays.map(d=>weekdays[d]).join('・')}</p>
    <p class="eyebrow">各駅時刻表</p><table style="width:100%"><thead><tr><th>駅名</th><th>着時刻</th><th>発時刻</th><th>日跨ぎ</th></tr></thead><tbody>
      ${(route?.stops??[]).map(st=>`<tr><td>${esc(state.stations.find(s=>s.id===st.stationId)?.name??st.stationId)}</td><td>${st.arrivalTime??'—'}</td><td>${st.departureTime??'—'}</td><td>${st.dayOffset??0}</td></tr>`).join('')}
    </tbody></table>
  </div>`;
}
