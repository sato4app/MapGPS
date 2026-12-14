// GPXの軌跡を既存ルートに当てはめ、ルートごとに線を作る
//
// 判断（dec）の形:
// {
//   global:  { loopM, trimM, dupM, snapM, endM },                 // 全体の設定
//   renames: { [印の番号]: 'B-34' | 'メモ' },                       // 印の読み替え
//   routes:  { [ルートID]: { status: '未判断'|'OK'|'NG'|'New', range: [a, b] | null, exclude: [番号...],
//                             loopM: number|null, cutEnds: bool, joinStart: '直線'|'既存ルート', joinEnd: …,
//                             ngReason: 'NGの理由',
//                             newRoute: { startPoint, endPoint } } }   // 新規ルート（基準geojson にないルート）のときだけ
// }
import { setOrigin, dist, polyDist, nearestSeg, polyLength } from './geo.js';

export const DEFAULT_GLOBAL = { loopM: 15, trimM: 15, dupM: 8, snapM: 50, endM: 50 };
export const GLOBAL_LABELS = {
  loopM: ['寄り道の距離', '一度通った場所にこの距離以内で戻ったら、その間を寄り道として外す（0で外さない）'],
  trimM: ['端点から捨てる距離', '端点（既存ポイント）からこの距離以内の点は捨てる'],
  dupM: ['立ち止まりの間隔', '直前の点からこの距離以内の点は立ち止まりとして捨てる'],
  snapM: ['既存にないIDを読み替える距離', '既存にないIDの印は、この距離以内の既存ポイントに読み替える'],
  endM: ['軌跡の最初と最後を端点とみなす距離', '各GPXの軌跡の最初・最後に印がなくても、この距離以内に既存ポイントがあれば端点とみなす'],
};
export const WARN = { gap: 40, dev: 50, mark: 50 };
// New: 「使わなかった区間」から新規ルートにしたもの（OK と同じく geojson に出力する）
export const STATUS = { todo: '未判断', ok: 'OK', ng: 'NG', new: 'New' };
export const JOIN = { line: '直線', old: '既存ルート' };

const DASHES = '‐‑‒–—―−－ーｰ';
const DASH_RE = new RegExp(`[${DASHES}]`, 'g');
const ID_LIKE = /^([A-Z]{1,2})-?(\d{1,3})$/;

// 印の名前の表記ゆれを直す（全角・ダッシュ・空白・小文字）
export function norm(s) {
  return (s || '').normalize('NFKC').replace(DASH_RE, '-').replace(/\s+/g, '').toUpperCase();
}

export function resolveId(n, gps) {
  if (gps.has(n)) return n;
  const m = ID_LIKE.exec(n);
  if (!m) return null;
  const num = parseInt(m[2], 10);
  for (const c of [`${m[1]}-${m[2]}`, `${m[1]}-${String(num).padStart(2, '0')}`, `${m[1]}-${num}`]) {
    if (gps.has(c)) return c;
  }
  return null;
}

export function isIdLike(name) {
  return ID_LIKE.test(norm(name));
}

// 近い順の既存ポイント [{ id, d }]
export function nearestIds(p, gps, k = 6) {
  return [...gps].map(([id, q]) => ({ id, d: dist(p, q) })).sort((a, b) => a.d - b.d).slice(0, k);
}

export function timeStr(t) {
  return t ? t.toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hour12: false }) : '--:--:--';
}

export function rangeNos(a, b) {
  const out = [];
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
  return out;
}

