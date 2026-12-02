// 画面。判定は rules.js、保存は storage.js にまかせる。
import { buildSequence, evaluate, makeScripts, toCSV, parseDate, floorSum, answerText } from './rules.js';
import * as S from './storage.js';

const TODOKERU = 'https://yumaki5555.github.io/todokeru/';
const app = document.getElementById('app');
const D = {};
let qmap = {};
let state = S.emptyState();
let draft = null; // 今の画面で選びかけの答え

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => new Date().toLocaleDateString('sv-SE').replace(/-/g, '');
const entName = s => s.kind ? `${s.kind === 'land' ? '土地' : '建物'}${s.n + 1}` : '';

async function init() {
  try {
    for (const k of ['questions', 'rules', 'laws', 'departments', 'documents']) {
      const r = await fetch(`data/${k}.json`);
      if (!r.ok) throw new Error(k);
      D[k] = await r.json();
    }
  } catch {
    app.innerHTML = '<p class="msg">データを読み込めませんでした。ページを読み込み直してください。</p>';
    return;
  }
  qmap = Object.fromEntries(D.questions.questions.map(q => [q.id, q]));
  state = S.loadLocal() || S.emptyState();
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeprint', () => document.querySelectorAll('details').forEach(d => { d.dataset.wasOpen = d.open ? '1' : ''; d.open = true; }));
  window.addEventListener('afterprint', () => document.querySelectorAll('details').forEach(d => { if (d.dataset.wasOpen !== undefined) d.open = d.dataset.wasOpen === '1'; }));
  app.addEventListener('click', onClick);
  app.addEventListener('input', onInput);
  app.addEventListener('change', onChange);
  route();
}

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

function route() {
  const h = decodeURIComponent(location.hash.slice(1) || '/');
  draft = null;
  if (h.startsWith('/q/')) showQuestion(h.slice(3));
  else if (h === '/result') showResult();
  else showHome();
  window.scrollTo(0, 0);
  const head = app.querySelector('h1, h2');
  if (head) { head.setAttribute('tabindex', '-1'); head.focus({ preventScroll: true }); }
}

// ---------- 答えの出し入れ ----------
function listOf(kind) { return kind === 'land' ? state.lands : state.bldgs; }
function getAns(step) { return step.kind ? (listOf(step.kind)[step.n] || {})[step.q] : state.answers[step.q]; }
function setAns(step, ans) {
  if (!step.kind) { if (ans) state.answers[step.q] = ans; else delete state.answers[step.q]; }
  else {
    const list = listOf(step.kind);
    while (list.length <= step.n) list.push({});
    if (ans) list[step.n][step.q] = ans; else delete list[step.n][step.q];
  }
  S.saveLocal(state);
}
function currentStep() {
  const key = decodeURIComponent(location.hash.slice(4));
  return buildSequence(state, D).find(s => s.key === key);
}
function commit(step, ans) {
  setAns(step, ans);
  const seq = buildSequence(state, D);
  const next = seq[seq.findIndex(s => s.key === step.key) + 1];
  go(next ? '#/q/' + encodeURIComponent(next.key) : '#/result');
}
const hasAnswers = s => s && (Object.keys(s.answers).length || s.lands.length || s.bldgs.length);

