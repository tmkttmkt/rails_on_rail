import { getProductVehicles,getPurchaseProduct,purchaseCatalog,type PurchaseProduct } from "../data/purchaseCatalog";
import { formationTemplateCatalog } from "../data/formationTemplateCatalog";
import { getProcurement,quotePurchase,type PurchaseOrder } from "../simulation/procurement";
import type { MapState } from "../simulation/model";
import type { MapCommand } from "../simulation/commands";

const esc=(value:string)=>value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export const formatYen=(value:number)=>`¥${value.toLocaleString("ja-JP")}`;
const categories:Record<PurchaseProduct["category"],string>={commuter:"通勤電車",railcar:"動車",locomotive:"機関車",coach:"客車",freight:"貨車"};
const unit=(p:PurchaseProduct)=>p.kind==="template"?"編成":"両";
export function purchaseProductSummary(product:PurchaseProduct){
  const cars=getProductVehicles(product),gauges=[...new Set(cars.map(c=>c.runningGear?.gaugeMm).filter(Boolean))];
  const profile=cars.every(c=>c.performance)?cars[0].performance:undefined;
  const speeds=cars.map(c=>c.performance?.maximumSpeedKmh??c.traction?.maximumSpeedKmh);
  const maximumSpeedKmh=speeds.every(v=>v!==undefined)?Math.min(...speeds as number[]):undefined;
  return {cars,lengthM:cars.reduce((n,c)=>n+(c.dimensions?.lengthOverCouplersM??20),0),gauge:gauges.length?gauges.join(" / ")+" mm":"未設定",powered:cars.filter(c=>c.capabilities?.selfPropelled).length,profile,maximumSpeedKmh};
}

