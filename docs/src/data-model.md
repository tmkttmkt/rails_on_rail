---
md_class: status
id: doc-src-data-model
type: reference
updated: 2026-11-14
---

# MapStateの実体関係

`MapState`（保存形式v25）に入る実体と参照関係。型の正本は[model.ts](../../src/simulation/model.ts)・[serviceModel.ts](../../src/simulation/serviceModel.ts)・[fleet.ts](../../src/simulation/fleet.ts)・[yard.ts](../../src/simulation/yard.ts)で、この図は読む順を助けるための要約である。

`MapState`は配列（`tracks`・`stations`など）と`Record<string, T>`（`lines`・`operations`など）の両方で実体を保持する。参照はすべてID文字列であり、外部キー制約のような仕組みはない。整合性は[persistence.ts](../../src/simulation/persistence.ts)の`validateMapState`と各命令の検査で保つ。

図の箱は「日本語名 型名」で併記する。関係線のラベルと属性のコメントもこの呼び方に合わせている。

## 名前の対応

日本語名はこの文書とUIで使う呼び方、型名はコード上の識別子、格納先は`MapState`のどこに入るか。

### 地図と停車場

|日本語名|型名|格納先|
|---|---|---|
|線路|`Track`|`tracks`|
|線路群（束）|`TrackGroup`|`trackGroups`|
|接続点|`TrackJunction`|`junctions`|
|接続口|`TrackJunctionPort`|`junctions[].ports`|
|継目|`JointJunction`|`junctions` の `kind: joint`|
|分岐器|`TurnoutJunction`|`junctions` の `kind: turnout`|
|駅グループ|`StationComplex`|`stationComplexes`|
|停車場|`Station`|`stations`|
|停車区間|`StationSection`|`stations[].sections`|
|停止位置ルール|`StopPositionRule`|`stations[].sections[].stopRules`|
|特殊施設|`SpecialFacility`|`specialFacilities`|

### 運行計画と車両

|日本語名|型名|格納先|
|---|---|---|
|路線|`Line`|`lines`|
|運行系統|`ServiceSystem`|`serviceSystems`|
|停車予定|`OperationStop`|`operations[].stops`|
|走行区間|`RouteLeg`|`operations[].legs`|
|運行|`Operation`|`operations`|
|運行の部分区間|`OperationPart`|`operations[].parts`（参照を使う場合）|
|車両運用|`VehicleDuty`|`vehicleDuties`|
|運用の担当|`VehicleDutyAssignment`|`vehicleDuties[].assignments`|
|運用の実施|`VehicleDutyExecution`|`vehicleDutyExecutions`|
|運行の実施|`OperationExecution`|`operationExecutions`|
|運行中列車|`OperatingTrain`|`operatingTrains`|
|事業者形式|`OperatorVehicleClass`|`fleet.operatorClasses`|
|車両個体|`VehicleUnit`|`fleet.vehicleUnits`|
|編成|`Formation`|`fleet.formations`|
|編成内車両|`FormationVehicle`|`fleet.formations[].vehicles`|
|運転編成（固定・組替可能）|`Train`|`fleet.trains`|
|運転編成の構成|`StockMember`|`fleet.trains[].formations`|
|留置配置|`VehiclePlacement`|`vehiclePlacements`|

### 操車（試作）

|日本語名|型名|格納先|
|---|---|---|
|操車状態|`YardState`|`yard`|
|操車車両列|`YardCut`|`yard.cuts`|
|占有区間|`YardSpan`|`yard.cuts[].spans`|
|入換手順|`YardAction`|`yard.plan`|
|側線試験|`FacilityTrial`|`yard.facilityTrial`|

## 地図と停車場

線路・接続点・転てつ器の物理層と、その上に区間として乗る駅グループ・停車場、座標で置く特殊施設。

