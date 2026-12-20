# MapPublisher 修正仕様書：標高タイルのレイヤーを地図と分けて扱う

**バージョン:** 1.0
**作成日:** 2026年12月11日
**対象:** MapPublisher（`js/tileData.js`・`js/app.js`・`js/constants.js`・`index.html`・`docs/`）
**起点:** DownloadArea 2026-12 版（`tile_manifest.json` に標高タイルのレイヤーを追加した。実装済み）
**関連:** [minoh-hiking 修正仕様書 `changespec-dem-minoh-hiking-202612.md`](../../DownloadArea/docs/changespec-dem-minoh-hiking-202612.md)（3D表示・公開API 契約 3.3）

> **実装済み**（2026-12-11。§3.4 の任意の注意も入れた）。本書は、そのとき必要だった修正をまとめたもの。
> 現行の仕様は [機能仕様 §3.5](funcspec-202612.md)・[データ仕様 §5](dataspec-202612.md)・
> [利用者の手引 7章](usersGuide-202612.md) を正とする。

---

## 1. 背景

minoh-hiking でハイキングルートを3D表示するため、DownloadArea の `tile_manifest.json` に
**標高タイルのレイヤー**が加わった。各レイヤーには、タイルの種類を表す **`tileset`** も付く。

```json
{
  "source": "download-area-edited",
  "layers": {
    "z14_default":       { "tileset": "std",       "z": 14, "buffer_m_max": 300, "tile_count": 8,   "tiles": [] },
    "z15_default":       { "tileset": "std",       "z": 15, "buffer_m_max": 300, "tile_count": 25,  "tiles": [] },
    "z16_default":       { "tileset": "std",       "z": 16, "buffer_m_max": 300, "tile_count": 91,  "tiles": [] },
    "z17_default":       { "tileset": "std",       "z": 17, "buffer_m_max": 300, "tile_count": 340, "tiles": [] },
    "z18_optional":      { "tileset": "std",       "z": 18, "buffer_m_max": 160, "tile_count": 941, "tiles": [] },
    "dem10_z14_default": { "tileset": "dem_png",   "z": 14, "buffer_m_max": 100, "tile_count": 14,  "tiles": [] },
    "dem5_z15_default":  { "tileset": "dem5a_png", "z": 15, "buffer_m_max": 100, "tile_count": 35,  "tiles": [] },
    "dem1_z17_optional": { "tileset": "dem1a_png", "z": 17, "buffer_m_max": 100, "tile_count": 321, "tiles": [] }
  }
}
```

| `tileset` | 内容 | 範囲 |
|---|---|---|
| `std`（無いときもこれ） | 地理院 標準地図 | ポイントの円＋ルートの中間点を含むタイル（今までどおり） |
| `dem_png` | 標高 10m | 5m の親タイル |
| `dem5a_png` | 標高 5m | ルートから片側 `buffer_m_max`(m) 以内 |
| `dem1a_png` | 標高 1m（任意） | 同上 |

- 標高のレイヤーは、DownloadArea でルートを読み込んで出力したときだけある
- 公開API は改修なしで受け付ける（DownloadArea の出力を `validateTileManifest` に通して確認済み）。契約は 3.3（`tileset` の追加のみ）

---

## 2. 今のまま読み込むと起きること

| 箇所 | 起きること | 影響 |
|---|---|---|
| `tileData.js` `zoomLevelsOf` | 同じ z のレイヤーを1つの選択肢にまとめ、枚数も足す。**標高 z14・z15・z17 が地図の z14・z15・z17 に混ざる** | 「z17」を選ぶと、地図 340枚と標高1m 321枚の範囲が重ねて描かれる。地図の範囲を確かめられない |
| `tileData.js` `tilesAtZoom` | 同上（z だけで集める） | 同上 |
| `app.js` `updateTileSummary` | レイヤーキーごとの枚数を並べる | 8レイヤーが1行に並び読みにくいが、誤りではない |
| `publish.js` 公開の確認・出力ファイル名 | レイヤー別の枚数・レイヤー数と合計 | そのままでよい |
| `findFormatProblem` / `buildPublishData` | 体裁の確認・そのまま送る | そのままでよい |

**公開そのものは今のままでもできる。** 直すのは「地図に描く範囲」と「枚数の見せ方」だけ。
ただし範囲を目で確かめられないまま公開することになるので、標高を含むファイルを初めて公開する前に直す。

---

## 3. 修正内容

### 3.1 `tileData.js`：表示する対象を「z」から「種類＋z」に変える