export function createVehiclePurchaseWindow(options:{getState:()=>MapState;dispatch:(command:MapCommand)=>boolean;onViewStock:(id:string)=>void}){
  const dialog=document.createElement("dialog");dialog.className="vehicle-purchase-window";dialog.id="vehicle-purchase-window";
  dialog.setAttribute("aria-labelledby","purchase-title");
  document.body.append(dialog);
  let kind:PurchaseProduct["kind"]="template",category="all",query="",selected=purchaseCatalog.items[0].id,quantity=1,name="",error="",lastOrder:PurchaseOrder|undefined;
  let opener:HTMLElement|null=null;
  const visible=()=>purchaseCatalog.items.filter(p=>p.kind===kind&&(category==="all"||p.category===category)&&`${p.name} ${p.description} ${categories[p.category]}`.normalize("NFKC").toLowerCase().includes(query.normalize("NFKC").trim().toLowerCase()));
  const field=<T extends HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  function updateOrder(){
    const product=getPurchaseProduct(selected);let total=0,remaining=getProcurement(options.getState()).cashYen,invalid="";
    try{const quote=quotePurchase(options.getState(),selected,quantity);total=quote.totalYen;remaining=quote.remainingYen;if(remaining<0)invalid="購入資金が不足しています";}catch(e){invalid=(e as Error).message;}
    field("#purchase-total").textContent=formatYen(total);
    field("#purchase-remaining").textContent=remaining<0?`不足 ${formatYen(-remaining)}`:formatYen(remaining);
    field("#purchase-remaining").classList.toggle("purchase-negative",remaining<0);
    field<HTMLButtonElement>("#purchase-submit").disabled=!!invalid;
    field("#purchase-submit").textContent=`${Number.isInteger(quantity)&&quantity>0?quantity:"—"}${unit(product)}を購入する`;
    field("#purchase-error").textContent=error||invalid;
  }
  function renderPanels(){
    const products=visible();
    if(!products.some(p=>p.id===selected)&&products.length){selected=products[0].id;quantity=1;name="";error="";}
    field("#purchase-count").textContent=`${products.length}件`;
    field("#purchase-products").innerHTML=products.length?products.map(p=>{
      const s=purchaseProductSummary(p);
      return `<button type="button" class="purchase-product ${p.id===selected?"selected":""}" data-product="${esc(p.id)}" aria-pressed="${p.id===selected}"><span class="purchase-product-category">${categories[p.category]} · ${p.kind==="template"?`${s.cars.length}両編成`:"単車"}</span><strong>${esc(p.name)}</strong><span>${s.gauge} · ${s.lengthM} m</span><b>${formatYen(p.priceYen)}<small> / ${unit(p)}</small></b></button>`;
    }).join(""):`<div class="purchase-empty"><strong>該当する商品がない</strong><p>検索語や分類を変更してください。</p><button type="button" data-reset-search>条件をリセット</button></div>`;
    if(!products.length){field("#purchase-details").innerHTML="";return;}
    const product=getPurchaseProduct(selected),s=purchaseProductSummary(product);
    const template=product.kind==="template"?formationTemplateCatalog.getTemplate(product.referenceId):undefined;
    const composition=template?.operatingComposition;
    const label=composition?composition.parts.map(p=>`${p.carCount}両`).join("＋")+"・固定組成":product.kind==="template"?`${s.cars.length}両・管理編成`:"個別車両";
    let split=0;const splits=new Set<number>();for(const p of composition?.parts??[]){split+=p.carCount;splits.add(split);}
    field("#purchase-details").innerHTML=`<div class="purchase-detail-scroll">
      <div class="purchase-detail-heading"><span class="purchase-kicker">${categories[product.category]} / ${label}</span><h2>${esc(product.name)}</h2><p>${esc(product.description)}</p></div>
      <div class="purchase-train-preview" aria-label="${s.cars.length}両、うち動力車${s.powered}両の構成"><div class="purchase-train">${s.cars.map((c,i)=>`<div class="purchase-car ${c.capabilities?.selfPropelled?"powered":""} ${splits.has(i)?"coupling-gap":""}"><span>${c.manufacturerModelName.includes("30000")?esc(c.manufacturerModelName.split("-").at(-1)!):c.capabilities?.selfPropelled?"M":"T"}</span><i></i><small>${i+1}</small></div>`).join("")}</div><span class="purchase-preview-caption">前方 ←　${label}　→ 後方</span></div>
      <dl class="purchase-specs"><div><dt>編成長</dt><dd>${s.lengthM}<small> m</small></dd></div><div><dt>軌間</dt><dd>${s.gauge}</dd></div><div><dt>最高速度</dt><dd>${s.maximumSpeedKmh!==undefined?s.maximumSpeedKmh+"<small> km/h</small>":"—"}</dd></div><div><dt>加速度</dt><dd>${s.profile?s.profile.accelerationKmhPerSecond+"<small> km/h/s</small>":"—"}</dd></div><div><dt>動力車 / 付随車</dt><dd>${s.powered}M ${s.cars.length-s.powered}T</dd></div><div><dt>常用減速度</dt><dd>${s.profile?s.profile.serviceDecelerationKmhPerSecond+"<small> km/h/s</small>":"—"}</dd></div></dl>
      <div class="purchase-delivery"><strong>購入後すぐに保有車両へ納入</strong><span>${composition?"4＋6などの構成を保ったまま、一体で配置・充当できる。":product.kind==="template"?"編成を組んだ状態で納入する。配置先は購入後に指定する。":"未所属の個体として納入する。単独配置または編成への追加が可能。"}</span></div>
      <details class="purchase-composition"><summary>車両構成・接続仕様</summary><ol>${s.cars.map(c=>`<li>${esc(product.kind==="vehicle"?product.name:c.name)}<span>${c.capabilities?.selfPropelled?"動力車":"無動力車"} · ${c.dimensions?.lengthOverCouplersM??20} m</span></li>`).join("")}</ol></details>
    </div><form id="purchase-order-form" class="purchase-order">
      <div class="purchase-order-inputs"><label>購入数量<span class="purchase-quantity"><button type="button" data-quantity="-1" aria-label="数量を減らす">−</button><input id="purchase-quantity" type="number" min="1" max="${purchaseCatalog.maximumQuantity}" step="1" value="${quantity}" required aria-label="購入数量"><button type="button" data-quantity="1" aria-label="数量を増やす">＋</button><span>${unit(product)}</span></span></label>${product.kind==="template"?`<label class="purchase-name-label">編成名 <small>任意</small><input id="purchase-name" maxlength="70" value="${esc(name)}" placeholder="${esc(product.name)}"></label>`:""}</div>
      <div class="purchase-totals"><div><span>単価</span><b>${formatYen(product.priceYen)}</b></div><div class="purchase-total-row"><span>購入合計</span><strong id="purchase-total"></strong></div><div><span>購入後の資金</span><b id="purchase-remaining"></b></div></div>
      <div class="purchase-checkout"><p id="purchase-error" role="status"></p><button type="submit" id="purchase-submit" class="purchase-primary"></button></div>
    </form>`;
    updateOrder();
  }
  function render(){
    dialog.innerHTML=`<header class="purchase-header"><div><span class="purchase-kicker">ROLLING STOCK</span><h1 id="purchase-title">車両を購入</h1></div><div class="purchase-balance"><span>購入資金</span><strong>${formatYen(getProcurement(options.getState()).cashYen)}</strong></div><button type="button" class="purchase-close" data-close-purchase aria-label="購入画面を閉じる">×</button></header>
      <div class="purchase-toolbar"><div class="purchase-tabs" role="group" aria-label="購入単位"><button type="button" data-purchase-kind="template" aria-pressed="${kind==="template"}" class="${kind==="template"?"active":""}">編成を購入</button><button type="button" data-purchase-kind="vehicle" aria-pressed="${kind==="vehicle"}" class="${kind==="vehicle"?"active":""}">車両を個別に購入</button></div><label class="purchase-search"><span>検索</span><input id="purchase-search" type="search" value="${esc(query)}" placeholder="車種・編成名で検索" aria-label="購入する車種を検索"></label><label class="purchase-category">分類<select id="purchase-category"><option value="all">すべて</option>${Object.entries(categories).map(([id,label])=>`<option value="${id}" ${category===id?"selected":""}>${label}</option>`).join("")}</select></label></div>
      ${lastOrder?`<div class="purchase-success" role="status"><div><strong>${esc(lastOrder.name)} · ${lastOrder.quantity}${unit(getPurchaseProduct(lastOrder.productId))}を購入した</strong><span>${formatYen(lastOrder.totalYen)}を支払い、納入が完了した。</span></div><button type="button" data-view-purchased>保有車両を開く →</button><button type="button" data-dismiss-result aria-label="購入結果を閉じる">×</button></div>`:""}
      <div class="purchase-body"><aside class="purchase-catalog"><div class="purchase-list-heading"><strong>販売車両</strong><span id="purchase-count"></span></div><div id="purchase-products"></div></aside><section id="purchase-details" aria-label="車両の詳細と注文"></section></div>
      <footer class="purchase-footer"><span>価格はゲーム内設定。すべて即時納入。</span><span>Esc で閉じる</span></footer>`;
    renderPanels();
  }
  function restoreFocus(){if(opener?.isConnected)opener.focus();else document.querySelector<HTMLElement>("#fleet-open-purchase")?.focus();}
  function close(){dialog.close();restoreFocus();}
  dialog.addEventListener("close",restoreFocus);
  dialog.addEventListener("keydown",event=>{event.stopPropagation();if(event.key==="Escape"){event.preventDefault();close();}});
  dialog.addEventListener("keyup",event=>event.stopPropagation());
  dialog.addEventListener("input",event=>{
    const target=event.target as HTMLInputElement;
    if(target.id==="purchase-search"){query=target.value;renderPanels();}
    if(target.id==="purchase-quantity"){quantity=Number(target.value);error="";updateOrder();}
    if(target.id==="purchase-name")name=target.value;
  });
  dialog.addEventListener("change",event=>{const target=event.target as HTMLSelectElement;if(target.id==="purchase-category"){category=target.value;renderPanels();}});
  dialog.addEventListener("click",event=>{
    const button=(event.target as HTMLElement).closest<HTMLButtonElement>("button");if(!button)return;
    if(button.hasAttribute("data-close-purchase"))close();
    if(button.dataset.purchaseKind){kind=button.dataset.purchaseKind as typeof kind;category="all";query="";quantity=1;name="";error="";render();field(`[data-purchase-kind="${kind}"]`).focus();}
    if(button.dataset.product){selected=button.dataset.product;quantity=1;name="";error="";renderPanels();field(`[data-product="${selected}"]`).focus();}
    if(button.dataset.quantity){quantity=Math.min(purchaseCatalog.maximumQuantity,Math.max(1,(Number.isFinite(quantity)?quantity:1)+Number(button.dataset.quantity)));field<HTMLInputElement>("#purchase-quantity").value=String(quantity);error="";updateOrder();}
    if(button.hasAttribute("data-reset-search")){query="";category="all";render();field("#purchase-search").focus();}
    if(button.hasAttribute("data-dismiss-result")){lastOrder=undefined;render();field("#purchase-search").focus();}
    if(button.hasAttribute("data-view-purchased")&&lastOrder?.stockIds[0]){close();options.onViewStock(lastOrder.stockIds[0]);}
  });
  dialog.addEventListener("submit",event=>{
    event.preventDefault();error="";
    try{
      const quote=quotePurchase(options.getState(),selected,quantity);if(quote.remainingYen<0)throw new Error("購入資金が不足しています");
      if(options.dispatch({type:"fleet.purchase",productId:selected,quantity,name})){
        lastOrder=getProcurement(options.getState()).orders.at(-1);quantity=1;name="";render();field("[data-view-purchased]").focus();
      }else {error="購入できなかった。資金と注文内容を確認してください。";updateOrder();}
    }catch(e){error=(e as Error).message;updateOrder();}
  });
  return {open(){opener=document.activeElement as HTMLElement;lastOrder=undefined;error="";quantity=1;render();if(!dialog.open)dialog.showModal();field("#purchase-search").focus();},close,isOpen:()=>dialog.open};
}