```mermaid
erDiagram
  "線路 Track" ||--o{ "接続口 TrackJunctionPort" : "接続点に口を出す"
  "接続点 TrackJunction" ||--|{ "接続口 TrackJunctionPort" : "2口以上を持つ"
  "線路群 TrackGroup" }o--o{ "線路 Track" : "平行敷設の束 trackIds"

  "駅グループ StationComplex" ||--o{ "停車場 Station" : "所属 complexId 任意"
  "駅グループ StationComplex" ||--o{ "特殊施設 SpecialFacility" : "所属 complexId 任意"
  "停車場 Station" ||--o{ "停車区間 StationSection" : "停車区間 sections"
  "停車区間 StationSection" }o--|| "線路 Track" : "trackId"

  "線路 Track" {
    string id PK
    TrackKind kind "本線 main or 側線 side"
    TrackGeometry geometry "直線 straight or 曲線 curve"
    Point points "線形の点列"
    TrackSpecification specification "軌間 レール 支持 路盤"
    TrackEngineering engineering "設計速度 最小半径 カント"
  }
  "接続点 TrackJunction" {
    string id PK
    Point position "接続位置"
    string kind "継目 joint または分岐器 turnout"
    string typeId "分岐器のみ必須。形式"
    string throughTrackId FK "分岐器のみ。直進側の接続口キー"
    string divergingTrackId FK "分岐器のみ。分岐側の接続口キー"
    string side "分岐器のみ。left or right"
  }
  "接続口 TrackJunctionPort" {
    string trackId FK "どの線路の口か"
    string location "始端 start, 終端 end, 途中 interior"
    number distanceM "線路始端からの距離"
  }
  "線路群 TrackGroup" {
    string id PK
    string name "束の名称"
    string trackIds FK "所属する線路"
  }
  "駅グループ StationComplex" {
    string id PK
    string name "名前だけを持つ構内のまとまり"
  }
  "停車場 Station" {
    string id PK
    string name "停車場の名称"
    StationRole role "役割7種"
    string complexId FK "所属グループ。グループ外は未設定"
    Point position "代表点"
    string unresolvedReason "停車範囲が未確定の理由"
    string basis "実測 source or 仮区分 layout"
    string note "注記"
  }
  "停車区間 StationSection" {
    string id PK
    string trackId FK "対象の線路"
    number startM "始点の距離"
    number endM "終点の距離"
  }
  "特殊施設 SpecialFacility" {
    string id PK
    string name "施設の名称"
    SpecialFacilityKind kind "転車台 turntable, ハンプ hump, 洗車機 washer"
    Point position "配置座標"
    string complexId FK "所属グループ。グループ外も許す"
  }
```

読みどころ。

- **停車場はID付き停車区間 `sections` だけを保存する。**止められる範囲は `usableSpans` が分岐支障・他停車場との間隔を除いて算出する。算出結果は保存せず、区間IDを振り直さない。
- **駅グループは名前だけ。**所属は子側の`complexId`が持ち、グループ外の停車場と特殊施設を許す。
- **`TrackGroup`は別系統。**平行敷設の編集用の束で、構内の所属とは無関係。
- **特殊施設は線路区間を持たない。**転車台・ハンプ・洗車機は座標だけで置き、所有や運転動作には関わらない。
- 旅客ホーム（`platform`）では停車区間の実測ホーム端をそのまま利用可能範囲にする。それ以外の役割は停車区間から利用可能範囲を算出する。
- **接続点は「点」、接続口はその点に集まる線路側の「口」。**どの線路が自分のどこで（始端・終端・途中と始端からの距離）その点に参加しているかを持つ。接続点は2口以上を必ず持つ。
- **接続点の種類が継目または分岐器である。**`kind`で区別し、分岐器だけが形式と直進側・分岐側・左右を持つ。別の分岐器ID・一覧は持たない。
- **接続口は接続点に埋め込む値である。**分岐器の直進側・分岐側は `ports[].trackId` をキーとして参照する。接続位置を重複保存せず、配列順にも依存しない。
- 詳細は[駅グループ・停車場・特殊施設](../features/station-complex-areas.md)。

## 運行計画と車両

最初に全体像を示し、その下に6つの詳細図を置く。同名の箱は同じ型を指し、詳細図の領域外の参照先は属性を省略する。formationIdから編成と運転編成へ2本の線を描く箇所は排他的な参照先を表し、両方へ同時に割り当てる意味ではない。

### 全体像

属性・中間の配列要素・任意参照を省いた概念図である。矢印は関係を読みやすい向きに描き、処理の実行順を意味しない。

