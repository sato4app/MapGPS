// 地図・標高タイルのダウンロード領域（tiles）の保持・表示・件数
//
// DownloadArea が出力した tile_manifest.json を読み込み、そのまま公開する。
// 公開スキーマの正本は minoh-hiking `docs/publish-api-202608.md` §3.6。
// GeoJSON ではないため整形は行わないが、地図には描く。
// タイル一覧は地点でもルートでもないものの、「どの範囲を配信するのか」は
// 地図に重ねないと確かめられず、取り違えにも気づけないため。
//
// レイヤーには地図タイル（std）と標高タイル（dem_png 等）がある（layers.*.tileset。契約 3.3）。
// 範囲は種類とズームレベルごとに違う。地図は「ポイントの円＋ルートの中間点」、
// 標高は「ルートからの距離」で決まるため、同じ z でもまとめて描くと地図の範囲を確かめられない。
// そこで表示する対象は「種類＋z」で分け、一度に描けるのは1つ分とする。
// どれを描くかは画面の選択に従う。

import {
    TILE_AREA_STYLE, DEM_AREA_STYLE, TILE_DEFAULT_ZOOM,
    MAP_TILESET, DEM_TILESET_LABELS, TILE_GROUP_LABELS
} from './constants.js';

const state = {
    map: null,
    layer: null,
    manifest: null,  // 読み込んだ tile_manifest.json（そのまま保持する）
    target: null     // 地図に描く対象の id（`${tileset}:${z}`。未読み込みのときは null）
};

export function init(map) {
    state.map = map;
}

// ===== 体裁の確認 =====

// 「読ませたファイルが tile_manifest.json かどうか」だけを見る。問題が無ければ null。
// z の範囲・座標の妥当性・tile_count の一致といった検証ルールは再実装しない
// （契約 §11。判定はサーバーに任せ、失敗時は API の日本語メッセージをそのまま出す）。
//
// 読み込み時と公開直前の双方から呼び、同じ判定を使う。
export function findFormatProblem(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)
        || !json.layers || typeof json.layers !== 'object' || Array.isArray(json.layers)) {
        return 'タイル一覧（layers を持つ tile_manifest.json）ではありません';
    }
    if (Object.keys(json.layers).length === 0) {
        return 'レイヤーが1つもありません';
    }
    return null;
}

// ===== 件数 =====
// 読み込んだデータと公開中のデータの双方に当てるため、state ではなく引数から数える。

function hasLayers(manifest) {
    return Boolean(manifest && manifest.layers && typeof manifest.layers === 'object');
}

// レイヤー1つ分のタイル枚数。tiles が配列でなければ 0 として数える
// （不正な中身の判定はサーバーの責務。ここでは表示のために数えるだけ）
function layerTileCount(layer) {
    return layer && Array.isArray(layer.tiles) ? layer.tiles.length : 0;
}

// レイヤーごとの枚数を、マニフェストに現れる順で返す。種類（地図・標高）は区別しない
// （公開の確認・出力ファイル名・API の件数と数え方を揃えるため）。
// レイヤーキーは表示にもそのまま使う（サーバーも命名を検証しない。constants.js を参照）
export function layerCountsOf(manifest) {
    if (!hasLayers(manifest)) return [];
    return Object.entries(manifest.layers)
        .map(([key, layer]) => ({ key, count: layerTileCount(layer) }));
}

// 全レイヤーのタイル枚数の合計（契約 §5.2 の count と同じ数え方）
export function countTilesOf(manifest) {
    return layerCountsOf(manifest).reduce((sum, l) => sum + l.count, 0);
}

// ===== 種類（地図・標高） =====

// レイヤーのタイルの種類。無いとき（2026-12 より前の出力）は地図（std）とみなす。
// 値の検査はしない（公開API の責務。契約 §11）
function tilesetOf(layer) {
    return layer && typeof layer.tileset === 'string' ? layer.tileset : MAP_TILESET;
}

// 種類の区分。知らない種類は「その他」として名前のまま扱う
function groupOf(tileset) {
    if (tileset === MAP_TILESET) return 'map';
    if (Object.hasOwn(DEM_TILESET_LABELS, tileset)) return 'dem';
    return 'other';
}

