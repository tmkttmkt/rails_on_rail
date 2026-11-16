---
md_class: status
id: doc-src-module-api
type: reference
updated: 2026-11-14
---

# クラス図：モジュールが公開するもの

運転編成と区間併結は [operatingFormation.ts](../../src/simulation/operatingFormation.ts)（固定組成）、[operationParts.ts](../../src/simulation/operationParts.ts)（参照展開）、[dutyAllocation.ts](../../src/simulation/dutyAllocation.ts)（自動充当）、[coupledRuntime.ts](../../src/simulation/coupledRuntime.ts)（合流・追従・分割）へ分ける。[現在仕様](../features/operating-formations.md)。

運行計画の保存正本は `operations` に統合した。`operationSchedule` が停車予定・時刻・走行区間を扱い、`routeDomain` は運行の経路部分を編集する補助である。独立した保存経路や時刻リストは持たない。[現在仕様](../features/unified-operation.md)。

## 接続点の型

接続点は継目と分岐器の判別可能な共用体である。別管理の分岐器実体は持たない。

```mermaid
classDiagram
  class TrackJunction {
    <<union>>
    id
    position
    ports
    kind
  }
  class JointJunction {
    kind = joint
  }
  class TurnoutJunction {
    kind = turnout
    typeId
    throughTrackId
    divergingTrackId
    side
  }
  class TrackJunctionPort {
    trackId
    location
    distanceM
  }
  TrackJunction <|-- JointJunction : 継目
  TrackJunction <|-- TurnoutJunction : 分岐器
  TrackJunction "1" *-- "2..*" TrackJunctionPort : 接続口を内包
```

図の枝分かれは型の選択肢を示す。実装は継承クラスではなく `kind` による共用体である。[現在仕様](../features/junctions.md)。

AIに「どこへ何を足すか」を指示するための単位の一覧。各モジュールが`export`している関数と型を、2026-11-14時点の`src/simulation`から機械的に拾った。状態の型そのものは[実体関係図](data-model.md)を見る。

mermaidの`classDiagram`はクラス名に`.`を使えないため、箱の名前は拡張子を外した識別子にしている。`<<>>`の中が日本語名。

## 操作命令の入口

すべての状態変更は`executeCommand`を通る。UI操作もAI操作も同じ命令を使う。

```mermaid
classDiagram
  class commands {
    <<操作命令の入口 commands.ts 1371行>>
    +executeCommand(state, command) CommandResult
    +findTrackGroup(state, trackId)
    +alignPathsToConnection()
    +connectionCandidateCount()
    MapCommand
    CommandResult
  }
  class stationPlaces {
    <<停車場と駅グループ stationPlaces.ts>>
    +executeStationPlaceCommand()
    +createStation(state, input)
    +usableSpans(state, station)
    +assertPlaceAllowsStabling()
    +validateStationPlaces(state)
    StationPlaceCommand
  }
  class stationStopEditing {
    <<停車範囲の編集 stationStopEditing.ts>>
    +executeStationSectionEdit()
    StationSectionEditCommand
  }
  class stopPosition {
    <<停車区間と停止位置 stopPosition.ts>>
    +findSection(state, sectionId)
    +resolveStop(state, stop)
    +resolveRoute(state, route)
    +validateStopRules(state, section)
    +resolveStopPosition(state, sectionId, context)
    +resolveRunRoute(state, route, formationId, operationId)
  }
  stationStopEditing --> stopPosition : ルールの検査
  class specialFacilities {
    <<特殊施設 specialFacilities.ts>>
    +executeSpecialFacilityCommand()
    +validateSpecialFacilities(state)
    SpecialFacilityCommand
  }
  class facilities {
    <<側線の登録と保守車試験 facilities.ts>>
    +executeFacilityCommand()
    +registerFacilityTrack()
    +prepareFacilityTrial()
    +getFacilityUsableRanges()
    +validateFacilityTrial(state)
    FacilityCommand
  }
  class yard {
    <<入換 yard.ts>>
    +executeYardCommand()
    +advanceYard(state, seconds)
    +yardPoint(state, trackId, m)
    +trackLength(state, id)
    +validateYard(state)
    YardCommand
  }
  class serviceCommands {
    <<路線から運用までの命令 serviceCommands.ts>>
    ServiceDomainCommand
  }
  class fleet {
    <<車両と編成 fleet.ts>>
    +executeFleetCommand()
    +getFormationLengthM()
    +assertMechanicalConnection()
    +formationWarnings()
    FleetCommand
  }

  commands --> stationPlaces : 停車場と駅グループ
  commands --> stationStopEditing : 停車範囲の編集
  commands --> specialFacilities : specialFacility.*
  commands --> facilities : facility.*
  commands --> yard : 入換と時間進行
  commands --> serviceCommands : 路線 経路 運行 運用
  commands --> fleet : fleet.*
```

