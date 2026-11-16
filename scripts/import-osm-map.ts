import fs from "node:fs";
import path from "node:path";
import { executeCommand, type MapCommand } from "../src/simulation/commands";
import { createInitialState, type MapState, type Point } from "../src/simulation/model";
import { inspectTrackRadii } from "../src/simulation/inspection";
import { analyzeLine } from "../src/simulation/geometry";
import { createSaveFile, parseSaveFile, serializeSaveFile } from "../src/simulation/persistence";
import { trackCatalog } from "../src/data/trackCatalog";
import { getUsableStablingSpans } from "../src/simulation/stabling";
import { getPlatformImportRange } from "../src/simulation/stationImportRange";
import { matchStationPlatforms, MIN_PASSENGER_IMPORT_LENGTH_M, type OsmPassengerTrack, type OsmPlatform } from "../src/simulation/osmStationPlatforms";

// OpenStreetMapの鉄道データ（Overpass APIの応答JSON）からマップを生成する。
// 取得手順は docs/tasks/2026-11-05_import-osm-railway-data.md を参照する。
// 出典表示: (c) OpenStreetMap contributors / ODbL
// 生成物はODbLの継承義務を負うため、リポジトリへコミットしない（.gitignore 参照）。

const inputPath = process.argv[2];
const outputPath = path.resolve(process.cwd(), process.argv[3] ?? "saves/osm-import.json");
const saveName = process.argv[4] ?? "OSM取り込みマップ";
const stationsPath = process.argv[5];
const platformsPath = process.argv[6];
const landusePath = process.argv[7];
if (!inputPath) {
  console.error("使い方: vite-node scripts/import-osm-map.ts <overpass.json> [出力先] [セーブ名] [駅のoverpass.json] [ホームのoverpass.json]");
  process.exit(1);
}

const SPECIFICATION = {
  gaugeId: "gauge-1435mm",
  railProfileId: "en-60e1",
  supportSystemId: "pc-sleeper-ballast",
  roadbedId: "standard-drained-roadbed",
};
const DEFAULT_SPEED_KMH = 80;
const SIDE_TRACK_SPEED_KMH = 25; // 側線は入換速度。制限速度の導出は別Task
const THROUGH_PAIR_MAX_DEVIATION_DEG = 40; // これを超える組は直進とみなさない
// OSMの点列はデジタイズ由来の揺れを含む。円弧チェーンへ当てはめると
// 接線が累積して発振し、曲率が破綻する（実測で最小半径39.7 m -> 7.1 m）。
// 測位精度より十分小さい許容で簡略化し、ポリラインのまま敷設する。
const SIMPLIFY_TOLERANCE_M = 2;
// 円弧当てはめは始端接線と弦の向きが食い違うと巨大な円弧を生成し、
// 線路が元の範囲から大きく外れる。生成後に妥当性を検査して破棄する。
const MAX_LENGTH_RATIO = 1.3;        // 生成線形長 / 入力ポリライン長 の上限
const MIN_PLAUSIBLE_RADIUS_M = 40;   // これ未満の半径は破綻とみなす
// 有効長: 分岐器の上や車両接触限界の外側には車両を止められない。
// 線路上の分岐点で区切り、その内側を停車に使える区間とする。
const FOULING_CLEARANCE_M = 25;
// 急曲線には車両を留置しない。咽喉部の曲線を停車地点から外す。
const STABLING_MIN_RADIUS_M = 250;
// 留置には編成が収まる有効長が要る。咽喉部の短い渡り線などは停車地点にしない。
const STABLING_MIN_USABLE_M = 150;
const STATION_MAX_DISTANCE_M = 150;  // 駅ノードからこの距離内の線路へ設置する
const STATION_DUPLICATE_M = 300;     // 同名駅がこの距離内にあれば同一とみなす
// 未確定の駅をこの距離内に置かない。確定した駅のそばに名前だけの駅を重ねないため。
// 停車区間を確定できた駅はこの距離で除外しない（成増と地下鉄成増のように別会社の別駅が並ぶ）。
// 他社線へホームが付くのは、ホームと線路の事業者一致で防いでいる。
const STATION_MIN_SEPARATION_M = 250;
// ホーム照合候補を駅の近傍へ限定する距離。距離だけでは旅客線路として採用しない。
const STATION_TRACK_RADIUS_M = 150;

// ---- 入力 ---------------------------------------------------------------
interface OsmNode { type: "node"; id: number; lat: number; lon: number }
interface OsmWay { type: "way"; id: number; nodes: number[]; tags?: Record<string, string> }
const document = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), inputPath), "utf8")) as { elements: (OsmNode | OsmWay)[] };
const osmNodes = new Map<number, OsmNode>();
const osmWays: OsmWay[] = [];
for (const element of document.elements) {
  if (element.type === "node") osmNodes.set(element.id, element);
  else if (element.type === "way") osmWays.push(element);
}

// ---- 投影: 範囲中心の緯度における正距円筒近似 ---------------------------
let latSum = 0;
let lonSum = 0;
for (const node of osmNodes.values()) { latSum += node.lat; lonSum += node.lon; }
const lat0 = latSum / Math.max(1, osmNodes.size);
const lon0 = lonSum / Math.max(1, osmNodes.size);
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LON = 111320 * Math.cos((lat0 * Math.PI) / 180);
const project = (id: number): Point => {
  const node = osmNodes.get(id)!;
  return { x: (node.lon - lon0) * M_PER_DEG_LON, y: -(node.lat - lat0) * M_PER_DEG_LAT };
};

