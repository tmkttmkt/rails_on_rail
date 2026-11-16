---
md_class: operation
---

# 接続点・継目・分岐器

接続の正本は `MapState.junctions` だけである。接続点はID・位置・接続口 `ports` を持ち、`kind` で継目 `joint` と分岐器 `turnout` を区別する。接続口は線路ID・始端／終端／途中・線路始端からの距離という埋め込み値であり、独立した実体ではない。

分岐器は形式 `typeId`、直進側 `throughTrackId`、分岐側 `divergingTrackId`、左右 `side` を必ず持つ。直進側・分岐側は接続口の `trackId` をキーとして参照する。保存検査が接続口への参加と両者が異なることを確認する。

`turnout.create` は分岐線を生成し、`turnout.attach` は既存線を接続する。両方とも分岐器型の接続点を作る。`track.connect` は継目を作る。敷設時に線路途中へ接続した場合も分岐器型となり、18番を仮設定した旨を `note` に残す。

`turnout.delete` は `{ junctionId }` で分岐器型の接続点を指定する。従来どおり分岐側線路も撤去する。継目を指定すると拒否する。配置中の編成や運行などの参照は既存の削除ガードに従う。

接続点の統合はv20で導入した。現在の保存形式はv21（[停止位置](stop-position-rules.md)）。v19の `turnouts` を参照先の接続点へ統合し、接続点ID・線路側の接続参照は保つ。分岐器の独立ID・一覧・採番は廃止する。同じ接続点への二重登録と参照切れは拒否する。旧暗黙分岐は18番・右の仮設定として `note` を残す。これは実物照合に基づく確定値ではない。

型は[model.ts](../../src/simulation/model.ts)、生成・撤去は[commands.ts](../../src/simulation/commands.ts)、移行・検査は[persistence.ts](../../src/simulation/persistence.ts)、検証結果は[Task](../tasks/2026-11-14_junction-kinds.md)を参照する。
