// 画面。判定は rules.js、保存は storage.js にまかせる。
import { buildSequence, evaluate, makeScripts, toCSV, parseDate, floorSum, answerText, maxQuestions, ADDR_SLOT } from './rules.js';
import * as S from './storage.js';

const TODOKERU = 'https://yumaki5555.github.io/todokeru/';
const app = document.getElementById('app');
// 施設の種類ごとの判定データ（法律・担当課・資料は共通）。D・qmap は今開いている物件の種類のもの
const DATA = {}, QMAP = {}, SH = {};
let D = null;
let qmap = {};
const KIND = {
  reihai: { label: '礼拝施設・集会所など', about: '居宅や倉庫などとして登記された建物が、礼拝や集会に使われているときなど', example: '例：さくら町の集会所' },
  minpaku: { label: '民泊・旅館業', about: '住宅などが、宿泊施設（民泊・旅館・簡易宿所など）として使われているとき', example: '例：さくら町の貸し家' }
};
const use = type => { D = DATA[type] || DATA.reihai; qmap = QMAP[type] || QMAP.reihai; };
const dataOf = it => DATA[it.type] || DATA.reihai;
// いま見ている物件の一覧（種類ごと）
const homeType = () => (decodeURIComponent(location.hash.slice(1)) === '/minpaku' ? 'minpaku' : 'reihai');
const homeHash = () => '#/' + (state ? state.type : homeType());
let book = S.normalizeBook({}); // 登録した物件の一覧
let state = null; // 今開いている物件（答え＋名前）
let draft = null; // 今の画面で選びかけの答え
let editing = null; // 名前を変えている物件の番号
// 結果の「答えの一覧」から1つの答えを直しているとき：{ keys: 直す前に出ていた質問, seen: 直す途中で開いた質問 }
let fixing = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => new Date().toLocaleDateString('sv-SE').replace(/-/g, '');
const entName = s => s.kind ? `${s.kind === 'land' ? '土地' : '建物'}${s.n + 1}` : '';

async function init() {
  const load = async p => { const r = await fetch(p); if (!r.ok) throw new Error(p); return r.json(); };
  try {
    for (const k of ['laws', 'departments', 'documents']) SH[k] = await load(`data/${k}.json`);
    // ネットで見られる自治体の一覧は、読めなくてもほかは動くようにする
    SH.etsuran = await load('data/etsuran.json').catch(() => null);
    for (const [type, dir] of [['reihai', 'data/'], ['minpaku', 'data/minpaku/']]) {
      DATA[type] = { questions: await load(dir + 'questions.json'), rules: await load(dir + 'rules.json'), ...SH };
      QMAP[type] = Object.fromEntries(DATA[type].questions.questions.map(q => [q.id, q]));
    }
  } catch {
    app.innerHTML = '<p class="msg">データを読み込めませんでした。ページを読み込み直してください。</p>';
    return;
  }
  use('reihai');
  book = S.loadBook();
  state = book.items.find(it => it.id === book.cur) || null;
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeprint', () => document.querySelectorAll('details').forEach(d => { d.dataset.wasOpen = d.open ? '1' : ''; d.open = true; }));
  window.addEventListener('afterprint', () => document.querySelectorAll('details').forEach(d => { if (d.dataset.wasOpen !== undefined) d.open = d.dataset.wasOpen === '1'; }));
  app.addEventListener('click', onClick);
  app.addEventListener('input', onInput);
  app.addEventListener('change', onChange);
  app.addEventListener('keydown', onKey);
  route();
}

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

