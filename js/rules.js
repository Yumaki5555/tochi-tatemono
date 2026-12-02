// 判定の仕組み。画面には触らない（ブラウザと tests/run-tests.mjs の両方から使う）。
// data = { questions, rules, laws, departments, documents }（data/*.json をそのまま入れたもの）
// state = { answers: {P01: {v:..}, ...}, lands: [{L01: {...}}, ...], bldgs: [{B02: {...}}, ...] }

const UNK = '未確認';
const ERA = { 明治: 1867, 大正: 1911, 昭和: 1925, 平成: 1988, 令和: 2018 };

// ---------- 日付（和暦・西暦、年だけ・年月だけも読む） ----------
export function parseDate(raw) {
  if (raw == null || raw === '') return null;
  let t = String(raw).normalize('NFKC').replace(/\s/g, '').replace(/(頃|ごろ|ころ)$/, '');
  t = t.replace(/^([RHSTM])(?=\d|元)/i, c => ({ R: '令和', H: '平成', S: '昭和', T: '大正', M: '明治' })[c.toUpperCase()]);
  t = t.replace(/元(?=年|[./-])/, '1');
  let y, m, d, era = false;
  let r = t.match(/^(令和|平成|昭和|大正|明治)(\d{1,2})(?:年|[./-])?(?:(\d{1,2})(?:月|[./-])?(?:(\d{1,2})日?)?)?$/);
  if (r) { y = ERA[r[1]] + Number(r[2]); m = r[3]; d = r[4]; era = true; }
  else {
    r = t.match(/^(\d{4})(?:年|[./-])?(?:(\d{1,2})(?:月|[./-])?(?:(\d{1,2})日?)?)?$/);
    if (!r) return null;
    y = Number(r[1]); m = r[2]; d = r[3];
  }
  m = m ? Number(m) : null; d = d ? Number(d) : null;
  if (y < 1868 || y > 2100 || (m && (m < 1 || m > 12)) || (d && (!m || d < 1 || d > 31))) return null;
  const pad = n => String(n).padStart(2, '0');
  const iso = y + (m ? '-' + pad(m) + (d ? '-' + pad(d) : '') : '');
  const start = Date.UTC(y, (m || 1) - 1, d || 1);
  const end = d ? start : m ? Date.UTC(y, m, 0) : Date.UTC(y, 11, 31);
  const western = `${y}年` + (m ? `${m}月` : '') + (d ? `${d}日` : '');
  return { y, m, d, iso, start, end, era, western };
}

// a が b より前なら -1、後なら 1、同じ日なら 0、幅があって決まらないときは null
export function compareDate(a, b) {
  if (!a || !b) return null;
  if (a.end < b.start) return -1;
  if (a.start > b.end) return 1;
  if (a.start === a.end && b.start === b.end && a.start === b.start) return 0;
  return null;
}

export function fmtDate(raw) {
  const p = parseDate(raw);
  if (!p) return raw ? String(raw) : '';
  return p.era ? `${String(raw).trim()}（${p.y}年）` : p.western;
}

const fmtNum = n => (Math.round(n * 100) / 100).toLocaleString('ja-JP');

// ---------- 質問の並び ----------
const qmap = data => {
  if (!data._qmap) data._qmap = Object.fromEntries(data.questions.questions.map(q => [q.id, q]));
  return data._qmap;
};

function makeCtx(data, state, kind, n) {
  const Q = qmap(data);
  const ent = kind === 'land' ? (state.lands || [])[n] || {} : kind === 'bldg' ? (state.bldgs || [])[n] || {} : null;
  const get = id => {
    const q = Q[id];
    if (!q) return undefined;
    if (q.each) return q.each === kind ? ent[id] : undefined;
    return (state.answers || {})[id];
  };
  const addr = ((state.answers || {}).P02?.addr || '').trim();
  const ctx = { data, state, kind, n, ent, get, addr: addr || 'この施設（所在地：未確認）' };
  if (kind === 'land') ctx.label = entLabel('土地', n, ent.L00?.label, ent.L00?.chiban && '地番' + ent.L00.chiban);
  if (kind === 'bldg') {
    ctx.label = entLabel('建物', n, ent.B00?.label, ent.B00?.kaoku && '家屋番号' + ent.B00.kaoku);
    ctx.area = floorSum(ent.B05);
  }
  return ctx;
}

