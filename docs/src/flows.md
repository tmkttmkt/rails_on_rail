---
md_class: status
id: doc-src-flows
type: reference
updated: 2026-11-14
---

# シーケンス図：主要な流れ

停止位置は[停車区間のルール](../features/stop-position-rules.md)から編成・種別・進入方向ごとに解決する。予約時と出発時に検査し、運行が所有する計画経路を変えずに実行用の経路端点へ反映する。

「どこに割り込めば効くか」を見るための図。2026-11-14時点の`main.ts`・`commands.ts`・`persistence.ts`の実装に合わせている。

## 1. 操作（UIでもAIでも同じ道）

```mermaid
sequenceDiagram
  autonumber
  actor U as 利用者
  participant P as パネル<br>src/ui の各panel
  participant M as main.ts<br>dispatch
  participant C as commands.ts<br>executeCommand
  participant D as 領域別モジュール<br>stationPlaces ・ yard ほか
  participant R as renderer.ts<br>drawMap

  U->>P: ボタン・選択欄を操作
  P->>M: MapCommand を渡す
  M->>C: executeCommand(state, command)
  C->>C: structuredClone(state) で複製
  Note over C: 全体ロックの確認<br>車両配置中・運転中・試験車ありなら拒否
  C->>D: 命令の種類で振り分け
  D->>D: 不変条件の検査
  alt 検査に通る
    D-->>C: 複製を書き換えて結果文を返す
    C-->>M: CommandResult{state, message}
    M->>M: state を差し替え
    M->>M: showMessage ・ updateUi
    M->>P: パネルを再構築<br>dataset.signature で抑制
    M->>R: 次フレームで drawMap
  else 検査で拒否
    D-->>M: throw Error
    M->>M: 元の state を保ち<br>エラー表示して updateUi
  end
```

**要点。**

- `executeCommand`は最初に`structuredClone`で状態を複製し、成功時だけ`main.ts`が差し替える。**途中で例外が出ても元の状態が壊れない。**部分的に書き換わった状態は残らない。
- 失敗時も`updateUi`を呼ぶ。拒否された値が選択欄に残らないようにするため。
- パネルは`dataset.signature`に前回の入力素材をJSONで入れて比較し、同じなら再構築しない。**入力途中のテキストや選択が消えないようにしている。**
- UI操作とAI操作の違いは`MapCommand`を誰が作るかだけで、通る道は同じ。

## 2. 時間進行

```mermaid
sequenceDiagram
  autonumber
  participant B as ブラウザ
  participant F as main.ts<br>frame
  participant C as commands.ts<br>simulation.tick
  participant Y as yard.ts<br>advanceYard
  participant O as operations.ts<br>advanceOperatingTrains
  participant T as trainRun.ts<br>tickOperationExecutions

  B->>F: requestAnimationFrame
  F->>F: 経過秒を積む<br>一時停止中は積まない
  alt 積算が0.1秒以上
    F->>C: simulation.tick<br>elapsedSeconds に速度倍率を掛ける
    loop 目標時刻まで刻む
      Note over C: 1刻みは最大60秒<br>予約済み運行の出発時刻があればそこで切る
      C->>Y: advanceYard(state, stepSeconds)
      C->>O: advanceOperatingTrains(state, stepSeconds)
      C->>T: tickOperationExecutions(state, stepSeconds)
    end
    C-->>F: 進めた状態
    F->>F: updateClockUi
  end
  F->>F: 追従カメラの更新
  F->>B: drawMap して次フレームを予約
```

**要点。**

- 時間進行も`MapCommand`（`simulation.tick`）である。描画ループが直接状態を書き換えてはいない。
- **1刻みの上限は60秒。**それより細かく切る理由は、予約済み運行の出発時刻を跨がないようにするため。1800倍速でも出発判定を飛ばさない。
- 刻みごとに入換・列車移動・運行実行の3つを進める。新しい時間依存の処理を足すなら、この3つと同じ位置に足す。
- 描画は毎フレーム、UI再構築は`dispatch`のときだけ。**時間が進んでもパネルは作り直さない。**

## 3. 保存と読込

