// MapPublisher エントリーポイント
//
// MapEditor / DownloadArea が出力したファイルを読み込み → 内容を確認 → 公開する。
// 地点の登録・編集や領域の指定は行わない（それぞれ MapEditor / DownloadArea の役割）。

import { APP_VERSION } from './constants.js';
import { initializeMap } from './mapCore.js';
import { showMessage } from './message.js';
import * as MapData from './mapData.js';
import * as ClosureData from './closureData.js';
import * as TileData from './tileData.js';
import { setupMapDataLoad, setupClosureLoad, setupTileLoad } from './fileIO.js';
import { setupPublish } from './publish.js';

// ===== 初期化 =====
const { map } = initializeMap();

MapData.init(map);
ClosureData.init(map);
TileData.init(map);

document.getElementById('appVersion').textContent = `版 ${APP_VERSION}`;

// ===== 件数サマリの表示 =====

function updateMapDataSummary() {
    const summary = document.getElementById('mapDataCounts');
    const note = document.getElementById('mapDataExcluded');

    if (!MapData.isLoaded()) {
        summary.textContent = '未読み込み';
        note.textContent = '';
        return;
    }

    const parts = MapData.getCounts().map(c => `${c.label} ${c.count}`);
    summary.textContent = `${parts.join(' / ')}（計 ${MapData.getTotal()}件）`;
    note.textContent = MapData.getExcludedSummary();
}

function updateClosureSummary() {
    const summary = document.getElementById('closureCounts');
    const note = document.getElementById('closureNote');

    if (!ClosureData.isLoaded()) {
        summary.textContent = '未読み込み';
        note.textContent = '';
        return;
    }

    // 地点と施設は1行ずつに分ける（4つの区分を1行に並べるとパネルの幅に収まらない）
    const c = ClosureData.getCounts();
    const lines = [
        `地点: 通行止め ${c.closed} / 通行困難 ${c.difficult}（計 ${c.closures}件）`,
        `施設: 使用禁止 ${c.prohibited} / その他 ${c.other}（計 ${c.facilities}件）`
    ].map(text => {
        const line = document.createElement('div');
        line.textContent = text;
        return line;
    });
    summary.replaceChildren(...lines);

    const normalized = ClosureData.getNormalizedCounts();
    const notes = [];
    if (normalized.closures > 0) notes.push(`区分未設定の地点 ${normalized.closures}件を通行止めとして扱います`);
    if (normalized.facilities > 0) notes.push(`区分未設定の施設 ${normalized.facilities}件を使用禁止として扱います`);
    // 「その他」は当面運用しない区分。公開するまで目に入るよう、読み込み時のメッセージに加えて注記にも出す
    if (c.other > 0) notes.push(ClosureData.otherFacilityNote(c.other));
    note.textContent = notes.join('\n');
}

// 表示する範囲の選択候補は、読み込んだファイルに含まれる「種類＋z」で決まる。
// 地図と標高を optgroup に分け、レイヤーの無い区分のグループは出さない。
// 読み込み・消去・公開中データへの復元のたびに作り直す。
function updateTileTargetOptions() {
    const select = document.getElementById('tileTargetSelect');
    const targets = TileData.getTargets();
    const selected = TileData.getTarget();

    select.innerHTML = '';
    TileData.getLayerGroups().forEach(group => {
        const members = targets.filter(t => t.group === group.group);
        if (members.length === 0) return;

        const optgroup = document.createElement('optgroup');
        optgroup.label = group.label;
        members.forEach(target => {
            const option = document.createElement('option');
            option.value = target.id;
            option.textContent = target.label;
            option.selected = target.id === selected;
            optgroup.appendChild(option);
        });
        select.appendChild(optgroup);
    });

    // 未読み込みのときは選ぶものがない
    select.disabled = targets.length === 0;
}

