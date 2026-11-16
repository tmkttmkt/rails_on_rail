import { describe,it,expect } from "vitest";
import { executeCommand,type MapCommand } from "../src/simulation/commands";
import { createInitialState,type MapState } from "../src/simulation/model";
import { createYardFormation } from "../src/simulation/yardFleet";
import { getVehicleRows,validateVehicleRows } from "../src/simulation/vehicleRows";
import { getRuntimeFormation } from "../src/simulation/fleet";
import { parseMapState,serializeMapState } from "../src/simulation/persistence";
const run=(s:MapState,c:MapCommand)=>executeCommand(s,c).state;
function base(){return run(createInitialState(),{type:"track.create",geometry:"straight",points:[{x:0,y:0},{x:2000,y:0}]});}
function stock(){const s=base();createYardFormation(s,"managed","客貨車",[1,2,3].map(i=>({id:`car${i}`,name:`車${i}`,designId:"prototype-yard-wagon-1520"})));return s;}
describe("個体・管理編成と物理車両列",()=>{
 it("未所属個体を管理編成なしで留置し、重複配置を保存時にも拒否する",()=>{
  let s=stock();s.fleet.formations=[];
  s=run(s,{type:"station.register",station:{name:"留置",role:"stabling",basis:"layout",sections:[{trackId:"track-1",startM:0,endM:300}]}});
  s=run(s,{type:"fleet.formation.place",formationId:"car1",stationId:s.stations[0].id,trackId:"track-1",distanceM:100,orientation:"forward"});
  expect(s.fleet.formations).toEqual([]);
  expect(parseMapState(serializeMapState(s))).toEqual(s);
  const invalid=structuredClone(s);
  invalid.yard={formatVersion:3,cuts:[{id:"duplicate",vehicles:[{vehicleId:"car1",orientation:"forward"}],spans:[{trackId:"track-1",fromM:188,toM:200}]}],plan:[],planLabels:[],planIndex:0,automatic:false,roles:[]};
  expect(()=>validateVehicleRows(invalid)).toThrow("二重配置");
  expect(()=>serializeMapState(invalid)).toThrow("同時配置");
 });
 it("解結は管理編成を変更せず、明示した再組成だけが所属を更新する",()=>{
  let s=run(stock(),{type:"yard.place",sourceId:"managed",cutId:"physical",trackId:"track-1",headM:100,direction:1});
  s=run(s,{type:"yard.split",cutId:"physical",rearCount:1,newCutId:"single"});
  expect(s.fleet.formations[0].vehicles).toHaveLength(3);
  expect(getVehicleRows(s).map(r=>r.vehicles.length).sort()).toEqual([1,2]);
  s=run(s,{type:"formation.fromRow",rowId:"single",formationId:"new-group",name:"仕分済み"});
  expect(s.fleet.formations[0].vehicles).toHaveLength(2);
  expect(s.fleet.formations[1].vehicles).toEqual(s.yard!.cuts[1].vehicles);
  expect(parseMapState(serializeMapState(s))).toEqual(s);
 });
 it("固定編成の途中解結と同じ個体の二重配置を拒否する",()=>{
  let s=run(stock(),{type:"formation.setPolicy",formationId:"managed",policy:"fixed"});
  s=run(s,{type:"yard.place",cutId:"row",sourceId:"managed",trackId:"track-1",headM:100,direction:1});
  expect(()=>run(s,{type:"yard.split",cutId:"row",rearCount:1,newCutId:"single"})).toThrow("固定");
  expect(()=>run(s,{type:"yard.place",cutId:"duplicate",sourceId:"managed",trackId:"track-1",headM:200,direction:1})).toThrow("同じ車両");
 });
 it("無動力の単車にも通常運行を作らず転走指示を与えられる",()=>{
  let s=stock();s.fleet.formations=[];
  s=run(s,{type:"yard.place",cutId:"single",sourceId:"car1",trackId:"track-1",headM:100,direction:1});
  s=run(s,{type:"shunting.order",rowId:"single",trackId:"track-1",distanceM:150,mode:"rolling",speedKph:5});
  s=run(s,{type:"simulation.tick",elapsedSeconds:60});
  expect(s.yard!.cuts[0].spans.at(-1)!.toM).toBe(150);
  expect(s.operations).toEqual({});expect(s.operatingTrains).toEqual([]);
 });
 it("運転組成は管理編成と未所属の車両個体を混在できる",()=>{
  let s=stock();createYardFormation(s,"temporary","機関車",[{id:"loco",name:"機関車",designId:"prototype-yard-locomotive-1520"}]);s.fleet.formations.pop();
  s=run(s,{type:"operatingFormation.set",id:"group",name:"牽引列車",coreFormationId:"managed",couplingPolicy:"fixed",members:[{kind:"vehicle",vehicleId:"loco",orientation:"forward"},{formationId:"managed",orientation:"forward"}]});
  expect(getRuntimeFormation(s.fleet,"group")!.vehicles.map(v=>v.vehicleId)).toEqual(["loco","car3","car2","car1"]);
  expect(parseMapState(serializeMapState(s))).toEqual(s);
 });
 it("v24の編成ID連動車両列を個体参照へ移行する",()=>{
  const s=run(stock(),{type:"yard.place",cutId:"managed",trackId:"track-1",headM:100,direction:1});
  const raw=JSON.parse(serializeMapState(s));raw.version=24;raw.yard.formatVersion=2;delete raw.yard.cuts[0].vehicles;
  const restored=parseMapState(JSON.stringify(raw));expect(restored.version).toBe(25);expect(restored.yard!.cuts[0].vehicles).toHaveLength(3);
 });
});