function route() {
  const h = decodeURIComponent(location.hash.slice(1) || '/');
  draft = null; editing = null;
  if (!h.startsWith('/q/')) fixing = null;
  if (state) use(state.type);
  const inItem = h.startsWith('/q/') || h === '/result';
  if (h.startsWith('/q/') && state) showQuestion(h.slice(3));
  else if (h === '/result' && state) showResult();
  else if (h === '/reihai' || h === '/minpaku') showHome(h.slice(1));
  else { if (h !== '/') history.replaceState(null, '', '#/'); showChooser(); }
  const kind = KIND[h.slice(1)];
  document.title = state && inItem ? `${state.name}｜土地と建物の確認帖` : kind ? `${kind.label}｜土地と建物の確認帖` : '土地と建物の確認帖';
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
  save(true);
}
// touch：答えを直したとき true（「最後に更新した日時」を新しくする）
function save(touch) {
  if (state && touch) state.updated = new Date().toISOString();
  return S.saveBook(book);
}
function select(id) {
  const it = book.items.find(x => x.id === id);
  if (!it) return false;
  book.cur = id; state = it; use(it.type); save(false);
  return true;
}
function currentStep() {
  const key = decodeURIComponent(location.hash.slice(4));
  return buildSequence(state, D).find(s => s.key === key);
}
function commit(step, ans) {
  setAns(step, ans);
  const seq = buildSequence(state, D);
  const i = seq.findIndex(s => s.key === step.key);
  if (fixing) {
    // 直したことで新しく出てきた質問だけを聞いて、結果に戻る（ほかの答えはそのまま）
    fixing.seen.add(step.key);
    const add = seq.slice(i + 1).find(s => !fixing.keys.has(s.key) && !fixing.seen.has(s.key));
    go(add ? '#/q/' + encodeURIComponent(add.key) : '#/result');
    return;
  }
  const next = seq[i + 1];
  go(next ? '#/q/' + encodeURIComponent(next.key) : '#/result');
}
// 答えた質問の数／今の質問の数
function progress(st) {
  const seq = buildSequence(st, dataOf(st));
  const lst = k => (k === 'land' ? st.lands : st.bldgs);
  return { done: seq.filter(s => (s.kind ? (lst(s.kind)[s.n] || {})[s.q] : st.answers[s.q])).length, total: seq.length };
}
const fmtTime = t => new Date(t).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------- はじめの画面（物件の一覧） ----------
function itemHTML(it) {
  const p = progress(it);
  const id = esc(it.id);
  const name = editing === it.id
    ? `<div class="namebox"><label class="field" for="f-rename">新しい名前<input id="f-rename" type="text" data-rename="${id}" value="${esc(it.name)}" maxlength="${S.MAX_NAME}" autocomplete="off"></label>
       <button class="primary" data-act="rename-ok" data-id="${id}">変える</button><button class="quiet" data-act="rename-cancel">やめる</button></div>`
    : `<h3 class="pname">${esc(it.name)}${it.id === book.cur ? '<span class="curtag">前回開いた物件</span>' : ''}</h3>`;
  return `<li class="prop">
    ${name}
    <p class="note">答えた質問 ${p.done}／${p.total}${it.updated ? `・最後に更新した日時 ${esc(fmtTime(it.updated))}` : ''}</p>
    <div class="btns">
      <button class="primary" data-act="resume" data-id="${id}">${p.done ? '続きから' : 'はじめる'}</button>
      ${p.done ? `<button data-act="result" data-id="${id}">結果を見る</button>` : ''}
      ${editing === it.id ? '' : `<button class="quiet" data-act="rename" data-id="${id}">名前を変える</button>`}
      <button class="quiet" data-act="delete" data-id="${id}">消す</button>
    </div>
  </li>`;
}