// 番号の集合を '26-32, 248' の形にする
export function fmtNos(nos) {
  const s = [...new Set(nos)].sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(i === j ? `${s[i]}` : `${s[i]}-${s[j]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

// ===== 全体の解析 =====
export function analyze(base, gpx, dec) {
  const g = { ...DEFAULT_GLOBAL, ...(dec.global || {}) };
  const { pts, P } = gpx;
  const { gps } = base;
  // 新規ルートも既存ルートと同じように当てはめる（基準geojson の Map は変えず、写しに加える）。
  // こうすると、同じ区間を別の時間にも歩いていれば「別の通過」として切り替えられる
  const routes = new Map(base.routes), byPair = new Map(base.byPair);
  for (const [rid, s] of Object.entries(dec.routes || {})) {
    const nr = s.newRoute;
    if (!nr || routes.has(rid) || !gps.has(nr.startPoint) || !gps.has(nr.endPoint)) continue;
    routes.set(rid, newRouteFeature(rid, nr, base));
    byPair.set(`${nr.startPoint}|${nr.endPoint}`, rid);
  }
  setOrigin(pts.reduce((s, p) => s + p.lat, 0) / pts.length);
  const warns = [];

  // ---- 印 ----
  const marks = [];      // 画面に出す印の一覧
  const idMarks = [];    // 区切りに使う印 { no, id }
  for (const p of pts) {
    if (!p.name) continue;
    const loc = P.get(p.no);
    const n = norm(p.name);
    const r = dec.renames?.[p.no];
    const m = { no: p.no, name: p.name, time: p.time, id: null, d: null, note: '', user: !!r, warn: false };
    if (r === 'メモ') {
      m.note = 'メモ扱い（指定）';
    } else if (r && gps.has(r)) {
      m.id = r;
      m.note = '読み替え（指定）';
    } else {
      m.id = resolveId(n, gps);
      if (!m.id && ID_LIKE.test(n)) {
        const [near] = nearestIds(loc, gps, 1);
        if (near.d <= g.snapM) {
          m.id = near.id;
          m.note = `既存にないID → 近くの ${near.id} と読み替え`;
          m.warn = true;
          warns.push(`#${p.no}「${p.name}」は既存にないIDのため ${near.id} と読み替えました（${near.d.toFixed(0)}m）`);
        } else {
          m.note = `既存にないID（近くの ${near.id} は ${near.d.toFixed(0)}m）→ メモ扱い`;
          m.warn = true;
          warns.push(`#${p.no}「${p.name}」は既存にないIDで、近くに既存ポイントもありません`);
        }
      } else if (!m.id) {
        m.note = 'メモ';
      }
    }
    if (m.id) {
      m.d = dist(loc, gps.get(m.id));
      if (m.d > WARN.mark && !m.note) {
        m.note = `既存ポイントから ${m.d.toFixed(0)}m`;
        m.warn = true;
        warns.push(`#${p.no}「${p.name}」は既存ポイント ${m.id} から ${m.d.toFixed(0)}m 離れています`);
      }
      idMarks.push({ no: p.no, id: m.id });
    }
    marks.push(m);
  }
  // 区切りの印はGPXごとに並べる（GPXをまたいでつながる区間は作らない）。
  // 各GPXの軌跡の最初・最後に印がなければ、近くの既存ポイントを端点とみなす
  const legs = [];
  for (const f of gpx.files) {
    const fm = idMarks.filter((m) => m.no >= f.first && m.no <= f.last);
    for (const [no, where] of [[f.first, '最初'], [f.last, '最後']]) {
      const [near] = nearestIds(P.get(no), gps, 1);
      const edge = where === '最初' ? fm[0] : fm[fm.length - 1];
      if (near.d <= g.endM && (!edge || edge.id !== near.id)) {
        const vm = { no, id: near.id };
        if (where === '最初') fm.unshift(vm); else fm.push(vm);
        marks.push({ no, name: `（軌跡の${where}）`, time: pts[no - 1].time, id: near.id, d: near.d, note: `${near.id} とみなす`, virtual: true });
      }
    }
    for (let i = 0; i + 1 < fm.length; i++) {
      legs.push({ a: fm[i].no, b: fm[i + 1].no, A: fm[i].id, B: fm[i + 1].id });
    }
  }
  marks.sort((a, b) => a.no - b.no);

  // ---- 区間（自動） ----
  const unused = [];
  const passes = new Map();  // ルートID → そのルートを通った区間 [{ leg, rev }]（歩いた順）
  for (const leg of legs) {
    const { A, B } = leg;
    if (A === B) { unused.push({ ...leg, reason: '同じ点に戻っただけ' }); continue; }
    let rid = byPair.get(`${A}|${B}`), rev = false;
    if (!rid && byPair.has(`${B}|${A}`)) { rid = byPair.get(`${B}|${A}`); rev = true; }
    if (!rid) {
      unused.push({ ...leg, reason: '既存ルートなし' });
      continue;
    }
    if (!passes.has(rid)) passes.set(rid, []);
    passes.get(rid).push({ leg, rev });
  }
  // 同じルートを何度も通ったとき（複数のGPXを含む）は、区間の指定と同じ通過があればそれを、なければ最初の通過を使う。
  // 使わない通過は「使わなかった区間」に出し、画面から切り替えられるようにする（rid を持たせる）
  const auto = new Map();   // ルートID → { nos, rev, origin }
  for (const [rid, list] of passes) {
    const r = dec.routes?.[rid]?.range;
    const use = (r && list.find(({ leg }) => leg.a === Math.min(...r) && leg.b === Math.max(...r))) || list[0];
    for (const p of list) {
      if (p !== use) unused.push({ ...p.leg, rid, reason: `${rid} の別の通過` });
    }
    const { a, b, A, B } = use.leg;
    auto.set(rid, { nos: rangeNos(a, b), rev: use.rev, origin: `#${a}〜#${b}  ${A} → ${B}` });
  }
  unused.sort((x, y) => x.a - y.a);
  const unusedNoRoute = unused.filter((u) => u.reason === '既存ルートなし');
  for (const u of unusedNoRoute) {
    warns.push(`#${u.a}〜#${u.b}（${u.A} → ${u.B}）は既存ルートがないため使っていません`);
  }

  // ---- ルートごと ----
  const ctx = { P, gps, routes };
  const list = [];
  const ids = [...auto.keys()];
  for (const rid of Object.keys(dec.routes || {})) {
    if (!auto.has(rid) && dec.routes[rid].range && routes.has(rid)) ids.push(rid);
  }
  for (const rid of ids) {
    const s = dec.routes?.[rid] || {};
    const isNew = !!s.newRoute;
    const st = {
      status: s.status || STATUS.todo,
      exclude: new Set(s.exclude || []),
      loopM: s.loopM ?? g.loopM,
      loopUser: s.loopM != null,
      trimM: g.trimM,
      dupM: g.dupM,
      cutEnds: s.cutEnds ?? true,
      // 新規ルートには既存ルートの線がないので、端点までは直線でつなぐ
      joinStart: isNew ? JOIN.line : s.joinStart || JOIN.line,
      joinEnd: isNew ? JOIN.line : s.joinEnd || JOIN.line,
    };
    let nos, rev, origin, rangeUser = false;
    const a = auto.get(rid);
    if (s.range) {
      nos = rangeNos(s.range[0], s.range[1]).filter((n) => P.has(n));
      if (nos.length < 2) continue;
      if (a && a.nos[0] === nos[0] && a.nos[a.nos.length - 1] === nos[nos.length - 1]) {
        ({ rev, origin } = a);
      } else {
        rev = walkReversed(nos, rid, ctx);
        origin = `#${nos[0]}〜#${nos[nos.length - 1]}（指定）`;
        rangeUser = true;
      }
    } else {
      ({ nos, rev, origin } = a);
    }
    const res = buildRoute(rid, nos, rev, st, ctx);
    list.push({ rid, nos, rev, origin, st, rangeUser, auto: !!a, isNew, ...res });
  }
  return { marks, unused, routes: list, warns, global: g };
}

