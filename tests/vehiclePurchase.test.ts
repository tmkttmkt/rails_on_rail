import { describe,it,expect } from "vitest";
import { executeCommand } from "../src/simulation/commands";
import { createInitialState } from "../src/simulation/model";
import { getProcurement,quotePurchase,purchaseVehicles } from "../src/simulation/procurement";
import { getAssignableFormations } from "../src/simulation/fleet";
import { parseMapState,serializeMapState } from "../src/simulation/persistence";
import { purchaseCatalog } from "../src/data/purchaseCatalog";
import { purchaseProductSummary } from "../src/ui/vehiclePurchaseWindow";
import { renderFleetLeftPanel } from "../src/ui/fleetPanel";
import { createInitialFleetUiState } from "../src/ui/fleetView";

describe("車両購入",()=>{
 it("編成を数量分まとめて購入し、残高・購入記録と4＋6の核を保存する",()=>{
  const original=createInitialState();
  const result=executeCommand(original,{type:"fleet.purchase",productId:"tobu-30000-4plus6",quantity:2,name:"通勤編成"}).state;
  const account=getProcurement(result);
  expect(account.cashYen).toBe(purchaseCatalog.initialCashYen-3_000_000_000);
  expect(account.totalSpentYen).toBe(3_000_000_000);
  expect(result.fleet.formations.map(f=>f.vehicles.length)).toEqual([4,6,4,6]);
  expect(result.fleet.trains.map(t=>t.name)).toEqual(["通勤編成 1","通勤編成 2"]);
  expect(getAssignableFormations(result.fleet)).toHaveLength(2);
  expect(account.orders[0].stockIds).toEqual(result.fleet.trains.map(t=>t.id));
  expect(parseMapState(serializeMapState(result))).toEqual(result);
  expect(original.fleet.vehicleUnits).toEqual([]);expect(original.procurement).toBeUndefined();
 });
 it("個体購入は管理編成を作らず、個体IDを納入記録に残す",()=>{
  const result=executeCommand(createInitialState(),{type:"fleet.purchase",productId:"light-coach",quantity:3}).state;
  expect(result.fleet.vehicleUnits).toHaveLength(3);expect(result.fleet.formations).toEqual([]);
  expect(result.procurement!.orders[0].stockIds).toEqual(result.fleet.vehicleUnits.map(v=>v.id));
  expect(result.procurement!.totalSpentYen).toBe(45_000_000);
 });
 it("残高ちょうどなら買え、資金不足・販売外・不正数量は原子的に拒否する",()=>{
  const state=createInitialState();state.procurement={cashYen:15_000_000,totalSpentYen:0,orders:[]};
  const bought=executeCommand(state,{type:"fleet.purchase",productId:"light-coach",quantity:1}).state;
  expect(bought.procurement!.cashYen).toBe(0);
  const before=serializeMapState(bought);
  expect(()=>executeCommand(bought,{type:"fleet.purchase",productId:"light-coach",quantity:1})).toThrow("資金");
  expect(serializeMapState(bought)).toBe(before);
  for(const quantity of [0,-1,1.5,NaN,Infinity,purchaseCatalog.maximumQuantity+1])expect(()=>quotePurchase(state,"light-coach",quantity)).toThrow("数量");
  expect(()=>quotePurchase(state,"test-passenger-3car",1)).toThrow("販売");
 });
 it("複数納入の途中で生成が失敗しても原本の残高と車両を変更しない",()=>{
  const state=createInitialState(),before=serializeMapState(state);let n=0;
  expect(()=>purchaseVehicles(state,{type:"fleet.purchase",productId:"light-coach",quantity:2},current=>{
    n++;if(n===2)throw new Error("生成失敗");current.fleet.vehicleUnits.push({id:"partial",operatorClassId:"x",operatorNumber:"1"});return current;
  })).toThrow("生成失敗");
  expect(serializeMapState(state)).toBe(before);
 });
 it("購入履歴の改変を読み込みで拒否し、旧セーブは資産を変えず初期資金を使う",()=>{
  const old=createInitialState(),loaded=parseMapState(serializeMapState(old));
  expect(getProcurement(loaded).cashYen).toBe(purchaseCatalog.initialCashYen);expect(loaded.fleet).toEqual(old.fleet);
  const bought=executeCommand(old,{type:"fleet.purchase",productId:"light-coach",quantity:1}).state;
  const raw=JSON.parse(serializeMapState(bought));raw.procurement.orders[0].totalYen++;
  expect(()=>parseMapState(JSON.stringify(raw))).toThrow("購入記録");
 });
 it("通常の入口からテスト取得を除き、購入一覧の諸元は車両定義から算出する",()=>{
  const html=renderFleetLeftPanel(createInitialState(),createInitialFleetUiState());
  expect(html).toContain("fleet-open-purchase");expect(html).not.toContain("テスト取得");expect(html).not.toContain("無償取得");
  const summary=purchaseProductSummary(purchaseCatalog.items[0]);
  expect(summary.lengthM).toBe(200);expect(summary.gauge).toBe("1067 mm");expect(summary.powered).toBe(5);expect(summary.profile!.maximumSpeedKmh).toBe(120);
  expect(purchaseProductSummary(purchaseCatalog.items.find(p=>p.id==="light-diesel")!).maximumSpeedKmh).toBe(55);
 });
});
