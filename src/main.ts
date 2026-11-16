import { createVehiclePurchaseWindow } from "./ui/vehiclePurchaseWindow";
import { renderOperatingFormationEditor, attachOperatingFormationEditor, renderDutyAllocator, renderOperationCouplingEditor, attachOperationCouplingEditor } from "./ui/operatingFormationEditor";
import { getRuntimeFormation } from "./simulation/fleet";
import { resolveStop } from "./simulation/stopPosition";
import { pointAtTrackDistance } from "./simulation/operations";
import { autoOperationName, normalizeBox, resolveAppendedStop, selectWithinBox } from "./ui/uiHelpers";
import "./style.css";
import { trackCatalog, type TrackSpecification } from "./data/trackCatalog";
import { executeCommand, type MapCommand } from "./simulation/commands";
import { alignPathEndsToConnection, alignPathsToConnection, centeredConnectionCandidateIndex, connectionCandidateCount, connectionCandidateIndexFromSelectedTrack, findTrackGroup } from "./simulation/trackBundle";
import { analyzeTrackLines, closestPointOnSegment, createParallelLines, findAllNearbyTrackEndpoints, findNearestStraightStartPoint, findNearestTrackEndpoint, findNearestTrackPoint, projectPointToAxis, recommendedCantMm, sampleTrack, type NearestTrackPoint } from "./simulation/geometry";
import {
  createInitialCamera,
  createInitialState,
  screenToWorld,
  worldToScreen,
  zoomAt,
  type Camera,
  type MapState,
  type Point,
  type Station,
  type StationComplex,
  type StationSection,
  type TrackGeometry,
  type TrackRange,
  type Viewport,
  TRACK_KIND_LABELS,
} from "./simulation/model";
import { collapsedStationComplexes, drawMap, type PlacementPreviewState } from "./ui/renderer";
import { createSaveFile, parseMapState, parseSaveFile, serializeSaveFile, validateSaveName, type SaveSlot } from "./simulation/persistence";
import { isTextEntryTarget, matchesKey, shortcutLabel } from "./ui/keybindings";
import { getFormationLengthM, type Orientation } from "./simulation/fleet";
import { createInitialFleetUiState, parseGameTimeText, type FleetUiState } from "./ui/fleetView";
import { renderFleetLeftPanel, renderFleetRightPanel } from "./ui/fleetPanel";
import { createInitialLineUiState, renderLineLeftPanel, renderLineRightPanel, type LineUiState } from "./ui/linePanel";
import { createInitialRouteUiState, renderRouteLeftPanel, renderRouteRightPanel, type RouteUiState } from "./ui/routePanel";
import { createInitialScheduleUiState, renderScheduleLeftPanel, renderScheduleRightPanel, type ScheduleUiState } from "./ui/schedulePanel";
import { createInitialVehicleDutyUiState, renderVehicleDutyLeftPanel, renderVehicleDutyRightPanel, type VehicleDutyUiState } from "./ui/vehicleDutyPanel";
import { buildOperationRoute } from "./simulation/pathfinding";
import { prepareYardScenario } from "./simulation/yardScenario";
import { yardPoint } from "./simulation/yard";
import { renderStationComplexPanel } from "./ui/stationComplexPanel";
import { findPlace, placeRoleLabel, renderStationPlacePanel } from "./ui/stationPlacePanel";
import { renderSpecialFacilityPanel } from "./ui/specialFacilityPanel";
import { createInitialFacilityIndexUiState, renderFacilityIndexPanel, type FacilityIndexUiState } from "./ui/facilityIndexPanel";
import { complexRanges, placeRangePoints, sectionRangesBetween, stationComplexBounds, stationsNearRange, usableSpans } from "./simulation/stationPlaces";
import { renderFacilityPanel } from "./ui/facilityPanel";
import { renderStationConstructionPanel } from "./ui/stationConstructionPanel";
import { renderYardPanel, yardSummary, type YardUiState } from "./ui/yardPanel";

type Tool = "track" | "station" | "station-edit" | "placement";
type AppMode = "map" | "construction" | "line" | "route" | "schedule" | "vehicleDuty" | "yard" | "facility" | "vehicle" | "management" | "statistics";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app がありません");

app.innerHTML = `
  <section id="home-screen" class="home-screen" aria-labelledby="home-title">
    <div class="home-content">
      <p class="home-kicker">鉄道計画・運営シミュレーション</p>
      <h1 id="home-title">Rails on Rail</h1>
      <p class="home-description">線路をつなぎ、車両を組み、鉄道を動かす。</p>
      <nav class="home-menu" aria-label="ゲーム開始">
        <button id="home-resume" class="home-primary">続きから</button>
        <button id="home-new">新規ゲーム</button>
        <button id="home-load">ロード</button>
        <button id="home-import">ファイルから読み込む</button>
      </nav>
      <p id="home-resume-detail" class="home-detail"></p>
      <p id="home-status" role="status"></p>
      <small class="home-version">開発版 · 自由マップ</small>
    </div>
    <div class="home-rail" aria-hidden="true"><span></span><span></span><span></span></div>
  </section>
  <header class="topbar">
    <div class="brand"><span class="brand-mark">R</span><div><strong>Rails on Rail</strong><small>鉄道計画</small></div></div>
    <nav class="mode-tabs" aria-label="モード"><button data-mode="map">地図</button><button data-mode="construction" class="active">建設</button><button data-mode="line">路線・系統</button><button data-mode="route">運行・経路</button><button data-mode="schedule">運行・ダイヤ</button><button data-mode="vehicleDuty">運用</button><button data-mode="yard">操車</button><button data-mode="facility">施設</button><button data-mode="vehicle">車両</button><button data-mode="management" disabled>経営</button><button data-mode="statistics" disabled>統計</button></nav><div class="time-controls" aria-label="ゲーム内時間"><strong id="simulation-time">1900/01/01 06:00:00</strong><button id="time-toggle" title="時間を進行・一時停止 (Space)">▶</button><button data-time-speed="1">1×</button><button data-time-speed="60">60×</button><button data-time-speed="300">300×</button><button data-time-speed="1800">1800×</button></div><div class="topbar-actions"><button id="home-screen-open" title="ホームへ戻る">ホーム</button><button id="save-manager-open" title="セーブ管理">💾</button><button id="import-save" title="取込">📥</button><input id="import-file" type="file" accept="application/json,.json" hidden></div>
    <div class="coordinates"><span>座標</span><strong id="coordinates">X 0 · Y 0</strong></div>
  </header>
  <main>
    <aside class="panel tools" id="tools-panel">
      <div id="construction-tools">
        <p class="eyebrow">建設</p>
        <button data-tool="track"><span>T</span><div><strong>線路を敷設</strong><small>線形区間を順番に確定</small></div></button>
        <button data-tool="station"><span>B</span><div><strong>駅を設置</strong><small>線路上に停車地点を作成</small></div></button>
        <button data-tool="station-edit"><span>駅</span><div><strong>駅を編集</strong><small>停車範囲を伸縮・追加・削除</small></div></button>
        <section id="station-construction-panel" class="complex-panel" hidden></section>
        <div id="station-scope-control" hidden><p class="eyebrow geometry-title">駅の対象</p><div class="geometry-switch"><button data-station-scope="single">一本のみ</button><button data-station-scope="bundle" class="active">束すべて</button></div></div>
        <div id="track-options">
        <p class="eyebrow geometry-title">線形</p>
        <div class="geometry-switch"><button data-geometry="straight" class="active">直線</button><button data-geometry="curve">曲線</button></div>
        <div class="track-count-control"><label for="track-count-input">同時敷設本数</label><div><button id="count-down">−</button><input id="track-count-input" type="number" min="1" max="8" value="1"><button id="count-up">＋</button></div></div>
        <div class="track-specification">
          <label for="track-gauge">軌間</label><select id="track-gauge"></select>
          <label for="rail-profile">レール形式</label><select id="rail-profile"></select>
          <label for="support-system">軌道支持方式</label><select id="support-system"></select>
          <label for="roadbed">路盤</label><select id="roadbed"></select>
        </div>
        <div class="engineering-input">
          <label for="design-speed">設計速度</label><div><input id="design-speed" type="number" min="0" max="500" value="80"><span>km/h</span></div>
        </div>
        <div id="curve-metrics" class="curve-metrics"><span>曲線半径</span><strong>—</strong><small>曲線の敷設中に計算します</small></div>
        <div id="connection-metrics" class="curve-metrics connection-metrics" hidden></div>
        <div class="divider"></div>
        <button id="finish" class="primary" disabled>敷設を確定 <kbd>${shortcutLabel("track.finish")}</kbd></button>
        <button id="undo" class="secondary" disabled>最後の点を戻す <kbd>${shortcutLabel("track.undoPoint")}</kbd></button>
        <button id="cancel" class="ghost" disabled>敷設を取消 <kbd>${shortcutLabel("track.cancel")}</kbd></button>
        </div>
      </div>
      <section id="complex-panel" class="complex-panel" hidden></section><div id="yard-left-container" hidden></div><div id="fleet-left-container" hidden></div>
      <div id="line-left-container" hidden></div>
      <div id="route-left-container" hidden></div>
      <div id="schedule-left-container" hidden></div>
      <div id="duty-left-container" hidden></div>
    </aside>
    <section class="workspace">
      <div class="map-header">
        <div><span class="status-dot"></span><div><strong id="mode-label">線路を敷設</strong><small id="instruction">地図上をクリックして線路の点を追加します</small></div></div>
        <div class="zoom"><button id="zoom-out">−</button><span id="zoom-label">100%</span><button id="zoom-in">＋</button><button id="home">原点</button></div>
      </div>
      <div class="canvas-wrap"><canvas id="map"></canvas><div class="map-hint">ホイール: 拡大縮小 · 中/右ドラッグ: 移動</div><div id="toast" class="toast">準備完了</div></div>
    </section>
    <aside class="panel inspector">
      <section id="facility-panel" class="facility-panel" hidden></section><div id="construction-inspector">
        <p class="eyebrow">地図状態</p>
        <div class="metrics"><div><strong id="track-count">0</strong><span>TRACKS</span></div><div><strong id="station-count">0</strong><span>STATIONS</span></div><div><strong id="point-count">0</strong><span>POINTS</span></div></div>
        <div class="divider"></div>
        <p class="eyebrow">選択情報</p>
        <div id="selection" class="selection"><span>線路を選択していません</span></div>
        <div class="group-actions" id="group-actions"><button id="track-split">線路を分割</button><button id="group-create">束を作成</button><button id="group-add">束へ追加</button><button id="group-remove">束から外す</button><button id="group-dissolve">束を解体</button></div>
        <div class="station-actions" id="station-actions"><button id="station-rename">駅名変更</button><button id="station-extend">駅を延長</button><button id="station-merge">駅を統合</button><button id="station-delete" class="danger">駅を撤去</button></div>
        <section id="station-management" class="station-management" hidden></section>
        <div class="divider"></div>
        <p class="eyebrow operation-title">運行</p>
        <div class="operation-actions">
          <button id="route-create">選択駅から経路作成</button>
          <select id="route-select" aria-label="運行経路"></select>
          <input id="formation-id" value="formation-1" maxlength="60" aria-label="編成ID" placeholder="編成ID" hidden>
          <div hidden><input id="train-speed" type="number" min="1" max="500" value="80"><span>km/h</span></div>
          <div hidden><input id="dwell-seconds" type="number" min="0" max="600" value="5"><span>秒停車</span></div>
          <button id="train-dispatch" hidden>列車を配置・発車</button>
          <small id="operation-summary">経路はありません</small>
        </div>
        <button id="delete" class="danger" disabled>選択した線路を撤去 <kbd>${shortcutLabel("selection.delete")}</kbd></button>
      </div>
      <div id="yard-right-container" hidden></div><div id="fleet-right-container" hidden></div>
      <div id="line-right-container" hidden></div>
      <div id="route-right-container" hidden></div>
      <div id="schedule-right-container" hidden></div>
      <div id="duty-right-container" hidden></div>
    </aside>
  </main>
  <dialog id="save-manager" class="save-dialog">
    <form method="dialog" class="dialog-title"><strong>セーブデータ管理</strong><button aria-label="閉じる">×</button></form>
    <div id="save-list" class="save-list"></div>
    <label class="save-name-label" for="save-name">セーブ名</label>
    <input id="save-name" class="save-name" maxlength="80" placeholder="例: 北部幹線 1905年">
    <div class="save-actions">
      <button id="save-new" type="button">新規保存</button><button id="save-overwrite" type="button">上書き</button><button id="save-load" type="button">読込</button><button id="save-rename" type="button">名前変更</button><button id="save-export" type="button">書出</button><button id="save-delete" type="button" class="danger">削除</button>
    </div>
  </dialog>
  <dialog id="station-editor" class="save-dialog station-dialog">
    <form method="dialog" class="dialog-title"><strong id="station-editor-title">駅を設置</strong><button aria-label="閉じる">×</button></form>
    <div class="station-form">
      <label for="station-name">駅名</label><input id="station-name" maxlength="60" autocomplete="off">
      <small>先に指定した二点間を、この駅の停車範囲として保存します。</small>
    </div>
    <div class="station-form-actions"><button id="station-editor-cancel" type="button">取消</button><button id="station-editor-save" type="button">確定</button></div>
  </dialog>
  <dialog id="station-part-delete-dialog" class="save-dialog station-dialog">
    <form method="dialog" class="dialog-title"><strong>停車部分を削除</strong><button aria-label="閉じる">×</button></form>
    <p id="station-part-delete-description"></p><p>この部分だけを削除する。停車場・他の部分・線路は残る。</p>
    <div class="station-form-actions"><button id="station-part-delete-cancel">取消</button><button id="station-part-delete-confirm" class="danger">この部分を削除</button></div>
  </dialog>
  <dialog id="station-part-add-dialog" class="save-dialog station-dialog">
    <form method="dialog" class="dialog-title"><strong>部分の追加先</strong><button aria-label="閉じる">×</button></form>
    <p id="station-part-add-description"></p>
    <label>追加する停車場<select id="station-part-add-target"></select></label>
    <div class="station-form-actions"><button id="station-part-add-cancel">取消</button><button id="station-part-add-confirm">この停車場に追加</button></div>
  </dialog>
  <footer><span id="message">自由な場所から線路敷設を開始できます</span><span>無境界平面 · 単位 m</span></footer>
`;

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`${selector} がありません`);
  return element;
}

const canvas = required<HTMLCanvasElement>("#map");
const canvasContext = canvas.getContext("2d");
if (!canvasContext) throw new Error("Canvasを利用できません");
const context: CanvasRenderingContext2D = canvasContext;
const LEGACY_QUICK_SAVE_KEY = "rails-on-rail.map-state.v1";
const SAVE_SLOTS_KEY = "rails-on-rail.save-slots.v1";

const directMap = ["tojo-depots", "tojo-import", "siding-trial", "tojo-areas", "tojo-trial"].includes(new URLSearchParams(location.search).get("map") ?? "");
let homeScreenOpen = !directMap;
let gameStarted = directMap;
let state: MapState = createInitialState();
let camera: Camera = createInitialCamera();
let appMode: AppMode = "construction";
const yardUi: YardUiState = { cutId: '', trackId: '', distanceM: 0, rearCount: 1, otherCutId: '', follow: true };
let yardUiSignature = '';
let yardUiUpdateTime = 0;
let tool: Tool | null = null;
let draftGeometry: TrackGeometry = "straight";
let draftTrackCount = 1;
const draftTrackSpacing = 12;
let draftSpecification: TrackSpecification = trackCatalog.defaultSpecification();
let draftDesignSpeedKmh = 80;
let stationScope: "single" | "bundle" = "bundle";
let draftPoints: Point[] = [];
let pointerWorld: Point | null = null;
let snapPoint: Point | null = null;
let draftStartTangent: Point | null = null;
let draftEndTangent: Point | null = null;
let hoverSnapTangent: Point | null = null;
let draftStartConnectionTrackId: string | null = null;
let draftEndConnectionTrackId: string | null = null;
let draftConnectionAlignmentIndex = 0;
let draftEndConnectionAlignmentIndex = 0;
let draftEndAlignmentTargetId: string | null = null;
let connectionCandidates: NearestTrackPoint[] = [];
let connectionCandidateIndex = 0;
let hoverSnapTrackId: string | null = null;
const selectedTrackIds = new Set<string>();
let selectedStationId: string | null = null;
let selectedStationComplexId: string | null = null;
let selectedPlaceId: string | null = null;
const facilityIndexUiState: FacilityIndexUiState = createInitialFacilityIndexUiState();
const selectedStationIds = new Set<string>();
let pendingStationRange: { trackId: string; startPosition: Point; endPosition: Point } | null = null;
let stationRangeStart: { trackId: string; position: Point } | null = null;
interface StationStopDraft { stationId?: string; trackId: string; fixedM: number; sectionId?: string }
let stationStopDraft: StationStopDraft | null = null;
let pendingStopDelete: { stationId: string; sectionId: string } | null = null;
// 追加先の停車場が未指定のまま確定した範囲。分岐をまたぐ指定では線路ごとに分かれる。
let pendingStopAdd: TrackRange[] | null = null;
// 選択ツールの左ドラッグで矩形を囲む範囲選択。押した位置を覚え、
// 一定以上動いたら矩形を出す。動かさずに離せば従来どおりの単体選択である。
// 線路の分割で、位置のクリック待ち。選んだ線路の上をクリックするとそこで分ける。
let trackSplitTrackId: string | null = null;
let selectionPress: { screen: Point; additive: boolean } | null = null;
let selectionBox: { start: Point; current: Point } | null = null;
const SELECTION_DRAG_THRESHOLD_PX = 4;
let editingStationId: string | null = null;
let dragging = false;
let dragStart: Point | null = null;
let cameraStart: Camera | null = null;
interface SyncedSaveSlot extends SaveSlot {
  serverId?: string;
  serverRevision?: number;
  serverOnly?: boolean;
}

let saveSlots: SyncedSaveSlot[] = readSaveSlots();
let selectedSaveId: string | null = null;
let selectedRouteId: string | null = null;
let previousFrameTime: number | null = null;
let simulationAccumulatorSeconds = 0;
let fleetUiState: FleetUiState = createInitialFleetUiState();
let placementOrientationToggle = false;
let placementPreviewState: PlacementPreviewState | null = null;

const toolText: Record<Tool, [string, string]> = {
  track: ["線路を敷設", "直線は2点、曲線は始点・初期方向・各区間終点を指定します"],
  station: ["駅を設置", "線路上の二点を指定します。対象は左側で一本または束全体へ切り替えられます"],
  "station-edit": ["駅を編集", "端をクリックして伸縮、線路上の二点で部分追加（分岐をまたいでよい）、部分をダブルクリックして削除します"],
  placement: ["駅へ配置", "駅の停車範囲内の線路をクリックして配置します。<kbd>R</kbd> キーで配置向きを反転。"],
};

function viewport(): Viewport {
  return { width: canvas.width, height: canvas.height };
}

function eventPoint(event: Pick<MouseEvent, "clientX" | "clientY">): Point {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

function findStraightConnectionSnap(point: Point, maxDistance: number) {
  if (draftPoints.length === 0) return findNearestStraightStartPoint(state, point, maxDistance);
  const endpoint = findNearestTrackEndpoint(state, point, maxDistance);
  if (!endpoint || !draftStartTangent) return endpoint;
  const projected = projectPointToAxis(endpoint.centerPoint, draftPoints[0], draftStartTangent);
  const offset = Math.hypot(endpoint.centerPoint.x - projected.x, endpoint.centerPoint.y - projected.y);
  const cross = Math.abs(endpoint.tangent.x * draftStartTangent.y - endpoint.tangent.y * draftStartTangent.x);
  return offset <= 0.01 && cross <= 0.01 ? endpoint : null;
}

let lastAllocationReport = "";
function dispatch(command: MapCommand): boolean {
  try {
    const result = executeCommand(state, command);
    state = result.state;
    if (result.allocationReport) lastAllocationReport = result.message;
    showMessage(result.message);
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "操作に失敗しました", true);
    updateUi();
    return false;
  }
  updateUi();
  return true;
}

const toolCursors: Record<Tool, string> = { track: "crosshair", station: "crosshair", "station-edit": "default", placement: "crosshair" };

function setTool(next: Tool | null): void {
  clearStationClick();
  if (next !== "station-edit") stationStopDraft = null;
  if (next !== "station" && next !== "station-edit") {
    stationRangeStart = null;
  }
  if (next === "station-edit") stationRangeStart = null;
  if (next !== "placement") {
    placementOrientationToggle = false;
    placementPreviewState = null;
  }
  tool = next;
  canvas.style.cursor = next !== null ? toolCursors[next] : "default";
  document.querySelectorAll<HTMLElement>("[data-tool]").forEach((button) => button.classList.toggle("active", button.dataset.tool === tool));
  if (next === null) {
    const labelMap: Record<string, string> = {
      construction: "建設",
      facility: "施設管理",
      vehicle: "車両管理",
      line: "路線・系統",
      route: "経路",
      schedule: "運行",
      vehicleDuty: "運用",
      yard: '操車・入換',
      map: "マップ",
    };
    required("#mode-label").textContent = labelMap[appMode] || appMode;
    required("#instruction").textContent = "クリックで選択、ドラッグで移動";
  } else {
    const [label, instruction] = toolText[next];
    required("#mode-label").textContent = label;
    required("#instruction").textContent = instruction;
  }
  required<HTMLElement>("#station-scope-control").hidden = tool !== "station";
  required<HTMLElement>("#track-options").hidden = tool !== "track";
  updateUi();
}