// ---- ポリラインの簡略化（Douglas-Peucker） -----------------------------
function simplify(points: Point[], toleranceM: number): Point[] {
  if (points.length < 3) return points;
  const first = points[0];
  const last = points[points.length - 1];
  const dx = last.x - first.x;
  const dy = last.y - first.y;
  const length = Math.hypot(dx, dy) || 1;
  let maxDistance = 0;
  let farthest = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const distance = Math.abs(dx * (points[index].y - first.y) - dy * (points[index].x - first.x)) / length;
    if (distance > maxDistance) { maxDistance = distance; farthest = index; }
  }
  if (maxDistance <= toleranceM) return [first, last];
  return [
    ...simplify(points.slice(0, farthest + 1), toleranceM).slice(0, -1),
    ...simplify(points.slice(farthest), toleranceM),
  ];
}

// ---- ノード接続数 -------------------------------------------------------
// 端点は1、途中ノードは2として数える。2以外をキーノード（分岐・終端）とする。
const incidence = new Map<number, number>();
const wayNodes = osmWays.map((way) => way.nodes.filter((id) => osmNodes.has(id)));
// service タグ（yard / siding / spur）は側線を表す
const waySideness = osmWays.map((way) => {
  const service = way.tags?.service;
  return service === "yard" || service === "siding" || service === "spur";
});
// service=yard は仕分け・組成を行う操車場、siding / spur は留置・側線である。
const wayIsYard = osmWays.map((way) => way.tags?.service === "yard");
for (const nodes of wayNodes) {
  nodes.forEach((id, index) => {
    incidence.set(id, (incidence.get(id) ?? 0) + (index === 0 || index === nodes.length - 1 ? 1 : 2));
  });
}
const isKeyNode = (id: number): boolean => (incidence.get(id) ?? 0) !== 2;

// ---- 辺（キーノード間のポリライン）へ分解 -------------------------------
interface Edge { id: number; from: number; to: number; nodes: number[]; side: boolean; yard: boolean; tags: Record<string, string> }
const edges: Edge[] = [];
wayNodes.forEach((nodes, wayIndex) => {
  let start = 0;
  for (let index = 1; index < nodes.length; index += 1) {
    if (isKeyNode(nodes[index]) || index === nodes.length - 1) {
      const slice = nodes.slice(start, index + 1);
      if (slice.length >= 2) {
        edges.push({ id: edges.length, from: slice[0], to: slice[slice.length - 1], nodes: slice, side: waySideness[wayIndex], yard: wayIsYard[wayIndex], tags: osmWays[wayIndex].tags ?? {} });
      }
      start = index;
    }
  }
});

const edgesAtNode = new Map<number, number[]>();
for (const edge of edges) {
  for (const endpoint of [edge.from, edge.to]) {
    if (!edgesAtNode.has(endpoint)) edgesAtNode.set(endpoint, []);
    edgesAtNode.get(endpoint)!.push(edge.id);
  }
}

// 節点から見た辺の向き（節点から離れる方向）
function edgeDirectionAt(edge: Edge, nodeId: number): number {
  const forward = edge.from === nodeId;
  const a = project(nodeId);
  const b = project(forward ? edge.nodes[1] : edge.nodes[edge.nodes.length - 2]);
  return Math.atan2(b.y - a.y, b.x - a.x);
}

function collinearDeviationDeg(first: number, second: number): number {
  let diff = Math.abs(first - second) % (2 * Math.PI);
  if (diff > Math.PI) diff = 2 * Math.PI - diff;
  return Math.abs(180 - (diff * 180) / Math.PI);
}

// ---- 節点ごとに直進対を決める -------------------------------------------
// 最も直線に近い一対を直進とみなし、残りを分岐側として扱う。
const throughPartner = new Map<string, number>(); // `${nodeId}:${edgeId}` -> 相手辺ID
const divergingAt = new Map<number, number[]>();  // nodeId -> 分岐側の辺ID
for (const [nodeId, list] of edgesAtNode) {
  const unique = [...new Set(list)];
  if (unique.length < 2) continue;
  let best: { a: number; b: number; deviation: number } | undefined;
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      // 本線と側線をまたいで直進として連鎖させない。
      // またぐと側線が本線の経路へ吸収され、区分が失われる。
      if (edges[unique[i]].side !== edges[unique[j]].side) continue;
      const deviation = collinearDeviationDeg(edgeDirectionAt(edges[unique[i]], nodeId), edgeDirectionAt(edges[unique[j]], nodeId));
      if (!best || deviation < best.deviation) best = { a: unique[i], b: unique[j], deviation };
    }
  }
  if (best && best.deviation <= THROUGH_PAIR_MAX_DEVIATION_DEG) {
    throughPartner.set(`${nodeId}:${best.a}`, best.b);
    throughPartner.set(`${nodeId}:${best.b}`, best.a);
    divergingAt.set(nodeId, unique.filter((id) => id !== best!.a && id !== best!.b));
  } else {
    divergingAt.set(nodeId, unique.slice(1));
  }
}

// ---- 辺を直進で連鎖させ「通し経路」にまとめる ---------------------------
interface Route { id: number; nodes: number[]; edgeIds: number[] }
const routeIsSide = (route: Route): boolean =>
  route.edgeIds.filter((id) => edges[id].side).length * 2 > route.edgeIds.length;
