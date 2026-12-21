// 通行止め・通行困難地点と使用禁止施設（closures）の保持・表示・公開用整形
//
// 地点・施設の登録・編集は MapEditor の役割。本アプリは読み込んで確認し、公開するだけ。
// MapEditor は通行止め地点（type: closure）と使用禁止施設（type: facility）を
// 1つの Closure-*.geojson に入れて出力し、公開も closures データセット1つで行う。
// 公開スキーマの正本は minoh-hiking `docs/publish-api-202612.md` §3.3（通行止め地点 §3.3.1・使用禁止施設 §3.3.2）。
// 使用禁止施設は MapEditor の出力形式（dataspec-geojson-202612.md §5.5）と同じ形で公開する。

import {
    CLOSURE_STYLES, CLOSURE_ICON_BOX, CLOSURE_KIND_LABELS, CLOSURE_DEFAULT_KIND,
    FACILITY_STYLES, FACILITY_KIND_LABELS, FACILITY_DEFAULT_KIND
} from './constants.js';
import { createPointMarker } from './render.js';
import { roundCoord, escapeHtml, getDateIso, pickText } from './utils.js';

const state = {
    map: null,
    layer: null,
    loaded: false,       // 読み込み済みか（0件＝全解除も読み込み済みのため件数では判定しない）
    features: [],
    // 読み込み時に kind を既定値へ寄せた件数（通行止め地点・使用禁止施設のそれぞれ）
    normalized: { closures: 0, facilities: 0 }
};

export function init(map) {
    state.map = map;
}

// ===== 種類の判定 =====

function isPointFeature(feature) {
    return !!feature && !!feature.geometry && feature.geometry.type === 'Point'
        && Array.isArray(feature.geometry.coordinates) && !!feature.properties;
}

// 使用禁止施設の Feature か。施設は MapEditor が必ず type: facility を付けて出力する
function isFacility(feature) {
    return isPointFeature(feature) && feature.properties.type === 'facility';
}

// 通行止め・通行困難地点の Feature か。
// 公開ストアの古い geojson には properties.type が無いことがあるため、その場合は
// 通行止め固有の項目（kind、旧形式の status）の有無で見分ける。
function isClosure(feature) {
    if (!isPointFeature(feature)) return false;

    const p = feature.properties;
    return p.type === 'closure' || (!p.type && ('kind' in p || 'status' in p));
}

// ===== 読み込み =====

// 読み込みは置換方式（ハイキングマップデータと同じ理由。mapData.js の load を参照）
export function load(json) {
    if (!json || json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
        throw new Error('FeatureCollection 形式の geojson ではありません');
    }

    // 1件でも対象外があればファイルごと受け付けない。一部だけを取り込むと、
    // 別のファイルの地点が通行止めになったり、地点が黙って減ったまま公開できたりするため。
    const invalidCount = json.features.filter(f => !isClosure(f) && !isFacility(f)).length;
    if (invalidCount > 0) {
        throw new Error('通行止め・通行困難地点、使用禁止施設のファイルではありません'
            + `（対象外のデータが${invalidCount}件あります）`);
    }

    const features = [];
    const normalized = { closures: 0, facilities: 0 };

    json.features.forEach(f => {
        const p = f.properties;

        if (isFacility(f)) {
            // 施設の kind は prohibited / other のみ。不正値は既定値へ寄せ、件数を返して気づけるようにする
            if (p.kind !== 'prohibited' && p.kind !== 'other') {
                p.kind = FACILITY_DEFAULT_KIND;
                normalized.facilities++;
            }
            features.push(f);
            return;
        }

        // 公開スキーマの kind は closed / difficult のみ。
        // 未選択・不正値は既定値へ寄せ、件数を呼び出し側へ返して気づけるようにする。
        if (p.kind !== 'closed' && p.kind !== 'difficult') {
            p.kind = CLOSURE_DEFAULT_KIND;
            normalized.closures++;
        }
        // status は廃止済み。読み込んだ値は捨てる
        delete p.status;
        features.push(f);
    });

    state.loaded = true;
    state.features = features;
    state.normalized = normalized;

    redraw();
    return { total: features.length, normalized };
}

export function clear() {
    state.loaded = false;
    state.features = [];
    state.normalized = { closures: 0, facilities: 0 };
    redraw();
}

export function isLoaded() {
    return state.loaded;
}

// ===== 件数 =====