| 今 | 修正後 |
|---|---|
| `zoomOf(key, layer)` で z を得る | そのまま使う。加えて `tilesetOf(layer)`（`typeof layer.tileset === 'string' ? layer.tileset : 'std'`）を設ける |
| `zoomLevelsOf(manifest)` → `[{ z, count }]` | `displayTargetsOf(manifest)` → `[{ id, tileset, z, label, count }]`。`id` は `` `${tileset}:${z}` ``。**同じ種類・同じ z のレイヤーだけ**まとめる |
| `tilesAtZoom(manifest, z)` | `tilesOf(manifest, target)`。`tileset` と `z` の両方が一致するレイヤーのタイルを集める |
| `state.zoom` / `setZoom(z)` / `getZoom()` | `state.target`（`id`）/ `setTarget(id)` / `getTarget()` |
| `pickDefaultZoom` | 既定は **`std` の中から** `TILE_DEFAULT_ZOOM`（17）に最も近いもの。`std` が無いファイルなら先頭 |

並び順は「地図（z 昇順）→ 標高（z 昇順）」にする。`label` は次のとおり。

| `tileset` | `label` の例 |
|---|---|
| `std` | `z17` |
| `dem_png` / `dem5a_png` / `dem1a_png` | `標高10m z14` / `標高5m z15` / `標高1m z17` |
| 上記以外 | `{tileset} z{z}`（知らない種類も、名前のまま選べるようにする） |

`layerCountsOf` / `countTilesOf` は変えない（公開の確認・出力ファイル名・API の件数と数え方を揃えるため）。

### 3.2 描く色を種類で分ける（`constants.js`・`tileData.js` の `redraw`）

- 標高のレイヤーは地図（紫）と別の色で描く。DownloadArea の図示と同じ**茶**にする

```js
// 標高タイルのダウンロード領域の見た目（DownloadArea の DEM_GRID_COLOR と同じ茶）。
// 地図タイル（紫）・ハイキングマップデータ（緑・青）・通行止め（赤・黄）と見分ける
export const DEM_AREA_STYLE = {
    color: '#92400E',
    weight: 2,
    opacity: 0.9,
    fillColor: '#B45309',
    fillOpacity: 0.15
};
```

- `redraw` は `tilesetOf` が `std` なら `TILE_AREA_STYLE`、それ以外なら `DEM_AREA_STYLE` を使う

### 3.3 画面（`index.html`・`app.js`）

| 箇所 | 修正 |
|---|---|
| セクション見出し | 「地図タイルのダウンロード領域」→「**地図・標高タイルのダウンロード領域**」 |
| 選択欄のラベル | 「ズームレベル」→「**表示する範囲**」 |
| `updateTileZoomOptions` | `displayTargetsOf` から作る。`<optgroup label="地図">` と `<optgroup label="標高">` に分ける（標高が無いファイルでは標高のグループを出さない） |
| 選択欄の `change` | `TileData.setTarget(this.value)` |
| `updateTileSummary` | 地図と標高を分けて出す（下記） |

枚数の表示（`tileCounts`）：

```
地図: z14_default 8 / z15_default 25 / z16_default 91 / z17_default 340 / z18_optional 941（計 1405枚）
標高: dem10_z14_default 14 / dem5_z15_default 35 / dem1_z17_optional 321（計 370枚）
```

- 標高のレイヤーが無いファイルでは、標高の行に「**標高: なし**」と出す。
  ルートを読み込まずに出力したファイルを公開すると、配信中の標高タイルの一覧が消える。そのことに公開前に気づけるようにする

### 3.4 公開の確認（`publish.js`）

- `breakdownTiles` はそのまま（レイヤーキーごとの枚数を並べる）
- 任意：公開中のデータに標高のレイヤーがあり、これから公開するデータに無いときは、確認ダイアログに
  「標高タイルの一覧が配信から消えます」を足す（§3.3 と同じ理由）

---

## 4. 変えないこと

| 項目 | 理由 |
|---|---|
| 体裁の確認（`findFormatProblem`） | `tileset` の値の検査は公開API の責務（契約 §11。検証ルールを再実装しない） |
| 送る内容（`buildPublishData`） | 読み込んだまま送る（契約 §3.6） |
| 出力ファイル名（`TileManifest-{version}_L{レイヤー数}_T{合計}.json`） | レイヤー数が 5 → 8 になるだけ |

---

## 5. 直す文書

| 文書 | 内容 |
|---|---|
| `docs/funcspec-202612.md` | タイル一覧の節：表示する範囲の選択（地図／標高）、色、枚数の表示、標高が無いときの表示 |
| `docs/dataspec-202612.md` | `tile_manifest.json` の構造に `tileset` と標高の3レイヤー |
| `docs/usersGuide-202612.md` | 標高タイルの範囲の確かめ方、ルートを読み込まずに出力したファイルの注意 |

---

## 6. 確かめること

| 読み込むファイル | 確かめること |
|---|---|
| 2026-12 版の DownloadArea の出力（ルートあり） | 選択欄が地図と標高に分かれる。「z17」で地図だけ（紫）、「標高1m z17」で標高だけ（茶）が描かれる。枚数が地図と標高に分かれる |
| 同（ルートなし） | 標高のグループが出ない。枚数に「標高: なし」 |
| 2026-12 より前の出力（`tileset` なし） | 今までと同じに見える（全レイヤーを `std` とみなす） |
| 公開中のデータへの復元 | 上と同じく、種類ごとに分かれて描かれる |
