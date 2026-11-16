import type { MapState } from "./model";
import { assertAllAdjacentConnections, formationWarnings, type FormationVehicle } from "./fleet";
import { getVehicleLocation } from "./vehicleRows";

export type StockEditingCommand =
  | {type:"formation.setPolicy";formationId:string;policy:"fixed"|"reconfigurable"}
  | {type:"formation.recompose";formationId:string;name:string;vehicles:FormationVehicle[];rowId?:string}
  | {type:"formation.fromRow";formationId:string;name:string;rowId:string};

export function executeStockEditing(state:MapState,command:StockEditingCommand):string {
  const existing=state.fleet.formations.find(f=>f.id===command.formationId);
  const grouped=(id:string)=>state.fleet.trains.some(t=>!t.retired&&(t.coreFormationId||t.coreVehicleId)&&t.formations.some(m=>m.formationId===id));
  if(command.type==="formation.setPolicy") {
    if(!existing||!["fixed","reconfigurable"].includes(command.policy))throw new Error("編成・固定方針が不正です");
    if(grouped(existing.id))throw new Error("運転組成を解除してから管理編成の方針を変更してください");
    existing.compositionPolicy=command.policy;return "管理編成の固定方針を変更しました";
  }
  const row=command.rowId?state.yard?.cuts.find(c=>c.id===command.rowId):undefined;
  if(command.rowId&&(!row||row.move))throw new Error("停止中の車両列を指定してください");
  const vehicles=command.type==="formation.fromRow"?row?.vehicles:command.vehicles;
  if(!vehicles?.length||!command.formationId||!command.name.trim()||new Set(vehicles.map(v=>v.vehicleId)).size!==vehicles.length)throw new Error("編成の名前・車両列が不正です");
  if(state.fleet.vehicleUnits.some(v=>v.id===command.formationId)||state.fleet.trains.some(t=>t.id===command.formationId))throw new Error("編成IDが車両・運転組成と重複しています");
  const selected=new Set(vehicles.map(v=>v.vehicleId));
  if(state.fleet.trains.some(t=>!t.retired&&(t.coreFormationId||t.coreVehicleId)&&t.formations.some(m=>m.vehicleId&&selected.has(m.vehicleId))))throw new Error("運転組成に含まれる個体は組み直せません");
  if(Object.values(state.operationExecutions).some(e=>selected.has(e.formationId)&&["planned","reserved","operating"].includes(e.status)))throw new Error("充当中の個体は組み直せません");
  const affected=state.fleet.formations.filter(f=>f===existing||f.vehicles.some(v=>selected.has(v.vehicleId)));
  for(const formation of affected) {
    if(state.vehiclePlacements.some(p=>p.formationId===formation.id)||state.operatingTrains.some(t=>t.formationId===formation.id&&t.state!=="completed"))throw new Error("配置・運行中の管理編成は組み直せません");
    if(formation.compositionPolicy==="fixed"||grouped(formation.id))throw new Error("固定編成・運転組成を明示解除してから組み直してください");
    if(Object.values(state.operationExecutions).some(e=>e.formationId===formation.id&&["planned","reserved","operating"].includes(e.status)))throw new Error("充当中の編成を組み直せません");

  }
  for(const v of vehicles) {
    if(!state.fleet.vehicleUnits.some(unit=>unit.id===v.vehicleId)||!["forward","reversed"].includes(v.orientation))throw new Error("車両の参照・向きが不正です");
    const location=getVehicleLocation(state,v.vehicleId);
    if(location&&(location.source.kind!=="shunting"||location.id!==command.rowId))throw new Error("他の車両列で使用中です");
  }
  const formed={id:command.formationId,name:command.name.trim(),vehicles:structuredClone(vehicles),warnings:[]};
  assertAllAdjacentConnections(state.fleet,formed);
  for(const f of affected){f.vehicles=f.vehicles.filter(v=>!selected.has(v.vehicleId));f.warnings=formationWarnings(state.fleet,f);}
  if(existing){existing.name=formed.name;existing.vehicles=formed.vehicles;existing.warnings=formationWarnings(state.fleet,existing);}
  else state.fleet.formations.push({...formed,warnings:formationWarnings(state.fleet,formed)});
  const numericId=/^formation-(\d+)$/.exec(command.formationId);
  if(numericId)state.nextFormationId=Math.max(state.nextFormationId,Number(numericId[1])+1);
  return "車両個体のIDと物理位置を維持して管理編成を組み直しました";
}