const routeIsYard = (route: Route): boolean =>
  route.edgeIds.filter((id) => edges[id].yard).length * 2 > route.edgeIds.length;
const routeOfEdge = new Map<number, number>();
const routes: Route[] = [];
for (const seed of edges) {
  if (routeOfEdge.has(seed.id)) continue;
  const chain: { edge: Edge; forward: boolean }[] = [];
  const visited = new Set<number>();

  let forwardStep: { edge: Edge; entry: number } | undefined = { edge: seed, entry: seed.from };
  while (forwardStep && !visited.has(forwardStep.edge.id)) {
    visited.add(forwardStep.edge.id);
    const forward: boolean = forwardStep.entry === forwardStep.edge.from;
    chain.push({ edge: forwardStep.edge, forward });
    const exit: number = forward ? forwardStep.edge.to : forwardStep.edge.from;
    const partner = throughPartner.get(`${exit}:${forwardStep.edge.id}`);
    forwardStep = partner !== undefined && !visited.has(partner) ? { edge: edges[partner], entry: exit } : undefined;
  }

  const head = chain[0];
  let backEntry = head.forward ? head.edge.from : head.edge.to;
  let backPartner = throughPartner.get(`${backEntry}:${head.edge.id}`);
  while (backPartner !== undefined && !visited.has(backPartner)) {
    visited.add(backPartner);
    const edge = edges[backPartner];
    const forward = edge.to === backEntry;
    chain.unshift({ edge, forward });
    backEntry = forward ? edge.from : edge.to;
    backPartner = throughPartner.get(`${backEntry}:${edge.id}`);
  }

  const nodes: number[] = [];
  for (const { edge, forward } of chain) {
    const sequence = forward ? edge.nodes : [...edge.nodes].reverse();
    for (const id of sequence) if (nodes[nodes.length - 1] !== id) nodes.push(id);
  }
  const route: Route = { id: routes.length, nodes, edgeIds: chain.map((c) => c.edge.id) };
  routes.push(route);
  for (const { edge } of chain) routeOfEdge.set(edge.id, route.id);
}

const keyNodeCount = [...incidence.keys()].filter(isKeyNode).length;
const branchNodeCount = [...divergingAt.values()].filter((list) => list.length > 0).length;
console.log(`OSM: way=${osmWays.length} node=${osmNodes.size}`);
console.log(`分解: 辺=${edges.length} 通し経路=${routes.length} キーノード=${keyNodeCount} 分岐を持つ節点=${branchNodeCount}`);

// ---- 線形の組み立て -----------------------------------------------------
// 辺ごとに簡略化して連結する。キーノード（分岐・終端）は辺の境界なので
// 必ず頂点として残り、接続の転記で位置がずれない。
function routePolyline(route: Route): Point[] {
  const points: Point[] = [];
  let cursor = 0;
  for (const nodeId of route.nodes) void nodeId;
  // route.nodes を辺の境界で切り分ける
  for (const edgeId of route.edgeIds) {
    const edge = edges[edgeId];
    const span = edge.nodes.length;
    const slice = route.nodes.slice(cursor, cursor + span);
    cursor += span - 1;
    const simplified = simplify(slice.map(project), SIMPLIFY_TOLERANCE_M);
    for (const point of simplified) {
      const last = points[points.length - 1];
      if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 0.01) points.push(point);
    }
  }
  return points;
}

function polylineLength(points: Point[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    total += Math.hypot(points[index + 1].x - points[index].x, points[index + 1].y - points[index].y);
  }
  return total;
}

let state: MapState = createInitialState();
const run = (command: MapCommand): void => { state = executeCommand(state, command).state; };
const stats = {
  tracks: 0, trackFailed: 0, implausible: 0,
  joints: 0, turnouts: 0, jointFailed: 0, turnoutFailed: 0, passingSkipped: 0,
};

// ---- Phase 1: 幾何だけを全線敷設する（接続は付けない） -----------------
const trackIdOfRoute = new Map<number, string>();
const yardTrackIds = new Set<string>();
for (const route of routes) {
  const points = routePolyline(route);
  if (points.length < 2) { stats.trackFailed += 1; continue; }
  const id = `track-${state.nextTrackId}`;
  const side = routeIsSide(route);
  try {
    run({
      type: "track.create",
      kind: side ? "side" : "main",
      geometry: "straight",
      points,
      specification: SPECIFICATION,
      designSpeedKmh: side ? SIDE_TRACK_SPEED_KMH : DEFAULT_SPEED_KMH,
    });
  } catch {
    stats.trackFailed += 1;
    continue;
  }
  const created = state.tracks.find((item) => item.id === id);
  const radius = created?.engineering.builtMinimumRadiusM ?? null;
  if (created && radius !== null && radius < MIN_PLAUSIBLE_RADIUS_M) {
    try { run({ type: "track.delete", trackId: id }); } catch { /* noop */ }
    stats.implausible += 1;
    continue;
  }
  trackIdOfRoute.set(route.id, id);
  if (routeIsYard(route)) yardTrackIds.add(id);
  stats.tracks += 1;
}
console.log(`Phase 1 敷設: 線路=${stats.tracks}（側線${state.tracks.filter((t) => t.kind === "side").length}） 失敗=${stats.trackFailed} 半径不足で撤去=${stats.implausible}`);