function setMode(next: AppMode): void {
  // 駅を選んだまま建設へ入ったら、その駅の編集から始める。視点は動かさない。
  // 複数選択も持ち越す。統合・撤去は選択した駅に対して行うためである。
  const carriedStationIds = next === "construction"
    ? [...new Set([selectedStationId, selectedPlaceId, ...selectedStationIds])]
      .filter((id): id is string => Boolean(id) && state.stations.some((station) => station.id === id))
    : [];
  appMode = next;
  setTool(null);
  resetTransientState();
  document.querySelectorAll<HTMLElement>("[data-mode]").forEach((btn) =>
    btn.classList.toggle("active", btn.dataset.mode === next),
  );
  // The planning list containers live inside #tools-panel as well. Keep their
  // parent visible in every mode that renders a left-hand management panel.
  required<HTMLElement>("#tools-panel").hidden = ![
    "construction",
    "facility",
    "line",
    "route",
    "schedule",
    "vehicleDuty",
    "yard",
    "vehicle",
  ].includes(next);
  if (carriedStationIds.length) {
    selectedStationId = carriedStationIds[0];
    selectedStationIds.clear();
    for (const id of carriedStationIds) selectedStationIds.add(id);
    selectedPlaceId = carriedStationIds[0];
    setTool("station-edit");
    return;
  }
  updateUi();
}

function finishTrack(): void {
  if (draftPoints.length < 2) return showMessage("線路を確定するには2点以上が必要です", true);
  const succeeded = dispatch({
    type: "track.create",
    geometry: draftGeometry,
    points: draftPoints,
    trackCount: draftTrackCount,
    trackSpacing: draftTrackSpacing,
    specification: draftSpecification,
    designSpeedKmh: draftDesignSpeedKmh,
    connectionAlignmentIndex: draftConnectionAlignmentIndex,
    endConnectionAlignmentIndex: draftEndConnectionAlignmentIndex,
    ...(draftStartTangent ? { startTangent: draftStartTangent } : {}),
    ...(draftEndTangent ? { endTangent: draftEndTangent } : {}),
    ...(draftStartConnectionTrackId ? { startConnectionTrackId: draftStartConnectionTrackId } : {}),
    ...(draftEndConnectionTrackId ? { endConnectionTrackId: draftEndConnectionTrackId } : {}),
  });
  if (!succeeded) return;
  draftPoints = [];
  draftStartTangent = null;
  draftEndTangent = null;
  draftStartConnectionTrackId = null;
  draftEndConnectionTrackId = null;
  draftConnectionAlignmentIndex = 0;
  draftEndConnectionAlignmentIndex = 0;
  draftEndAlignmentTargetId = null;
  connectionCandidates = [];
  connectionCandidateIndex = 0;
  updateUi();
}

function undoPoint(): void {
  if (draftPoints.length === 0) return;
  draftPoints.pop();
  showMessage("最後の点を戻しました");
  updateUi();
}

function cancelDraft(): void {
  if (trackSplitTrackId) {
    trackSplitTrackId = null;
    showMessage("線路の分割を取り消しました");
    updateUi();
    return;
  }
  if (stationStopDraft) {
    stationStopDraft = null;
    setTool("station-edit");
    showMessage("停車範囲の変更を取り消しました");
    return;
  }
  if (stationRangeStart) {
    stationRangeStart = null;
    showMessage("駅範囲の指定を取り消しました");
    if (tool === "station-edit") setTool("station-edit");
    else updateUi();
    return;
  }
  if (draftPoints.length === 0) return;
  draftPoints = [];
  draftStartTangent = null;
  draftEndTangent = null;
  draftStartConnectionTrackId = null;
  draftEndConnectionTrackId = null;
  draftConnectionAlignmentIndex = 0;
  draftEndConnectionAlignmentIndex = 0;
  draftEndAlignmentTargetId = null;
  connectionCandidates = [];
  connectionCandidateIndex = 0;
  showMessage("敷設中の線路を取り消しました");
  updateUi();
}

function resetTransientState(): void {
  stationStopDraft = null;
  pendingStopDelete = null;
  pendingStopAdd = null;
  required<HTMLDialogElement>("#station-part-delete-dialog").close();
  required<HTMLDialogElement>("#station-part-add-dialog").close();
  selectedStationComplexId = null; selectedPlaceId = null;
  required<HTMLElement>("#complex-panel").dataset.signature = "";
  document.querySelector(".map-bookmarks")?.remove();
  document.title = "Rails on Rail";
  draftPoints = [];
  draftStartTangent = null;
  draftEndTangent = null;
  draftStartConnectionTrackId = null;
  draftEndConnectionTrackId = null;
  draftConnectionAlignmentIndex = 0;
  draftEndConnectionAlignmentIndex = 0;
  draftEndAlignmentTargetId = null;
  connectionCandidates = [];
  connectionCandidateIndex = 0;
  hoverSnapTrackId = null;
  hoverSnapTangent = null;
  snapPoint = null;
  selectedTrackIds.clear();
  selectedStationId = null;
  selectedStationIds.clear();
  selectedRouteId = null;
  pendingStationRange = null;
  stationRangeStart = null;
  trackSplitTrackId = null;
}

function readSaveSlots(): SyncedSaveSlot[] {
  const raw = localStorage.getItem(SAVE_SLOTS_KEY);
  if (raw !== null) {
    try {
      const value: unknown = JSON.parse(raw);
      if (!Array.isArray(value)) throw new Error("セーブ一覧が配列ではありません");
      return value.map((item) => {
        if (!item || typeof item !== "object" || typeof (item as { id?: unknown }).id !== "string") throw new Error("セーブIDが正しくありません");
        const save = parseSaveFile(JSON.stringify(item));
        const stored = item as { id: string; serverId?: unknown; serverRevision?: unknown };
        return {
          id: stored.id,
          ...save,
          ...(typeof stored.serverId === "string" ? { serverId: stored.serverId } : {}),
          ...(Number.isInteger(stored.serverRevision) && (stored.serverRevision as number) >= 1 ? { serverRevision: stored.serverRevision as number } : {}),
        };
      });
    } catch {
      showMessage("ブラウザ内のセーブ一覧が壊れています", true);
      return [];
    }
  }
  const legacy = localStorage.getItem(LEGACY_QUICK_SAVE_KEY);
  if (legacy === null) return [];
  try {
    const save = createSaveFile("旧クイックセーブ", parseMapState(legacy));
    const migrated = [{ id: createSaveId(), ...save }];
    localStorage.setItem(SAVE_SLOTS_KEY, JSON.stringify(migrated));
    localStorage.removeItem(LEGACY_QUICK_SAVE_KEY);
    return migrated;
  } catch {
    return [];
  }
}

function writeSaveSlots(): void {
  localStorage.setItem(SAVE_SLOTS_KEY, JSON.stringify(saveSlots.filter((slot) => !slot.serverOnly)));
}

function createSaveId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `save-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function selectedSave(): SyncedSaveSlot | null {
  return saveSlots.find((slot) => slot.id === selectedSaveId) ?? null;
}

function renderSaveList(): void {
  const list = required("#save-list");
  if (saveSlots.length === 0) {
    list.innerHTML = `<p>保存されたデータはありません。</p>`;
  } else {
    list.replaceChildren(...[...saveSlots].sort((a, b) => b.metadata.updatedAt.localeCompare(a.metadata.updatedAt)).map((slot) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = slot.id === selectedSaveId ? "selected" : "";
      button.innerHTML = `<strong></strong><span></span>`;
      button.querySelector("strong")!.textContent = `${slot.metadata.name}${slot.serverOnly ? "（サーバー）" : slot.serverId ? " ☁️" : ""}`;
      button.querySelector("span")!.textContent = new Date(slot.metadata.updatedAt).toLocaleString("ja-JP");
      button.addEventListener("click", () => {
        selectedSaveId = slot.id;
        required<HTMLInputElement>("#save-name").value = slot.metadata.name;
        renderSaveList();
      });
      return button;
    }));
  }
  const disabled = selectedSave() === null;
  for (const id of ["#save-overwrite", "#save-load", "#save-rename", "#save-export", "#save-delete"]) required<HTMLButtonElement>(id).disabled = disabled;
}

async function openSaveManager(): Promise<void> {
  updateHomeScreen();
  renderSaveList();
  required<HTMLDialogElement>("#save-manager").showModal();
  try {
    const response = await fetch("/api/server-saves");
    if (!response.ok) throw new Error(`一覧取得に失敗しました (${response.status})`);
    const summaries: unknown = await response.json();
    if (!Array.isArray(summaries)) throw new Error("サーバーのセーブ一覧が正しくありません");
    saveSlots = saveSlots.filter((slot) => !slot.serverOnly);
    for (const summary of summaries) {
      if (!summary || typeof summary !== "object") continue;
      const item = summary as { id?: unknown; revision?: unknown };
      if (typeof item.id !== "string" || !Number.isInteger(item.revision) || (item.revision as number) < 1) continue;
      const local = saveSlots.find((slot) => slot.serverId === item.id);
      if (local?.serverRevision === item.revision) continue;
      const fileResponse = await fetch(`/api/server-saves/${encodeURIComponent(item.id)}`);
      if (!fileResponse.ok) continue;
      try {
        const save = parseSaveFile(await fileResponse.text());
        saveSlots.push({ id: `server:${item.id}`, ...save, serverId: item.id, serverRevision: item.revision as number, serverOnly: true });
      } catch {
        // Invalid AI-generated JSON is omitted without changing the current map.
      }
    }
    renderSaveList();
  } catch (error) {
    showMessage(`サーバーのセーブを取得できません: ${error instanceof Error ? error.message : "不明なエラー"}`, true);
  }
}

async function syncSaveToServer(slot: SyncedSaveSlot): Promise<void> {
  const response = await fetch("/api/server-saves", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      saveId: slot.serverId ?? slot.id,
      expectedRevision: slot.serverRevision ?? 0,
      save: { formatVersion: slot.formatVersion, metadata: slot.metadata, state: slot.state },
    }),
  });
  if (response.status === 409) throw new Error("AIまたは別のクライアントがサーバー版を更新しています");
  if (!response.ok) throw new Error(`サーバーが同期を拒否しました (${response.status})`);
  const result = await response.json() as { id?: unknown; revision?: unknown };
  if (typeof result.id !== "string" || !Number.isInteger(result.revision) || (result.revision as number) < 1) throw new Error("サーバーの同期結果が正しくありません");
  saveSlots = saveSlots.map((item) => item.id === slot.id ? { ...item, serverId: result.id as string, serverRevision: result.revision as number } : item);
  writeSaveSlots();
  renderSaveList();
}

function downloadSave(save: SaveSlot): void {
  const blob = new Blob([serializeSaveFile(save)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  const safeName = save.metadata.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "rails-on-rail";
  link.download = `${safeName}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 地図上のその位置にある停車場。印の近傍と、停車区間の帯の上を同じ判定で拾う。 */
function stationNear(world: Point): Station | undefined {
  const nearestTrack = findNearestTrackPoint(state, world, 12 / camera.zoom);
  return state.stations
    .map((item) => {
      const markerDistance = Math.hypot(item.position.x - world.x, item.position.y - world.y);
      const stopPoint = nearestTrack ? item.sections.find((section) => section.trackId === nearestTrack.trackId) : undefined;
      const distanceOnTrack = nearestTrack && stopPoint
        ? distanceAlongPathAtPoint(sampleTrack(state.tracks.find((track) => track.id === nearestTrack.trackId)!), nearestTrack.centerPoint)
        : null;
      const rangeHit = stopPoint && distanceOnTrack !== null && distanceOnTrack >= stopPoint.startM - 0.01 && distanceOnTrack <= stopPoint.endM + 0.01;
      return { item, distance: rangeHit ? nearestTrack!.distance : markerDistance };
    })
    .filter((item) => item.distance <= 14 / camera.zoom)
    .sort((first, second) => first.distance - second.distance)[0]?.item;
}

/** 折りたたみ表示中の駅グループ。拡大していない間はグループが一つの部品になる。 */
function collapsedComplexNear(world: Point): string | undefined {
  return [...collapsedStationComplexes(state, camera)]
    .map(([id, bounds]) => ({ id, distance: Math.hypot(bounds.center.x - world.x, bounds.center.y - world.y) }))
    .filter((item) => item.distance <= 16 / camera.zoom)
    .sort((first, second) => first.distance - second.distance)[0]?.id;
}

/** 停車地点の並びから運行名を仮に付け直す。手で直した名前は上書きしない。 */
function refreshAutoOperationName(): void {
  if (routeUiState.draftNameIsAuto === false) return;
  routeUiState.draftNameIsAuto = true;
  routeUiState.draftName = autoOperationName(state, routeUiState.draftStops, routeUiState.editingRouteId);
}

/** 停車地点を末尾へ足す。番線は直前の地点から到達できるものを選び、必要なら直前の番線も直す。 */
function appendRouteStop(station: Station): boolean {
  const chosen = resolveAppendedStop(state, routeUiState.draftStops, station);
  if (!chosen) return false;
  if (chosen.previousSection) {
    const previous = routeUiState.draftStops.at(-1)!;
    const previousStation = state.stations.find((item) => item.id === previous.stationId);
    previous.trackId = chosen.previousSection.trackId;
    previous.sectionId = chosen.previousSection.id;
    showMessage(`${previousStation?.name ?? "直前の地点"}の番線を線路${chosen.previousSection.trackId.replace("track-", "")}へ直しました（${station.name}へ繋がる番線）`);
  }
  routeUiState.draftStops.push({ stationId: station.id, trackId: chosen.section.trackId, sectionId: chosen.section.id, commercialType: "stop", dwellSeconds: 30 });
  return true;
}

/**
 * 運行の作成・編集中に地図を押したときの停車地点追加。
 * 駅グループを押した場合は、そのグループの旅客停車場（なければ所属停車場）のうち
 * 押した位置に近いものを足す。停車区間が無い停車場は停車地点にできない。
 */
function addRouteStopAt(screenPoint: Point): boolean {
  if (appMode !== "route" || !(routeUiState.isCreatingRoute || routeUiState.editingRouteId)) return false;
  const world = screenToWorld(screenPoint, camera, viewport());
  const complexId = collapsedComplexNear(world);
  let station = complexId ? undefined : stationNear(world);
  if (complexId) {
    const members = state.stations.filter((item) => item.complexId === complexId && item.sections.length);
    const platforms = members.filter((item) => item.role === "platform");
    station = (platforms.length ? platforms : members)
      .map((item) => ({ item, distance: Math.hypot(item.position.x - world.x, item.position.y - world.y) }))
      .sort((first, second) => first.distance - second.distance)[0]?.item;
    if (!station) { showMessage("この駅グループには停車区間のある停車場がありません", true); return true; }
  }
  if (!station) return false;
  if (!station.sections.length) { showMessage(`${station.name}は停車区間が未確定のため停車地点にできません`, true); return true; }
  if (!appendRouteStop(station)) { showMessage(`${station.name}に使える停車区間がありません`, true); return true; }
  refreshAutoOperationName();
  const added = routeUiState.draftStops.at(-1)!;
  showMessage(`${station.name}（線路${(added.trackId ?? "").replace("track-", "")}）を${routeUiState.draftStops.length}番目の停車地点に追加しました`);
  updateUi();
  return true;
}

/** 矩形に掛かった線路と停車場を選ぶ。Shiftを押していれば今の選択へ足す。 */
function applyBoxSelection(box: { start: Point; current: Point }, additive: boolean): void {
  const view = viewport();
  const found = selectWithinBox(state, normalizeBox(box.start, box.current), (point) => worldToScreen(point, camera, view));
  if (!additive) { selectedTrackIds.clear(); selectedStationIds.clear(); selectedStationId = null; }
  for (const id of found.trackIds) selectedTrackIds.add(id);
  for (const id of found.stationIds) selectedStationIds.add(id);
  if (found.stationIds.length) selectedStationId = found.stationIds.at(-1)!;
  selectedStationComplexId = null;
  if (appMode === "facility") selectedPlaceId = selectedStationId;
  const parts = [found.trackIds.length ? `線路${found.trackIds.length}本` : "", found.stationIds.length ? `停車場${found.stationIds.length}件` : ""].filter(Boolean);
  showMessage(parts.length ? `${parts.join("・")}を選択しました` : "範囲に何もありませんでした");
  // 建設タブで停車場を選んだ状態は駅を編集の状態にする（単体選択と揃える）。
  if (appMode === "construction" && tool !== "station-edit" && selectedStationIds.size > 0) { setTool("station-edit"); return; }
  updateUi();
}

function selectAt(screenPoint: Point, additive = false): void {
  const world = screenToWorld(screenPoint, camera, viewport());
  if (appMode === "facility") {
    const collapsed = collapsedStationComplexes(state, camera);
    const special = state.specialFacilities
      .filter((f) => (!(f.complexId && collapsed.has(f.complexId)) || f.id === selectedPlaceId) && (!selectedStationComplexId || f.complexId === selectedStationComplexId))
      .map((facility) => ({ facility, distance: Math.hypot(facility.position.x - world.x, facility.position.y - world.y) }))
      .filter((hit) => hit.distance <= 12 / camera.zoom).sort((a, b) => a.distance - b.distance)[0]?.facility;
    if (special) { focusPlace(special.id); return; }
  }
  // 折りたたみ表示中のグループは、所属駅部品の代わりに一つの部品として選ぶ。
  const complexId = collapsedComplexNear(world);
  if (complexId) {
    const group = state.stationComplexes.find((g) => g.id === complexId)!;
    focusStationComplex(complexId, undefined, true);
    showMessage(appMode === "facility" ? `${group.name}を選択しました。拡大すると所属する駅部品が見える` : `${group.name}を選択しました。「施設」タブで区分を編集できる`);
    return;
  }
  const station = stationNear(world);
  if (station) {
    selectedTrackIds.clear();
    if (!additive) selectedStationIds.clear();
    if (additive && selectedStationIds.has(station.id)) selectedStationIds.delete(station.id);
    else selectedStationIds.add(station.id);
    selectedStationId = station.id;
    if (!selectedStationIds.has(station.id)) selectedStationId = [...selectedStationIds].at(-1) ?? null;
    if (appMode === "facility") {
      selectedStationComplexId = null;
      selectedPlaceId = selectedStationId;
    }
    showMessage(selectedStationIds.size > 0 ? `${selectedStationIds.size}駅を選択しました` : "選択を解除しました");
    // 建設タブで停車場を選んだ状態は、そのまま駅を編集している状態にする。
    if (appMode === "construction" && tool !== "station-edit" && selectedStationIds.size > 0) {
      stationEditActivatedByClick = true;
      setTool("station-edit");
      return;
    }
    updateUi();
    return;
  }
  const trackId = findNearestTrackPoint(state, world, 12 / camera.zoom)?.trackId ?? null;
  selectedStationId = null;
  if (appMode === "facility") selectedPlaceId = null;
  selectedStationIds.clear();
  if (!additive) selectedTrackIds.clear();
  if (trackId) {
    if (additive && selectedTrackIds.has(trackId)) selectedTrackIds.delete(trackId);
    else selectedTrackIds.add(trackId);
  }
  showMessage(selectedTrackIds.size > 0 ? `${selectedTrackIds.size}本の線路を選択しました` : "選択を解除しました");
  updateUi();
}

function formatSpanM(distanceM: number): string {
  return distanceM < 1000 ? `${distanceM.toFixed(0)} m` : `${(distanceM / 1000).toFixed(1)} km`;
}

function distanceAlongPathAtPoint(path: Point[], point: Point): number {
  let traversed = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestAlong = 0;
  for (let index = 0; index < path.length - 1; index += 1) {
    const start = path[index];
    const end = path[index + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy);
    if (length <= 1e-9) continue;
    const ratio = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (length * length)));
    const projected = { x: start.x + dx * ratio, y: start.y + dy * ratio };
    const distance = Math.hypot(point.x - projected.x, point.y - projected.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestAlong = traversed + length * ratio;
    }
    traversed += length;
  }
  return bestAlong;
}

function deleteSelected(): void {
  if (appMode !== "construction") return;
  if (tool === "station-edit" && selectedStationIds.size === 0) return;
  if (selectedStationIds.size > 0) {
    try {
      let next = state;
      for (const stationId of selectedStationIds) next = executeCommand(next, { type: "station.delete", stationId }).state;
      state = next;
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "駅を撤去できません", true);
      return;
    }
    showMessage(`${selectedStationIds.size}駅を撤去しました`);
    selectedStationIds.clear();
    selectedStationId = null;
    updateUi();
    return;
  }
  if (selectedTrackIds.size === 0) return;
  for (const trackId of selectedTrackIds) state = executeCommand(state, { type: "track.delete", trackId }).state;
  showMessage(`${selectedTrackIds.size}本の線路を撤去しました`);
  selectedTrackIds.clear();
  updateUi();
}

function renameSelectedStation(): void {
  const station = state.stations.find((item) => item.id === selectedStationId);
  if (!station) return;
  editingStationId = station.id;
  pendingStationRange = null;
  required("#station-editor-title").textContent = "駅を編集";
  required<HTMLInputElement>("#station-name").value = station.name;
  required<HTMLDialogElement>("#station-editor").showModal();
  required<HTMLInputElement>("#station-name").focus();
}

function openStationCreation(trackId: string, startPosition: Point, endPosition: Point): void {
  pendingStationRange = { trackId, startPosition: { ...startPosition }, endPosition: { ...endPosition } };
  editingStationId = null;
  required("#station-editor-title").textContent = "駅を設置";
  required<HTMLInputElement>("#station-name").value = `駅 ${state.nextStationId}`;
  required<HTMLDialogElement>("#station-editor").showModal();
  required<HTMLInputElement>("#station-name").select();
}

function saveStationEditor(): void {
  const name = required<HTMLInputElement>("#station-name").value;
  const succeeded = editingStationId
    ? dispatch({ type: "station.rename", stationId: editingStationId, name })
    : pendingStationRange
      ? dispatch({ type: "station.createRange", name, ...pendingStationRange, includeTrackGroup: stationScope === "bundle" })
      : false;
  if (!succeeded) return;
  required<HTMLDialogElement>("#station-editor").close();
  pendingStationRange = null;
  editingStationId = null;
}

function startExtendingSelectedStation(): void {
  if (!selectedStationId) return;
  const section = state.stations.find((s) => s.id === selectedStationId)?.sections[0];
  if (!section) return;
  stationRangeStart = null;
  stationStopDraft = { stationId: selectedStationId, trackId: section.trackId, sectionId: section.id, fixedM: section.startM };
  setTool("station-edit");
  showMessage("同じ線路上で、新しい端の位置をクリックしてください（短縮も可能）");
}

