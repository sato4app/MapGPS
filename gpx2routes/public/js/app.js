// GPX2Routes: 画面全体の制御
// 流れ: 基準geojson と GPX を読み込む → ルートごとに地図を見て OK / NG・調整 → ファイル(GeoJSON)出力（OK・New のルート）
//       既存ルートのない区間は「新規ルートとする」で New のルートにできる
//       判断の内容は、必要なら「判断ファイル出力」で記録として書き出す
import { readGpx, joinGpx, readBase } from './readers.js';
import {
  analyze, DEFAULT_GLOBAL, GLOBAL_LABELS, STATUS, JOIN, nearestIds, timeStr, fmtNos, isIdLike, newRouteId,
} from './analyzer.js';
import { MapView, escapeHtml as esc } from './map-view.js';
import * as files from './files.js';

const $ = (id) => document.getElementById(id);

const state = {
  base: null, baseName: '',
  gpx: null,          // 読み込んだGPX（複数のときはまとめたもの。readers.js の joinGpx）
  dec: null,          // 判断
  ana: null,          // 解析結果
  selected: null,     // 選んでいるルートID
  mode: 'exclude',    // 地図の点をクリックしたとき: exclude（除外の切替） / rangeStart / rangeEnd
  dirty: false,
  open: { warns: true, marks: false, unused: true, global: false },
};

// NGの理由の候補（欄には候補にない理由を書くこともできる）
const NG_REASONS = ['変更不要', '要再測定', '他で設定済み'];

let mapView;

// ===== 判断 =====
function newDecision() {
  return { global: { ...DEFAULT_GLOBAL }, renames: {}, routes: {} };
}

function rd(rid) {
  state.dec.routes[rid] ??= {};
  return state.dec.routes[rid];
}

// 新規ルート（「使わなかった区間」から作ったルート）か
const isNewRoute = (rid) => !!state.dec.routes[rid]?.newRoute;
// 判断を戻すときの状態: 新規ルートは New、ほかは未判断
const baseStatus = (rid) => (isNewRoute(rid) ? STATUS.new : STATUS.todo);
// geojson に出力するルート: OK と New
const isOutput = (r) => r.st.status === STATUS.ok || r.st.status === STATUS.new;

function changed() {
  state.dirty = true;
  update();
}

// 出力のファイル名のもと: GPXが1つなら <GPX名>、複数なら <最初のGPX名>_ほかN件
// GPX名が yyyymmdd の日付で始まっていれば、その日付を出力日（今日）に替える
// geojson は <もと>.geojson、判断ファイルは <もと>-判断.json
function outStem() {
  const [first, ...rest] = state.gpx.files;
  const stem = withOutputDate(first.name.replace(/\.gpx$/i, ''));
  return rest.length ? `${stem}_ほか${rest.length}件` : stem;
}

// 名前の先頭の yyyymmdd を今日の日付に替える（実在する日付で、後ろに数字が続かないときだけ）
function withOutputDate(name) {
  const m = /^(\d{4})(\d{2})(\d{2})(?!\d)/.exec(name);
  if (!m) return name;
  const [y, mo, d] = m.slice(1).map(Number);
  const t = new Date(y, mo - 1, d);
  if (t.getFullYear() !== y || t.getMonth() !== mo - 1 || t.getDate() !== d) return name;
  return ymd(new Date()) + name.slice(8);
}

const ymd = (t) => `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}`;

// 判断ファイルの中身: 読み込んだファイル・全体の設定・印の読み替えと、ルートごとの判断。
// ルートは今の一覧のすべて（未判断も含む）で、status のほかは調整したものと NG の理由だけを書く
function decisionToSave() {
  const routes = {};
  for (const r of state.ana.routes) {
    const c = { status: r.st.status };
    for (const [k, v] of Object.entries(state.dec.routes[r.rid] || {})) {
      if (k === 'status' || v == null || (Array.isArray(v) && !v.length)) continue;
      // NG の理由は、今 NG のときだけ書く（NG から OK などに変えたときの書きかけは書かない）
      if (k === 'ngReason') {
        if (r.st.status === STATUS.ng && v.trim()) c.ngReason = v.trim();
        continue;
      }
      c[k] = v;
    }
    routes[r.rid] = c;
  }
  return {
    app: 'gpx2routes', version: 2, savedAt: new Date().toISOString(),
    base: state.baseName,
    gpx: state.gpx.files.map(({ name, first, last }) => ({ name, first, last })),
    pointCount: state.gpx.pts.length,
    global: state.dec.global, renames: state.dec.renames, routes,
  };
}

// 番号の点が入っているGPX
const fileOf = (no) => state.gpx.files[state.gpx.pts[no - 1].file];
// GPXが複数のときだけ、番号の点が入っているGPXの名前を添える
const fileNote = (no) => (state.gpx.files.length > 1 ? `（${esc(fileOf(no).name)}）` : '');

// ===== 読み込み =====
// 基準geojson はブラウザに覚えておかず、画面を開くたびにファイルを選んで読み込む
function setBase(text, name) {
  try {
    state.base = readBase(text);
    state.baseName = name;
    update();
    toast(`基準geojson「${name}」を読み込みました`);
  } catch (e) {
    alert(`基準geojsonを読み込めませんでした: ${e.message}`);
  }
}

function confirmDiscard() {
  return !state.dirty || confirm('出力していない判断があります。破棄して別のGPXを開きますか？');
}