// 番号列の歩いた向きが、既存IDの向き（startPoint → endPoint）と逆か
function walkReversed(nos, rid, { P, gps, routes }) {
  const pr = routes.get(rid).properties;
  const S = gps.get(pr.startPoint), E = gps.get(pr.endPoint);
  const a = P.get(nos[0]), b = P.get(nos[nos.length - 1]);
  return dist(a, E) + dist(b, S) < dist(a, S) + dist(b, E);
}

// 新規ルートの feature（線はまだない）。properties は既存ルートと同じ形にする
export function newRouteFeature(rid, { startPoint, endPoint }, { pointGPS }) {
  return {
    type: 'Feature',
    properties: {
      type: 'route', id: rid, startPoint, endPoint,
      startPointGPS: pointGPS.get(startPoint), endPointGPS: pointGPS.get(endPoint),
    },
    geometry: { type: 'LineString', coordinates: [] },
  };
}

// 新規ルートのID: 既存ルートと同じ route_<始点>_to_<終点>（使われていれば _2, _3 … を付ける）
export function newRouteId(startPoint, endPoint, used) {
  const id = `route_${startPoint}_to_${endPoint}`;
  if (!used(id)) return id;
  for (let k = 2; ; k++) if (!used(`${id}_${k}`)) return `${id}_${k}`;
}