function entLabel(word, n, label, num) {
  const extra = [label && String(label).trim(), num && String(num).trim()].filter(Boolean).join('・');
  return `${word}${n + 1}` + (extra ? `（${extra}）` : '');
}

export function floorSum(ans) {
  if (!ans || ans.v !== 'val' || !Array.isArray(ans.areas)) return null;
  const vals = ans.areas.map(x => (x === '' || x == null ? NaN : Number(String(x).normalize('NFKC').replace(/,/g, ''))));
  if (!vals.length || vals.some(x => !Number.isFinite(x) || x <= 0)) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) * 100) / 100;
}

function dateOf(ref, ctx) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(ref)) return parseDate(ref.replace(/-/g, '/'));
  const [id, f] = ref.split('.');
  const ans = ctx.get(id);
  if (!ans) return null;
  if (f) return parseDate(ans[f]);
  return ans.v === 'date' ? parseDate(ans.date) : null;
}

export function test(c, ctx) {
  if (!c) return true;
  if (c.always) return true;
  if (c.all) return c.all.every(x => test(x, ctx));
  if (c.any) return c.any.some(x => test(x, ctx));
  if (c.none) return !c.none.some(x => test(x, ctx));
  if ('idx' in c) return ctx.n === c.idx;
  if (c.area) {
    const a = ctx.area;
    if (c.area === 'unknown') return a == null;
    if (a == null) return false;
    return { '>': a > c.n, '>=': a >= c.n, '<': a < c.n, '<=': a <= c.n }[c.area];
  }
  if (c.date) {
    const r = compareDate(dateOf(c.a, ctx), dateOf(c.b, ctx));
    if (c.date === 'unknown') return r === null;
    if (r === null) return !!c.unknownIs;
    return c.date === 'before' ? r < 0 : c.date === 'after' ? r > 0 : false;
  }
  if (c.q) {
    const ans = ctx.get(c.q);
    if (!ans) return false;
    const val = c.f ? ans[c.f] : ans.v;
    return c.in.includes(val);
  }
  throw new Error('読めない条件: ' + JSON.stringify(c));
}

// 答えによって出る質問の並び（土地・建物はくり返し）
export function buildSequence(state, data) {
  const qs = data.questions.questions;
  const steps = [];
  for (let i = 0; i < qs.length;) {
    const q = qs[i];
    if (!q.each) {
      if (test(q.show, makeCtx(data, state, null))) steps.push({ key: q.id, q: q.id });
      i++; continue;
    }
    const kind = q.each, group = [];
    while (i < qs.length && qs[i].each === kind) group.push(qs[i++]);
    const loopQ = kind === 'land' ? 'L06' : 'BX';
    for (let n = 0; n < 30; n++) {
      const ctx = makeCtx(data, state, kind, n);
      const shown = group.filter(g => test(g.show, ctx));
      if (!shown.length) break;
      shown.forEach(g => steps.push({ key: `${g.id}#${n}`, q: g.id, kind, n }));
      if (ctx.ent[loopQ]?.v !== 'more') break;
    }
  }
  return steps;
}

// 今の答えで出ない質問の答えを取り除いたもの（いらなくなった結果を消すため）
export function activeState(state, data) {
  const steps = buildSequence(state, data);
  const out = { answers: {}, lands: [], bldgs: [] };
  for (const s of steps) {
    if (!s.kind) { const a = (state.answers || {})[s.q]; if (a) out.answers[s.q] = a; continue; }
    const list = s.kind === 'land' ? out.lands : out.bldgs;
    const src = (s.kind === 'land' ? state.lands : state.bldgs) || [];
    list[s.n] = list[s.n] || {};
    const a = (src[s.n] || {})[s.q];
    if (a) list[s.n][s.q] = a;
  }
  return out;
}

