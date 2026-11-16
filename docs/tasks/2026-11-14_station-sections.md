---
md_class: history
created: 2026-11-14
status: review
---

# Task: 停車場を停車区間1種へ統合する

## 目的と判断

ユーザー指定。「停車場（複数の停車場を束ねたものを駅グループとする）の下に停車区間という形でまとめる」「古いデータは消していい」「後で問題にならないように今のうちに大規模にやる」。

決定と捨てた案は[Design](../designs/station-sections.md)にある。要点は、保存する線路区間を**停車区間1種**にし、止められる範囲は算出に寄せること。

## 責任範囲と完了条件

- `Station.ranges`・`Station.stopPoints`を`Station.sections`（`StationSection`）へ統合し、`StationStopPoint`型を廃止する。
- 止められる範囲は`usableSpans`で算出する。保存しない。他停車場の除外は停車区間基準にして再帰を断つ。
- 経路の停車は`sectionId`で指す。`stopPointId`・`stopPointIndex`を廃止する。
- 保存形式v19へ上げ、v18から形だけ移行する（同名停車場の自動統合はしない）。
- OSM取込は1駅1停車場・番線ごとの停車区間で作る（旅客駅46に対し停車場113だった形を是正する）。
- `station.stop.*`命令を`station.section.*`へ改名する。
- UI・地図描画・生成スクリプト・テストを追従させる。

## 検証の計画

- `npx tsc --noEmit`、`npx vitest run`、`npm run build`。
- OSM取込は`tests/osmImportCli.test.js`が合成Overpass JSONで実行するため、1駅1停車場になることをそこで確かめる。
- ローカルのセーブは整理済みで存在しないため、地図生成・側線試験の実行による確認はできない。v19移行は単体テストで確かめる。

## 実装結果

- `Station.sections` と安定した区間IDへ統合し、`usableSpans` を保存しない算出関数にした。経路・編集命令・UI・描画を `sectionId` へ追従させた。
- 保存形式v19とv18からの形の移行を実装した。同名停車場の自動統合は行わない。
- OSM取込は1駅1停車場・番線ごとの停車区間を作る。合成入力で2線が1停車場へまとまることを確認した。実地図の46駅全件は再取込していない。
- Claudeの中断時に残っていた生成・監査・修復スクリプトの旧型参照、未定義の `yardPoint`・`usableSpans`、旧命令payloadを修正した。座標は停車区間の距離から算出する。東上線試験経路の走行区間は現行の `startDistanceM`・`endDistanceM` を参照する。
- 現在仕様とER図・読込シーケンスを更新し、`docs/architecture.html` を再生成した。
- `tests/stationSections.test.ts` を追加した。所有区間を失わないv18移行と経路参照移行、再保存、他停車場による利用可能範囲の分断、保存データが計算で変わらないことを検証する。

## 検証

2026-11-14、CodexがClaudeの最新セッションの中断箇所を確認して継続した。

- `npm test`: 40ファイル・299テスト成功。OSM取込CLIの合成Overpass JSONによる検証を含む。
- `npm run build`: 型検査・本番ビルド成功。一括バンドル500 kB超の警告あり。
- `npm run generate:architecture-page`: 成功（4章・13図）。
- スクリプトを別途 `tsc` に渡して確認した。本Taskで見つかった旧停車場型・未定義関数のエラーは解消。スクリプト全体の型検査はNode型定義の欠落と、本Task外の `generate-steam-operations-map.ts:84` にある `state.routes` の配列走査エラーが残るため成功扱いにしない。
- `git diff --check`: 既存差分の `src/simulation/guards.ts:100` に末尾空行の指摘あり。本Taskでは変更していない。

## 残作業と人間確認

- 保存元が整理済みのため、東上線・ベカソヴォの実地図を使う生成・修復・監査は未実行。取込から再生成した後に確認する。
- ブラウザーによる画面確認は未実行。新規マップに2本の線路を敷き、1停車場へ2停車区間を登録する。施設一覧に1件で出ること、建設の区間追加・伸縮・削除、保存と再読込、番線を指定した経路作成を確認する。
- UIの視認性・操作感は人間確認待ちのため `review` とする。
- 次に読む文書: [Design](../designs/station-sections.md)、[現在仕様](../features/station-complex-areas.md)、[ER図](../src/data-model.md)。