// 区分ごとのレイヤー別枚数（画面の枚数表示に使う）。区分は TILE_GROUP_LABELS の順で、
// レイヤーの無い区分も含めて返す（「標高: なし」を出すため）。
// レイヤーはマニフェストに現れる順。数え方は layerCountsOf と同じ。
export function layerGroupsOf(manifest) {
    const groups = new Map(Object.keys(TILE_GROUP_LABELS).map(group => [group, []]));

    if (hasLayers(manifest)) {
        Object.entries(manifest.layers).forEach(([key, layer]) => {
            groups.get(groupOf(tilesetOf(layer))).push({ key, count: layerTileCount(layer) });
        });
    }

    return [...groups.entries()].map(([group, layers]) => ({
        group,
        label: TILE_GROUP_LABELS[group],
        layers,
        total: layers.reduce((sum, l) => sum + l.count, 0)
    }));
}

// 標高タイルが1枚以上あるか。公開すると配信中の標高タイルの一覧が消えることを
// 確認ダイアログで知らせるために使う（publish.js を参照）
export function hasDemTiles(manifest) {
    return layerGroupsOf(manifest).some(g => g.group === 'dem' && g.total > 0);
}

// ===== 表示する対象（種類＋ズームレベル） =====

// レイヤーのズームレベル。z が数値ならそれを使い、無ければキー（z17_default 等）から拾う。
// レイヤーキーは読み替えない決まりだが（契約 §5.1）、ここで読むのは
// 表示する対象を選ぶためだけで、件数表示や公開する中身には手を触れない。
function zoomOf(key, layer) {
    if (layer && typeof layer.z === 'number' && Number.isFinite(layer.z)) return layer.z;
    const matched = /z(\d+)/.exec(key);
    return matched ? Number(matched[1]) : null;
}

// 選択欄に出す名前。地図は z だけ、標高は解像度を添える、知らない種類は名前のまま
function targetLabel(tileset, z) {
    switch (groupOf(tileset)) {
        case 'map': return `z${z}`;
        case 'dem': return `${DEM_TILESET_LABELS[tileset]} z${z}`;
        default: return `${tileset} z${z}`;
    }
}

const GROUP_ORDER = Object.keys(TILE_GROUP_LABELS);
const DEM_ORDER = Object.keys(DEM_TILESET_LABELS);

// 並び順: 区分（地図 → 標高 → その他）→ z 昇順 → 種類（標高は解像度の粗い順、その他は名前順）
function compareTargets(a, b) {
    return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group)
        || a.z - b.z
        || DEM_ORDER.indexOf(a.tileset) - DEM_ORDER.indexOf(b.tileset)
        || a.tileset.localeCompare(b.tileset);
}

// マニフェストに現れる「種類＋z」を、重複を除いて並べて返す。
// 同じ種類・同じ z のレイヤーが複数あれば（基本／詳細など）1つの選択肢にまとめ、枚数は合算する。
// 種類が違えば同じ z でもまとめない（地図と標高では範囲の決め方が違うため）。
export function displayTargetsOf(manifest) {
    const byId = new Map();

    if (hasLayers(manifest)) {
        Object.entries(manifest.layers).forEach(([key, layer]) => {
            const z = zoomOf(key, layer);
            if (z === null) return;

            const tileset = tilesetOf(layer);
            const id = `${tileset}:${z}`;
            const target = byId.get(id);
            if (target) {
                target.count += layerTileCount(layer);
                return;
            }
            byId.set(id, {
                id, tileset, z,
                group: groupOf(tileset),
                label: targetLabel(tileset, z),
                count: layerTileCount(layer)
            });
        });
    }

    return [...byId.values()].sort(compareTargets);
}

// 既定の対象は地図（std）の中から選ぶ。TILE_DEFAULT_ZOOM が無いファイルもありうるため、
// そのときは最も近いレベル（同じ距離なら詳細な側）を選ぶ。
// 地図のレイヤーが無いファイルなら先頭（並び順で最初のもの）にする。
function pickDefaultTarget(targets) {
    const maps = targets.filter(t => t.group === 'map');
    if (maps.length === 0) return targets.length > 0 ? targets[0].id : null;

    return maps.reduce((best, target) => {
        const distance = Math.abs(target.z - TILE_DEFAULT_ZOOM);
        const bestDistance = Math.abs(best.z - TILE_DEFAULT_ZOOM);
        if (distance < bestDistance) return target;
        if (distance === bestDistance && target.z > best.z) return target;
        return best;
    }).id;
}

