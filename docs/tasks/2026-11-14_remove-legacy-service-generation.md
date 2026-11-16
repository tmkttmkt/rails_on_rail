---
md_class: history
created: 2026-11-14
status: review
---

# Task: 旧世代（v10期）の運行計画モデルを廃止する

## 目的と判断

構造図を作るために`src`配下の依存を機械的に数えた結果、v10期の運行計画モデルが命令・状態・テストに残っていることが判明した。ユーザー指定により「旧世代は基本消していい」と確定したため廃止する。

旧世代の正体は次のとおりである。

- `MapCommand`の12命令（`servicePattern.*`6種・`operationRoute.*`2種・`trainRun.*`2種・`line.addServicePattern`・`line.removeServicePattern`）。すべて`payload: any`で型検査が効かなかった。`servicePattern.*`はゲームが読まない並行データを書き、`line.*ServicePattern`は何もせず成功を返していた。発行していたのはv10期のテスト2本だけである。
- `MapState`の別名4つ（`operationRoutes`・`servicePatterns`・`stopPatterns`・`trainRuns`）とその採番4つ。正本は`routes`・`serviceSystems`・`operationExecutions`。

別名は危険だった。v10→v11移行が別名を削除するため、移行済みのセーブでは`undefined`になるのに、ゲーム側が別名を権威として読む箇所が6つ残っていた。

## 責任範囲と完了条件

- 旧世代の12命令とハンドラ、別名への書き込みを除去する。
- 別名を読んでいたゲーム側を正本へ向け直す。
- `MapState`から別名4つと採番4つを削除し、保存形式をv18へ上げて読み込み時に落とす。
- v10期のテスト2本を現行の命令・関数へ書き換える。ガードの検査（`ERR_REFERENCED_BY_ROUTE`・`ERR_TRACK_REFERENCED`・`ERR_REFERENCED_BY_ACTIVE_RUN`）はこの2本にしか無いため、消さずに移す。
- ローカルの全セーブが読み込めることを確認する。

## 関連

[コンポーネント図](../src/components.md) / [MapStateの実体関係](../src/data-model.md) / [並行実装の設計](../designs/line-operation-parallel-implementation.md)

## 実装結果

### 直した不具合（別名を権威にしていた箇所）

- `removeInvalidRoutesAndTrains`が別名を走査していたため、移行済みのセーブで線路・駅を撤去すると運行中の列車が全部消えた。正本`state.routes`で判定する。
- `simulation.tick`が別名から次の発車時刻を探していたため、移行済みのセーブでは1刻み60秒の上限しか効かず、予約済み運行の出発時刻を跨ぐ恐れがあった。`operationExecutions`を見る。
- 地図の経路描画（`renderer`）・経路選択欄（`main`）・車両タブの発車経路一覧（`fleetPanel`）が別名を読んでいたため、移行済みのセーブでは経路が出なかった。
- 車両タブの発車予約表示が`OperationExecution.routeId`という存在しないフィールドを読み、経路名が`undefined`と表示されていた。`operationId`から`Operation`・`Route`をたどる。
- 停車範囲の編集ガードの別名フォールバックを除去した。正本側の判定だけで足りる。

### 廃止したもの

- 12命令とそのハンドラ、`LegacyCommand`型、`line.*ServicePattern`の空ハンドラ。`commands.ts`は1553行→1371行、`any`は0件を維持。
- `MapState`の別名4つ・採番4つ・`LegacyServicePattern`・`LegacyStopPattern`型。
- `guards.ts`の「Legacy trainRun protection」2ブロック（直上の`operationExecutions`版と重複）。`assertServicePatternCanBeDeleted`を`assertServiceSystemCanBeDeleted`へ改名し、別名エクスポートを削除した（120行→100行）。
- `selectors.getServicePatternsByLine`と`getLines`の別名併合。`servicePatternIds`は`serviceSystemIds`へ改名した。
- `Route.servicePatternId`・`Route.directionId`（どのセーブにも入っておらず、誰も読んでいない）。`buildOperationRoute`の同名payloadも削除した。
- `inspectOperationRoute`の引数を`serviceSystemId`へ改名し、`directionId`を削除。エラーコードは`ERR_SERVICE_SYSTEM_NOT_FOUND`とした。
- `uiHelpers`の旧世代ラッパー`getPreflightInspectionResult`・`getExecutionPreflightInspection`（ゲーム未使用）。

### 保存形式v18

`normalizeVersion17`を追加し、別名4つと採番4つを削除する。v16以前の移行はv17を経てv18へ連結する。移行の内部処理はセーブJSONを直接読むため、別名を読む既存の移行コードはそのまま動く。

### テスト

- `tests/lineDomain.test.ts`（7件）を現行の命令へ書き換えた。`line.create`＋`serviceSystem.create`＋`route.create`＋`fleet.dispatch.reserve`／`operation.create`＋`execution.reserve`で同じ7観点を検査する。
- `tests/lineAndOperationUi.test.ts`から旧世代の運行方向コマンドの1件を削除し、発車前検査は現行の`getRoutePreflightInspection`へ移した。UI補助関数の検査2件はそのまま残る。
- `tests/routeCleanup.test.ts`を新設（3件）。無関係な線路の撤去で経路と列車が残ること、停車駅を失った経路が片付くこと、旧世代の別名を持つv17のセーブを読むと別名が落ちてv18になることを検査する。
- 別名を読んでいた他のテスト5本（`canonicalRuntime`・`fleetCommands`・`fleetDispatch`・`operations`・`stationStopEditing`）を正本参照へ置き換えた。
- `persistence.test.ts`のv8フィクスチャは別名に依存していたため、v8当時の配列形式で経路を与えるよう直した。

## 検証

- `npx tsc --noEmit`: エラーなし。
- `npx vitest run`: 39ファイル・297テスト成功。
- `npm run build`: 成功（500 kB超の一括バンドル警告は従来どおり）。
- `npm run verify:siding-trial`: 成功。車両と配線を維持。
- `npm run generate:tojo-areas`: 成功。
- ローカルのセーブ27件を`parseSaveFile`で読み込み、26件がv18・旧世代の残骸0件で成功。残る1件（`osm-bekasovo-operation.json`）は操車計画の試作命令による既存の読み込み拒否で、本Taskとは無関係である。

## 追記: ローカルセーブの整理

ユーザー指定により、v18移行の確認後にローカルのセーブを全て削除した（旧形式のコミット済み15件、OSM由来の12件、古い`.bak`6件）。地図はOSM取込と`data/maps/`の手順から再生成する成果物であり、正本ではないという整理である。

- `saves/.save-index.json`は空の索引へ戻した。開発サーバーのセーブAPIは索引が無くても再生成する。
- 入力セーブを読む生成・検証スクリプト10本を`scripts/_requireSave.ts`経由へ変更した。素のENOENTではなく、再生成の起点（取込手順と`data/maps/*.yaml`）を示して止まる。
- v18移行の検証は[`tests/routeCleanup.test.ts`](../../tests/routeCleanup.test.ts)の単体テストで維持する。ローカルのセーブに依存しない。
- `verify:siding-trial`・`generate:tojo-*`・`audit:tojo-stations`は、東上線マップを再取込するまで実行できない。

## 残る人間確認

ローカルのセーブを整理したため、旧セーブでの再現確認はできない。新規に作ったマップで次を確認する。

- 経路を作ったあと、地図の経路破線・経路選択欄・車両タブの発車経路一覧に出ること。
- 発車予約の表示に経路名が出ること（以前は別名を読んでいたため`undefined`になり得た）。
- ホーム画面がセーブ0件の状態で開けること。
