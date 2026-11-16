---
md_class: history
id: task-station-places-ideal-structure
type: task
created: 2026-11-14
status: review
owners:
  - claude
relations: []
epic: epic-yard-operations
---

# Task: 駅グループ・停車場・通路を理想の内部構造へ揃える

## 目的・背景

2026-11-14のユーザー要望。[施設一覧Task](2026-11-13_facility-index-for-all-facilities.md)で一覧の表示だけを整えたが、「区分を理想に戻すだけでなく内部構造もそうしてほしい」との指示を受けた。

理想の階層と現状の差は[長期設計課題](../planning/station-entity-design.md)に記録済みである。今回直すのは次の2点。

1. 理想の**停車場**が`Station`と`StationArea`の2レコードに割れている。
2. 現在の`StationArea`（用途領域）が理想の**停車場**に相当し、理想の**領域**（ホーム・駅舎）と語が衝突している。

## 責任範囲

[Design](../designs/station-places-and-complexes.md)に従い、駅グループ・停車場・通路を理想形の実体へ揃える。

- `Station`を停車場の正体にする。`role`・`complexId`・`ranges`・`basis`を持たせ、`kind`と`facilityUse`を廃止する。
- `StationArea`を廃止し、通路を`StationPassage`として分離する。
- 保存形式v16と、v15からの移行を実装する。
- 命令を新しい実体へ合わせる。
- 施設一覧の区分をグループ・停車場・通路へ直し、停車場は役割で並べる。
- `src/simulation/stationAreas.ts`を`stationPlaces.ts`へ改名する。

## 対象外

