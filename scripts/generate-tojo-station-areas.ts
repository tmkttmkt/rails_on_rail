import fs from "node:fs";
import { createHash } from "node:crypto";
import { parse } from "yaml";
import { executeCommand } from "../src/simulation/commands";
import { createSaveFile, parseSaveFile, serializeSaveFile } from "../src/simulation/persistence";
import { getUsableStablingSpans } from "../src/simulation/stabling";
import { partitionSpansByTrack } from "../src/simulation/stationPartition";
import { trackLength, yardPoint } from "../src/simulation/yard";
import { usableSpans } from "../src/simulation/stationPlaces";
import type { TrackRange, StationRole, Station } from "../src/simulation/model";
import { requireSave } from "./_requireSave";
interface Group { id: string; name: string; station: string; facilities: { name: string; role: StationRole }[] }
interface RawArea { id: string; name: string; role: StationRole; tracks?: number[]; ranges?: { track: number; from: number; to?: number }[]; safeOnly?: boolean }
const config = parse(fs.readFileSync("data/maps/tojo-station-areas.yaml", "utf8")) as { formatVersion: number; source: string; output: string; complexes: Group[]; kawagoe: { groups: { id: string; name: string; areas: string[] }[]; replaceFacilities: string[]; areas: RawArea[] } };
if (config.formatVersion !== 1 || config.source === config.output) throw new Error("領域マップ設定が不正");
let state = requireSave(config.source).state; const source = fs.readFileSync(config.source,"utf8");
if (state.stationComplexes.length || state.yard || state.vehiclePlacements.length || Object.keys(state.operations).length || state.operatingTrains.length) throw new Error("領域分割前・運転前の原マップを指定する");
const geometry = JSON.stringify([state.tracks,state.junctions]);
const passenger = JSON.stringify(state.stations.filter((s) => s.role === "platform"));
const run = (command: Parameters<typeof executeCommand>[1]) => { state = executeCommand(state, command).state; };
const find = (name: string) => { const station = state.stations.find((s) => s.name === name); if (!station) throw new Error(`停車場がない: ${name}`); return station; };
const stationRanges = (station: Station): TrackRange[] => station.sections.map((p) => ({ trackId:p.trackId,startM:p.startM,endM:p.endM }));
// 停車場だけを登録する。残余の接続線へ用途を割り当てない。
const add = (complexId: string,_id: string,name: string,role: StationRole,ranges: TrackRange[],note?: string) => {
  if (!ranges.length) throw new Error(`区間がない: ${name}`);
  run({ type:"station.register",station:{ complexId,name,role,sections:ranges,basis:"layout",note } });
};
const k = config.kawagoe;
for (const group of k.groups) run({ type:"stationComplex.create",id:group.id,name:group.name });
const kawagoeOwner = new Map(k.groups.flatMap((g) => g.areas.map((areaId) => [areaId, g.id] as const)));
for (const definition of k.areas) if (!kawagoeOwner.has(definition.id)) throw new Error(`川越市の領域が未所属: ${definition.id}`);
for (const name of k.replaceFacilities) run({ type:"station.delete",stationId:find(name).id });
for (const definition of k.areas) {
  let ranges: TrackRange[] = [...(definition.tracks ?? []).map((n) => ({trackId:`track-${n}`,startM:0,endM:trackLength(state,`track-${n}`)})),...(definition.ranges ?? []).map((r) => ({ trackId:`track-${r.track}`,startM:r.from,endM:r.to ?? trackLength(state,`track-${r.track}`) }))];
  if (definition.safeOnly) ranges = ranges.flatMap((r) => getUsableStablingSpans(state,state.tracks.find((t) => t.id === r.trackId)!,r.startM,r.endM).filter((s) => s.endM-s.startM>=20).map((s) => ({trackId:r.trackId,...s})));
  // 旧工場側は現役用途・進入経路が未確定。領域と物理的な停車可能範囲を分けて保持する。
  add(kawagoeOwner.get(definition.id)!,`place-kawagoe-${definition.id}`,definition.name,definition.role,ranges,"ゲーム上の仮区分。正式番線・現役用途・ホームからの入出庫経路は未確定。");
}
for (const group of config.complexes) {
  run({type:"stationComplex.create",id:group.id,name:group.name});
  for (const [facilityIndex,member] of group.facilities.entries()) {
    const original = structuredClone(find(member.name));
    // 同じ線路の停車範囲は必ず同じ線群へ入れる。範囲単位の判定だけでは、分岐支障で
    // 分断された同一線路の区間が別の線群へ落ちて線群が無意味に分かれる。
    // 分割は幾何で判断するため、停車区間に始終点の座標を添えて渡す。
    const spans = original.sections.map((section) => ({ ...section, startPosition: yardPoint(state, section.trackId, section.startM), endPosition: yardPoint(state, section.trackId, section.endM) }));
    const partitions = partitionSpansByTrack(spans,{maximumAngleDegrees:12,maximumLateralDistanceM:16,minimumOverlapRatio:0.55});
    // 線群をさらに機械的な線路数で割らない。並行し長手方向が重なる線群がそのまま領域になる。
    // 本数で切ると、同じ扇状の線群がx座標順の任意の位置で二つの領域へ分かれる。
    const groups = partitions;
    // 元の停車範囲を過不足なく、重複なく配分したことを確認する。
    const distributed = groups.flat();
    if (distributed.length !== original.sections.length || new Set(distributed.map((p) => p.id)).size !== original.sections.length) throw new Error(`線群の配分で停車範囲が重複または欠落: ${member.name}`);
    for (const [, points] of groups.entries()) {
      const tracks = new Set(points.map((p) => p.trackId));
      if (groups.filter((other) => other !== points && other.some((p) => tracks.has(p.trackId))).length) throw new Error(`同じ線路が複数の線群へ分かれた: ${member.name}`);
    }
    run({type:"station.delete",stationId:original.id});
    for (const [index,points] of groups.entries()) {
      const name = groups.length === 1 ? original.name : `${original.name}・第${index+1}線群`;
      add(group.id,`place-${group.id}-${facilityIndex+1}-${index+1}`,name,member.role,points.map((p) => ({ trackId:p.trackId,startM:p.startM,endM:p.endM })),"幾何による線群区分とゲーム上の用途指定。現地の建物機能・番線対応は未確定。");
    }
  }
}
if (JSON.stringify([state.tracks,state.junctions]) !== geometry || JSON.stringify(state.stations.filter((s) => s.role === "platform")) !== passenger) throw new Error("線路・接続または旅客駅が変わった");
state.clock.paused = true;
const save = serializeSaveFile(createSaveFile("東上線｜構内・車両基地の領域分割",state)); parseSaveFile(save); fs.writeFileSync(config.output,save);
// 報告はグループに所属する停車場を並べる。
const places = [
  ...state.stations.filter((s) => s.complexId).map((s) => ({ id:s.id,complexId:s.complexId!,name:s.name,role:s.role as string,ranges:s.sections,stoppingRanges:usableSpans(state,s).length })),
];
const adjacency = [] as { from:string;to:string;kind:string }[];
for (let i=0;i<places.length;i++) for (const b of places.slice(i+1)) {
  const a=places[i]; if (a.complexId!==b.complexId) continue;
  const at=(place:typeof a,trackId:string,m:number)=>place.ranges.some((r)=>r.trackId===trackId && m>=r.startM-.01 && m<=r.endM+.01);
  if (a.ranges.some((r)=>b.ranges.some((s)=>r.trackId===s.trackId && (Math.abs(r.endM-s.startM)<.01 || Math.abs(s.endM-r.startM)<.01)))) adjacency.push({from:a.id,to:b.id,kind:"same-track-boundary"});
  else if (state.junctions.some((j)=>j.ports.some((p)=>at(a,p.trackId,p.distanceM)) && j.ports.some((p)=>at(b,p.trackId,p.distanceM)))) adjacency.push({from:a.id,to:b.id,kind:"junction-adjacency"});
}
const report={source:config.source,sourceSha256:createHash("sha256").update(source).digest("hex"),groups:state.stationComplexes.length,places:places.length,stations:state.stations.filter((s)=>s.complexId).length,geometryUnchanged:true,passengerStationsUnchanged:true,complexes:state.stationComplexes.map((g)=>({...g,places:places.filter((place)=>place.complexId===g.id)})),adjacency};
fs.writeFileSync("saves/osm-tojo-station-areas.report",JSON.stringify(report,null,2)); console.log(JSON.stringify({groups:report.groups,places:report.places,stations:report.stations,kawagoe:report.complexes[0].places.map((a)=>({name:a.name,role:a.role,stoppingRanges:a.stoppingRanges}))},null,2));