```mermaid
flowchart TB
  subgraph planning[運行の計画]
    direction TB
    Line[路線] <-->|多対多：系統には路線1本以上| Service[運行系統：区間・直通先・サービスのまとまり]
    Service -->|1対多：運行をまとめる| Operation[運行：停車予定・経路・時刻・運転日]
    Duty[運用：担当する順番] -->|束ねる| Operation
  end
  subgraph execution[当日の実行]
    Execution[運行の実施：日付ごとの状態] -->|走行状態| Running[運行中列車：現在位置]
  end
  subgraph vehicles[車両の構成]
    Train[運転編成：核・連結順・固定方針] -->|構成| Formation[編成]
    Formation -->|構成| Unit[車両個体]
  end
  Operation -->|日付を指定して実施| Execution
  Train -->|一体で担当する| Execution
  Formation -.->|単独の場合に担当| Execution
  Operation -->|停車予定から参照| Section[停車区間・停止位置ルール]
  Section -.->|方向・運行系統・編成長から位置を解決| Execution
```

停車予定は停車区間を参照し、同じ要素に着発時刻を持つ。停止位置は区間のルールから算出し、無指定時は編成中央を区間中央へ合わせる。運行系統は区間・直通先・サービスで運行をまとめ、複数路線をまたげる。種別とは同一視しない。停車／通過は運行の停車予定で指定する。運用には既定編成と日付ごとの差替を指定できるが、この図では省略した。

運転編成 Train は編成をまとめた充当単位であり、核の位置と連結順は別である。固定組成は明示解除まで一体で扱い、構成編成へ別々の運行を持たせない。単独編成もそのまま充当できる。運行中列車 OperatingTrain は当日の走行状態である。

### 詳細

#### 1. 運行の停車予定・走行区間と停止位置

運行が停車予定と走行区間を別リストで所有する。通常はN地点に対してN−1区間を持つ。参照を使う場合はpartsに自前の停車予定ID列と相手の区間参照を保存し、legsは展開結果だけに持つ。停車場・停車区間・線路・接続点は地図側の参照先である。

```mermaid
erDiagram

  "運行 Operation" ||--o{ "停車予定 OperationStop" : "停車予定 stops"
  "運行 Operation" ||--o{ "走行区間 RouteLeg" : "走行区間 legs"
  "運行 Operation" ||--o{ "運行部分区間 OperationPart" : "parts 参照時のみ"
  "運行部分区間 OperationPart" }o--o| "運行 Operation" : "coupledの場合の参照先"
  "運行部分区間 OperationPart" {
    string kind "自前 own or 併結参照 coupled"
    string_array stopIds "自前の停車予定ID列"
    string operationId FK "基準運行"
    string fromStopId FK "基準運行の合流地点"
    string toStopId FK "基準運行の分割地点"
    number couplingOrder "基準0、前方負・後方正"
    string orientation "編成の相対向き"
  }
  "停車予定 OperationStop" }o--|| "停車区間 StationSection" : "sectionId 必須"
  "停車場 Station" ||--o{ "停車区間 StationSection" : "sections"
  "線路 Track" ||--o{ "停車区間 StationSection" : "trackId"
  "走行区間 RouteLeg" }o--o{ "線路 Track" : "通過線路 tracks"
  "走行区間 RouteLeg" }o--o{ "接続点 TrackJunction" : "通過接続点 junctionIds"

  "運行 Operation" {
    string id PK
    string name "運行名"
    string directionName "下り or 上り など"
    number lengthM "全長"
    string status "有効 active or 無効 invalid"
  }

  "停車予定 OperationStop" {
    string id PK
    number sequence "停車順。1始まり"
    string sectionId FK "停車区間のみを参照"
    CommercialStopType commercialType "停車 stop or 通過 pass"
    string arrivalTime "到着時刻"
    string departureTime "出発時刻"
    number dayOffset "日跨ぎ"
    number dwellSeconds "時刻未設定時の停車秒数"
  }

  "走行区間 RouteLeg" {
    number fromStopSequence "区間の始発停車順"
    number toStopSequence "区間の終着停車順"
    number totalDistanceM "区間距離"
  }
  "停車区間 StationSection" ||--o{ "停止位置ルール StopPositionRule" : "stopRules"
  "停止位置ルール StopPositionRule" }o--o| "運行系統 ServiceSystem" : "serviceSystemId 条件任意"
  "停止位置ルール StopPositionRule" {
    string direction "進入方向 forward or reversed"
    string serviceSystemId FK "運行系統の条件。省略は任意"
    number carCount "両数の条件。省略は任意"
    number minLengthM "編成実長の下限。省略は無制限"
    number maxLengthM "編成実長の上限。省略は無制限"
    string anchor "先頭 front, 中央 center, 最後尾 rear"
    number offsetM "区間始端からの基準位置"
  }
```