function hitStationPart(world: Point, stationId?: string): { station: Station; section: StationSection; endpoint?: "start" | "end" } | null {
  const stations = state.stations.filter((s) => !stationId || s.id === stationId);
  const ends = stations.flatMap((station) => station.sections.flatMap((section) => (["start", "end"] as const).map((endpoint) => {
    const position = yardPoint(state, section.trackId, endpoint === "start" ? section.startM : section.endM);
    return { station, section, endpoint, distance: Math.hypot(world.x - position.x, world.y - position.y) };
  })));
  const end = ends.filter((item) => item.distance <= 9 / camera.zoom).sort((a, b) => a.distance - b.distance)[0];
  if (end) return end;
  const nearest = findNearestTrackPoint(state, world, 9 / camera.zoom);
  if (!nearest) return null;
  const track = state.tracks.find((t) => t.id === nearest.trackId)!;
  const distance = distanceAlongPathAtPoint(sampleTrack(track), nearest.centerPoint);
  for (const station of stations) {
    const section = station.sections.find((item) => item.trackId === track.id && distance >= item.startM && distance <= item.endM);
    if (section) return { station, section };
  }
  return null;
}

function editStationAt(screen: Point, additive: boolean): void {
  const world = screenToWorld(screen, camera, viewport());
  if (stationStopDraft) {
    const draft = stationStopDraft;
    // 2点目は線路の上を外してもよい。近い線路が無ければ、指定を始めた線路へ落とす。
    const snap = findNearestTrackPoint(state, world, 12 / camera.zoom);
    const targetTrackId = snap?.trackId ?? draft.trackId;
    const targetPoint = snap?.centerPoint ?? world;
    const distance = distanceAlongPathAtPoint(sampleTrack(state.tracks.find((t) => t.id === targetTrackId)!), targetPoint);
    // 伸縮は元の停車区間の線路の上だけで行う。別の線路をクリックしたら、
    // 伸縮をやめてその線路で新しい部分の指定を始める。
    if (draft.sectionId && targetTrackId !== draft.trackId) {
      stationStopDraft = { stationId: draft.stationId, trackId: targetTrackId, fixedM: distance };
      showMessage(`伸縮をやめ、線路 ${targetTrackId.replace("track-", "")} で新しい部分の指定を始めました。反対側の端をクリックしてください`);
      updateUi();
      return;
    }
    // 部分の追加は分岐をまたいでよい。またいだ線路の数だけ停車区間へ分ける。
    let ranges: TrackRange[];
    try {
      ranges = sectionRangesBetween(state, { trackId: draft.trackId, distanceM: draft.fixedM }, { trackId: targetTrackId, distanceM: distance });
    } catch {
      // 繋がっていない線路をクリックした場合は拒否せず、その線路で指定し直す。
      stationStopDraft = { stationId: draft.stationId, trackId: targetTrackId, fixedM: distance };
      showMessage(`線路 ${draft.trackId.replace("track-", "")} とは繋がっていないため、線路 ${targetTrackId.replace("track-", "")} で指定し直しました。反対側の端をクリックしてください`);
      updateUi();
      return;
    }
    const total = ranges.reduce((sum, range) => sum + (range.endM - range.startM), 0);
    if (total < 1) { showMessage("停車区間は1 m以上にしてください", true); return; }
    const label = ranges.length > 1 ? `線路 ${ranges.map((r) => r.trackId.replace("track-", "")).join("・")}（${ranges.length}区間）、合計${total.toFixed(1)} m` : `線路 ${ranges[0].trackId.replace("track-", "")}、${total.toFixed(1)} m`;
    if (!draft.stationId) {
      pendingStopAdd = ranges;
      const select = required<HTMLSelectElement>("#station-part-add-target");
      // 距離順の基準は最長の区間（停車場の代表点と同じ取り方）。
      const representative = ranges.reduce((a, b) => (a.endM - a.startM >= b.endM - b.startM ? a : b));
      select.replaceChildren(new Option("追加先の停車場を選択", ""), ...stationsNearRange(state, representative).map(({ station, distanceM }) => new Option(`${station.name}（${formatSpanM(distanceM)}）`, station.id)));
      required("#station-part-add-description").textContent = `${label}の部分の追加先を選んでください。近い順に並べています。`;
      required<HTMLDialogElement>("#station-part-add-dialog").showModal();
      return;
    }
    const success = draft.sectionId
      ? dispatch({ type: "station.section.resize", stationId: draft.stationId, sectionId: draft.sectionId, startM: ranges[0].startM, endM: ranges[0].endM })
      : dispatch({ type: "station.section.add", stationId: draft.stationId, ranges });
    if (success) { stationStopDraft = null; updateUi(); }
    return;
  }
  const hit = hitStationPart(world);
  if (hit) {
    if (additive) { selectAt(screen, true); return; }
    selectedStationId = hit.station.id;
    selectedStationIds.clear(); selectedStationIds.add(hit.station.id);
    selectedTrackIds.clear(); selectedStationComplexId = null; selectedPlaceId = hit.station.id;
    if (hit.endpoint) {
      stationStopDraft = { stationId: hit.station.id, sectionId: hit.section.id, trackId: hit.section.trackId, fixedM: hit.endpoint === "start" ? hit.section.endM : hit.section.startM };
      showMessage("同じ線路上で新しい端をクリックしてください。Escapeで取消");
    }
    updateUi();
    return;
  }
  const snap = findNearestTrackPoint(state, world, 12 / camera.zoom);
  if (snap && !additive && state.stations.length) {
    const distance = distanceAlongPathAtPoint(sampleTrack(state.tracks.find((t) => t.id === snap.trackId)!), snap.centerPoint);
    stationStopDraft = { stationId: selectedStationId ?? undefined, trackId: snap.trackId, fixedM: distance };
    showMessage("追加する部分の反対側の端をクリックしてください。分岐をまたぐと線路ごとの停車区間に分かれます");
    updateUi();
  } else selectAt(screen, additive);
}

function openStationConstruction(stationId: string): void {
  if (!state.stations.some((s) => s.id === stationId)) return;
  setMode("construction");
  focusPlace(stationId);
  setTool("station-edit");
}

function openStationFacility(stationId: string): void {
  setMode("facility");
  focusPlace(stationId);
}

function mergeSelectedStations(): void {
  const stationIds = [...selectedStationIds];
  if (!dispatch({ type: "station.merge", stationIds })) return;
  selectedStationIds.clear();
  selectedStationIds.add(stationIds[0]);
  selectedStationId = stationIds[0];
  updateUi();
}

function createRouteFromSelectedStations(): void {
  const stationIds = [...selectedStationIds];
  if (stationIds.length < 2) return showMessage("停車順に2駅以上を選択してください", true);
  const names = stationIds.map((id) => state.stations.find((station) => station.id === id)?.name ?? id);
  if (!dispatch({ type: "route.create", name: names.join(" → "), stationIds })) return;
  selectedRouteId = Object.keys(state.operations).at(-1) ?? null;
  updateUi();
}

function dispatchTrain(): void {
  if (!selectedRouteId) return showMessage("運行経路を選択してください", true);
  const formationId = required<HTMLInputElement>("#formation-id").value;
  const speedKph = Number(required<HTMLInputElement>("#train-speed").value);
  const dwellSeconds = Math.max(0, Number(required<HTMLInputElement>("#dwell-seconds").value) || 0);
  const number = state.nextOperatingTrainId;
  dispatch({ type: "train.dispatch", routeId: selectedRouteId, formationId, name: `列車 ${number}`, speedKph, dwellSeconds });
}

function createGroupFromSelection(): void {
  dispatch({ type: "trackGroup.create", trackIds: [...selectedTrackIds] });
}

function addSelectionToGroup(): void {
  const selectedGroups = [...new Set([...selectedTrackIds].flatMap((id) => findTrackGroup(state, id)?.id ?? []))];
  if (selectedGroups.length !== 1) return showMessage("追加先となる線路群の線を一緒に選択してください", true);
  const groupId = selectedGroups[0];
  const ungrouped = [...selectedTrackIds].filter((id) => !findTrackGroup(state, id));
  if (ungrouped.length === 0) return showMessage("追加する単独線路を選択してください", true);
  for (const trackId of ungrouped) state = executeCommand(state, { type: "trackGroup.addTrack", groupId, trackId }).state;
  showMessage(`${ungrouped.length}本を線路群へ追加しました`);
  updateUi();
}

function removeSelectionFromGroups(): void {
  const removable = [...selectedTrackIds].flatMap((trackId) => {
    const group = findTrackGroup(state, trackId);
    return group ? [{ groupId: group.id, trackId }] : [];
  });
  if (removable.length === 0) return;
  for (const item of removable) {
    if (state.trackGroups.some((group) => group.id === item.groupId)) state = executeCommand(state, { type: "trackGroup.removeTrack", ...item }).state;
  }
  showMessage(`${removable.length}本を束から外しました`);
  updateUi();
}

function dissolveSelectedGroups(): void {
  const groupIds = [...new Set([...selectedTrackIds].flatMap((id) => findTrackGroup(state, id)?.id ?? []))];
  if (groupIds.length === 0) return;
  for (const groupId of groupIds) state = executeCommand(state, { type: "trackGroup.dissolve", groupId }).state;
  showMessage(`${groupIds.length}個の束を解体しました。線路は残っています`);
  updateUi();
}

function updatePlacementPreview(rawWorld: Point): void {
  if (tool !== "placement" || !fleetUiState.selectedFormationId) {
    placementPreviewState = null;
    return;
  }
  const formation = getRuntimeFormation(state.fleet, fleetUiState.selectedFormationId ?? "");
  if (!formation || formation.vehicles.length === 0) {
    placementPreviewState = null;
    return;
  }

  const nearest = findNearestTrackPoint(state, rawWorld, 50 / camera.zoom);
  if (!nearest) {
    placementPreviewState = null;
    return;
  }

  const track = state.tracks.find((t) => t.id === nearest.trackId);
  if (!track) {
    placementPreviewState = null;
    return;
  }

  const trackPath = sampleTrack(track);
  let distanceM = 0;
  let bestDist = Infinity;
  let traversed = 0;
  for (let i = 0; i < trackPath.length - 1; i++) {
    const p1 = trackPath[i];
    const p2 = trackPath[i + 1];
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const proj = closestPointOnSegment(rawWorld, p1, p2);
    const d = Math.hypot(rawWorld.x - proj.point.x, rawWorld.y - proj.point.y);
    if (d < bestDist) {
      bestDist = d;
      distanceM = traversed + Math.hypot(proj.point.x - p1.x, proj.point.y - p1.y);
    }
    traversed += segLen;
  }
  let foundStation: typeof state.stations[0] | null = null;
  let foundStopPoint: StationSection | null = null;

  for (const st of state.stations) {
    const sp = st.sections.find((section) => section.trackId === track.id && distanceM >= section.startM - 0.001 && distanceM <= section.endM + 0.001);
    if (sp) {
      foundStation = st;
      foundStopPoint = sp;
      break;
    }
  }

  if (!foundStation || !foundStopPoint) {
    placementPreviewState = {
      formationId: formation.id,
      formationName: formation.name,
      formationLengthM: 0,
      trackId: track.id,
      stationId: "",
      stationName: "",
      centerDistanceM: distanceM,
      occupiedStartDistanceM: distanceM,
      occupiedEndDistanceM: distanceM,
      orientation: "forward",
      isValid: false,
      errorMessage: "駅の停車範囲外",
    };
    return;
  }

  const { lengthM: formationLengthM } = getFormationLengthM(state.fleet, formation);
  const stationCenterM = (foundStopPoint.startM + foundStopPoint.endM) / 2;
  const baseOrient: Orientation = distanceM >= stationCenterM ? "forward" : "reversed";
  const orientation: Orientation = placementOrientationToggle ? (baseOrient === "forward" ? "reversed" : "forward") : baseOrient;

  const occupiedStartDistanceM = distanceM - formationLengthM / 2;
  const occupiedEndDistanceM = distanceM + formationLengthM / 2;

  const trackLengthM = analyzeTrackLines([sampleTrack(track)]).lines[0]?.lengthM ?? 0;
  const fitsInTrack = occupiedStartDistanceM >= -0.001 && occupiedEndDistanceM <= trackLengthM + 0.001;
  const overlaps = state.vehiclePlacements.some((p) => p.trackId === track.id && occupiedStartDistanceM <= p.occupiedEndDistanceM && p.occupiedStartDistanceM <= occupiedEndDistanceM);

  const isValid = fitsInTrack && !overlaps;
  const errorMessage = !fitsInTrack ? "線路長を超過" : overlaps ? "他編成と重複" : undefined;

  placementPreviewState = {
    formationId: formation.id,
    formationName: formation.name,
    formationLengthM,
    trackId: track.id,
    stationId: foundStation.id,
    stationName: foundStation.name,
    centerDistanceM: distanceM,
    occupiedStartDistanceM,
    occupiedEndDistanceM,
    orientation,
    isValid,
    errorMessage,
  };
}

canvas.addEventListener("pointermove", (event) => {
  const screen = eventPoint(event);
  const rawWorld = screenToWorld(screen, camera, viewport());
  if (tool === "placement") {
    pointerWorld = rawWorld;
    updatePlacementPreview(rawWorld);
    required("#coordinates").textContent = `X ${Math.round(pointerWorld.x)} · Y ${Math.round(pointerWorld.y)}`;
    return;
  }
  const snap = tool === "track"
    ? draftGeometry === "straight"
      ? findStraightConnectionSnap(rawWorld, 12 / camera.zoom)
      : findNearestTrackPoint(state, rawWorld, 12 / camera.zoom)
    : tool === "station"
      ? findNearestTrackPoint(state, rawWorld, 12 / camera.zoom)
      : null;
  pointerWorld = snap
    ? snap.centerPoint
    : draftGeometry === "straight" && draftPoints.length === 1 && draftStartTangent
      ? projectPointToAxis(rawWorld, draftPoints[0], draftStartTangent)
      : rawWorld;
  snapPoint = snap?.point ?? null;
  hoverSnapTangent = snap?.tangent ?? null;
  hoverSnapTrackId = snap?.trackId ?? null;
  if (draftGeometry === "curve" && draftPoints.length > 0 && snap) {
    const targetGroup = findTrackGroup(state, snap.trackId);
    const targetId = targetGroup?.id ?? snap.trackId;
    if (draftEndAlignmentTargetId !== targetId) {
      const targetIds = targetGroup?.trackIds ?? [snap.trackId];
      draftEndConnectionAlignmentIndex = connectionCandidateIndexFromSelectedTrack(draftTrackCount, targetIds, snap.trackId);
      draftEndAlignmentTargetId = targetId;
    }
  }
  required("#coordinates").textContent = `X ${Math.round(pointerWorld.x)} · Y ${Math.round(pointerWorld.y)}`;
  updateCurveMetrics();
  if (selectionPress && !selectionBox && Math.hypot(screen.x - selectionPress.screen.x, screen.y - selectionPress.screen.y) >= SELECTION_DRAG_THRESHOLD_PX) {
    selectionBox = { start: selectionPress.screen, current: screen };
  } else if (selectionBox) {
    selectionBox = { ...selectionBox, current: screen };
  }
  if (dragging && dragStart && cameraStart) {
    const sdx = (screen.x - dragStart.x) / camera.zoom;
    const sdy = (screen.y - dragStart.y) / camera.zoom;
    const cos = Math.cos(camera.rotation);
    const sin = Math.sin(camera.rotation);
    camera = {
      ...camera,
      x: cameraStart.x - (sdx * cos - sdy * sin),
      y: cameraStart.y - (sdx * sin + sdy * cos),
    };
  }
});
canvas.addEventListener("pointerleave", () => {
  pointerWorld = null;
  snapPoint = null;
  hoverSnapTangent = null;
  hoverSnapTrackId = null;
  placementPreviewState = null;
  updateCurveMetrics();
});

canvas.addEventListener("pointerdown", (event) => {
  stationEditActivatedByClick = false;
  const screen = eventPoint(event);
  if (event.button === 1 || event.button === 2) {
    dragging = true;
    dragStart = screen;
    cameraStart = { ...camera };
    canvas.style.cursor = "grabbing";
    canvas.setPointerCapture(event.pointerId);
    return;
  }
  if (event.button !== 0) return;
  if (tool === "station-edit") {
    return;
  }
  if (tool === "placement") {
    if (placementPreviewState && placementPreviewState.isValid) {
      const ok = dispatch({
        type: "fleet.formation.place",
        formationId: placementPreviewState.formationId,
        stationId: placementPreviewState.stationId,
        trackId: placementPreviewState.trackId,
        distanceM: placementPreviewState.centerDistanceM,
        orientation: placementPreviewState.orientation,
      });
      if (ok) {
        setTool(null);
      }
    } else if (placementPreviewState?.errorMessage) {
      showMessage(`配置できません: ${placementPreviewState.errorMessage}`, true);
    }
    return;
  }
  if (tool === "track") {
    const rawWorld = screenToWorld(screen, camera, viewport());
    const nearbyTrack = findNearestTrackPoint(state, rawWorld, 12 / camera.zoom);
    const nearbyEndpoint = findNearestTrackEndpoint(state, rawWorld, 12 / camera.zoom);
    const snap = draftGeometry === "straight"
      ? findStraightConnectionSnap(rawWorld, 12 / camera.zoom)
      : nearbyTrack;
    if (draftGeometry === "straight" && draftPoints.length === 0 && nearbyTrack && !snap) {
      showMessage("直線区間の途中から直線を生やすことはできません", true);
      return;
    }
    if (draftGeometry === "straight" && draftPoints.length === 1 && nearbyEndpoint && !snap) {
      showMessage("方向の合わない先端へ直線を接続できません", true);
      return;
    }
    const world = snap
      ? snap.centerPoint
      : draftGeometry === "straight" && draftPoints.length === 1 && draftStartTangent
        ? projectPointToAxis(rawWorld, draftPoints[0], draftStartTangent)
        : rawWorld;
    draftPoints.push(world);
    if (draftPoints.length === 1 && snap) {
      draftStartTangent = snap.tangent;
      draftStartConnectionTrackId = snap.trackId;
      const targetIds = findTrackGroup(state, snap.trackId)?.trackIds ?? [snap.trackId];
      draftConnectionAlignmentIndex = connectionCandidateIndexFromSelectedTrack(draftTrackCount, targetIds, snap.trackId);
      const snapRadius = 12 / camera.zoom;
      if (findNearestTrackEndpoint(state, snap.centerPoint, 0.01)) {
        const seenGroups = new Set<string>();
        connectionCandidates = findAllNearbyTrackEndpoints(state, snap.centerPoint, snapRadius).filter((c) => {
          const groupKey = findTrackGroup(state, c.trackId)?.id ?? c.trackId;
          if (seenGroups.has(groupKey)) return false;
          seenGroups.add(groupKey);
          return true;
        });
        connectionCandidateIndex = connectionCandidates.findIndex((c) => c.trackId === snap.trackId);
        if (connectionCandidateIndex < 0) connectionCandidateIndex = 0;
      } else {
        connectionCandidates = [];
        connectionCandidateIndex = 0;
      }
    } else if (draftPoints.length > 1 && snap) {
      draftEndTangent = snap.tangent;
      draftEndConnectionTrackId = snap.trackId;
      const targetIds = findTrackGroup(state, snap.trackId)?.trackIds ?? [snap.trackId];
      const targetId = findTrackGroup(state, snap.trackId)?.id ?? snap.trackId;
      if (draftEndAlignmentTargetId !== targetId) {
        draftEndConnectionAlignmentIndex = connectionCandidateIndexFromSelectedTrack(draftTrackCount, targetIds, snap.trackId);
      }
      draftEndAlignmentTargetId = targetId;
    }
    showMessage(draftPoints.length === 1 ? "始点を置きました" : `${draftPoints.length}点目を追加しました`);
    if ((draftGeometry === "straight" && draftPoints.length === 2) || (draftPoints.length > 1 && snap)) finishTrack();
  } else if (tool === "station") {
    const rawWorld = screenToWorld(screen, camera, viewport());
    const snap = findNearestTrackPoint(state, rawWorld, 12 / camera.zoom);
    // 2点目は線路の上を外してもよい。指定を始めた線路へ落とす。
    if (!snap && stationRangeStart) {
      const track = state.tracks.find((t) => t.id === stationRangeStart!.trackId)!;
      const path = sampleTrack(track);
      const projected = pointAtTrackDistance(state, track.id, distanceAlongPathAtPoint(path, rawWorld));
      openStationCreation(stationRangeStart.trackId, stationRangeStart.position, projected);
      stationRangeStart = null;
    }
    else if (!snap) showMessage("駅は線路上へ設置してください", true);
    else if (!stationRangeStart) {
      stationRangeStart = { trackId: snap.trackId, position: { ...snap.centerPoint } };
      showMessage("駅の反対側の端を同じ線路上でクリックしてください");
    } else if (stationRangeStart.trackId !== snap.trackId) {
      // 別の線路をクリックしたら、その線路で指定し直す。
      stationRangeStart = { trackId: snap.trackId, position: { ...snap.centerPoint } };
      showMessage(`線路 ${snap.trackId.replace("track-", "")} で指定し直しました。反対側の端を同じ線路上でクリックしてください`);
    }
    else {
      openStationCreation(snap.trackId, stationRangeStart.position, snap.centerPoint);
      stationRangeStart = null;
    }
  } else if (trackSplitTrackId) {
    const world = screenToWorld(screen, camera, viewport());
    const track = state.tracks.find((item) => item.id === trackSplitTrackId);
    if (!track) { trackSplitTrackId = null; }
    else {
      const distanceM = distanceAlongPathAtPoint(sampleTrack(track), world);
      if (dispatch({ type: "track.split", trackId: track.id, distanceM })) trackSplitTrackId = null;
    }
  } else if (!addRouteStopAt(screen)) {
    // tool === null: 単体選択か範囲選択か、離すまで決めない。
    selectionPress = { screen, additive: event.shiftKey };
    canvas.setPointerCapture(event.pointerId);
  }
  updateUi();
});