// ===== 読み込み =====

// 読み込みは置換方式（公開が全置換のため。mapData.js の load を参照）
export function load(json) {
    const problem = findFormatProblem(json);
    if (problem) throw new Error(problem);

    state.manifest = json;
    // 選択候補はファイルごとに変わる。前のファイルで選んでいた対象は引き継がず、
    // 読み込むたびに既定へ戻す（無い対象が選ばれたままになるのを防ぐ）
    state.target = pickDefaultTarget(displayTargetsOf(json));

    redraw();
    return { total: getTotal(), layers: Object.keys(json.layers).length };
}

export function clear() {
    state.manifest = null;
    state.target = null;
    redraw();
}

export function isLoaded() {
    return state.manifest !== null;
}

export function getLayerCounts() {
    return layerCountsOf(state.manifest);
}

export function getTotal() {
    return countTilesOf(state.manifest);
}

export function getLayerGroups() {
    return layerGroupsOf(state.manifest);
}

export function getTargets() {
    return displayTargetsOf(state.manifest);
}

export function getTarget() {
    return state.target;
}

// ===== 描画 =====
//
// 領域は「塗り」と「外周線」に分けて描く。
// 塗りは行ごとの帯にまとめ、外周線は隣にタイルが無い辺だけをつないで引く。
// 帯そのものに線を引くと領域の中に横線が並び、区切りがあるように見えてしまう。

// タイル格子の角 [x, y] の緯度経度。
// 地理院タイルも一般的なスリッピーマップと同じ規則（Web メルカトル）で並ぶ。
// タイル [x, y] の北西端は角 [x, y]、南東端は角 [x+1, y+1] にあたる。
function cornerLatLng(x, y, z) {
    const n = Math.pow(2, z);
    const lng = x / n * 360 - 180;
    const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
    return { lat, lng };
}

// 表示する対象（種類＋z）のタイル座標を集める。種類と z の両方が一致するレイヤーを合わせる。
// 数値の組でないものは描けないので除き、重複は取り除く
// （不正な中身の判定はサーバーの責務。ここでは描くために整えるだけ）。
function tilesOf(manifest, target) {
    const seen = new Set();
    const tiles = [];

    Object.entries(manifest.layers).forEach(([key, layer]) => {
        if (tilesetOf(layer) !== target.tileset || zoomOf(key, layer) !== target.z) return;
        if (!layer || !Array.isArray(layer.tiles)) return;

        layer.tiles.forEach(tile => {
            if (!Array.isArray(tile) || typeof tile[0] !== 'number' || typeof tile[1] !== 'number') return;
            const key = `${tile[0]},${tile[1]}`;
            if (seen.has(key)) return;
            seen.add(key);
            tiles.push({ x: tile[0], y: tile[1] });
        });
    });

    return tiles;
}

// 整数の集まりを、連続する区間 [先頭, 末尾] の配列にする（昇順）。
// 塗りの帯（行内で連続する x）にも外周線（同じ向きに連続する辺）にも使う。
function consecutiveRuns(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const runs = [];
    let start = sorted[0];
    let prev = sorted[0];

    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === prev + 1) {
            prev = sorted[i];
            continue;
        }
        runs.push([start, prev]);
        start = sorted[i];
        prev = sorted[i];
    }
    runs.push([start, prev]);

    return runs;
}

// key -> 値の配列。同じ行・同じ列の要素を集めるために使う
function pushTo(map, key, value) {
    if (map.has(key)) map.get(key).push(value);
    else map.set(key, [value]);
}

// 塗り用の矩形。同じ行（y）で x が連続するタイルを1枚の矩形にまとめる。
// z18 では数千枚になることがあり、1枚ずつ矩形を作ると地図の操作が重くなる。
function fillRects(tiles, z) {
    const rows = new Map();   // y -> x の配列
    tiles.forEach(t => pushTo(rows, t.y, t.x));

    const rects = [];

    rows.forEach((xs, y) => {
        consecutiveRuns(xs).forEach(([x1, x2]) => {
            const northWest = cornerLatLng(x1, y, z);
            const southEast = cornerLatLng(x2 + 1, y + 1, z);
            rects.push([[southEast.lat, northWest.lng], [northWest.lat, southEast.lng]]);
        });
    });

    return rects;
}