// ---------- 文のうめこみ ----------
function resolve(key, ctx) {
  const Q = qmap(ctx.data);
  const [id, f] = key.split('.');
  const q = Q[id];
  if (!q) return '';
  const ans = ctx.get(id);
  if (!ans) return '';
  if (f) {
    const def = (q.fields || []).find(x => x.k === f);
    const val = ans[f];
    if (val == null || String(val).trim() === '') return '';
    if (def?.type === 'select') { const o = def.options.find(o => o.v === val); return !o || o.v === 'unk' ? '' : o.label; }
    if (def?.type === 'date') return fmtDate(val);
    return String(val).trim();
  }
  if (q.type === 'date') return ans.v === 'date' ? fmtDate(ans.date) : '';
  if (ans.v === 'unk') return '';
  const o = (q.options || []).find(o => o.v === ans.v);
  return o ? (o.short || o.label) : '';
}

export function fill(tpl, ctx) {
  return tpl.replace(/\{([^{}]+)\}/g, (_, key) => {
    if (key === 'target') return ctx.label || '';
    if (key === 'addr') return ctx.addr;
    if (key === 'area') return ctx.area == null ? UNK : fmtNum(ctx.area);
    for (const alt of key.split('|')) { const v = resolve(alt, ctx); if (v) return v; }
    return UNK;
  });
}

// ---------- 根拠 ----------
export function lawRef(id, data) {
  const L = data.laws;
  const a = L.articles.find(x => x.id === id);
  if (a) {
    const law = L.laws[a.law];
    const label = a.art.startsWith('別表') ? `${law.name} ${a.art}` : `${law.name} 第${a.art.replace(/_/g, '条の').replace(/^(\d+)$/, '$1条')}`;
    const anchor = a.art.startsWith('別表') ? '' : '#Mp-At_' + a.art;
    return { id, label, about: a.about, url: `https://laws.e-gov.go.jp/law/${law.id}${anchor}`, verified: a.verified };
  }
  const g = L.guides.find(x => x.id === id);
  if (g) return { id, label: `${g.publisher}「${g.title}」`, about: g.about, url: g.url, verified: g.verified };
  return null;
}

// ---------- 判定 ----------
export function evaluate(state, data) {
  const act = activeState(state, data);
  const R = data.rules;
  const topics = new Map();
  const docs = new Set(), done = [], memo = [];
  const site = makeCtx(data, act, null);
  const topic = id => {
    if (!topics.has(id)) {
      const t = R.topics[id];
      if (!t) throw new Error('ない話題: ' + id);
      topics.set(id, { id, dept: t.dept, title: t.title, lead: fill(t.lead, site), close: t.close ? fill(t.close, site) : '', facts: [], points: [], notes: [], laws: new Set(t.laws) });
    }
    return topics.get(id);
  };
  const push = (arr, s) => { if (!arr.includes(s)) arr.push(s); };
  const apply = (rule, ctx) => {
    for (const p of rule.points || []) { const t = topic(p.topic); push(t.points, fill(p.text, ctx)); (p.laws || []).forEach(l => t.laws.add(l)); }
    for (const p of rule.facts || []) push(topic(p.topic).facts, fill(p.text, ctx));
    for (const p of rule.notes || []) push(topic(p.topic).notes, fill(p.text, ctx));
    (rule.docs || []).forEach(d => docs.add(d));
    if (rule.done) push(done, fill(rule.done, ctx));
    if (rule.memo) push(memo, fill(rule.memo, ctx));
  };
  for (const rule of R.rules) {
    if (rule.scope === 'site') { if (test(rule.when, site)) apply(rule, site); continue; }
    const list = rule.scope === 'land' ? act.lands : act.bldgs;
    list.forEach((_, n) => { const ctx = makeCtx(data, act, rule.scope, n); if (test(rule.when, ctx)) apply(rule, ctx); });
  }

  const D = data.departments;
  const asks = [...topics.values()].filter(t => t.points.length).map(t => ({
    ...t, laws: [...t.laws].map(id => lawRef(id, data)).filter(x => x && x.verified)
  }));
  const depts = D.order.map(id => ({ id, ...D.depts[id], topics: asks.filter(t => t.dept === id) })).filter(d => d.topics.length);

  const DOC = data.documents;
  const docList = DOC.order.filter(id => docs.has(id)).map(id => {
    const d = DOC.docs[id];
    return { id, ...d, deptName: d.dept ? D.depts[d.dept].name : '', basis: (d.basis || []).map(b => lawRef(b, data)).filter(x => x && x.verified) };
  });

  return {
    addr: site.addr,
    counts: { asks: asks.length, docs: docList.length, depts: depts.length, done: done.length },
    depts, docs: docList, done, memo,
    timeline: timeline(act, data),
    sheets: sheets(act, data, site)
  };
}

