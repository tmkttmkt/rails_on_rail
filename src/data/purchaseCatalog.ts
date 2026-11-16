import { parse } from "yaml";
import raw from "../../data/vehicles/purchase-catalog.yaml?raw";
import { vehicleCatalog } from "./vehicleCatalog";
import { formationTemplateCatalog } from "./formationTemplateCatalog";

export interface PurchaseProduct {
  id:string;kind:"template"|"vehicle";referenceId:string;name:string;priceYen:number;
  category:"commuter"|"railcar"|"locomotive"|"coach"|"freight";description:string;
}
const catalog=parse(raw) as {formatVersion:number;catalog:string;initialCashYen:number;maximumQuantity:number;items:PurchaseProduct[]};
if(catalog.formatVersion!==1||catalog.catalog!=="vehicle-purchase"||!Number.isSafeInteger(catalog.initialCashYen)||catalog.initialCashYen<0||!Number.isInteger(catalog.maximumQuantity)||catalog.maximumQuantity<1||!Array.isArray(catalog.items))throw new Error("車両購入カタログが不正です");
const ids=new Set<string>();
for(const p of catalog.items){
  if(!p.id||ids.has(p.id)||!p.name||!Number.isSafeInteger(p.priceYen)||p.priceYen<=0||!["vehicle","template"].includes(p.kind))throw new Error("販売商品の定義が不正です");
  ids.add(p.id);
  if(p.kind==="template")formationTemplateCatalog.getTemplate(p.referenceId);else vehicleCatalog.getVehicleDesign(p.referenceId);
}
export const purchaseCatalog=catalog;
export function getPurchaseProduct(id:string):PurchaseProduct {
  const product=catalog.items.find(p=>p.id===id);if(!product)throw new Error("販売中の商品を選択してください");return product;
}
export function getProductVehicles(product:PurchaseProduct){
  return product.kind==="template"?formationTemplateCatalog.getTemplate(product.referenceId).vehicles.map(v=>vehicleCatalog.getVehicleDesign(v.designId)):[vehicleCatalog.getVehicleDesign(product.referenceId)];
}
