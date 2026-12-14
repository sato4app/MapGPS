// アプリケーション設定定数
export const CONFIG = {
    // 地図設定
    MAP_CENTER: [34.853667, 135.472041], // 箕面大滝
    MAP_ZOOM: 15,

    // 国土地理院タイル設定
    GSI_TILE_URL: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    // タイルの種類（{tileset}）ごとのURL。実測の HEAD リクエストに使う。
    // {tileset} には std（標準地図）や dem5a_png（標高）など、地理院タイルのパス名が入る。
    GSI_TILESET_URL: 'https://cyberjapandata.gsi.go.jp/xyz/{tileset}/{z}/{x}/{y}.png',
    GSI_ATTRIBUTION: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>',

    // ポイントマーカー設定
    POINT_MARKER_COLOR: '#008000',    // 緑(#008000) 赤色(#ff0000)。ポイントGPS用デフォルト
    POINT_MARKER_RADIUS: 6,
    SELECTED_POINT_COLOR: '#32cd32',  // ライムグリーン(#32cd32)  // ライム:明るい緑(#00ff00)
    // 区分別マーカー色
    POINT_MARKER_COLORS: {
        GPS: '#008000',       // 緑（ポイントGPS）
        ADDED: '#0000ff',     // 青（追加ポイント）
        EXCLUDED: '#800000'   // maroon（領域の算出から除外） 灰色(#9ca3af)
    },
    POINT_MARKER_WEIGHT: 2,
    POINT_MARKER_OPACITY: 1,
    POINT_MARKER_FILL_OPACITY: 0.8,
    POINT_TOOLTIP_OFFSET: [0, -10],

    // UI色設定
    MOVE_BUTTON_ACTIVE_COLOR: '#32cd32',  // ライムグリーン(#32cd32)

    // ファイルタイプ
    ACCEPTED_EXCEL_EXTENSIONS: ['.xlsx'],

    // Excel読み込み制限
    MAX_EXCEL_ROWS: 1000,

    // UI設定
    MESSAGE_DISPLAY_DURATION: 3000, // ms

    // 重複チェック距離（ピクセル単位）
    DUPLICATE_CHECK_DISTANCE: 10,

    // 座標表示桁数（10進緯度経度の小数点以下）
    COORDINATE_DECIMAL_DIGITS: 5,

    // ポイント区分（dropdown選択値）
    CATEGORIES: {
        GPS: 'ポイントGPS',
        ADDED: '追加ポイント',
        EXCLUDED: '領域の算出から除外'
    },

    // 仮IDフォーマット（ポイント追加時）
    TEMPORARY_ID: {
        PREFIX: 'Z#',
        PAD_WIDTH: 2,                  // Z#01, Z#02 ... の桁数
        LOCATION_PREFIX: 'Zoom DL #' // 名称の既定値: 'Zoom DL #01' のようになる
    },

    // Excelヘッダー（完全一致）
    EXCEL_HEADERS: {
        ID: 'ポイントID',
        LOCATION: '名称',
        LAT: '緯度',
        LNG: '経度',
        ELEVATION: '標高',
        CATEGORY: 'ポイント区分'
    },

    // Download領域 (タイル/円バッファ) 設定
    DOWNLOAD_AREA: {
        // ズームレベルとバッファ半径(m)
        Z14: 14,
        Z15: 15,
        Z16: 16,
        Z17: 17,
        Z18: 18,
        BUFFER_M_Z17: 300,  // z17 バッファ半径のデフォルト値
        BUFFER_M_Z18: 160,  // z18 バッファ半径のデフォルト値

        // 半径スライドバーの範囲・刻み(m)
        BUFFER_R17_MIN: 100,
        BUFFER_R17_MAX: 500,
        BUFFER_R17_STEP: 100,
        BUFFER_R18_MIN: 80,
        BUFFER_R18_MAX: 240,
        BUFFER_R18_STEP: 40,

        // ルートGeoJSON由来の中間点を加算するズームレベル。
        // 円バッファは作らず、各ズームで「点を含むタイル1枚」のみを対象にする。
        ROUTE_WAYPOINT_ZOOM_LEVELS: [14, 15, 16, 17, 18],

        // 円ポリゴン近似の頂点数（GeoJSON出力用）
        CIRCLE_VERTICES: 64,

        // 地球半径(m)
        EARTH_RADIUS_M: 6378137,

        // GeoJSON / Manifest メタデータ
        MANIFEST_SOURCE: 'download-area-edited',
        // 地図タイル（z14〜z18 のレイヤー）の種類。マニフェストの各レイヤーに tileset として書く
        MAP_TILESET: 'std',
        LAYER_KEY_Z14: 'z14_default',
        LAYER_KEY_Z15: 'z15_default',
        LAYER_KEY_Z16: 'z16_default',
        LAYER_KEY_Z17: 'z17_default',
        LAYER_KEY_Z18: 'z18_optional',
        Z17_MIN_ZOOM: 13,
        Z17_MAX_ZOOM: 17,
        Z18_MIN_ZOOM: 18,
        Z18_MAX_ZOOM: 18,

        // 出力ファイル名
        GEOJSON_FILENAME: 'tile_buffers.geojson',
        MANIFEST_FILENAME: 'tile_manifest.json',

        // タイル統計表示用
        STAT_ZOOM_LEVELS: [10, 11, 12, 13, 14, 15, 16, 17, 18],
        AVG_TILE_KB: 12, // 1タイルあたりの平均容量（地理院 std タイル経験値）

        // タイルカバー率閾値（縁タイルの足切り）
        // タイル面積に対するバッファカバー率がこの値以上のタイルのみを採用する。
        // バッファ面積がタイル面積×閾値より小さい場合（低ズーム）は閾値を適用せず、
        // 従来通り「少しでも交差するタイル」を採用する。
        COVERAGE_THRESHOLD: 0.05,        // 5%
        COVERAGE_SAMPLE_GRID: 10,        // 10×10 = 100 サンプル/タイル

        // 標高タイル（minoh-hiking の3D表示用）
        // 範囲は読み込んだルート（GeoJSON）沿いだけ。ポイントの円バッファは使わない。
        // ルートから片側 ROUTE_BUFFER_M 以内に掛かるタイルを対象にする。
        DEM: {
            // ルートからの片側の幅(m)。スライドバーの範囲・刻み・既定値
            ROUTE_BUFFER_M: 100,
            ROUTE_BUFFER_MIN: 0,
            ROUTE_BUFFER_MAX: 300,
            ROUTE_BUFFER_STEP: 50,
            // ルートを細分化する間隔(m)。頂点の間隔が広くても、線が通るタイルを取りこぼさないため。
            // 一番細かい z17 のタイル（1辺 約250m）より十分に短くする
            ROUTE_SAMPLE_STEP_M: 20,
            // レイヤー定義。キーは画面（統計表・図示の選択肢）と内部で使う識別子。
            // - 5m と 10m は標準。5m の無い所を 10m で補うため、10m は 5m の親タイルをそのまま取る
            // - 1m は任意（minoh-hiking で利用者が選んだときだけダウンロードする）
            // avgKB はサイズ推定用の1枚あたりの平均。箕面大滝周辺の実測（2026-12、各4枚）。
            // 標高タイルは地図タイルより1枚が重い（地図 z17 は 10〜23KB）
            LAYERS: {
                dem10: { key: 'dem10_z14_default', tileset: 'dem_png',   z: 14, label: '10m', avgKB: 100 },
                dem5:  { key: 'dem5_z15_default',  tileset: 'dem5a_png', z: 15, label: '5m',  avgKB: 97 },
                dem1:  { key: 'dem1_z17_optional', tileset: 'dem1a_png', z: 17, label: '1m',  avgKB: 80 }
            },
            // マニフェスト・統計表に並べる順（ズームの昇順）
            ORDER: ['dem10', 'dem5', 'dem1']
        }
    },

    // タイルグリッド表示スタイル（ズームレベル別の対象タイル矩形）
    // ズームレベルごとに枠線色を変えて視認性を確保する。
    TILE_GRID_STYLE: {
        weight: 1,
        fillOpacity: 0.12,
        interactive: false
    },
    // ズームレベル → 色（枠線・塗りで共用）。低ズームほど暖色、高ズームほど寒色。
    TILE_GRID_COLORS: {
        10: '#7f1d1d', 11: '#b91c1c', 12: '#ea580c', 13: '#d97706',
        14: '#65a30d', 15: '#16a34a', 16: '#0d9488', 17: '#1d4ed8', 18: '#6d28d9'
    },
    // 標高タイルの矩形の色（茶）。地図タイルの色と見分けられるようにする
    DEM_GRID_COLOR: '#92400e',

    // 円バッファ表示スタイル
    BUFFER_CIRCLE_Z17_STYLE: {
        color: '#1d4ed8',       // 青(枠線)
        weight: 1,
        fillColor: '#3b82f6',   // 青(塗り)
        fillOpacity: 0.02,
        interactive: false
    },
    BUFFER_CIRCLE_Z18_STYLE: {
        color: '#16a34a',       // 緑(枠線)
        weight: 1,
        fillColor: '#22c55e',   // 緑(塗り)
        fillOpacity: 0.05,
        interactive: false
    },

    // ルート線スタイル（GeoJSONで読み込んだ中間点列の描画）
    // タイルグリッド矩形(枠線weight:1)より太く、視認しやすいオレンジ系。
    ROUTE_LINE_STYLE: {
        color: '#ea580c',
        weight: 3,
        opacity: 0.85,
        interactive: false
    },

    // エラーメッセージ
    MESSAGES: {
        EXCEL_LOAD_SUCCESS: 'Excelファイルを正常に読み込みました',
        EXCEL_LOAD_ERROR: 'Excelファイルの読み込みに失敗しました',
        POINT_ADDED: 'ポイント {id} を追加しました',
        POINT_MOVED: 'ポイント {id} を移動しました',
        POINT_DELETED: 'ポイント {id} を削除しました',
        NO_POINT_SELECTED: 'ポイントが選択されていません',
        EXPORT_SUCCESS: 'ファイルを出力しました',
        EXPORT_ERROR: 'ファイル出力に失敗しました',
        EXCEL_ROWS_LIMITED: '読み込み行数が上限に達しました。最初の{rows}行のみ処理されました。',
        DUPLICATE_POINT_WARNING: '既存のポイント {id} と同じ場所には追加できません',
        DOWNLOAD_AREA_EMPTY: '出力対象のポイントがありません',
        DEM_NO_ROUTE_CONFIRM: 'ルートが読み込まれていないため、標高タイルは出力されません。\n' +
            'このファイルを公開すると、配信中の標高タイルの一覧も消えます。\n' +
            'このまま出力しますか？',
        DOWNLOAD_AREA_EXPORT_ERROR: 'ファイル出力中にエラーが発生しました'
    }
};