// ===== ルート1本を作る =====
export function buildRoute(rid, nos, rev, st, { P, gps, routes }) {
  const f = routes.get(rid);
  const pr = f.properties;
  const isNew = !f.geometry.coordinates.length;   // 新規ルート（既存ルートの線がない）
  const sId = pr.startPoint, eId = pr.endPoint;
  const S = gps.get(sId), E = gps.get(eId);
  const [A, B] = rev ? [E, S] : [S, E];   // 歩いた順の始点・終点
  const removed = [];                     // [始め, 終わり, 理由]
  let seq = nos.filter((n) => P.has(n) && !st.exclude.has(n));

  // 前半は始点を最後に離れた点から、後半は終点に最初に着いた点まで。
  // 端点から「端点から捨てる距離」以内に入らなかったときは、一番近い点で切る
  if (st.cutEnds && seq.length >= 3) {
    const h = Math.floor(seq.length / 2);
    const first = [], second = [];
    for (let i = 0; i <= h; i++) first.push(i);
    for (let i = h; i < seq.length; i++) second.push(i);
    const argmin = (idx, T) => idx.reduce((m, i) => (dist(P.get(seq[i]), T) < dist(P.get(seq[m]), T) ? i : m), idx[0]);
    const nearA = first.filter((i) => dist(P.get(seq[i]), A) < st.trimM);
    const nearB = second.filter((i) => dist(P.get(seq[i]), B) < st.trimM);
    const s = nearA.length ? nearA[nearA.length - 1] : argmin(first, A);
    const e = nearB.length ? nearB[0] : argmin(second, B);
    if (s < e) {
      if (s > 0) removed.push([seq[0], seq[s - 1], '始点付近の寄り道・行き過ぎ']);
      if (e < seq.length - 1) removed.push([seq[e + 1], seq[seq.length - 1], '終点付近の寄り道・行き過ぎ']);
      seq = seq.slice(s, e + 1);
    }
  }

  // 一度通った場所に戻ってきたら、その間は寄り道
  if (st.loopM > 0) {
    const out = [];
    let i = 0;
    while (i < seq.length) {
      out.push(seq[i]);
      let j = -1;
      for (let k = seq.length - 1; k > i; k--) {
        if (dist(P.get(seq[i]), P.get(seq[k])) < st.loopM) { j = k; break; }
      }
      if (j > i + 1) {
        let far = 0;
        for (let k = i + 1; k < j; k++) far = Math.max(far, dist(P.get(seq[i]), P.get(seq[k])));
        removed.push([seq[i + 1], seq[j - 1], far >= st.loopM * 2 ? `寄り道 最大${far.toFixed(0)}m` : `小さな戻り ${far.toFixed(0)}m`]);
        i = j;
      } else {
        i++;
      }
    }
    seq = out;
  }

  // 端点まわり・立ち止まり
  while (seq.length && dist(P.get(seq[0]), A) < st.trimM) seq.shift();
  while (seq.length && dist(P.get(seq[seq.length - 1]), B) < st.trimM) seq.pop();
  const kept = [];
  for (const n of seq) {
    if (!kept.length || dist(P.get(n), P.get(kept[kept.length - 1])) >= st.dupM) kept.push(n);
  }
  if (rev) kept.reverse();
  let line = kept.map((n) => P.get(n));   // ここから既存IDの向き（startPoint → endPoint）

  // 端点のつなぎ方：「既存ルート」なら、端点側に既存ルートの線を足す
  const oldFull = [S, ...f.geometry.coordinates.map((c) => [c[1], c[0]]), E];
  const added = {};
  if (line.length && st.joinStart === JOIN.old) {
    const i = nearestSeg(line[0], oldFull);
    const add = oldFull.slice(1, i + 1);
    line = [...add, ...line];
    added[sId] = add.length;
  }
  if (line.length && st.joinEnd === JOIN.old) {
    const i = nearestSeg(line[line.length - 1], oldFull);
    const add = oldFull.slice(i + 1, -1);
    line = [...line, ...add];
    added[eId] = add.length;
  }

  const coords = line.map(([lat, lon]) => [round5(lon), round5(lat)]);
  const feature = {
    type: 'Feature',
    properties: {
      type: 'route', id: rid, startPoint: sId, endPoint: eId,
      startPointGPS: pr.startPointGPS, endPointGPS: pr.endPointGPS,
    },
    geometry: { type: 'LineString', coordinates: coords },
  };
  const newFull = [S, ...coords.map((c) => [c[1], c[0]]), E];
  const gaps = { [sId]: dist(newFull[0], newFull[1]), [eId]: dist(newFull[newFull.length - 2], newFull[newFull.length - 1]) };
  // 新規ルートは既存ルートと比べられないので、既存の欄は null にする
  const dev = isNew ? null : newFull.map((p) => polyDist(p, oldFull));
  const stat = {
    count: coords.length, oldCount: isNew ? null : oldFull.length - 2,
    len: polyLength(newFull), oldLen: isNew ? null : polyLength(oldFull),
    devAvg: isNew ? null : dev.reduce((s, x) => s + x, 0) / dev.length, devMax: isNew ? null : Math.max(...dev),
    gapStart: gaps[sId], gapEnd: gaps[eId],
  };
  const warns = [];
  if (stat.devMax > WARN.dev) warns.push(`既存ルートから最大 ${stat.devMax.toFixed(0)}m ずれています`);
  for (const [gid, key] of [[sId, 'joinStart'], [eId, 'joinEnd']]) {
    if (gid in added) warns.push(`${gid}側は既存ルートの線を${added[gid]}点足してつないでいます`);
    else if (gaps[gid] > WARN.gap) warns.push(`${gid}側は最後の点から ${gid} まで ${gaps[gid].toFixed(0)}m を直線でつないでいます`);
  }
  return { sId, eId, feature, kept, removed, stat, warns, newLine: newFull, oldLine: isNew ? [] : oldFull };
}

// 小数5桁に丸める
function round5(x) {
  return parseFloat(x.toFixed(5));
}