// ---- Phase 2: 共有ノードごとに接続を転記する ---------------------------
// OSM側は共有ノードで接続を持っているので、復元ではなく転記である。
const routesAtNode = new Map<number, number[]>();
for (const route of routes) {
  for (const nodeId of route.nodes) {
    if (!isKeyNode(nodeId)) continue;
    if (!routesAtNode.has(nodeId)) routesAtNode.set(nodeId, []);
    const list = routesAtNode.get(nodeId)!;
    if (!list.includes(route.id)) list.push(route.id);
  }
}

const isEndpointOf = (route: Route, nodeId: number): boolean =>
  route.nodes[0] === nodeId || route.nodes[route.nodes.length - 1] === nodeId;

for (const [nodeId, routeIds] of routesAtNode) {
  const present = routeIds.filter((id) => trackIdOfRoute.has(id));
  if (present.length < 2) continue;
  const position = project(nodeId);

  // 途中を通る経路があればそれを基準線にする。無ければ最初の経路を基準にする。
  const passing = present.filter((id) => !isEndpointOf(routes[id], nodeId));
  const baseRouteId = passing[0] ?? present[0];
  const baseTrackId = trackIdOfRoute.get(baseRouteId)!;

  for (const otherId of present) {
    if (otherId === baseRouteId) continue;
    if (!isEndpointOf(routes[otherId], nodeId)) { stats.passingSkipped += 1; continue; }
    const otherTrackId = trackIdOfRoute.get(otherId)!;

    // 基準線もここで終わっているなら継目を試す。駄目なら転てつ器の新設。
    if (isEndpointOf(routes[baseRouteId], nodeId)) {
      try {
        run({ type: "track.connect", trackId: baseTrackId, otherTrackId, position });
        stats.joints += 1;
        continue;
      } catch { /* 継目にならなければ転てつ器へ */ }
    }
    try {
      run({ type: "turnout.attach", trackId: baseTrackId, divergingTrackId: otherTrackId, position });
      stats.turnouts += 1;
    } catch {
      if (isEndpointOf(routes[baseRouteId], nodeId)) stats.jointFailed += 1;
      else stats.turnoutFailed += 1;
    }
  }
}
console.log(`Phase 2 転記: 継目=${stats.joints} 転てつ器=${stats.turnouts} 継目失敗=${stats.jointFailed} 転てつ器失敗=${stats.turnoutFailed} 途中どうしで未接続=${stats.passingSkipped}`);

// ---- Phase 3: 駅を設置する ---------------------------------------------
// 駅付近のホーム縁と元way属性から旅客線路・端点を決める。未確定を近傍線路で補わない。
interface StationNode { lat: number; lon: number; name: string; operator: string; network: string; ref: string }
const stationNodes: StationNode[] = [];
if (stationsPath) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), stationsPath), "utf8")) as { elements: any[] };
  for (const element of raw.elements) {
    const name = element?.tags?.name;
    if (element.type !== "node" || typeof name !== "string" || !Number.isFinite(element.lat) || !Number.isFinite(element.lon)) continue;
    stationNodes.push({ lat: element.lat, lon: element.lon, name, operator: element.tags.operator ?? "", network: element.tags.network ?? "", ref: element.tags.ref ?? "" });
  }
}

// 線路上で停車に使える最長の区間を返す。分岐点から FOULING_CLEARANCE_M だけ退く。
function usableSpan(trackId: string, points: Point[]): { startM: number; endM: number } | undefined {
  const total = polylineLength(points);
  const cuts = [0];
  for (const junction of state.junctions) {
    for (const port of junction.ports) {
      if (port.trackId !== trackId) continue;
      const distance = Math.max(0, Math.min(total, port.distanceM));
      if (!cuts.includes(distance)) cuts.push(distance);
    }
  }
  if (!cuts.includes(total)) cuts.push(total);
  cuts.sort((a, b) => a - b);

  // 急曲線の区間は留置に使えないので、その範囲を除外する
  const sharp: { from: number; to: number }[] = [];
  for (const sample of analyzeLine(points).samples) {
    if (sample.radiusM !== null && sample.radiusM < STABLING_MIN_RADIUS_M) {
      const from = sample.distanceM;
      const previous = sharp[sharp.length - 1];
      if (previous && from - previous.to <= 30) previous.to = from;
      else sharp.push({ from, to: from });
    }
  }
  const blocked = (from: number, to: number): boolean =>
    sharp.some((range) => from < range.to && range.from < to);

  let best: { startM: number; endM: number } | undefined;
  for (let index = 0; index < cuts.length - 1; index += 1) {
    // 分岐点が乗っている端だけ退く。線路の端（他と繋がっていない）は退かない。
    const lowerIsJunction = cuts[index] > 0.001;
    const upperIsJunction = cuts[index + 1] < total - 0.001;
    let startM = cuts[index] + (lowerIsJunction ? FOULING_CLEARANCE_M : 0);
    let endM = cuts[index + 1] - (upperIsJunction ? FOULING_CLEARANCE_M : 0);
    // 急曲線が区間へ掛かる場合は、曲線を避けた側だけを使う
    for (const range of sharp) {
      if (range.to <= startM || range.from >= endM) continue;
      const before = range.from - startM;
      const after = endM - range.to;
      if (before >= after) endM = range.from; else startM = range.to;
    }
    if (endM - startM < 2 || blocked(startM, endM)) continue;
    if (!best || endM - startM > best.endM - best.startM) best = { startM, endM };
  }
  if (!best) return undefined;
  const track = state.tracks.find((item) => item.id === trackId)!;
  const spans = getUsableStablingSpans(state, track, best.startM, best.endM);
  return spans.sort((a, b) => (b.endM - b.startM) - (a.endM - a.startM))[0];
}

