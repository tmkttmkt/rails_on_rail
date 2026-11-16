---
md_class: history
created: 2026-11-14
status: adopted
---

# Design: 停車場の部分を直接編集する

停車場は一つのIDを維持し、`stopPoints`の各区間をUI上の「部分」とする。新しい保存型は追加しない。

## 共通命令

- `station.stop.add`：stationId・trackId・startM・endM。既存駅へ部分を追加する。
- `station.stop.resize`：stationId・stopPointId・startM・endM。部分IDと線路を維持して範囲を更新する。
- `station.stop.delete`：stationId・stopPointId。指定部分のみ削除する。

元の`station.extend`は互換命令として残すが、直接編集では用いない。追加時の部分IDは既存IDと衝突しない番号を採番する。変更後は端点座標と代表位置を更新する。

## 所有区間と未設定駅

変更前の部分区間だけを`ranges`から差し引き、更新／追加する新範囲を加えて重なり・隣接をまとめる。他の部分と、分岐支障等で停車範囲に含まれない従来の所有区間は維持する。

最後の部分を削除しても停車場は消さず、`unresolvedReason`に範囲未設定を記す。代表位置は最後の位置を保ち、線路上の二点指定で部分を追加すると未設定理由を解除する。

## 整合性

範囲は線路内で1 m以上とし、他の部分・別の所属停車場が所有する区間との重複を拒否する。非旅客は分岐支障を検査する。車両配置・運転または経路参照中は拒否し、変更失敗時は元のMapStateを維持する。シミュレーションはDOMに依存しない。

## UI

端の丸→新しい端、空いている線路の始端→終端、部分のダブルクリック→削除確認で操作する。クリック後の端点・長さをプレビューし、Escapeで取消できる。ダブルクリックが範囲変更を同時に確定しないよう、既存部分上の単クリックの処理を遅延させる。

[Task](../tasks/2026-11-14_direct-station-range-editing.md) / [現在仕様](../features/station-construction-editor.md)
