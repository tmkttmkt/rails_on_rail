import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { getRuntimeFormation, getAssignableFormations } from "../src/simulation/fleet";
import { getResolvedRoute } from "../src/simulation/stopPosition";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";

const run = (s: MapState, c: MapCommand) => executeCommand(s,c).state;
function fixture() {
  let s = run(createInitialState(), {type:"track.create", geometry:"straight",points:[{x:0,y:0},{x:3600,y:0}]});
  for (const [name,startM] of [["1",0],["5",600],["2",1200],["3",1800],["4",2400],["6",3000]] as const) s=run(s,{type:"station.register",station:{name,role:"platform",basis:"layout",sections:[{trackId:"track-1",startM,endM:startM+300}]}});
  for (const name of ["alpha","beta"]) {
    s=run(s,{type:"fleet.formation.create",name});
    s=run(s,{type:"fleet.vehicle.acquire",designId:"prototype-maintenance-car-1067"});
    s=run(s,{type:"fleet.formation.vehicle.add",formationId:s.fleet.formations.at(-1)!.id,vehicleId:s.fleet.vehicleUnits.at(-1)!.id,orientation:"forward"});
  }
  return s;
}
function operation(s:MapState,id:string,stops:string[],minutes:number[]) {
  return run(s,{type:"operation.create",payload:{id,name:id,calendar:{weekdays:[0,1,2,3,4,5,6]},stops:stops.map((name,i)=>({sectionId:s.stations.find(st=>st.name===name)!.sections[0].id,arrivalTime:i?`06:${String(minutes[i]).padStart(2,"0")}:00`:undefined,departureTime:i<stops.length-1?`06:${String(minutes[i]+(i?1:0)).padStart(2,"0")}:00`:undefined}))}});
}
function placed(s:MapState,formationId:string,stationName:string,offset=0) {
  const st=s.stations.find(st=>st.name===stationName)!;
  return run(s,{type:"fleet.formation.place",formationId,stationId:st.id,trackId:"track-1",distanceM:(st.sections[0].startM+st.sections[0].endM)/2+offset,orientation:"forward"});
}
function referenced() {
  let s=fixture();
  s=operation(s,"A",["1","2","3","4"],[1,4,8,12]);
  s=operation(s,"B",["5","2","6"],[2,4,15]);
  const a=s.operations.A.stops,b=s.operations.B.stops;
  s=run(s,{type:"operation.setParts",operationId:"B",parts:[{kind:"own",stopIds:[b[0].id,b[1].id]},{kind:"coupled",operationId:"A",fromStopId:a[1].id,toStopId:a[2].id,couplingOrder:1,orientation:"forward"},{kind:"own",stopIds:[b[2].id]}]});
  return s;
}