function projectLatLon(lat: number, lon: number): Point {
  return { x: (lon - lon0) * M_PER_DEG_LON, y: -(lat - lat0) * M_PER_DEG_LAT };
}

function nearestOnTrack(points: Point[], target: Point): { distance: number; alongM: number } {
  let best = { distance: Infinity, alongM: 0 };
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segment = Math.hypot(dx, dy);
    const t = segment <= 0 ? 0 : Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / (segment * segment)));
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const distance = Math.hypot(target.x - px, target.y - py);
    if (distance < best.distance) best = { distance, alongM: traversed + segment * t };
    traversed += segment;
  }
  return best;
}

function pointAlong(points: Point[], alongM: number): Point {
  let traversed = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const segment = Math.hypot(points[index + 1].x - points[index].x, points[index + 1].y - points[index].y);
    if (traversed + segment >= alongM) {
      const t = segment <= 0 ? 0 : (alongM - traversed) / segment;
      return {
        x: points[index].x + (points[index + 1].x - points[index].x) * t,
        y: points[index].y + (points[index + 1].y - points[index].y) * t,
      };
    }
    traversed += segment;
  }
  return points[points.length - 1];
}

// ---- ホーム（旅客駅の確定には必要） -----------------------------------------------------
const platformPolylines: OsmPlatform[] = [];
if (platformsPath) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), platformsPath), "utf8")) as { elements: any[] };
  const nodes = new Map(raw.elements.filter((e) => e.type === "node").map((e) => [e.id, e]));
  for (const element of raw.elements) {
    if (element.type !== "way" || (element.tags?.railway !== "platform" && element.tags?.public_transport !== "platform")) continue;
    const geometry = element.geometry ?? element.nodes?.map((id: number) => nodes.get(id));
    if (!Array.isArray(geometry) || geometry.some((g: any) => !Number.isFinite(g?.lat) || !Number.isFinite(g?.lon))) continue;
    const points = geometry.map((g: any) => projectLatLon(g.lat, g.lon));
    if (points.length >= 2) platformPolylines.push({ id: `way/${element.id}`, points, operator: element.tags.operator });
  }
}
const passengerTracks: OsmPassengerTrack[] = routes.flatMap((route) => {
  const trackId = trackIdOfRoute.get(route.id), track = state.tracks.find((t) => t.id === trackId);
  return track ? [{ id: track.id, points: track.points, sections: route.edgeIds.map((id) => ({ points: edges[id].nodes.map(project), operator: edges[id].tags.operator, service: edges[id].tags.service })) }] : [];
});
const stationDiagnostics: { name: string; operator: string; status: string; warnings: string[]; ranges: unknown[] }[] = [];

// operatorが欠けても駅の存在は保持する。所属の解決は根拠を別に記録する。
const knownRailOperators = new Set(passengerTracks.flatMap((t) => t.sections.flatMap((s) => (s.operator ?? "").split(";").map((v) => v.trim()).filter(Boolean))));
const refOperators = new Map<string, Set<string>>();
for (const node of stationNodes) {
  const prefix = node.ref.match(/^[A-Za-z]+/)?.[0];
  if (!prefix || !knownRailOperators.has(node.operator)) continue;
  const operators = refOperators.get(prefix) ?? new Set<string>(); operators.add(node.operator); refOperators.set(prefix, operators);
}
/**
 * 駅ノードの事業者を、その場所の線路に乗っている事業者へ対応づける。
 * タグがそのまま使えないことがある（例: 東上線の池袋はOSMで`operator=Tojoouter`）。
 * network、同じref接頭辞を持つ既知駅の事業者、operator欠損時のホーム一致を順に見る。
 * 推測で埋めず、一意に決まらなければそのままにして未確定へ回す。
 */
function resolveStationOperator(node: StationNode, target: Point, nearby: OsmPassengerTrack[]): { operator: string; evidence: string } {
  const localOperators = [...new Set(nearby.flatMap((t) => t.sections.flatMap((s) => (s.operator ?? "").split(";").map((v) => v.trim()).filter(Boolean))))];
  if (localOperators.includes(node.operator)) return { operator: node.operator, evidence: "station-operator" };
  const prefix = node.ref.match(/^[A-Za-z]+/)?.[0];
  const refOwners = prefix ? [...(refOperators.get(prefix) ?? [])].filter((op) => localOperators.includes(op)) : [];
  if (node.network && localOperators.includes(node.network)) return { operator: node.network, evidence: "station-network" };
  if (refOwners.length === 1) return { operator: refOwners[0], evidence: "consistent-station-ref-prefix" };
  if (!node.operator) {
    const matchingOwners = localOperators.filter((op) => matchStationPlatforms(target, op, nearby, platformPolylines).matches.length > 0);
    if (matchingOwners.length === 1) return { operator: matchingOwners[0], evidence: "unique-local-platform-operator" };
  }
  return { operator: node.operator, evidence: "station-operator" };
}

const pendingStations: { node: StationNode; target: Point; reason: string }[] = [];
const stationStats = { placed: 0, tooFar: 0, duplicate: 0, crowded: 0, failed: 0, sections: 0, merged: 0 };
const placedStations: { name: string; point: Point; stationId?: string }[] = [];