canvas.addEventListener("pointerup", (event) => {
  if (selectionPress) {
    const press = selectionPress, box = selectionBox;
    selectionPress = null; selectionBox = null;
    if (box) applyBoxSelection(box, press.additive);
    else selectAt(press.screen, press.additive);
    updateUi();
  }
  dragging = false;
  dragStart = null;
  cameraStart = null;
  canvas.style.cursor = tool !== null ? toolCursors[tool] : "default";
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
});
canvas.addEventListener("pointercancel", () => { selectionPress = null; selectionBox = null; dragging = false; dragStart = null; cameraStart = null; canvas.style.cursor = tool !== null ? toolCursors[tool] : "default"; });
// 選択で「駅を編集」へ切り替わった直後は、同じクリックを編集として扱わない。
// 切り替えは pointerdown で起き、同じ操作の click が続くため、
// そのまま流すと駅の選択と新しい停車区間の指定開始が一度に起きてしまう。
let stationEditActivatedByClick = false;
let queuedStationClick: (() => void) | null = null;
let stationClickTimer: ReturnType<typeof setTimeout> | null = null;
function clearStationClick(): void {
  if (stationClickTimer !== null) clearTimeout(stationClickTimer);
  stationClickTimer = null; queuedStationClick = null;
}
canvas.addEventListener("click", (event) => {
  // このクリックで駅を選んで編集へ入った場合は、選択だけで終える。
  const activatedByThisClick = stationEditActivatedByClick;
  stationEditActivatedByClick = false;
  if (activatedByThisClick) return;
  if (tool !== "station-edit" || event.button !== 0) return;
  if (event.detail > 1) { clearStationClick(); return; }
  const previous = queuedStationClick; clearStationClick(); previous?.();
  const screen = eventPoint(event), additive = event.shiftKey;
  // 既存部分の単クリックを少し待ち、ダブルクリックを伸縮確定として扱わない。
  if (hitStationPart(screenToWorld(screen, camera, viewport()))) {
    queuedStationClick = () => { if (tool === "station-edit") editStationAt(screen, additive); };
    stationClickTimer = setTimeout(() => { const action = queuedStationClick; clearStationClick(); action?.(); }, 300);
  } else editStationAt(screen, additive);
});
canvas.addEventListener("dblclick", (event) => {
  if (tool !== "station-edit" || event.button !== 0) return;
  clearStationClick();
  stationStopDraft = null;
  const hit = hitStationPart(screenToWorld(eventPoint(event), camera, viewport()));
  if (!hit) { updateUi(); return; }
  selectedStationId = hit.station.id; selectedStationIds.clear(); selectedStationIds.add(hit.station.id);
  pendingStopDelete = { stationId: hit.station.id, sectionId: hit.section.id };
  required("#station-part-delete-description").textContent = `「${hit.station.name}」の線路 ${hit.section.trackId.replace("track-", "")}、${(hit.section.endM-hit.section.startM).toFixed(1)} mの停車区間を削除しますか？`;
  updateUi();
  required<HTMLDialogElement>("#station-part-delete-dialog").showModal();
});
required("#station-part-delete-cancel").addEventListener("click", () => required<HTMLDialogElement>("#station-part-delete-dialog").close());
required("#station-part-delete-confirm").addEventListener("click", () => {
  if (pendingStopDelete && dispatch({ type: "station.section.delete", ...pendingStopDelete })) required<HTMLDialogElement>("#station-part-delete-dialog").close();
});
required("#station-part-delete-dialog").addEventListener("close", () => { pendingStopDelete = null; });
required("#station-part-add-cancel").addEventListener("click", () => required<HTMLDialogElement>("#station-part-add-dialog").close());
required("#station-part-add-confirm").addEventListener("click", () => {
  const stationId = required<HTMLSelectElement>("#station-part-add-target").value;
  if (!stationId || !pendingStopAdd) { showMessage("追加先の停車場を選択してください", true); return; }
  if (dispatch({ type: "station.section.add", stationId, ranges: pendingStopAdd })) {
    selectedStationId = stationId; selectedStationIds.clear(); selectedStationIds.add(stationId);
    stationStopDraft = null;
    required<HTMLDialogElement>("#station-part-add-dialog").close();
    updateUi();
  }
});
required("#station-part-add-dialog").addEventListener("close", () => { pendingStopAdd = null; stationStopDraft = null; updateUi(); });
canvas.addEventListener("contextmenu", (event) => event.preventDefault());
canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const factor = Math.exp(-event.deltaY * 0.0012);
  camera = zoomAt(camera, eventPoint(event), camera.zoom * factor, viewport());
  updateUi();
}, { passive: false });

document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((button) => button.addEventListener("click", () => {
  const toolValue = button.dataset.tool as Tool;
  // クリックしたのが既にアクティブなツールならデフォルトに戻る
  if (tool === toolValue) setTool(null);
  else setTool(toolValue);
}));
document.querySelectorAll<HTMLButtonElement>("[data-geometry]").forEach((button) => button.addEventListener("click", () => {
  if (draftPoints.length > 0) cancelDraft();
  draftGeometry = button.dataset.geometry as TrackGeometry;
  document.querySelectorAll<HTMLElement>("[data-geometry]").forEach((candidate) => candidate.classList.toggle("active", candidate.dataset.geometry === draftGeometry));
  setTool("track");
  required("#instruction").textContent = draftGeometry === "curve"
    ? "最初の2点で方向を決め、以後の点まで一定半径の円弧を伸ばします"
    : "空地または既設線の先端から、方向を維持して直線を延長します";
  showMessage(`${draftGeometry === "curve" ? "曲線" : "直線"}モードに切り替えました`);
}));
document.querySelectorAll<HTMLButtonElement>("[data-station-scope]").forEach((button) => button.addEventListener("click", () => {
  stationScope = button.dataset.stationScope as "single" | "bundle";
  document.querySelectorAll<HTMLElement>("[data-station-scope]").forEach((candidate) => candidate.classList.toggle("active", candidate.dataset.stationScope === stationScope));
  showMessage(stationScope === "bundle" ? "束内の全線路を駅にします" : "クリックした一本だけを駅にします");
  updateUi();
}));
required("#finish").addEventListener("click", finishTrack);
required("#undo").addEventListener("click", undoPoint);
required("#cancel").addEventListener("click", cancelDraft);
required("#delete").addEventListener("click", deleteSelected);
required("#track-split").addEventListener("click", () => {
  const [trackId] = [...selectedTrackIds];
  if (selectedTrackIds.size !== 1 || !trackId) { showMessage("分割する線路を1本だけ選んでください", true); return; }
  trackSplitTrackId = trackId;
  showMessage(`線路 ${trackId.replace("track-", "")} の分割位置をクリックしてください。Escapeで取消`);
  updateUi();
});
required("#group-create").addEventListener("click", createGroupFromSelection);
required("#group-add").addEventListener("click", addSelectionToGroup);
required("#group-remove").addEventListener("click", removeSelectionFromGroups);
required("#group-dissolve").addEventListener("click", dissolveSelectedGroups);
required("#station-rename").addEventListener("click", renameSelectedStation);
required("#station-delete").addEventListener("click", deleteSelected);
required("#station-extend").addEventListener("click", startExtendingSelectedStation);
required("#station-merge").addEventListener("click", mergeSelectedStations);
required("#route-create").addEventListener("click", createRouteFromSelectedStations);
required("#train-dispatch").addEventListener("click", dispatchTrain);
required<HTMLSelectElement>("#route-select").addEventListener("change", (event) => { selectedRouteId = (event.currentTarget as HTMLSelectElement).value || null; updateUi(); });
required("#station-editor-save").addEventListener("click", saveStationEditor);
required("#station-editor-cancel").addEventListener("click", () => required<HTMLDialogElement>("#station-editor").close());
required<HTMLInputElement>("#station-name").addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); saveStationEditor(); } });
required("#zoom-in").addEventListener("click", () => { camera = zoomAt(camera, { x: canvas.width / 2, y: canvas.height / 2 }, camera.zoom * 1.25, viewport()); updateUi(); });
required("#zoom-out").addEventListener("click", () => { camera = zoomAt(camera, { x: canvas.width / 2, y: canvas.height / 2 }, camera.zoom / 1.25, viewport()); updateUi(); });
required("#home").addEventListener("click", () => { camera = createInitialCamera(); updateUi(); showMessage("原点へ戻りました"); });
document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((button) => {
  if (!button.disabled) button.addEventListener("click", () => setMode(button.dataset.mode as AppMode));
});
required("#time-toggle").addEventListener("click", () => dispatch({ type: "simulation.setPaused", paused: !state.clock.paused }));
document.querySelectorAll<HTMLButtonElement>("[data-time-speed]").forEach((button) => button.addEventListener("click", () => {
  const speedMultiplier = Number(button.dataset.timeSpeed) as MapState["clock"]["speedMultiplier"];
  if (dispatch({ type: "simulation.setSpeed", speedMultiplier }) && state.clock.paused) dispatch({ type: "simulation.setPaused", paused: false });
}));
function updateHomeScreen(): void {
  required<HTMLElement>("#home-screen").hidden = !homeScreenOpen;
  for (const selector of [".topbar", "main", "footer"]) required<HTMLElement>(selector).hidden = homeScreenOpen;
  const latest = [...saveSlots].filter((slot) => !slot.serverOnly).sort((a, b) => b.metadata.updatedAt.localeCompare(a.metadata.updatedAt))[0];
  required<HTMLButtonElement>("#home-resume").disabled = !gameStarted && !latest;
  required("#home-resume-detail").textContent = gameStarted ? "進行中のマップへ戻る（未保存の変更も保持）" : latest ? `最新の保存：${latest.metadata.name}` : "保存データがない。新規ゲームから開始できる。";
  for (const id of ["save-new", "save-overwrite"]) required<HTMLElement>(`#${id}`).hidden = homeScreenOpen;
  required<HTMLInputElement>("#save-name").hidden = homeScreenOpen;
  required<HTMLElement>(".save-name-label").hidden = homeScreenOpen;
}

function enterGame(): void {
  gameStarted = true;
  homeScreenOpen = false;
  previousFrameTime = null;
  simulationAccumulatorSeconds = 0;
  updateHomeScreen();
  resizeCanvas();
  updateUi();
  canvas.focus();
}

required("#home-screen-open").addEventListener("click", () => {
  homeScreenOpen = true;
  pressedKeys.clear();
  simulationAccumulatorSeconds = 0;
  updateHomeScreen();
  required<HTMLButtonElement>("#home-resume").focus();
});
required("#home-resume").addEventListener("click", () => {
  if (!gameStarted) {
    const latest = [...saveSlots].filter((slot) => !slot.serverOnly).sort((a, b) => b.metadata.updatedAt.localeCompare(a.metadata.updatedAt))[0];
    if (!latest) return;
    selectedSaveId = latest.id;
    state = structuredClone(latest.state);
    resetTransientState();
    setMode("map");
  }
  enterGame();
});
required("#home-new").addEventListener("click", () => {
  if (gameStarted && !window.confirm("進行中のマップを新しいマップに置き換える。未保存の変更は失われる。開始するか？")) return;
  state = createInitialState();
  camera = createInitialCamera();
  selectedSaveId = null;
  resetTransientState();
  setMode("construction");
  enterGame();
  showMessage("新しいマップを開始しました。建設から線路・駅を設置できます");
});
required("#home-load").addEventListener("click", openSaveManager);
required<HTMLDialogElement>("#save-manager").addEventListener("close", updateHomeScreen);
required("#home-import").addEventListener("click", () => required<HTMLInputElement>("#import-file").click());

required("#save-manager-open").addEventListener("click", openSaveManager);
required("#save-new").addEventListener("click", async () => {
  try {
    const save = createSaveFile(required<HTMLInputElement>("#save-name").value, state);
    const slot = { id: createSaveId(), ...save };
    saveSlots.push(slot);
    selectedSaveId = slot.id;
    writeSaveSlots();
    renderSaveList();
    try {
      await syncSaveToServer(slot);
      showMessage(`「${slot.metadata.name}」を保存し、サーバーと同期しました`);
    } catch (error) {
      showMessage(`ブラウザには保存しましたが、サーバー同期に失敗しました: ${error instanceof Error ? error.message : "不明なエラー"}`, true);
    }
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "保存できません", true);
  }
});
required("#save-overwrite").addEventListener("click", async () => {
  const slot = selectedSave();
  if (!slot) return;
  const updated = createSaveFile(slot.metadata.name, state, slot.metadata.createdAt, new Date().toISOString());
  const updatedSlot = { id: slot.id, ...updated, ...(slot.serverId ? { serverId: slot.serverId } : {}), ...(slot.serverRevision ? { serverRevision: slot.serverRevision } : {}) };
  saveSlots = saveSlots.map((item) => item.id === slot.id ? updatedSlot : item);
  writeSaveSlots();
  renderSaveList();
  try {
    await syncSaveToServer(updatedSlot);
    showMessage(`「${slot.metadata.name}」を上書きし、サーバーと同期しました`);
  } catch (error) {
    showMessage(`ブラウザには上書きしましたが、サーバー同期に失敗しました: ${error instanceof Error ? error.message : "不明なエラー"}`, true);
  }
});
required("#save-load").addEventListener("click", () => {
  const slot = selectedSave();
  if (!slot) return;
  state = structuredClone(slot.state);
  resetTransientState();
  required<HTMLDialogElement>("#save-manager").close();
  setMode("map");
  enterGame();
  showMessage(`「${slot.metadata.name}」を読み込みました`);
});
required("#save-rename").addEventListener("click", () => {
  const slot = selectedSave();
  if (!slot) return;
  try {
    const name = validateSaveName(required<HTMLInputElement>("#save-name").value);
    saveSlots = saveSlots.map((item) => item.id === slot.id ? { ...item, metadata: { ...item.metadata, name, updatedAt: new Date().toISOString() } } : item);
    writeSaveSlots();
    renderSaveList();
    showMessage(`セーブ名を「${name}」へ変更しました`);
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "名前を変更できません", true);
  }
});
required("#save-export").addEventListener("click", () => {
  const slot = selectedSave();
  if (!slot) return;
  downloadSave(slot);
  showMessage(`「${slot.metadata.name}」を書き出しました`);
});
required("#save-delete").addEventListener("click", () => {
  const slot = selectedSave();
  if (!slot || !window.confirm(`「${slot.metadata.name}」をブラウザから削除しますか？ サーバー版は残ります。`)) return;
  saveSlots = saveSlots.filter((item) => item.id !== slot.id);
  selectedSaveId = null;
  writeSaveSlots();
  required<HTMLInputElement>("#save-name").value = "";
  renderSaveList();
  showMessage(`「${slot.metadata.name}」を削除しました`);
});
const importFile = required<HTMLInputElement>("#import-file");
required("#import-save").addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  importFile.value = "";
  if (!file) return;
  try {
    const imported = parseSaveFile(await file.text(), file.name.replace(/\.json$/i, ""));
    const slot = { id: createSaveId(), ...imported };
    saveSlots.push(slot);
    selectedSaveId = slot.id;
    writeSaveSlots();
    state = structuredClone(slot.state);
    resetTransientState();
    setMode("map");
    enterGame();
    try {
      await syncSaveToServer(slot);
      showMessage(`「${slot.metadata.name}」を取り込み、サーバーと同期しました`);
    } catch (error) {
      showMessage(`ブラウザには取り込みましたが、サーバー同期に失敗しました: ${error instanceof Error ? error.message : "不明なエラー"}`, true);
    }
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "選択したファイルを読み取れません", true);
  }
});
const countInput = required<HTMLInputElement>("#track-count-input");

function setOptions(select: HTMLSelectElement, items: { id: string; name: string }[], selectedId: string): void {
  select.replaceChildren(...items.map((item) => {
    const option = document.createElement("option");
    option.value = item.id;
    option.textContent = item.name;
    option.selected = item.id === selectedId;
    return option;
  }));
}

const railProfileSelect = required<HTMLSelectElement>("#rail-profile");
const gaugeSelect = required<HTMLSelectElement>("#track-gauge");
const supportSystemSelect = required<HTMLSelectElement>("#support-system");
const roadbedSelect = required<HTMLSelectElement>("#roadbed");
setOptions(railProfileSelect, trackCatalog.railProfiles, draftSpecification.railProfileId);
setOptions(gaugeSelect, trackCatalog.gauges, draftSpecification.gaugeId);
setOptions(roadbedSelect, trackCatalog.roadbeds, draftSpecification.roadbedId);

function updateCompatibleSupportSystems(): void {
  const compatible = trackCatalog.compatibleSupportSystems(draftSpecification.railProfileId);
  const selected = compatible.some((item) => item.id === draftSpecification.supportSystemId)
    ? draftSpecification.supportSystemId
    : compatible[0]?.id;
  if (!selected) throw new Error("選択したレールに対応する軌道支持方式がありません");
  draftSpecification = { ...draftSpecification, supportSystemId: selected };
  setOptions(supportSystemSelect, compatible, selected);
}

updateCompatibleSupportSystems();
gaugeSelect.addEventListener("change", () => {
  draftSpecification = { ...draftSpecification, gaugeId: gaugeSelect.value };
  showMessage("軌間を変更しました");
  updateUi();
});
railProfileSelect.addEventListener("change", () => {
  draftSpecification = { ...draftSpecification, railProfileId: railProfileSelect.value };
  updateCompatibleSupportSystems();
  showMessage("レール形式を変更しました");
});
supportSystemSelect.addEventListener("change", () => {
  draftSpecification = { ...draftSpecification, supportSystemId: supportSystemSelect.value };
  showMessage("軌道支持方式を変更しました");
});
roadbedSelect.addEventListener("change", () => {
  draftSpecification = { ...draftSpecification, roadbedId: roadbedSelect.value };
  showMessage("路盤を変更しました");
});
const designSpeedInput = required<HTMLInputElement>("#design-speed");
designSpeedInput.addEventListener("change", () => {
  draftDesignSpeedKmh = Math.min(500, Math.max(0, Number(designSpeedInput.value) || 0));
  designSpeedInput.value = String(draftDesignSpeedKmh);
  showMessage(`設計速度を${draftDesignSpeedKmh} km/hに設定しました`);
  updateUi();
});

function setTrackCount(value: number): void {
  draftTrackCount = Math.min(8, Math.max(1, Math.round(value)));
  if (draftStartConnectionTrackId) {
    const otherCount = findTrackGroup(state, draftStartConnectionTrackId)?.trackIds.length ?? 1;
    draftConnectionAlignmentIndex = Math.min(draftConnectionAlignmentIndex, connectionCandidateCount(draftTrackCount, otherCount) - 1);
  }
  countInput.value = String(draftTrackCount);
  showMessage(`${draftTrackCount}本同時敷設に設定しました`);
}
countInput.addEventListener("change", () => setTrackCount(Number(countInput.value)));
required("#count-down").addEventListener("click", () => setTrackCount(draftTrackCount - 1));
required("#count-up").addEventListener("click", () => setTrackCount(draftTrackCount + 1));

const pressedKeys = new Set<string>();
window.addEventListener("keydown", (event) => {
  if (!homeScreenOpen && !purchaseWindow?.isOpen() && !isTextEntryTarget(event.target)) pressedKeys.add(event.key.toLowerCase());
});
window.addEventListener("keyup", (event) => pressedKeys.delete(event.key.toLowerCase()));

function isAnyTextFocused(): boolean {
  return isTextEntryTarget(document.activeElement)||!!purchaseWindow?.isOpen();
}

window.addEventListener("keydown", (event) => {
  if (homeScreenOpen) return;
  if(purchaseWindow?.isOpen()){
    if(event.key==="Escape"){event.preventDefault();purchaseWindow.close();}
    return;
  }
  // グローバルキー（テキスト入力中も一部有効）
  if (event.key === "F1") { event.preventDefault(); setMode("map"); return; }
  if (event.key === "F2") { event.preventDefault(); setMode("construction"); return; }
  if (event.key === "F4") { event.preventDefault(); setMode("route"); return; }

  if (isTextEntryTarget(event.target)) return;

  if (matchesKey("simulation.togglePause", event)) { event.preventDefault(); dispatch({ type: "simulation.setPaused", paused: !state.clock.paused }); return; }

  // Ctrl+S: セーブ
  if (event.ctrlKey && event.key === "s") { event.preventDefault(); openSaveManager(); return; }

  // 接続調整（既存）
  if (matchesKey("connection.shiftEndBackward", event) && adjustEndConnectionAlignment(-1)) { event.preventDefault(); return; }
  if (matchesKey("connection.shiftEndForward", event) && adjustEndConnectionAlignment(1)) { event.preventDefault(); return; }
  if (matchesKey("connection.shiftLeft", event) && adjustConnectionAlignment(-1)) { event.preventDefault(); return; }
  if (matchesKey("connection.shiftRight", event) && adjustConnectionAlignment(1)) { event.preventDefault(); return; }
  if (matchesKey("connection.center", event) && resetConnectionAlignment()) { event.preventDefault(); return; }

  // Tab: 接続先候補切替 or 線形切替
  if (event.key === "Tab") {
    if (cycleConnectionCandidate()) { event.preventDefault(); return; }
    if (tool === "track" && !draftStartConnectionTrackId) {
      event.preventDefault();
      draftGeometry = draftGeometry === "straight" ? "curve" : "straight";
      document.querySelectorAll<HTMLElement>("[data-geometry]").forEach((candidate) => candidate.classList.toggle("active", candidate.dataset.geometry === draftGeometry));
      required("#instruction").textContent = draftGeometry === "curve"
        ? "最初の2点で方向を決め、以後の点まで一定半径の円弧を伸ばします"
        : "空地または既設線の先端から、方向を維持して直線を延長します";
      showMessage(`${draftGeometry === "curve" ? "曲線" : "直線"}モードに切り替えました`);
      updateUi();
      return;
    }
  }

  // 線路敷設キー
  if (matchesKey("track.finish", event)) { finishTrack(); return; }
  if (matchesKey("track.undoPoint", event)) { event.preventDefault(); undoPoint(); return; }

  // Escape: 敷設取消 → ツール解除
  if (event.key === "Escape") {
    if (draftPoints.length > 0 || stationRangeStart || stationStopDraft || trackSplitTrackId) {
      cancelDraft();
    } else if (tool !== null) {
      setTool(null);
    } else {
      selectedTrackIds.clear();
      selectedStationIds.clear();
      selectedStationId = null;
      updateUi();
    }
    return;
  }

  if (matchesKey("selection.delete", event)) { deleteSelected(); return; }

  if (!event.ctrlKey) {
    // 建設モードのツール切替
    if (appMode === "construction") {
      if (event.key === "t") { setTool("track"); return; }
      if (event.key === "b") { setTool("station"); return; }
    }
    // ビュー操作（WASD/矢印はframe()で処理するが、ズームとホームはここで）
    if (!isAnyTextFocused()) {
      if (event.key === "h") { camera = createInitialCamera(); updateUi(); showMessage("原点へ戻りました"); return; }
      if (event.key === "+" || event.key === "=") { camera = zoomAt(camera, { x: canvas.width / 2, y: canvas.height / 2 }, camera.zoom * 1.25, viewport()); updateUi(); return; }
      if (event.key === "-") { camera = zoomAt(camera, { x: canvas.width / 2, y: canvas.height / 2 }, camera.zoom / 1.25, viewport()); updateUi(); return; }
    }
    // 線路ツール中の本数変更
    if (tool === "track") {
      if (event.key === "[") { setTrackCount(draftTrackCount - 1); return; }
      if (event.key === "]") { setTrackCount(draftTrackCount + 1); return; }
    }
  }
});