`MapCommand`は6つの下位命令の合併に、`track.*`・`station.*`・`route.*`・`train.*`・`simulation.*`・`map.clear`を直接足した形。振り分けは接頭辞と命令名の集合で行う。`station.*`は建設側と停車場側の両方にあるため、接頭辞だけでは分けられない。

## 規則と計算

```mermaid
classDiagram
  class geometry {
    <<線形の計算 geometry.ts 432行>>
    +sampleTrack(track)
    +analyzeLine(points)
    +createParallelLines()
    +findNearestTrackPoint()
    +recommendedCantMm()
    +isTangentContinuous()
  }
  class stabling {
    <<留置可能範囲 stabling.ts>>
    +getUsableStablingSpans()
    +assertStablingClearOfJunctions()
  }
  class directedPath {
    <<向きのある経路 directedPath.ts>>
    +findYardPath()
    +directedTrackTangent()
    +mergeSpans()
  }
  class pathfinding {
    <<営業経路の探索 pathfinding.ts>>
    +findPhysicalRouteBetweenStops()
    +buildOperationRoute()
  }
  class guards {
    <<参照中の削除を拒否 guards.ts>>
    +assertStationCanBeDeleted()
    +assertTrackCanBeDeletedOrShortened()
    +assertLineCanBeDeleted()
  }
  class inspection {
    <<確定前の検査 inspection.ts>>
    +inspectTrackRadii(state)
    +inspectOperationRoute()
    +inspectTrainRun()
  }
  class persistence {
    <<保存と検証 persistence.ts 1247行>>
    +serializeMapState(state)
    +parseMapState(json)
    +validateMapState(value)
    +createSaveFile()
    +parseSaveFile()
  }

  pathfinding --> directedPath
  pathfinding --> geometry
  stabling --> geometry
  persistence --> geometry
  persistence --> guards
```

`persistence.validateMapState`が`validateVehicleRows`・`validateStationPlaces`・`validateSpecialFacilities`・`validateFacilityTrial`・`validateYard`を呼ぶ。**保存できない状態は作れない**という形で不変条件を集約している。新しい実体を足すなら、ここに検証を1本足すのが定位置。

個体・管理編成・物理車両列は[車両列と機関車交換](../features/stock-rows-and-locomotive-exchange.md)を参照する。`stockEditing.executeStockEditing`が明示的な再組成、`vehicleRows.getVehicleRows/getVehicleLocation`が実際の連結列と個体の所在、`coupledRuntime.getCurrentRunFormation`が合流済みの走行車両列を担当する。`shunting.order`は`yard.move`へ渡し、通常運行を生成しない。

## 計画と実行

```mermaid
classDiagram
  class lineServiceSystem {
    <<路線と系統 lineServiceSystem.ts>>
    +createLine() +updateLine() +deleteLine()
    +createServiceSystem() +updateServiceSystem()
    +validateLine() +validateServiceSystem()
  }
  class routeDomain {
    <<運行経路 routeDomain.ts>>
    +createRoute() +updateRoute() +deleteRoute()
    +duplicateReverseRoute()
    +buildRouteStops() +computeRouteLegs()
  }
  class operationSchedule {
    <<運行とダイヤ operationSchedule.ts 392行>>
    +createOperation() +updateOperation()
    +duplicateOperation() +deleteOperation()
    +assignOperationClassification()
    +validateOperationStopTimes()
  }
  class vehicleDuty {
    <<車両運用 vehicleDuty.ts>>
    +createVehicleDuty() +updateVehicleDuty()
    +assignDutyFormation()
    +createVehicleDutyExecution()
    +replaceDutyExecutionFormation()
    +validateDutyContinuity()
  }
  class trainRun {
    <<運行の予約と実行 trainRun.ts 351行>>
    +reserveOperationExecution()
    +startOperationExecution()
    +tickOperationExecutions(state, seconds)
    +revalidateOperationExecutionDeparture()
    +cancelOperationExecution()
  }
  class operations {
    <<列車の移動 operations.ts>>
    +createOperatingTrain()
    +advanceOperatingTrains(state, seconds)
    +findStationRoute()
  }
  class serviceInspection {
    <<着手前の可否判定 serviceInspection.ts 360行>>
    +inspectRouteCreation()
    +inspectOperationCreation()
    +inspectVehicleDutyCreation()
    +inspectExecutionEligibility()
  }
  class selectors {
    <<読み取り専用の引き当て selectors.ts>>
    +getOperationsByLine()
    +getEligibleRoutesForPlacement()
    +getIneligibleRouteReasons()
    +getExecutionsByStatus()
  }

  lineServiceSystem --> routeDomain : 系統が経路を持つ
  routeDomain --> operationSchedule : 経路に時刻を付ける
  operationSchedule --> vehicleDuty : 運用が運行を担当
  vehicleDuty --> trainRun : 日付ごとに実行
  trainRun --> operations : 列車を動かす
  serviceInspection --> selectors
```