// 線路に近い順に並べ、近い駅から確定させる。
// 乗換駅では自社線に乗っている方が近くなるため、正しい側が残る。
interface StationCandidate { node: StationNode; target: Point; distance: number; trackId: string; points: Point[]; alongM: number; lengthM: number }
const candidates: StationCandidate[] = [];
for (const node of stationNodes) {
  const target = projectLatLon(node.lat, node.lon);
  let chosen: StationCandidate | undefined;
  for (const track of state.tracks) {
    const hit = nearestOnTrack(track.points, target);
    if (hit.distance > STATION_MAX_DISTANCE_M) continue;
    const lengthM = polylineLength(track.points);
    // 同程度の近さなら長い線路（本線）を優先する
    if (!chosen || hit.distance < chosen.distance - 5 || (Math.abs(hit.distance - chosen.distance) <= 5 && lengthM > chosen.lengthM)) {
      chosen = { node, target, distance: hit.distance, trackId: track.id, points: track.points, alongM: hit.alongM, lengthM };
    }
  }
  if (chosen) candidates.push(chosen); else { stationStats.tooFar += 1; stationDiagnostics.push({ name: node.name, operator: node.operator, status: "skipped-too-far", warnings: ["no-track-within-station-radius"], ranges: [] }); }
}
candidates.sort((a, b) => a.distance - b.distance);

for (const candidate of candidates) {
  const { node, target } = candidate;
  // 同じ場所の同名ノードは同じ実在駅である。乗換駅では事業者ごとにノードが分かれるため、
  // 駅をもう一つ作らず、そのノードから確定した番線だけを既存の停車場へ足す。
  const sameStation = placedStations.find((s) => s.name === node.name && Math.hypot(s.point.x - target.x, s.point.y - target.y) < STATION_DUPLICATE_M);
  if (sameStation) {
    const diagnostic = { name: node.name, operator: node.operator, status: "skipped-duplicate", warnings: [] as string[], ranges: [] as unknown[] };
    stationDiagnostics.push(diagnostic);
    stationStats.duplicate += 1;
    if (sameStation.stationId) {
      const nearbyTracks = passengerTracks.filter((track) => nearestOnTrack(track.points, target).distance <= STATION_TRACK_RADIUS_M);
      const resolved = resolveStationOperator(node, target, nearbyTracks);
      for (const match of matchStationPlatforms(target, resolved.operator, nearbyTracks, platformPolylines).matches) {
        const track = state.tracks.find((t) => t.id === match.trackId)!;
        const usable = getPlatformImportRange(state, track, match.startM, match.endM);
        if (!usable) continue;
        try {
          run({ type: "station.section.add", stationId: sameStation.stationId, ranges: [{ trackId: track.id, startM: usable.startM, endM: usable.endM }] });
          diagnostic.ranges.push({ ...match, startM: usable.startM, endM: usable.endM, mergedInto: sameStation.stationId, resolvedOperator: resolved.operator, operatorEvidence: resolved.evidence });
          stationStats.merged += 1;
          stationStats.sections += 1;
        } catch (error) {
          // 既にある番線と重なる場合は何もしない。別事業者のノードが同じホームを指しているだけである。
          // 理由を残す。黙って落とすと、命令の形が変わったときに気づけない。
          diagnostic.warnings.push(`section-not-merged:${track.id}:${(error as Error).message}`);
        }
      }
      diagnostic.status = diagnostic.ranges.length ? "merged-into-same-station" : diagnostic.status;
    }
    continue;
  }
  // 近いだけでは除外しない。成増と地下鉄成増のように、200 m離れた別会社の別駅がある。
  // 同じ場所の同じ駅は上の同名判定で扱い、範囲の重なりは station.register の検査が拒否する。
  const nearby = passengerTracks.filter((track) => nearestOnTrack(track.points, target).distance <= STATION_TRACK_RADIUS_M);
  const localOperators = [...new Set(nearby.flatMap((t) => t.sections.flatMap((s) => (s.operator ?? "").split(";").map((v) => v.trim()).filter(Boolean))))];
  const { operator: resolvedOperator, evidence: operatorEvidence } = resolveStationOperator(node, target, nearby);
  const matching = matchStationPlatforms(target, resolvedOperator, nearby, platformPolylines);
  const diagnostic = { name: node.name, operator: node.operator, status: "unresolved", warnings: [...matching.warnings], resolvedOperator, operatorEvidence, ranges: [] as unknown[] };
  stationDiagnostics.push(diagnostic);
  const createdIds: string[] = [];
  // 1駅＝1停車場。番線ごとの停車区間をまとめ、1回の登録で作る。
  const sections: { trackId: string; startM: number; endM: number }[] = [];
  for (const match of matching.matches) {
    const track = state.tracks.find((t) => t.id === match.trackId)!;
    const usable = getPlatformImportRange(state, track, match.startM, match.endM);
    if (!usable) {
      diagnostic.warnings.push(`junction-clipped-platform:${track.id}`); continue;
    }
    sections.push({ trackId: track.id, startM: usable.startM, endM: usable.endM });
    diagnostic.ranges.push({ ...match, startM: usable.startM, endM: usable.endM });
  }
  if (sections.length > 0) {
    const id = `station-${state.nextStationId}`;
    try {
      // 実測のホーム端をそのまま停車区間にするため、根拠は source とする。
      run({ type: "station.register", station: { name: node.name, role: "platform", basis: "source", sections } });
      createdIds.push(id);
    } catch { diagnostic.warnings.push("register-command-failed"); }
  }
  if (createdIds.length === 0) {
    stationStats.failed += 1;
    const reason = !resolvedOperator || !localOperators.includes(resolvedOperator) ? "ホームに対応する事業者・路線の所属を確定できない" : matching.warnings.includes("platform-geometry-missing") ? "元OSMに対応するホーム形状がない" : "ホーム形状と線路の対応範囲を確定できない";
    pendingStations.push({ node, target, reason }); continue;
  }
  diagnostic.status = diagnostic.warnings.length ? "imported-with-warnings" : "imported";
  placedStations.push({ name: node.name, point: target, stationId: createdIds[0] });
  stationStats.placed += 1;
  stationStats.sections += sections.length;
}
// 確定できる同名駅を先に作り、未確定ノードがそちらを阻害しないよう最後に保持する。
for (const pending of pendingStations) {
  if (placedStations.some((s) => Math.hypot(s.point.x - pending.target.x, s.point.y - pending.target.y) < (s.name === pending.node.name ? STATION_DUPLICATE_M : STATION_MIN_SEPARATION_M))) continue;
  run({ type: "station.createUnresolved", name: pending.node.name, position: pending.target, reason: pending.reason });
  placedStations.push({ name: pending.node.name, point: pending.target });
}
if (stationsPath) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(`${outputPath}.stations.report`, JSON.stringify({ policy: "platform-edge-local-operator-no-fallback", source: inputPath, stationSource: stationsPath, platformSource: platformsPath ?? null, minimumRangeM: MIN_PASSENGER_IMPORT_LENGTH_M, summary: { imported: stationStats.placed, unresolved: stationDiagnostics.filter((d) => d.status === "unresolved").length, retainedUnresolved: state.stations.filter((s) => s.unresolvedReason).length, importedWithWarnings: stationDiagnostics.filter((d) => d.status === "imported-with-warnings").length }, stations: stationDiagnostics }, null, 2));
  console.log(`旅客駅診断: ${outputPath}.stations.report（ホーム・事業者の欠損や曖昧な対応は未確定。近傍線路への代用なし）`);
  console.log(`Phase 3 駅: 設置=${stationStats.placed}（停車区間${stationStats.sections}, ホーム${platformPolylines.length}本） 線路から遠い=${stationStats.tooFar} 同名重複=${stationStats.duplicate}（うち番線を合流=${stationStats.merged}） 近接で除外=${stationStats.crowded} 失敗=${stationStats.failed}`);
}

