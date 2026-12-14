// ファイルの出力（geojson と 判断ファイル）
// - 出力は、保存先のフォルダとファイル名を選んで書き出す（Chrome / Edge）。選べないブラウザではダウンロードにする

// 以前の版は基準geojson を IndexedDB に覚えて自動で読み込んでいた。
// 今は画面を開くたびにファイルを選ぶので、ブラウザに残っていれば消しておく
export function forgetOldSettings() {
  try {
    globalThis.indexedDB?.deleteDatabase('gpx2routes');
  } catch {
    // 消せなくても作業は続けられる
  }
}

// 出力するファイルの種類（保存先を選ぶ画面の「ファイルの種類」と、書き出すときの形式）
export const KIND = {
  geojson: { description: 'GeoJSON', mime: 'application/geo+json', ext: '.geojson' },
  decision: { description: '判断ファイル（JSON）', mime: 'application/json', ext: '.json' },
};

// 保存先のフォルダとファイル名を選んで書き出す。name は最初に出しておくファイル名、kind は KIND のどれか。
// 保存先を選ぶ画面は geojson と判断ファイルで共通にし、前回選んだフォルダから始める。
// ボタンを押した直後に呼ぶこと（保存先を選ぶ画面は、操作の直後でないと開けない）。
// 戻り値: { name: 書き出したファイル名, downloaded: ダウンロードにしたか }。キャンセルなら null
export async function saveFile(name, text, kind) {
  if (typeof globalThis.showSaveFilePicker !== 'function') {
    download(name, text, kind.mime);
    return { name, downloaded: true };
  }
  let h;
  try {
    h = await globalThis.showSaveFilePicker({
      id: 'gpx2routes-output',   // 前回選んだフォルダから始める
      suggestedName: name,
      types: [{ description: kind.description, accept: { [kind.mime]: [kind.ext] } }],
    });
  } catch (e) {
    if (e.name === 'AbortError') return null;
    throw e;
  }
  const w = await h.createWritable();
  await w.write(new Blob([text], { type: kind.mime }));
  await w.close();
  return { name: h.name, downloaded: false };
}

function download(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
