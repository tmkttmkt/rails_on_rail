import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState } from "../src/simulation/model";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
import { sectionRangesBetween } from "../src/simulation/stationPlaces";

const run = (state: MapState, command: MapCommand) => executeCommand(state, command).state;
function fixture() {
  let state = createInitialState();
  for (const y of [0,20]) state=run(state,{type:"track.create",kind:"main",geometry:"straight",points:[{x:0,y},{x:600,y}]});
  return run(state,{type:"station.createRange",name:"試験駅",trackId:"track-1",startPosition:{x:100,y:0},endPosition:{x:200,y:0}});
}

describe("停車場の部分編集", () => {
  it("両端の伸縮でIDと他部分を保ち、所有区間と端点座標を同期する", () => {
    let state=fixture();const stationId=state.stations[0].id, sectionId=state.stations[0].sections[0].id;
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-2",startM:150,endM:250}]});
    const second=structuredClone(state.stations[0].sections[1]);
    for (const [startM,endM] of [[50,300],[120,180]]) {
      state=run(state,{type:"station.section.resize",stationId,sectionId,startM,endM});
      expect(state.stations[0].sections[0]).toMatchObject({id:sectionId,trackId:"track-1",startM,endM});
      expect(state.stations[0].sections[1]).toEqual(second);
      expect(state.stations[0].sections.map(({trackId,startM:s,endM:e})=>({trackId,startM:s,endM:e}))).toContainEqual({trackId:"track-1",startM,endM});
      expect(parseMapState(serializeMapState(state))).toEqual(state);
    }
    expect(state.stations).toHaveLength(1);
  });

  it("別線路と同じ線路の離れた部分を追加し、指定部分だけ削除する", () => {
    let state=fixture(); const stationId=state.stations[0].id;
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-2",startM:100,endM:220}]});
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-1",startM:300,endM:400}]});
    const remaining=state.stations[0].sections.filter((p)=>p.trackId==="track-1");
    const removed=state.stations[0].sections.find((p)=>p.trackId==="track-2")!;
    const tracks=structuredClone(state.tracks);
    state=run(state,{type:"station.section.delete",stationId,sectionId:removed.id});
    expect(state.stations[0].sections).toEqual(remaining);
    expect(state.stations[0].sections.map(({trackId,startM,endM})=>({trackId,startM,endM}))).toEqual([{trackId:"track-1",startM:100,endM:200},{trackId:"track-1",startM:300,endM:400}]);
    expect(state.tracks).toEqual(tracks);
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("最後の部分を削除しても停車場を残し、再び部分を追加できる", () => {
    let state=fixture();const stationId=state.stations[0].id, position=structuredClone(state.stations[0].position);
    state=run(state,{type:"station.section.delete",stationId,sectionId:state.stations[0].sections[0].id});
    expect(state.stations[0]).toMatchObject({id:stationId,position,sections:[]});
    expect(state.stations[0].unresolvedReason).toBeTruthy();
    expect(parseMapState(serializeMapState(state))).toEqual(state);
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-2",startM:200,endM:300}]});
    expect(state.stations[0].unresolvedReason).toBeUndefined();
    expect(state.stations).toHaveLength(1);
  });

  it("短すぎる範囲・線路外・重複・他停車場所有区間を原子的に拒否する", () => {
    let state=fixture();const stationId=state.stations[0].id,sectionId=state.stations[0].sections[0].id;
    for(const [startM,endM] of [[100,100.5],[-1,100],[100,601],[NaN,300],[300,200]]) {
      expect(()=>run(state,{type:"station.section.resize",stationId,sectionId,startM,endM})).toThrow("1 m以上");
    }
    expect(()=>run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-1",startM:150,endM:300}]})).toThrow("重複");
    state=run(state,{type:"stationComplex.create",name:"他構内"});
    state=run(state,{type:"station.register",station:{name:"他の所有区間",role:"platform",complexId:state.stationComplexes[0].id,basis:"layout",sections:[{trackId:"track-2",startM:300,endM:400}]}});
    const before=structuredClone(state);
    expect(()=>run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-2",startM:250,endM:350}]})).toThrow("停車区間と重複");
    expect(state).toEqual(before);
    expect(()=>run(state,{type:"station.section.delete",stationId,sectionId:"missing"})).toThrow("停車区間がありません");
  });

  it("経路参照または留置配置のある駅の部分変更を拒否する", () => {
    let state=fixture();const stationId=state.stations[0].id,sectionId=state.stations[0].sections[0].id;
    state=run(state,{type:"station.createRange",name:"終点",trackId:"track-1",startPosition:{x:400,y:0},endPosition:{x:500,y:0}});
    const routed=run(state,{type:"route.create",name:"試験経路",stationIds:state.stations.map((s)=>s.id)});
    expect(()=>run(routed,{type:"station.section.resize",stationId,sectionId,startM:100,endM:250})).toThrow("経路");
    state=run(state,{type:"fleet.formation-template.acquire",templateId:"test-single-locomotive"});
    state=run(state,{type:"fleet.formation.place",formationId:state.fleet.formations[0].id,stationId,trackId:"track-1",distanceM:150});
    expect(()=>run(state,{type:"station.section.delete",stationId,sectionId})).toThrow("停車区間外");
  });

  it("別の駅の配置・運転は対象外の部分編集を妨げない", () => {
    let state=fixture();const stationId=state.stations[0].id, sectionId=state.stations[0].sections[0].id;
    for(const [name,start,end] of [["別線始発",100,200],["別線終点",400,500]] as const) state=run(state,{type:"station.createRange",name,trackId:"track-2",startPosition:{x:start,y:20},endPosition:{x:end,y:20}});
    state=run(state,{type:"route.create",name:"別線の経路",stationIds:state.stations.slice(1).map((s)=>s.id)});
    state=run(state,{type:"fleet.formation-template.acquire",templateId:"test-single-locomotive"});
    const formationId=state.fleet.formations[0].id;
    state=run(state,{type:"fleet.formation.place",formationId,stationId:state.stations[1].id,trackId:"track-2",distanceM:150});
    const placements=structuredClone(state.vehiclePlacements);
    state=run(state,{type:"station.section.resize",stationId,sectionId,startM:100,endM:250});
    expect(state.vehiclePlacements).toEqual(placements);
    state=run(state,{type:"train.dispatch",routeId:Object.keys(state.operations)[0],formationId,name:"別線運転"});
    const trains=structuredClone(state.operatingTrains);
    expect(trains.some((t)=>t.state!=="completed")).toBe(true);
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-1",startM:300,endM:350}]});
    state=run(state,{type:"station.section.delete",stationId,sectionId});
    expect(state.operatingTrains).toEqual(trains);
    expect(state.stations[0].sections).toHaveLength(1);
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("同じ駅の配置範囲を残す伸縮・追加を許し、車両を追い出す変更だけ拒否する", () => {
    let state=fixture();const stationId=state.stations[0].id,sectionId=state.stations[0].sections[0].id;
    state=run(state,{type:"fleet.formation-template.acquire",templateId:"test-single-locomotive"});
    state=run(state,{type:"fleet.formation.place",formationId:state.fleet.formations[0].id,stationId,trackId:"track-1",distanceM:150});
    const placements=structuredClone(state.vehiclePlacements);
    for(const [startM,endM] of [[50,300],[130,170]]) state=run(state,{type:"station.section.resize",stationId,sectionId,startM,endM});
    state=run(state,{type:"station.section.add",stationId,ranges:[{trackId:"track-2",startM:100,endM:200}]});
    expect(state.vehiclePlacements).toEqual(placements);
    const before=structuredClone(state);
    expect(()=>run(state,{type:"station.section.resize",stationId,sectionId,startM:155,endM:170})).toThrow("配置車両");
    expect(()=>run(state,{type:"station.section.delete",stationId,sectionId})).toThrow("配置車両");
    expect(state).toEqual(before);
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });
  it("分岐をまたぐ指定を線路ごとの停車区間へ分けて一度に追加する", () => {
    // 600 mの線路の端へ、同じ向きの線路をもう1本継ぐ（継目で接続）。
    let state=fixture();
    state=run(state,{type:"track.create",kind:"main",geometry:"straight",points:[{x:600,y:0},{x:1000,y:0}]});
    state=run(state,{type:"track.connect",trackId:"track-1",otherTrackId:"track-3",position:{x:600,y:0}});
    const stationId=state.stations[0].id;
    const ranges=sectionRangesBetween(state,{trackId:"track-1",distanceM:500},{trackId:"track-3",distanceM:120});
    expect(ranges).toEqual([{trackId:"track-1",startM:500,endM:600},{trackId:"track-3",startM:0,endM:120}]);
    state=run(state,{type:"station.section.add",stationId,ranges});
    const added=state.stations[0].sections.filter((s)=>s.trackId!=="track-2");
    expect(added.map(({trackId,startM,endM})=>({trackId,startM,endM}))).toEqual([
      {trackId:"track-1",startM:100,endM:200},{trackId:"track-1",startM:500,endM:600},{trackId:"track-3",startM:0,endM:120},
    ]);
    expect(parseMapState(serializeMapState(state))).toEqual(state);
  });

  it("またいだ範囲の1本でも通らなければ全体を適用しない", () => {
    let state=fixture();
    state=run(state,{type:"track.create",kind:"main",geometry:"straight",points:[{x:600,y:0},{x:1000,y:0}]});
    state=run(state,{type:"track.connect",trackId:"track-1",otherTrackId:"track-3",position:{x:600,y:0}});
    state=run(state,{type:"stationComplex.create",name:"他構内"});
    state=run(state,{type:"station.register",station:{name:"他の所有区間",role:"platform",complexId:state.stationComplexes[0].id,basis:"layout",sections:[{trackId:"track-3",startM:50,endM:150}]}});
    const stationId=state.stations[0].id, before=structuredClone(state);
    expect(()=>run(state,{type:"station.section.add",stationId,ranges:[
      {trackId:"track-1",startM:500,endM:600},{trackId:"track-3",startM:0,endM:120},
    ]})).toThrow("停車区間と重複");
    expect(state).toEqual(before);
  });

  it("繋がっていない2点は範囲にしない", () => {
    const state=fixture();// track-1 と track-2 は平行で接続が無い。
    expect(()=>sectionRangesBetween(state,{trackId:"track-1",distanceM:100},{trackId:"track-2",distanceM:200})).toThrow("繋がっていない");
  });
});