// GPX を読み込む（list: [{ name, text }]）。複数なら1つにまとめ、続けて判断できるようにする。
// 読めないGPXがあっても、ほかのGPXは読み込む
function loadGpx(list) {
  const read = [], bad = [];
  for (const { name, text } of list) {
    try {
      const pts = readGpx(text);
      if (!pts.length) throw new Error('軌跡の点がありません');
      read.push({ name, pts });
    } catch (e) {
      bad.push(`${name}: ${e.message}`);
    }
  }
  if (bad.length) alert(`次のGPXを読み込めませんでした:\n${bad.join('\n')}`);
  if (!read.length) return;
  const gpx = joinGpx(read);
  state.gpx = gpx;
  state.dec = newDecision();
  state.selected = null;
  state.mode = 'exclude';
  state.dirty = false;
  update();
  mapView.fitTrack(gpx);
  // 印（名前の付いた点）の数を知らせる。0 なら印を付ける前のGPXを選んでいないか気づける
  const nMarks = gpx.pts.filter((p) => p.name).length;
  const what = read.length > 1 ? `GPXを ${read.length} 件まとめて` : `GPX「${read[0].name}」を`;
  toast(`${what}読み込みました（点 ${gpx.pts.length}・印 ${nMarks}）`, 5000);
  selectNextTodo(true);
}

// 基準geojson をクリアする。GPX と判断は残すので、基準geojson を読み込み直せば同じ判断で続けられる
function clearBase() {
  state.base = null;
  state.baseName = '';
  setMode('exclude', false);
  update();
  toast('基準geojson をクリアしました（GPX と判断は残っています）');
}

// GPX と判断をクリアし、地図を最初の位置に戻す。基準geojson は残す
function clearGpx() {
  const lost = state.dirty ? '\n出力していない判断も消えます。' : '';
  if (!confirm(`読み込んだGPX と判断をクリアしますか？${lost}`)) return;
  state.gpx = null;
  state.dec = null;
  state.selected = null;
  state.dirty = false;
  setMode('exclude', false);
  update();
  mapView.resetView();
  toast('GPX と判断をクリアしました');
}

// ===== ファイル(GeoJSON)出力 =====
// OK と New のルートすべてを1つの geojson にして、選んだフォルダ・ファイル名で書き出す
async function exportGeojson() {
  if (!state.ana) return;
  const routes = state.ana.routes;
  const outRoutes = routes.filter(isOutput);
  if (!outRoutes.length) {
    alert('OK・New のルートがまだありません。出力するルートを OK にしてください');
    return;
  }
  const nOk = outRoutes.filter((r) => r.st.status === STATUS.ok).length;
  const nNew = outRoutes.length - nOk;
  const todo = routes.filter((r) => r.st.status === STATUS.todo).length;
  const text = JSON.stringify({ type: 'FeatureCollection', features: outRoutes.map((r) => r.feature) }, null, 2);
  let out;
  try {
    out = await files.saveFile(`${outStem()}.geojson`, text, files.KIND.geojson);
  } catch (e) {
    alert(`出力できませんでした: ${e.message}`);
    return;
  }
  if (!out) return;   // 保存先を選ぶ画面でキャンセルした
  const what = [nOk && `OK のルート ${nOk} 本`, nNew && `New のルート ${nNew} 本`].filter(Boolean).join('・');
  toast(`${what}を${out.downloaded ? 'ダウンロード' : '出力'}しました: ${out.name}${todo ? `（未判断 ${todo} 本は含みません）` : ''}`, 5000);
  state.dirty = false;
  renderHeader();
}

// ===== 判断ファイル出力 =====
// OK / NG・未判断と調整の内容を、選んだフォルダ・ファイル名で書き出す（記録用。この画面への読み込みはしない）
async function exportDecision() {
  if (!state.ana) return;
  const text = JSON.stringify(decisionToSave(), null, 2);
  let out;
  try {
    out = await files.saveFile(`${outStem()}-判断.json`, text, files.KIND.decision);
  } catch (e) {
    alert(`判断ファイルを出力できませんでした: ${e.message}`);
    return;
  }
  if (!out) return;   // 保存先を選ぶ画面でキャンセルした
  toast(`判断ファイルを${out.downloaded ? 'ダウンロード' : '出力'}しました: ${out.name}`, 5000);
}

// ===== 操作 =====
function selectRoute(rid, { fit = true } = {}) {
  state.selected = rid;
  setMode('exclude', false);
  update();
  if (fit) mapView.fitRoute(state.ana?.routes.find((r) => r.rid === rid));
  const card = document.querySelector(`.route-card[data-rid="${CSS.escape(rid)}"]`);
  card?.scrollIntoView({ block: 'nearest' });
}

function selectNextTodo(fromStart = false) {
  const list = state.ana?.routes || [];
  if (!list.length) return;
  const cur = fromStart ? -1 : list.findIndex((r) => r.rid === state.selected);
  for (let k = 1; k <= list.length; k++) {
    const r = list[(cur + k + list.length) % list.length];
    if (r.st.status === STATUS.todo) {
      selectRoute(r.rid);
      return;
    }
  }
  if (fromStart) {
    selectRoute(list[0].rid);
    return;
  }
  // すべて判断し終えたら、最後に判断したルートのカードも閉じる
  state.selected = null;
  setMode('exclude', false);
  update();
  toast('すべてのルートを判断しました。「ファイル(GeoJSON)出力」を押してください');
}