// 外周線。隣にタイルが無い辺だけを集め、同じ向きに連続する分をつないで1本にする。
// 領域の境目がはっきりし、階段状の輪郭にタイルの粒度も残る。
function outlineLines(tiles, z) {
    const filled = new Set(tiles.map(t => `${t.x},${t.y}`));
    const has = (x, y) => filled.has(`${x},${y}`);

    const horizontal = new Map();   // 角の y -> 角の x の配列（上辺・下辺）
    const vertical = new Map();     // 角の x -> 角の y の配列（左辺・右辺）

    tiles.forEach(({ x, y }) => {
        if (!has(x, y - 1)) pushTo(horizontal, y, x);
        if (!has(x, y + 1)) pushTo(horizontal, y + 1, x);
        if (!has(x - 1, y)) pushTo(vertical, x, y);
        if (!has(x + 1, y)) pushTo(vertical, x + 1, y);
    });

    const lines = [];

    horizontal.forEach((xs, y) => {
        consecutiveRuns(xs).forEach(([x1, x2]) => {
            const from = cornerLatLng(x1, y, z);
            const to = cornerLatLng(x2 + 1, y, z);
            lines.push([[from.lat, from.lng], [to.lat, to.lng]]);
        });
    });

    vertical.forEach((ys, x) => {
        consecutiveRuns(ys).forEach(([y1, y2]) => {
            const from = cornerLatLng(x, y1, z);
            const to = cornerLatLng(x, y2 + 1, z);
            lines.push([[from.lat, from.lng], [to.lat, to.lng]]);
        });
    });

    return lines;
}

function redraw() {
    if (!state.map) return;

    if (state.layer) {
        state.map.removeLayer(state.layer);
        state.layer = null;
    }
    if (!state.manifest || state.target === null) return;

    const target = displayTargetsOf(state.manifest).find(t => t.id === state.target);
    if (!target) return;

    const tiles = tilesOf(state.manifest, target);
    if (tiles.length === 0) return;

    // 地図は紫、標高（と知らない種類）は茶。同時には描かないが、
    // 切り替えたときに「いま見ているのはどちらか」が色で分かるようにする
    const style = target.tileset === MAP_TILESET ? TILE_AREA_STYLE : DEM_AREA_STYLE;

    const layer = L.layerGroup();
    // 領域は背景であり、確認する対象は地点とルート。
    // クリックを奪わないよう interactive: false にする
    const common = { pane: 'tileAreas', interactive: false };

    fillRects(tiles, target.z).forEach(bounds => {
        layer.addLayer(L.rectangle(bounds, {
            ...common,
            stroke: false,
            fillColor: style.fillColor,
            fillOpacity: style.fillOpacity
        }));
    });

    outlineLines(tiles, target.z).forEach(latlngs => {
        layer.addLayer(L.polyline(latlngs, {
            ...common,
            color: style.color,
            weight: style.weight,
            opacity: style.opacity
        }));
    });

    state.layer = layer;
    if (document.getElementById('tileVisible').checked) {
        layer.addTo(state.map);
    }
}

// 表示する対象を変える（画面の選択に従う。id は displayTargetsOf の id）
export function setTarget(id) {
    state.target = typeof id === 'string' && id !== '' ? id : null;
    redraw();
}

export function setVisible(visible) {
    if (!state.layer) return;
    if (visible) state.layer.addTo(state.map);
    else state.map.removeLayer(state.layer);
}

// ===== 公開用整形 =====

// 整形しない。読み込んだ内容をそのまま送る（契約 §3.6）。
//
// 読み込んだファイルには DownloadArea が入れた version（`yyyy-MM` 形式）が残っているが、
// 公開する version は画面の入力欄で決まる（契約 3.0 §4）。publish.js が送信直前に
// 上書きするため、ここでは取り除かない。updatedAt はサーバーが付ける。
export function buildPublishData() {
    return state.manifest;
}