// 区分1行分の枚数表示。レイヤーが無い区分は「なし」と出す
function formatTileGroup(group) {
    if (group.layers.length === 0) return `${group.label}: なし`;
    const parts = group.layers.map(l => `${l.key} ${l.count}`);
    return `${group.label}: ${parts.join(' / ')}（計 ${group.total}枚）`;
}

// タイル一覧はレイヤー別の枚数を、地図と標高に分けて出す。合計だけでは、
// レイヤーが1つ欠けたマニフェストや別範囲のファイルとの取り違えに気づけないため。
//
// 標高のレイヤーが無いファイルでも「標高: なし」の行を必ず出す。DownloadArea で
// ルートを読み込まずに出力したファイルには標高のレイヤーが無く、公開すると
// 配信中の標高タイルの一覧が消える。それに公開前に気づけるようにする。
// 「その他」（知らない種類）はレイヤーがあるときだけ出す。
function updateTileSummary() {
    const summary = document.getElementById('tileCounts');

    updateTileTargetOptions();

    if (!TileData.isLoaded()) {
        summary.textContent = '未読み込み';
        return;
    }

    const lines = TileData.getLayerGroups()
        .filter(group => group.group !== 'other' || group.layers.length > 0)
        .map(group => {
            const line = document.createElement('div');
            line.textContent = formatTileGroup(group);
            return line;
        });
    summary.replaceChildren(...lines);
}

// 公開に失敗して公開中のデータへ戻したときなど、読み込み済みデータが
// 入れ替わったら3つとも描き直す
function updateAllSummaries() {
    updateMapDataSummary();
    updateClosureSummary();
    updateTileSummary();
}

// ===== ファイル読み込み・公開 =====

setupMapDataLoad(updateMapDataSummary);
setupClosureLoad(updateClosureSummary);
setupTileLoad(updateTileSummary);
setupPublish(updateAllSummaries);

// ===== データセットの開閉 =====
// 同じ name を持つ <details> は1つだけ開く（HTML標準）。未対応のブラウザでは
// 3つとも開けてしまいパネルが地図を覆うため、そのときだけ他を閉じる。
// 開閉は地図の表示とは無関係（index.html の注記を参照）。

if (!('name' in document.createElement('details'))) {
    const sections = document.querySelectorAll('.panel-section');

    sections.forEach(section => {
        section.addEventListener('toggle', function () {
            if (!this.open) return;
            sections.forEach(other => {
                if (other !== this) other.open = false;
            });
        });
    });
}

// ===== 表示切り替え・消去 =====

document.getElementById('mapDataVisible').addEventListener('change', function () {
    MapData.setVisible(this.checked);
});

document.getElementById('closureVisible').addEventListener('change', function () {
    ClosureData.setVisible(this.checked);
});

document.getElementById('tileVisible').addEventListener('change', function () {
    TileData.setVisible(this.checked);
});

// 描けるのは「種類＋z」の1つ分のみ。選び直したらその範囲へ描き替える
document.getElementById('tileTargetSelect').addEventListener('change', function () {
    TileData.setTarget(this.value);
});

document.getElementById('clearMapDataBtn').addEventListener('click', function () {
    if (!MapData.isLoaded()) {
        showMessage('読み込んだハイキングマップデータはありません', 'warning');
        return;
    }
    MapData.clear();
    updateMapDataSummary();
    showMessage('ハイキングマップデータを消去しました', 'success');
});

document.getElementById('clearClosureBtn').addEventListener('click', function () {
    if (!ClosureData.isLoaded()) {
        showMessage('読み込んだ通行止め地点・使用禁止施設はありません', 'warning');
        return;
    }
    ClosureData.clear();
    updateClosureSummary();
    showMessage('通行止め地点・使用禁止施設を消去しました', 'success');
});

document.getElementById('clearTileBtn').addEventListener('click', function () {
    if (!TileData.isLoaded()) {
        showMessage('読み込んだタイル一覧はありません', 'warning');
        return;
    }
    TileData.clear();
    updateTileSummary();
    showMessage('タイル一覧を消去しました', 'success');
});

// 初期表示
updateAllSummaries();