function moveSelection(step) {
  const list = state.ana?.routes || [];
  if (!list.length) return;
  const cur = list.findIndex((r) => r.rid === state.selected);
  // 選んでいないときは、↓ で最初、↑ で最後のルートを選ぶ
  const i = cur < 0 ? (step > 0 ? 0 : list.length - 1) : (cur + step + list.length) % list.length;
  selectRoute(list[i].rid);
}

// OK なら次の未判断のルートへ進む。NG は理由を選ぶか書けるよう、このルートにとどまって理由の欄へ移る（Enter で次へ）
function setStatus(rid, status) {
  rd(rid).status = status;
  state.dirty = true;
  update();
  if (status === STATUS.ng) focusNgReason();
  else if (status === STATUS.ok) selectNextTodo();
}

// ===== NGの理由の欄（候補から選ぶか書く） =====
function reasonCombo() {
  const input = document.querySelector('.route-card.selected [data-field="ngReason"]');
  return input && { input, list: input.parentElement.querySelector('.combo-list') };
}

// NG にしたら理由の欄へ移り、候補を出す
function focusNgReason() {
  const c = reasonCombo();
  if (!c) return;
  c.input.focus();
  c.input.setSelectionRange(c.input.value.length, c.input.value.length);
  showReasonList(true);
}

// 候補の一覧を出す／閉じる。今の理由と同じ候補には印を付ける
function showReasonList(show) {
  const c = reasonCombo();
  if (!c) return;
  c.list.hidden = !show;
  c.input.setAttribute('aria-expanded', String(show));
  for (const li of c.list.children) {
    li.classList.remove('active');
    li.setAttribute('aria-selected', String(li.dataset.value === c.input.value));
  }
}

function setNgReason(value) {
  rd(state.selected).ngReason = value;
  state.dirty = true;
  renderHeader();
}

// 候補を欄に入れる（次へは進まない。Enter かボタンで進む）
function pickReason(value) {
  const c = reasonCombo();
  if (!c) return;
  c.input.value = value;
  setNgReason(value);
  showReasonList(false);
  c.input.focus();
}

// 理由を決めて、次の未判断のルートへ進む
function reasonNext() {
  showReasonList(false);
  document.activeElement?.blur();
  selectNextTodo();
}

function setMode(mode, rerender = true) {
  state.mode = mode;
  const picking = mode !== 'exclude';
  mapView.setPicking(picking);
  const banner = $('pickBanner');
  banner.hidden = !picking;
  banner.textContent = mode === 'rangeStart'
    ? '地図で区間の「始め」の点をクリックしてください（Esc でやめる）'
    : '地図で区間の「終わり」の点をクリックしてください（Esc でやめる）';
  if (rerender) renderPanel();
}

// 地図のクリック: cands は近くのGPXの点の番号（近い順）、lineRid はクリックしたルート（線の上なら）
// 往復した道では別の時間の点が重なるので、区間の番号に近い点を選ぶ
function onPointsClick(cands, lineRid) {
  const r = state.ana?.routes.find((x) => x.rid === state.selected);
  if (!r) {
    if (lineRid) selectRoute(lineRid, { fit: false });
    return;
  }
  const s = rd(r.rid);
  let a = r.nos[0], b = r.nos[r.nos.length - 1];
  if (state.mode === 'rangeStart' || state.mode === 'rangeEnd') {
    // 区間はGPXをまたがない: 今の区間と同じGPXの点から選ぶ
    const f = fileOf(a);
    const same = cands.filter((n) => fileOf(n) === f);
    if (!same.length) {
      if (cands.length) toast(`区間の点は、今の区間と同じGPX（${f.name}）から選んでください。別のGPXで歩いた区間は「使わなかった区間」の「こちらを使う」で切り替えられます`, 6000);
      return;
    }
    const ref = state.mode === 'rangeStart' ? a : b;
    const no = same.reduce((m, n) => (Math.abs(n - ref) < Math.abs(m - ref) ? n : m), same[0]);
    if (state.mode === 'rangeStart') a = no; else b = no;
    s.range = a <= b ? [a, b] : [b, a];
    setMode('exclude', false);
    changed();
    return;
  }
  const no = cands.find((n) => n >= a && n <= b);
  if (no == null) {
    if (lineRid && lineRid !== r.rid) selectRoute(lineRid, { fit: false });
    else if (cands.length) toast(`#${cands[0]} はこのルートの区間（#${a}〜#${b}）の外です`);
    return;
  }
  const ex = new Set(s.exclude || []);
  if (ex.has(no)) ex.delete(no); else ex.add(no);
  s.exclude = [...ex].sort((x, y) => x - y);
  changed();
}

// ===== 描画 =====
function update() {
  state.ana = state.base && state.gpx ? analyze(state.base, state.gpx, state.dec) : null;
  if (state.selected && !state.ana?.routes.some((r) => r.rid === state.selected)) state.selected = null;
  mapView.render({ ana: state.ana, gpx: state.gpx, gps: state.base?.gps, selected: state.selected });
  renderHeader();
  renderPanel();
}

function renderHeader() {
  $('baseName').textContent = state.baseName || '未選択';
  const names = state.gpx?.files.map((f) => f.name) || [];
  $('gpxName').textContent = names.length > 1 ? `${names[0]} ほか${names.length - 1}件` : names[0] || '未選択';
  $('gpxName').title = names.join('\n');
  $('btnExport').disabled = !state.ana;
  $('btnDecision').disabled = !state.ana;
  $('btnBaseClear').disabled = !state.base;
  $('btnGpxClear').disabled = !state.gpx;
  $('dirtyMark').hidden = !state.dirty;
}