**停止位置のルール**

停車区間に条件付きルールを持たせる。位置は区間始端からの距離と先頭／編成中央／最後尾の基準で指定する。一致がなければ編成中央を区間中央へ合わせる。実際の位置は進入方向と編成長から算出し、停車予定へ保存しない。



条件が重なる登録は拒否し、優先順位は持たない。予約時・出発時に編成全体の利用可能範囲への包含を検査する。[操作と仕様](../features/stop-position-rules.md)。

#### 2. 路線・系統とダイヤ

路線と運行系統は多対多であり、系統は路線を1本以上持つ。系統1件に複数の運行をまとめる。運行1件の所属先は0〜1系統で、路線直属運行と所属指定は持たない。編集途中は空の系統と未所属運行も許す。着発時刻は各停車予定の属性である。

```mermaid
erDiagram

  "路線 Line" }|--o{ "運行系統 ServiceSystem" : "lineIds 路線1本以上"
  "運行系統 ServiceSystem" |o--o{ "運行 Operation" : "serviceSystemId 下書きは未所属可"
  "運行 Operation" ||--o{ "停車予定 OperationStop" : "停車予定 stops"

  "運行 Operation" {
    string id PK
    string name "運行名"
    string operationNumber "列車番号"
    string serviceSystemId FK "所属系統。下書きは省略可"
    ServiceCalendar calendar "運転日の指定"
    boolean requiresReview "経路変更で見直しが必要"
  }

  "停車予定 OperationStop" {
    string sectionId FK "対象の停車区間"
    string arrivalTime "到着時刻"
    string departureTime "出発時刻"
    number dayOffset "日跨ぎ"
  }

  "路線 Line" {
    string id PK
    string name "路線名"
    string color "表示色"
    number displayOrder "並び順"
  }

  "運行系統 ServiceSystem" {
    string id PK
    string_array lineIds FK "所属路線。1本以上"
    string name "系統名"
  }

```

#### 3. 車両運用と担当順

運行を担当順に束ね、日付ごとに単独編成または運転編成を自動充当する。同じ運用の途中では充当を変えない。既定編成は任意の固定指定、当日指定は自動充当結果または手動差替である。formationIdは単独編成・運転編成のいずれか一方を参照する。

```mermaid
erDiagram

  "車両運用 VehicleDuty" ||--|{ "運用の担当 VehicleDutyAssignment" : "担当順 assignments"
  "運用の担当 VehicleDutyAssignment" }o--|| "運行 Operation" : "operationId"
  "車両運用 VehicleDuty" }o--o| "編成 Formation" : "defaultFormationId 単独の場合"
  "車両運用 VehicleDuty" }o--o| "運転編成 Train" : "defaultFormationId 組成の場合"
  "運用の実施 VehicleDutyExecution" }o--|| "車両運用 VehicleDuty" : "vehicleDutyId"
  "運用の実施 VehicleDutyExecution" }o--o| "編成 Formation" : "formationId 単独の場合"
  "運用の実施 VehicleDutyExecution" }o--o| "運転編成 Train" : "formationId 組成の場合"

  "車両運用 VehicleDuty" {
    string id PK
    string name "運用名"
  }

  "運用の担当 VehicleDutyAssignment" {
    string operationId FK "担当する運行"
    number sequence "担当順"
    number serviceDayOffset "運用日の跨ぎ"
  }

  "運用の実施 VehicleDutyExecution" {
    string id PK
    string serviceDate "運転日 YYYY-MM-DD"
  }

```

#### 4. 当日の実行と走行中列車

