---
md_class: operation
---

# ドキュメント索引

## 最初に読む

1. [AIエージェント向け命令書](../AI.md)
2. [プロジェクト概要](../README.md)
3. [開発ワークフロー](workflow.md)

## 現在の開発

- [中央の車両購入画面](features/vehicle-purchase-window.md)

- [東武30000系相当の4＋6・10両](features/tobu-30000.md)

- [車両列・個体と機関車交換](features/stock-rows-and-locomotive-exchange.md)
- [運転編成・自動充当・区間併結](features/operating-formations.md)

- [運行の停車予定と走行区間](features/unified-operation.md)
- [路線・運行系統・運行](features/service-system-membership.md)

- [実装対象の順序：東上線MVP → ベガソボロ操車場](planning/implementation-targets.md)

- [池袋〜小川町：土休日一日再現の実装順序](planning/tojo-holiday-implementation.md)

- [東上線の近似再現・短編成試験](features/tojo-playable-trial.md)

- [駅グループ・停車場・特殊施設](features/station-complex-areas.md)

- [特殊施設：転車台・ハンプ・洗車機の配置と管理](features/special-facilities.md)

- [建設の駅編集：地図からの伸縮・部分追加・部分削除と施設ページからの移動](features/station-construction-editor.md)

- [側線の停車場登録と保守車の往復試験](features/siding-facilities.md)

- [OSM旅客ホームの取り込み](features/osm-passenger-import.md)

- [東上線・越生線の車庫／留置線マップ](features/tojo-depot-map.md)

- [操車場実働化Epic](epics/yard-operations.md)
- [ベカソヴォの入換試験](features/yard-operations.md)

- [Epic一覧](epics/README.md)
- [旧技術プロトタイプの履歴](epics/phase-minus-one.md)
- [Task一覧](task-index.md)
- [操作とキーボード割当](controls.md)

## 将来構想

- [技術方針](planning/technical-direction.md)
- [旧フェーズ案の扱い](planning/development-stages.md)

## 長期設計課題

Epicとは独立した、複数機能にまたがる設計上の未解決問題。方針が固まるたびに更新する。

- [停車場・構内・用途領域の実体設計](planning/station-entity-design.md) — 旅客駅と機械生成の置き場が同じ型である歪み
- [需要の設計](planning/demand-design.md) — リアリティと計算量のトレードオフ
- [ダイヤの設計](planning/timetable-design.md) — 詳細さと操作の楽さのトレードオフ
- [操車の置き場所と側線試験の整理](planning/yard-tab-placement.md) — 同じ`state.yard`が操車タブと建設タブの2画面に出ている。2026-11-14に後回しと決定

## 調査（Research）

- [池袋〜小川町の土休日一日ダイヤと設備](research/2026-11-10_tojo-holiday-timetable-and-infrastructure.md) — 列車候補一覧、時刻の欠落、上下経路・ホーム長・留置範囲

- [鉄道規格カテゴリ](research/railway-spec-categories.md) — 軌間・電化・保安装置などの分類と代表値

これらは中長期の構想を示す資料であり、現在作業の直接的な指示はEpicとTaskを正本とする。

## 開発プロトコル

- [Rails on RailのAOTP運用](aotp.md)
- [開発ワークフロー](workflow.md)
- [検証用UIの表示規約](review-ui.md)
- [検証用UIの表示規約](review-ui.md)
- [Taskの作成方法](tasks/README.md)
- [AI向け 外部操作ガイド](ai-operations.md)

## ソースコード仕様（docs/src/）

現状の構造を4枚の図で説明する。AIへ実装を指示する前に読む範囲を決めるために使う。
**4枚をまとめて大きく見るには[構造図のページ](architecture.html)を開く。**図・本文・表・読みどころを1ファイルに収めた生成物で、ブラウザーでそのまま開ける（mermaidをCDNから読むため通信が必要）。`npm run generate:architecture-page`で下の4文書から作り直す。直接編集しても次の生成で消える。

- [コンポーネント図](src/components.md) — 層と依存の向き、変更の波及範囲
- [クラス図](src/module-api.md) — 各モジュールが公開する関数と型
- [MapStateの実体関係](src/data-model.md) — 保存される実体とID参照のER図
- [シーケンス図](src/flows.md) — 操作・時間進行・保存・画面切替の順序

- [simulation モジュール](src/simulation.md) — 状態・座標変換・操作命令・規格型の仕様
- [ui モジュール](src/ui.md) — Canvas描画とUI状態管理の仕様

## 実装済み機能

- [停車区間参照と停止位置](features/stop-position-rules.md) — 中央停止、方向・種別・両数・実長によるルール、保存形式v21

- [接続点・継目・分岐器](features/junctions.md) — 接続口を内包する接続点の種類、保存形式v20

- [停車区間への統合と検証](tasks/2026-11-14_station-sections.md) — 保存形式v19、利用可能範囲の算出、OSMの1駅1停車場

- [ホーム画面](features/home-screen.md) — 新規開始・再開・ロードとゲームからの復帰

- [編成の留置配置](features/stabling-placement.md) — 編成全体の範囲包含と分岐支障の検査

- [ゲーム内時間](features/simulation-clock.md) — 保存される日時、一時停止、時間速度

## データ定義

- [データ定義の入口](../data/README.md)
- [鉄路データ](../data/track/README.md)

## 文書領域

- `epics/` — 実装対象・機能群の目的、範囲、受入条件
- `tasks/` — Epicを実現する作業単位と検証結果
- `designs/` — 実装方法と設計判断
- `research/` — 調査で確認した事実と出典
- `features/` — 現在実装されている仕様
- `impl-notes/` — 設計との差異と実装時の注意
- `src/` — ソースコードモジュールの仕様と依存関係
- ルート`data/` — YAMLによるデータ定義の正本
- ルート`saves/` — **成果物のみ。**正本ではない。地図はOSM取込と`data/maps/`の手順から再生成する。2026-11-14にローカルのセーブを全て整理した

この索引には、現在の状態を理解するための正本だけを掲載する。個別作業の詳細はTaskから必要な文書へ辿る。