function renderPanel() {
  const panel = $('panel');
  const scroll = panel.scrollTop;
  panel.innerHTML = state.ana ? panelHtml() : startHtml();
  panel.scrollTop = scroll;
}

function startHtml() {
  const step = (done, n, text) => `<li class="${done ? 'done' : ''}"><span class="num">${done ? '✓' : n}</span>${text}</li>`;
  return `
    <section class="sec">
      <h2>はじめに</h2>
      <ol class="steps">
        ${step(!!state.base, 1, '上の「基準geojson」の「読み込む」で、置き換え元の geojson（MapGPS-…geojson）を選びます。<br><small>画面を開くたびに選びます。</small>')}
        ${step(!!state.gpx, 2, '「GPX」の「読み込む」で GPX を選びます。<br><small>複数のGPXを一度に選ぶと、まとめて1つの geojson にします。</small>')}
        ${step(false, 3, '右の一覧でルートを選び、地図を見て <b>OK</b> か <b>NG</b> を押します（NG は理由も選ぶか書けます）。必要なら区間・除外する点・つなぎ方を調整します。')}
        ${step(false, 4, '「ファイル(GeoJSON)出力」で、保存先のフォルダとファイル名を選び、OK としたルートと新規ルート（New）すべてを geojson に出力します。<br><small>OK / NG と調整の内容は「判断ファイル出力」で記録として出力できます。</small>')}
      </ol>
      <p class="muted">ファイルはこの画面にドラッグ＆ドロップしても開けます。基準geojson・GPX それぞれの「クリア」で、読み込んだファイルを消せます（GPX のクリアでは判断も消えます）。</p>
    </section>`;
}