function adjustEndConnectionAlignment(delta: number): boolean {
  const targetTrackId = draftEndConnectionTrackId ?? hoverSnapTrackId;
  if (draftGeometry !== "curve" || !draftStartConnectionTrackId || !targetTrackId || draftPoints.length < 1) return false;
  const targetGroup = findTrackGroup(state, targetTrackId);
  const otherCount = targetGroup?.trackIds.length ?? 1;
  const count = connectionCandidateCount(draftTrackCount, otherCount);
  const next = Math.max(0, Math.min(count - 1, draftEndConnectionAlignmentIndex + delta));
  if (next === draftEndConnectionAlignmentIndex) {
    showMessage(delta < 0 ? "到着側はこれ以上左へ移動できません" : "到着側はこれ以上右へ移動できません");
    return true;
  }
  draftEndConnectionAlignmentIndex = next;
  draftEndAlignmentTargetId = targetGroup?.id ?? targetTrackId;
  showMessage(`到着側の接続対応 ${next + 1}/${count}`);
  updateUi();
  return true;
}

function adjustConnectionAlignment(delta: number): boolean {
  if (!draftStartConnectionTrackId || draftPoints.length === 0) return false;
  const otherCount = findTrackGroup(state, draftStartConnectionTrackId)?.trackIds.length ?? 1;
  const count = connectionCandidateCount(draftTrackCount, otherCount);
  const next = Math.max(0, Math.min(count - 1, draftConnectionAlignmentIndex + delta));
  if (next === draftConnectionAlignmentIndex) {
    showMessage(delta < 0 ? "これ以上左へ移動できません" : "これ以上右へ移動できません");
    return true;
  }
  draftConnectionAlignmentIndex = next;
  showMessage(`接続対応 ${next + 1}/${count}`);
  updateUi();
  return true;
}

function resetConnectionAlignment(): boolean {
  if (!draftStartConnectionTrackId || draftPoints.length === 0) return false;
  const otherCount = findTrackGroup(state, draftStartConnectionTrackId)?.trackIds.length ?? 1;
  draftConnectionAlignmentIndex = centeredConnectionCandidateIndex(draftTrackCount, otherCount);
  showMessage("接続対応を中央に戻しました");
  updateUi();
  return true;
}

function cycleConnectionCandidate(): boolean {
  if (connectionCandidates.length < 2 || draftPoints.length === 0) return false;
  connectionCandidateIndex = (connectionCandidateIndex + 1) % connectionCandidates.length;
  const next = connectionCandidates[connectionCandidateIndex];
  draftPoints[0] = { ...next.centerPoint };
  draftStartTangent = next.tangent;
  draftStartConnectionTrackId = next.trackId;
  const targetIds = findTrackGroup(state, next.trackId)?.trackIds ?? [next.trackId];
  draftConnectionAlignmentIndex = connectionCandidateIndexFromSelectedTrack(draftTrackCount, targetIds, next.trackId);
  showMessage(`接続先: ${next.trackId} (${connectionCandidateIndex + 1}/${connectionCandidates.length})`);
  updateUi();
  return true;
}

function showMessage(message: string, error = false): void {
  if (homeScreenOpen) required("#home-status").textContent = message;
  required("#message").textContent = message;
  const toast = required("#toast");
  toast.textContent = message;
  toast.classList.toggle("error", error);
  toast.classList.add("visible");
  window.setTimeout(() => toast.classList.remove("visible"), 1800);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}

let purchaseWindow:ReturnType<typeof createVehiclePurchaseWindow>|undefined;

function attachFleetPanelEvents(): void {
  document.querySelectorAll<HTMLButtonElement>("[data-fleet-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fleetUiState.leftSubTab = btn.dataset.fleetTab as typeof fleetUiState.leftSubTab;
      updateUi();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fleetUiState.formationFilter = btn.dataset.filter as typeof fleetUiState.formationFilter;
      updateUi();
    });
  });

  const createFormationBtn = document.querySelector<HTMLButtonElement>("#fleet-create-formation");
  if (createFormationBtn) {
    createFormationBtn.addEventListener("click", () => {
      const name = prompt("新規編成名を入力してください", `編成-${state.nextFormationId}`);
      if (!name) return;
      const succeeded = dispatch({ type: "fleet.formation.create", name });
      if (succeeded) {
        const created = state.fleet.formations.at(-1);
        if (created) fleetUiState.selectedFormationId = created.id;
      }
    });
  }

  document.querySelectorAll<HTMLElement>("[data-formation-id]").forEach((el) => {
    el.addEventListener("click", () => {
      fleetUiState.selectedFormationId = el.dataset.formationId || null;
      updateUi();
    });
  });

  document.querySelector("#fleet-open-purchase")?.addEventListener("click",()=>{
    pressedKeys.clear();
    purchaseWindow ??= createVehiclePurchaseWindow({getState:()=>state,dispatch,onViewStock:id=>{
      fleetUiState.selectedFormationId=id;fleetUiState.leftSubTab="formations";updateUi();
    }});
    purchaseWindow.open();
  });

  const renameBtn = document.querySelector<HTMLButtonElement>("#fleet-rename-formation-btn");
  if (renameBtn && fleetUiState.selectedFormationId) {
    renameBtn.addEventListener("click", () => {
      const formation = getRuntimeFormation(state.fleet, fleetUiState.selectedFormationId ?? "");
      if (!formation) return;
      const name = prompt("新しい編成名を入力してください", formation.name);
      if (!name) return;
      dispatch({ type: "fleet.formation.rename", formationId: formation.id, name });
    });
  }

  document.querySelectorAll<HTMLButtonElement>("[data-v-move-up]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vehicleId = btn.dataset.vMoveUp;
      if (!vehicleId || !fleetUiState.selectedFormationId) return;
      const formation = getRuntimeFormation(state.fleet, fleetUiState.selectedFormationId ?? "");
      if (!formation) return;
      const idx = formation.vehicles.findIndex((v) => v.vehicleId === vehicleId);
      if (idx > 0) dispatch({ type: "fleet.formation.vehicle.move", formationId: formation.id, vehicleId, targetIndex: idx - 1 });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-v-move-down]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vehicleId = btn.dataset.vMoveDown;
      if (!vehicleId || !fleetUiState.selectedFormationId) return;
      const formation = getRuntimeFormation(state.fleet, fleetUiState.selectedFormationId ?? "");
      if (!formation) return;
      const idx = formation.vehicles.findIndex((v) => v.vehicleId === vehicleId);
      if (idx >= 0 && idx < formation.vehicles.length - 1) dispatch({ type: "fleet.formation.vehicle.move", formationId: formation.id, vehicleId, targetIndex: idx + 1 });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-v-reverse]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vehicleId = btn.dataset.vReverse;
      if (!vehicleId || !fleetUiState.selectedFormationId) return;
      dispatch({ type: "fleet.formation.vehicle.reverse", formationId: fleetUiState.selectedFormationId, vehicleId });
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-v-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const vehicleId = btn.dataset.vRemove;
      if (!vehicleId || !fleetUiState.selectedFormationId) return;
      dispatch({ type: "fleet.formation.vehicle.remove", formationId: fleetUiState.selectedFormationId, vehicleId });
    });
  });

  const addVehicleBtn = document.querySelector<HTMLButtonElement>("#fleet-add-vehicle-btn");
  if (addVehicleBtn && fleetUiState.selectedFormationId) {
    addVehicleBtn.addEventListener("click", () => {
      const vehicleSelect = document.querySelector<HTMLSelectElement>("#fleet-add-vehicle-select");
      const posSelect = document.querySelector<HTMLSelectElement>("#fleet-add-vehicle-pos");
      const orientSelect = document.querySelector<HTMLSelectElement>("#fleet-add-vehicle-orient");
      if (!vehicleSelect || !vehicleSelect.value) return showMessage("追加する車両を選択してください", true);
      const placement = (posSelect?.value as "front" | "rear") || "rear";
      const orientation = (orientSelect?.value as Orientation) || "forward";
      dispatch({
        type: "fleet.formation.vehicle.add",
        formationId: fleetUiState.selectedFormationId!,
        vehicleId: vehicleSelect.value,
        placement,
        orientation,
      });
    });
  }

  const placeBtn = document.querySelector<HTMLButtonElement>("#fleet-place-btn");
  if (placeBtn) {
    placeBtn.addEventListener("click", () => {
      setTool("placement");
    });
  }

  const deleteFormationBtn = document.querySelector<HTMLButtonElement>("#fleet-delete-formation-btn");
  if (deleteFormationBtn && fleetUiState.selectedFormationId) {
    deleteFormationBtn.addEventListener("click", () => {
      const formationId = fleetUiState.selectedFormationId!;
      const succeeded = dispatch({ type: "fleet.formation.delete", formationId });
      if (succeeded) {
        fleetUiState.selectedFormationId = null;
      }
    });
  }

  const unplaceBtn = document.querySelector<HTMLButtonElement>("#fleet-unplace-btn");
  if (unplaceBtn && fleetUiState.selectedFormationId) {
    unplaceBtn.addEventListener("click", () => {
      dispatch({ type: "fleet.formation.unplace", formationId: fleetUiState.selectedFormationId! });
    });
  }

  document.querySelectorAll<HTMLButtonElement>("[data-dispatch-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      fleetUiState.dispatchMode = btn.dataset.dispatchMode as typeof fleetUiState.dispatchMode;
      updateUi();
    });
  });

  const dispatchExecuteBtn = document.querySelector<HTMLButtonElement>("#dispatch-execute-btn");
  if (dispatchExecuteBtn && fleetUiState.selectedFormationId) {
    dispatchExecuteBtn.addEventListener("click", () => {
      const routeSelect = document.querySelector<HTMLSelectElement>("#dispatch-route-select");
      const speedInput = document.querySelector<HTMLInputElement>("#dispatch-speed-input");
      const dwellInput = document.querySelector<HTMLInputElement>("#dispatch-dwell-input");

      if (!routeSelect || !routeSelect.value) return showMessage("運行経路を選択してください", true);
      const routeId = routeSelect.value;
      const requestedSpeedKph = Math.min(500, Math.max(1, Number(speedInput?.value) || 80));
      const dwellSeconds = Math.max(0, Number(dwellInput?.value) || 0);

      let departureTimeMs = state.clock.currentTimeMs;
      if (fleetUiState.dispatchMode === "scheduled") {
        const timeInput = document.querySelector<HTMLInputElement>("#dispatch-time-input");
        const timeText = timeInput?.value ?? "";
        fleetUiState.scheduledTimeText = timeText;
        const parsed = parseGameTimeText(timeText);
        if (parsed === null) {
          return showMessage("発車日時の形式が無効です。例: 1900/01/01 06:30", true);
        }
        if (parsed <= state.clock.currentTimeMs) {
          return showMessage("発車日時は現在時刻より未来を指定してください", true);
        }
        departureTimeMs = parsed;
      }

      dispatch({
        type: "fleet.dispatch.reserve",
        formationId: fleetUiState.selectedFormationId!,
        routeId,
        departureTimeMs,
        requestedSpeedKph,
        dwellSeconds,
      });
    });
  }

  const dispatchCancelBtn = document.querySelector<HTMLButtonElement>("#dispatch-cancel-btn");
  if (dispatchCancelBtn && fleetUiState.selectedFormationId) {
    dispatchCancelBtn.addEventListener("click", () => {
      const run = Object.values(state.operationExecutions).find(
        (r) => r.formationId === fleetUiState.selectedFormationId && r.status === "reserved"
      );
      if (run) {
        dispatch({ type: "fleet.dispatch.cancel", reservationId: run.id });
      }
    });
  }
}

let lineUiState: LineUiState = createInitialLineUiState();
let routeUiState: RouteUiState = createInitialRouteUiState();
let scheduleUiState: ScheduleUiState = createInitialScheduleUiState();
let returnToOperationAfterRouteCreate = false;
let vehicleDutyUiState: VehicleDutyUiState = createInitialVehicleDutyUiState();

function attachLinePanelEvents(): void {
  const createLineBtn = document.querySelector<HTMLButtonElement>("#line-create-open");
  if (createLineBtn) {
    createLineBtn.addEventListener("click", () => {
      lineUiState.isCreatingLine = true;
      lineUiState.editingLineId = undefined;
      updateUi();
    });
  }

  const editLineBtn = document.querySelector<HTMLButtonElement>("#line-edit-btn");
  if (editLineBtn && lineUiState.selectedLineId) {
    editLineBtn.addEventListener("click", () => {
      lineUiState.editingLineId = lineUiState.selectedLineId;
      lineUiState.isCreatingLine = false;
      updateUi();
    });
  }

  const saveSubmitBtn = document.querySelector<HTMLButtonElement>("#line-save-submit");
  if (saveSubmitBtn) {
    saveSubmitBtn.addEventListener("click", () => {
      const nameInput = document.querySelector<HTMLInputElement>("#line-name-input");
      const codeInput = document.querySelector<HTMLInputElement>("#line-code-input");
      const colorInput = document.querySelector<HTMLInputElement>("#line-color-input");
      const orderInput = document.querySelector<HTMLInputElement>("#line-order-input");
      const name = nameInput?.value ?? "";
      const code = codeInput?.value ?? "";
      const color = colorInput?.value ?? "#E65A00";
      const displayOrder = Number(orderInput?.value) || undefined;

      let succeeded = false;
      if (lineUiState.editingLineId) {
        succeeded = dispatch({ type: "line.update", payload: { id: lineUiState.editingLineId, name, code, color, displayOrder } });
      } else {
        succeeded = dispatch({ type: "line.create", payload: { name, code, color, displayOrder } });
      }

      if (succeeded) {
        lineUiState.isCreatingLine = false;
        lineUiState.editingLineId = undefined;
        if (!lineUiState.selectedLineId) {
          lineUiState.selectedLineId = Object.keys(state.lines).at(-1);
        }
        updateUi();
      }
    });
  }

  const saveCancelBtn = document.querySelector<HTMLButtonElement>("#line-save-cancel");
  if (saveCancelBtn) {
    saveCancelBtn.addEventListener("click", () => {
      lineUiState.isCreatingLine = false;
      lineUiState.editingLineId = undefined;
      updateUi();
    });
  }

  document.querySelectorAll<HTMLElement>("[data-line-id]").forEach((el) => {
    el.addEventListener("click", () => {
      lineUiState.selectedLineId = el.dataset.lineId;
      lineUiState.selectedServiceSystemId = undefined;
      lineUiState.isCreatingLine = false;
      lineUiState.editingLineId = undefined;
      lineUiState.isCreatingServiceSystem = false;
      lineUiState.editingServiceSystemId = undefined;
      updateUi();
    });
  });

  const lineDeleteBtn = document.querySelector<HTMLButtonElement>("#line-delete-btn");
  if (lineDeleteBtn && lineUiState.selectedLineId) {
    lineDeleteBtn.addEventListener("click", () => {
      const lineId = lineUiState.selectedLineId!;
      const succeeded = dispatch({ type: "line.delete", payload: { id: lineId } });
      if (succeeded) {
        lineUiState.selectedLineId = undefined;
        lineUiState.selectedServiceSystemId = undefined;
        updateUi();
      }
    });
  }

  // --- ServiceSystem Events ---
  const sysCreateBtn = document.querySelector<HTMLButtonElement>("#sys-create-open");
  if (sysCreateBtn && lineUiState.selectedLineId) {
    sysCreateBtn.addEventListener("click", () => {
      lineUiState.isCreatingServiceSystem = true;
      lineUiState.editingServiceSystemId = undefined;
      updateUi();
    });
  }

  document.querySelectorAll<HTMLButtonElement>(".sys-edit-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const sysId = btn.dataset.sysId;
      if (!sysId) return;
      lineUiState.editingServiceSystemId = sysId;
      lineUiState.isCreatingServiceSystem = false;
      updateUi();
    });
  });

  const sysSubmitBtn = document.querySelector<HTMLButtonElement>("#sys-save-submit");
  if (sysSubmitBtn && lineUiState.selectedLineId) {
    sysSubmitBtn.addEventListener("click", () => {
      const nameInput = document.querySelector<HTMLInputElement>("#sys-name-input");
      const shortInput = document.querySelector<HTMLInputElement>("#sys-shortname-input");
      const colorInput = document.querySelector<HTMLInputElement>("#sys-color-input");
      const inheritCb = document.querySelector<HTMLInputElement>("#sys-color-inherit-checkbox");
      const descInput = document.querySelector<HTMLInputElement>("#sys-desc-input");
      const orderInput = document.querySelector<HTMLInputElement>("#sys-order-input");

      const name = nameInput?.value ?? "";
      const shortName = shortInput?.value || undefined;
      const color = inheritCb?.checked ? undefined : (colorInput?.value || undefined);
      const description = descInput?.value || undefined;
      const displayOrder = Number(orderInput?.value) || undefined;

      let succeeded = false;
      if (lineUiState.editingServiceSystemId) {
        succeeded = dispatch({
          type: "serviceSystem.update",
          payload: { id: lineUiState.editingServiceSystemId, name, shortName, color, description, displayOrder, lineIds: [...document.querySelectorAll<HTMLInputElement>(".sys-line-checkbox:checked")].map(el => el.value) },
        });
      } else {
        succeeded = dispatch({
          type: "serviceSystem.create",
          payload: { lineIds: [...document.querySelectorAll<HTMLInputElement>(".sys-line-checkbox:checked")].map(el => el.value), name, shortName, color, description, displayOrder },
        });
      }

      if (succeeded) {
        lineUiState.isCreatingServiceSystem = false;
        lineUiState.editingServiceSystemId = undefined;
        updateUi();
      }
    });
  }

  const sysCancelBtn = document.querySelector<HTMLButtonElement>("#sys-save-cancel");
  if (sysCancelBtn) {
    sysCancelBtn.addEventListener("click", () => {
      lineUiState.isCreatingServiceSystem = false;
      lineUiState.editingServiceSystemId = undefined;
      updateUi();
    });
  }

  document.querySelectorAll<HTMLButtonElement>(".sys-delete-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const sysId = btn.dataset.sysId;
      if (sysId) {
        const succeeded = dispatch({ type: "serviceSystem.delete", payload: { id: sysId } });
        if (succeeded && lineUiState.selectedServiceSystemId === sysId) {
          lineUiState.selectedServiceSystemId = undefined;
          updateUi();
        }
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".sys-create-op-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lineId = btn.dataset.lineId;
      const serviceSystemId = btn.dataset.sysId;
      if (lineId) {
        appMode = "schedule";
        scheduleUiState.isCreatingOperation = true;
        scheduleUiState.editingOperationId = undefined;
        scheduleUiState.draftName = "";
        scheduleUiState.draftOpNumber = "";
        scheduleUiState.draftCalendar = { weekdays: [1, 2, 3, 4, 5] };
        scheduleUiState.draftRouteId = undefined;
        scheduleUiState.draftStopTimes = undefined;
        scheduleUiState.draftServiceSystemId = serviceSystemId ?? "";
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".sys-assign-op-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const lineId = btn.dataset.lineId;
      const sysId = btn.dataset.sysId;
      const sel = document.querySelector<HTMLSelectElement>(`.sys-assign-op-select[data-sys-id="${sysId}"]`);
      const opId = sel?.value;
      if (lineId && sysId && opId) {
        dispatch({
          type: "operation.update",
          payload: { id: opId, serviceSystemId: sysId },
        });
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".line-unassign-op-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const opId = btn.dataset.opId;
      const lineId = btn.dataset.lineId;
      if (opId && lineId) {
        dispatch({
          type: "operation.update",
          payload: { id: opId, serviceSystemId: null },
        });
      }
    });
  });
}

