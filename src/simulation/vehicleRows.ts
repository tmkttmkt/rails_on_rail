import type { MapState, OperatingTrain, Point } from "./model";
import { getAssignableFormations, getRuntimeFormation, type FormationVehicle } from "./fleet";
import { getCurrentRunFormation } from "./coupledRuntime";

/** A physical row is independent of named management formations. */
export interface VehicleRow { id: string; name?: string; vehicles: FormationVehicle[] }
export interface VehicleRowView extends VehicleRow {
  source: { kind: "placement" | "operating" | "shunting"; id: string };
  position?: Point;
}

export function getVehicleRows(state: MapState): VehicleRowView[] {
  const rows: VehicleRowView[] = [];
  for (const placement of state.vehiclePlacements) {
    const stock = getRuntimeFormation(state.fleet,placement.formationId);
    if (!stock) throw new Error("配置対象の車両・編成がありません");
    rows.push({id:placement.id,name:stock.name,vehicles:stock.vehicles,source:{kind:"placement",id:placement.id}});
  }
  for (const train of state.operatingTrains) {
    if (train.state === "completed" || train.coupledToTrainId) continue;
    const stock = getCurrentRunFormation(state,train);
    rows.push({id:train.id,name:stock.name,vehicles:stock.vehicles,source:{kind:"operating",id:train.id},position:train.position});
  }
  for (const cut of state.yard?.cuts ?? []) {
    const vehicles = cut.vehicles ?? state.fleet.formations.find(f=>f.id===cut.id)?.vehicles;
    if (!vehicles) throw new Error("操車車両列の車両参照がありません");
    rows.push({id:cut.id,name:cut.name,vehicles,source:{kind:"shunting",id:cut.id}});
  }
  return rows;
}

export function getVehicleLocation(state: MapState, vehicleId: string): VehicleRowView | undefined {
  return getVehicleRows(state).find(row=>row.vehicles.some(v=>v.vehicleId===vehicleId));
}

export function assertStockUnplaced(state: MapState, stockId: string): void {
  const stock=getRuntimeFormation(state.fleet,stockId);
  if (!stock) throw new Error("車両・編成がありません");
  for (const v of stock.vehicles) if (getVehicleLocation(state,v.vehicleId)) throw new Error("線路上の車両列で使用中です。配置・操車・運行を解除してから編集してください");
}

export function validateVehicleRows(state: MapState): void {
  const seen = new Set<string>(), unitIds = new Set(state.fleet.vehicleUnits.map(v=>v.id));
  const assignable = new Set(getAssignableFormations(state.fleet).map(f=>f.id));
  for (const p of state.vehiclePlacements) if (!assignable.has(p.formationId)) throw new Error("所属中の個体・構成編成を別に配置できません");
  for (const row of getVehicleRows(state)) {
    if (!row.vehicles.length) throw new Error("線路上の車両列が空です");
    for (const v of row.vehicles) {
      if (!unitIds.has(v.vehicleId) || !["forward","reversed"].includes(v.orientation) || seen.has(v.vehicleId)) throw new Error("同じ車両の二重配置または車両列の参照不正です");
      seen.add(v.vehicleId);
    }
  }
}

export function rowForTrain(state: MapState, train: OperatingTrain): VehicleRowView | undefined {
  return getVehicleRows(state).find(row=>row.source.kind==="operating" && row.source.id===(train.coupledToTrainId??train.id));
}
