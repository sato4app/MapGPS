// アプリケーション全体で使用する定数定義

// 版日付（MapGPS のカードに表示する版と揃える）
export const APP_VERSION = '2026-08-23';

// デフォルト設定
export const DEFAULTS = {
    // 地図設定
    MAP_CENTER: [34.853667, 135.472041], // 箕面大滝
    MAP_ZOOM: 15,
    MAP_MAX_ZOOM: 18,

    // 地理院地図タイル
    GSI_TILE_URL: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    GSI_ATTRIBUTION: '<a href="https://maps.gsi.go.jp/development/ichiran.html">地理院タイル</a>'
};

// ===== 公開API =====
// 仕様の正本は minoh-hiking `docs/publish-api-202608.md`（契約バージョン 2.1）。
// 検証ルール・エラー文言をここに再実装しないこと。判定はサーバーに任せ、
// 失敗時は API が返した日本語メッセージをそのまま表示する。
const API_ORIGIN = 'https://minoh-hiking.vercel.app';

export const API_URLS = {
    manifest: `${API_ORIGIN}/api/manifest`,
    mapdata: `${API_ORIGIN}/api/mapdata`,
    closures: `${API_ORIGIN}/api/closures`,
    tiles: `${API_ORIGIN}/api/tiles`
};

// 公開トークンの保存先（この端末のみ。認証失敗〈401〉時は削除して再入力を促す）
// 全データセット共通（サーバー側の環境変数 MAP_PUBLISH_TOKEN と同一）
export const PUBLISH_TOKEN_KEY = 'map-publisher.publish-token';

// ===== 公開スキーマ =====
// 正本は publish-api-202608.md §3。ここには「どの type を公開するか」だけを持つ。

// ハイキングマップデータとして公開する type（これ以外は公開時に除去する）
export const MAPDATA_TYPES = ['ポイントGPS', 'route', 'spot'];

// 公開対象外の type の表示名（除外件数の内訳表示で使用）
export const EXCLUDED_TYPE_LABELS = {
    route_waypoint: 'ルート中間点',
    area: 'エリア',
    closure: '通行止め地点',
    facility: '使用禁止施設'
};

// 公開対象外のうち、除外を知らせないもの。
// `point`（画像変換済みポイント）は `ポイントGPS` と同じ地点を別に持っているだけで、
// 除外は仕様どおりであり運用者が対応することもない。毎回知らせても判断材料にならず、
// 本当に確認してほしい除外（エリア・通行止め地点の混入など）が埋もれる。
export const SILENT_EXCLUDED_TYPES = ['point'];

// ===== 読み込むファイルの名前 =====
// 0件のファイルは中身からデータセットを見分けられず、取り違えると別のデータを全消去しうる。
// そのため0件のときだけ、名前の先頭がこれに一致するものに限って読み込む
// （MapEditor の出力名と、本アプリの「公開済みデータを出力」の出力名）。
export const MAPDATA_FILE_PREFIXES = ['MapGPS-', 'MapData-'];
export const CLOSURE_FILE_PREFIXES = ['Closure-'];

// ===== ハイキングマップデータ（mapdata）の表示 =====
// minoh-hiking のマーカー設定の既定値（config.js の MARKER_TYPES）に合わせ、
// 公開後にユーザーが見る地図との見え方を揃える。
export const MAPDATA_STYLES = {
    'ポイントGPS': { color: '#00AA00', shape: 'circle', size: 12 },
    spot: { color: '#1E90FF', shape: 'square', size: 10 },
    route: { color: '#007d00', weight: 3, opacity: 0.85 }
};

// 地点のポップアップの最大高さ（px）。縮小表示で多数の地点が重なったときは中をスクロールする
export const MAPDATA_POPUP_MAX_HEIGHT = 240;

// 件数表示のラベル（公開スキーマの type 順に並べる）
export const MAPDATA_TYPE_LABELS = {
    'ポイントGPS': 'ポイント',
    route: 'ルート',
    spot: 'スポット'
};

// ===== 通行止め・通行困難地点（closures）の表示 =====

// マーカーの既定スタイル。minoh-hiking の既定値（config.js の MARKER_TYPES）に合わせる。
// 通行止め=赤の輪と斜線に歩く人（歩行者通行止め風）、通行困難=警戒（黄色のひし形に黒の「!」）
export const CLOSURE_STYLES = {
    closed: { color: '#DC2626', shape: 'noThoroughfare', size: 20 },
    difficult: { color: '#FACC15', shape: 'warning', size: 20 }
};

// マーカーアイコンの当たり領域（px）。描画サイズ（20px）より大きい正方形を確保する。
// 警戒のひし形は外側に白の縁（片側 3px）が付くため、26px 以上が必要。
export const CLOSURE_ICON_BOX = 28;