ダイヤ上の運行、日付ごとの実施、地図上を動く列車を区別する。運行の実施から使用編成と走行中列車へつながる。

```mermaid
erDiagram

  "運行の実施 OperationExecution" }o--|| "運行 Operation" : "operationId"
  "運行の実施 OperationExecution" }o--o| "運用の実施 VehicleDutyExecution" : "vehicleDutyExecutionId"
  "運行の実施 OperationExecution" }o--o| "編成 Formation" : "formationId 単独の場合"
  "運行の実施 OperationExecution" }o--o| "運転編成 Train" : "formationId 組成の場合"
  "運行の実施 OperationExecution" }o--o| "運行中列車 OperatingTrain" : "operatingTrainId"
  "運行中列車 OperatingTrain" }o--|| "運行 Operation" : "operationId"
  "運行中列車 OperatingTrain" }o--o| "編成 Formation" : "formationId 単独の場合"
  "運行中列車 OperatingTrain" }o--o| "運転編成 Train" : "formationId 組成の場合"
  "運行中列車 OperatingTrain" }o--o| "運行中列車 OperatingTrain" : "coupledToTrainId 共有区間で追従"

  "運行の実施 OperationExecution" {
    string id PK
    string serviceDate "運転日 YYYY-MM-DD"
    OperationExecutionStatus status "計画 予約 運行中 終着 取消 失敗"
    number scheduledDepartureTimeMs "計画出発時刻"
    number currentStopSequence "現在の停車順"
  }

  "運行中列車 OperatingTrain" {
    string id PK
    string name "列車名"
    number speedKph "速度"
    string state "走行 running, 停車 dwelling, 終着 completed"
    string coupledToTrainId FK "併結中の基準列車。分割時に解除"
    number legIndex "走行中の区間"
    number distanceOnTraversalM "区間内の進行距離"
  }

```

#### 5. 車両個体・編成・運転編成

車両形式から個体、編成、運転編成への構成を表す。核は物理的な先頭を意味しない。coreFormationIdまたはcoreVehicleIdがあるTrainが運転に使える組成で、旧併結計画は有効化するまで充当しない。

```mermaid
erDiagram

  "事業者形式 OperatorVehicleClass" ||--o{ "車両個体 VehicleUnit" : "形式 operatorClassId"
  "編成 Formation" ||--|{ "編成内車両 FormationVehicle" : "連結順 vehicles"
  "編成内車両 FormationVehicle" }o--|| "車両個体 VehicleUnit" : "vehicleId"
  "運転編成 Train" ||--|{ "運転編成の構成 StockMember" : "併結 formations"
  "運転編成の構成 StockMember" }o--o| "編成 Formation" : "formationId の場合"
  "運転編成の構成 StockMember" }o--o| "車両個体 VehicleUnit" : "vehicleId の場合"
  "運転編成 Train" |o--o| "編成 Formation" : "coreFormationId 核は位置と別"
  "運転編成 Train" |o--o| "車両個体 VehicleUnit" : "coreVehicleId 核個体の場合"

  "事業者形式 OperatorVehicleClass" {
    string id PK
    string operatorId "事業者"
    string className "形式名"
    string baseVehicleDesignId "車両設計データのID"
  }

  "車両個体 VehicleUnit" {
    string id PK
    string operatorClassId FK "所属形式"
    string operatorNumber "車両番号"
  }

  "編成 Formation" {
    string id PK
    string name "編成名"
    string compositionPolicy "fixed または reconfigurable"
  }

  "編成内車両 FormationVehicle" {
    string vehicleId FK "連結する車両個体"
    Orientation orientation "向き"
  }

  "運転編成 Train" {
    string id PK
    string name "運転編成名"
    string coreFormationId FK "核となる編成。個体指定と択一"
    string coreVehicleId FK "核となる車両個体"
    string couplingPolicy "固定 fixed or 組替可能 reconfigurable"
    boolean retired "解除後に履歴だけ保持"
  }

  "運転編成の構成 StockMember" {
    string kind "formation または vehicle"
    string formationId FK "管理編成を使う場合"
    string vehicleId FK "未所属個体を使う場合"
    Orientation orientation "向き"
  }

```

