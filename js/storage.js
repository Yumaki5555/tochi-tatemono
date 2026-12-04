// 保存（この端末の中だけ。外のサーバーへは送らない）
// 物件ごとに名前をつけて、いくつでも（MAX_ITEMS まで）登録できる。
export const KEY = 'tochi-tatemono:v2';
export const OLD_KEY = 'tochi-tatemono:v1'; // 1つしか登録できなかったころの保存先
export const APP = 'tochi-tatemono';
export const MAX_ITEMS = 50;
export const MAX_NAME = 40;
// 施設の種類（はじめに選ぶ）。前の版の保存には種類がないので、礼拝施設などとして読む
export const TYPES = ['reihai', 'minpaku'];
export const cleanType = t => (TYPES.includes(t) ? t : 'reihai');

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

// 答えだけ（判定に使う形）
export function normalize(s) {
  const st = isObj(s) ? s : {};
  return {
    answers: cleanAnswers(st.answers),
    lands: Array.isArray(st.lands) ? st.lands.slice(0, 30).map(cleanAnswers) : [],
    bldgs: Array.isArray(st.bldgs) ? st.bldgs.slice(0, 30).map(cleanAnswers) : [],
    pos: typeof st.pos === 'string' ? st.pos : null
  };
}

export const cleanName = n => String(n ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// 物件1件（答え＋名前・施設の種類・番号・最後に直した日時）
export function normalizeItem(x) {
  const o = isObj(x) ? x : {};
  return {
    ...normalize(o),
    id: typeof o.id === 'string' && /^[a-z0-9]{1,24}$/.test(o.id) ? o.id : newId(),
    name: cleanName(o.name) || '名前のない物件',
    type: cleanType(o.type),
    updated: typeof o.updated === 'string' && !Number.isNaN(Date.parse(o.updated)) ? o.updated : null
  };
}

// 物件の一覧（cur は今開いている物件の番号）
export function normalizeBook(b) {
  const o = isObj(b) ? b : {};
  const seen = new Set();
  const items = [];
  for (const x of Array.isArray(o.items) ? o.items : []) {
    if (items.length >= MAX_ITEMS) break;
    const it = normalizeItem(x);
    while (seen.has(it.id)) it.id = newId();
    seen.add(it.id);
    items.push(it);
  }
  const cur = items.some(it => it.id === o.cur) ? o.cur : null;
  return { cur, items };
}

// 前の版（1件だけ）の答えを、名前つきの1件目にする
export function fromOld(old) {
  const st = normalize(old);
  if (!Object.keys(st.answers).length && !st.lands.length && !st.bldgs.length) return normalizeBook({});
  const addr = cleanName(st.answers.P02?.addr);
  const it = normalizeItem({ ...st, name: addr || '物件1' });
  return { cur: it.id, items: [it] };
}

// 1件をファイルに保存する形
export function serialize(item) {
  const it = normalizeItem(item);
  return JSON.stringify({ app: APP, v: 2, saved: new Date().toISOString(), name: it.name, type: it.type, state: normalize(it) }, null, 2);
}

// ファイルから1件を読む（前の版のファイルには名前がないので、fallbackName を使う）
export function parseImport(text, fallbackName = '') {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('ファイルを読めませんでした（JSONの形ではありません）'); }
  if (!j || j.app !== APP || !j.state) throw new Error('この確認帖で保存したファイルではありません');
  const st = normalize(j.state);
  return normalizeItem({ ...st, type: j.type, name: cleanName(j.name) || cleanName(st.answers.P02?.addr) || cleanName(fallbackName) || '読み込んだ物件' });
}

// 同じ名前があれば「（2）」などをつける
export function uniqueName(name, items, exceptId = null) {
  const used = new Set(items.filter(it => it.id !== exceptId).map(it => it.name));
  if (!used.has(name)) return name;
  for (let k = 2; ; k++) {
    const tail = `（${k}）`;
    const n = name.slice(0, MAX_NAME - tail.length) + tail;
    if (!used.has(n)) return n;
  }
}

export function saveBook(book) {
  try { localStorage.setItem(KEY, JSON.stringify(normalizeBook(book))); return true; } catch { return false; }
}
export function loadBook() {
  try {
    const s = localStorage.getItem(KEY);
    if (s) return normalizeBook(JSON.parse(s));
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      const book = fromOld(JSON.parse(old));
      if (saveBook(book)) localStorage.removeItem(OLD_KEY);
      return book;
    }
  } catch { /* 読めないときは空から */ }
  return normalizeBook({});
}

// ファイル名に使えない文字を除く
export const fileSafe = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, '_').slice(0, 30) || '物件';

export function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