// 区分ごとの件数。読み込んだデータと公開中のデータの双方に使う（publish.js の内訳と揃えるため）。
// type が facility 以外はすべて通行止め地点として数える（公開中の古いデータには type が無い）。
// kind が不正な地点は、読み込み時と同じく既定値（通行止め・使用禁止）の側に数える。
export function countsOf(features) {
    const counts = { closed: 0, difficult: 0, prohibited: 0, other: 0, closures: 0, facilities: 0 };

    (features || []).forEach(f => {
        const p = (f && f.properties) || {};
        if (p.type === 'facility') {
            counts.facilities++;
            if (p.kind === 'other') counts.other++;
            else counts.prohibited++;
        } else {
            counts.closures++;
            if (p.kind === 'difficult') counts.difficult++;
            else counts.closed++;
        }
    });
    return counts;
}

export function getCounts() {
    return { ...countsOf(state.features), total: state.features.length };
}

export function getNormalizedCounts() {
    return { ...state.normalized };
}

// ===== 区分「その他」の施設 =====
// 「その他」は当面運用しない区分（2026-12-21 の運用者の決定）。誤って「その他」で出力したファイルを
// 公開しないよう、読み込み時のメッセージ・件数欄の注記・公開の確認ダイアログで知らせる。
// 公開は止めない（運用を始めたときに、このアプリを直さずに公開できるようにするため）。
// minoh-hiking は「その他」も地図に描くため、公開してしまっても地図で気づける（気づいたら直して再公開する）。

// 区分が「その他」の施設の Feature。読み込んだデータと、これから公開するデータの双方に使う
export function otherFacilitiesOf(features) {
    return (features || []).filter(f => f && f.properties
        && f.properties.type === 'facility' && f.properties.kind === 'other');
}

// 読み込み時のメッセージと件数欄の注記に出す1行
export function otherFacilityNote(count) {
    return `区分が「その他」の施設が${count}件あります（当面は使わない区分です。`
        + '誤りなら MapEditor で「使用禁止」に直してください）';
}

// ===== 描画 =====

// 規制開始日・解除予定日（YYYY-MM-DD）の行。MapEditor と同じく規制開始 → 解除予定の順に出す。
// 解除予定日を過ぎていれば minoh-hiking と同じく注記する（公開前に気づけるように）
function dateLines(p) {
    const lines = [];
    if (p.startDate) lines.push(`規制開始: ${escapeHtml(p.startDate)}`);
    if (p.reopenDate) {
        const passed = p.reopenDate < getDateIso() ? '（予定日を過ぎています）' : '';
        lines.push(`解除予定: ${escapeHtml(p.reopenDate)}${passed}`);
    }
    return lines;
}

// 名称（太字）の下に、英語名があれば添える（ハイキングマップデータのポップアップと同じ並び）
function nameLines(p) {
    const lines = [`<strong>${escapeHtml(p.name || p.id || '')}</strong>`];
    const { englishName } = pickText(p, ['englishName']);
    if (englishName) lines.push(escapeHtml(englishName));
    return lines;
}

// ポップアップは公開後に minoh-hiking で見える内容に合わせる
function closurePopupHtml(p) {
    const lines = nameLines(p);
    const kindLabel = CLOSURE_KIND_LABELS[p.kind];
    if (kindLabel) lines.push(escapeHtml(kindLabel));
    if (p.reason) lines.push(`理由: ${escapeHtml(p.reason)}`);
    lines.push(...dateLines(p));
    if (p.note) lines.push(escapeHtml(p.note));
    if (p.updatedAt) lines.push(`更新日: ${escapeHtml(p.updatedAt)}`);
    return lines.join('<br>');
}

// 施設のポップアップは MapEditor と同じ項目を出す。通行止め地点と並んで表示されるため、
// 区分の前に「使用禁止施設」と添えて、どちらの地点か見分けられるようにする
function facilityPopupHtml(p) {
    const lines = nameLines(p);
    const kindLabel = FACILITY_KIND_LABELS[p.kind] || FACILITY_KIND_LABELS[FACILITY_DEFAULT_KIND];
    lines.push(`使用禁止施設: ${escapeHtml(kindLabel)}`);
    lines.push(...dateLines(p));
    if (p.note) lines.push(escapeHtml(p.note));
    if (p.updatedAt) lines.push(`更新日: ${escapeHtml(p.updatedAt)}`);
    return lines.join('<br>');
}

