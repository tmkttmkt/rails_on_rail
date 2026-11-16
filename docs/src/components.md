---
md_class: status
id: doc-src-components
type: reference
updated: 2026-11-14
---

# コンポーネント図

どこを触ると何に波及するかを見るための図。1枚に詰めると線が交差して読めないため、**全体・UIの内側・シミュレーションの内側**の3枚に分けている。

- **箱**は読める名前で書いている。対応するパスとファイルは[群の中身](#群の中身)で引く。
- **矢印**は`import`の向き、数字は`import`文の本数。2026-11-14時点の`src`配下を機械的に数えた実測値である。同じモジュールを2回`import`している箇所はその分数える。
- **数はゲーム本体だけで数えている。**`src`にはゲームから呼ばれず生成スクリプトとテストだけが使う4ファイルがあり、これを除外している。[ゲーム本体から呼ばれないファイル](#ゲーム本体から呼ばれないファイル)を参照。
- **破線**は型だけの参照、または現在どこからも呼ばれていない経路で、実行時の依存はない。
- 生成スクリプトと開発サーバーはゲーム本体の構造ではないため、この図には出さない。[保存と読込の経路](flows.md)で扱う。

## 1. 全体

```mermaid
flowchart LR
  MAIN["メイン"]
  UI["UI"]
  SIM["シミュレーション"]
  CAT["カタログ"]
  DEF["データ定義"]
  SAVES["セーブJSON"]

  MAIN -->|15| UI
  MAIN -->|11| SIM
  MAIN -->|1| CAT
  UI -->|46| SIM
  UI -->|3| CAT
  SIM -->|15| CAT
  CAT -.->|"型だけ 1"| SIM
  CAT --> DEF
  SIM <--> SAVES
```

|箱|パス|役割|
|---|---|---|
|メイン|`src/main.ts`|ゲーム状態を1つ持ち、命令を実行して画面を更新する|
|UI|`src/ui`|状態を読んで画面を作り、操作を命令へ変える|
|シミュレーション|`src/simulation`|ゲーム規則。型・命令・検証・計算|
|カタログ|`src/data`|**コード。**データ定義を読み込み、検証して型で引けるようにする|
|データ定義|`data/`|**人が書くYAML。**規格・シナリオ設定・制度データ|
|セーブJSON|`saves/`|保存形式v25のマップ|

`カタログ`と`データ定義`は層が違う。カタログは`src/data`の6ファイルの**TypeScript**で、`data/`配下のYAMLを`?raw`で読み込み、`formatVersion`と値を検証してから公開する。

依存は`データ定義 → カタログ → シミュレーション → UI → メイン`の一方向に流れる。**シミュレーションからUI・メインへの`import`は0本。**逆向きが1本入った時点でこの性質は失われる。

### データ定義の中身

`data/`は35ファイルある。規格だけではなく、シナリオ設定と制度データも同じ場所にある。

|領域|本数|読む側|
|---|---:|---|
|`track/`（軌間・レール・路盤・支持方式・プリセット・転てつ器）|6|カタログ（`trackCatalog`）|
|`vehicles/`（機関車・動力車・客車・貨車・ブレーキ・連結器・製造者）|7|カタログ（`vehicleCatalog`）|
|`vehicles/formation-templates.yaml`|1|カタログ（`formationTemplateCatalog`）|
|`track/stabling.yaml`（留置の必要線路間隔）|1|カタログ（`stablingConfig`）|
|`yard/prototype.yaml`（入換試作の設定）|1|カタログ（`yardConfig`）|
|`yard/facility-trial.yaml`（側線試験の設定）|1|カタログ（`facilityTrialConfig`）|
|`maps/`（地図の生成設定）|4|**生成スクリプトだけ。**ゲーム本体は読まない|
|`legal/`（法制度・違反・特例・取締方針）|4|**まだ誰も読まない。**領域とデータだけ定義済み|
|`sources.yaml`（出典）|1|読まない。記録用|
|README|7|—|

読み取りの規約は[データ定義の入口](../../data/README.md#読み取り規約)にある。

## 2. UIの内側

**上部タブ11個から、それを描くファイルまでを1枚にした。**この図だけ矢印の意味が違い、`import`の本数ではなく**「使う」の関係**を示す。タブが出すパネル、パネルが使う部品である。`import`の実数は[どのタブがゲーム規則のどこを呼ぶか](#どのタブがゲーム規則のどこを呼ぶか)で引く。

タブの切替（`appMode`）とパネルの配線はすべてメインにある。パネル同士の横のつながりは8本しかなく、どのパネルも他のタブを知らない。

```mermaid
flowchart TB
  MAIN["メイン"]

  subgraph TABS["上部タブ 11"]
    TMAP["地図"]
    TCON["建設"]
    TLINE["路線・系統"]
    TROUTE["経路"]
    TSCH["運行"]
    TDUTY["運用"]
    TYARD["操車"]
    TFAC["施設"]
    TVEH["車両"]
    TMNG["経営 未実装"]
    TSTAT["統計 未実装"]
  end

  subgraph PANELS["パネル 10ファイル"]
    PCON["駅編集の操作欄"]
    PSIDE["側線登録と試験"]
    PLINE["路線と系統の編集"]
    PROUTE["停車順と経路"]
    PSCH["時刻の編集"]
    PDUTY["一日の仕事の編集"]
    PYARD["入換の操作"]
    PIDX["施設一覧"]
    PCPX["駅グループの編集"]
    PFLEET["車両と編成"]
    PPLACE["停車場エディタ"]
    PSPEC["設備エディタ"]
  end

  subgraph PARTS["部品 2ファイル"]
    EPRE["発車前の判定"]
    EFVIEW["車両タブのUI状態"]
  end

  subgraph COMMON["全タブ共通 2ファイル"]
    DRAW["地図描画"]
    KEYS["キー割当"]
  end

  MAIN --> TMAP
  MAIN --> TCON
  MAIN --> TLINE
  MAIN --> TROUTE
  MAIN --> TSCH
  MAIN --> TDUTY
  MAIN --> TYARD
  MAIN --> TFAC
  MAIN --> TVEH
  MAIN --> TMNG
  MAIN --> TSTAT
  MAIN --> DRAW
  MAIN --> KEYS

  TCON --> PCON
  TCON --> PSIDE
  TLINE --> PLINE
  TROUTE --> PROUTE
  TSCH --> PSCH
  TDUTY --> PDUTY
  TYARD --> PYARD
  TFAC --> PIDX
  TFAC --> PCPX
  TFAC --> PPLACE
  TFAC --> PSPEC
  TVEH --> PFLEET

  PROUTE --> EPRE
  PSCH --> EPRE
  PDUTY --> EPRE
  PFLEET --> EFVIEW
  PIDX --> PPLACE
  PIDX --> PSPEC
  PCPX --> PPLACE
  PCPX --> PSPEC
```

読みどころ。

- **タブ11個のうち、パネルを持たないのが3個。**`地図`はモード固有の処理がなく、`経営`・`統計`はボタンが`disabled`の空席である。
- **施設タブだけが4パネルに分かれる。**選択状態で一覧・駅グループ・停車場・設備の4画面へ切り替わる。同じ描画先を使うため、署名の先頭にタグを入れて区別している。
- **停車場エディタと設備エディタは二重に使われる。**施設タブが直接出すほか、施設一覧と駅グループの中からも呼ばれる（`import`4本）。
- **発車前の判定は経路・運行・運用の3つが共有する。**経路の成立条件を1箇所に集めている。
- **地図描画とキー割当はタブに属さない。**地図はどのモードでも描かれ、キー割当は全画面共通である。

### 図の箱とファイルの対応

|図の箱|ファイル|
|---|---|
|駅編集の操作欄|`src/ui/stationConstructionPanel.ts`|
|側線登録と試験|`src/ui/facilityPanel.ts`|

`側線登録と試験`は2つの機能が同居した**検証用のパネル**である。側線を停車場として登録する操作と、仮想の保守車（12 m・1067 mm）を置いて本線へ出て戻る往復試験を動かす操作を持つ。試験は`npm run verify:siding-trial`と同じものをUIから動かす仕組みで、設定は[`data/yard/facility-trial.yaml`](../../data/yard/facility-trial.yaml)にある。詳細は[側線の停車場登録と保守車の往復試験](../features/siding-facilities.md)。

**この試験は`state.yard`（操車の試作状態）の上で動く。**つまり操車の機構が建設タブにも出ている。走行中のカメラ追従は地図タブにも分岐があり（`appMode === "map"`の追従）、1つの試験機能が3つのタブへまたがっている。置き場所の再編は[長期課題](../planning/yard-tab-placement.md)として後回しにしてある。
|路線と系統の編集|`src/ui/linePanel.ts`|
|停車順と経路|`src/ui/routePanel.ts`|
|時刻の編集|`src/ui/schedulePanel.ts`|
|一日の仕事の編集|`src/ui/vehicleDutyPanel.ts`|
|入換の操作|`src/ui/yardPanel.ts`|
|施設一覧|`src/ui/facilityIndexPanel.ts`|
|駅グループの編集|`src/ui/stationComplexPanel.ts`|
|停車場エディタ|`src/ui/stationPlacePanel.ts`|
|設備エディタ|`src/ui/specialFacilityPanel.ts`|
|車両と編成|`src/ui/fleetPanel.ts`|
|発車前の判定|`src/ui/uiHelpers.ts`|
|車両タブのUI状態|`src/ui/fleetView.ts`|
|地図描画|`src/ui/renderer.ts`|
|キー割当|`src/ui/keybindings.ts`|

### 上部タブは何をする場所か

図の箱はファイルなので、タブの役割は図から読み取れない。画面側の役割はこの表で引く。

|タブ|`appMode`|そこで何ができるか|作る・変える実体|
|---|---|---|---|
|地図|`map`|**見るだけ。**モード固有の操作はない。`F1`でここへ戻る|—|
|建設|`construction`|線路を敷く、駅を置く、駅の範囲を編集する、側線を停車場として登録して保守車の往復試験をする|`Track` `Station` `TrackGroup`|
|路線・系統|`line`|路線を作り、その下に運行系統を作る（名前・色・表示順）|`Line` `ServiceSystem`|
|経路|`route`|停車順を決め、走行区間を経路探索で確定する。接線連続性の発車前検査つき|`Route`|
|運行|`schedule`|経路に時刻を付ける（着発時刻・運行日）|`Operation`|
|運用|`vehicleDuty`|1編成の一日の仕事として運行を並べる|`VehicleDuty`|
|操車|`yard`|入換の試作。連結・解結・移動を手で動かす|`YardState`|
|施設|`facility`|駅グループ・停車場・特殊設備を一覧から探して編集する|`StationComplex` `Station` `SpecialFacility`|
|車両|`vehicle`|車両と編成を取得し、編成を組み、駅へ配置し、発車させる|`FleetState` `VehiclePlacement` `OperationExecution`|
|経営|`management`|**未実装。**タブのボタンが`disabled`|—|
|統計|`statistics`|**未実装。**タブのボタンが`disabled`|—|

### なぜタブから役割が感じ取れないのか

タブ名が`Line`・`ServiceSystem`→`Route`→`Operation`→`VehicleDuty`という型の階層をそのまま並べているのは意図どおりである。**各階層を直接編集する画面が必要だからで、ここは変えない。**感じ取れない原因は別のところにある。

1. **モード固有の説明文がない。**これが一番効いている。道具（線路敷設・駅設置・駅編集・配置）には`toolText`から「直線は2点、曲線は始点・初期方向・各区間終点を指定します」のような手順が出る。一方タブを選んだときは`#mode-label`にタブ名が再掲されるだけで、`#instruction`は全モード共通の「クリックで選択、ドラッグで移動」になる。**タブは名前以外に何も語らない。**道具にある仕組みがモードには無い。
2. **工程の順序と前提が画面に出ていない。**`路線・系統`→`経路`→`運行`→`運用`→`車両`で発車まで届くが、どのタブから始めるか、前のタブが済んでいないと何ができないかは画面に書かれていない。経路の発車前検査のような「今これはできる／できない」の判定は[部品](#図の箱とファイルの対応)に揃っているので、出す場所がないだけである。
3. **11個のうち2個が`disabled`の空席**（`経営`・`統計`）。並びに未実装が混ざると、全体が何の集まりなのかの手がかりを失う。
4. **1個は役割がない。**`地図`タブはモード固有の処理を持たず、実質「他のタブを解除した状態」である。
5. **パネルの作りが2種類ある。**[契約](#パネルの2つの契約)が違うため、同じタブバーの下でも操作の手触り（即時反映か、メイン経由か）が揃わない。

一番安く効くのは1である。`toolText`と同じ形で`modeText`を足し、タブごとに「ここで何をするか」と前提条件を`#instruction`へ出せばよい。2は各タブへ工程の位置（5工程のうち何番目か）と前提の充足を出す案になる。どちらもUIの設計判断なので、やるなら指示がほしい。

### パネルの2つの契約

同じ「パネル」でもメインとのつなぎ方が2種類ある。どちらで書くかで、命令の出し方とUI状態の置き場所が変わる。

|契約|形|UI状態|イベント|命令|
|---|---|---|---|---|
|HTMLを返す|`renderXxxLeftPanel(state, uiState): string`をメインが`innerHTML`へ貼る|メインが`XxxUiState`として保持|メインの委譲で拾う|メインの`dispatch`|
|自分で描く|`renderXxxPanel(root, state, …, command)`がDOMを作る|パネル内かメイン側の選択状態|パネルが自分で張る|`command`コールバックで返す|

「自分で描く」側は`root.dataset.signature`で再構築を抑えている。入力途中のフォームを壊さないため。**施設タブの4パネルがこちらなので、施設だけが`命令の入口`を直接`import`して命令を組み立てている**（4本）。他のタブはメインの`dispatch`へ渡す。

### パネルの契約の割り当て

|契約|タブ|パネル|
|---|---|---|
|HTMLを返す|路線・系統／経路／運行／運用／車両|`linePanel` `routePanel` `schedulePanel` `vehicleDutyPanel` `fleetPanel`|
|自分で描く|建設／操車／施設|`stationConstructionPanel` `facilityPanel` `yardPanel` `facilityIndexPanel` `stationComplexPanel` `stationPlacePanel` `specialFacilityPanel`|

### どのタブがゲーム規則のどこを呼ぶか

数字は`import`文の本数。空欄は依存なし。

|タブ・画面|状態の型|命令の入口|停車場と構内|経路とダイヤ|運転の実行|線形と幾何|車両と編成|カタログ|
|---|---:|---:|---:|---:|---:|---:|---:|---:|
|施設|4|4|2||1|||
|運行計画（路線・経路・運行・運用）|6|||7||||
|地図描画|2||1||2|3||1|
|車両|2|||1|||1|2|
|建設|2||1|||||
|操車|1||||2||||
|発車前の判定（部品）|2|||2||||

読みどころ。

- **メインが15本すべてのUIファイルを`import`している。**UI同士は8本だけ。パネルを足すときは必ずメインに触る必要があり、ここが最も衝突する。
- **`facilityPanel`は名前は施設だが建設タブのパネル。**側線の登録と保守車の往復試験だけを持つ。役割・所属の編集は施設タブ側にある。
- **地図描画はもう「命令の入口」を見ていない。**以前は`commands.ts`に同居していた線形合わせの関数を取るために1本`import`していた。その関数群は`trackBundle.ts`へ移した。
- **建設のパネルはほとんど規則を見ていない。**線路敷設の実処理はメインが持っていて、パネルは操作欄だけを作る。例外は側線登録と試験が`facilities`を1本見ていることだけ。
- 車両タブが`カタログ`を直接見ている（2本）。車両設計の規格を引くためで、状態は変えない。

## 3. シミュレーションの内側

9つの群に分かれる。「状態の型」はほぼ全群から参照されるため、矢印は本数の多いものだけ描いている。

```mermaid
flowchart TB
  CMD["命令の入口"]
  SAVE["保存と検証"]
  PLACE["停車場と構内"]
  PLAN["経路とダイヤ"]
  RUN["運転の実行"]
  GEO["線形と幾何"]
  FLEET["車両と編成"]
  CHECK["参照の検査"]
  TYPE["状態の型"]

  CMD -->|5| PLAN
  CMD -->|4| PLACE
  CMD -->|3| RUN
  CMD -->|3| GEO
  SAVE -->|3| PLACE
  SAVE -->|2| TYPE
  PLACE -->|6| GEO
  PLACE -->|5| TYPE
  PLACE -->|4| RUN
  PLAN -->|13| TYPE
  RUN -->|6| TYPE
  RUN -->|5| GEO
  RUN -->|3| FLEET
  GEO -->|4| TYPE
  CHECK -->|1| TYPE
```

読みどころ。

- **「命令の入口」から4つの群へ散る。**`commands.ts`は受け取った命令を領域別の群へ振り分ける交換台である。
- **「停車場と構内」から「線形と幾何」へ6本。**停車範囲の算出が分岐支障の計算に強く依存している。
- **「保存と検証」が「停車場と構内」を呼ぶ**（3本）。`validateMapState`が領域ごとの`validate*`を呼び出す構造。
- **「経路とダイヤ」から「状態の型」へ13本。**8ファイルが型を共有していて、型を変えるとここが一番広く響く。
- 「参照の検査」はゲーム本体では`guards`1ファイルだけ。削除・短縮の可否判定を担う。`inspection`は地図生成スクリプトとテストしか使わない。

## 群の中身

|層|群|パス|ファイル|数|
|---|---|---|---|---:|
|UI|地図描画|`src/ui/`|`renderer`|1|
|UI|建設|`src/ui/`|`stationConstructionPanel` `facilityPanel`|2|
|UI|施設|`src/ui/`|`facilityIndexPanel` `stationComplexPanel` `stationPlacePanel` `specialFacilityPanel`|4|
|UI|運行計画|`src/ui/`|`linePanel` `routePanel` `schedulePanel` `vehicleDutyPanel`|4|
|UI|車両|`src/ui/`|`fleetPanel` `fleetView`|2|
|UI|操車|`src/ui/`|`yardPanel`|1|
|UI|UI共通|`src/ui/`|`uiHelpers` `keybindings`|2|
|シミュレーション|状態の型|`src/simulation/`|`model` `serviceModel`|2|
|シミュレーション|命令の入口|`src/simulation/`|`commands`|1|
|シミュレーション|保存と検証|`src/simulation/`|`persistence`|1|
|シミュレーション|停車場と構内|`src/simulation/`|`stationPlaces` `stationStopEditing` `specialFacilities` `facilities` `osmStationPlatforms`|5|
|シミュレーション|線形と幾何|`src/simulation/`|`geometry` `stabling` `directedPath` `trackBundle`|4|
|シミュレーション|経路とダイヤ|`src/simulation/`|`pathfinding` `routeDomain` `lineServiceSystem` `operationSchedule` `vehicleDuty` `serviceCommands` `serviceInspection` `selectors`|8|
|シミュレーション|運転の実行|`src/simulation/`|`trainRun` `operations` `yard` `yardFleet` `yardScenario`|5|
|シミュレーション|車両と編成|`src/simulation/`|`fleet`|1|
|シミュレーション|参照の検査|`src/simulation/`|`guards`|1|
|カタログ|カタログ|`src/data/`|`trackCatalog` `vehicleCatalog` `formationTemplateCatalog` `yardConfig` `stablingConfig` `facilityTrialConfig`|6|
|（本体外）|ツール専用|`src/simulation/`|`specs` `inspection` `stationImportRange` `stationPartition`|4|

UIの図だけ、群ではなくファイル単位で描いている。対応は[図の箱とファイルの対応](#図の箱とファイルの対応)にある。

単独で大きいファイルと、その規模。

|ファイル|何をするか|行数|
|---|---|---:|
|`src/main.ts`|ゲーム状態を1つ持ち、命令を実行して画面を更新する|3421|
|`src/simulation/commands.ts`|命令を受ける唯一の入口。領域別の群へ振り分ける|1371|
|`src/simulation/persistence.ts`|保存・読込と状態の検証。古い保存形式の移行|1247|
|`src/ui/renderer.ts`|状態を読んでCanvasに地図を描く|657|
|`src/simulation/model.ts`|保存される状態の型を定義する。28種|406|

### ゲーム本体から呼ばれないファイル

`src`配下にあるが、`main.ts`からの`import`をたどると到達しない4ファイル。図と本数からは除外している。

|ファイル|誰が使うか|
|---|---|
|`src/simulation/inspection.ts`|地図生成スクリプト5本とテスト3本。地図の半径・未接続端・近接の検査|
|`src/simulation/stationPartition.ts`|停車場分割スクリプト2本とテスト1本|
|`src/simulation/stationImportRange.ts`|OSM取込スクリプト2本とテスト1本|
|`src/simulation/specs.ts`|**テスト1本だけ。**ゲームもスクリプトも使わない|

スクリプト専用のロジックが`src/simulation`に同居しているため、「シミュレーションの群」を数えるとゲームの実態より大きく見える。`data/maps`を生成スクリプト専用と書き分けたのと同じ区別が、コード側にはまだない。

## 構造の歪み

図を描くために機械的に数えた結果見つかった、設計の説明と実装が食い違っていた箇所。2026-11-14に一通り直した。

### 旧世代（v10期）の運行計画モデルを廃止した

`MapCommand`の12命令（`servicePattern.*`6種・`operationRoute.*`2種・`trainRun.*`2種・`line.addServicePattern`・`line.removeServicePattern`）と、`MapState`の別名4つ（`operationRoutes`・`servicePatterns`・`stopPatterns`・`trainRuns`）を削除した。保存形式はv18。経緯と範囲は[Task](../tasks/2026-11-14_remove-legacy-service-generation.md)にある。

**別名は危険だった。**v10→v11移行が別名を削除するため、移行済みのセーブでは`undefined`になるのに、ゲーム側が別名を権威として読む箇所が6つ残っていた。

|症状|原因|
|---|---|
|旧セーブを読んだあと線路や駅を撤去すると、**運行中の列車が全部消えた**|整合性回復が別名を走査し「経路0本」と判定|
|旧セーブでは**1刻み60秒の上限しか効かず**、予約済み運行の出発時刻を跨ぐ恐れがあった|時間進行が別名から次の発車時刻を探していた|
|旧セーブでは**地図の経路破線・経路選択欄・車両タブの経路一覧に経路が出なかった**|3箇所が別名を読んでいた|
|発車予約の経路名が**`undefined`と表示されていた**|存在しない`OperationExecution.routeId`を読んでいた|

型を付ける作業がこの6箇所をあぶり出した。`Record<string, any>`のままでは、別名を権威にするコードが型の時点で引っかからなかった。

### ほかに直したもの

1. **単一入口の型の穴を埋めた。**`commands.ts`の`any`は21箇所から0になった（1670行→1371行）。
2. **`trainRun.ts`の旧名エイリアスを削除した。**`as any`4本と`input: any`の2関数はどこからも呼ばれていなかった（420行→351行）。
3. **線形合わせの関数群を[`trackBundle.ts`](../../src/simulation/trackBundle.ts)へ移した。**平行敷設の束の対応付けと座標補正だけを持つモジュールで、地図描画は命令の入口を見なくなった。
4. **死蔵していた`src/ui/operationPanel.ts`（428行）を削除した。**運行タブは`schedulePanel`が描いている。
5. **`guards.ts`の重複した保護ブロック2つを削除**し、`assertServicePatternCanBeDeleted`を`assertServiceSystemCanBeDeleted`へ改名した（120行→100行）。
6. **`Route.servicePatternId`・`Route.directionId`を削除した。**どのセーブにも入っておらず、誰も読んでいなかった。

### 残っているもの

1. **`model.ts`は純粋な型モジュールではない。**`createInitialState`が`fleet.ts`の`createInitialFleetState`を値として呼ぶため、「状態の型」から「車両と編成」へ実行時の依存が1本ある。
2. **`facilityPanel.ts`の名前とタブが一致しない。**施設タブではなく建設タブのパネルである。
3. **`any`は`persistence.ts`に43箇所。**古い保存形式を読む移行処理で、性質上やむを得ない部分が大きい。残りは`selectors`6・`inspection`5・`serviceInspection`3・`routePanel`2・`main`2・`renderer`1。
4. **ツール専用の4ファイルが`src/simulation`に同居している。**[ゲーム本体から呼ばれないファイル](#ゲーム本体から呼ばれないファイル)のとおり。

## 規模の偏り

**メインが3421行で、ゲーム状態と全パネルの配線を一手に持っている。**`state`・`camera`・`appMode`と30個近い可変変数、`dispatch`・`updateUi`・`frame`がここにある。AIに「UIを直して」と指示すると、ほぼ必ずこのファイルに入る。最も衝突しやすい場所である。

**`model.ts`はシミュレーション内の43箇所と、16個のUIのうち15個から参照されている。**型を1つ変えると広く波及する。[保存形式v17の統合](../tasks/2026-11-14_station-places-ideal-structure.md)で`Station`を変えたときも、`pathfinding`・`routeDomain`・`trainRun`・`operations`・`guards`が`stopPoints`しか見ていなかったため波及を限定できた。

**唯一の逆流はカタログ→シミュレーションの1本。**`src/data/formationTemplateCatalog.ts`が`fleet.ts`の`Orientation`型だけを参照している。型のみで実行時依存はない。

## AIへ指示を出すときの勘所

- **範囲は群で切る。**「施設の4ファイルだけ」「経路とダイヤの8ファイルだけ」と言えば衝突しない。層で切るより細かく、ファイル名を並べるより短い。
- **メインは1エージェントに限る。**全タブの配線がここに集まるため、並行させると必ず衝突する。
- **パネルを足すときは契約を先に決める。**HTMLを返す型か、自分で描いて命令を返す型か。混ぜると状態の置き場所が二重になる。
- **「状態の型」を触らせる前に影響範囲を測らせる。**特に「経路とダイヤ」（13本）と「停車場と構内」（5本）へ響く。
- **「保存と検証」は最後に必ず通る。**新しい実体を足したら`validateMapState`から呼ぶ`validate*`も足させる。忘れると保存で落ちる。
- **「参照の検査」を忘れさせない。**削除・短縮の可否はここにあり、命令側だけ直すと参照中のものを壊せてしまう。

## 関連

- [MapStateの実体関係](data-model.md) — 状態の型とID参照
- [モジュールが公開するもの](module-api.md) — 各モジュールの関数と型
- [主要な流れ](flows.md) — 操作・時間進行・保存の順序
- [ui モジュール](ui.md) / [simulation モジュール](simulation.md)