describe("運転編成と区間参照・自動充当",()=>{
  it("客車側の全区間運行と機関車3本の参照運行で交換する",()=>{
    let s=fixture();
    s=operation(s,"P",["1","2","3","4"],[1,4,8,12]);
    for(let i=0;i<2;i++){
      s=run(s,{type:"fleet.formation.create",name:`loco${i}`});
      s=run(s,{type:"fleet.vehicle.acquire",designId:"prototype-maintenance-car-1067"});
      s=run(s,{type:"fleet.formation.vehicle.add",formationId:s.fleet.formations.at(-1)!.id,vehicleId:s.fleet.vehicleUnits.at(-1)!.id,orientation:"forward"});
    }
    s.tracks[0].specification.gaugeId="gauge-1520mm";
    for(const [i,f] of s.fleet.formations.entries()){
      const unit=s.fleet.vehicleUnits.find(u=>u.id===f.vehicles[0].vehicleId)!;
      const id=`traction-class-${i}`;
      s.fleet.operatorClasses.push({id,operatorId:"op-default",className:id,baseVehicleDesignId:i?"prototype-yard-locomotive-1520":"prototype-yard-wagon-1520"});
      unit.operatorClassId=id;
    }
    const a=s.operations.P.stops;
    for(let i=0;i<3;i++){
      s=operation(s,`L${i+1}`,["1","4"],[1,12]);
      s=run(s,{type:"operation.setParts",operationId:`L${i+1}`,parts:[{kind:"coupled",operationId:"P",fromStopId:a[i].id,toStopId:a[i+1].id,couplingOrder:-1,orientation:"forward"}]});
    }
    expect(s.operations.L1.stops).toEqual([]);
    for(const [i,id] of ["P","L1","L2","L3"].entries()){
      const station=["1","1","2","3"][i];
      s=placed(s,s.fleet.formations[i].id,station,i===1?30:0);
      s=run(s,{type:"vehicleDuty.create",payload:{id:`d-${id}`,name:id,defaultFormationId:s.fleet.formations[i].id,assignments:[{operationId:id,sequence:1,serviceDayOffset:0}]}});
    }
    const result=executeCommand(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});s=result.state;
    expect(result.allocationReport!.unassigned).toEqual([]);
    const joined=new Set<string>();
    for(let i=0;i<100;i++){
      s=run(s,{type:"simulation.tick",elapsedSeconds:10});
      for(const t of s.operatingTrains)if(t.coupledToTrainId)joined.add(t.operationId);
      s=parseMapState(serializeMapState(s));
    }
    expect([...joined].sort()).toEqual(["L1","L2","L3"]);
    expect(Object.values(s.operationExecutions).map(e=>[e.operationId,e.status,e.failureReason]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])))).toEqual(["P","L1","L2","L3"].sort().map(id=>[id,"completed",undefined]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
  });
  it("核の位置に依存せず固定4+6を一体化し、構成編成を別充当できない",()=>{
    let s=fixture();
    for (const [index,count] of [[0,4],[1,6]]) for(let i=1;i<count;i++) {
      s=run(s,{type:"fleet.vehicle.acquire",designId:"prototype-maintenance-car-1067"});
      s=run(s,{type:"fleet.formation.vehicle.add",formationId:s.fleet.formations[index].id,vehicleId:s.fleet.vehicleUnits.at(-1)!.id,orientation:"forward"});
    }
    const [front,core]=s.fleet.formations;
    s=run(s,{type:"operatingFormation.set",id:"fixed",name:"4+6",coreFormationId:core.id,couplingPolicy:"fixed",members:[{formationId:front.id,orientation:"forward"},{formationId:core.id,orientation:"reversed"}]});
    expect(getRuntimeFormation(s.fleet,"fixed")!.vehicles).toHaveLength(10);
    expect(getAssignableFormations(s.fleet).map(f=>f.id)).toEqual(["fixed"]);
    expect(s.fleet.trains[0].coreFormationId).toBe(core.id);
    expect(()=>placed(s,front.id,"1")).toThrow("構成編成");
    s=placed(s,"fixed","1");
    expect(parseMapState(serializeMapState(s))).toEqual(s);
    expect(()=>run(s,{type:"operatingFormation.release",id:"fixed"})).toThrow();
    s=operation(s,"fixed-run",["1","4"],[1,6]);
    s=run(s,{type:"vehicleDuty.create",payload:{id:"fixed-duty",name:"固定組成運用",assignments:[{operationId:"fixed-run",sequence:1,serviceDayOffset:0}]}});
    s=run(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});
    expect(Object.values(s.operationExecutions)[0].formationId).toBe("fixed");
    s=run(s,{type:"simulation.tick",elapsedSeconds:600});
    expect(Object.values(s.operationExecutions)[0].status).toBe("completed");
    expect(s.operatingTrains).toHaveLength(1);
    expect(s.vehiclePlacements[0].formationId).toBe("fixed");
    s=run(s,{type:"fleet.formation.unplace",formationId:"fixed"});
    s=run(s,{type:"operatingFormation.release",id:"fixed"});
    expect(getAssignableFormations(s.fleet)).toHaveLength(2);
    expect(s.fleet.trains[0].retired).toBe(true);
    expect(parseMapState(serializeMapState(s))).toEqual(s);
  });

  it("Bは駅3を保存せずAの区間を展開し、その先を駅6へ走る",()=>{
    const s=referenced(),route=getResolvedRoute(s,"B")!;
    expect(s.operations.B.stops).toHaveLength(3);
    expect(s.operations.B.legs).toEqual([]);
    expect(route.stops.map(st=>s.stations.find(s=>s.id===st.stationId)!.name)).toEqual(["5","2","3","6"]);
    expect(route.legs).toHaveLength(3);
    expect(route.stops[2].arrivalTime).toBe(s.operations.A.stops[2].arrivalTime);
    expect(parseMapState(serializeMapState(s))).toEqual(s);
    expect(()=>run(s,{type:"operation.delete",payload:{id:"A"}})).toThrow("参照");
  });

  it("循環・逆順・切れた参照を原子的に拒否する",()=>{
    const s=referenced(),before=serializeMapState(s);
    expect(()=>run(s,{type:"operation.setParts",operationId:"A",parts:[{kind:"coupled",operationId:"B",fromStopId:s.operations.B.stops[0].id,toStopId:s.operations.B.stops[2].id,couplingOrder:1,orientation:"forward"}]})).toThrow();
    expect(()=>run(s,{type:"operation.setParts",operationId:"B",parts:[{kind:"coupled",operationId:"A",fromStopId:"missing",toStopId:s.operations.A.stops[2].id,couplingOrder:1,orientation:"forward"}]})).toThrow();
    expect(serializeMapState(s)).toBe(before);
  });

  it("同じ運転編成を往復運用へ自動充当し、前便完了後に折り返す",()=>{
    let s=fixture();
    s=operation(s,"out",["1","4"],[1,6]);
    s=operation(s,"back",["4","1"],[10,15]);
    s=run(s,{type:"vehicleDuty.create",payload:{id:"duty",name:"往復",assignments:[{operationId:"out",sequence:1,serviceDayOffset:0},{operationId:"back",sequence:2,serviceDayOffset:0}]}});
    const id=s.fleet.formations[0].id;s=placed(s,id,"1");
    const result=executeCommand(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});s=result.state;
    expect(result.allocationReport!.unassigned).toEqual([]);
    expect(result.allocationReport!.assigned).toEqual([{dutyId:"duty",formationId:id}]);
    expect(Object.values(s.operationExecutions).map(e=>e.formationId)).toEqual([id,id]);
    s=run(s,{type:"simulation.tick",elapsedSeconds:1200});
    expect(Object.values(s.operationExecutions).map(e=>({status:e.status,reason:e.failureReason}))).toEqual([{status:"completed",reason:undefined},{status:"completed",reason:undefined}]);
    expect(s.vehiclePlacements[0].stationId).toBe(s.stations[0].id);
    const again=executeCommand(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});
    expect(Object.values(again.state.operationExecutions)).toHaveLength(2);
  });

  it("編成不足と未設定時刻を理由付きで返す",()=>{
    let s=fixture();s=operation(s,"out",["1","4"],[1,6]);
    s=run(s,{type:"vehicleDuty.create",payload:{id:"duty",name:"運用",assignments:[{operationId:"out",sequence:1,serviceDayOffset:0}]}});
    const result=executeCommand(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});
    expect(result.allocationReport!.unassigned[0].reasons.join()).toContain("配置");
  });

  it("両運行が連結地点で合流し、Aに追従、分割後に別々の終点へ到達する",()=>{
    let s=referenced();
    s=placed(s,s.fleet.formations[0].id,"1");s=placed(s,s.fleet.formations[1].id,"5");
    for(const id of ["A","B"]) s=run(s,{type:"vehicleDuty.create",payload:{id:`duty-${id}`,name:id,assignments:[{operationId:id,sequence:1,serviceDayOffset:0}]}});
    const allocation=executeCommand(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"});s=allocation.state;
    expect(allocation.allocationReport!.unassigned).toEqual([]);
    expect(Object.values(s.operationExecutions)).toHaveLength(2);
    let observed=false;
    for(let i=0;i<40;i++){
      s=run(s,{type:"simulation.tick",elapsedSeconds:15});
      const follower=s.operatingTrains.find(t=>t.operationId==="B");
      if(follower?.coupledToTrainId){observed=true;expect(follower.position).toEqual(s.operatingTrains.find(t=>t.id===follower.coupledToTrainId)!.position);s=parseMapState(serializeMapState(s));}
    }
    expect(observed).toBe(true);
    expect(Object.values(s.operationExecutions).map(e=>({status:e.status,reason:e.failureReason}))).toEqual([{status:"completed",reason:undefined},{status:"completed",reason:undefined}]);
    expect(s.vehiclePlacements.map(p=>s.stations.find(st=>st.id===p.stationId)!.name).sort()).toEqual(["4","6"]);
  });

  it("併結後の全長でホーム長を検査し、充当を原子的に拒否する",()=>{
    let s=referenced();
    const section=s.stations.find(st=>st.name==="2")!.sections[0];section.endM=section.startM+20;
    s=placed(s,s.fleet.formations[0].id,"1");s=placed(s,s.fleet.formations[1].id,"5");
    for(const id of ["A","B"])s=run(s,{type:"vehicleDuty.create",payload:{id:`duty-${id}`,name:id,assignments:[{operationId:id,sequence:1,serviceDayOffset:0}]}});
    const before=serializeMapState(s);
    expect(()=>run(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"})).toThrow("編成");
    expect(serializeMapState(s)).toBe(before);
  });

  it("同じ日の同じ運行を二つの運用で二重充当しない",()=>{
    let s=fixture();s=operation(s,"out",["1","4"],[1,6]);
    for(const id of ["one","two"])s=run(s,{type:"vehicleDuty.create",payload:{id,name:id,assignments:[{operationId:"out",sequence:1,serviceDayOffset:0}]}});
    expect(()=>run(s,{type:"vehicleDuty.allocate",serviceDate:"1900-01-01"})).toThrow("二重充当");
  });

  it("v23の旧併結計画を勝手に固定組成へ有効化しない",()=>{
    const raw=JSON.parse(serializeMapState(fixture()));raw.version=23;
    raw.fleet.trains=[{id:"legacy",name:"旧計画",formations:raw.fleet.formations.map((f:any)=>({formationId:f.id,orientation:"forward",destinationStationId:raw.stations[0].id})),warnings:[]}];
    const migrated=parseMapState(JSON.stringify(raw));
    expect(migrated.version).toBe(25);
    expect(migrated.fleet.trains[0].coreFormationId).toBeUndefined();
    expect(getAssignableFormations(migrated.fleet)).toHaveLength(2);
    expect(parseMapState(serializeMapState(migrated))).toEqual(migrated);
  });
});