function markerStyle(feature) {
    const kind = feature.properties.kind;
    if (isFacility(feature)) {
        return FACILITY_STYLES[kind] || FACILITY_STYLES[FACILITY_DEFAULT_KIND];
    }
    return CLOSURE_STYLES[kind] || CLOSURE_STYLES[CLOSURE_DEFAULT_KIND];
}

function redraw() {
    if (!state.map) return;

    if (state.layer) {
        state.map.removeLayer(state.layer);
        state.layer = null;
    }
    if (state.features.length === 0) return;

    const layer = L.layerGroup();

    state.features.forEach(feature => {
        const [lng, lat] = feature.geometry.coordinates;

        // 通行止め地点・施設はハイキングマップデータより前面に置く（既定の markerPane を使う）。
        // 施設はスポットと同じ位置にあるため、前面に置かないとスポットに隠れる
        const marker = createPointMarker([lat, lng], markerStyle(feature), {
            interactive: true,
            className: 'closure-marker',
            hitArea: true,
            box: CLOSURE_ICON_BOX
        });
        const p = feature.properties || {};
        marker.bindPopup(isFacility(feature) ? facilityPopupHtml(p) : closurePopupHtml(p));
        layer.addLayer(marker);
    });

    state.layer = layer;
    if (document.getElementById('closureVisible').checked) {
        layer.addTo(state.map);
    }
}

export function setVisible(visible) {
    if (!state.layer) return;
    if (visible) state.layer.addTo(state.map);
    else state.map.removeLayer(state.layer);
}

// ===== 公開用整形 =====

// 規制開始日（startDate。公開API 契約 3.5〜）は MapEditor が 2026-12-21 に加えた項目で、値があるときだけ送る。
// 利用者アプリ（minoh-hiking）は、規制開始日を迎えるまでその地点・施設を地図に表示しない。
// 形式（YYYY-MM-DD の実在日付）は MapEditor の日付入力で決まり、検査は reopenDate と同じくサーバーが行う
// （不正なら 400 の理由をそのまま表示する）。置き場所は MapEditor の出力と同じく reopenDate の直前

// 通行止め地点は公開スキーマ（publish-api-202612.md §3.3.1）のプロパティ順に整形する。
// 英語名（englishName）は値があるときだけ送る（契約 3.4〜）
function toPublishClosure(p) {
    const props = {
        type: 'closure',
        id: p.id || '',
        name: p.name || '',
        ...pickText(p, ['englishName']),
        kind: p.kind === 'difficult' ? 'difficult' : CLOSURE_DEFAULT_KIND
    };
    if (p.reason) props.reason = p.reason;
    if (p.note) props.note = p.note;
    if (p.relatedRoute) props.relatedRoute = p.relatedRoute;
    if (p.startDate) props.startDate = p.startDate;
    // 形式（YYYY-MM-DD の実在日付）の検査はサーバーが行う（不正なら 400 の理由をそのまま表示する）
    if (p.reopenDate) props.reopenDate = p.reopenDate;
    props.updatedAt = p.updatedAt || '';
    return props;
}

// 使用禁止施設は公開スキーマ（publish-api-202612.md §3.3.2。MapEditor の出力 dataspec-geojson-202612.md §5.5.1 と
// 同じ）のプロパティ順に整形する。spotId（基点のスポットの id）も公開する。
// 英語名（englishName。基点のスポットの英語名を MapEditor が写したもの）は値があるときだけ送る（契約 3.4〜）
function toPublishFacility(p) {
    const props = {
        type: 'facility',
        id: p.id || '',
        name: p.name || '',
        ...pickText(p, ['englishName']),
        spotId: p.spotId || '',
        kind: p.kind === 'other' ? 'other' : FACILITY_DEFAULT_KIND
    };
    if (p.note) props.note = p.note;
    if (p.startDate) props.startDate = p.startDate;
    // 形式の検査はサーバーが行う（closures の reopenDate として通行止め地点と同じ検査を受ける）
    if (p.reopenDate) props.reopenDate = p.reopenDate;
    props.updatedAt = p.updatedAt || '';
    return props;
}

function toPublishFeature(feature) {
    const p = feature.properties || {};
    return {
        type: 'Feature',
        properties: isFacility(feature) ? toPublishFacility(p) : toPublishClosure(p),
        geometry: {
            type: 'Point',
            coordinates: roundCoord(feature.geometry.coordinates)
        }
    };
}

// version と updatedAt はサーバーが付与するため送らない（契約 2.0）
export function buildPublishData() {
    return {
        type: 'FeatureCollection',
        features: state.features.map(toPublishFeature)
    };
}