function panelHtml() {
  const { routes, warns, marks, unused } = state.ana;
  const cnt = (s) => routes.filter((r) => r.st.status === s).length;
  const [nOk, nNg, nNew, nTodo] = [cnt(STATUS.ok), cnt(STATUS.ng), cnt(STATUS.new), cnt(STATUS.todo)];
  const pct = (n) => (n / routes.length) * 100 || 0;
  return `
    <section class="sec progress">
      <div class="counts">
        <span class="badge ok">OK ${nOk}</span>
        <span class="badge ng">NG ${nNg}</span>
        ${nNew ? `<span class="badge new">New ${nNew}</span>` : ''}
        <span class="badge todo">未判断 ${nTodo}</span>
        <span class="muted">／ ${routes.length} 本</span>
      </div>
      <div class="bar"><i class="ok" style="width:${pct(nOk)}%"></i><i class="new" style="width:${pct(nNew)}%"></i><i class="ng" style="width:${pct(nNg)}%"></i></div>
      <p class="keys muted">キー操作: <kbd>O</kbd> OK ／ <kbd>N</kbd> NG（理由を選ぶか書いて <kbd>Enter</kbd> で次へ） ／ <kbd>U</kbd> 未判断（新規ルートは New）に戻す ／ <kbd>↑</kbd><kbd>↓</kbd> ルートの移動 ／ <kbd>Esc</kbd> 点選びをやめる</p>
    </section>
    ${warns.length ? `
    <details class="sec" data-open="warns" ${state.open.warns ? 'open' : ''}>
      <summary>確認してほしいこと <span class="count">${warns.length}</span></summary>
      <ul class="warn-list">${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
    </details>` : ''}
    <section class="sec">
      <h2>ルート</h2>
      ${routes.length ? routes.map(routeCardHtml).join('') : '<p class="muted">当てはまる既存ルートがありません。印の読み替えや、下の「使わなかった区間」を確認してください。</p>'}
    </section>
    ${unused.length ? `
    <details class="sec" data-open="unused" ${state.open.unused ? 'open' : ''}>
      <summary>使わなかった区間 <span class="count">${unused.length}</span></summary>
      ${unused.map(unusedHtml).join('')}
    </details>` : ''}
    <details class="sec" data-open="marks" ${state.open.marks ? 'open' : ''}>
      <summary>GPXの印 <span class="count">${marks.length}</span></summary>
      <p class="muted small">IDとして使う印は、区間の区切りになります。読み替えやメモ扱いはここで選べます。</p>
      <table class="marks">${marks.map(markRowHtml).join('')}</table>
    </details>
    <details class="sec" data-open="global" ${state.open.global ? 'open' : ''}>
      <summary>全体の設定</summary>
      ${Object.entries(GLOBAL_LABELS).map(([k, [label, desc]]) => `
        <label class="grow" title="${esc(desc)}">
          <span>${esc(label)}</span>
          <input type="number" min="0" step="1" value="${state.dec.global[k]}" data-global="${k}"> m
        </label>
        <p class="muted small">${esc(desc)}</p>`).join('')}
      <button type="button" class="btn btn-small" data-action="global-reset">既定値に戻す</button>
    </details>`;
}

const STATUS_CLASS = { [STATUS.ok]: 'ok', [STATUS.ng]: 'ng', [STATUS.todo]: 'todo', [STATUS.new]: 'new' };

function routeCardHtml(r) {
  const sel = r.rid === state.selected;
  const cls = STATUS_CLASS[r.st.status];
  const ng = r.st.status === STATUS.ng;
  const reason = state.dec.routes[r.rid]?.ngReason || '';
  // 閉じたカードには NG の理由を添える（開いたカードでは理由の欄に出す）
  const head = `
    <div class="rc-head" data-action="select">
      <span class="badge ${cls}">${r.st.status}</span>
      <span class="rc-title">${esc(r.sId)} <span class="arrow">—</span> ${esc(r.eId)}</span>
      ${r.warns.length ? `<span class="warn-dot" title="${esc(r.warns.join('\n'))}">!</span>` : ''}
      ${r.rangeUser || !r.auto ? '<span class="tag">区間指定</span>' : ''}
      ${!sel && ng && reason ? `<span class="rc-reason muted small" title="NGの理由: ${esc(reason)}">${esc(reason)}</span>` : ''}
    </div>`;
  if (!sel) return `<div class="route-card ${cls}" data-rid="${esc(r.rid)}">${head}</div>`;
  const s = state.dec.routes[r.rid] || {};
  const g = state.ana.global;
  const base = baseStatus(r.rid);
  const joinSel = (field, val) => `
    <select data-field="${field}">
      ${[JOIN.line, JOIN.old].map((v) => `<option ${v === val ? 'selected' : ''}>${v}</option>`).join('')}
    </select>`;
  // 新規ルートには既存ルートの線がないので、つなぎ方は選ばせない
  const joinRow = r.isNew ? `
        <div class="row">
          <span class="row-label">つなぎ方</span>
          <span class="muted small">新規ルートは、端点まで直線でつなぎます（既存ルートの線がないため）。</span>
        </div>` : `
        <div class="row">
          <span class="row-label">${esc(r.sId)}側</span>${joinSel('joinStart', r.st.joinStart)}
          <span class="row-label">${esc(r.eId)}側</span>${joinSel('joinEnd', r.st.joinEnd)}
          <div class="muted small full">端点までを直線でつなぐか、既存ルートの線を足してつなぐかを選びます。</div>
        </div>`;
  return `
  <div class="route-card ${cls} selected" data-rid="${esc(r.rid)}">
    ${head}
    <div class="rc-body">
      <div class="rc-id muted small">${esc(r.rid)}${r.isNew ? '（新規ルート）' : ''} ／ 歩いた区間 ${esc(r.origin)}${r.rev ? '（逆向きに歩いた）' : ''}${fileNote(r.nos[0])}</div>
      <div class="rc-buttons">
        <button type="button" class="btn btn-ok" data-action="ok">OK <kbd>O</kbd></button>
        <button type="button" class="btn btn-ng" data-action="ng">NG <kbd>N</kbd></button>
        ${r.st.status !== base ? `<button type="button" class="btn btn-small" data-action="reset">${base === STATUS.new ? 'New に戻す' : '未判断に戻す'}</button>` : ''}
      </div>
      ${ng ? `
      <div class="row ng-reason">
        <span class="row-label">NGの理由</span>
        <div class="combo">
          <input type="text" data-field="ngReason" value="${esc(reason)}" maxlength="200" placeholder="候補から選ぶか書く" autocomplete="off"
            role="combobox" aria-autocomplete="none" aria-expanded="false" aria-controls="ngReasonList">
          <button type="button" class="combo-toggle" data-action="reason-list" tabindex="-1" aria-label="NGの理由の候補">▾</button>
          <ul class="combo-list" id="ngReasonList" role="listbox" hidden>
            ${NG_REASONS.map((v) => `<li role="option" data-action="reason-pick" data-value="${esc(v)}">${esc(v)}</li>`).join('')}
          </ul>
        </div>
        <button type="button" class="btn btn-small" data-action="reason-next">Enter</button>
        <div class="muted small full">候補から選ぶか書いて、<kbd>Enter</kbd>（キーかボタン）で次の未判断のルートへ進みます（空のままでもかまいません）。</div>
      </div>` : ''}
      <div data-live="stat">${statHtml(r)}</div>
      <div data-live="warns">${warnsHtml(r)}</div>

      <div class="rc-adjust">
        <div class="row">
          <span class="row-label">区間</span>
          <b>#${r.nos[0]}〜#${r.nos[r.nos.length - 1]}</b>
          <button type="button" class="btn btn-small ${state.mode === 'rangeStart' ? 'active' : ''}" data-action="pick-start">始めを地図で選ぶ</button>
          <button type="button" class="btn btn-small ${state.mode === 'rangeEnd' ? 'active' : ''}" data-action="pick-end">終わりを地図で選ぶ</button>
          ${s.range && r.auto ? '<button type="button" class="btn btn-small" data-action="range-auto">自動に戻す</button>' : ''}
          ${!r.auto && !r.isNew ? '<button type="button" class="btn btn-small" data-action="route-remove">このルートを外す</button>' : ''}
          ${r.isNew ? '<button type="button" class="btn btn-small" data-action="new-remove">新規ルートをやめる</button>' : ''}
        </div>
        <div class="row">
          <span class="row-label">除外</span>
          <span>${r.st.exclude.size ? `<b>${fmtNos([...r.st.exclude])}</b>` : '<span class="muted">なし</span>'}</span>
          ${r.st.exclude.size ? '<button type="button" class="btn btn-small" data-action="exclude-clear">すべて戻す</button>' : ''}
          <div class="muted small full">地図の点をクリックすると、除外する／戻すが切り替わります（黒い点が除外）。</div>
        </div>
        <div class="row">
          <span class="row-label">寄り道の距離</span>
          <input type="range" min="0" max="40" step="1" value="${r.st.loopM}" data-field="loopM">
          <output data-live="loopM">${r.st.loopM}m</output>
          ${r.st.loopUser ? `<button type="button" class="btn btn-small" data-action="loop-reset">全体の値（${g.loopM}m）に戻す</button>` : ''}
          <div class="muted small full">一度通った場所にこの距離以内で戻ったら、その間を外します。ジグザグの角が削られるときは小さく、0 で外しません。</div>
        </div>
        <div class="row">
          <label><input type="checkbox" data-field="cutEnds" ${r.st.cutEnds ? 'checked' : ''}> 端点付近の寄り道・行き過ぎを切る</label>
        </div>
        ${joinRow}
      </div>
      <div data-live="removed">${removedHtml(r)}</div>
      <div class="legend small">
        <span><i class="ln sel"></i>新ルート</span>${r.isNew ? '' : '<span><i class="ln old"></i>既存ルート</span>'}
        <span><i class="pt used"></i>使う点</span><span><i class="pt drop"></i>自動で外した点</span><span><i class="pt excl"></i>除外した点</span>
      </div>
    </div>
  </div>`;
}

function statHtml(r) {
  const s = r.stat;
  const f = (x) => x.toFixed(0);
  // 新規ルートは既存ルートがないので、既存の欄は「—」
  const old = (x, unit = '') => (x == null ? '—' : `${unit ? f(x) : x}${unit}`);
  return `
    <table class="stat">
      <tr><th></th><th>新</th><th>既存</th></tr>
      <tr><td>点数</td><td>${s.count}</td><td>${old(s.oldCount)}</td></tr>
      <tr><td>長さ</td><td>${f(s.len)}m</td><td>${old(s.oldLen, 'm')}</td></tr>
      <tr><td>既存とのずれ</td><td colspan="2">${r.isNew ? '—（新規ルート）' : `平均 ${f(s.devAvg)}m ／ 最大 ${f(s.devMax)}m`}</td></tr>
      <tr><td>端点とのすき間</td><td colspan="2">${esc(r.sId)}側 ${f(s.gapStart)}m ／ ${esc(r.eId)}側 ${f(s.gapEnd)}m</td></tr>
    </table>`;
}

function warnsHtml(r) {
  return r.warns.length ? `<ul class="warn-list">${r.warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '';
}

function removedHtml(r) {
  if (!r.removed.length) return '';
  return `
    <details class="removed">
      <summary>自動で外した点（${r.removed.length}か所）</summary>
      <ul>${r.removed.map(([a, b, why]) => `<li>#${a}${a === b ? '' : `〜#${b}`}（${esc(why)}）</li>`).join('')}</ul>
    </details>`;
}

function unusedHtml(u) {
  const label = `#${u.a}〜#${u.b}　${esc(u.A)} → ${esc(u.B)}${fileNote(u.a)}`;
  // 同じルートの別の通過（別のGPXで歩いた区間など）: こちらに切り替えられる
  if (u.rid) {
    return `
    <div class="unused">
      <span>${label}</span><span class="muted small">${esc(u.reason)}</span>
      <div class="full">
        <button type="button" class="btn btn-small" data-action="use-pass" data-rid="${esc(u.rid)}" data-range="${u.a}-${u.b}">こちらを使う</button>
        <span class="muted small">${esc(u.rid)} を、この区間で作り直します（判断は${isNewRoute(u.rid) ? ' New ' : '未判断'}に戻ります）</span>
      </div>
    </div>`;
  }
  if (u.reason !== '既存ルートなし') return `<div class="unused"><span>${label}</span><span class="muted small">${esc(u.reason)}</span></div>`;
  // 当てる候補: どちらかの端点を含む既存ルート
  const cands = [...state.base.routes.keys()].filter((rid) => {
    const p = state.base.routes.get(rid).properties;
    return [p.startPoint, p.endPoint].some((x) => x === u.A || x === u.B);
  }).sort();
  return `
    <div class="unused">
      <span>${label}</span><span class="muted small">既存ルートなし</span>
      <div class="full">
        <button type="button" class="btn btn-small" data-action="new-route" data-range="${u.a}-${u.b}" data-start="${esc(u.A)}" data-end="${esc(u.B)}">新規ルートとする</button>
        <select data-unused="${u.a}-${u.b}">
          <option value="">当てるルートを選ぶ…</option>
          ${cands.map((rid) => `<option>${esc(rid)}</option>`).join('')}
        </select>
        <span class="muted small">「新規ルートとする」で ${esc(u.A)} → ${esc(u.B)} の新しいルート（New）にするか、当てる既存ルートを選びます（区間は後から地図で調整できます）</span>
      </div>
    </div>`;
}

function markRowHtml(m) {
  if (m.virtual) {
    return `<tr class="virtual"><td>#${m.no}</td><td>${timeStr(m.time)}</td><td>${esc(m.name)}</td><td colspan="2">${esc(m.note)}（${m.d.toFixed(0)}m）</td></tr>`;
  }
  const r = state.dec.renames[m.no] || '';
  const p = state.gpx.P.get(m.no);
  const near = nearestIds(p, state.base.gps, 6);
  const autoLabel = r ? '自動' : (m.id ? `自動（${m.id}）` : '自動（メモ）');
  const opts = [['', autoLabel], ['メモ', 'メモ扱い'], ...near.map((n) => [n.id, `${n.id}（${n.d.toFixed(0)}m）`])];
  if (r && r !== 'メモ' && !near.some((n) => n.id === r)) opts.push([r, r]);
  return `
    <tr class="${m.warn ? 'warn' : ''}">
      <td>#${m.no}</td><td>${timeStr(m.time)}</td><td>${esc(m.name)}${isIdLike(m.name) || m.id ? '' : ' <span class="muted small">メモ</span>'}</td>
      <td><select data-rename="${m.no}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === r ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>
      <td class="small ${m.warn ? 'warn-text' : 'muted'}">${m.id ? `${esc(m.id)}から${m.d.toFixed(0)}m` : ''}${m.note && m.note !== 'メモ' ? `<br>${esc(m.note)}` : ''}</td>
    </tr>`;
}

// スライダーを動かしている間は、パネルを作り直さず、選んだルートの数値だけ書き換える
function updateLive() {
  state.ana = analyze(state.base, state.gpx, state.dec);
  mapView.render({ ana: state.ana, gpx: state.gpx, gps: state.base.gps, selected: state.selected });
  const r = state.ana.routes.find((x) => x.rid === state.selected);
  const card = document.querySelector('.route-card.selected');
  if (!r || !card) return;
  card.querySelector('[data-live="stat"]').innerHTML = statHtml(r);
  card.querySelector('[data-live="warns"]').innerHTML = warnsHtml(r);
  card.querySelector('[data-live="removed"]').innerHTML = removedHtml(r);
  card.querySelector('[data-live="loopM"]').textContent = `${r.st.loopM}m`;
}

// ===== パネルの操作 =====
function onPanelClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const rid = el.closest('.route-card')?.dataset.rid;
  switch (action) {
    case 'select':
      if (rid !== state.selected) selectRoute(rid);
      else mapView.fitRoute(state.ana.routes.find((r) => r.rid === rid));
      break;
    case 'ok': setStatus(rid, STATUS.ok); break;
    case 'ng': setStatus(rid, STATUS.ng); break;
    case 'reset': setStatus(rid, baseStatus(rid)); break;
    case 'pick-start': setMode(state.mode === 'rangeStart' ? 'exclude' : 'rangeStart'); break;
    case 'pick-end': setMode(state.mode === 'rangeEnd' ? 'exclude' : 'rangeEnd'); break;
    case 'range-auto': delete rd(rid).range; changed(); break;
    case 'route-remove':
      if (confirm(`${rid} をこのGPXのルートから外しますか？`)) {
        delete state.dec.routes[rid];
        state.selected = null;
        changed();
      }
      break;
    case 'exclude-clear': rd(rid).exclude = []; changed(); break;
    case 'loop-reset': delete rd(rid).loopM; changed(); break;
    case 'global-reset': state.dec.global = { ...DEFAULT_GLOBAL }; changed(); break;
    case 'use-pass': {
      // 「使わなかった区間」の別の通過に切り替える（区間を指定すると、analyzer がその通過を使う）
      const s = rd(el.dataset.rid);
      s.range = el.dataset.range.split('-').map(Number);
      s.status = baseStatus(el.dataset.rid);
      state.dirty = true;
      selectRoute(el.dataset.rid);
      break;
    }
    case 'new-route': {
      // 「使わなかった区間」（既存ルートなし）を新規ルートにする。向きは歩いた向き（区間の始め → 終わり）
      const { start, end } = el.dataset;
      const [a, b] = el.dataset.range.split('-').map(Number);
      const id = newRouteId(start, end, (x) => state.base.routes.has(x) || x in state.dec.routes);
      const s = { status: STATUS.new, newRoute: { startPoint: start, endPoint: end } };
      // 同じ2点の間を何度も歩いていれば、最初の区間が自動で使われる。押したのがそれでなければ区間を指定する
      const pair = (x, y) => [x, y].sort().join('|');
      const first = state.ana.unused.find((u) => !u.rid && u.reason === '既存ルートなし' && pair(u.A, u.B) === pair(start, end));
      if (first && first.a !== a) s.range = [a, b];
      state.dec.routes[id] = s;
      state.dirty = true;
      selectRoute(id);
      toast(`${start} → ${end} を新規ルート（${id}）にしました`);
      break;
    }
    case 'reason-list': {
      const c = reasonCombo();
      if (!c) break;
      showReasonList(c.list.hidden);
      c.input.focus();
      break;
    }
    case 'reason-pick': pickReason(el.dataset.value); break;
    case 'reason-next': reasonNext(); break;
    case 'new-remove':
      if (confirm(`新規ルート ${rid} をやめますか？\nこの区間は「使わなかった区間」に戻ります。`)) {
        delete state.dec.routes[rid];
        state.selected = null;
        changed();
      }
      break;
    default:
  }
}

function onPanelInput(e) {
  const t = e.target;
  // NGの理由は打つたびに覚えておく（パネルは作り直さない）。書き始めたら候補は閉じる
  if (t.dataset.field === 'ngReason') {
    setNgReason(t.value);
    showReasonList(false);
    return;
  }
  if (t.dataset.field === 'loopM' && e.type === 'input') {
    rd(state.selected).loopM = +t.value;
    state.dirty = true;
    updateLive();
    renderHeader();
  }
}

function onPanelChange(e) {
  const t = e.target;
  // NGの理由は input で覚えてある。ここでパネルを作り直すと、欄から別のボタンへ移ったクリックが届かなくなる
  if (t.dataset.field === 'ngReason') return;
  const rid = t.closest('.route-card')?.dataset.rid;
  if (t.dataset.field) {
    const s = rd(rid);
    if (t.dataset.field === 'loopM') s.loopM = +t.value;
    else if (t.dataset.field === 'cutEnds') s.cutEnds = t.checked;
    else s[t.dataset.field] = t.value;
    changed();
  } else if (t.dataset.rename) {
    if (t.value) state.dec.renames[t.dataset.rename] = t.value;
    else delete state.dec.renames[t.dataset.rename];
    changed();
  } else if (t.dataset.unused && t.value) {
    const [a, b] = t.dataset.unused.split('-').map(Number);
    const s = rd(t.value);
    s.range = [a, b];
    s.status = STATUS.todo;
    state.dirty = true;
    selectRoute(t.value);
  } else if (t.dataset.global) {
    const v = parseFloat(t.value);
    if (!(v >= 0)) return;
    state.dec.global[t.dataset.global] = v;
    changed();
  }
}

function onPanelToggle(e) {
  const key = e.target.dataset?.open;
  if (key) state.open[key] = e.target.open;
}

// NGの理由の欄のキー（日本語入力の変換中のキーは除く）
//   ↓↑: 候補を出して選ぶ ／ Enter: 候補を選んでいればそれを欄に入れ、でなければ次の未判断のルートへ進む ／ Esc: 候補を閉じる
function onPanelKey(e) {
  if (e.target.dataset?.field !== 'ngReason' || e.isComposing || e.keyCode === 229) return;
  const list = e.target.parentElement.querySelector('.combo-list');
  const items = [...list.children];
  const cur = items.findIndex((li) => li.classList.contains('active'));
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const down = e.key === 'ArrowDown';
    let next;
    if (list.hidden) {
      // 閉じていれば開いて、今の理由と同じ候補（なければ端の候補）から始める
      showReasonList(true);
      next = items.findIndex((li) => li.dataset.value === e.target.value);
      if (next < 0) next = down ? 0 : items.length - 1;
    } else {
      next = cur < 0 ? (down ? 0 : items.length - 1) : (cur + (down ? 1 : -1) + items.length) % items.length;
    }
    items.forEach((li, i) => li.classList.toggle('active', i === next));
  } else if (e.key === 'Escape') {
    if (!list.hidden) { e.preventDefault(); showReasonList(false); }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!list.hidden && cur >= 0) pickReason(items[cur].dataset.value);
    else reasonNext();
  }
}

