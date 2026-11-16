import { describe,it,expect } from "vitest";
import { executeCommand,type MapCommand } from "../src/simulation/commands";
import { createInitialState,type MapState } from "../src/simulation/model";
import { getAssignableFormations,getFormationLengthM } from "../src/simulation/fleet";
import { advancePerformance,getFormationPerformance } from "../src/simulation/vehiclePerformance";
import { serializeMapState,parseMapState } from "../src/simulation/persistence";
import { vehicleCatalog } from "../src/data/vehicleCatalog";
const run=(s:MapState,c:MapCommand)=>executeCommand(s,c).state;
const acquired=(templateId:string)=>run(createInitialState(),{type:"fleet.formation-template.acquire",templateId});
const p=vehicleCatalog.getVehicleDesign("tobu-30000-m1").performance!;
describe("30000系相当",()=>{
 it("10両は単一管理編成、4＋6は6両を核とする固定運転組成として取得する",()=>{
  const single=acquired("tobu-30000-10car"),split=acquired("tobu-30000-4plus6");
  expect(single.fleet.formations.map(f=>f.vehicles.length)).toEqual([10]);
  expect(single.fleet.trains).toHaveLength(0);
  expect(split.fleet.formations.map(f=>f.vehicles.length)).toEqual([4,6]);
  expect(split.fleet.trains[0].coreFormationId).toBe(split.fleet.formations[1].id);
  for(const s of [single,split]){
   const formations=getAssignableFormations(s.fleet);expect(formations).toHaveLength(1);
   expect(getFormationLengthM(s.fleet,formations[0]).lengthM).toBe(200);
   expect(getFormationPerformance(s.fleet,formations[0])).toEqual(p);
   expect(parseMapState(serializeMapState(s))).toEqual(s);
  }
  expect(()=>run(split,{type:"fleet.formation.vehicle.remove",formationId:split.fleet.formations[0].id,vehicleId:split.fleet.formations[0].vehicles[0].vehicleId})).toThrow();
 });
 it("4両・6両も取得でき、Tc/Tは無動力、10両全体は5M5Tになる",()=>{
  for(const [id,count] of [["4car",4],["6car",6]] as const)expect(acquired(`tobu-30000-${id}`).fleet.vehicleUnits).toHaveLength(count);
  const s=acquired("tobu-30000-10car");
  const powered=s.fleet.vehicleUnits.filter(u=>vehicleCatalog.getVehicleDesign(s.fleet.operatorClasses.find(c=>c.id===u.operatorClassId)!.baseVehicleDesignId).capabilities?.selfPropelled);
  expect(powered).toHaveLength(5);
 });
 it("低速域の加速・120km/h上限・停車までの減速を時間分割に依存せず積分する",()=>{
  const start=advancePerformance(0,1500,10,200,p);
  expect(start.speedKph).toBeCloseTo(33);expect(start.distanceM).toBeCloseTo(45.833333);
  const long=advancePerformance(0,1500,200,200,p);expect(long).toEqual({distanceM:1500,speedKph:0});
  let remaining=1500,speed=0;let maximum=0;
  for(let i=0;i<200;i++){
   const moved=advancePerformance(speed,remaining,1,200,p);remaining-=moved.distanceM;speed=moved.speedKph;maximum=Math.max(maximum,speed);
  }
  expect(remaining).toBeCloseTo(0);expect(speed).toBe(0);expect(maximum).toBeCloseTo(120);
  let shortRemaining=1500,shortSpeed=0;
  for(let i=0;i<70;i++){const moved=advancePerformance(shortSpeed,shortRemaining,1,200,p);shortRemaining-=moved.distanceM;shortSpeed=moved.speedKph;}
  const singleTick=advancePerformance(0,1500,70,200,p);
  expect(1500-shortRemaining).toBeCloseTo(singleTick.distanceM);expect(shortSpeed).toBeCloseTo(singleTick.speedKph);
  expect(advancePerformance(0,100,100,60,p)).toEqual({distanceM:100,speedKph:0});
 });
 it("4＋6で発車し、途中保存から同じ加減速を再開して終点へ到達する",()=>{
  let s=acquired("tobu-30000-4plus6");
  s=run(s,{type:"track.create",geometry:"straight",points:[{x:0,y:0},{x:2000,y:0}]});
  for(const [name,startM] of [["A",0],["B",1500]] as const)s=run(s,{type:"station.register",station:{name,role:"platform",basis:"layout",sections:[{trackId:"track-1",startM,endM:startM+300}]}});
  s=run(s,{type:"route.create",name:"試験",stationIds:s.stations.map(st=>st.id)});
  const id=s.fleet.trains[0].id;
  s=run(s,{type:"fleet.formation.place",formationId:id,stationId:s.stations[0].id,trackId:"track-1",distanceM:150,orientation:"forward"});
  s=run(s,{type:"train.dispatch",routeId:Object.keys(s.operations)[0],formationId:id,name:"30000",speedKph:200,dwellSeconds:0});
  s=run(s,{type:"simulation.tick",elapsedSeconds:10});expect(s.operatingTrains[0].currentSpeedKph).toBeCloseTo(33);
  const loaded=parseMapState(serializeMapState(s));
  const end=run(s,{type:"simulation.tick",elapsedSeconds:200});
  expect(run(loaded,{type:"simulation.tick",elapsedSeconds:200})).toEqual(end);
  expect(end.operatingTrains[0].state).toBe("completed");expect(end.operatingTrains[0].currentSpeedKph).toBe(0);
  expect(end.operatingTrains[0].position.x).toBeCloseTo(1650);
 });
});
