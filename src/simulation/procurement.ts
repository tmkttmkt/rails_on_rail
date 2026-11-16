import { getPurchaseProduct,purchaseCatalog,type PurchaseProduct } from "../data/purchaseCatalog";
import type { MapState } from "./model";
import { getAssignableFormations } from "./fleet";

export interface PurchaseOrder {id:string;productId:string;name:string;quantity:number;unitPriceYen:number;totalYen:number;gameTimeMs:number;stockIds:string[]}
export interface ProcurementState {cashYen:number;totalSpentYen:number;orders:PurchaseOrder[]}
export interface PurchaseCommand {type:"fleet.purchase";productId:string;quantity:number;name?:string}
export function getProcurement(state:MapState):ProcurementState{return state.procurement??{cashYen:purchaseCatalog.initialCashYen,totalSpentYen:0,orders:[]};}
export function quotePurchase(state:MapState,productId:string,quantity:number){
  const product=getPurchaseProduct(productId);
  if(!Number.isInteger(quantity)||quantity<1||quantity>purchaseCatalog.maximumQuantity)throw new Error(`購入数量は1〜${purchaseCatalog.maximumQuantity}の整数で指定してください`);
  const totalYen=product.priceYen*quantity;
  if(!Number.isSafeInteger(totalYen))throw new Error("購入金額が大きすぎます");
  return {product,totalYen,remainingYen:getProcurement(state).cashYen-totalYen};
}
export function purchaseVehicles(state:MapState,command:PurchaseCommand,acquire:(state:MapState,product:PurchaseProduct,name:string)=>MapState){
  const quote=quotePurchase(state,command.productId,command.quantity);
  if(quote.remainingYen<0)throw new Error("購入資金が不足しています");
  const name=command.name?.trim()||quote.product.name;
  if(!Number.isSafeInteger(getProcurement(state).totalSpentYen+quote.totalYen))throw new Error("購入支出の合計が大きすぎます");
  if(name.length>70)throw new Error("名前は70文字以内で入力してください");
  const beforeIds=new Set(getAssignableFormations(state.fleet).map(f=>f.id));
  let next=structuredClone(state);
  for(let i=0;i<command.quantity;i++)next=acquire(next,quote.product,command.quantity>1?`${name} ${i+1}`:name);
  const account=getProcurement(next);
  const order:PurchaseOrder={id:`purchase-${account.orders.length+1}`,productId:command.productId,name,quantity:command.quantity,unitPriceYen:quote.product.priceYen,totalYen:quote.totalYen,gameTimeMs:next.clock.currentTimeMs,stockIds:getAssignableFormations(next.fleet).filter(f=>!beforeIds.has(f.id)).map(f=>f.id)};
  next.procurement={cashYen:quote.remainingYen,totalSpentYen:account.totalSpentYen+quote.totalYen,orders:[...account.orders,order]};
  return {state:next,message:`${quote.product.name}を${command.quantity}${quote.product.kind==="template"?"編成":"両"}購入しました`};
}
export function validateProcurement(state:MapState):void {
  const p=state.procurement;if(p===undefined)return;
  if(!p||!Number.isSafeInteger(p.cashYen)||p.cashYen<0||!Number.isSafeInteger(p.totalSpentYen)||p.totalSpentYen<0||!Array.isArray(p.orders))throw new Error("購入資金の情報が不正です");
  const ids=new Set<string>();let total=0;
  for(const o of p.orders){
    if(!o||typeof o.id!=="string"||!o.id||ids.has(o.id)||typeof o.productId!=="string"||typeof o.name!=="string"||!Number.isInteger(o.quantity)||o.quantity<1||!Number.isSafeInteger(o.unitPriceYen)||o.unitPriceYen<=0||!Number.isSafeInteger(o.totalYen)||o.totalYen!==o.quantity*o.unitPriceYen||!Number.isSafeInteger(o.gameTimeMs)||!Array.isArray(o.stockIds)||o.stockIds.some(id=>typeof id!=="string"))throw new Error("購入記録が不正です");
    ids.add(o.id);total+=o.totalYen;
  }
  if(!Number.isSafeInteger(total)||total!==p.totalSpentYen)throw new Error("購入支出の合計が一致しません");
}
