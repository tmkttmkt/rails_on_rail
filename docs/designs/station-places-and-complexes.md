---
md_class: history
id: design-station-places-and-complexes
type: design
created: 2026-11-14
status: adopted
---

# Design: 駅グループ・停車場・通路の実体を理想形へ揃える

## 背景

2026-11-14のユーザー要望。理想の階層は次である。

```text
駅グループ
 ├ 停車場   駅・引上げ線・留置線・保線車用引上げ線（車両を止められる場所）
 ├ 通路     分岐・咽喉部・入出庫接続通路（通るだけで止められない場所）
 ├ 施設     転車台・ハンプ・洗車機（点設備）
 ├ 領域     ホーム・駅舎（構造物）
 └ 信号     信号機
```

現状との差は[長期設計課題](../planning/station-entity-design.md)に記録した。要点は2つ。

1. 理想の**停車場**が`Station`（止まれる区間）と`StationArea`（所有する線路区間＋役割）の2レコードに割れている。名前も同じで、一覧に同じものが2行出る。
2. 現在の`StationArea`という名の「用途領域」は理想の**停車場**に相当し、理想の**領域**（ホーム・駅舎）とは別物である。語が衝突している。

## 責任範囲

駅グループ・停車場・通路の3つを理想形の実体へ揃える。施設・領域・信号は対象外とする（[後述](#施設領域信号を今回入れない理由)）。

## 採用する型

```ts
// 停車場の役割。車両を止められる場所の区分。旧 StationKind と FacilityUse を統合する。
export const STATION_ROLES = ["platform", "stabling", "headshunt", "maintenance", "workshop", "signal-box", "unknown"] as const;
export type StationRole = typeof STATION_ROLES[number];

// 通路の役割。線路区間を所有するが車両を止められない。
export const PASSAGE_ROLES = ["throat", "transit"] as const;
export type PassageRole = typeof PASSAGE_ROLES[number];

export interface TrackRange { trackId: string; startM: number; endM: number }   // 旧 StationAreaRange

export interface StationComplex { id: string; name: string }                    // 駅グループ。変更しない

export interface Station {               // 停車場
  id: string;
  name: string;
  role: StationRole;                     // 旧 kind + facilityUse
  complexId?: string;                    // 駅グループ所属。グループ外を許す
  position: Point;
  ranges: TrackRange[];                  // 所有する線路区間。旧 StationArea.ranges
  stopPoints: StationStopPoint[];        // そのうち止められる区間。rangesから算出する
  unresolvedReason?: string;             // 存在は確認済みだが停車範囲が未確定
  basis: "source" | "layout";            // 旧 StationArea.basis
  note?: string;
}

export interface StationPassage {        // 通路
  id: string;
  name: string;
  role: PassageRole;
  complexId?: string;
  ranges: TrackRange[];
  basis: "source" | "layout";
  note?: string;
}
```

`StationArea`と`state.stationAreas`は廃止し、`state.stationPassages`を新設する。`StationKind`・`FACILITY_USES`・`FacilityUse`・`StationAreaRole`も廃止する。

### 所有範囲と停車可能区間を分けて持つ理由

同じ場所で数字が違う。川越市の南側引上げ線は`ranges`が約196 mだが、分岐支障を除いた`stopPoints`は約106 mである。どちらも必要なので片方へ畳まない。`ranges`は所有の宣言、`stopPoints`は算出結果とする。

`unresolvedReason`を持つ停車場は`ranges`も`stopPoints`も空を許す。範囲の代用を作らない既存方針を保つ。

## 役割の統合表

旧2軸（`kind`4種 × `facilityUse`5種）と旧`StationAreaRole`8種を、停車場7種＋通路2種へ畳む。

|旧 Station.kind|旧 facilityUse|旧 StationAreaRole|新|
|---|---|---|---|
|`station`|—|`platform`|`platform` 旅客ホーム|
|`yard`|`stabling`|`stabling`|`stabling` 留置線|
|`yard`|`headshunt`|`headshunt`|`headshunt` 引上げ線|
|`yard`|`maintenance`|`maintenance`|`maintenance` 保守用側線|
|`depot`|`depot`|`workshop`|`workshop` 検修・作業線|
|`signal-box`|—|—|`signal-box` 信号場|
|`yard`|`unknown`・未設定|`unknown`|`unknown` 用途未確認|
|—|—|`throat`|通路 `throat` 分岐・咽喉部|
|—|—|`transit`|通路 `transit` 入出庫・接続通路|

旧`kind`の`yard`（操車場）と`depot`（車両基地）は、停車場の役割ではなく構内の性格を指していた。理想では駅グループがその単位なので、役割からは外す。グループへ種別は追加しない。既存12グループの性格を自動判定できず、推測で断定しないという既存方針に反するためである。

## 保存形式 v16 と移行

v15からの移行手順。

1. 停車可能な役割（`platform`・`stabling`・`headshunt`・`maintenance`・`workshop`）の領域は、`ranges`・`basis`・`note`・`complexId`を関連停車場へ移し、停車場の`role`を領域の役割にする。領域は消す。
2. `throat`・`transit`の領域は`StationPassage`へ移す。
3. `unknown`の領域は停車場（`role: "unknown"`）へ変換する。`stopPoints`は既存の算出規則で求め、取れなければ空にする。
4. 領域に属さない停車場は、`ranges`を`stopPoints`の区間から作る。`unresolvedReason`を持つものは空。
5. `kind`と`facilityUse`を上表で`role`へ畳む。`nextStationAreaId`は`nextStationPassageId`へ引き継ぐ。

`saves/`のうちOSM由来の生成物は`.gitignore`済みの成果物であり、生成スクリプトを通して作り直す。コミット対象のセーブは書き換えず、`parseMapState`の移行で読めることを検証する。

## 不変条件

v15で領域が担保していたものを停車場・通路へ移す。**排他と編集ロックは駅グループに所属する場所どうしで効かせる。**グループ外の停車場はv15の単独の駅と同じ扱いとし、既存の取込結果をそのまま読めるようにする。

- 停車場の`ranges`は自分の中で重複しない。これはグループ外でも効く。
- グループに所属する停車場・通路の`ranges`は、互いに重複しない（旧 領域間の重複禁止）。
- 停車場の`stopPoints`は自分の`ranges`の内側にある。これはグループ外でも効く。
- `role`が`platform`・`stabling`・`maintenance`・`workshop`以外の停車場と、通路の`ranges`に重なる留置配置を拒否する（旧`assertAreaAllowsStabling`）。
- グループに所属する`platform`以外の停車場の`stopPoints`は分岐支障を含まない（旧 領域の関連停車場に対する検査）。
- グループに所属する場所が`ranges`を持つ線路は、撤去・接続・分岐の編集を拒否し、停車場・通路側からの再編を促す（旧 構内領域のロック）。
- 車両配置・運転中は停車場・通路の構造変更を拒否する。名称変更は許す。

### グループ外へ排他を広げない理由

v15では単独の停車場に所有区間がなく、停車範囲の重なりも線路の撤去も妨げなかった。全停車場へ排他を広げると、重ねて作ってから統合する既存の駅操作（`station.merge`）と、分岐支障を含むOSM取込の車両基地が読めなくなる。構内として区分した時点で排他を課し、それ以外は従来のままとする。

## 命令の対応

|旧|新|
|---|---|
|`station.setKind`|`station.setRole`|
|`facility.setUse`|廃止。`station.setRole`へ統合|
|`facility.registerTrack`|`station.register`（線路区間から停車場を作る）|
|`stationArea.create`（停車可能役割）|`station.register`|
|`stationArea.create`（`throat`/`transit`）|`passage.create`|
|`stationArea.rename`|`station.rename`（既存）／`passage.rename`|
|`stationArea.setRole`|`station.setRole`／`passage.setRole`|
|`stationArea.move`|`station.setComplex`／`passage.setComplex`|
|`stationArea.split`|`station.split`／`passage.split`。分割先は役割で停車場と通路へ振り分ける|
|`stationArea.delete`|意味が変わるため分割する。グループから外すだけなら`station.setComplex(undefined)`、実体を消すなら既存の`station.delete`|
|`stationComplex.create`/`rename`/`delete`|変更しない|

旧`stationArea.delete`は「領域の区分だけ解除し、停車場と線路を残す」操作だった。新構造では所有範囲が停車場自身にあるため、この中間状態が存在しない。グループ所属の解除へ置き換える。

## モジュール

`src/simulation/stationAreas.ts`を`src/simulation/stationPlaces.ts`へ改名する。「領域」という概念が無くなるため、名前を残すと今回直した語の衝突が再発する。`AREA_COLORS`は`PLACE_COLORS`へ、`stationAreaPoints`は`placeRangePoints`へ改名する。

## 施設・領域・信号を今回入れない理由

転車台・ハンプ・洗車機（施設）、ホーム・駅舎（領域）、信号機は、理想の階層には含まれるが今回は型も保存形式も追加しない。

入れる中身がまだ無い。転車台に必要な属性（直径・回転時間・電化・軌間）も、信号機の現示体系も決まっていない。空の配列を保存形式v16へ固定すると、実装時に形が変わってもう一度移行が必要になる。どれか一つに付ける具体的な挙動が決まった時点で、その実体だけを追加する。

階層のうち今回入れる3つ（駅グループ・停車場・通路）は、この3つが決まれば残りの所属先が確定するため、先に揃える価値がある。

## 停車範囲と所有区間の同期

`station.createRange`と`station.extend`は停車範囲を直接作る建設側の操作である。作成・延長のあとに`syncRangesToStopPoints`で所有区間を停車範囲へ広げる。構内として区分された区間へ食い込む場合は拒否する。`track.delete`はその線路の所有区間と停車地点を手放し、両方なくなった停車場を消す。

## 影響しない範囲

`pathfinding.ts`・`routeDomain.ts`・`trainRun.ts`・`operations.ts`・`guards.ts`は`state.stations`と`stopPoints`だけを参照し、`kind`・`facilityUse`・領域を見ていない。経路探索・ダイヤ・運用・列車運行の挙動は変えない。

朝霞駅の保線車用引上げ線（本線へ逆らって出て方向転換が必要）は対象外とする。線路の運転方向と保存される出入経路が必要で、[長期設計課題](../planning/station-entity-design.md)へ分離した。

## 関連

- [Task](../tasks/2026-11-14_station-places-ideal-structure.md)
- [長期設計課題](../planning/station-entity-design.md)
- [構内・車両基地グループと用途領域](../features/station-complex-areas.md)
- [側線施設の用途指定](../features/siding-facilities.md)
