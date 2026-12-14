// 距離の計算（点は [緯度, 経度]、距離は m）
// 狭い範囲だけを扱うので、基準の緯度で経度方向の長さを補正した平面として計算する。

const KY = 111000;
let KX = KY * Math.cos((35 * Math.PI) / 180);

// 基準の緯度を決める（GPXを読み込んだら、その平均の緯度で呼ぶ）
export function setOrigin(lat) {
  KX = KY * Math.cos((lat * Math.PI) / 180);
}

export function dist(a, b) {
  return Math.hypot((a[1] - b[1]) * KX, (a[0] - b[0]) * KY);
}

// 点 p と線分 a-b の距離
export function segDist(p, a, b) {
  const px = p[1] * KX, py = p[0] * KY;
  const ax = a[1] * KX, ay = a[0] * KY;
  const bx = b[1] * KX, by = b[0] * KY;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// 点 p と折れ線の距離
export function polyDist(p, poly) {
  if (poly.length === 1) return dist(p, poly[0]);
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) best = Math.min(best, segDist(p, poly[i], poly[i + 1]));
  return best;
}

// 点 p に一番近い線分の番号（poly[i]-poly[i+1] の i）
export function nearestSeg(p, poly) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const d = segDist(p, poly[i], poly[i + 1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export function polyLength(poly) {
  let s = 0;
  for (let i = 0; i < poly.length - 1; i++) s += dist(poly[i], poly[i + 1]);
  return s;
}
