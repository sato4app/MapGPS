// GPX と 基準geojson の読み込み
import { dist } from './geo.js';

function childText(el, name) {
  for (const c of el.children) {
    if (c.localName === name) return (c.textContent || '').trim();
  }
  return null;
}

// GPX を1つ読み込む。戻り値: [{ lat, lon, time: Date|null, name }]（trkpt の順）
export function readGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('GPXファイルを読み取れませんでした');
  const toPoint = (el) => {
    const t = childText(el, 'time');
    const time = t ? new Date(t) : null;
    return {
      lat: parseFloat(el.getAttribute('lat')),
      lon: parseFloat(el.getAttribute('lon')),
      time: time && !isNaN(time) ? time : null,
      name: childText(el, 'name') || null,
    };
  };
  const pts = [...doc.getElementsByTagNameNS('*', 'trkpt')].map(toPoint);
  // wpt の名前は、時刻（なければ位置）が一番近い trkpt に付ける
  const allTimed = pts.length && pts.every((p) => p.time);
  for (const w of [...doc.getElementsByTagNameNS('*', 'wpt')].map(toPoint)) {
    if (!w.name || !pts.length) continue;
    let best = pts[0], bestD = Infinity;
    for (const p of pts) {
      const d = allTimed && w.time ? Math.abs(p.time - w.time) : dist([p.lat, p.lon], [w.lat, w.lon]);
      if (d < bestD) { bestD = d; best = p; }
    }
    best.name = best.name ? `${best.name} / ${w.name}` : w.name;
  }
  return pts;
}

// 読み込んだGPX（[{ name, pts }]）を1つにまとめる。
// 時刻順（時刻のないGPXがあれば名前順）に並べ、trkpt に先頭から数えた通し番号（no、1から）を付ける。番号はGPXをまたいで続く
// 戻り値: { pts: [{ no, file, lat, lon, time, name }], P: Map(no → [lat, lon]), files: [{ name, first, last }] }
//   file は files の添字、first / last はそのGPXの最初と最後の点の番号
export function joinGpx(list) {
  const t0 = (g) => g.pts[0].time;
  const sorted = [...list].sort(list.every(t0)
    ? (a, b) => t0(a) - t0(b)
    : (a, b) => a.name.localeCompare(b.name, 'ja'));
  const pts = [], files = [];
  sorted.forEach((g, file) => {
    const first = pts.length + 1;
    for (const p of g.pts) pts.push({ ...p, no: pts.length + 1, file });
    files.push({ name: g.name, first, last: pts.length });
  });
  const P = new Map(pts.map((p) => [p.no, [p.lat, p.lon]]));
  return { pts, P, files };
}

// 基準geojson を読み込む
// 戻り値: { gps: Map(ID → [lat, lon]), pointGPS: Map(ID → geojson の座標 [lon, lat, 標高]),
//          routes: Map(ルートID → feature), byPair: Map('始点|終点' → ルートID) }
//   pointGPS は新規ルートの startPointGPS / endPointGPS に使う（既存ルートと同じ形にする）
export function readBase(text) {
  const d = JSON.parse(text);
  if (!d || !Array.isArray(d.features)) throw new Error('geojson の形式ではありません');
  const gps = new Map(), pointGPS = new Map(), routes = new Map(), byPair = new Map();
  for (const f of d.features) {
    const pr = f.properties || {};
    if (pr.type === 'ポイントGPS') {
      const c = f.geometry.coordinates;
      gps.set(pr.id, [c[1], c[0]]);
      pointGPS.set(pr.id, c);
    } else if (pr.type === 'route') {
      routes.set(pr.id, f);
      byPair.set(`${pr.startPoint}|${pr.endPoint}`, pr.id);
    }
  }
  if (!gps.size || !routes.size) throw new Error('ポイントGPS とルートを含む geojson を選んでください');
  return { gps, pointGPS, routes, byPair };
}
