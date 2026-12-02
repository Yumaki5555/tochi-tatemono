// 保存（この端末の中だけ。外のサーバーへは送らない）
export const KEY = 'tochi-tatemono:v1';
export const APP = 'tochi-tatemono';

export const emptyState = () => ({ answers: {}, lands: [], bldgs: [], pos: null });

const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const cleanAnswers = o => {
  const out = {};
  if (!isObj(o)) return out;
  for (const [k, v] of Object.entries(o)) {
    if (!/^[A-Z][A-Z0-9]{1,3}$/.test(k) || !isObj(v)) continue;
    const a = {};
    for (const [f, x] of Object.entries(v)) {
      if (typeof x === 'string') a[f] = x.slice(0, 500);
      else if (typeof x === 'number' && Number.isFinite(x)) a[f] = String(x);
      else if (Array.isArray(x)) a[f] = x.slice(0, 20).map(y => String(y ?? '').slice(0, 20));
    }
    out[k] = a;
  }
  return out;
};

export function normalize(s) {
  const st = isObj(s) ? s : {};
  return {
    answers: cleanAnswers(st.answers),
    lands: Array.isArray(st.lands) ? st.lands.slice(0, 30).map(cleanAnswers) : [],
    bldgs: Array.isArray(st.bldgs) ? st.bldgs.slice(0, 30).map(cleanAnswers) : [],
    pos: typeof st.pos === 'string' ? st.pos : null
  };
}

export function serialize(state) {
  return JSON.stringify({ app: APP, v: 1, saved: new Date().toISOString(), state: normalize(state) }, null, 2);
}

export function parseImport(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('ファイルを読めませんでした（JSONの形ではありません）'); }
  if (!j || j.app !== APP || !j.state) throw new Error('この確認帖で保存したファイルではありません');
  return normalize(j.state);
}

export function saveLocal(state) {
  try { localStorage.setItem(KEY, JSON.stringify(normalize(state))); return true; } catch { return false; }
}
export function loadLocal() {
  try { const s = localStorage.getItem(KEY); return s ? normalize(JSON.parse(s)) : null; } catch { return null; }
}
export function clearLocal() { try { localStorage.removeItem(KEY); } catch { /* なにもしない */ } }

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