// 候補の一覧・▾ を押しても理由の欄からフォーカスを外さない（外れると一覧が閉じ、押した候補が届かない）
function onPanelMouseDown(e) {
  if (e.target.closest('.combo-list, .combo-toggle')) e.preventDefault();
}

// 理由の欄から離れたら候補を閉じる
function onPanelFocusOut(e) {
  if (e.target.dataset?.field === 'ngReason') showReasonList(false);
}

function onKey(e) {
  if (e.target.closest?.('input, select, textarea, dialog') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    if (state.mode !== 'exclude') setMode('exclude');
    return;
  }
  if (!state.ana) return;
  if (k === 'arrowdown' || k === 'j') { moveSelection(1); e.preventDefault(); return; }
  if (k === 'arrowup' || k === 'k') { moveSelection(-1); e.preventDefault(); return; }
  if (!state.selected) return;
  const status = { o: STATUS.ok, n: STATUS.ng, u: baseStatus(state.selected) }[k];
  if (!status) return;
  e.preventDefault();   // N のあとは理由の欄へ移るので、押した文字が欄に入らないようにする
  setStatus(state.selected, status);
}

// ===== ファイル選択・ドロップ =====
// ファイルを [{ name, text }] で読む
function readFiles(list) {
  return Promise.all([...list].map(async (f) => ({ name: f.name, text: await f.text() })));
}