function timeline(act, data) {
  const out = [];
  for (const t of data.rules.timeline) {
    const ctxs = t.scope === 'site' ? [makeCtx(data, act, null)] : (t.scope === 'land' ? act.lands : act.bldgs).map((_, n) => makeCtx(data, act, t.scope, n));
    for (const ctx of ctxs) {
      const [id, f] = t.ref.split('.');
      const ans = ctx.get(id);
      const raw = ans && (f === 'date' && ans.v === 'unk' ? '' : ans[f]);
      if (!raw || !String(raw).trim()) continue;
      const p = parseDate(raw);
      out.push({ sort: p ? p.start : Infinity, date: p ? fmtDate(raw) : `${raw}（日付の形を読み取れませんでした）`, text: fill(t.text, ctx), kind: t.kind });
    }
  }
  return out.sort((a, b) => a.sort - b.sort).map(({ sort, ...x }) => x);
}

// 印刷用：施設カルテの「土地・区域」「建物・使い方」「記録の照らし合わせ」に書き写せる並び
function sheets(act, data, site) {
  const v = (ctx, key) => fill(`{${key}}`, ctx);
  const lands = act.lands.map((_, n) => {
    const c = makeCtx(data, act, 'land', n);
    const old = c.get('L02');
    return { title: c.label, rows: [
      ['どの土地か', c.label],
      ['地番・地目・面積', `地番 ${c.ent.L00?.chiban || UNK}／地目 ${v(c, 'L01')}／地積 ${c.ent.L04?.area ? c.ent.L04.area + '㎡' : UNK}`],
      ['持ち主と、使う権利', `今の持ち主になった日 ${v(c, 'L05')}（名前は書かない）`],
      ['前の使い方と今の使い方', `昔の地目 ${old?.v === 'none' ? 'なし' : v(c, 'L02')}${old?.date ? '、' + fmtDate(old.date) + 'に変更' : ''}／分筆・合筆 ${c.get('L03')?.v === 'yes' ? 'あり ' + v(c, 'L03.date') : c.get('L03')?.v === 'no' ? 'なし' : UNK}`],
      ['市街化区域・調整区域など', `${v(site, 'T01')}${site.get('T01')?.v === 'chosei' ? '（区域に入った日 ' + v(site, 'T02') + '）' : ''}`],
      ['用途地域・地域の決まり', 'この確認帖では扱いません（都市計画図で見る）']
    ] };
  });
  const bldgs = act.bldgs.map((_, n) => {
    const c = makeCtx(data, act, 'bldg', n);
    const b07 = c.get('B07');
    return { title: c.label, rows: [
      ['どの建物か', c.label],
      ['登記にある建物の情報', `家屋番号 ${c.ent.B00?.kaoku || UNK}／種類 ${v(c, 'B02.text|B02')}／階数 ${v(c, 'B04.floors')}／床面積の合計 ${c.area == null ? UNK : fmtNum(c.area) + '㎡'}／新築 ${v(c, 'B06')}`],
      ['持ち主と運営者', `今の持ち主になった日 ${v(c, 'B10')}／土地と建物の持ち主 ${({ same: '同じ名前', diff: 'ちがう名前' })[c.get('B11')?.v] || UNK}`],
      ['建てたときの用途', n === 0 && site.get('D01')?.v === 'rec' ? `${v(site, 'D01.yoto')}（建築計画概要書、確認の日付 ${v(site, 'D01.date')}）` : UNK],
      ['今の使い方（階・部屋ごと）', site.get('U01')?.v === 'yes' ? `礼拝に使われているようだ（${v(site, 'U01.src')}、${v(site, 'U01.srcDate')}）` : site.get('U01')?.v === 'no' ? '公開の案内では礼拝の使用を確かめられない' : UNK],
      ['増築・改修・用途の変更', [c.get('B03')?.v && c.get('B03').v !== 'none' && c.get('B03').v !== 'unk' ? `種類の変更 ${v(c, 'B03.date')}` : '', b07?.v === 'yes' ? `${v(c, 'B07.kind')} ${v(c, 'B07.date')}` : ''].filter(Boolean).join('／') || (b07?.v === 'no' ? '登記には記載なし' : UNK)]
    ] };
  });
  const look = { same: '同じに見える', diff: 'ちがって見える' };
  const pairs = [...lands.map(x => x.title), ...bldgs.map(x => x.title)];
  const check = (pairs.length ? pairs : ['この施設']).map(title => {
    const isB = title.startsWith('建物');
    const n = Number(title.match(/\d+/)?.[0] || 1) - 1;
    const c = isB ? makeCtx(data, act, 'bldg', n) : title.startsWith('土地') ? makeCtx(data, act, 'land', n) : site;
    return { title, rows: [
      ['照らし合わせる土地・建物', title],
      ['登記と今の様子', isB ? `登記 ${v(c, 'B04.floors')}・見た目 ${look[c.get('B04')?.v] || UNK}／登記にない別棟 ${({ yes: '見える', no: '見えない' })[site.get('B09')?.v] || UNK}` : title.startsWith('土地') ? `地目 ${v(c, 'L01')}（今の使われ方と合うかを確かめる）` : UNK],
      ['建築の記録', isB && n === 0 ? ({ rec: `建築計画概要書あり：${v(site, 'D01.yoto')}、${v(site, 'D01.date')}、検査済証 ${v(site, 'D01.kensa')}`, norec: '建築計画概要書に記録なし（理由を聞く）', notyet: 'まだ見ていない' })[site.get('D01')?.v] || UNK : isB ? 'まだ見ていない（建築の担当課で見る）' : '―'],
      ['開発許可の記録', site.get('T01')?.v === 'chosei' ? ({ rec: `開発登録簿あり：${v(site, 'D02.yoto')}、${v(site, 'D02.date')}`, norec: '開発登録簿に記録なし（第43条の記録も別に聞く）', notyet: 'まだ見ていない' })[site.get('D02')?.v] || UNK : site.get('T01')?.v === 'unk' || !site.get('T01') ? `${UNK}（区域を先に確かめる）` : '市街化調整区域ではない'],
      ['消防の記録', `${UNK}（消防署に用途の区分と届出を聞く）`],
      ['税（固定資産税・法人税）', 'この確認帖では扱いません']
    ] };
  });
  return { lands, bldgs, check };
}