// ---- Phase 4: 構内に停車場を作る ---------------------------------------
// 車両を置けるのは停車場の停車地点だけなので、構内線に停車場が無いと留置できない。
//
// 二段構えにする。
//   1. OSMに鉄道用地（landuse=railway）があれば、その内側だけを使う。
//      連絡線は敷地の外へ出るため自然に除かれ、範囲が正確になる。
//   2. 敷地が無い地域では、service=yard の線路だけをまとめる。
//      当初は側線すべてをまとめて連絡線まで車庫に含めてしまったが、OSMは
//      構内線を yard、車庫へ至る連絡線を siding と区別していた（森林公園では
//      yard 76本がすべて敷地内、敷地外へ出るのは siding 2本のみ）。
//
// ベカソヴォのように敷地が描かれていない地域は2だけで拾う。
const DEPOT_MIN_TOTAL_LENGTH_M = 300;
const DEPOT_SAMPLE_STEP_M = 10;
const DEPOT_MIN_SPAN_M = 40;

const landusePolygons: Point[][] = [];
if (landusePath) {
  const raw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), landusePath), "utf8")) as { elements: any[] };
  for (const element of raw.elements) {
    if (!Array.isArray(element?.geometry)) continue;
    const ring = element.geometry
      .filter((g: any) => typeof g?.lat === "number")
      .map((g: any) => projectLatLon(g.lat, g.lon));
    if (ring.length >= 4) landusePolygons.push(ring);
  }
}

function insidePolygon(point: Point, ring: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const yi = ring[i].y;
    const yj = ring[j].y;
    if ((yi > point.y) === (yj > point.y)) continue;
    const x = ring[i].x + ((point.y - yi) / (yj - yi)) * (ring[j].x - ring[i].x);
    if (point.x < x) inside = !inside;
  }
  return inside;
}

function spanInside(points: Point[], ring: Point[]): { startM: number; endM: number } | undefined {
  const total = polylineLength(points);
  if (total < DEPOT_MIN_SPAN_M) return undefined;
  const steps = Math.max(2, Math.ceil(total / DEPOT_SAMPLE_STEP_M));
  let bestStart = 0;
  let bestEnd = 0;
  let runStart: number | undefined;
  for (let index = 0; index <= steps; index += 1) {
    const alongM = (total * index) / steps;
    if (insidePolygon(pointAlong(points, alongM), ring)) {
      if (runStart === undefined) runStart = alongM;
      if (alongM - runStart > bestEnd - bestStart) { bestStart = runStart; bestEnd = alongM; }
    } else {
      runStart = undefined;
    }
  }
  return bestEnd - bestStart >= DEPOT_MIN_SPAN_M ? { startM: bestStart, endM: bestEnd } : undefined;
}

const depotStats = { byLanduse: 0, byCluster: 0, sections: 0, skippedSmall: 0 };
const depotNames = new Set<string>();