#### 6. 車両列・留置配置・操車指示

停止中の単独編成または運転編成を、どの停車場のどの線路位置へ置くかを表す。formationIdは管理編成・運転組成・未所属の車両個体のうち必ず一つだけを指す。固定組成の構成編成は別々に配置しない。運行計画や当日の実施とは別の配置状態である。

```mermaid
erDiagram

  "車両列 VehicleRow" ||--|{ "列内車両 FormationVehicle" : "実際の連結順"
  "列内車両 FormationVehicle" }o--|| "車両個体 VehicleUnit" : "vehicleId"
  "留置配置 VehiclePlacement" ||--|| "車両列 VehicleRow" : "個体列を導出"
  "運行中列車 OperatingTrain" ||--o| "車両列 VehicleRow" : "実際に合流済みの列を導出"
  "操車車両列 YardCut" ||--|| "車両列 VehicleRow" : "vehiclesを保存"
  "操車指示 YardAction" }o--|| "操車車両列 YardCut" : "対象cutId"
  "操車車両列 YardCut" ||--|{ "占有区間 YardSpan" : "spans"
  "占有区間 YardSpan" }o--|| "線路 Track" : "trackId"
  "留置配置 VehiclePlacement" }o--o| "車両個体 VehicleUnit" : "formationId 個体の場合"
  "留置配置 VehiclePlacement" }o--o| "編成 Formation" : "formationId 単独の場合"
  "留置配置 VehiclePlacement" }o--o| "運転編成 Train" : "formationId 組成の場合"
  "留置配置 VehiclePlacement" }o--|| "停車場 Station" : "stationId"
  "留置配置 VehiclePlacement" }o--|| "線路 Track" : "trackId"

  "留置配置 VehiclePlacement" {
    string id PK
    number centerDistanceM "編成中心の距離"
    number occupiedStartDistanceM "占有の始点"
    number occupiedEndDistanceM "占有の終点"
    string orientation "順方向 forward or 逆方向 reversed"
  }

```

車両列は実際の連結順を読む共通ビューであり、独立した二重の台帳ではない。操車中だけはYardCut.vehiclesにその順を保存する。YardCut.idとFormation.idは独立している。解結・連結で管理編成の所属を変更せず、明示的な再組成だけが所属を更新する。操車指示は通常運行を生成しない。

機関車交換では客車側の運行Pを全区間に置き、L1はPのA→B、L2はB→C、L3はC→Dを参照する。運行は合計4件で、運用の担当単位は各運行1件のままである。

[車両列と機関車交換の仕様](../features/stock-rows-and-locomotive-exchange.md)。

[自動充当・区間参照と固定組成の仕様](../features/operating-formations.md)。

## 実データでの件数

東上線の`osm-tobu-tojo-areas`での件数（2026-11-14にセーブを整理する前の測定値）。再取込後に測り直す。

|対象|件数|
|---|---:|
|駅グループ|12|
|停車場|71|
|特殊施設|0|
|線路|266|
|転てつ器|379|

停車場71の内訳は旅客ホーム46・留置線12・引上げ線2・保守用側線1・検修・作業線10。うち24がいずれかの駅グループに所属し、47はグループ外である。特殊施設は生成設定に無いため0件。

## 図に出ていないもの

- `MapState`の`next*Id`カウンタ群。ID発行の採番で、実体ではない。
- 旧世代（v10期）の別名（`operationRoutes`・`servicePatterns`・`stopPatterns`・`trainRuns`）。**v18で廃止した。**v22では経路も運行へ統合し、正本は`operations`・`serviceSystems`・`operationExecutions`で、読み込み時に別名と採番を落とす。経緯は[旧世代の廃止](../tasks/2026-11-14_remove-legacy-service-generation.md)。
- `data/`配下のデータ定義（軌間・レール形式・転てつ器型・車両設計）。保存には含まれず、IDで参照する。[データ定義の入口](../../data/README.md)。
- `SimulationClock`・`Camera`・`Viewport`。実体間の関係を持たない。
- v16まであった通路（`StationPassage`）。v17で廃止し、移行時に割り当てを捨てる。経緯は[通路の廃止と特殊施設の追加](../designs/special-facilities-without-passages.md)。