**`serviceInspection`と`selectors`は状態を変えない。**UIが「この操作は今できるか」を出すために使う。新しい拒否条件を足すときは、命令側の`throw`と`serviceInspection`の両方に入れないと、ボタンが押せるのに失敗する画面になる。

## 数えた規模

|モジュール|行数|公開関数|公開型|
|---|---:|---:|---:|
|`commands.ts`|1371|2|2|
|`persistence.ts`|1247|7|3|
|`geometry.ts`|432|18|4|
|`model.ts`|406|8|28|
|`trainRun.ts`|351|6|1|
|`operationSchedule.ts`|392|9|0|
|`serviceInspection.ts`|360|4|7|
|`inspection.ts`|327|3|8|
|`fleet.ts`|298|6|12|
|`vehicleDuty.ts`|294|9|0|
|`stationPlaces.ts`|275|13|3|
|`operations.ts`・`routeDomain.ts`|215|5・6|0・1|
|`yard.ts`|210|7|5|
|`serviceCommands.ts`|195|0|2|
|`lineServiceSystem.ts`|185|8|0|
|`selectors.ts`|158|17|0|
|`facilities.ts`|152|7|1|
|`pathfinding.ts`|142|2|1|
|`guards.ts`|100|5|0|
|`trackBundle.ts`|151|10|0|
|`stabling.ts`|103|2|1|
|`directedPath.ts`|76|3|1|
|`stationStopEditing.ts`|73|1|1|
|`yardScenario.ts`|70|1|0|
|`specialFacilities.ts`|47|2|2|
|`yardFleet.ts`|30|4|1|

## UI側の単位

パネルは「左パネルと右パネルのHTMLを返す関数」と「UI状態の型」の組で揃えている。

|モジュール|公開するもの|
|---|---|
|`renderer.ts`|`drawMap` ・ `RenderState` ・ `collapsedStationComplexes`|
|`facilityIndexPanel.ts`|`renderFacilityIndexPanel` ・ `buildFacilityIndexEntries` ・ `selectFacilityIndexEntries` ・ `FacilityIndexUiState`|
|`stationPlacePanel.ts`|`renderStationPlacePanel` ・ `placeEditorHtml` ・ `attachPlaceEditorEvents` ・ `findPlace`|
|`stationComplexPanel.ts`|`renderStationComplexPanel`|
|`specialFacilityPanel.ts`|`renderSpecialFacilityPanel` ・ `specialFacilityEditorHtml` ・ `attachSpecialFacilityEvents`|
|`stationConstructionPanel.ts`|`renderStationConstructionPanel` ・ `StationConstructionActions`|
|`facilityPanel.ts`|`renderFacilityPanel`|
|`linePanel` / `routePanel` / `schedulePanel` / `vehicleDutyPanel` / `operationPanel`|`render*LeftPanel` ・ `render*RightPanel` ・ `*UiState` ・ `createInitial*UiState`|
|`fleetPanel` / `fleetView`|`renderFleetLeftPanel` ・ `renderFleetRightPanel` ・ `FleetUiState`|
|`yardPanel.ts`|`renderYardPanel` ・ `yardSummary` ・ `YardUiState`|
|`uiHelpers.ts`|12個の事前検査・編集補助（`get*PreflightInspection`ほか）|
|`keybindings.ts`|`KEY` ・ `matchesKey` ・ `shortcutLabel` ・ `isTextEntryTarget`|

UI状態（どのタブで何を選んでいるか）は`main.ts`が持ち、パネルは受け取って描くだけ。パネル内に状態を持たせないのが現在の作りである。

## AIへ指示を出すときの勘所

- **「新しい実体を足す」指示は4点セットで出す。**型を`model.ts`へ、命令を専用モジュールへ、検証を`persistence.validateMapState`から呼ぶ`validate*`へ、UIをパネルへ。どれか抜けると保存で落ちる。
- **「新しい拒否条件を足す」指示は2点セット。**命令側の`throw`と`serviceInspection`側の判定。
- **`selectors.ts`と`serviceInspection.ts`に副作用を書かせない。**読み取り専用である前提でUIが呼んでいる。
- **`commands.ts`は1671行で振り分けと実装が混ざっている。**ここへ処理を足すよう指示すると肥大する。領域別モジュールへ出させて、`commands.ts`は振り分けだけにする方向で指示するとよい。

## 関連

- [コンポーネント図](components.md) — 層と依存の向き
- [MapStateの実体関係](data-model.md) — 状態の型
- [主要な流れ](flows.md) — 呼び出しの順序