function facilityName(center: Point): string {
  let baseName = "車両基地";
  let nearestDistance = Infinity;
  for (const station of state.stations) {
    if (station.role !== "platform") continue;
    const distance = Math.hypot(station.position.x - center.x, station.position.y - center.y);
    if (distance < nearestDistance) { nearestDistance = distance; baseName = `${station.name}車両基地`; }
  }
  let name = baseName;
  for (let suffix = 2; depotNames.has(name); suffix += 1) name = `${baseName}${suffix}`;
  depotNames.add(name);
  return name;
}

function createFacility(parts: { trackId: string; points: Point[]; startM: number; endM: number }[]): boolean {
  const name = facilityName(parts[0].points[Math.floor(parts[0].points.length / 2)]);
  const sections = parts.map((part) => ({ trackId: part.trackId, startM: part.startM, endM: part.endM }));
  if (sections.length === 0) return false;
  try {
    run({ type: "station.register", station: { name, role: "workshop", basis: "layout", sections } });
  } catch {
    return false; // 範囲を取れない構内線の集まりは飛ばす
  }
  depotStats.sections += sections.length;
  return true;
}

const coveredTrackIds = (): Set<string> =>
  new Set(state.stations.flatMap((st) => st.sections.map((section) => section.trackId)));

// 1. 鉄道用地の内側
for (const ring of landusePolygons) {
  const covered = coveredTrackIds();
  const parts = state.tracks
    .filter((track) => track.kind === "side" && !covered.has(track.id))
    .flatMap((track) => {
      const span = spanInside(track.points, ring);
      if (!span) return [];
      const usable = usableSpan(track.id, track.points);
      if (!usable) return [];
      const startM = Math.max(span.startM, usable.startM);
      const endM = Math.min(span.endM, usable.endM);
      return endM - startM >= STABLING_MIN_USABLE_M ? [{ trackId: track.id, points: track.points, startM, endM }] : [];
    });
  const totalLengthM = parts.reduce((sum, part) => sum + (part.endM - part.startM), 0);
  if (totalLengthM < DEPOT_MIN_TOTAL_LENGTH_M) continue;
  if (createFacility(parts)) depotStats.byLanduse += 1;
}

// 2. 敷地に入らなかった構内線（service=yard）をまとめる
{
  const covered = coveredTrackIds();
  const members = state.tracks.filter((track) => yardTrackIds.has(track.id) && !covered.has(track.id));
  const parent = new Map<string, string>(members.map((t) => [t.id, t.id]));
  const find = (a: string): string => {
    let root = a;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  for (const junction of state.junctions) {
    const present = junction.ports.map((port) => port.trackId).filter((id) => parent.has(id));
    for (const other of present.slice(1)) {
      const ra = find(present[0]);
      const rb = find(other);
      if (ra !== rb) parent.set(ra, rb);
    }
  }
  const clusters = new Map<string, typeof members>();
  for (const track of members) {
    const root = find(track.id);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root)!.push(track);
  }
  for (const [, tracks] of clusters) {
    const totalLengthM = tracks.reduce((sum, t) => sum + polylineLength(t.points), 0);
    if (totalLengthM < DEPOT_MIN_TOTAL_LENGTH_M) { depotStats.skippedSmall += 1; continue; }
    const parts = tracks.flatMap((track) => {
      const usable = usableSpan(track.id, track.points);
      if (!usable || usable.endM - usable.startM < STABLING_MIN_USABLE_M) return [];
      return [{ trackId: track.id, points: track.points, startM: usable.startM, endM: usable.endM }];
    });
    if (parts.length === 0) continue;
    if (createFacility(parts)) depotStats.byCluster += 1;
  }
}
console.log(`Phase 4 構内の停車場: 鉄道用地から${depotStats.byLanduse}箇所 / 構内線から${depotStats.byCluster}箇所（停車区間${depotStats.sections}, 小規模で除外${depotStats.skippedSmall}）`);

// ---- 結果 ---------------------------------------------------------------
const inspection = inspectTrackRadii(state);
const topology = inspection.topology;
console.log(`接続成分=${topology.connectedComponents.length} 孤立線路=${topology.isolatedTrackIds.length} 未接続端=${topology.unconnectedEndpoints.length} 接続漏れ候補=${topology.nearMisses.length} 不正接続=${topology.invalidConnections.length}`);
const radii = state.tracks.map((t) => t.engineering.builtMinimumRadiusM).filter((v): v is number => typeof v === "number").sort((a, b) => a - b);
const percentile = (p: number): number => radii[Math.min(radii.length - 1, Math.floor(radii.length * p))];
console.log(`曲線半径: 最小=${radii[0]?.toFixed(1)} 5%=${percentile(0.05)?.toFixed(1) ?? "なし"} 中央=${percentile(0.5)?.toFixed(0) ?? "なし"} m / 50 m未満=${radii.filter((v) => v < 50).length}本`);
if (topology.connectedComponents.length > 1) {
  const sizes = topology.connectedComponents.map((c) => c.length).sort((a, b) => b - a);
  console.log(`成分サイズ上位: ${sizes.slice(0, 8).join(", ")}`);
}
void trackCatalog;

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, serializeSaveFile(createSaveFile(saveName, state)), "utf8");
parseSaveFile(fs.readFileSync(outputPath, "utf8"));
console.log(`保存: ${outputPath}`);
console.log("出典: (c) OpenStreetMap contributors / ODbL");