function attachRoutePanelEvents(): void {
  const createRouteBtn = document.querySelector<HTMLButtonElement>("#route-create-open");
  if (createRouteBtn) {
    createRouteBtn.addEventListener("click", () => {
      routeUiState.isCreatingRoute = true;
      routeUiState.editingRouteId = undefined;
      routeUiState.draftName = "";
      routeUiState.draftNameIsAuto = true;
      routeUiState.draftDirectionName = "下り";
      // 停車地点は空から始める。地図のクリックか一覧から足す。
      // 先頭2駅を仮に入れると、実地図では車両基地などが入って毎回消す手間になる。
      routeUiState.draftStops = [];
      updateUi();
    });
  }

  document.querySelectorAll<HTMLElement>("[data-route-id]").forEach((el) => {
    el.addEventListener("click", () => {
      routeUiState.selectedRouteId = el.dataset.operationId;
      routeUiState.isCreatingRoute = false;
      routeUiState.editingRouteId = undefined;
      updateUi();
    });
  });

  const editRouteBtn = document.querySelector<HTMLButtonElement>("#route-edit-btn");
  if (editRouteBtn && routeUiState.selectedRouteId) {
    editRouteBtn.addEventListener("click", () => {
      const source = state.operations[routeUiState.selectedRouteId!];
      const r = { ...source, stops: source.stops.map(stop => resolveStop(state, stop)) };
      if (!r) return;
      routeUiState.editingRouteId = r.id;
      routeUiState.isCreatingRoute = false;
      routeUiState.draftName = r.name;
      routeUiState.draftNameIsAuto = false;
      routeUiState.draftDirectionName = r.directionName;
      routeUiState.draftStops = r.stops.map((s) => ({
        id: s.id,
        stationId: s.stationId,
        trackId: s.trackId,
        sectionId: s.sectionId,
        commercialType: s.commercialType,
        dwellSeconds: s.dwellSeconds,
        arrivalTime: s.arrivalTime, departureTime: s.departureTime, dayOffset: s.dayOffset,
      }));
      updateUi();
    });
  }

  const duplicateRevBtn = document.querySelector<HTMLButtonElement>("#route-duplicate-rev-btn");
  if (duplicateRevBtn && routeUiState.selectedRouteId) {
    duplicateRevBtn.addEventListener("click", () => {
      const sourceRouteId = routeUiState.selectedRouteId!;
      const succeeded = dispatch({
        type: "route.duplicateReverse",
        payload: { sourceRouteId },
      });
      if (succeeded) {
        routeUiState.selectedRouteId = Object.keys(state.operations).at(-1);
        updateUi();
      }
    });
  }

  const routeDeleteBtn = document.querySelector<HTMLButtonElement>("#route-delete-btn");
  if (routeDeleteBtn && routeUiState.selectedRouteId) {
    routeDeleteBtn.addEventListener("click", () => {
      const routeId = routeUiState.selectedRouteId!;
      const succeeded = dispatch({ type: "route.delete", payload: { id: routeId } });
      if (succeeded) {
        routeUiState.selectedRouteId = undefined;
        updateUi();
      }
    });
  }

  const addStationBtn = document.querySelector<HTMLButtonElement>("#route-station-add-btn");
  if (addStationBtn) {
    addStationBtn.addEventListener("click", () => {
      const select = document.querySelector<HTMLSelectElement>("#route-station-add-select");
      const stationId = select?.value;
      if (!stationId) return;
      const station = state.stations.find((s) => s.id === stationId);
      if (station && station.sections.length) appendRouteStop(station);
      else routeUiState.draftStops.push({ stationId, trackId: "", commercialType: "stop", dwellSeconds: 30 });
      refreshAutoOperationName();
      updateUi();
    });
  }

  document.querySelectorAll<HTMLButtonElement>(".route-stop-up").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      if (idx > 0) {
        const item = routeUiState.draftStops.splice(idx, 1)[0];
        routeUiState.draftStops.splice(idx - 1, 0, item);
        refreshAutoOperationName();
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".route-stop-down").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      if (idx < routeUiState.draftStops.length - 1) {
        const item = routeUiState.draftStops.splice(idx, 1)[0];
        routeUiState.draftStops.splice(idx + 1, 0, item);
        refreshAutoOperationName();
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".route-stop-remove").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      routeUiState.draftStops.splice(idx, 1);
      refreshAutoOperationName();
      updateUi();
    });
  });

  document.querySelectorAll<HTMLSelectElement>(".route-stop-track-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      const idx = Number(sel.dataset.index);
      if (routeUiState.draftStops[idx]) {
        routeUiState.draftStops[idx].trackId = sel.value;
        const station = state.stations.find((s) => s.id === routeUiState.draftStops[idx].stationId);
        const section = station?.sections.find((item) => item.trackId === sel.value);
        routeUiState.draftStops[idx].sectionId = section?.id;
      }
    });
  });

  document.querySelectorAll<HTMLSelectElement>(".route-stop-comm-select").forEach((sel) => {
    sel.addEventListener("change", () => {
      const idx = Number(sel.dataset.index);
      if (routeUiState.draftStops[idx]) {
        routeUiState.draftStops[idx].commercialType = sel.value as any;
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLInputElement>(".route-stop-dwell-input").forEach((inp) => {
    inp.addEventListener("change", () => {
      const idx = Number(inp.dataset.index);
      if (routeUiState.draftStops[idx]) {
        routeUiState.draftStops[idx].dwellSeconds = Number(inp.value) || 0;
      }
    });
  });

  document.querySelectorAll<HTMLInputElement>(".route-stop-arr, .route-stop-dep, .route-stop-day").forEach(inp => {
    inp.addEventListener("change", () => {
      const stop = routeUiState.draftStops[Number(inp.dataset.index)];
      if (!stop) return;
      if (inp.classList.contains("route-stop-arr")) stop.arrivalTime = inp.value || undefined;
      if (inp.classList.contains("route-stop-dep")) stop.departureTime = inp.value || undefined;
      if (inp.classList.contains("route-stop-day")) stop.dayOffset = Number(inp.value);
    });
  });
  const nameField = document.querySelector<HTMLInputElement>("#route-name-input");
  if (nameField) {
    nameField.addEventListener("input", () => {
      routeUiState.draftName = nameField.value;
      // 手で直した名前は以後上書きしない。空に戻したら仮入力へ戻す。
      routeUiState.draftNameIsAuto = nameField.value.trim() === "";
      if (routeUiState.draftNameIsAuto) refreshAutoOperationName();
    });
  }
  const directionField = document.querySelector<HTMLInputElement>("#route-dir-input");
  if (directionField) directionField.addEventListener("input", () => { routeUiState.draftDirectionName = directionField.value; });
  const saveRouteSubmit = document.querySelector<HTMLButtonElement>("#route-save-submit");
  if (saveRouteSubmit) {
    saveRouteSubmit.addEventListener("click", () => {
      const nameInput = document.querySelector<HTMLInputElement>("#route-name-input");
      const dirInput = document.querySelector<HTMLInputElement>("#route-dir-input");
      // 空のまま保存したら仮の名前（始発-終着）を使う。
      const name = nameInput?.value.trim() || autoOperationName(state, routeUiState.draftStops, routeUiState.editingRouteId);
      const directionName = dirInput?.value || "下り";

      const formattedStops = routeUiState.draftStops.map((st) => ({
        id: st.id,
        stationId: st.stationId,
        trackId: st.trackId,
        sectionId: st.sectionId,
        commercialType: st.commercialType || "stop",
        dwellSeconds: st.dwellSeconds,
        arrivalTime: st.arrivalTime, departureTime: st.departureTime, dayOffset: st.dayOffset,
      }));

      let succeeded = false;
      if (routeUiState.editingRouteId) {
        succeeded = dispatch({
          type: "route.update",
          payload: {
            id: routeUiState.editingRouteId,
            name,
            directionName,
            stops: formattedStops,
          },
        });
      } else {
        succeeded = dispatch({
          type: "route.create",
          payload: {
            name,
            directionName,
            stops: formattedStops,
          },
        });
      }

      if (succeeded) {
        routeUiState.isCreatingRoute = false;
        routeUiState.selectedRouteId = routeUiState.editingRouteId ?? Object.keys(state.operations).at(-1);
        routeUiState.editingRouteId = undefined;
        if (returnToOperationAfterRouteCreate && scheduleUiState.editingOperationId && routeUiState.selectedRouteId) {
          scheduleUiState.draftRouteId = routeUiState.selectedRouteId;
          scheduleUiState.draftStopTimes = state.operations[routeUiState.selectedRouteId].stops.map(st => ({ ...st, routeStopId: st.id, dayOffset: st.dayOffset ?? 0 }));
          returnToOperationAfterRouteCreate = false;
          setMode("schedule");
          return;
        }
        updateUi();
      }
    });
  }

  const saveRouteCancel = document.querySelector<HTMLButtonElement>("#route-save-cancel");
  if (saveRouteCancel) {
    saveRouteCancel.addEventListener("click", () => {
      routeUiState.isCreatingRoute = false;
      routeUiState.editingRouteId = undefined;
      updateUi();
    });
  }
}

function openOperationGeometry(operationId: string): void {
  const op = state.operations[operationId];
  returnToOperationAfterRouteCreate = true;
  appMode = "route";
  routeUiState.isCreatingRoute = false;
  routeUiState.editingRouteId = operationId;
  routeUiState.selectedRouteId = operationId;
  routeUiState.draftName = op.name;
  routeUiState.draftDirectionName = op.directionName;
  routeUiState.draftStops = op.stops.map(st => ({ ...resolveStop(state, st) }));
}

function attachSchedulePanelEvents(): void {
  const routeShortcutBtns = document.querySelectorAll<HTMLButtonElement>("#op-create-route-shortcut");
  routeShortcutBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!scheduleUiState.editingOperationId) {
        showMessage("先に経路未設定の運行を保存してください", true);
        return;
      }
      openOperationGeometry(scheduleUiState.editingOperationId);
      updateUi();
    });
  });

  const createOpBtn = document.querySelector<HTMLButtonElement>("#op-create-open");
  if (createOpBtn) {
    createOpBtn.addEventListener("click", () => {
      scheduleUiState.isCreatingOperation = true;
      scheduleUiState.editingOperationId = undefined;
      scheduleUiState.draftName = "";
      scheduleUiState.draftOpNumber = "";
      scheduleUiState.draftCalendar = { weekdays: [1, 2, 3, 4, 5] };
      scheduleUiState.draftRouteId = undefined;
      scheduleUiState.draftStopTimes = undefined;
      scheduleUiState.draftServiceSystemId = "";
      updateUi();
    });
  }

  const operationRouteSelect = document.querySelector<HTMLSelectElement>("#op-route-select");
  if (operationRouteSelect) {
    operationRouteSelect.addEventListener("change", () => {
      scheduleUiState.draftRouteId = operationRouteSelect.value || undefined;
      scheduleUiState.draftStopTimes = undefined;
      updateUi();
    });
  }

  document.querySelectorAll<HTMLElement>("[data-operation-id]").forEach((el) => {
    el.addEventListener("click", () => {
      scheduleUiState.selectedOperationId = el.dataset.operationId;
      scheduleUiState.isCreatingOperation = false;
      scheduleUiState.editingOperationId = undefined;
      updateUi();
    });
  });

  const editOpBtn = document.querySelector<HTMLButtonElement>("#op-edit-btn");
  if (editOpBtn && scheduleUiState.selectedOperationId) {
    editOpBtn.addEventListener("click", () => {
      const op = state.operations[scheduleUiState.selectedOperationId!];
      if (!op) return;
      scheduleUiState.editingOperationId = op.id;
      scheduleUiState.isCreatingOperation = false;
      scheduleUiState.draftName = op.name;
      scheduleUiState.draftOpNumber = op.operationNumber;
      scheduleUiState.draftRouteId = op.id;
      scheduleUiState.draftCalendar = { ...op.calendar };
      scheduleUiState.draftStopTimes = op.stops.map((st) => ({ ...st, routeStopId: st.id, dayOffset: st.dayOffset ?? 0 }));
      scheduleUiState.draftServiceSystemId = op.serviceSystemId ?? "";
      updateUi();
    });
  }

  const addOperationRouteBtn = document.querySelector<HTMLButtonElement>("#op-add-route-btn");
  if (addOperationRouteBtn && scheduleUiState.selectedOperationId) {
    addOperationRouteBtn.addEventListener("click", () => {
      const op = state.operations[scheduleUiState.selectedOperationId!];
      if (!op) return;
      scheduleUiState.editingOperationId = op.id;
      scheduleUiState.draftName = op.name;
      scheduleUiState.draftOpNumber = op.operationNumber;
      scheduleUiState.draftCalendar = { ...op.calendar };
      scheduleUiState.draftServiceSystemId = op.serviceSystemId ?? "";
      openOperationGeometry(op.id);
      updateUi();
    });
  }

  const duplicateOpBtn = document.querySelector<HTMLButtonElement>("#op-duplicate-btn");
  if (duplicateOpBtn && scheduleUiState.selectedOperationId) {
    duplicateOpBtn.addEventListener("click", () => {
      const sourceOpId = scheduleUiState.selectedOperationId!;
      const shiftMinStr = prompt("シフトする時間（分）を入力してください（例: 10, -5）", "10");
      if (shiftMinStr === null) return;
      const shiftMinutes = Number(shiftMinStr) || 0;
      const succeeded = dispatch({
        type: "operation.duplicate",
        payload: { sourceOperationId: sourceOpId, timeShiftMinutes: shiftMinutes },
      });
      if (succeeded) {
        scheduleUiState.selectedOperationId = Object.keys(state.operations).at(-1);
        updateUi();
      }
    });
  }

  const deleteOpBtn = document.querySelector<HTMLButtonElement>("#op-delete-btn");
  if (deleteOpBtn && scheduleUiState.selectedOperationId) {
    deleteOpBtn.addEventListener("click", () => {
      const opId = scheduleUiState.selectedOperationId!;
      const succeeded = dispatch({ type: "operation.delete", payload: { id: opId } });
      if (succeeded) {
        scheduleUiState.selectedOperationId = undefined;
        updateUi();
      }
    });
  }

  const markReviewedBtn = document.querySelector<HTMLButtonElement>("#op-mark-reviewed-btn");
  if (markReviewedBtn && scheduleUiState.selectedOperationId) {
    markReviewedBtn.addEventListener("click", () => {
      const opId = scheduleUiState.selectedOperationId!;
      dispatch({ type: "operation.update", payload: { id: opId, markReviewed: true } });
    });
  }

  // Weekday checkboxes and presets
  document.querySelectorAll<HTMLInputElement>(".op-weekday-checkbox").forEach((cb) => {
    cb.addEventListener("change", () => {
      const day = Number(cb.dataset.day);
      if (!scheduleUiState.draftCalendar) scheduleUiState.draftCalendar = { weekdays: [] };
      if (cb.checked) {
        if (!scheduleUiState.draftCalendar.weekdays.includes(day)) scheduleUiState.draftCalendar.weekdays.push(day);
      } else {
        scheduleUiState.draftCalendar.weekdays = scheduleUiState.draftCalendar.weekdays.filter((d) => d !== day);
      }
    });
  });

  const calAllBtn = document.querySelector<HTMLButtonElement>("#op-cal-all");
  if (calAllBtn) {
    calAllBtn.addEventListener("click", () => {
      scheduleUiState.draftCalendar = { weekdays: [0, 1, 2, 3, 4, 5, 6] };
      updateUi();
    });
  }
  const calWkBtn = document.querySelector<HTMLButtonElement>("#op-cal-weekday");
  if (calWkBtn) {
    calWkBtn.addEventListener("click", () => {
      scheduleUiState.draftCalendar = { weekdays: [1, 2, 3, 4, 5] };
      updateUi();
    });
  }
  const calWkendBtn = document.querySelector<HTMLButtonElement>("#op-cal-weekend");
  if (calWkendBtn) {
    calWkendBtn.addEventListener("click", () => {
      scheduleUiState.draftCalendar = { weekdays: [0, 6] };
      updateUi();
    });
  }

  const systemSelect = document.querySelector<HTMLSelectElement>('#op-system-select');
  systemSelect?.addEventListener('change', () => { scheduleUiState.draftServiceSystemId = systemSelect.value; });
  const detailSystem = document.querySelector<HTMLSelectElement>('#op-detail-system-select');
  detailSystem?.addEventListener('change', () => {
    if (detailSystem.dataset.opId) dispatch({ type: 'operation.update', payload: { id: detailSystem.dataset.opId, serviceSystemId: detailSystem.value || null } });
  });

  const saveOpSubmit = document.querySelector<HTMLButtonElement>("#op-save-submit");
  if (saveOpSubmit) {
    saveOpSubmit.addEventListener("click", () => {
      const nameInput = document.querySelector<HTMLInputElement>("#op-name-input");
      const numInput = document.querySelector<HTMLInputElement>("#op-number-input");
      const routeSelect = document.querySelector<HTMLSelectElement>("#op-route-select");

      const name = nameInput?.value || "";
      const operationNumber = numInput?.value || undefined;
      const routeId = routeSelect?.value || scheduleUiState.draftRouteId || "";
      const route = routeId ? state.operations[routeId] : undefined;

      const stops = (route?.stops || []).map((st, idx) => {
        const arrInp = document.querySelector<HTMLInputElement>(`.op-arr-input[data-index="${idx}"]`);
        const depInp = document.querySelector<HTMLInputElement>(`.op-dep-input[data-index="${idx}"]`);
        const dayInp = document.querySelector<HTMLInputElement>(`.op-dayoffset-input[data-index="${idx}"]`);

        return {
          id: st.id,
          sectionId: st.sectionId,
          commercialType: st.commercialType,
          dwellSeconds: st.dwellSeconds,
          arrivalTime: arrInp?.value || undefined,
          departureTime: depInp?.value || undefined,
          dayOffset: Number(dayInp?.value) || 0,
        };
      });

      const serviceSystemId = document.querySelector<HTMLSelectElement>('#op-system-select')?.value ?? scheduleUiState.draftServiceSystemId ?? '';

      let succeeded = false;
      if (scheduleUiState.editingOperationId) {
        succeeded = dispatch({
          type: "operation.update",
          payload: {
            id: scheduleUiState.editingOperationId,
            name,
            operationNumber,
            calendar: scheduleUiState.draftCalendar || { weekdays: [1, 2, 3, 4, 5] },
            stops,
            directionName: route?.directionName,
            serviceSystemId: serviceSystemId || null,
          },
        });
      } else {
        succeeded = dispatch({
          type: "operation.create",
          payload: {
            name,
            operationNumber,
            calendar: scheduleUiState.draftCalendar || { weekdays: [1, 2, 3, 4, 5] },
            stops,
            directionName: route?.directionName,
            serviceSystemId: serviceSystemId || null,
          },
        });
      }

      if (succeeded) {
        scheduleUiState.isCreatingOperation = false;
        scheduleUiState.selectedOperationId = scheduleUiState.editingOperationId ?? Object.keys(state.operations).at(-1);
        scheduleUiState.editingOperationId = undefined;
        updateUi();
      }
    });
  }

  const saveOpCancel = document.querySelector<HTMLButtonElement>("#op-save-cancel");
  if (saveOpCancel) {
    saveOpCancel.addEventListener("click", () => {
      scheduleUiState.isCreatingOperation = false;
      scheduleUiState.editingOperationId = undefined;
      updateUi();
    });
  }
}

function attachVehicleDutyPanelEvents(): void {
  const createDutyBtn = document.querySelector<HTMLButtonElement>("#duty-create-open");
  if (createDutyBtn) {
    createDutyBtn.addEventListener("click", () => {
      vehicleDutyUiState.isCreatingDuty = true;
      vehicleDutyUiState.editingDutyId = undefined;
      vehicleDutyUiState.draftName = "";
      vehicleDutyUiState.draftFormationId = undefined;
      vehicleDutyUiState.draftAssignments = [];
      updateUi();
    });
  }

  document.querySelectorAll<HTMLElement>("[data-duty-id]").forEach((el) => {
    el.addEventListener("click", () => {
      vehicleDutyUiState.selectedDutyId = el.dataset.dutyId;
      vehicleDutyUiState.isCreatingDuty = false;
      vehicleDutyUiState.editingDutyId = undefined;
      updateUi();
    });
  });

  const editDutyBtn = document.querySelector<HTMLButtonElement>("#duty-edit-btn");
  if (editDutyBtn && vehicleDutyUiState.selectedDutyId) {
    editDutyBtn.addEventListener("click", () => {
      const d = state.vehicleDuties[vehicleDutyUiState.selectedDutyId!];
      if (!d) return;
      vehicleDutyUiState.editingDutyId = d.id;
      vehicleDutyUiState.isCreatingDuty = false;
      vehicleDutyUiState.draftName = d.name;
      vehicleDutyUiState.draftFormationId = d.defaultFormationId;
      vehicleDutyUiState.draftAssignments = d.assignments.map((a) => ({ ...a }));
      updateUi();
    });
  }

  const deleteDutyBtn = document.querySelector<HTMLButtonElement>("#duty-delete-btn");
  if (deleteDutyBtn && vehicleDutyUiState.selectedDutyId) {
    deleteDutyBtn.addEventListener("click", () => {
      const dutyId = vehicleDutyUiState.selectedDutyId!;
      const succeeded = dispatch({ type: "vehicleDuty.delete", payload: { id: dutyId } });
      if (succeeded) {
        vehicleDutyUiState.selectedDutyId = undefined;
        updateUi();
      }
    });
  }

  const addOpBtn = document.querySelector<HTMLButtonElement>("#duty-op-add-btn");
  if (addOpBtn) {
    addOpBtn.addEventListener("click", () => {
      const select = document.querySelector<HTMLSelectElement>("#duty-op-add-select");
      const operationId = select?.value;
      if (!operationId) return;
      const seq = vehicleDutyUiState.draftAssignments.length + 1;
      const prev = vehicleDutyUiState.draftAssignments.at(-1);
      vehicleDutyUiState.draftAssignments.push({
        sequence: seq,
        operationId,
        serviceDayOffset: prev?.serviceDayOffset ?? 0,
      });
      updateUi();
    });
  }

  document.querySelectorAll<HTMLButtonElement>(".duty-assign-up").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      if (idx > 0) {
        const item = vehicleDutyUiState.draftAssignments.splice(idx, 1)[0];
        vehicleDutyUiState.draftAssignments.splice(idx - 1, 0, item);
        vehicleDutyUiState.draftAssignments.forEach((a, i) => (a.sequence = i + 1));
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".duty-assign-down").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      if (idx < vehicleDutyUiState.draftAssignments.length - 1) {
        const item = vehicleDutyUiState.draftAssignments.splice(idx, 1)[0];
        vehicleDutyUiState.draftAssignments.splice(idx + 1, 0, item);
        vehicleDutyUiState.draftAssignments.forEach((a, i) => (a.sequence = i + 1));
        updateUi();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>(".duty-assign-remove").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.index);
      vehicleDutyUiState.draftAssignments.splice(idx, 1);
      vehicleDutyUiState.draftAssignments.forEach((a, i) => (a.sequence = i + 1));
      updateUi();
    });
  });

  document.querySelectorAll<HTMLInputElement>(".duty-service-day-input").forEach((inp) => {
    inp.addEventListener("change", () => {
      const idx = Number(inp.dataset.index);
      if (vehicleDutyUiState.draftAssignments[idx]) {
        vehicleDutyUiState.draftAssignments[idx].serviceDayOffset = Number(inp.value) || 0;
      }
    });
  });

  const replaceSubmitBtn = document.querySelector<HTMLButtonElement>("#duty-replace-submit-btn");
  if (replaceSubmitBtn && vehicleDutyUiState.selectedDutyId) {
    replaceSubmitBtn.addEventListener("click", () => {
      const dateInp = document.querySelector<HTMLInputElement>("#duty-date-input");
      const formSel = document.querySelector<HTMLSelectElement>("#duty-replace-formation-select");
      const serviceDate = dateInp?.value;
      const formationId = formSel?.value || undefined;
      if (!serviceDate) return showMessage("日付を指定してください", true);

      dispatch({
        type: "vehicleDutyExecution.replaceFormation",
        payload: {
          vehicleDutyId: vehicleDutyUiState.selectedDutyId!,
          serviceDate,
          formationId,
        },
      });
    });
  }

  const saveDutySubmit = document.querySelector<HTMLButtonElement>("#duty-save-submit");
  if (saveDutySubmit) {
    saveDutySubmit.addEventListener("click", () => {
      const nameInput = document.querySelector<HTMLInputElement>("#duty-name-input");
      const formSel = document.querySelector<HTMLSelectElement>("#duty-formation-select");
      const name = nameInput?.value || "";
      const defaultFormationId = formSel?.value || undefined;

      let succeeded = false;
      if (vehicleDutyUiState.editingDutyId) {
        succeeded = dispatch({
          type: "vehicleDuty.update",
          payload: {
            id: vehicleDutyUiState.editingDutyId,
            name,
            defaultFormationId,
            assignments: vehicleDutyUiState.draftAssignments,
          },
        });
      } else {
        succeeded = dispatch({
          type: "vehicleDuty.create",
          payload: {
            name,
            defaultFormationId,
            assignments: vehicleDutyUiState.draftAssignments,
          },
        });
      }

      if (succeeded) {
        vehicleDutyUiState.isCreatingDuty = false;
        vehicleDutyUiState.editingDutyId = undefined;
        vehicleDutyUiState.selectedDutyId = Object.keys(state.vehicleDuties).at(-1);
        updateUi();
      }
    });
  }

  const saveDutyCancel = document.querySelector<HTMLButtonElement>("#duty-save-cancel");
  if (saveDutyCancel) {
    saveDutyCancel.addEventListener("click", () => {
      vehicleDutyUiState.isCreatingDuty = false;
      vehicleDutyUiState.editingDutyId = undefined;
      updateUi();
    });
  }
}