// ---------- はじめの画面 ----------
function showHome() {
  const saved = hasAnswers(state);
  app.innerHTML = `
  <section class="card intro">
    <h1>登記簿から、次に見る資料と聞く先を整理します</h1>
    <p>土地や建物の登記簿（登記事項証明書）を手元に置いて、質問に1つずつ答えてください。最後に、<strong>次に見る資料</strong>と、<strong>どの課に何を聞くか</strong>を1枚にまとめます。電話・メール・窓口で使える問い合わせ文も作ります。</p>
    <h2 class="small">進め方</h2>
    <ol class="steps">
      <li>住所から地番を調べる（法務局に電話で聞けます）</li>
      <li>土地と建物の登記簿を取る（駐車場など、となりの土地も）</li>
      <li>市町村の都市計画の地図で、市街化調整区域かどうかを見る</li>
      <li>役所で、だれでも見られる記録を見る（建物：建築計画概要書／市街化調整区域：開発登録簿）</li>
      <li>1〜4でわからなかったことだけを、担当の課に聞く</li>
    </ol>
    <div class="btns">
      ${saved ? '<button class="primary" data-act="resume">続きから</button><button data-act="result">ここまでの結果を見る</button>' : '<button class="primary" data-act="start">はじめる</button>'}
      <label class="button">保存したファイルを読み込む<input type="file" accept=".json,application/json" data-act="import" class="visually-hidden"></label>
      ${saved ? '<button class="quiet" data-act="clear">答えを消して最初から</button>' : ''}
    </div>
  </section>
  <section class="card">
    <h2>はじめる前に</h2>
    <ul>
      <li>敷地や建物の中には入りません。道路や地図の航空写真など、だれでも見られるところから確かめます。</li>
      <li>人を追ったり、人の顔や車のナンバーを撮ったりしません。</li>
      <li>持ち主の名前や住所は入力しません。</li>
      <li>答えは「ある・ない・わからない」が基本です。わからないことは、そのまま「役所に聞くこと」になります。</li>
      <li>入力した内容は、この端末（ブラウザ）の中だけに保存されます。外のサーバーへは送りません。</li>
      <li>法律に合っているかどうかを決めるものではありません。「この資料を見れば確かめられる」「ここに聞けばわかる」を整理します。</li>
    </ul>
  </section>`;
}

// ---------- 質問の画面 ----------
function showQuestion(key) {
  const seq = buildSequence(state, D);
  const i = seq.findIndex(s => s.key === key);
  if (i < 0) { go(seq.length ? '#/q/' + encodeURIComponent(seq[0].key) : '#/'); return; }
  const step = seq[i], q = qmap[step.q];
  state.pos = step.key; S.saveLocal(state);
  draft = { ...(getAns(step) || {}) };
  const sec = D.questions.sections[q.sec];
  app.innerHTML = `
  <section class="card question" data-q="${esc(q.id)}">
    <p class="crumb">${esc(sec)}${step.kind ? ' ▸ ' + esc(entName(step)) : ''}<span class="count">質問 ${i + 1}／${seq.length}（答えによって増えたり減ったりします）</span></p>
    <div class="bar" aria-hidden="true"><span class="w${Math.round((i + 1) / seq.length * 20) * 5}"></span></div>
    <h1 class="qtext">${esc(q.text)}</h1>
    ${q.help ? `<p class="help">${esc(q.help)}</p>` : ''}
    ${q.sample ? `<details class="sample" open><summary>見本で場所を見る（架空の登記簿）</summary><div class="sample-body" data-doc="${esc(q.sample.doc)}"></div></details>` : ''}
    <div class="answer">${answerArea(q, step)}</div>
    <p class="msg" role="alert" aria-live="polite"></p>
    <div class="nav">
      <button data-act="back">← 戻る</button>
      <button class="quiet" data-act="home">最初の画面へ</button>
    </div>
  </section>`;
  if (q.sample) {
    const body = app.querySelector('.sample-body');
    body.appendChild(document.getElementById(q.sample.doc === 'land' ? 'tpl-land' : 'tpl-bldg').content.cloneNode(true));
    for (const k of q.sample.keys) body.querySelectorAll(`[data-k="${k}"]`).forEach(el => el.classList.add('hl'));
    // せまい画面では、強調した欄が見えるところまで横に動かす
    const first = body.querySelector('.hl');
    if (first && body.scrollWidth > body.clientWidth) body.scrollLeft = Math.max(0, first.offsetLeft - 24);
  }
  refreshFields(q);
}

