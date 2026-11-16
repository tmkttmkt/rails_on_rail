---
md_class: history
created: 2026-11-14
---

# Design: 停車場は停車区間だけを持つ

## 決定

```
駅グループ StationComplex   構内。性質の違う停車場を束ねる（操車場2線＋保線車用引上げ線1 など）
  └ 停車場 Station          場所。駅・信号場・引上げ線・留置線・検修など
      └ 停車区間 StationSection   線路上の1区間。番線ごとに1本以上
```

保存する線路区間は**停車区間1種だけ**にする。従来の`ranges`（所有区間）と`stopPoints`（停車可能区間）の2本持ちを廃止する。

**止められる範囲は保存しない。**分岐支障・他停車場との間隔・最短長を引いた結果は、必要なときに停車区間から算出する。

## なぜ2本持ちを捨てるか

同じ1組のフィールドで、正本の向きが命令ごとに逆転していた。

|経路|正本|他方|
|---|---|---|
|建設・駅設置（`station.createRange`・`station.extend`）|`ranges`|`stopPoints`を算出|
|停車範囲の直接編集（`station.stop.*`）|`stopPoints`|`ranges`を`mergeRanges`で derive|
|OSM取込・旅客ホーム|`stopPoints`（実測ホーム端）|`syncRangesToStopPoints`で derive|

副作用として次の歪みが出ていた。

- `stopPoints`のIDが`${station.id}-sp-${index+1}`の**位置依存**。経路の停車が`stopPointId`を保存しているため、範囲を編集すると同じIDが別区間を指し得た。
- 算出（`computeStopPoints`）が**他停車場の`stopPoints`を読む**。算出へ寄せると相互再帰になる形だった。
- 保存の検査が「停車可能区間は分岐支障と無関係であること」を要求していたため、所有区間に支障部分を含む正当なマップが読めない事故が起きていた。

## 採った形と捨てた案

### 採用: 停車場1つが番線ごとの停車区間を持つ

2面4線の駅は**停車場1つ・停車区間4本**になる。駅グループは「構内に性質の違う停車場が複数ある」ときに使う。

### 捨てた案A: 停車場＝1線（従来）

旅客駅46に対し停車場113という実測（[駅形状監査](../research/tojo-station-shape-audit.md)）のとおり、1線ごとに停車場を作っていた。同名が4件並び、グループにも属していなかったため、施設一覧は表示だけを1行へまとめてしのいでいた。番線の区別が実体の同一性に埋まるため、経路の停車が「どの駅か」ではなく「どの線か」を指す形になる。

### 捨てた案B: 停車可能区間だけを保存する

編集UIとOSM取込が実際に作っているのはこちらだが、所有の宣言が消える。「川越市は196 m持っていて、分岐支障で106 mしか使えない」のうち90 mが記録から消え、線路の撤去・編集ロック（`stationOwnsRanges`）と構内の排他の根拠を失う。

## 型

```ts
/** 停車区間。停車場が持つ線路上の1区間。IDは作成時に決め、算出で振り直さない。 */
export interface StationSection { id: string; trackId: string; startM: number; endM: number }

export interface Station {
  id: string; name: string; role: StationRole; complexId?: string; position: Point;
  sections: StationSection[];           // 停車区間。unresolvedReason がある間だけ空を許す
  unresolvedReason?: string; basis: "source" | "layout"; note?: string;
}
```

算出側は保存しない。

```ts
/** 停車区間のうち実際に止められる範囲。分岐支障・他停車場との間隔・最短長を除く。 */
export function usableSpans(state: MapState, station: Station): UsableSpan[];
interface UsableSpan { sectionId: string; trackId: string; startM: number; endM: number; startPosition: Point; endPosition: Point }
```

- 旅客ホーム（`platform`）は実測のホーム端をそのまま返す。支障で削らない。
- 他停車場の除外は**他停車場の停車区間**を基準にする。算出結果を参照しないため再帰しない。
- 経路の停車は`sectionId`で停車区間を指す。`stopPointId`・`stopPointIndex`は廃止する。

## 保存形式v19

- `Station.ranges`・`Station.stopPoints`を`Station.sections`へ統合する。移行は`mergeRanges([...ranges, ...stopPoints])`とし、IDを`${station.id}-s-N`で振る。
- `RouteStop.stopPointId`・`stopPointIndex`を落とし、`sectionId`を入れる。移行は`trackId`と`distanceM`から含む停車区間を引く。
- **同名の停車場を自動で統合はしない。**役割・所属・基準が違う場合に誤って1つへ潰す危険があるため、移行は形だけを変える。113→46の集約はOSM取込側（1駅1停車場で作る）で解決し、既存マップには`station.merge`を使う。

## 影響

- 保存の検査から「停車可能区間が分岐支障と無関係であること」の要求を外す。停車区間は支障部分を含んでよい（含んだまま、止められる範囲は算出で狭まる）。
- `station.stop.add/resize/delete`は`station.section.add/resize/delete`へ改名する。編集対象が停車区間になるため。
- 地図描画は算出した範囲を描く。停車区間は構内の色面として描く。

## 関連

[長期課題: 停車場・構内・用途領域の実体設計](../planning/station-entity-design.md) / [現在仕様](../features/station-complex-areas.md) / [ER図](../src/data-model.md)