// ---------- 問い合わせ文（電話・メール・窓口） ----------
export function makeScripts(result) {
  return result.depts.map(d => {
    const titles = d.topics.map((t, i) => `${i + 1}．${t.title}`);
    const phone = [
      `${d.short}のご担当の方でしょうか。${result.addr}の土地と建物について、記録を確かめたくてお電話しました。`,
      `うかがいたいのは、次の${d.topics.length}つです。`,
      ...titles,
      '記録を見られる場所と、写しの取り方も教えてください。くわしい内容は、メールか窓口でお伝えしてもよいでしょうか。'
    ].join('\n');
    const body = d.topics.map(t => [
      `■ ${t.title}`,
      t.lead,
      ...(t.facts.length ? ['（わかっていること）', ...t.facts.map(f => '・' + f)] : []),
      '（教えていただきたいこと）',
      ...t.points.map((p, i) => `${i + 1}．${p}`),
      ...(t.close ? [t.close] : []),
      ...(t.laws.length ? ['（関係する決まり）' + t.laws.map(l => l.label).join('、')] : [])
    ].join('\n')).join('\n\n');
    const email = [
      `件名：${result.addr}の土地・建物の記録についての問い合わせ`,
      '',
      `${d.name} ご担当者さま`,
      '',
      `${result.addr}の土地・建物について、登記簿など公開されている資料をもとに確かめています。次の点を教えてください。`,
      '',
      body,
      '',
      'お答えいただくときは、確かめた法令・資料と、判断の範囲も教えていただけると助かります。',
      '',
      '（あなたの名前と連絡先）'
    ].join('\n');
    const docs = result.docs.filter(x => x.dept === d.id).map(x => '□ ' + x.name);
    const list = [
      `【${d.name}】`,
      '持っていくもの：登記事項証明書の写し・この一覧',
      ...d.topics.flatMap(t => [`◆ ${t.title}`, ...t.points.map(p => '□ ' + p)]),
      ...(docs.length ? ['見せてもらう資料：', ...docs] : [])
    ].join('\n');
    return { dept: d.id, name: d.name, phone, email, list };
  });
}