function sitesHTML() {
  const sites = SH.documents.sites || [];
  if (!sites.length) return '';
  return `<details class="sites-box" id="sites">
    <summary>インターネットで調べられるサイト（${sites.length}つ）</summary>
    <p>地番や登記の内容、土地の昔の様子は、インターネットでも調べられます。</p>
    <ul class="docs sites">${sites.map(s => `<li><b>${esc(s.name)}</b><br><span class="where">運営：${esc(s.by)}／料金：${esc(s.cost)}</span><br>${esc(s.what)} <a href="${esc(s.url)}" target="_blank" rel="noopener">サイトを開く</a></li>`).join('')}</ul>
    <ul class="notes">
      <li>地図の区画の位置や形は目安です。境界を示すものではありません。法務局が地図を作っていない地域（山林など）は、地図に出ないことがあります。</li>
      <li>画面で見る登記の内容は証明書ではありません。役所などへ出すときは、法務局で登記事項証明書を取ります。</li>
      <li>民間のサイトは、内容や料金が変わることがあります。使う前に、そのサイトの説明を確かめてください。</li>
    </ul>
  </details>`;
}
// 進め方（5つのステップ）。1と2の「ネットで…」を押すと、下のサイト一覧が開く
function stepsHTML(type) {
  const net = label => (SH.documents.sites || []).length ? `<button type="button" class="linkish" data-act="sites" aria-controls="sites">${label} ▾</button>` : '';
  const steps = type === 'minpaku' ? [
    ['営業のかたちを確かめる', '予約サイトの施設のページや、道路から見える標識で、届出番号・許可番号を見ます'],
    ['登記簿を取る', `建物の登記簿。法務局の窓口・郵送・オンラインで。${net('ネットで見る')}`],
    ['区域と用途地域を確かめる', '市町村の都市計画の地図で'],
    ['役所の記録を見る', '建築計画概要書・開発登録簿（だれでも見られます）'],
    ['担当の課に聞く', '1〜4でわからなかったことだけ'],
  ] : [
    ['地番を調べる', `住所から調べます。法務局に電話で聞けます。${net('ネットで調べる')}`],
    ['登記簿を取る', `土地と建物の両方。となりの土地（駐車場など）も。法務局の窓口・郵送・オンラインで。${net('ネットで見る')}`],
    ['区域を確かめる', '市町村の都市計画の地図で、市街化調整区域かどうか'],
    ['役所の記録を見る', '建築計画概要書・開発登録簿（だれでも見られます）'],
    ['担当の課に聞く', '1〜4でわからなかったことだけ'],
  ];
  return `<ol class="stepper" role="list">${steps.map(([t, d]) => `<li><b>${t}</b><span class="sd">${d}</span></li>`).join('')}</ol>`;
}

