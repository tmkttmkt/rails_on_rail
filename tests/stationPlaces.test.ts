import { describe, expect, it } from "vitest";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { stationComplexBounds, stationsNearRange } from "../src/simulation/stationPlaces";
import { COMPLEX_EXPAND_PX, collapsedStationComplexes } from "../src/ui/renderer";
import { createInitialState, type MapState } from "../src/simulation/model";
import { parseMapState, serializeMapState } from "../src/simulation/persistence";
const run=(s:MapState,c:MapCommand)=>executeCommand(s,c).state;
function base(){let s=run(createInitialState(),{type:"track.create",kind:"side",geometry:"straight",points:[{x:0,y:0},{x:600,y:0}]});return run(s,{type:"stationComplex.create",name:"駅と車両基地"});}
/** 600 mの側線1本を所有する停車場を1つ持つ状態。 */
function place(role:"stabling"|"headshunt"="stabling"){const s=base();return run(s,{type:"station.register",station:{complexId:s.stationComplexes[0].id,name:"構内線群",role,basis:"layout",sections:[{trackId:"track-1",startM:0,endM:600}]}});}

describe("駅グループ・停車場",()=>{
  it("線路を変えずに同一線路を留置・引上げへ分割して保存できる",()=>{
    let s=place();const points=JSON.stringify(s.tracks);const id=s.stations[0].id;
    s=run(s,{type:"station.split",stationId:id,parts:[{name:"留置線",role:"stabling",sections:[{trackId:"track-1",startM:0,endM:300}]},{name:"引上げ線",role:"headshunt",sections:[{trackId:"track-1",startM:300,endM:600}]}]});
    expect(s.stations.map((st)=>st.role)).toEqual(["stabling","headshunt"]);
    expect(s.stations[1].sections.length).toBeGreaterThan(0);
    expect(JSON.stringify(s.tracks)).toBe(points);
    expect(parseMapState(serializeMapState(s))).toEqual(s);
  });

  it("所有区間の重複・分割時の欠落・空の分割を原子的に拒否する",()=>{
    const s=place(),original=JSON.stringify(s);const group=s.stationComplexes[0].id;
    expect(()=>run(s,{type:"station.register",station:{complexId:group,name:"重複",role:"stabling",basis:"layout",sections:[{trackId:"track-1",startM:100,endM:200}]}})).toThrow("重複");
    expect(()=>run(s,{type:"station.split",stationId:s.stations[0].id,parts:[{name:"A",role:"stabling",sections:[{trackId:"track-1",startM:0,endM:100}]},{name:"B",role:"stabling",sections:[{trackId:"track-1",startM:200,endM:600}]}]})).toThrow("過不足");
    expect(JSON.stringify(s)).toBe(original);
  });

  it("引上げ線へは留置配置しない",()=>{
    const s=run(place("headshunt"),{type:"fleet.formation-template.acquire",templateId:"test-single-locomotive"});
    expect(s.stations[0].sections.length).toBeGreaterThan(0);
    expect(()=>run(s,{type:"fleet.formation.place",formationId:s.fleet.formations[0].id,stationId:s.stations[0].id,trackId:"track-1",distanceM:300})).toThrow("引上げ線");
  });

  it("所属を残した親の削除と、所有線路の直接編集を拒否する",()=>{
    const s=place();
    expect(()=>run(s,{type:"stationComplex.delete",complexId:s.stationComplexes[0].id})).toThrow("停車場・特殊施設");
    expect(()=>run(s,{type:"track.delete",trackId:"track-1"})).toThrow("停車場");
    expect(()=>run(s,{type:"turnout.create",trackId:"track-1",position:{x:200,y:0},typeId:"turnout-no12",side:"left"})).toThrow("停車場");
  });

  it("役割を変えると停車範囲を作り直し、所属を外しても線路を保つ",()=>{
    let s=place();const id=s.stations[0].id;
    s=run(s,{type:"station.setRole",stationId:id,role:"workshop"});
    expect(s.stations[0].role).toBe("workshop");
    expect(s.stations[0].sections.length).toBeGreaterThan(0);
    // グループから外しても停車場と線路は残る。グループが空になれば削除できる。
    s=run(s,{type:"station.setComplex",stationId:id});
    expect(s.stations[0].complexId).toBeUndefined();
    expect(s.tracks).toHaveLength(1);
    expect(run(s,{type:"stationComplex.delete",complexId:s.stationComplexes[0].id}).stationComplexes).toHaveLength(0);
    expect(parseMapState(serializeMapState(s))).toEqual(s);
  });

  it("停車場を撤去すると所有区間も解け、線路は残る",()=>{
    const s=place();const tracks=JSON.stringify(s.tracks);
    const t=run(s,{type:"station.delete",stationId:s.stations[0].id});
    expect(t.stations).toHaveLength(0);
    expect(JSON.stringify(t.tracks)).toBe(tracks);
    // 所有が解けたので線路を撤去できるようになる。
    expect(run(t,{type:"track.delete",trackId:"track-1"}).tracks).toHaveLength(0);
  });

  it("壊れた保存を拒否する",()=>{
    const s=place();
    const missingGroup=JSON.parse(serializeMapState(s));missingGroup.stations[0].complexId="missing";
    expect(()=>parseMapState(JSON.stringify(missingGroup))).toThrow("駅グループ");
    const badRole=JSON.parse(serializeMapState(s));badRole.stations[0].role="throat";
    expect(()=>parseMapState(JSON.stringify(badRole))).toThrow("役割");
    const noId=JSON.parse(serializeMapState(s));noId.stations[0].sections=[{trackId:"track-1",startM:0,endM:100}];
    expect(()=>parseMapState(JSON.stringify(noId))).toThrow("停車区間が正しくありません");
    const tooLong=JSON.parse(serializeMapState(s));tooLong.stations[0].sections=[{id:"station-1-s-9",trackId:"track-1",startM:0,endM:99999}];
    expect(()=>parseMapState(JSON.stringify(tooLong))).toThrow("線路長を超えています");
  });

  it("広い構内と小さな側線群を同じ倍率で切り替えない",()=>{
    let s=place();// 既存は600 m。60 mの小さな側線群をもう一つ作る。
    s=run(s,{type:"track.create",kind:"side",geometry:"straight",points:[{x:0,y:5000},{x:60,y:5000}]});
    s=run(s,{type:"stationComplex.create",name:"小側線群"});
    const small=s.stationComplexes[1].id;
    s=run(s,{type:"station.register",station:{complexId:small,name:"側線",role:"stabling",basis:"layout",sections:[{trackId:"track-2",startM:0,endM:60}]}});
    const bounds=stationComplexBounds(s,s.stationComplexes[0].id)!;
    expect(bounds.spanM).toBeCloseTo(600,1);
    // 大きい構内が展開する倍率でも、小さい側線群はまだ折りたたみのまま。
    const collapsed=collapsedStationComplexes(s,{x:0,y:0,zoom:COMPLEX_EXPAND_PX/600*1.1,rotation:0});
    expect([...collapsed.keys()]).toEqual([small]);
    expect(stationComplexBounds(s,"missing")).toBeNull();
  });
  it("停車区間の追加先候補を指定した範囲に近い順で返す",()=>{
    // 1本の線路に3つの停車場。登録順は近い順と一致させない。
    let s=run(createInitialState(),{type:"track.create",geometry:"straight",points:[{x:0,y:0},{x:1200,y:0}]});
    for(const [name,startM,endM] of [["遠い",1100,1200],["近い",300,400],["中間",700,800]] as const){
      s=run(s,{type:"station.register",station:{name,role:"platform",basis:"source",sections:[{trackId:"track-1",startM,endM}]}});
    }
    const ordered=stationsNearRange(s,{trackId:"track-1",startM:400,endM:500});
    expect(ordered.map((o)=>o.station.name)).toEqual(["近い","中間","遠い"]);
    expect(ordered[0].distanceM).toBeCloseTo(100,1);// 350 mの代表点と450 mの範囲中央
  });

  it("停車区間が未確定な停車場は駅の位置で距離を測る",()=>{
    let s=run(createInitialState(),{type:"track.create",geometry:"straight",points:[{x:0,y:0},{x:1200,y:0}]});
    s=run(s,{type:"station.register",station:{name:"範囲あり",role:"platform",basis:"source",sections:[{trackId:"track-1",startM:1000,endM:1100}]}});
    s=run(s,{type:"station.register",station:{name:"ホーム未確定",role:"platform",basis:"source",position:{x:500,y:20},sections:[],unresolvedReason:"ホーム未提供"}});
    const unresolved=s.stations.find((st)=>st.sections.length===0)!;
    expect(unresolved.position).toEqual({x:500,y:20});// 登録した位置を保持している
    const ordered=stationsNearRange(s,{trackId:"track-1",startM:400,endM:600});
    expect(ordered.map((o)=>o.station.name)).toEqual(["ホーム未確定","範囲あり"]);
    expect(ordered[0].distanceM).toBeCloseTo(20,1);// 範囲中央500 mの真横20 m
  });
});