function fieldHTML(f, val) {
  const id = 'f-' + f.k;
  const req = f.required ? '<span class="req">必ず</span>' : '';
  if (f.type === 'select') {
    return `<label class="field" for="${id}">${esc(f.label)}${req}<select id="${id}" data-f="${esc(f.k)}"><option value="">（選ぶ）</option>${f.options.map(o => `<option value="${esc(o.v)}"${o.v === val ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  }
  const mode = f.type === 'number' ? ' inputmode="decimal"' : '';
  const ph = f.type === 'date' ? ' placeholder="例：平成10年4月1日／2019年／R2.3"' : '';
  return `<label class="field" for="${id}">${esc(f.label)}${req}<input id="${id}" type="text" data-f="${esc(f.k)}" value="${esc(val ?? '')}"${mode}${ph} autocomplete="off">${f.type === 'date' ? `<span class="parsed" data-for="${esc(f.k)}">${parsedHint(val)}</span>` : ''}</label>`;
}
function parsedHint(val) {
  if (!val || !String(val).trim()) return '';
  const p = parseDate(val);
  return p ? `→ ${p.western}として読みました` : '→ 日付として読み取れません（書いたまま残します）';
}

function answerArea(q, step) {
  const a = draft;
  const fields = q.fields || [];
  if (q.type === 'choice') {
    const opts = `<div class="opts" role="group" aria-label="答え">${q.options.map(o => `<button class="opt" data-act="opt" data-v="${esc(o.v)}" aria-pressed="${a.v === o.v}">${esc(o.label)}</button>`).join('')}</div>`;
    const fs = fields.length ? `<div class="fields${q.fieldsFirst ? ' first' : ''}">${fields.map(f => fieldHTML(f, a[f.k])).join('')}</div>` : '';
    const nextBtn = `<div class="btns"><button class="primary next" data-act="next">次へ</button></div>`;
    return q.fieldsFirst ? fs + opts + nextBtn : opts + fs + nextBtn;
  }
  if (q.type === 'fields') {
    return `<div class="fields">${fields.map(f => fieldHTML(f, a[f.k])).join('')}</div>
      <div class="btns"><button class="primary" data-act="next">次へ</button><button class="quiet" data-act="skip">書かずに進む</button></div>`;
  }
  if (q.type === 'date') {
    return `<div class="fields">${fieldHTML(fields[0], a.v === 'date' ? a.date : '')}</div>
      <div class="btns"><button class="primary" data-act="next">次へ</button><button data-act="unk">わからない・書いていない</button></div>`;
  }
  if (q.type === 'areas') {
    const floors = (listOf('bldg')[step.n] || {}).B04?.floors;
    const n = Math.max(({ 1: 1, 2: 2, 3: 3, 4: 4 })[floors] || 1, (a.areas || []).length);
    const rows = Array.from({ length: n }, (_, k) => areaRow(k, (a.areas || [])[k]));
    return `<div class="fields areas">${rows.join('')}</div>
      <p class="sum">合計：<b data-sum>${sumText(a.areas)}</b></p>
      <div class="btns"><button class="quiet" data-act="addfloor">階を足す</button></div>
      <div class="btns"><button class="primary" data-act="next">次へ</button><button data-act="unk">わからない</button></div>`;
  }
  return '';
}
const areaRow = (k, v) => `<label class="field" for="f-a${k}">${k + 1}階の床面積（㎡）<input id="f-a${k}" type="text" inputmode="decimal" data-area="${k}" value="${esc(v ?? '')}" autocomplete="off"></label>`;
function sumText(areas) {
  const s = floorSum({ v: 'val', areas: areas || [] });
  return s == null ? '（全部の階を書くと出ます）' : `${s.toLocaleString('ja-JP')}㎡`;
}

// 選んだ答えに合わせて、書く欄と「次へ」を出し入れする
function refreshFields(q) {
  if (q.type !== 'choice') return;
  const box = app.querySelector('.fields');
  const next = app.querySelector('.next');
  const need = q.fieldsFirst || (q.fieldsWhen || []).includes(draft.v);
  const step = currentStep();
  if (box && !q.fieldsFirst) box.hidden = !need;
  if (next) next.hidden = !(draft.v && (need || (step && getAns(step))));
}

function readFields() {
  app.querySelectorAll('[data-f]').forEach(el => { draft[el.dataset.f] = el.value.trim(); });
}
function say(msg) { const m = app.querySelector('.msg'); if (m) m.textContent = msg; }

function finishChoice(q, step) {
  const need = q.fieldsFirst || (q.fieldsWhen || []).includes(draft.v);
  const ans = { v: draft.v };
  if (need) {
    readFields();
    for (const f of q.fields || []) {
      if (draft[f.k]) ans[f.k] = draft[f.k];
      else if (f.required) { say(`「${f.label.replace(/（.*$/, '')}」を書いてください。`); app.querySelector(`[data-f="${f.k}"]`)?.focus(); return; }
    }
  }
  commit(step, ans);
}

// ---------- 操作 ----------
async function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'INPUT') return;
  const act = b.dataset.act;
  if (act === 'start') { const seq = buildSequence(state, D); go('#/q/' + encodeURIComponent(seq[0].key)); return; }
  if (act === 'resume') { const seq = buildSequence(state, D); const p = seq.find(s => s.key === state.pos) || seq.find(s => !getAns(s)) || seq[0]; go('#/q/' + encodeURIComponent(p.key)); return; }
  if (act === 'result') { go('#/result'); return; }
  if (act === 'home') { go('#/'); return; }
  if (act === 'clear') {
    if (!confirm('この端末に保存している答えをすべて消して、最初から始めますか？（消した答えは戻せません）')) return;
    state = S.emptyState(); S.clearLocal(); go('#/'); return;
  }
  if (act === 'print') { window.print(); return; }
  if (act === 'savejson') { S.download(`確認帖_${today()}.json`, S.serialize(state), 'application/json'); return; }
  if (act === 'csv') { S.download(`確認帖_${today()}.csv`, toCSV(evaluate(state, D), state, D), 'text/csv'); return; }
  if (act === 'tab') {
    app.querySelectorAll('[data-act="tab"]').forEach(t => t.setAttribute('aria-selected', String(t === b)));
    app.querySelectorAll('.tabpanel').forEach(p => { p.hidden = p.dataset.panel !== b.dataset.tab; });
    return;
  }
  if (act === 'copy') {
    const ta = b.closest('.script').querySelector('textarea');
    try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
    b.textContent = 'コピーしました'; setTimeout(() => { b.textContent = 'コピー'; }, 1500);
    return;
  }

  // ここから下は質問の画面
  const step = currentStep();
  if (!step) return;
  const q = qmap[step.q];
  if (act === 'back') {
    const seq = buildSequence(state, D);
    const i = seq.findIndex(s => s.key === step.key);
    go(i > 0 ? '#/q/' + encodeURIComponent(seq[i - 1].key) : '#/');
    return;
  }
  if (act === 'opt') {
    readFields();
    draft.v = b.dataset.v;
    app.querySelectorAll('.opt').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
    const need = q.fieldsFirst || (q.fieldsWhen || []).includes(draft.v);
    if (!need || q.fieldsFirst) { finishChoice(q, step); return; }
    refreshFields(q);
    say('');
    app.querySelector('.fields input, .fields select')?.focus();
    return;
  }
  if (act === 'next') {
    if (q.type === 'choice') { if (!draft.v) { say('答えを選んでください。'); return; } finishChoice(q, step); return; }
    if (q.type === 'fields') { readFields(); const ans = {}; (q.fields || []).forEach(f => { if (draft[f.k]) ans[f.k] = draft[f.k]; }); commit(step, Object.keys(ans).length ? ans : null); return; }
    if (q.type === 'date') {
      readFields();
      if (!draft.date) { say('日付を書くか、「わからない・書いていない」を押してください。'); return; }
      commit(step, { v: 'date', date: draft.date }); return;
    }
    if (q.type === 'areas') {
      const areas = [...app.querySelectorAll('[data-area]')].map(el => el.value.trim());
      if (floorSum({ v: 'val', areas }) == null) { say('すべての階の床面積を数字で書くか、「わからない」を押してください。使わない欄は空けずに消せません。階数が多すぎるときは「戻る」で階数を直してください。'); return; }
      commit(step, { v: 'val', areas }); return;
    }
  }
  if (act === 'skip') { commit(step, null); return; }
  if (act === 'unk') { commit(step, { v: 'unk' }); return; }
  if (act === 'addfloor') {
    const box = app.querySelector('.areas');
    const k = box.querySelectorAll('[data-area]').length;
    if (k >= 20) return;
    box.insertAdjacentHTML('beforeend', areaRow(k, ''));
    box.querySelector(`[data-area="${k}"]`).focus();
  }
}