function focusStationComplex(complexId: string | null, placeId?: string, keepCamera = false): void {
  selectedStationComplexId = complexId; selectedPlaceId = placeId ?? null;
  // 施設一覧へ戻る場合は選択だけ解除し、カメラは動かさない。
  if (!complexId) { selectedStationIds.clear(); selectedTrackIds.clear(); selectedStationId = null; updateUi(); return; }
  const place = findPlace(state, placeId ?? null);
  const special = state.specialFacilities.find((f) => f.id === placeId);
  selectedStationIds.clear(); selectedTrackIds.clear(); selectedStationId = place?.station?.id ?? null;
  if (selectedStationId) selectedStationIds.add(selectedStationId);
  // 地図で選んだだけで視点を動かさない。移動は一覧・「構内全体を見る」から行う。
  if (keepCamera) { updateUi(); return; }
  if (special) camera = { ...camera, ...special.position };
  else fitCameraToAreaPoints([...placeRangePoints(state, place ? place.sections : complexRanges(state, complexId)), ...(!place ? state.specialFacilities.filter((f) => f.complexId === complexId).map((f) => f.position) : [])]);
  updateUi();
}
// 施設一覧から停車場を選ぶ。グループ選択は解除し、所有区間へ視点を合わせる。
function focusPlace(placeId: string): void {
  const special = state.specialFacilities.find((f) => f.id === placeId);
  if (special) {
    selectedStationComplexId = null; selectedPlaceId = placeId; selectedStationId = null;
    selectedTrackIds.clear(); selectedStationIds.clear();
    camera = { ...camera, ...special.position }; updateUi(); return;
  }
  const place = findPlace(state, placeId);
  if (!place) return;
  selectedStationComplexId = null; selectedPlaceId = placeId;
  selectedTrackIds.clear(); selectedStationIds.clear();
  selectedStationId = place.station?.id ?? null;
  if (selectedStationId) selectedStationIds.add(selectedStationId);
  const points = placeRangePoints(state, place.sections);
  if (points.length) fitCameraToAreaPoints(points);
  else if (place.station) camera = { ...camera, x: place.station.position.x, y: place.station.position.y };
  showMessage(`${place.name}を選択しました`);
  // 建設タブで停車場を選んだ状態は、そのまま駅を編集している状態にする。
  if (appMode === "construction" && selectedStationId) { setTool("station-edit"); return; }
  updateUi();
}
// 個別の停車場の選択から一覧へ戻る。検索語と区分は残し、視点も動かさない。
function leaveFacilitySelection(): void {
  selectedStationComplexId = null; selectedPlaceId = null; selectedStationId = null;
  selectedStationIds.clear(); selectedTrackIds.clear();
  showMessage("選択を解除しました");
  updateUi();
}
function fitCameraToAreaPoints(points: Point[]): void {
  if (!points.length) return;
  const minX=Math.min(...points.map((p)=>p.x)),maxX=Math.max(...points.map((p)=>p.x)),minY=Math.min(...points.map((p)=>p.y)),maxY=Math.max(...points.map((p)=>p.y));
  const panelWidth = 0;
  const zoom=Math.min(3,Math.max(.05,Math.min((canvas.width-panelWidth-40)/(maxX-minX+60),(canvas.height-100)/(maxY-minY+60))));
  camera={x:(minX+maxX)/2-panelWidth/2/zoom,y:(minY+maxY)/2,zoom,rotation:0};
}
// 停車場・グループの編集。編集後の選択を、結果の実体へ合わせ直す。
function dispatchStationPlace(command: MapCommand): void {
  const previousStationId=selectedStationId,previousTrackIds=[...selectedTrackIds],previousComplexId=selectedStationComplexId;
  if (!dispatch(command)) return;
  if (command.type === "stationComplex.create") { focusStationComplex(state.stationComplexes.at(-1)!.id);selectedStationId=previousStationId;if(previousStationId)selectedStationIds.add(previousStationId);for(const id of previousTrackIds)selectedTrackIds.add(id);updateUi(); return; }
  if (command.type === "station.register") { const station=state.stations.at(-1)!;focusStationComplex(station.complexId ?? previousComplexId ?? null,station.id); return; }
  if (command.type === "station.split") { const station=state.stations.at(-command.parts.length)!;focusStationComplex(station.complexId ?? previousComplexId ?? null,station.id); return; }
  if (command.type === "specialFacility.create") { focusPlace(state.specialFacilities.at(-1)!.id); return; }
  if (command.type === "specialFacility.update") { focusPlace(command.facilityId); return; }
  if (command.type === "station.delete" || command.type === "specialFacility.delete") { selectedPlaceId=null;selectedStationId=null;selectedStationIds.clear();updateUi(); return; }
  // 役割・名称・所属の変更は選択をそのまま保つ。所属が変わればグループ側の選択も合わせる。
  const place=findPlace(state,selectedPlaceId);
  if (place && previousComplexId && place.complexId !== previousComplexId) selectedStationComplexId=place.complexId ?? null;
  updateUi();
}

// 20 m車を前提にした表示用の目安。車両データから計算した値ではない。
const FORMATION_GUIDES: { label: string; lengthM: number }[] = [{ label: "10両 200 m", lengthM: 200 }, { label: "6両 120 m", lengthM: 120 }, { label: "4両 80 m", lengthM: 80 }];

function stationDetailHtml(station: Station): string {
  const lengths = station.sections.map((section) => section.endM - section.startM);
  const group = state.stationComplexes.find((g) => g.id === station.complexId);
  const spans = usableSpans(state, station);
  const rows = station.sections
    .map((section) => {
      const usable = spans.filter((span) => span.sectionId === section.id).reduce((sum, span) => sum + (span.endM - span.startM), 0);
      return `<tr><td>${escapeHtml(section.trackId.replace("track-", ""))}</td><td>${(section.endM - section.startM).toFixed(1)} m</td><td>${usable.toFixed(1)} m</td></tr>`;
    })
    .join("");
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const usableTotal = spans.reduce((sum, span) => sum + (span.endM - span.startM), 0);
  const fits = FORMATION_GUIDES.map((guide) => `${guide.label} ${lengths.filter((l) => l >= guide.lengthM).length}/${lengths.length}線`).join(" · ");
  return `<strong>${escapeHtml(station.name)}</strong>`
    + `<span>停車場 · ${placeRoleLabel(station.role)} · ${station.id.replace("station-", "番号 ")} · 停車区間 ${station.sections.length}本</span>`
    + (station.unresolvedReason ? `<span>ホーム未確定：${escapeHtml(station.unresolvedReason)}</span>` : "")
    + (rows ? `<table class="detail-table"><thead><tr><th>線路</th><th>停車区間</th><th>止められる</th></tr></thead><tbody>${rows}</tbody></table>` : "<span>停車区間がありません</span>")
    + (lengths.length ? `<span>最長 ${Math.max(...lengths).toFixed(1)} m / 最短 ${Math.min(...lengths).toFixed(1)} m</span><span>${fits}</span><small>編成長は20 m車を前提にした表示上の目安で、車両データの計算ではない。</small>` : "")
    + `<span>${new Set(station.sections.map((section) => section.trackId)).size}線 · 計${total.toFixed(1)} m · 止められる計${usableTotal.toFixed(1)} m</span>`
    + `<span>所属：${group ? escapeHtml(group.name) : "グループ外"}</span>`
    + `<small>停車区間は保存される宣言、「止められる」は分岐支障と他停車場を除いた算出値。</small>`;
}

// 役割・所属・分割の編集は左パネルの停車場欄にある。右は案内だけ出す。
function renderStationManagement(station: Station | null): void {
  const root = required<HTMLElement>("#station-management");
  root.hidden = appMode !== "facility" || !station;
  if (root.hidden || !station) return;
  const signature = JSON.stringify([station.id, station.role, station.complexId]);
  if (root.dataset.signature === signature) return;
  root.dataset.signature = signature;
  root.innerHTML = `<p class="eyebrow">停車場の管理</p><small>役割・所属グループ・分割・撤去は左の「${escapeHtml(station.name)}」欄で変更する。</small>`;
}

function stationComplexDetailHtml(group: StationComplex): string {
  const stations = state.stations.filter((s) => s.complexId === group.id);
  const facilities = state.specialFacilities.filter((f) => f.complexId === group.id);
  const tracks = new Set(complexRanges(state, group.id).map((r) => r.trackId));
  const sections = stations.flatMap((s) => s.sections);
  const lengths = sections.map((section) => section.endM - section.startM);
  const bounds = stationComplexBounds(state, group.id);
  const roles = [...new Set(stations.map((s) => s.role))]
    .map((role) => `${placeRoleLabel(role)} ${stations.filter((s) => s.role === role).length}`)
    .join(" · ");
  return `<strong>${escapeHtml(group.name)}</strong>`
    + `<span>駅グループ · ${group.id.replace("complex-", "")}</span>`
    + `<span>停車場 ${stations.length} · 特殊施設 ${facilities.length} · ${tracks.size}線 · 停車区間 ${sections.length}本</span>`
    + `<span>${roles || "所属する停車場なし"}</span>`
    + (lengths.length ? `<span>最長の停止可能長 ${Math.max(...lengths).toFixed(1)} m</span>` : "<span>停止可能区間なし</span>")
    + (bounds ? `<span>構内の広がり 約${bounds.spanM.toFixed(0)} m</span>` : "")
    + `<small>停止可能長は分岐支障を除いた区間。所有区間の長さそのものではない。</small>`;
}

function updateUi(): void {
  required<HTMLElement>(".operation-title").hidden = appMode === "facility";
  required<HTMLElement>(".operation-actions").hidden = appMode === "facility";
  // 施設タブを開いただけで特定グループの編集へ入らない。消えたグループの選択だけ解除する。
  if (selectedStationComplexId && !state.stationComplexes.some((g) => g.id === selectedStationComplexId)) { selectedStationComplexId = null; selectedPlaceId = null; }
  const complexPanel = required<HTMLElement>("#complex-panel");
  complexPanel.hidden = appMode !== "facility";
  // グループを選べば構内編集、停車場を選べばその編集、どちらでもなければ施設一覧。
  // 描画先は同じ左パネルで、署名の先頭タグで区別する。
  if (appMode === "facility") {
    const special = state.specialFacilities.find((f) => f.id === selectedPlaceId);
    if (selectedStationComplexId) renderStationComplexPanel(complexPanel, state, selectedStationComplexId, selectedPlaceId, selectedStationId, [...selectedTrackIds], focusStationComplex, dispatchStationPlace, () => ({ x: camera.x, y: camera.y }), openStationConstruction);
    else if (special) renderSpecialFacilityPanel(complexPanel, state, special, () => ({ x: camera.x, y: camera.y }), dispatchStationPlace, leaveFacilitySelection, (id) => focusStationComplex(id, special.id));
    else if (findPlace(state, selectedPlaceId)) renderStationPlacePanel(complexPanel, state, selectedPlaceId!, dispatchStationPlace, leaveFacilitySelection, (complexId) => focusStationComplex(complexId, selectedPlaceId ?? undefined), openStationConstruction);
    else renderFacilityIndexPanel(complexPanel, state, facilityIndexUiState, selectedPlaceId, focusStationComplex, focusPlace, dispatchStationPlace, updateUi, () => ({ x: camera.x, y: camera.y }));
  }
  const stationConstructionPanel = required<HTMLElement>("#station-construction-panel");
  stationConstructionPanel.hidden = appMode !== "construction" || tool !== "station-edit";
  if (!stationConstructionPanel.hidden) renderStationConstructionPanel(stationConstructionPanel, state, selectedStationId, selectedStationIds, stationStopDraft ? (stationStopDraft.sectionId ? "同じ線路で新しい端を指定（伸長・短縮）" : "追加区間の反対側の端を指定（分岐をまたいでよい）") : null, {
    select: (id) => {
      stationStopDraft = null;
      if (id) focusPlace(id);
      else { selectedStationId = null; selectedStationIds.clear(); selectedPlaceId = null; }
      setTool("station-edit");
    },
    cancel: () => { cancelDraft(); setTool("station-edit"); },
    merge: mergeSelectedStations,
    remove: deleteSelected,
    openFacility: openStationFacility,
  });
  const facilityPanel = required<HTMLElement>("#facility-panel");
  // 側線の登録と保守車の往復試験は建設タブに残す。役割の編集は施設タブ左の停車場欄にある。
  renderFacilityPanel(facilityPanel, state, selectedStationId, selectedTrackIds.size === 1 ? [...selectedTrackIds][0] : null, appMode === "construction", (command) => {
    if (dispatch(command) && command.type === "facility.registerTrack") {
      const station = state.stations.at(-1)!; selectedStationId = station.id; selectedStationIds.clear(); selectedStationIds.add(station.id); updateUi();
    }
  });
  updateClockUi();
  required("#zoom-label").textContent = `${Math.round(camera.zoom * 100)}%`;

  const constructionTools = required<HTMLElement>("#construction-tools");
  const fleetLeftContainer = required<HTMLElement>("#fleet-left-container");
  const lineLeftContainer = required<HTMLElement>("#line-left-container");
  const routeLeftContainer = required<HTMLElement>("#route-left-container");
  const scheduleLeftContainer = required<HTMLElement>("#schedule-left-container");
  const dutyLeftContainer = required<HTMLElement>("#duty-left-container");

  const constructionInspector = required<HTMLElement>("#construction-inspector");
  const fleetRightContainer = required<HTMLElement>("#fleet-right-container");
  const lineRightContainer = required<HTMLElement>("#line-right-container");
  const routeRightContainer = required<HTMLElement>("#route-right-container");
  const scheduleRightContainer = required<HTMLElement>("#schedule-right-container");
  const dutyRightContainer = required<HTMLElement>("#duty-right-container");

  required<HTMLElement>("#yard-left-container").hidden = true;
  required<HTMLElement>("#yard-right-container").hidden = true;

  // Hide all dynamic containers by default
  fleetLeftContainer.hidden = true;
  lineLeftContainer.hidden = true;
  routeLeftContainer.hidden = true;
  scheduleLeftContainer.hidden = true;
  dutyLeftContainer.hidden = true;

  fleetRightContainer.hidden = true;
  lineRightContainer.hidden = true;
  routeRightContainer.hidden = true;
  scheduleRightContainer.hidden = true;
  dutyRightContainer.hidden = true;

  if (appMode === "yard") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    const left = required<HTMLElement>("#yard-left-container"), right = required<HTMLElement>("#yard-right-container");
    left.hidden = false; right.hidden = false;
    const focus = () => {
      const cut = state.yard?.cuts.find((c) => c.id === yardUi.cutId) ?? state.yard?.cuts[0];
      if (cut) { const head = cut.spans.at(-1)!; const point = yardPoint(state, head.trackId, head.toM); camera = { ...camera, x: point.x, y: point.y, zoom: 0.8 }; }
    };
    renderYardPanel(left, right, state, yardUi, (command) => {
      const succeeded = dispatch(command);
      if (succeeded && ((command.type === "yard.automatic" && command.running) || command.type === "yard.move")) dispatch({ type: "simulation.setPaused", paused: false });
    }, () => {
      try { state = prepareYardScenario(state); focus(); showMessage("既存配線上に試験車両を配置した。仕分・出発計画を実行できる"); updateUi(); }
      catch (error) { showMessage((error as Error).message, true); }
    }, focus);
    return;
  }
  if (appMode === "vehicle") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    fleetLeftContainer.hidden = false;
    fleetRightContainer.hidden = false;
    fleetLeftContainer.innerHTML = renderFleetLeftPanel(state, fleetUiState) + renderOperatingFormationEditor(state);
    fleetRightContainer.innerHTML = renderFleetRightPanel(state, fleetUiState);
    attachFleetPanelEvents();
    attachOperatingFormationEditor(fleetLeftContainer, state, dispatch);
    return;
  }

  if (appMode === "line") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    lineLeftContainer.hidden = false;
    lineRightContainer.hidden = false;
    lineLeftContainer.innerHTML = renderLineLeftPanel(state, lineUiState);
    lineRightContainer.innerHTML = renderLineRightPanel(state, lineUiState);
    attachLinePanelEvents();
    return;
  }

  if (appMode === "route") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    routeLeftContainer.hidden = false;
    routeRightContainer.hidden = false;
    routeLeftContainer.innerHTML = renderRouteLeftPanel(state, routeUiState);
    routeRightContainer.innerHTML = renderRouteRightPanel(state, routeUiState) + (routeUiState.selectedRouteId && !routeUiState.editingRouteId && !routeUiState.isCreatingRoute ? renderOperationCouplingEditor(state, routeUiState.selectedRouteId) : "");
    attachRoutePanelEvents();
    if (routeUiState.selectedRouteId) attachOperationCouplingEditor(routeRightContainer, state, routeUiState.selectedRouteId, dispatch);
    return;
  }

  if (appMode === "schedule") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    scheduleLeftContainer.hidden = false;
    scheduleRightContainer.hidden = false;
    scheduleLeftContainer.innerHTML = renderScheduleLeftPanel(state, scheduleUiState);
    scheduleRightContainer.innerHTML = renderScheduleRightPanel(state, scheduleUiState);
    attachSchedulePanelEvents();
    return;
  }

  if (appMode === "vehicleDuty") {
    constructionTools.hidden = true;
    constructionInspector.hidden = true;
    dutyLeftContainer.hidden = false;
    dutyRightContainer.hidden = false;
    dutyLeftContainer.innerHTML = renderVehicleDutyLeftPanel(state, vehicleDutyUiState) + renderDutyAllocator(state, lastAllocationReport);
    dutyRightContainer.innerHTML = renderVehicleDutyRightPanel(state, vehicleDutyUiState);
    attachVehicleDutyPanelEvents();
    document.querySelector("#auto-duty-allocate")?.addEventListener("click", () => dispatch({ type: "vehicleDuty.allocate", serviceDate: document.querySelector<HTMLInputElement>("#auto-duty-date")!.value }));
    return;
  }

  constructionTools.hidden = appMode !== "construction";
  fleetLeftContainer.hidden = true;
  lineLeftContainer.hidden = true;

  constructionInspector.hidden = false;
  fleetRightContainer.hidden = true;
  lineRightContainer.hidden = true;

  required("#track-count").textContent = String(state.tracks.length);
  required("#station-count").textContent = String(state.stations.length);
  required("#point-count").textContent = String(state.tracks.reduce((sum, track) => sum + track.points.length, 0));
  required("#zoom-label").textContent = `${Math.round(camera.zoom * 100)}%`;
  (required<HTMLButtonElement>("#finish")).disabled = draftPoints.length < 2;
  (required<HTMLButtonElement>("#finish")).hidden = tool !== "track" || draftGeometry === "straight";
  (required<HTMLButtonElement>("#undo")).disabled = draftPoints.length === 0;
  (required<HTMLButtonElement>("#cancel")).disabled = draftPoints.length === 0;
  const selectedTracks = state.tracks.filter((track) => selectedTrackIds.has(track.id));
  const selected = selectedTracks.length === 1 ? selectedTracks[0] : undefined;
  const selectedStations = state.stations.filter((station) => selectedStationIds.has(station.id));
  const selectedStation = selectedStations.length === 1 ? selectedStations[0] : undefined;
  const deleteButton = required<HTMLButtonElement>("#delete");
  deleteButton.disabled = selectedTrackIds.size === 0 && selectedStations.length === 0;
  deleteButton.innerHTML = selectedStations.length > 0
    ? `選択した${selectedStations.length}駅を撤去 <kbd>${shortcutLabel("selection.delete")}</kbd>`
    : `選択した線路を撤去 <kbd>${shortcutLabel("selection.delete")}</kbd>`;
  const connectionCount = selected
    ? state.junctions.filter((junction) => junction.ports.some((port) => port.trackId === selected.id)).length
    : 0;
  const selectedSpecification = selected
      ? [
        trackCatalog.getGauge(selected.specification.gaugeId).name,
        trackCatalog.getRailProfile(selected.specification.railProfileId).name,
        trackCatalog.getSupportSystem(selected.specification.supportSystemId).name,
        trackCatalog.getRoadbed(selected.specification.roadbedId).name,
      ].join(" / ")
    : "";
  required("#selection").innerHTML = selectedStation
    ? `<strong>${escapeHtml(selectedStation.name)}</strong><span>${placeRoleLabel(selectedStation.role)} · ${selectedStation.id.replace("station-", "停車場 ")} · 停車区間 ${selectedStation.sections.length}本</span><span>${selectedStation.unresolvedReason ? `ホーム未確定：${escapeHtml(selectedStation.unresolvedReason)}` : selectedStation.sections.map((section) => `${section.trackId} · ${Math.round(section.endM - section.startM)} m`).join(" / ")}</span>`
    : selectedStations.length > 1
      ? `<strong>${selectedStations.length}駅を選択</strong><span>${selectedStations.map((station) => escapeHtml(station.name)).join(" / ")}</span><span>「駅を統合」で最初に選択した駅へまとめます</span>`
    : selected
    ? `<strong>${selected.id.replace("track-", "線路 ")}</strong><span>${TRACK_KIND_LABELS[selected.kind]} · ${selected.geometry === "curve" ? "曲線" : "直線"} · 接続 ${connectionCount}箇所${findTrackGroup(state, selected.id) ? ` · ${findTrackGroup(state, selected.id)!.name}` : " · 単独"}</span><span>${selectedSpecification}</span><span>最小半径 ${formatRadius(selected.engineering.builtMinimumRadiusM)} · 設計 ${selected.engineering.designSpeedKmh} km/h · カント ${selected.engineering.cantProfile[0]?.cantMm ?? 0} mm</span>`
    : selectedTracks.length > 1
      ? `<strong>${selectedTracks.length}本を選択</strong><span>${[...new Set(selectedTracks.map((track) => findTrackGroup(state, track.id)?.name ?? "単独線路"))].join(" / ")}</span><span>Shift＋クリックで選択を追加・解除できます</span>`
      : `<span>線路を選択していません</span>`;
  // 施設タブでは駅の停車地点を一覧で示す。所属グループ・領域と編成長の目安も添える。
  if (appMode === "facility" && selectedStation) required("#selection").innerHTML = stationDetailHtml(selectedStation);
  renderStationManagement(appMode === "facility" ? selectedStation ?? null : null);
  if (appMode === "facility") {
    const group=state.stationComplexes.find((g)=>g.id===selectedStationComplexId),place=findPlace(state,selectedPlaceId);
    const special=state.specialFacilities.find((f)=>f.id===selectedPlaceId);
    if(special)required("#selection").innerHTML=`<strong>${escapeHtml(special.name)}</strong><span>特殊施設 · X ${special.position.x.toFixed(1)} m / Y ${special.position.y.toFixed(1)} m</span><span>配置・管理のみ。運転動作は未実装。</span>`;
    else if(!place && group)required("#selection").innerHTML=stationComplexDetailHtml(group);
  }
  const selectedGroups = [...new Set(selectedTracks.flatMap((track) => findTrackGroup(state, track.id)?.id ?? []))];
  const ungroupedCount = selectedTracks.filter((track) => !findTrackGroup(state, track.id)).length;
  const splitButton = required<HTMLButtonElement>("#track-split");
  splitButton.disabled = selectedTracks.length !== 1;
  splitButton.textContent = trackSplitTrackId ? "分割位置をクリック（Escで取消）" : "線路を分割";
  splitButton.classList.toggle("active", Boolean(trackSplitTrackId));
  required<HTMLButtonElement>("#group-create").disabled = selectedTracks.length < 2 || ungroupedCount !== selectedTracks.length;
  required<HTMLButtonElement>("#group-add").disabled = selectedGroups.length !== 1 || ungroupedCount === 0;
  required<HTMLButtonElement>("#group-remove").disabled = selectedGroups.length === 0;
  required<HTMLButtonElement>("#group-dissolve").disabled = selectedGroups.length === 0;
  required<HTMLButtonElement>("#station-rename").disabled = selectedStations.length !== 1;
  required<HTMLButtonElement>("#station-delete").disabled = selectedStations.length === 0;
  required<HTMLButtonElement>("#station-extend").disabled = selectedStations.length !== 1 || selectedStations[0].sections.length === 0;
  required<HTMLButtonElement>("#station-merge").disabled = selectedStations.length < 2;
  required<HTMLButtonElement>("#route-create").disabled = selectedStations.length < 2;
  required<HTMLElement>("#group-actions").hidden = appMode !== "construction" || selectedTracks.length === 0;
  required<HTMLElement>("#station-actions").hidden = selectedStations.length === 0 || !["facility", "construction"].includes(appMode) || tool === "station-edit";
  required<HTMLElement>("#station-rename").hidden = appMode !== "facility";
  for (const id of ["station-extend", "station-merge", "station-delete", "delete"]) required<HTMLElement>(`#${id}`).hidden = appMode !== "construction";
  if (tool === "station-edit") required<HTMLElement>("#delete").hidden = true;
  const routes = Object.values(state.operations);
  const routeSelect = required<HTMLSelectElement>("#route-select");
  if (selectedRouteId && !routes.some((route) => route.id === selectedRouteId)) selectedRouteId = null;
  if (!selectedRouteId && routes.length > 0) selectedRouteId = routes[0].id;
  routeSelect.replaceChildren(...routes.map((route) => {
    const option = document.createElement("option");
    option.value = route.id;
    option.textContent = `${route.name} (${Math.round(route.lengthM ?? route.totalDistanceM ?? 0)} m)`;
    option.selected = route.id === selectedRouteId;
    return option;
  }));
  if (routes.length === 0) routeSelect.append(new Option("運行経路なし", ""));
  required<HTMLButtonElement>("#train-dispatch").disabled = !selectedRouteId;
  const running = state.operatingTrains.filter((train) => train.state !== "completed").length;
  const pendingReservations = Object.values(state.operationExecutions).filter((r) => r.status === "reserved").length;
  required("#operation-summary").textContent = `経路 ${routes.length} · 運行中 ${running} · 予約中 ${pendingReservations} · 終着 ${state.operatingTrains.length - running}`;
  const connectionMetrics = required<HTMLElement>("#connection-metrics");
  if (draftStartConnectionTrackId) {
    const otherCount = findTrackGroup(state, draftStartConnectionTrackId)?.trackIds.length ?? 1;
    const count = connectionCandidateCount(draftTrackCount, otherCount);
    connectionMetrics.hidden = false;
    const candidateInfo = connectionCandidates.length > 1 ? `　Tab: 次候補 ${connectionCandidateIndex + 1}/${connectionCandidates.length}` : "";
    const endTargetTrackId = draftEndConnectionTrackId ?? hoverSnapTrackId;
    const endCount = endTargetTrackId ? connectionCandidateCount(draftTrackCount, findTrackGroup(state, endTargetTrackId)?.trackIds.length ?? 1) : 0;
    const positionInfo = draftGeometry === "curve" && endTargetTrackId
      ? `N/M: 出発側 左/右　,/. : 到着側 左/右 (${draftEndConnectionAlignmentIndex + 1}/${endCount})　クリック: 確定`
      : `N: 左　M: 右　0: 中央${candidateInfo}`;
    connectionMetrics.innerHTML = `<span>接続対応</span><strong>${draftConnectionAlignmentIndex + 1} / ${count}</strong><small>${positionInfo}</small>`;
  } else {
    connectionMetrics.hidden = true;
  }
  updateCurveMetrics();
}