- 施設（転車台・ハンプ・洗車機）、領域（ホーム・駅舎）、信号の追加。理由は[Design](../designs/station-places-and-complexes.md#施設領域信号を今回入れない理由)に記載した。
- 線路の運転方向と、保存される出入経路。朝霞駅の保線車用引上げ線は後回しとユーザーが判断した。
- 経路探索・ダイヤ・運用・列車運行の挙動。これらは`kind`・`facilityUse`・領域を参照していない。
- 駅グループへの種別追加。既存12グループの性格を推測で断定しない既存方針に従う。
- コミット対象のセーブの書き換え。OSM由来の生成物（`.gitignore`済み）は生成スクリプトを通して作り直す。

## 完了条件

- [x] `Station`が`role`・`complexId`・`ranges`・`basis`を持ち、`kind`・`facilityUse`・`StationArea`が存在しない。
- [x] 通路が`StationPassage`として分離され、グループ内では停車場と同じ範囲の排他が効く。
- [x] v15のセーブがv16へ移行でき、停車場・通路・グループの数と線路・接続・転てつ器が変わらない。
- [x] v15で領域が担保していた不変条件（範囲の排他、留置の可否、分岐支障、編集ロック）が停車場・通路で効く。
- [x] 施設一覧の区分がグループ・停車場・通路になり、停車場が役割で並ぶ。
- [x] 型検査、全テスト、ビルドが成功する。

## 方針・判断

[Design](../designs/station-places-and-complexes.md)を正本とする。Task固有の判断は次のとおり。

- `pathfinding`・`routeDomain`・`trainRun`・`operations`・`guards`は触らない。`state.stations`と`stopPoints`だけを見ており、今回の変更で意味が変わらない。
- 移行は`parseMapState`のv15分岐へ追加する。既存のv8〜v14はv15まで既存の連鎖で上がってから新しい移行を通る。
- 旧`stationArea.delete`（区分だけ解除）に相当する中間状態が新構造に無いため、グループ所属の解除へ置き換える。

## 関連文書

- [Design: 駅グループ・停車場・通路の実体](../designs/station-places-and-complexes.md)
- [長期設計課題](../planning/station-entity-design.md)
- [施設一覧Task](2026-11-13_facility-index-for-all-facilities.md)
- [駅グループ・停車場・通路](../features/station-complex-areas.md)

## 検証方法

- 型検査、全テスト、ビルド。
- 既存セーブの移行を全件読み込みで確認し、移行前後で停車場・通路・グループ数と線路・接続点・転てつ器の不変を比較する。
- 不変条件の拒否をテストで確認する。
- 人間確認: `/?map=tojo-areas`の施設タブで区分・選択・編集を確認する。

## 作業結果

[Design](../designs/station-places-and-complexes.md)のとおり実装した。現在仕様は[駅グループ・停車場・通路](../features/station-complex-areas.md)へ反映した。

### 型と保存

[model.ts](../../src/simulation/model.ts)で`Station`を停車場の正体にした。`role: StationRole`（7種）が旧`kind`4種と`facilityUse`5種を置き換え、`complexId`・`ranges`・`basis`・`note`を持つ。`StationArea`は廃止し、通路を`StationPassage`として`state.stationPassages`へ分けた。`StationKind`・`FACILITY_USES`・`FacilityUse`・`StationAreaRole`・`StationAreaRange`は削除し、`TrackRange`へ統一した。

[persistence.ts](../../src/simulation/persistence.ts)へv15→v16の移行を追加した。停車可能役割の領域は所有区間・根拠・注記・所属を関連停車場へ移し、通路役割の領域は`StationPassage`へ、`unknown`の領域は停車場へ変換する。領域に属さない停車場は所有区間を停車範囲から作る。v8〜v14は既存の連鎖でv15まで上がってから同じ移行を通る。

### モジュール

`stationAreas.ts`を[stationPlaces.ts](../../src/simulation/stationPlaces.ts)へ改名した。`AREA_COLORS`→`PLACE_COLORS`、`stationAreaPoints`→`placeRangePoints`、`assertAreaAllowsStabling`→`assertPlaceAllowsStabling`。停車範囲の算出を`computeStopPoints`として切り出し、所有区間を停車範囲へ広げる`syncRangesToStopPoints`と区間を束ねる`mergeRanges`を追加した。

命令は[Designの対応表](../designs/station-places-and-complexes.md#命令の対応)のとおり。`station.setKind`と`facility.setUse`を`station.setRole`へ統合し、`stationArea.*`を`station.register`/`setRole`/`setComplex`/`split`と`passage.create`/`rename`/`setRole`/`setComplex`/`split`/`delete`へ分けた。`station.*`は建設側にも残るため、振り分けは接頭辞ではなく命令名の集合で行う。

### UI

左パネルを3画面にした。グループ選択時は構内編集（[stationComplexPanel.ts](../../src/ui/stationComplexPanel.ts)）、停車場・通路選択時はその編集（[stationPlacePanel.ts](../../src/ui/stationPlacePanel.ts)、新設）、どちらでもなければ施設一覧（[facilityIndexPanel.ts](../../src/ui/facilityIndexPanel.ts)）。編集欄は`placeEditorHtml`と`attachPlaceEditorEvents`として共有し、構内編集の中でも同じものを使う。

一覧の区分を「すべて／駅グループ／停車場／通路」にした。旅客駅と留置線を同じ停車場として扱い、区分の下を役割で小見出しに分ける。94行（グループ12・停車場71・通路11）で、同じ場所が二度出ない。

右パネルの`#station-management`は役割変更の選択欄を持たず、左パネルへの案内だけにした。[facilityPanel.ts](../../src/ui/facilityPanel.ts)は側線の登録と保守車の往復試験に絞り、建設タブだけで出す。[renderer.ts](../../src/ui/renderer.ts)は停車場と通路を同じ`MapPlace`として描き、留置できる停車場は面、通路・引上げ線・用途未確認は線状にした。

### 生成スクリプト

`data/maps/tojo-depots.yaml`の`kind: depot|yard`を`role: workshop|stabling`へ変えた。`generate-tojo-station-areas.ts`は停車可能役割なら`station.register`、通路役割なら`passage.create`を使う。報告は「領域」ではなく「場所」の一覧にした。

`generate-tojo-depot-map.ts`と`restore-platform-edge-ranges.ts`は停車範囲を直接書き換えるため、所有区間を同じ範囲へ揃える処理を加えた。入れないと「線路区間が不正」「停車可能区間が所有区間の外」で拒否される。

### 実装中に直したこと

当初は所有区間の排他と編集ロックを全停車場へ広げたが、既存の操作とセーブを壊したため、グループに所属する場所どうしへ限定した。理由は[Design](../designs/station-places-and-complexes.md#グループ外へ排他を広げない理由)に記録した。

- 全停車場で排他すると、重ねて作ってから統合する`station.merge`が通らない（`tests/map.test.ts`）。
- 全停車場の所有線路を撤去禁止にすると、停車地点の線路撤去で空になった駅を消す既存挙動が止まる。`track.delete`が所有区間と停車地点を手放し、両方なくなった停車場を消すようにした。
- 分岐支障の検査を全停車場へ広げると、`osm-bekasovo*`と`osm-tobu-tojo*`の計5セーブが読めなくなった。v15と同じくグループ内の非旅客停車場だけを検査する。

試験車のある施設への`station.setRole`が汎用の「車両配置・運転を解除して」で拒否されていた。施設試験の判定を停車場・通路命令の振り分けより前へ移し、「試験車を撤収してから」の案内へ戻した。

分割は役割で停車場と通路へ振り分けるようにした。1つの留置線を留置線・引上げ線・通路へ分ける既存の操作を保つため。

## 検証結果

- `npx tsc` 成功。
- `npx vitest run` 36ファイル285テスト成功。`tests/stationAreas.test.ts`を[stationPlaces.test.ts](../../tests/stationPlaces.test.ts)へ置き換え8件にした（分割で停車場と通路へ振り分けること、グループ内の所有重複と分割の過不足の拒否、引上げ線への留置拒否と通路区間への停車場作成拒否、所属を残した親削除と所有線路の編集拒否、役割変更での停車範囲再計算、撤去で線路が残ること、壊れた保存の拒否、折りたたみ切替）。[facilityIndex.test.ts](../../tests/facilityIndex.test.ts)を新区分へ書き換え、[operationalClassification.test.ts](../../tests/operationalClassification.test.ts)を役割とv16移行へ書き換えた。
- `npm run build` 成功（既存の500 kB超バンドル警告あり）。
- **既存セーブの移行**: `saves/`の27セーブのうち26が読み込め、移行前後で線路・接続点・転てつ器・停車場数・停車地点数が一致した。残る1件`osm-bekasovo-operation.json`は試作ブランチ専用の操車命令を含む既存の非互換（`yard.ts`の判定、本変更の前から読めない）。
- **コミット済みセーブ**: 生成スクリプトの確認で`saves/bekasovo-yard.json`・`large-operation-planning-review.json`・`operation-planning-review.json`・`turnout-sample.json`が書き換わったため`git checkout`で元へ戻した。`turnout-sample.json`は再生成で曲線座標も変わり、形式以外の差分が出たためである。4件はいずれもv11/v12からv16へ移行して読めることを確認した。
- **生成スクリプト**: `generate:tojo-areas`（12グループ・停車場24・通路11＝旧35領域と同数）、`generate:tojo-trial`（33駅・上下64407 m・64区間）、`verify:siding-trial`（ゲーム内182秒で往復完走、車両個体・配線の不変）、`generate:tojo-depots`、`generate:operation-review-map`、`generate:large-operation-review-map`、`generate:bekasovo-yard-map`、`generate:bekasovo-operation`、`generate:turnout-sample-map`、`restore:platform-edge-ranges`、`audit:tojo-stations` がすべて成功。
- 再生成した`osm-tobu-tojo-areas.json`はv16で、グループ12・停車場71・通路11・線路266・転てつ器379。施設一覧は94行、区分内訳はグループ12・停車場71・通路11、同名の重複は4件（グループ名と唯一の停車場名が同じもの）。
- 開発サーバーが`/?map=tojo-areas`と新モジュールを配信することを確認した（HTTP 200）。
- `git diff --check` 成功。`pathfinding.ts`・`routeDomain.ts`・`trainRun.ts`・`operations.ts`・`guards.ts`・`yard.ts`は変更していない。

## 未確認事項・残作業

- **画面での表示・操作感は人間確認待ち。**型検査・テスト・生成スクリプトは通っているが、ブラウザーでの操作は未実施である。
- `docs/features/station-complex-areas.md`のファイル名は旧概念（用途領域）のままにした。履歴Taskからのリンクを壊さないため。見出しと内容は新しい実体へ更新した。
- `data/maps/tojo-depots.yaml`の`role`は`depot`→`workshop`、`yard`→`stabling`へ機械的に移した。上板橋引上げ線のように本来`headshunt`が適切なものも`stabling`のままである。精密な役割は`tojo-station-areas.yaml`側が持つ。
- 旅客ホームから他の役割へ変えると、停車範囲を所有区間から作り直すため実測のホーム端が分岐支障分だけ縮む。元へ戻す操作はない。
- `restore:platform-edge-ranges`の報告は実測108件・未実測31件だった。2026-11-11のTaskは113件中106件と記録している。入力の`saves/osm-tobu-tojo*.json`は`.gitignore`済みの生成物で、当時と同一とは限らない。本変更がこの件数を動かす経路は確認できていない。
- `scripts/`はtsconfigの対象外で型検査されない。実行して確認した。
- コミット済みセーブ4件は再生成せずv11/v12のまま残した。読込時に移行する。v16へ揃えるなら`generate:bekasovo-yard-map`・`generate:operation-review-map`・`generate:large-operation-review-map`・`generate:turnout-sample-map`を実行するが、`turnout-sample`は曲線座標も変わるため別途確認が必要である。
- 施設・領域・信号の実体、線路の運転方向、出入経路は未実装。[長期設計課題](../planning/station-entity-design.md)に残した。

## 引き継ぎ

人間確認の手順。`npm run dev`で`/?map=tojo-areas`を開き施設タブへ移る。

1. 左パネルに「すべて94／駅グループ12／停車場71／通路11」が出て、停車場の下が役割の小見出し（旅客ホーム46・留置線11・引上げ線2・保守用側線1・検修・作業線10・用途未確認1）に分かれることを確認する。
2. 同じ名前の行が2つ並ばないことを確認する。「下板橋留置線」はグループと停車場で1行ずつの計2行。
3. 停車場の行（例: 池袋）を押し、地図が移動して左パネルがその編集欄へ替わることを確認する。役割・所属グループを変えられる。×で一覧へ戻る。
4. 通路の行（例: 下板橋留置線・分岐接続通路）を押し、「通り抜けのみで車両を置けない」と出ることを確認する。
5. グループの行を押し、所属する停車場と通路が番号付きで並ぶことを確認する。一覧の番号と地図の番号が対応する。
6. グループ内の留置線を選び「さらに分割」で分け、停車範囲が作り直されることを確認する。
7. グループ外の停車場（川越市北側留置線）を選び、「所属グループに属していない」と出て所属グループから入れられることを確認する。
8. 建設タブで側線を選び停車場として登録し、施設タブの停車場「用途未確認」に出ることを確認する。施設タブで役割を留置線へ変え、建設タブへ戻って「試験用保守車を配置」が押せることを確認する。
9. `/?map=siding-trial`で上福岡の往復試験が従来どおり動くことを確認する。
10. 新規マップ（ホーム画面の「新規ゲーム」）で施設タブを開き、「まだ停車場がない」と作成欄が出ることを確認する。

次に読む文書は[駅グループ・停車場・通路](../features/station-complex-areas.md)。コミットは行っていない。