```mermaid
sequenceDiagram
  autonumber
  actor U as 利用者
  participant M as main.ts<br>セーブ管理
  participant PE as persistence.ts
  participant LS as localStorage
  participant DEV as vite.config.ts<br>/api/server-saves
  participant FS as saves/ のJSON

  rect rgb(242, 244, 244)
    Note over U,FS: 保存
    U->>M: 名前を付けて保存
    M->>PE: createSaveFile ・ serializeSaveFile
    PE->>PE: validateMapState<br>不正なら保存しない
    PE-->>M: JSON文字列
    M->>LS: ブラウザ内に書く
    M->>DEV: POST /api/server-saves<br>saveId と expectedRevision を添える
    DEV->>DEV: 改訂番号を照合
    alt 改訂が一致
      DEV->>FS: ファイルへ書く
      DEV-->>M: 新しい改訂番号
    else 他が更新済み
      DEV-->>M: 409
      M->>U: AIまたは別クライアントが更新と表示
    end
  end

  rect rgb(242, 244, 244)
    Note over U,FS: 読込
    U->>M: ロード
    M->>DEV: GET /api/server-saves
    DEV->>FS: 一覧と本体を読む
    DEV-->>M: JSON
    M->>PE: parseSaveFile ・ parseMapState
    PE->>PE: 古い版なら順に移行<br>v8 から v25 まで
    PE->>PE: validateMapState
    PE-->>M: MapState
    M->>M: 状態を差し替えて updateUi
  end
```

**要点。**

- **保存の前にも読込の後にも`validateMapState`が走る。**壊れた状態はファイルにならず、壊れたファイルは状態にならない。
- 移行は版を1つずつ上げる連鎖になっている。v8のセーブもv15までの既存移行を通ってから最新の移行に入る。新しい版を足すときは連鎖の末尾に1段足す。
- サーバー同期は`expectedRevision`で競合を検出する。**AIが`saves/`を書き換えている間に画面から保存すると409になる。**これは意図した拒否で、黙って上書きしない。
- ブラウザ内の`localStorage`とサーバーの`saves/`は別の置き場で、同期は明示操作のときだけ行う。

## 4. 画面モードと左右パネルの切替

```mermaid
sequenceDiagram
  autonumber
  actor U as 利用者
  participant M as main.ts<br>updateUi
  participant L as 左パネル
  participant RP as 右パネル

  U->>M: 上部タブを押す<br>appMode を変える
  M->>M: 全パネルを hidden にする
  alt appMode が facility
    alt 駅グループを選択中
      M->>L: renderStationComplexPanel<br>構内編集
    else 停車場を選択中
      M->>L: renderStationPlacePanel<br>停車場の編集
    else どちらも未選択
      M->>L: renderFacilityIndexPanel<br>施設一覧
    end
    M->>RP: 選択対象の詳細を表示
  else appMode が line route schedule vehicleDuty vehicle yard
    M->>L: 対応する render*LeftPanel
    M->>RP: 対応する render*RightPanel
  else appMode が construction または map
    M->>L: 建設ツール
    M->>RP: 地図状態と選択情報
  end
  M->>M: drawMap へ渡す RenderState を組む<br>appMode で色面の表示を切り替える
```

**要点。**

- `appMode`は11種（`map` `construction` `line` `route` `schedule` `vehicleDuty` `yard` `facility` `vehicle` `management` `statistics`）。うち`management`と`statistics`は未実装でタブが無効。
- **左パネルの切替条件は`appMode`だけではない。**施設タブは選択状態で3画面に分かれる。同じ描画先に別のパネルを出すため、`dataset.signature`の先頭にタグを入れて区別している。
- 地図の色面（停車場の範囲表示）は施設タブのときだけ描く。`RenderState`のフラグで切っている。

## AIへ指示を出すときの勘所

- **状態を変える処理は必ず`MapCommand`にさせる。**`main.ts`から直接`state`を書き換える実装を許すと、検査と保存の整合が崩れる。時間進行すら命令になっているのが現在の基準。
- **新しい時間依存の挙動は`simulation.tick`の刻みの中へ。**`frame`の中に書かせると一時停止と速度倍率が効かない。
- **拒否の実装位置は「命令の中」。**UI側で押せないようにするだけでは、AI操作やセーブ読込を通り抜ける。
- **UI再構築は`dispatch`の後だけという前提を崩させない。**毎フレーム再構築すると入力中の値が消える。
- **保存形式を触る指示には移行の連鎖とセーブ全件読込の確認を必ず含める。**片方だけだと既存セーブが開けなくなる。

## 関連

- [コンポーネント図](components.md) — 層と依存の向き
- [クラス図](module-api.md) — モジュールが公開する関数と型
- [MapStateの実体関係](data-model.md) — 状態の型とID参照
- [操作とキーボード割当](../controls.md)