function updateClockUi(): void {
  const value = new Date(state.clock.currentTimeMs);
  const date = `${value.getUTCFullYear().toString().padStart(4, "0")}/${String(value.getUTCMonth() + 1).padStart(2, "0")}/${String(value.getUTCDate()).padStart(2, "0")}`;
  const time = `${String(value.getUTCHours()).padStart(2, "0")}:${String(value.getUTCMinutes()).padStart(2, "0")}:${String(value.getUTCSeconds()).padStart(2, "0")}`;
  required("#simulation-time").textContent = `${date} ${time}`;
  const toggle = required<HTMLButtonElement>("#time-toggle");
  toggle.textContent = state.clock.paused ? "▶" : "Ⅱ";
  toggle.classList.toggle("active", !state.clock.paused);
  document.querySelectorAll<HTMLButtonElement>("[data-time-speed]").forEach((button) => button.classList.toggle("active", Number(button.dataset.timeSpeed) === state.clock.speedMultiplier));
}

function updateCurveMetrics(): void {
  const element = required("#curve-metrics");
  if (draftGeometry !== "curve" || draftPoints.length === 0) {
    element.innerHTML = `<span>曲線半径</span><strong>—</strong><small>曲線の敷設中に計算します</small>`;
    return;
  }
  const points = [...draftPoints];
  const draftEnd = points.at(-1);
  if (!draftEndConnectionTrackId && pointerWorld && (!draftEnd || Math.hypot(pointerWorld.x - draftEnd.x, pointerWorld.y - draftEnd.y) > 1e-6)) points.push(pointerWorld);
  if (points.length < 2) return;
  const centerLine = sampleTrack({
    geometry: draftGeometry,
    points,
    ...(draftStartTangent ? { startTangent: draftStartTangent } : {}),
    ...(draftEndTangent ?? hoverSnapTangent ? { endTangent: draftEndTangent ?? hoverSnapTangent! } : {}),
  });
  const previewLines = createParallelLines(centerLine, draftTrackCount, draftTrackSpacing);
  if (draftStartConnectionTrackId) {
    alignPathsToConnection(state, previewLines, draftStartConnectionTrackId, draftConnectionAlignmentIndex, centerLine[0]);
  }
  const endTargetTrackId = draftEndConnectionTrackId ?? hoverSnapTrackId;
  if (endTargetTrackId) {
    alignPathEndsToConnection(state, previewLines, endTargetTrackId, draftEndConnectionAlignmentIndex, centerLine.at(-1)!);
  }
  const alignment = analyzeTrackLines(previewLines);
  const localRadii = alignment.lines.flatMap((line) => {
    const radius = line.samples.at(-1)?.radiusM;
    return radius === null || radius === undefined ? [] : [radius];
  });
  const localRadius = localRadii.length > 0 ? Math.min(...localRadii) : null;
  const cant = recommendedCantMm(trackCatalog.getGauge(draftSpecification.gaugeId).gaugeMm, draftDesignSpeedKmh, alignment.minimumRadiusM);
  element.innerHTML = `<span>曲線半径</span><strong>${formatRadius(localRadius)}</strong><small>最小 ${formatRadius(alignment.minimumRadiusM)} · 推奨カント ${cant} mm</small>`;
}

function formatRadius(radiusM: number | null): string {
  return radiusM === null ? "直線 ∞" : `R ${Math.round(radiusM).toLocaleString("ja-JP")} m`;
}

function resizeCanvas(): void {
  const rect = canvas.parentElement?.getBoundingClientRect();
  if (!rect) return;
  canvas.width = Math.max(1, Math.round(rect.width));
  canvas.height = Math.max(1, Math.round(rect.height));
}

function frame(timestamp: number): void {
  if (homeScreenOpen) {
    previousFrameTime = null;
    simulationAccumulatorSeconds = 0;
    requestAnimationFrame(frame);
    return;
  }
  const dt = previousFrameTime !== null ? Math.min(0.1, (timestamp - previousFrameTime) / 1000) : 0;
  previousFrameTime = timestamp;

  if (dt > 0 && !state.clock.paused) {
    simulationAccumulatorSeconds += dt;
  } else if (state.clock.paused) {
    simulationAccumulatorSeconds = 0;
  }
  if (simulationAccumulatorSeconds >= 0.1) {
    state = executeCommand(state, { type: "simulation.tick", elapsedSeconds: simulationAccumulatorSeconds * state.clock.speedMultiplier }).state;
    simulationAccumulatorSeconds = 0;
    updateClockUi();
  }

  if ((appMode === "yard" || (appMode === "map" && state.yard?.facilityTrial && state.yard.cuts.some((c) => c.move))) && yardUi.follow) {
    const moving = state.yard?.cuts.find((c) => c.move);
    if (moving) { const head = moving.spans.at(-1)!; const point = yardPoint(state, head.trackId, head.toM); camera = { ...camera, x: point.x, y: point.y }; }
  }
  if (appMode === "yard" && timestamp - yardUiUpdateTime > 500) {
    yardUiUpdateTime = timestamp;
    const signature = JSON.stringify([state.yard?.planIndex, state.yard?.cuts.map((c) => [c.id, !!c.move])]);
    if (signature !== yardUiSignature && !document.activeElement?.closest(".yard-form")) { yardUiSignature = signature; updateUi(); }
    const status = document.querySelector("#yard-status");
    if (status) status.textContent = yardSummary(state);
  }
  if (state.yard?.facilityTrial && appMode === "construction") {
    const facilityPanel = document.querySelector<HTMLElement>("#facility-panel");
    if (facilityPanel) renderFacilityPanel(facilityPanel, state, selectedStationId, selectedTrackIds.size === 1 ? [...selectedTrackIds][0] : null, true, (command) => dispatch(command));
  }
  // WASD/矢印キーによるカメラパン（テキスト入力中は無効）
  if (!isAnyTextFocused()) {
    const panSpeed = 400 / camera.zoom;
    let dx = 0;
    let dy = 0;
    if (pressedKeys.has("w") || pressedKeys.has("arrowup")) dy -= panSpeed * dt;
    if (pressedKeys.has("s") || pressedKeys.has("arrowdown")) dy += panSpeed * dt;
    if (pressedKeys.has("a") || pressedKeys.has("arrowleft")) dx -= panSpeed * dt;
    if (pressedKeys.has("d") || pressedKeys.has("arrowright")) dx += panSpeed * dt;
    if (dx !== 0 || dy !== 0) {
      // 回転を考慮してパン方向を変換
      const cos = Math.cos(camera.rotation);
      const sin = Math.sin(camera.rotation);
      camera = {
        ...camera,
        x: camera.x + (dx * cos + dy * sin),
        y: camera.y + (-dx * sin + dy * cos),
      };
    }

    // Q/E による回転
    const rotSpeed = Math.PI / 2; // 90度/秒
    if (pressedKeys.has("q")) camera = { ...camera, rotation: camera.rotation - rotSpeed * dt };
    if (pressedKeys.has("e")) camera = { ...camera, rotation: camera.rotation + rotSpeed * dt };
  }

  let routeBuilderPreview: { legs: any[]; isValid: boolean } | null = null;
  if (appMode === "route" && (routeUiState.isCreatingRoute || routeUiState.editingRouteId)) {
    if (routeUiState.draftStops.length >= 2) {
      try {
        const route = buildOperationRoute(state, {
          name: routeUiState.draftName || "Preview Route",
          stops: routeUiState.draftStops,
        });
        routeBuilderPreview = { legs: route.legs, isValid: true };
      } catch {
        routeBuilderPreview = { legs: [], isValid: false };
      }
    }
  }

  drawMap(context, state, camera, {
    showStationPlaces: appMode === "facility",
    selectedStationComplexId, selectedPlaceId,
    draftPoints,
    pointerWorld,
    selectedTrackIds: [...selectedTrackIds],
    selectedStationIds: [...selectedStationIds],
    draftGeometry,
    snapPoint,
    draftStartTangent,
    draftEndTangent: draftEndTangent ?? (draftPoints.length > 0 && hoverSnapTrackId ? hoverSnapTangent : null),
    draftTrackCount,
    draftTrackSpacing,
    draftGaugeMm: trackCatalog.getGauge(draftSpecification.gaugeId).gaugeMm,
    draftStartConnectionTrackId,
    draftEndConnectionTrackId: draftEndConnectionTrackId ?? (draftPoints.length > 0 ? hoverSnapTrackId : null),
    draftEndConnectionFixed: draftEndConnectionTrackId !== null,
    draftConnectionAlignmentIndex,
    draftEndConnectionAlignmentIndex,
    stationRangeStart,
    stationScope,
    stationStopDraft,
    stationEditId: tool === "station-edit" ? selectedStationId : null,
    showStationEditHandles: tool === "station-edit",
    placementPreview: placementPreviewState,
    routeBuilderPreview,
    routeStops: appMode === "route" && (routeUiState.isCreatingRoute || routeUiState.editingRouteId) ? routeUiState.draftStops : null,
    selectionBox,
  });
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resizeCanvas);
updateHomeScreen();
resizeCanvas();
updateUi();
requestAnimationFrame(frame);


// 地図成果物を同じURLで開き、施設へ移動するための専用入口。
async function openTojoDepotMap(): Promise<void> {
  try {
    const imported = new URLSearchParams(location.search).get("map") === "tojo-import";
    const playableTrial = new URLSearchParams(location.search).get("map") === "tojo-trial";
    const sidingTrial = new URLSearchParams(location.search).get("map") === "siding-trial";
    if (!imported && !sidingTrial && !playableTrial) { const regions=await fetch("/api/server-saves/osm-tobu-tojo-areas.json");if(regions.ok){await openTojoStationAreas(regions);return;} }
    const response = await fetch(playableTrial ? "/api/server-saves/osm-tojo-playable-trial.json" : sidingTrial ? "/api/server-saves/osm-tojo-siding-trial.json" : imported ? "/api/server-saves/osm-tojo-import-regression.json" : "/api/server-saves/osm-tobu-tojo-depots.json");
    if (!response.ok) throw new Error(playableTrial ? "地図がない。npm run generate:tojo-trial を実行する" : "地図がない。npm run generate:tojo-depots を実行する");
    state = parseSaveFile(await response.text()).state;
    state.clock.paused = true;
    resetTransientState();
    setMode("map");
    document.title = playableTrial ? "東上線｜近似再現・短編成試験" : sidingTrial ? "上福岡｜小側線の保守車往復試験" : imported ? "東上線｜OSM再取込・未確定駅を表示" : "東武東上線｜車庫・留置線（OSM）";
    const focus = (name: string) => {
      const station = state.stations.find((s) => s.name === name);
      const tracks = station ? usableSpans(state, station).map((span) => ({ points: [span.startPosition, span.endPosition] })) : state.tracks;
      const points = tracks.length ? tracks.flatMap((t) => t.points) : [station!.position];
      const minX = Math.min(...points.map((p) => p.x)), maxX = Math.max(...points.map((p) => p.x));
      const minY = Math.min(...points.map((p) => p.y)), maxY = Math.max(...points.map((p) => p.y));
      camera = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, zoom: Math.min(2, Math.min(canvas.width / (maxX - minX + 180), canvas.height / (maxY - minY + 180))), rotation: 0 };
      selectedStationIds.clear(); if (station) selectedStationIds.add(station.id);
      selectedStationId = station?.id ?? null;
      updateUi();
    };
    const nav = document.createElement("div"); nav.className = "map-bookmarks review-helper";
    const helperBadge = document.createElement("span"); helperBadge.className = "review-helper-badge"; helperBadge.textContent = "検証用UI";
    nav.setAttribute("role", "region"); nav.setAttribute("aria-label", "検証用の地図移動補助");
    const title = document.createElement("strong"); title.textContent = playableTrial ? "東上線｜近似再現（番線・短編成は仮設定）" : sidingTrial ? "上福岡｜小側線の操作試験" : imported ? "東上線｜OSM再取込（未確定駅を表示）" : "東上線・越生線｜車庫・留置線（OSM）";
    const select = document.createElement("select"); select.setAttribute("aria-label", imported || playableTrial ? "駅・施設へ移動" : "車庫・留置線へ移動");
    for (const name of ["全線", ...state.stations.filter((s) => imported || playableTrial || s.role !== "platform").map((s) => s.name)]) {
      const option = document.createElement("option"); option.value = name; option.textContent = name; select.append(option);
    }
    const requested = new URLSearchParams(location.search).get("focus") ?? (playableTrial ? "池袋" : sidingTrial ? "上福岡留置線" : imported ? "全線" : "森林公園検修区");
    select.value = requested;
    select.addEventListener("change", () => focus(select.value));
    nav.append(helperBadge, title, select);
    document.querySelector(".canvas-wrap")!.append(nav);
    focus(select.value);
    showMessage(playableTrial ? "池袋に試験用短編成を配置済み。上下の仮経路を用意。ダイヤ運転と競合制御は未設定" : sidingTrial ? "試験用保守車を配置済み。左下の「本線へ出て側線へ戻る」で往復を開始できる" : imported ? "全駅の存在を保持。ホーム未確定の駅は位置と理由を表示し、車両の配置には使用できない" : "OSM取込配線を基に作成。赤い範囲は選択した留置施設。上の一覧で施設へ移動できる");
  } catch (error) { showMessage((error as Error).message, true); }
}
if (["tojo-depots", "tojo-import", "siding-trial", "tojo-trial"].includes(new URLSearchParams(location.search).get("map") ?? "")) void openTojoDepotMap();

async function openTojoStationAreas(loadedResponse?: Response): Promise<void> {
  try {
    const response=loadedResponse??await fetch("/api/server-saves/osm-tobu-tojo-areas.json");
    if(!response.ok)throw new Error("構内領域マップがない。npm run generate:tojo-areas を実行する");
    state=parseSaveFile(await response.text()).state;state.clock.paused=true;resetTransientState();setMode("map");
    document.title="東上線｜構内・車両基地の領域分割";
    // focus指定がなければどのグループも選択せず、全グループが入る位置へ合わせる。
    const requested=new URLSearchParams(location.search).get("focus");
    if(requested){
      const places=state.stations.filter((s)=>s.complexId);
      const place=places.find((p)=>p.id===requested || p.name===requested) ?? places.find((p)=>p.name.startsWith(`${requested}・`));
      const group=place?.complexId??state.stationComplexes.find((g)=>g.id===requested)?.id??state.stationComplexes[0].id;
      focusStationComplex(group,place?.id);
    } else fitCameraToAreaPoints(placeRangePoints(state,state.stationComplexes.flatMap((g)=>complexRanges(state,g.id))));
    showMessage("構内の区分を確認・編集するには、最上部の「施設」タブを開く");
  } catch(error){showMessage((error as Error).message,true);}
}
if(new URLSearchParams(location.search).get("map")==="tojo-areas")void openTojoStationAreas();