// ---------- CSV ----------
export function toCSV(result, state, data) {
  const rows = [['区分', '担当・資料', '項目', '内容']];
  for (const d of result.depts) for (const t of d.topics) {
    for (const p of t.points) rows.push(['聞くこと', d.name, t.title, p]);
    rows.push(['根拠', d.name, t.title, t.laws.map(l => l.label).join('、')]);
  }
  for (const x of result.docs) rows.push(['見る資料', x.where, x.name, x.how]);
  for (const x of result.done) rows.push(['確かめ済み', '', '', x]);
  for (const x of result.memo) rows.push(['整理のための記録', '', '', x]);
  for (const x of result.timeline) rows.push(['時系列', x.kind, x.date, x.text]);
  const act = activeState(state, data);
  for (const s of buildSequence(state, data)) {
    const ctx = makeCtx(data, act, s.kind || null, s.n);
    const q = qmap(data)[s.q];
    const ans = ctx.get(s.q);
    rows.push(['答え', s.kind ? ctx.label : '', q.text, answerText(q, ans)]);
  }
  const esc = c => /[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : String(c);
  return '﻿' + rows.map(r => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

export function answerText(q, ans) {
  if (!ans) return UNK;
  const parts = [];
  if (q.type === 'date') parts.push(ans.v === 'date' ? fmtDate(ans.date) : 'わからない・書いていない');
  else if (q.type === 'areas') parts.push(ans.v === 'val' ? (ans.areas || []).map((a, i) => `${i + 1}階 ${a}㎡`).join('、') : 'わからない');
  else if (q.options) { const o = q.options.find(o => o.v === ans.v); if (o) parts.push(o.label); }
  for (const f of q.fields || []) {
    if (q.type === 'date') continue;
    const val = ans[f.k];
    if (val == null || val === '') continue;
    const shown = f.type === 'select' ? f.options.find(o => o.v === val)?.label : f.type === 'date' ? fmtDate(val) : val;
    parts.push(`${f.label.replace(/（.*$/, '')}：${shown}`);
  }
  return parts.join('／') || UNK;
}