// 区分（kind）の表示ラベル
export const CLOSURE_KIND_LABELS = {
    closed: '通行止め',
    difficult: '通行困難'
};

// 区分の既定値。MapEditor の CLOSURE_DEFAULT_KIND と揃える。
// 公開スキーマでは kind は closed / difficult のみで、未選択は存在しない。
export const CLOSURE_DEFAULT_KIND = 'closed';

// ===== 使用禁止施設（closures に同居する facility）の表示 =====
// MapEditor が通行止め地点と同じ Closure-*.geojson に入れて出力する。スポットが基点で、
// spotId でスポットを参照し、位置・名称はスポットに合わせてある（MapEditor の役割）。

// マーカーの既定スタイル。形状・色・サイズは MapEditor の FACILITY_STYLES、minoh-hiking の既定値
// （config.js の MARKER_TYPES の facilityProhibited。20px。その他も同じ大きさで描く）と同じ。
// スポット（青の正方形）に重なるので、角の丸い正方形に記号を描く。
// prohibited: 使用禁止（黄に黒の鍵＝閉鎖）/ other: その他（橙に白の「!」）
// 使用禁止の地色は通行困難（CLOSURE_STYLES.difficult）と同じ黄。黄の地では白が見えにくいため、
// 記号は通行困難の「!」と同じ黒で描く（glyphColor）
export const FACILITY_STYLES = {
    prohibited: { color: '#FACC15', shape: 'facilityLock', glyphColor: '#111827', size: 20 },
    other: { color: '#EA580C', shape: 'facilityExclamation', glyphColor: '#ffffff', size: 20 }
};

// 区分（kind）の表示ラベル
export const FACILITY_KIND_LABELS = {
    prohibited: '使用禁止',
    other: 'その他'
};

// 区分の既定値。MapEditor の FACILITY_DEFAULT_KIND と揃える（不正値はこの値へ寄せる）
export const FACILITY_DEFAULT_KIND = 'prohibited';

// ===== 地図・標高タイルのダウンロード領域（tiles）=====
// GeoJSON ではない（契約 2.1 §3.6）。DownloadArea が出力した tile_manifest.json を
// そのまま公開するため、整形用の定義は持たない。

// 件数の単位。tiles は Feature 数ではなくタイルの枚数を数える（契約 §5.2）
export const TILE_COUNT_UNIT = '枚';

// レイヤーキー（z14_default 等）はアプリが「基本／詳細」の区分に使う。
// 命名はサーバーも検証しないため、表示でも読み替えずそのまま出す。

// タイルの種類（layers.*.tileset。契約 3.3）。無いときは地図（std）とみなす
// （2026-12 より前の DownloadArea の出力には tileset が無い）。
export const MAP_TILESET = 'std';

// 標高タイルの種類と表示名（選択欄では「標高10m z14」のように z を添える）。
// 並びは解像度の粗い順で、同じ z に複数あるときの並び順にも使う。
// tileset の値の検査はしない（公開API の責務。契約 §11）。ここに無い種類は
// 「その他」として名前のまま表示する。
export const DEM_TILESET_LABELS = {
    dem_png: '標高10m',
    dem5a_png: '標高5m',
    dem1a_png: '標高1m'
};

// タイルの区分（選択欄の optgroup・枚数表示の行の見出し）。この順に並べる
export const TILE_GROUP_LABELS = {
    map: '地図',
    dem: '標高',
    other: 'その他'
};

// 地図タイル（std）のダウンロード領域の見た目。color / weight / opacity は外周線、
// fillColor / fillOpacity は塗りに使う（tileData.js の描画を参照）。
// ハイキングマップデータ（緑・青）とも通行止め地点（赤・黄）とも重ならない紫にして、
// 3つを同時に表示しても取り違えないようにする。
// 領域は地点やルートの背面に敷くため、塗りは地理院地図が透けるくらい薄くする。
export const TILE_AREA_STYLE = {
    color: '#7C3AED',
    weight: 2,
    opacity: 0.9,
    fillColor: '#A855F7',
    fillOpacity: 0.15
};

// 標高タイルのダウンロード領域の見た目（DownloadArea の DEM_GRID_COLOR と同じ茶）。
// 地図タイル（紫）・ハイキングマップデータ（緑・青）・通行止め（赤・黄）と見分ける。
// 地図（std）以外の種類はすべてこの色で描く（tileData.js の描画を参照）
export const DEM_AREA_STYLE = {
    color: '#92400E',
    weight: 2,
    opacity: 0.9,
    fillColor: '#B45309',
    fillOpacity: 0.15
};

// 表示する範囲の既定値（地図 std のズームレベル）。読み込んだファイルに無ければ
// 最も近いレベルを選ぶ。想定する範囲（z14〜z18）の中ほどで、領域の広がりと
// 配信するタイルの細かさを同時に確かめやすい。
export const TILE_DEFAULT_ZOOM = 17;