function onInput(e) {
  const el = e.target;
  if (el.dataset.area !== undefined) {
    const areas = [...app.querySelectorAll('[data-area]')].map(x => x.value.trim());
    app.querySelector('[data-sum]').textContent = sumText(areas);
  }
  if (el.dataset.f) {
    const hint = app.querySelector(`.parsed[data-for="${el.dataset.f}"]`);
    if (hint) hint.textContent = parsedHint(el.value);
  }
}

async function onChange(e) {
  const el = e.target;
  if (el.dataset.act !== 'import' || !el.files?.[0]) return;
  try {
    const st = S.parseImport(await el.files[0].text());
    if (hasAnswers(state) && !confirm('今の答えを、読み込んだファイルの内容に置きかえますか？')) return;
    state = st; S.saveLocal(state); go('#/result');
  } catch (err) { alert(err.message); }
  el.value = '';
}

// ---------- 結果の画面 ----------
function lawList(laws) {
  return `<ul class="laws">${laws.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>：${esc(l.about)}（照らし合わせた日 ${esc(l.verified)}）</li>`).join('')}</ul>`;
}

function showResult() {
  const r = evaluate(state, D);
  const scripts = makeScripts(r);
  const seq = buildSequence(state, D);
  const sheet = (title, rows) => `<table class="sheet"><caption>${esc(title)}</caption>${rows.map(([h, v]) => `<tr><th scope="row">${esc(h)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
  const tabs = [['phone', '電話用の短い台本'], ['email', 'メール用'], ['list', '窓口に持っていく一覧']];
  app.innerHTML = `
  <section class="card">
    <h1>結果：次に見る資料と、聞くこと</h1>
    <p>${esc(r.addr)}の土地と建物について、答えをもとに整理しました。入力していないことは「未確認」と書いています。</p>
    <div class="tiles">
      <div><b>${r.counts.asks}</b><span>聞くこと（件）</span></div>
      <div><b>${r.counts.docs}</b><span>見る資料（件）</span></div>
      <div><b>${r.counts.depts}</b><span>聞く先（か所）</span></div>
      <div><b>${r.counts.done}</b><span>確かめ済み（件）</span></div>
    </div>
    <div class="btns noprint">
      <button class="primary" data-act="print">印刷する（A4）</button>
      <button data-act="savejson">JSONで保存</button>
      <label class="button">JSONを読み込む<input type="file" accept=".json,application/json" data-act="import" class="visually-hidden"></label>
      <button data-act="csv">CSVで書き出す</button>
      <button class="quiet" data-act="resume">答えを直す</button>
    </div>
  </section>

  <section class="card">
    <h2>担当課ごとのまとめ</h2>
    <p class="note">${esc(D.departments.note)}</p>
    <p class="todokeru noprint">窓口の探し方や、電話・メールのしかたは、姉妹サイト<a href="${TODOKERU}" target="_blank" rel="noopener">「声を届ける」</a>で調べられます（別のサイトが開きます）。</p>
    ${r.depts.map(d => `
    <article class="dept">
      <h3>${esc(d.name)}</h3>
      <p class="what">受け持つこと：${esc(d.what)}。${esc(d.note)}</p>
      ${d.topics.map(t => `
      <div class="topic">
        <h4>${esc(t.title)}</h4>
        ${t.facts.length ? `<p class="lbl">わかっていること</p><ul>${t.facts.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <p class="lbl">聞くこと</p>
        <ol>${t.points.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
        ${t.notes.length ? `<p class="lbl">気をつけること</p><ul class="notes">${t.notes.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        <details class="basis"><summary>根拠（${t.laws.length}件）</summary>${lawList(t.laws)}</details>
      </div>`).join('')}
    </article>`).join('')}
  </section>

  <section class="card">
    <h2>問い合わせ文</h2>
    <div class="tabs noprint" role="tablist">${tabs.map(([k, label], i) => `<button role="tab" data-act="tab" data-tab="${k}" aria-selected="${i === 0}">${label}</button>`).join('')}</div>
    ${tabs.map(([k, label], i) => `
    <div class="tabpanel ${k}" data-panel="${k}"${i === 0 ? '' : ' hidden'}>
      <h3 class="print-only">${label}</h3>
      ${scripts.map(s => `<div class="script"><h4>${esc(s.name)}</h4><textarea readonly rows="${Math.min(18, s[k].split('\n').length + 1)}">${esc(s[k])}</textarea><pre class="print-only">${esc(s[k])}</pre><button class="noprint" data-act="copy">コピー</button></div>`).join('')}
    </div>`).join('')}
  </section>

  <section class="card">
    <h2>次に見る資料</h2>
    ${r.docs.length ? `<ol class="docs">${r.docs.map(x => `<li><b>${esc(x.name)}</b><br><span class="where">どこで：${esc(x.where)}</span><br>${esc(x.how)}${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">サイトを開く</a>` : ''}${x.basis.length ? `<details class="basis"><summary>根拠</summary>${lawList(x.basis)}</details>` : ''}</li>`).join('')}</ol>` : '<p>いまの答えでは、新しく見る資料はありません。</p>'}
  </section>

  ${r.timeline.length ? `
  <section class="card">
    <h2>時系列</h2>
    <p class="note">登記簿に書かれた日・区域の日・役所の記録の日・使い始めた日は、種類を分けて並べています。日付の前後だけで判断はしません。</p>
    <table class="timeline"><thead><tr><th>日付</th><th>できごと</th><th>日付の種類</th></tr></thead>
    <tbody>${r.timeline.map(t => `<tr><td>${esc(t.date)}</td><td>${esc(t.text)}</td><td>${esc(t.kind)}</td></tr>`).join('')}</tbody></table>
  </section>` : ''}

  <section class="card">
    <h2>確かめ済み</h2>
    ${r.done.length ? `<ul>${r.done.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p>まだありません。</p>'}
    ${r.memo.length ? `<h2>整理のための記録</h2><ul>${r.memo.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
  </section>

  <section class="card">
    <details class="karte"><summary>施設カルテに書き写すための表（印刷にも入ります）</summary>
      <h3>土地・区域（土地ごと）</h3>
      ${r.sheets.lands.length ? r.sheets.lands.map(s => sheet(s.title, s.rows)).join('') : '<p>土地の登記簿の答えはありません。</p>'}
      <h3>建物・使い方（建物ごと）</h3>
      ${r.sheets.bldgs.length ? r.sheets.bldgs.map(s => sheet(s.title, s.rows)).join('') : '<p>建物の登記簿の答えはありません。</p>'}
      <h3>記録の照らし合わせ</h3>
      ${r.sheets.check.map(s => sheet(s.title, s.rows)).join('')}
    </details>
  </section>

  <section class="card noprint">
    <details><summary>答えの一覧（直したい答えを選べます）</summary>
      <table class="answers"><tbody>${seq.map(s => { const q = qmap[s.q]; return `<tr><td>${esc(entName(s))}</td><td>${esc(q.text)}</td><td>${esc(answerText(q, getAns(s)))}</td><td><a href="#/q/${encodeURIComponent(s.key)}">直す</a></td></tr>`; }).join('')}</tbody></table>
    </details>
  </section>`;
}

init();