// ファイル選択で選んだファイルを読む（同じファイルをもう一度選べるよう、選択は空に戻す）
async function readFileInput(input) {
  const list = [...input.files];
  input.value = '';
  return readFiles(list);
}

async function onDrop(e) {
  e.preventDefault();
  $('dropOverlay').hidden = true;
  const list = [...e.dataTransfer.files];
  const base = list.find((f) => /\.geojson$/i.test(f.name));
  const gpxs = list.filter((f) => /\.gpx$/i.test(f.name));
  if (base) setBase(await base.text(), base.name);
  if (gpxs.length && confirmDiscard()) loadGpx(await readFiles(gpxs));
}

// ===== 知らせ =====
let toastTimer;
function toast(msg, ms = 3500) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

// ===== 起動 =====
function init() {
  mapView = new MapView($('map'), { onPointsClick });

  $('btnBase').onclick = () => $('inBase').click();
  $('btnGpx').onclick = () => { if (confirmDiscard()) $('inGpx').click(); };
  $('btnExport').onclick = exportGeojson;
  $('btnDecision').onclick = exportDecision;
  $('btnBaseClear').onclick = clearBase;
  $('btnGpxClear').onclick = clearGpx;
  $('inBase').onchange = async (e) => { const [f] = await readFileInput(e.target); if (f) setBase(f.text, f.name); };
  $('inGpx').onchange = async (e) => { const list = await readFileInput(e.target); if (list.length) loadGpx(list); };

  const panel = $('panel');
  panel.addEventListener('click', onPanelClick);
  panel.addEventListener('input', onPanelInput);
  panel.addEventListener('change', onPanelChange);
  panel.addEventListener('keydown', onPanelKey);
  panel.addEventListener('mousedown', onPanelMouseDown);
  panel.addEventListener('focusout', onPanelFocusOut);
  panel.addEventListener('toggle', onPanelToggle, true);
  document.addEventListener('keydown', onKey);

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('dropOverlay').hidden = false; });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropOverlay').hidden = true; } });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { dragDepth = 0; onDrop(e); });
  window.addEventListener('beforeunload', (e) => { if (state.dirty) e.preventDefault(); });
  window.addEventListener('resize', () => mapView.invalidate());

  files.forgetOldSettings();
  update();
}

init();