// 民泊・旅館業の3つの形（はじめの画面で見くらべる表）
function formsHTML() {
  const rows = [
    ['決まり（法律）', '住宅宿泊事業法', '旅館業法', '国家戦略特別区域法'],
    ['役所の手続き', '届出', '許可', '認定'],
    ['人が住む家であること', '必要', '必要ない', '必要ない'],
    ['1年間に宿泊させられる日数', '180日まで', '決まりはない', '上限はない（最低宿泊日数の決まりあり）'],
    ['建築の決まりでの建物の扱い', '住宅のまま', '旅館（住宅から変えるときは用途の変更）', '認定の条件による'],
  ];
  return `<details class="sites-box">
    <summary>民泊・旅館業の3つの形（くらべる表）</summary>
    <div class="tablewrap"><table class="cmp"><thead><tr><th scope="col"></th><th scope="col">民泊新法の届出</th><th scope="col">旅館業の許可</th><th scope="col">特区民泊の認定</th></tr></thead>
    <tbody>${rows.map(([h, ...v]) => `<tr><th scope="row">${h}</th>${v.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">「民泊」と呼ばれていても、旅館業の許可を受けている施設があります。はじめに、営業のかたちを確かめます。</p>
  </details>`;
}

const beforeHTML = () => `
  <section class="card">
    <h2>はじめる前に</h2>
    <ul>
      <li>敷地や建物の中には入りません。道路や地図の航空写真など、だれでも見られるところから確かめます。</li>
      <li>人を追ったり、人の顔や車のナンバーを撮ったりしません。</li>
      <li>持ち主の名前や住所は入力しません。</li>
      <li>登記簿（登記事項証明書）は、持ち主でなくても、だれでも法務局で取れます（不動産登記法 第119条）。</li>
      <li>登記簿でわかった名前・住所・借入れ（抵当権）のことや結果の紙は、SNS などに載せたり、人に広めたりしません。本当のことでも、広め方によっては、相手の評判を傷つけたとして訴えられることがあります。</li>
      <li>登記簿だけで「違法」「税金のごまかし」「ローンの不正」と決めつけません。決めるのは役所などの担当です。気づいたことを伝えて、確かめてもらいます。</li>
      <li>答えは「ある・ない・わからない」が基本です。わからないことは、そのまま「役所に聞くこと」になります。</li>
      <li>入力した内容は、この端末（ブラウザ）の中だけに保存されます。外のサーバーへは送りません。</li>
      <li>法律に合っているかどうかを決めるものではありません。「この資料を見れば確かめられる」「ここに聞けばわかる」を整理します。</li>
    </ul>
  </section>`;

// いちばん初めの画面：どの施設について確かめるかを選ぶ
function showChooser() {
  const count = type => book.items.filter(it => it.type === type).length;
  app.innerHTML = `
  <section class="card intro">
    <h1>どの施設について確かめますか？</h1>
    <p>土地や建物の登記簿（登記事項証明書）を見ながら質問に答えると、<strong>次に見る資料</strong>と、<strong>どの課に何を聞くか</strong>を1枚にまとめます。<strong>登記簿がまだなくても始められます。</strong></p>
    <ul class="kinds" role="list">${Object.entries(KIND).map(([type, k]) => `
      <li><a class="kind" href="#/${type}"><b>${esc(k.label)}</b><span>${esc(k.about)}</span>${count(type) ? `<span class="kcount">登録した物件 ${count(type)}件</span>` : ''}</a></li>`).join('')}
    </ul>
  </section>
  ${beforeHTML()}`;
}

function showHome(type) {
  use(type);
  const items = book.items.filter(it => it.type === type);
  const full = book.items.length >= S.MAX_ITEMS;
  const mp = type === 'minpaku';
  const n = MAXQ[type] ??= maxQuestions(D);
  app.innerHTML = `
  <section class="card intro">
    <p class="back"><a href="#/">← 施設の種類を選びなおす</a></p>
    <p class="kindtag">${esc(KIND[type].label)}</p>
    ${mp ? `<h1>民泊・旅館業の建物について、次に見る資料と聞く先を整理します</h1>
    <p>予約サイトなどの公開されている案内と、建物の登記簿（登記事項証明書）を見ながら、質問に1つずつ答えます。<strong>登記簿がまだなくても始められます。</strong>最後に、<strong>7つの決まり（登記・営業の届出や許可・建築・場所・消防・固定資産税・住宅ローン）ごとの確かめ状況</strong>と、<strong>どの課に何を聞くか</strong>を1枚にまとめます。電話・メール・窓口で使える問い合わせ文も作ります。</p>`
    : `<h1>登記簿から、次に見る資料と聞く先を整理します</h1>
    <p>土地や建物の登記簿（登記事項証明書）を見ながら、質問に1つずつ答えます。<strong>登記簿がまだなくても始められます。</strong>最後に、<strong>次に見る資料</strong>と、<strong>どの課に何を聞くか</strong>を1枚にまとめます。電話・メール・窓口で使える問い合わせ文も作ります。</p>`}
    <div class="btns">${items.length ? '<button class="primary" data-act="jump" data-to="start">登録した物件へ ▾</button>' : '<button class="primary" data-act="jump" data-to="start" data-focus="[data-newname]">はじめる ▾</button>'}</div>
    <h2 class="small">進め方</h2>
    ${stepsHTML(type)}
    ${mp ? formsHTML() : ''}
    ${sitesHTML()}
  </section>
  <section class="card" id="start">
    <h2>登録した物件（${esc(KIND[type].label)}）</h2>
    ${items.length ? `<ul class="props">${items.map(itemHTML).join('')}</ul>` : '<p>まだ登録した物件はありません。下で名前を書いて登録してください。</p>'}
    <h2 class="small">新しい物件を登録する</h2>
    ${full ? `<p>登録できるのは、種類を合わせて${S.MAX_ITEMS}件までです。使わない物件を「JSONで保存」してから消すと、新しく登録できます。</p>` : `
    <div class="namebox">
      <label class="field" for="f-newname">物件の名前（自分で決めて書きます）<input id="f-newname" type="text" data-newname maxlength="${S.MAX_NAME}" placeholder="${esc(KIND[type].example)}" autocomplete="off"></label>
      <button class="primary" data-act="new" data-type="${type}">登録してはじめる</button>
    </div>
    <p class="hint">質問の数は答えによって変わります（${mp ? '' : '土地と建物が1つずつなら'}最大${n}問）。わからない項目は、そのまま進めます。</p>
    <p class="note">あとで見分けやすい名前にしてください（${S.MAX_NAME}文字まで。あとから変えられます）。持ち主の名前は書かないでください。</p>`}
    <p class="msg" role="alert" aria-live="polite"></p>
    <div class="btns">
      ${full ? '' : '<label class="button">保存したファイルを読み込む<input type="file" accept=".json,application/json" data-act="import" class="visually-hidden"></label>'}
    </div>
    ${full ? '' : '<p class="errmsg" data-importmsg role="alert" aria-live="assertive"></p>'}
    ${full ? '' : '<p class="note">読み込んだファイルは、新しい物件として一覧に足します（保存したときの種類のまま）。今ある物件は消えません。</p>'}
  </section>
  ${beforeHTML()}`;
}

// ---------- 質問の画面 ----------
// 質問の数：土地・建物をくり返さない種類（民泊・旅館業）は「最大○問」。最大はデータから出す（種類ごとに1回だけ計算）
const MAXQ = {};
function countText(i, seq) {
  if (D.questions.questions.some(q => q.each)) return `質問 ${i + 1}／${seq.length}（答えによって増えたり減ったりします）`;
  const n = MAXQ[state.type] ??= maxQuestions(D);
  return `質問 ${i + 1}（最大${n}問・答えによって変わります）`;
}
function showQuestion(key) {
  const seq = buildSequence(state, D);
  const i = seq.findIndex(s => s.key === key);
  if (i < 0) { go(seq.length ? '#/q/' + encodeURIComponent(seq[0].key) : '#/'); return; }
  const step = seq[i], q = qmap[step.q];
  state.pos = step.key; save(false);
  draft = { ...(getAns(step) || {}) };
  const sec = D.questions.sections[q.sec];
  app.innerHTML = `
  <section class="card question" data-q="${esc(q.id)}">
    <p class="crumb"><span class="pname-tag">${esc(state.name)}</span> ▸ ${esc(sec)}${step.kind ? ' ▸ ' + esc(entName(step)) : ''}<span class="count">${countText(i, seq)}</span></p>
    <div class="bar" aria-hidden="true"><span class="w${Math.round((i + 1) / seq.length * 20) * 5}"></span></div>
    ${fixing ? '<p class="fixnote">答えを直しています。答えると結果の画面に戻ります（直したことで新しく必要になった質問があれば、先にそれだけ聞きます）。</p>' : ''}
    <h1 class="qtext">${esc(q.text)}</h1>
    ${q.help ? `<p class="help">${esc(q.help)}</p>` : ''}
    ${q.sample ? `<details class="sample" open><summary>見本で場所を見る（架空の登記簿）</summary><div class="sample-body" data-doc="${esc(q.sample.doc)}"></div></details>` : ''}
    <div class="answer">${answerArea(q, step)}</div>
    <p class="msg" role="alert" aria-live="polite"></p>
    <div class="nav">
      ${fixing ? '<button data-act="result">結果に戻る（直さない）</button>' : '<button data-act="back">← 戻る</button>'}
      <button class="quiet" data-act="home">物件の一覧へ</button>
    </div>
  </section>`;
  if (q.sample) {
    const body = app.querySelector('.sample-body');
    body.appendChild(document.getElementById('tpl-' + q.sample.doc).content.cloneNode(true));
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
  if (act === 'home') { go(homeHash()); return; }
  if (act === 'sites') {
    const box = app.querySelector('#sites');
    if (!box) return;
    box.open = true;
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    box.querySelector('summary').focus({ preventScroll: true });
    return;
  }
  // 同じ画面の中の場所へ動く（# はページの切り替えに使っているので、リンクにしない）
  if (act === 'jump') {
    const el = document.getElementById(b.dataset.to);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const f = b.dataset.focus && el.querySelector(b.dataset.focus);
    if (f) f.focus({ preventScroll: true });
    return;
  }

  // 物件の一覧での操作
  if (act === 'new') {
    const input = app.querySelector('[data-newname]');
    const name = S.cleanName(input.value);
    if (!name) { say('物件の名前を書いてください。'); input.focus(); return; }
    if (book.items.some(it => it.name === name)) { say('同じ名前の物件がすでにあります。別の名前にしてください。'); input.focus(); return; }
    if (book.items.length >= S.MAX_ITEMS) return;
    const it = S.normalizeItem({ name, type: b.dataset.type });
    it.updated = new Date().toISOString();
    book.items.push(it);
    select(it.id);
    go('#/q/' + encodeURIComponent(buildSequence(state, D)[0].key));
    return;
  }
  if (act === 'rename') { editing = b.dataset.id; showHome(homeType()); app.querySelector('[data-rename]')?.select(); return; }
  if (act === 'rename-cancel') { editing = null; showHome(homeType()); return; }
  if (act === 'rename-ok') {
    const input = app.querySelector('[data-rename]');
    const it = book.items.find(x => x.id === b.dataset.id);
    const name = S.cleanName(input.value);
    if (!it) return;
    if (!name) { say('物件の名前を書いてください。'); input.focus(); return; }
    if (book.items.some(x => x.id !== it.id && x.name === name)) { say('同じ名前の物件がすでにあります。別の名前にしてください。'); input.focus(); return; }
    it.name = name; editing = null; save(false); showHome(homeType());
    say(`名前を「${name}」に変えました。`);
    return;
  }
  if (act === 'delete') {
    const it = book.items.find(x => x.id === b.dataset.id);
    if (!it) return;
    if (!confirm(`「${it.name}」を一覧から消しますか？\nこの物件の答えもすべて消えて、戻せません。\n（あとで使うかもしれないときは、先に結果の画面で「JSONで保存」してください）`)) return;
    book.items = book.items.filter(x => x !== it);
    if (book.cur === it.id) { book.cur = null; state = null; }
    editing = null; save(false); showHome(homeType());
    say(`「${it.name}」を消しました。`);
    return;
  }
  if (b.dataset.id && !select(b.dataset.id)) return;
  if (!state) { go(homeHash()); return; }

  if (act === 'resume') { const seq = buildSequence(state, D); const p = seq.find(s => s.key === state.pos) || seq.find(s => !getAns(s)) || seq[0]; go('#/q/' + encodeURIComponent(p.key)); return; }
  if (act === 'result') { go('#/result'); return; }
  if (act === 'fix') {
    const key = b.dataset.key;
    fixing = { keys: new Set(buildSequence(state, D).map(s => s.key)), seen: new Set() };
    go('#/q/' + encodeURIComponent(key));
    return;
  }
  if (act === 'print') { window.print(); return; }
  if (act === 'savejson') { S.download(`確認帖_${S.fileSafe(state.name)}_${today()}.json`, S.serialize(state), 'application/json'); return; }
  if (act === 'csv') { S.download(`確認帖_${S.fileSafe(state.name)}_${today()}.csv`, toCSV(evaluate(state, D), state, D), 'text/csv'); return; }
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
    go(i > 0 ? '#/q/' + encodeURIComponent(seq[i - 1].key) : homeHash());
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

// 名前の欄で Enter を押したら、となりのボタンと同じにする
function onKey(e) {
  if (e.key !== 'Enter' || e.isComposing) return;
  const el = e.target;
  if (el.dataset.newname !== undefined) { e.preventDefault(); app.querySelector('[data-act="new"]')?.click(); }
  else if (el.dataset.rename) { e.preventDefault(); app.querySelector('[data-act="rename-ok"]')?.click(); }
}

// 読み込んだファイルは、新しい物件として一覧に足す（今ある物件は消さない）
async function onChange(e) {
  const el = e.target;
  if (el.dataset.act !== 'import' || !el.files?.[0]) return;
  const file = el.files[0];
  el.value = '';
  const msg = app.querySelector('[data-importmsg]');
  if (msg) msg.textContent = '';
  try {
    if (book.items.length >= S.MAX_ITEMS) throw new Error(`登録できるのは${S.MAX_ITEMS}件までです。使わない物件を消してから読み込んでください。`);
    const it = S.parseImport(await file.text(), file.name.replace(/\.json$/i, ''));
    it.name = S.uniqueName(it.name, book.items);
    it.updated = new Date().toISOString();
    book.items.push(it);
    select(it.id);
    go('#/result');
  } catch (err) { if (msg) msg.textContent = err.message; }
}

// ---------- 結果の画面 ----------
// 出典との自動照合日：data/laws.json の verified（tools/check-links.mjs が原文と機械で照らし合わせた日）を出典ごとにそのまま出す。
// 開いた日などで埋めない。記録がなければ「照合日未記録」
const ymd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? `${m[1]}年${Number(m[2])}月${Number(m[3])}日` : ''; };
function lawList(laws) {
  return `<ul class="laws">${laws.map(l => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>：${esc(l.about)}（${ymd(l.verified) ? '出典との自動照合日 ' + esc(ymd(l.verified)) : '照合日未記録'}）</li>`).join('')}</ul>`;
}

// 民泊・旅館業：7つの決まりごとの確かめ状況（食い違いなし・要確認・未確認・対象外）
function statusHTML(rows) {
  const L = D.rules.statusLegend;
  return `
  <section class="card" id="status">
    <h2>決まりごとの確かめ状況</h2>
    <p class="note">ここまでの答えで確かめられた範囲の状況です。法律に合っているかどうかを決めるものではありません。</p>
    <div class="tablewrap"><table class="status">
      <thead><tr><th scope="col">決まり</th><th scope="col">状況</th><th scope="col">わかったこと・次にすること</th></tr></thead>
      <tbody>${rows.map(x => `<tr><th scope="row">${esc(x.title)}<span class="law">${esc(x.law)}</span></th><td><span class="st st-${esc(x.s)}">${esc(L[x.s].label)}</span></td><td>${esc(x.text)}</td></tr>`).join('')}</tbody>
    </table></div>
    <ul class="legend">${['ok', 'chk', 'unk', 'na'].map(k => `<li><span class="st st-${k}">${esc(L[k].label)}</span>${esc(L[k].about)}</li>`).join('')}</ul>
  </section>`;
}

// 建築計画概要書をネットで見られる・申し込める自治体（data/etsuran.json）。所在地が一覧にあればその自治体を出す。一覧は開くと見える（印刷しない）
const KB = { A: '地図で見る', B: '登録して見る', C: 'ネットで申し込む' };
const KLINK = { A: '地図を開く', B: '見るページを開く', C: '申し込みのページを開く' };
const VIA = {
  ken: p => `この市の建築確認は、${p.pref}が担当しています。`,
  town: p => `町や村の建築確認は、多くを${p.pref}が担当しています。この建物が対象になるかは、説明のページで確かめてください。`
};
function placeHTML(p, via) {
  const E = SH.etsuran;
  const sub = [
    via && VIA[via] ? VIA[via](p) : '',
    p.area ? p.area + (p.ken_tanto_cities?.length ? `（担当する市：${p.ken_tanto_cities.join('・')}。町村は調べていません）` : '') : '',
    p.tag ? `${p.tag}：${E.tags[p.tag] || ''}` : ''
  ].filter(Boolean);
  const links = [p.system_url && `<a href="${esc(p.system_url)}" target="_blank" rel="noopener">${KLINK[p.kind]}</a>`, p.info_url && `<a href="${esc(p.info_url)}" target="_blank" rel="noopener">説明のページ</a>`].filter(Boolean);
  return `<li><b>${esc(via && p.name !== p.pref ? `${p.name}（${p.pref}）` : p.name)}</b> <span class="kb">${esc(KB[p.kind])}</span>
    ${sub.map(s => `<br><span class="where">${esc(s)}</span>`).join('')}
    <br><span class="pn">${esc(p.note)}</span>
    <br>${links.join('　')} <span class="where">（確かめた日 ${esc(ymd(p.checked))}）</span></li>`;
}
function etsuranHTML(r) {
  const E = SH.etsuran;
  if (!E || !Array.isArray(E.places) || !E.places.length) return '';
  const byCode = Object.fromEntries(E.places.map(p => [p.code, p]));
  const hits = (r.etsuran || []).filter(h => byCode[h.code]);
  const prefs = [...new Set(E.places.map(p => p.pref))];
  const head = hits.length
    ? `<p class="lbl">この地域は、インターネットでも見たり申し込んだりできます</p><ul class="docs sites">${hits.map(h => placeHTML(byCode[h.code], h.via)).join('')}</ul>`
    : `<p class="lbl">インターネットで見られる地域もあります</p>
       <p class="where">${r.addr !== ADDR_SLOT ? '所在地から、下の一覧の自治体を見つけられませんでした。下の一覧で探してください。' : '所在地を書くと、下の一覧にある地域かどうかをここに出します。'}<b>一覧に載っていない自治体では、窓口で見ます。</b></p>`;
  return `<div class="etsuran">
    ${head}
    <p class="lbl">使うときに気をつけること</p>
    <ul class="notes">${(E.cautions || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>
    <details class="basis noprint"><summary>インターネットで見られる・申し込める自治体の一覧（${E.places.length}）</summary>
      <p>${esc(E.about)}</p>
      <ul class="legend">${['A', 'B', 'C'].map(k => `<li><span class="kb">${KB[k]}</span>${esc(E.kinds[k])}</li>`).join('')}</ul>
      <p class="note">${esc(E.area_note)}</p>
      ${prefs.map(pf => `<h4>${esc(pf)}</h4><ul class="docs sites">${E.places.filter(p => p.pref === pf).map(p => placeHTML(p)).join('')}</ul>`).join('')}
      <p class="note">調べた日 ${esc(ymd(E.checked))}。仕組みや見られる期間は変わることがあります。使う前に、それぞれの説明のページを確かめてください。<b>一覧に載っていない自治体では、窓口で見ます。</b></p>
    </details>
  </div>`;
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
    <p class="pname-line">物件：<b>${esc(state.name)}</b></p>
    ${r.first ? `<div class="first"><p class="first-h">まずすること</p><p class="first-t">${esc(r.first.text)}</p><button type="button" class="linkish noprint" data-act="jump" data-to="${esc(r.first.to)}">くわしくは下へ ▾</button></div>` : ''}
    <p>${esc(r.place)}の土地と建物について、答えをもとに整理しました。</p>
    <p class="note">この結果は、役所などに聞くときの控えです。違法かどうかを決めるものではないので、SNS などに載せないでください。</p>
    <div class="tiles">
      <div><b>${r.counts.asks}</b><span>聞くこと（件）</span></div>
      <div><b>${r.counts.docs}</b><span>見る資料（件）</span></div>
      <div><b>${r.counts.depts}</b><span>聞く先（か所）</span></div>
      <div><b>${r.done.length}</b><span>確かめ済み（件）</span></div>
    </div>
    <div class="btns noprint">
      <button class="primary" data-act="print">印刷する（A4）</button>
      <button data-act="savejson">JSONで保存</button>
      <label class="button">JSONを読み込む<input type="file" accept=".json,application/json" data-act="import" class="visually-hidden"></label>
      <button data-act="csv">CSVで書き出す</button>
      <button class="quiet" data-act="resume">答えを直す</button>
      <button class="quiet" data-act="home">物件の一覧へ</button>
    </div>
  </section>
  ${r.status ? statusHTML(r.status) : ''}
  <section class="card">
    <h2>担当課ごとのまとめ</h2>
    <p class="note">${esc(D.departments.note)}</p>
    <p class="todokeru noprint">窓口の探し方や、電話・メールのしかたは、姉妹サイト<a href="${TODOKERU}" target="_blank" rel="noopener">「声を届ける」</a>で調べられます（別のサイトが開きます）。</p>
    ${r.depts.map(d => `
    <article class="dept" id="dept-${esc(d.id)}">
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

  <section class="card" id="scripts">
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
    ${r.docs.length ? `<ol class="docs">${r.docs.map(x => `<li id="doc-${esc(x.id)}"><b>${esc(x.name)}</b><br><span class="where">どこで：${esc(x.where)}</span><br>${x.lines ? `<ul class="look">${x.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}${esc(x.how)}${x.url ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">サイトを開く</a>` : ''}${x.basis.length ? `<details class="basis"><summary>根拠</summary>${lawList(x.basis)}</details>` : ''}${x.id === 'gaiyosho' ? etsuranHTML(r) : ''}</li>`).join('')}</ol>` : '<p>いまの答えでは、新しく見る資料はありません。</p>'}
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

  ${r.sheets ? `<section class="card">
    <details class="karte"><summary>施設カルテに書き写すための表（印刷にも入ります）</summary>
      <h3>土地・区域（土地ごと）</h3>
      ${r.sheets.lands.length ? r.sheets.lands.map(s => sheet(s.title, s.rows)).join('') : '<p>土地の登記簿の答えはありません。</p>'}
      <h3>建物・使い方（建物ごと）</h3>
      ${r.sheets.bldgs.length ? r.sheets.bldgs.map(s => sheet(s.title, s.rows)).join('') : '<p>建物の登記簿の答えはありません。</p>'}
      <h3>記録の照らし合わせ</h3>
      ${r.sheets.check.map(s => sheet(s.title, s.rows)).join('')}
    </details>
  </section>` : ''}

  <section class="card noprint">
    <details><summary>答えの一覧（直したい答えを選べます）</summary>
      <table class="answers"><tbody>${seq.map(s => { const q = qmap[s.q]; return `<tr><td>${esc(entName(s))}</td><td>${esc(q.text)}</td><td>${esc(answerText(q, getAns(s)))}</td><td><button type="button" class="linkish" data-act="fix" data-key="${esc(s.key)}">直す</button></td></tr>`; }).join('')}</tbody></table>
    </details>
  </section>`;
}

init();
