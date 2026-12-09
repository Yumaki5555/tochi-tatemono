// 第1版のテスト（設計メモ第11節）。使い方：node tests/run-tests.mjs
// tests/private/real-cases.json があれば、本物の登記簿から作った答えでも確かめる（公開しないフォルダ）。
import { readFileSync, existsSync } from 'node:fs';
import { evaluate, buildSequence, activeState, parseDate, makeScripts, toCSV, lawRef, maxQuestions, ADDR_SLOT, findEtsuran } from '../js/rules.js';
import { serialize, parseImport, normalizeBook, fromOld, uniqueName, cleanName, MAX_ITEMS, MAX_NAME } from '../js/storage.js';

const root = new URL('../', import.meta.url);
const J = p => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const data = { questions: J('data/questions.json'), rules: J('data/rules.json'), laws: J('data/laws.json'), departments: J('data/departments.json'), documents: J('data/documents.json') };

let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) pass++; else { fail++; console.log('NG', name); } };
const clone = x => JSON.parse(JSON.stringify(x));

// ---- ふつうの答え（ここから少しずつ変えてテストする） ----
const base = () => ({
  answers: { P01: { v: 'both' }, P02: { addr: 'みどり市さくら町一丁目2番3号' }, B09: { v: 'no' }, T01: { v: 'shigaika' },
    U01: { v: 'yes', src: '施設のサイトの案内', srcDate: '2024年5月1日' }, U02: { v: 'date', date: '令和3年' }, D01: { v: 'notyet' } },
  lands: [{ L00: { label: '敷地', chiban: '123番4' }, L01: { v: 'takuchi' }, L02: { v: 'none' }, L03: { v: 'no' }, L04: { area: '300' }, L05: { v: 'unk' }, L06: { v: 'no' } }],
  bldgs: [{ B00: { label: '本館', kaoku: '123番4' }, B02: { v: 'kyotaku' }, B03: { v: 'none' }, B04: { v: 'same', floors: '2' }, B05: { v: 'val', areas: ['90', '90'] },
    B06: { v: 'date', date: '平成5年' }, B07: { v: 'no' }, B08: { v: 'no' }, B10: { v: 'unk' }, B11: { v: 'same' }, BX: { v: 'no' } }]
});
const merge = (s, f) => { const x = clone(s); f(x); return x; };
const topicOf = (r, id) => r.depts.flatMap(d => d.topics).find(t => t.id === id);
const pts = (r, id) => (topicOf(r, id)?.points || []).join('\n');
const all = r => JSON.stringify(r) + JSON.stringify(makeScripts(r));

// ---- どの結果にも当てはまる決まり ----
function common(r, name, st, D = data) {
  const text = all(r);
  ok(!/違法|合法|危険|違反/.test(text), `${name}：使わない言葉が出ていない`);
  ok(!/undefined|NaN|null|\{[A-Za-z]/.test(text.replace(/"(verified|url|basis|sheets|status)":null/g, '')), `${name}：うめこみ残りがない`);
  const topics = r.depts.flatMap(d => d.topics);
  ok(topics.length === new Set(topics.map(t => t.id)).size, `${name}：同じ質問（話題）が重ならない`);
  ok(r.depts.length === new Set(r.depts.map(d => d.id)).size, `${name}：同じ課が重ならない`);
  for (const t of topics) {
    ok(t.laws.length > 0 && t.laws.every(l => l.verified), `${name}：${t.title} に照合済みの根拠がある`);
    ok(t.points.length === new Set(t.points).size, `${name}：${t.title} の中で同じ点が重ならない`);
  }
  ok(!!topicOf(r, 'shobo'), `${name}：消防の基本の確認事項が出る`);
  // 聞くこと＝各窓口に出した質問の合計（電話・メールで重ねて数えない）、聞く先＝質問のある窓口の数
  ok(r.counts.asks === topics.reduce((a, t) => a + t.points.length, 0) && r.counts.depts === r.depts.length && r.depts.every(d => d.topics.some(t => t.points.length)) && r.counts.docs === r.docs.length, `${name}：件数が中身と合う`);
  ok(topics.every(t => t.says.length === t.points.length), `${name}：電話用の言い方が聞くことと同じ数`);
  const scripts = makeScripts(r);
  ok(scripts.every(s => { const d = r.depts.find(x => x.id === s.dept); const says = d.topics.flatMap(t => t.says); return says.every(x => s.phone.includes(x)) && s.phone.includes(`次の${says.length}点`); }), `${name}：電話の台本に、聞くことが話し言葉で全部入る`);
  // 表（施設カルテ）は空いた欄を「未確認」と書くので除き、文の中には「未確認」を出さない
  const { sheets, ...rest } = r;
  const unk = (JSON.stringify(rest) + JSON.stringify(scripts)).match(/[^"]{0,30}未確認[^"]{0,30}/);
  ok(!unk, `${name}：文の中に「未確認」を書かない ${unk ? unk[0] : ''}`);
  const strs = []; JSON.stringify([r, scripts], (k, v) => { if (typeof v === 'string') strs.push(v); return v; });
  ok(!strs.some(x => /\[\[|\]\]/.test(x)), `${name}：[[ ]] が残らない`);
  const addr = ((st.answers || {}).P02?.addr || '').trim();
  ok(addr ? !all(r).includes(ADDR_SLOT) : scripts.every(s => s.phone.includes(ADDR_SLOT) && s.email.includes(ADDR_SLOT)), `${name}：所在地が空なら、問い合わせ文に言い換える場所を示す`);
  ok(!r.first || ['scripts', ...r.depts.map(d => 'dept-' + d.id), ...r.docs.map(d => 'doc-' + d.id)].includes(r.first.to), `${name}：まずすることは結果に出している項目から選ぶ`);
  const A = activeState(st, D).answers;
  ok(!(r.first?.to === 'doc-toshizu' && A.T01 && A.T01.v !== 'unk') && !(r.first?.to === 'doc-gaiyosho' && ['rec', 'norec'].includes(A.D01?.v)) && !(r.first?.to === 'doc-kaihatsu_toroku' && ['rec', 'norec'].includes(A.D02?.v)), `${name}：確かめ済みの作業を勧めない`);
  ok(r.docs.every(d => d.where && d.how), `${name}：資料に「どこで・どうやって」がある`);
  // 確かめ済み：件数は一覧の数そのもの。登記上の地目・種類は、わかっているときだけ1回載る
  ok(r.counts.done === r.done.length && r.done.every(Boolean) && new Set(r.done).size === r.done.length, `${name}：確かめ済みの件数が一覧と合う`);
  const act = activeState(st, D);
  const KNOWN_B02 = ['kyotaku', 'kyodo', 'jimusho', 'soko', 'shukai', 'shukyo'];
  act.bldgs.forEach((b, n) => {
    const want = KNOWN_B02.includes(b.B02?.v) || (b.B02?.v === 'other' && !!String(b.B02.text || '').trim());
    const got = r.done.filter(x => new RegExp(`^建物${n + 1}(（[^）]*）)?の登記上の種類：`).test(x)).length;
    ok(got === (want ? 1 : 0), `${name}：建物${n + 1}の種類が、わかるときだけ確かめ済みに1回載る`);
  });
  act.lands.forEach((l, n) => {
    const got = r.done.filter(x => new RegExp(`^土地${n + 1}(（[^）]*）)?の登記上の地目：`).test(x)).length;
    ok(got === (['takuchi', 'nouchi', 'sanrin'].includes(l.L01?.v) ? 1 : 0), `${name}：土地${n + 1}の地目が、わかるときだけ確かめ済みに1回載る`);
  });
  // 建築の担当課：記録（確認時の用途を含む）と今の使い方は、建物ごとに1回だけ聞く。宛先が県のこともあるので「市」と呼ばない
  const kpts = r.depts.filter(d => d.id === 'kenchiku').flatMap(d => d.topics.flatMap(t => t.points));
  const keyOf = p => (p.match(/^建物(\d+)/) || [, 'x'])[1];
  for (const [re, what] of [[/確認時の主な用途と、確認済証/, '記録と確認時の用途'], [/どう扱われるか|どの用途として扱うか|同じ用途として扱えるか/, '今の使い方の扱い'], [/把握/, '今の使い方の把握']]) {
    const c = {}; kpts.filter(p => re.test(p)).forEach(p => { c[keyOf(p)] = (c[keyOf(p)] || 0) + 1; });
    ok(Object.values(c).every(v => v === 1), `${name}：建築の担当課に「${what}」を建物ごとに1回だけ聞く`);
  }
  ok(!scripts.filter(s => s.dept === 'kenchiku').some(s => /市(では|として|の記録)/.test(s.phone + s.email + s.list)), `${name}：建築の担当課を「市」と呼ばない`);
  const csv = toCSV(r, st, D);
  ok(csv.split('\r\n').length > 3, `${name}：CSVを書き出せる`);
}
const run = (name, st, checks, D = data) => { const r = evaluate(st, D); common(r, name, st, D); checks(r); return r; };

// ---- データのつながりの確認 ----
const walk = (c, f) => { if (!c || typeof c !== 'object') return; if (c.q) f(c); for (const k of ['all', 'any', 'none']) (c[k] || []).forEach(x => walk(x, f)); };
function checkData(data, tag) {
const Q = Object.fromEntries(data.questions.questions.map(q => [q.id, q]));
const ok2 = (c, n) => ok(c, tag + n);
const okq = (rule, c) => {
  const q = Q[c.q];
  ok2(!!q, `決まり ${rule}：質問 ${c.q} がある`);
  if (!q) return;
  const vals = c.f ? (q.fields.find(f => f.k === c.f)?.options || []).map(o => o.v) : [...(q.options || []).map(o => o.v), 'unk', 'date', 'val'];
  ok2(c.in.every(v => vals.includes(v)), `決まり ${rule}：${c.q} の選択肢 ${c.in} がある`);
};
for (const x of data.rules.first || []) walk(x.when, c => okq('first', c));
for (const row of data.rules.status || []) for (const x of row.cases) walk(x.when, c => okq('status ' + row.id, c));
if (data.rules.look) walk(data.rules.look.when, c => okq('look', c));
for (const rule of data.rules.rules) {
  walk(rule.when, c => {
    okq(rule.id, c);
  });
  for (const p of [...(rule.points || []), ...(rule.facts || []), ...(rule.notes || [])]) ok2(!!data.rules.topics[p.topic], `決まり ${rule.id}：話題 ${p.topic} がある`);
  for (const d of rule.docs || []) ok2(!!data.documents.docs[d], `決まり ${rule.id}：資料 ${d} がある`);
  for (const l of (rule.points || []).flatMap(p => p.laws || [])) ok2(lawRef(l, data)?.verified, `決まり ${rule.id}：根拠 ${l} が照合済み`);
}
for (const [id, t] of Object.entries(data.rules.topics)) {
  ok2(!!data.departments.depts[t.dept], `話題 ${id}：課がある`);
  ok2(t.laws.every(l => lawRef(l, data)?.verified), `話題 ${id}：根拠がすべて照合済み`);
}
for (const q of data.questions.questions) walk(q.show, c => ok2(!!Q[c.q], `質問 ${q.id}：条件の質問 ${c.q} がある`));
ok2(data.questions.questions.every(q => !/違法|合法|危険|違反/.test(JSON.stringify(q))), '質問に使わない言葉がない');
ok2(!/違法|合法|危険|違反/.test(JSON.stringify(data.rules)), '決まりに使わない言葉がない');
const html = existsSync(new URL('index.html', root)) ? readFileSync(new URL('index.html', root), 'utf8') : (console.log('（index.html がまだありません）'), '');
for (const q of data.questions.questions) if (q.sample) {
  ok2(html.includes(`<template id="tpl-${q.sample.doc}">`), `見本の登記簿 tpl-${q.sample.doc} がある（${q.id}）`);
  const tpl = html.slice(html.indexOf(`<template id="tpl-${q.sample.doc}">`)).split('</template>')[0];
  for (const k of q.sample.keys) ok2(tpl.includes(`data-k="${k}"`), `見本の登記簿に欄 ${k} がある（${q.id}）`);
}
}
checkData(data, '');
ok(data.questions.questions.length >= 20 && data.questions.questions.length <= 32, `質問の数がおよそ25問（${data.questions.questions.length}）`);

// ---- 日付 ----
ok(parseDate('昭和45年')?.iso === '1970', '日付：昭和45年');
ok(parseDate('平成元年1月8日')?.iso === '1989-01-08', '日付：平成元年');
ok(parseDate('R2.3.1')?.iso === '2020-03-01', '日付：R2.3.1');
ok(parseDate('２０１９年６月２５日')?.iso === '2019-06-25', '日付：全角の西暦');
ok(parseDate('令和元年5月')?.iso === '2019-05', '日付：令和元年5月');
ok(parseDate('2019/6/25')?.iso === '2019-06-25', '日付：スラッシュ');
ok(parseDate('きのう') === null && parseDate('2019年13月') === null, '日付：読めないものは読まない');

// ---- 設計メモ第11節のテスト ----
run('畑→宅地', merge(base(), s => { s.lands[0].L02 = { v: 'nouchi', date: '平成10年4月1日' }; }), r => {
  ok(/昔の地目が「田・畑」で、平成10年4月1日（1998年）に地目が変わった/.test(pts(r, 'nochi')), '畑→宅地：農業委員会に農地転用の記録を聞く');
  ok(topicOf(r, 'nochi').laws.some(l => l.label === '農地法 第4条') && topicOf(r, 'nochi').laws.some(l => l.label === '農地法 第5条'), '畑→宅地：農地法4条・5条が根拠');
  ok(r.timeline.some(t => /地目が「田・畑」から「宅地」に変わる/.test(t.text)), '畑→宅地：時系列に出る');
});
run('今も畑で建物あり', merge(base(), s => { s.lands[0].L01 = { v: 'nouchi' }; }), r => {
  ok(/今の地目が「田・畑」です/.test(pts(r, 'nochi')), '今も畑：農地転用の記録を聞く');
  ok(topicOf(r, 'nochi').notes.some(n => /別の決まり/.test(n)), '今も畑：地目と農地は別と書く');
});
run('山林', merge(base(), s => { s.lands[0].L01 = { v: 'sanrin' }; }), r => {
  ok(/山林/.test(pts(r, 'shinrin')) && topicOf(r, 'shinrin').laws.length === 2, '山林：森林の担当に聞く（森林法2つ）');
});
run('昔は山林', merge(base(), s => { s.lands[0].L02 = { v: 'sanrin', date: '昭和60年' }; }), r => {
  ok(/昔の地目が「山林」/.test(pts(r, 'shinrin')), '昔は山林：森林の担当に聞く');
});
run('市街化調整区域内の新築', merge(base(), s => { s.answers.T01 = { v: 'chosei' }; s.answers.T02 = { v: 'date', date: '昭和45年8月25日' }; s.bldgs[0].B06 = { v: 'date', date: '平成20年' }; s.answers.D02 = { v: 'notyet' }; }), r => {
  ok(/より後なので、建てたときの開発許可・建築の許可/.test(pts(r, 'kaihatsu')), '調整区域の新築：許可の記録を聞く');
  ok(/編入/.test(pts(r, 'toshi_kuiki')), '調整区域：区域に入った日（途中編入）を確かめる');
  ok(/第43条の許可の記録/.test(topicOf(r, 'kaihatsu').close), '調整区域：第43条の記録は別に聞く');
  ok(r.docs.some(d => d.id === 'kaihatsu_toroku'), '調整区域：開発登録簿を見る');
});
run('線引き前の居宅をあとから礼拝に使用', merge(base(), s => { s.answers.T01 = { v: 'chosei' }; s.answers.T02 = { v: 'date', date: '昭和45年' }; s.bldgs[0].B06 = { v: 'date', date: '昭和40年' }; }), r => {
  ok(/より前からある建物を、あとから礼拝に使う場合の第43条の扱い/.test(pts(r, 'kaihatsu')), '線引き前：第43条の扱いを聞く');
  ok(!/より後なので/.test(pts(r, 'kaihatsu')), '線引き前：「後に新築」は出ない');
  ok(/日付の前後だけでは決まりません/.test(topicOf(r, 'kaihatsu').notes.join()), '線引き前：日付だけで判断しないと書く');
});
const area = a => merge(base(), s => { s.bldgs[0].B05 = { v: 'val', areas: a }; });
run('居宅→礼拝 180㎡', area(['100', '80']), r => {
  ok(/180㎡です。用途の変更の確認申請が要らない規模であっても/.test(pts(r, 'kenchiku_youto')) && !/200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')), '180㎡：要らなくても基準に合うか聞く');
});
run('居宅→礼拝 200㎡ちょうど', area(['120', '80']), r => {
  ok(/200㎡です。用途の変更の確認申請が要らない規模であっても/.test(pts(r, 'kenchiku_youto')) && !/200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')), '200㎡ちょうど：「超え」にしない');
});
run('居宅→礼拝 250㎡', area(['150', '100']), r => {
  ok(/250㎡です。礼拝に使う部分の床面積が200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')), '250㎡：確認申請が必要だったか聞く');
  ok(topicOf(r, 'kenchiku_youto').laws.some(l => l.label === '建築基準法 第87条'), '250㎡：建築基準法87条が根拠');
});
run('居宅→礼拝 180㎡・調整区域', merge(area(['100', '80']), s => { s.answers.T01 = { v: 'chosei' }; s.answers.T02 = { v: 'unk' }; }), r => {
  ok(/都市計画法の許可が別に要る/.test(topicOf(r, 'kenchiku_youto').notes.join()), '200㎡以下・調整区域：都市計画法の許可は別と書く');
});
const old = (date, a) => merge(base(), s => { s.answers.U02 = date ? { v: 'date', date } : { v: 'unk' }; s.bldgs[0].B05 = { v: 'val', areas: a }; });
run('2019年より前に150㎡で用途変更', old('平成30年', ['150']), r => {
  ok(/時期は平成30年（2018年）です。2019年6月25日より前から使っているなら、当時は、用途の変更で確認申請が必要になる規模が「100㎡を超えるもの」/.test(pts(r, 'kenchiku_youto')), '2019年前150㎡：当時の基準を聞く');
  ok(topicOf(r, 'kenchiku_youto').laws.some(l => l.id === 'mlit_h30'), '2019年前150㎡：国土交通省の案内が根拠');
});
run('2019年より後に150㎡', old('令和2年', ['150']), r => ok(!/100㎡を超えるもの/.test(pts(r, 'kenchiku_youto')), '2019年後：当時の基準は聞かない'));
run('2019年（年だけ）に150㎡', old('2019年', ['150']), r => ok(/100㎡を超えるもの/.test(pts(r, 'kenchiku_youto')), '2019年だけ：前後が決まらないので聞く'));
run('使い始めがわからない150㎡', old(null, ['150']), r => ok(/100㎡を超えるもの/.test(pts(r, 'kenchiku_youto')), '時期不明：当時の基準も聞く'));
run('2019年より前に90㎡', old('平成30年', ['90']), r => ok(!/100㎡を超えるもの/.test(pts(r, 'kenchiku_youto')), '100㎡以下：当時の基準は聞かない'));
run('登記上は礼拝堂', merge(base(), s => { s.bldgs[0].B02 = { v: 'shukyo', text: '礼拝堂' }; }), r => {
  ok(/登記の種類は「礼拝堂」です。.*建築確認・完了検査の記録があるか/.test(pts(r, 'kenchiku_kiroku')) && /登記の種類は建築の手続きとは別の分類/.test(topicOf(r, 'kenchiku_kiroku').notes.join()), '礼拝堂：記録で確かめる');
  ok(/礼拝に使う今の使い方は、建築上どう扱われるか/.test(pts(r, 'kenchiku_kiroku')) && !/主な用途は何/.test(all(r)), '礼拝堂：今の使い方の扱いを聞き、確認時の用途は記録の質問でだけ聞く');
  ok(!topicOf(r, 'kenchiku_youto'), '礼拝堂：用途変更の話題にはしない');
  ok(!r.done.some(d => /建築|手続き/.test(d)), '礼拝堂：「手続き済み」にしない');
});
run('登記は平家・見た目は2階建て', merge(base(), s => { s.bldgs[0].B04 = { v: 'diff', floors: '1' }; s.bldgs[0].B05 = { v: 'val', areas: ['80'] }; }), r => {
  ok(/登記では「平家（1階）」ですが/.test(pts(r, 'kenchiku_zochiku')), '平家・2階：建築の記録を聞く');
  ok(/変更の登記が出ているか/.test(pts(r, 'moj_tatemono')), '平家・2階：法務局に変更の登記を聞く');
  ok(r.docs.some(d => d.id === 'zumen'), '平家・2階：建物図面を見る');
});
run('別棟の登記が見つからない', merge(base(), s => { s.answers.B09 = { v: 'yes' }; }), r => {
  ok(/別の家屋番号や附属建物として登記されていないか/.test(pts(r, 'moj_tatemono')), '別棟：法務局に聞く');
  ok(topicOf(r, 'kenchiku_zochiku').laws.some(l => l.id === 'mlit_container'), '別棟：コンテナの通知が根拠');
});
run('建物の登記が見つからない（土地だけ）', merge(base(), s => { s.answers.P01 = { v: 'land' }; s.answers.B01 = { v: 'nf' }; }), r => {
  ok(/登記が見つからないことと、登記されていないこと、建築の手続きがされていないことは、それぞれ別/.test(topicOf(r, 'moj_tatemono').notes.join()), '登記なし：別のことと書く');
  ok(!r.depts.some(d => d.topics.some(t => /建物1/.test(t.points.join()))), '登記なし：建物ごとの質問は出ない');
});
run('土地と建物の持ち主が違う', merge(base(), s => { s.bldgs[0].B11 = { v: 'diff' }; }), r => {
  ok(r.memo.some(m => /持ち主の名前がちがいます/.test(m)), '持ち主違い：記録に残す');
  ok(!r.depts.some(d => d.topics.some(t => /持ち主/.test(t.points.join()))), '持ち主違い：聞くことにはしない');
});
run('役所に記録がない', merge(base(), s => { s.answers.T01 = { v: 'chosei' }; s.answers.T02 = { v: 'date', date: '昭和45年' }; s.answers.D01 = { v: 'norec' }; s.answers.D02 = { v: 'norec' }; }), r => {
  ok(/記録がない理由/.test(pts(r, 'kenchiku_kiroku')), '記録なし：建築の記録がない理由を聞く');
  ok(/第43条の建築の許可の記録が別にあるか/.test(pts(r, 'kaihatsu')), '記録なし：第43条の記録を別に聞く');
  ok(!/開発登録簿に、この土地の開発許可の記録があるか/.test(pts(r, 'kaihatsu')), '記録なし：見た後は「記録があるか」を重ねない');
});
run('記録を見た', merge(base(), s => { s.answers.T01 = { v: 'chosei' }; s.answers.T02 = { v: 'date', date: '昭和45年' }; s.answers.D01 = { v: 'rec', yoto: '一戸建ての住宅', date: '平成4年', kensa: 'unk' }; s.answers.D02 = { v: 'rec', yoto: '専用住宅', date: '平成4年' }; }), r => {
  ok(r.counts.done >= 3, '記録を見た：確かめ済みが数えられる');
  ok(/完了検査を受けたか/.test(pts(r, 'kenchiku_kiroku')), '記録を見た：検査済証がわからなければ聞く');
  ok(/予定していた建物の用途」に入るか/.test(pts(r, 'kaihatsu')), '記録を見た：予定建築物の用途との関係を聞く');
});

const unkAll = { answers: { P01: { v: 'both' }, B09: { v: 'unk' }, T01: { v: 'unk' }, U01: { v: 'unk' }, D01: { v: 'notyet' } },
  lands: [{ L01: { v: 'unk' }, L02: { v: 'unk' }, L03: { v: 'unk' }, L05: { v: 'unk' }, L06: { v: 'unk' } }],
  bldgs: [{ B02: { v: 'unk' }, B03: { v: 'unk' }, B04: { v: 'unk', floors: 'unk' }, B05: { v: 'unk' }, B06: { v: 'unk' }, B07: { v: 'unk' }, B08: { v: 'unk' }, B10: { v: 'unk' }, B11: { v: 'unk' }, BX: { v: 'no' } }] };
run('全部「わからない」', unkAll, r => {
  const look = r.docs.find(d => d.id === 'look');
  ok(r.docs[0] === look && look.lines.length === 2 && /^土地1：登記簿の表題部で、土地の地目・/.test(look.lines[0]) && /^建物1：登記簿の表題部で、建物の種類・/.test(look.lines[1]), '全部わからない：登記簿で見るところに、土地・建物ごとに見る欄をまとめる');
  ok(!r.depts.some(d => d.id === 'moj'), '全部わからない：登記簿の欄の読み取りは、法務局に聞くことに入れない');
  ok(!!topicOf(r, 'toshi_kuiki') && /どう把握しているか/.test(pts(r, 'kenchiku_kiroku')), '全部わからない：区域と使われ方を聞く');
  ok(/^建物1：建築確認・完了検査の記録/.test(pts(r, 'kenchiku_kiroku')), '全部わからない：わからない種類・新築日を「登記されています」と書かない');
  ok(r.first?.to === 'doc-look', '全部わからない：まずすることは、手元の登記簿で見るところ');
});

// ---- 固定資産税（2026-12-03）：登記と今の様子の食い違いを、固定資産税の担当課に伝えて確かめてもらう ----
run('固定資産税：居宅を礼拝に使用', base(), r => {
  const t = topicOf(r, 'zei');
  ok(!!t && /登記の種類は「居宅」ですが、公開の案内では礼拝に使われているようです/.test(pts(r, 'zei')), '居宅を礼拝に使用：住宅用地の特例の扱いを確かめてもらう');
  ok(['地方税法 第349条の3の2', '地方税法施行令 第52条の11', '地方税法 第348条', '地方税法 第22条'].every(x => t.laws.some(l => l.label === x)), '居宅を礼拝に使用：住宅用地・併用住宅・非課税・守秘の根拠');
  ok(t.notes.some(n => /決められません/.test(n)) && t.notes.some(n => /宗教法人ではない団体/.test(n)), '居宅を礼拝に使用：登記簿だけで決めないこと・非課税の条件を書く');
  const s = makeScripts(r).find(x => x.dept === 'zei');
  ok(/固定資産税の扱いで気づいたことをお伝えしたくて/.test(s.phone) && /うかがえないと承知/.test(s.phone) && !/写しの取り方/.test(s.phone), '居宅を礼拝に使用：電話の台本は税の窓口に合わせる');
  ok(r.depts.at(-1).id === 'zei', '居宅を礼拝に使用：固定資産税の担当課は最後に並ぶ');
});
run('固定資産税：共同住宅を礼拝に使用', merge(base(), s => { s.bldgs[0].B02 = { v: 'kyodo' }; }), r => {
  ok(/「共同住宅[^」]*」ですが/.test(pts(r, 'zei')), '共同住宅：住宅用地の扱いを確かめてもらう');
});
run('固定資産税：登記上は礼拝堂', merge(base(), s => { s.bldgs[0].B02 = { v: 'shukyo' }; }), r => {
  ok(!topicOf(r, 'zei'), '登記上は礼拝堂：登記と使い方が合うので、税の窓口は出さない');
});
run('固定資産税：居宅で礼拝の使用は確かめられない', merge(base(), s => { s.answers.U01 = { v: 'no' }; }), r => {
  ok(!topicOf(r, 'zei'), '礼拝の使用なし：税の窓口は出さない');
});
run('固定資産税：登記にない別棟', merge(base(), s => { s.answers.U01 = { v: 'unk' }; s.answers.B09 = { v: 'yes' }; }), r => {
  ok(/登記のない建物も、固定資産税では補充課税台帳に載せて/.test(pts(r, 'zei')) && topicOf(r, 'zei').laws.some(l => l.label === '地方税法 第343条'), '別棟：課税の台帳に載っているか確かめてもらう');
  ok(!/住宅用地/.test(pts(r, 'zei')), '別棟：礼拝の使用がわからないときは住宅用地を聞かない');
});
run('固定資産税：見た目の階数がちがう', merge(base(), s => { s.answers.U01 = { v: 'unk' }; s.bldgs[0].B04 = { v: 'diff', floors: '1' }; }), r => {
  ok(/見た目の階数が登記とちがって見えます/.test(pts(r, 'zei')), '階数：今の様子が家屋の扱いに入っているか確かめてもらう');
});
ok(lawRef('chiho_349_3_2', data).label === '地方税法 第349条の3の2' && lawRef('kenchiku_93_2', data).label === '建築基準法 第93条の2', '条の番号の表し方（第349条の3の2・第93条の2）');

// ---- 依頼の例（2026-12-02）：わかっている項目は残し、わからない欄だけ案内する ----
{
  const one = (b) => evaluate({ answers: { P01: { v: 'bldg' }, T01: { v: 'shigaika' }, U01: { v: 'no' }, D01: { v: 'notyet' }, B09: { v: 'no' } }, lands: [],
    bldgs: [{ B03: { v: 'none' }, B04: { v: 'same', floors: '2' }, B05: { v: 'val', areas: ['50', '50'] }, B07: { v: 'no' }, B08: { v: 'no' }, BX: { v: 'no' }, ...b }] }, data);
  const l1 = one({ B02: { v: 'unk' }, B06: { v: 'unk' } }).docs.find(d => d.id === 'look')?.lines;
  ok(l1?.[0] === '建物1：登記簿の表題部で、建物の種類と新築年月日を確認してください。', '例：種類も新築日も不明');
  const r2 = one({ B02: { v: 'shukai' }, B06: { v: 'unk' } });
  ok(r2.docs.find(d => d.id === 'look')?.lines[0] === '建物1：種類は「集会所」です。新築年月日は登記簿の表題部で確認してください。', '例：種類だけ判明');
  ok(!/未確認/.test(pts(r2, 'kenchiku_kiroku')) && /登記の種類は「集会所」です。建築確認/.test(pts(r2, 'kenchiku_kiroku')), '例：種類だけ判明：聞くことには種類だけ書く');
  // 2026-12-03 依頼：建物の登記簿だけ・集会所・新築日不明 → 確かめ済みに種類が1回、件数も1。わからないに直すと消えて1減る
  ok(r2.done.filter(x => x === '建物1の登記上の種類：集会所').length === 1 && r2.counts.done === r2.done.length && !r2.done.some(x => /新築/.test(x)), '例：種類だけ判明：確かめ済みに種類が1回載り、新築日は数えない');
  const r2u = one({ B02: { v: 'unk' }, B06: { v: 'unk' } });
  ok(!r2u.done.some(x => /登記上の種類/.test(x)) && r2u.counts.done === r2.counts.done - 1, '例：種類をわからないに直すと、確かめ済みから消えて1件減る');
  ok(!one({ B02: { v: 'other' }, B06: { v: 'unk' } }).done.some(x => /登記上の種類/.test(x)) && one({ B02: { v: 'other', text: '会館' }, B06: { v: 'unk' } }).done.includes('建物1の登記上の種類：会館'), '例：「ほかの種類」は書き写したときだけ確かめ済みに載せる');
  const ph = s => makeScripts(s).find(x => x.dept === 'kenchiku').phone;
  const r2q = evaluate({ answers: { P01: { v: 'bldg' }, T01: { v: 'shigaika' }, U01: { v: 'unk' }, D01: { v: 'notyet' }, B09: { v: 'no' } }, lands: [], bldgs: [{ B02: { v: 'shukai' }, B06: { v: 'unk' }, BX: { v: 'no' } }] }, data);
  ok(ph(r2q).includes('1．この建物の建築確認と完了検査の記録はありますか？あれば、確認時の主な用途と、確認済証・検査済証の番号と日付を教えてください。\n2．この建物の現在の使い方を、そちらではどのように把握していますか？建築上はどう扱われますか？\n') && ph(r2q).includes('次の2点'), '例：集会所・使い方不明：電話の台本は記録と今の使い方を1回ずつ聞く');
  const r3 = evaluate({ answers: { P01: { v: 'none' }, T01: { v: 'chosei' }, T02: { v: 'unk' }, U01: { v: 'unk' } }, lands: [], bldgs: [] }, data);
  ok(r3.first?.text === 'まず、施設の住所を手元に用意し、管轄の法務局に地番の調べ方を聞きましょう。', '例：登記簿なし：まず法務局に地番の調べ方を聞く');
  ok(makeScripts(r3).find(s => s.dept === 'toshi').phone.includes('この土地が市街化調整区域に入ったのは、いつですか？'), '例：電話の台本に具体的な質問が入る');
}

// ---- 質問の数（はじめの画面の「最大○問」） ----
{
  const full = { answers: { P01: { v: 'both' }, T01: { v: 'chosei' }, U01: { v: 'yes' } }, lands: [{}], bldgs: [{}] };
  ok(maxQuestions(data) === buildSequence(full, data).length && maxQuestions(data) === 27, `最大の質問数は、土地と建物が1つずつで27問（計算：${maxQuestions(data)}）`);
}

// ---- いろいろな答え（わからない・答えていないを混ぜて）でも、上の決まりが守られる ----
{
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const sample = f => f.type === 'select' ? pick(f.options).v : f.type === 'date' ? pick(['平成5年', '2021年3月', '昭和50年4月1日', '令和2年']) : f.type === 'number' ? '120' : 'テスト';
  const ansFor = q => {
    if (rnd() < 0.2) return undefined;
    if (q.type === 'date') return rnd() < 0.5 ? { v: 'unk' } : { v: 'date', date: sample(q.fields[0]) };
    if (q.type === 'areas') return rnd() < 0.5 ? { v: 'unk' } : { v: 'val', areas: [pick(['80', '150', '250']), '40'] };
    const a = q.options ? { v: pick(q.options).v } : {};
    for (const f of q.fields || []) if (rnd() < 0.6 || f.required) a[f.k] = sample(f);
    return a;
  };
  for (let k = 0; k < 300; k++) {
    const st = { answers: {}, lands: [{}, {}], bldgs: [{}, {}] };
    for (const q of data.questions.questions) {
      if (!q.each) { const a = ansFor(q); if (a) st.answers[q.id] = a; continue; }
      for (const e of q.each === 'land' ? st.lands : st.bldgs) { const a = ansFor(q); if (a) e[q.id] = a; }
    }
    const r = evaluate(st, data);
    const before = fail;
    common(r, `いろいろな答え${k + 1}`, st);
    if (fail > before) { console.log(JSON.stringify(st)); break; }
  }
}
run('全部「問題なし」', merge(base(), s => { s.answers.U01 = { v: 'no' }; }), r => {
  ok(r.depts.map(d => d.id).join() === 'kenchiku,shobo', '問題なし：建築の記録と消防だけ聞く');
  ok(!/問題なし|問題ありません|適合しています/.test(all(r)), '問題なし：問題なしとは書かない');
});
const multi = merge(base(), s => {
  s.lands[0].L06 = { v: 'more' };
  s.lands[1] = { L00: { label: '駐車場', chiban: '125番' }, L01: { v: 'nouchi' }, L02: { v: 'none' }, L03: { v: 'no' }, L05: { v: 'unk' }, L06: { v: 'no' } };
  s.bldgs[0].BX = { v: 'more' };
  s.bldgs[1] = { B00: { label: '別棟' }, B02: { v: 'soko' }, B03: { v: 'none' }, B04: { v: 'same', floors: '1' }, B05: { v: 'val', areas: ['30'] }, B06: { v: 'date', date: '令和元年' }, B07: { v: 'no' }, B08: { v: 'no' }, B10: { v: 'unk' }, B11: { v: 'same' }, BX: { v: 'no' } };
});
run('土地・建物を複数登録', multi, r => {
  const seq = buildSequence(multi, data).map(s => s.key);
  ok(seq.includes('L01#1') && seq.includes('B02#1') && !seq.includes('L01#2'), '複数：2つ目の土地・建物の質問が出る');
  ok(/土地2（駐車場・地番125番）/.test(pts(r, 'nochi')), '複数：2つ目の土地（駐車場）の結果が出る');
  ok(/建物1（本館/.test(pts(r, 'kenchiku_kiroku')) && /建物2（別棟）/.test(pts(r, 'kenchiku_kiroku')), '複数：建物ごとの点が1つの話題にまとまる');
  ok(r.sheets.lands.length === 2 && r.sheets.bldgs.length === 2 && r.sheets.check.length === 4, '複数：印刷用の表が土地・建物ごとに出る');
});
run('途中で答えを変える', merge(multi, s => { s.lands[0].L06 = { v: 'no' }; s.answers.U01 = { v: 'no' }; }), r => {
  ok(!topicOf(r, 'nochi'), '変更：いらなくなった土地2の結果が消える');
  ok(!topicOf(r, 'kenchiku_youto') && !r.timeline.some(t => /礼拝に使い始める/.test(t.text)), '変更：使われ方を変えると用途変更の結果と時系列が消える');
  ok(!activeState(merge(multi, s => { s.lands[0].L06 = { v: 'no' }; }), data).lands[1], '変更：土地2の答えは判定に使わない');
});
run('まだ登記簿がない', { answers: { P01: { v: 'none' }, T01: { v: 'unk' }, U01: { v: 'unk' } }, lands: [], bldgs: [] }, r => {
  ok(/地番を調べる方法/.test(pts(r, 'moj_chiban')) && r.docs.some(d => d.id === 'chiban'), 'まだない：地番の調べ方と登記簿の取り方');
  ok(!buildSequence({ answers: { P01: { v: 'none' } } }, data).some(s => s.kind), 'まだない：土地・建物の質問は出ない');
});
{
  const st = merge(multi, s => { s.pos = 'B02#1'; });
  const back = parseImport(serialize(st));
  ok(JSON.stringify(evaluate(back, data)) === JSON.stringify(evaluate(st, data)) && back.pos === 'B02#1', '保存して再開：同じ結果と同じ場所に戻る');
  let err = ''; try { parseImport('{"app":"other"}'); } catch (e) { err = e.message; }
  ok(/この確認帖で保存したファイルではありません/.test(err), '保存：ほかのファイルは読まない');
}

// ---- 物件を名前つきで複数登録 ----
{
  const named = parseImport(serialize({ ...base(), name: 'さくら町の集会所' }));
  ok(named.name === 'さくら町の集会所' && named.id, '複数：保存したファイルに名前が入り、読み込むと戻る');
  const oldFile = JSON.stringify({ app: 'tochi-tatemono', v: 1, state: base() });
  ok(parseImport(oldFile, '確認帖_20261202').name === 'みどり市さくら町一丁目2番3号', '複数：前の版のファイルは所在地を名前にする');
  ok(parseImport(JSON.stringify({ app: 'tochi-tatemono', v: 1, state: { answers: {} } }), '確認帖_20261202').name === '確認帖_20261202', '複数：所在地もないときはファイル名を名前にする');
  const mig = fromOld(base());
  ok(mig.items.length === 1 && mig.cur === mig.items[0].id && mig.items[0].name === 'みどり市さくら町一丁目2番3号'
    && JSON.stringify(evaluate(mig.items[0], data)) === JSON.stringify(evaluate(base(), data)), '複数：前の版の答えは1件目として同じ結果で引き継ぐ');
  ok(fromOld({ answers: {} }).items.length === 0, '複数：前の版に答えがなければ何も作らない');
  const b = normalizeBook({ cur: 'nai', items: [{ id: 'a1', name: ' 甲 ' }, { id: 'a1', name: '乙' }, { name: '' }, ...Array.from({ length: 60 }, (_, k) => ({ name: 'x' + k }))] });
  ok(b.items.length === MAX_ITEMS && new Set(b.items.map(x => x.id)).size === MAX_ITEMS, `複数：${MAX_ITEMS}件まで・番号は重ならない`);
  ok(b.cur === null && b.items[0].name === '甲' && b.items[2].name === '名前のない物件', '複数：ない番号は開かない・空の名前は補う');
  ok(uniqueName('甲', b.items) === '甲（2）' && uniqueName('甲', b.items, b.items[0].id) === '甲', '複数：同じ名前には（2）をつける');
  ok(cleanName('a\u0000b\n  c') === 'ab c' && cleanName('あ'.repeat(99)).length === MAX_NAME, '複数：名前の制御文字を除き、長さを切る');
}

// ---- 民泊・旅館業（2026-12-04）：同じ仕組みで、質問と判定のデータだけを替える ----
const dataM = { questions: J('data/minpaku/questions.json'), rules: J('data/minpaku/rules.json'), laws: data.laws, departments: data.departments, documents: data.documents };
checkData(dataM, '民泊：');
{
  const qs = dataM.questions.questions;
  ok(qs.length >= 8 && qs.length <= 16 && qs.every(q => !q.each), `民泊：質問は施設1つ分（${qs.length}問）`);
  ok(maxQuestions(dataM) === 14, `民泊：最大の質問数は14問（計算：${maxQuestions(dataM)}）`);
  ok(Object.keys(dataM.rules.statusLegend).join() === 'ok,chk,unk,na', '民泊：状況の言葉は4つ');
}
// 状況の表：6行。要確認なら、その決まりの聞く先が結果に出ている
const statusCheck = (r, name) => {
  ok(Array.isArray(r.status) && r.status.length === 7 && r.sheets === null, `${name}：確かめ状況は7行`);
  for (const x of r.status || []) {
    ok(['ok', 'chk', 'unk', 'na'].includes(x.s) && !!x.text, `${name}：${x.title} の状況と文がある`);
    const row = dataM.rules.status.find(y => y.id === x.id);
    if (x.s === 'chk') ok(r.depts.some(d => row.depts.includes(d.id)), `${name}：${x.title} が要確認なら、聞く先（${row.depts}）がある`);
  }
};
const runM = (name, st, checks) => run(name, st, r => { statusCheck(r, name); checks(r); }, dataM);
const baseM = () => ({ answers: { P01: { v: 'yes' }, P02: { addr: 'みどり市さくら町一丁目2番3号' }, K01: { v: 'yes', src: '予約サイトの施設のページ', srcDate: '2026年11月1日' },
  K02: { v: 'minpaku', src: '予約サイトの施設のページ', srcDate: '2026年11月2日', num: 'M123456789' }, K04: { v: 'live' }, B21: { v: 'no' }, B02: { v: 'kyotaku' }, B03: { v: 'none' }, B05: { v: 'val', areas: ['80', '40'] },
  R01: { v: 'no' }, T01: { v: 'shigaika' }, T03: { v: 'ju1' } }, lands: [], bldgs: [] });
const M = f => merge(baseM(), s => f(s.answers));
const stOf = r => Object.fromEntries(r.status.map(x => [x.id, x.s]));
const ids = r => r.depts.map(d => d.id).join();
const lawIds = (r, t) => (topicOf(r, t)?.laws || []).map(l => l.id);
const notesOf = (r, t) => (topicOf(r, t)?.notes || []).join('\n');

runM('民泊：自宅の一部を貸す', baseM(), r => {
  ok(JSON.stringify(stOf(r)) === JSON.stringify({ toki: 'ok', eigyo: 'ok', kenchiku: 'na', basho: 'ok', shobo: 'unk', zei: 'unk', loan: 'na' }), `民泊：自宅：状況 ${JSON.stringify(stOf(r))}`);
  ok(/人が住む部分の割合や、1月1日の使い方/.test(r.status.find(x => x.id === 'zei').text) && !topicOf(r, 'zei'), '民泊：自宅：税は「食い違いなし」にせず、問い合わせも出さない');
  ok(r.done.some(x => x.startsWith('人が住む家としての使われ方（公開されている案内や、ふだん見聞きしていることから）')), '民泊：自宅：住み方は、ふだん見聞きしていることも使える');
  ok(ids(r) === 'minpaku,shobo', `民泊：自宅：聞く先は民泊の担当と消防署だけ（${ids(r)}）`);
  ok(topicOf(r, 'minpaku').points.length === 3 && /180日/.test(pts(r, 'minpaku')) && /M123456789/.test(pts(r, 'minpaku')), '民泊：自宅：届出・日数・条例の3点を聞く');
  ok(/50㎡以下/.test(notesOf(r, 'shobo')), '民泊：自宅：消防の50㎡の決まりを書く');
  ok(r.first.to === 'scripts', '民泊：自宅：まずすることは電話');
  ok(r.done.some(x => x === '建物の登記上の種類：居宅') && r.done.some(x => x.startsWith('営業のかたち：民泊新法の届出（予約サイト')), '民泊：自宅：確かめ済みに種類と営業のかたち');
  ok(!/問題なし|問題ありません|適合しています/.test(all(r)), '民泊：自宅：問題なしとは書かない');
  ok(toCSV(r, baseM(), dataM).includes('確かめ状況,登記（建物の種類）,食い違いなし'), '民泊：自宅：CSVに確かめ状況が入る');
});
runM('民泊：宿泊専用', M(a => { a.K04 = { v: 'none' }; }), r => {
  const s = stOf(r);
  ok(s.toki === 'chk' && s.eigyo === 'chk' && s.zei === 'chk', '民泊：宿泊専用：登記・届出・税が要確認');
  ok(/人が住む家に当たること/.test(pts(r, 'minpaku')) && /管理の委託/.test(pts(r, 'minpaku')), '民泊：宿泊専用：住宅の決まりと管理の委託を聞く');
  ok(/住宅用地の特例/.test(pts(r, 'zei')) && /別荘/.test(notesOf(r, 'zei')) && lawIds(r, 'zei').includes('soumu_minpaku'), '民泊：宿泊専用：住宅用地の特例を確かめてもらう（総務省の通知が根拠）');
  ok(/200㎡までの部分が6分の1/.test(notesOf(r, 'zei')) && /都市計画税/.test(notesOf(r, 'zei')) && /そのまま6分の1になる、という意味ではありません/.test(notesOf(r, 'zei')) && lawIds(r, 'zei').includes('chiho_702_3'), '民泊：宿泊専用：住宅用地の特例でどれだけ軽くなるかを書く');
  ok(!topicOf(r, 'moj_shurui'), '民泊：宿泊専用：民泊は登記の種類の変更を聞かない');
});
runM('民泊：住む人を募集', M(a => { a.K04 = { v: 'boshu' }; }), r => {
  ok(/実際に住む人を求める募集/.test(pts(r, 'minpaku')) && /管理の委託/.test(pts(r, 'minpaku')) && stOf(r).eigyo === 'chk', '民泊：募集：募集の中身と委託を聞く');
});
runM('民泊：人が住んでいるかわからない', M(a => { a.K04 = { v: 'unk' }; }), r => {
  ok(/家主が住む形の届出か/.test(pts(r, 'minpaku')) && stOf(r).eigyo === 'unk' && stOf(r).zei === 'unk', '民泊：わからない：家主が住む形かを聞く・税は未確認');
  ok(/1月1日の使い方を含めて/.test(pts(r, 'zei')) && /6分の1/.test(notesOf(r, 'zei')) && /第22条/.test(notesOf(r, 'zei')) && /税の担当課に/.test(r.status.find(x => x.id === 'zei').text), '民泊：わからない：税の担当課に使い方を確かめてもらう');
});
runM('特区民泊：自宅の一部', M(a => { a.K02 = { v: 'tokku', src: '市の特区民泊の一覧' }; }), r => {
  ok(stOf(r).zei === 'unk' && !topicOf(r, 'zei'), '特区：自宅：税は「食い違いなし」にしない');
});
const ryo = (f = () => {}) => M(a => { a.K02 = { v: 'ryokan', src: '県の旅館業の許可施設の一覧', num: '第100号' }; a.K04 = { v: 'none' }; a.B05 = { v: 'val', areas: ['150', '100'] }; a.D01 = { v: 'notyet' }; f(a); });
runM('旅館業：居宅から・宿泊専用・250㎡', ryo(), r => {
  const s = stOf(r);
  ok(s.toki === 'chk' && s.kenchiku === 'chk' && s.zei === 'chk' && s.basho === 'ok', `旅館：居宅から：状況 ${JSON.stringify(s)}`);
  ok(/200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')) && /確認済証/.test(pts(r, 'kenchiku_youto')) && /250/.test(pts(r, 'kenchiku_youto')), '旅館：250㎡：用途の変更の確認申請を聞く');
  ok(/種類の変更の登記/.test(pts(r, 'moj_shurui')) && /第113条/.test(notesOf(r, 'moj_shurui')), '旅館：居宅から：法務局に種類の変更を聞く');
  ok(lawIds(r, 'ryokan').includes('mhlw_r8') && /2026年5月28日/.test(notesOf(r, 'ryokan')), '旅館：2026年5月28日の通知を根拠に書類を聞く');
  ok(/第382条/.test(notesOf(r, 'zei')), '旅館：登記が住宅のままだと市町村に伝わりにくいことを書く');
  ok(r.first.to === 'doc-gaiyosho' && r.docs.some(d => d.id === 'gaiyosho'), '旅館：まずすることは建築計画概要書を見る');
  ok(r.depts.map(d => d.id).indexOf('moj') === 0 && ids(r).includes('hokenjo'), '旅館：聞く先に法務局と旅館業の担当');
});
runM('旅館業：200㎡ちょうど', ryo(a => { a.B05 = { v: 'val', areas: ['200'] }; }), r => {
  ok(/要らない規模でも/.test(pts(r, 'kenchiku_youto')) && !/200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')), '旅館：200㎡ちょうどは「超え」にしない');
});
runM('旅館業：床面積わからない', ryo(a => { a.B05 = { v: 'unk' }; }), r => {
  ok(/200㎡を超えるときは/.test(pts(r, 'kenchiku_youto')) && r.docs[0].id === 'look' && /床面積/.test(r.docs[0].lines.join()) && r.first.to === 'doc-look', '旅館：面積不明：両方を聞き、登記簿で床面積を見る');
});
runM('旅館業：登記も新築から旅館', ryo(a => { a.B02 = { v: 'ryokan' }; }), r => {
  ok(!topicOf(r, 'kenchiku_youto') && stOf(r).kenchiku === 'unk' && stOf(r).toki === 'ok', '旅館：新築から旅館：用途の変更は聞かず、手続き済みともしない');
});
runM('旅館業：昔は居宅で今は旅館', ryo(a => { a.B02 = { v: 'ryokan' }; a.B03 = { v: 'kyotaku', date: '令和元年8月1日' }; }), r => {
  ok(!!topicOf(r, 'kenchiku_youto') && stOf(r).kenchiku === 'chk' && r.timeline.some(t => /居宅」から「旅館」に/.test(t.text)), '旅館：居宅→旅館の登記：用途の変更を聞き、時系列に入れる');
});
runM('旅館業：概要書で旅館の記録', ryo(a => { a.D01 = { v: 'rec_ryokan', date: '令和2年' }; }), r => {
  ok(!topicOf(r, 'kenchiku_youto') && stOf(r).kenchiku === 'ok' && r.done.some(x => /建築計画概要書を見た（確認のときの主な用途：ホテル・旅館、令和2年/.test(x)), '旅館：旅館の記録あり：用途の変更は聞かない');
});
runM('旅館業：概要書に記録がない', ryo(a => { a.D01 = { v: 'norec' }; }), r => {
  ok(/記録がなかった理由/.test(pts(r, 'kenchiku_youto')) && r.docs.some(d => d.id === 'daicho'), '旅館：記録なし：理由とほかの記録を聞く');
});
for (const z of ['tei', 'chu', 'kog', 'kos']) runM(`旅館業：用途地域 ${z}`, ryo(a => { a.T03 = { v: z }; }), r => {
  ok(/ホテル・旅館を建てられない/.test(pts(r, 'kenchiku_youto')) && stOf(r).basho === 'chk', `旅館：${z}：用途地域の扱いを聞く`);
});
for (const z of ['ju2', 'sho', 'nashi']) runM(`旅館業：用途地域 ${z}`, ryo(a => { a.T03 = { v: z }; }), r => {
  ok(!/ホテル・旅館を建てられない/.test(pts(r, 'kenchiku_youto')) && stOf(r).basho === 'ok', `旅館：${z}：用途地域は食い違いなし`);
});
runM('旅館業：第一種住居地域', ryo(), r => { ok(/3,000㎡以下/.test(notesOf(r, 'kenchiku_youto')) && stOf(r).basho === 'ok' && /合計は250㎡/.test(r.status.find(x => x.id === 'basho').text), '旅館：第一種住居：3,000㎡の決まりと床面積を書く'); });
runM('旅館業：第一種住居地域・3,000㎡超え', ryo(a => { a.B05 = { v: 'val', areas: ['1600', '1500'] }; }), r => {
  ok(stOf(r).basho === 'chk' && /3,000㎡を超えていないか/.test(pts(r, 'kenchiku_youto')), '旅館：第一種住居・3,100㎡：要確認にして建築の担当課に聞く');
});
runM('旅館業：第一種住居地域・床面積わからない', ryo(a => { a.B05 = { v: 'unk' }; }), r => {
  ok(stOf(r).basho === 'unk' && !/3,000㎡を超えていないか/.test(pts(r, 'kenchiku_youto')), '旅館：第一種住居・面積不明：食い違いなしにしない');
});
runM('旅館業：以前は民泊新法の届出', ryo(a => { a.B02 = { v: 'ryokan' }; a.K03 = { v: 'yes', src: '県の届出住宅の一覧', date: '令和6年4月' }; }), r => {
  const s = stOf(r);
  ok(s.kenchiku === 'chk' && s.zei === 'chk' && /200㎡を超えるなら/.test(pts(r, 'kenchiku_youto')) && /住宅宿泊事業法第21条/.test((topicOf(r, 'kenchiku_youto')?.facts || []).join()), `旅館：切り替え：建築の用途の変更を聞く（${JSON.stringify(s)}）`);
  ok(/令和6年4月（2024年）ごろに旅館業の許可に切り替わった/.test(pts(r, 'zei')) && r.timeline.some(t => /旅館業の許可に切り替える/.test(t.text)) && r.done.some(x => /以前は民泊新法の届出で営業していた（県の届出住宅の一覧、令和6年4月（2024年）ごろ/.test(x)), '旅館：切り替え：税に聞き、年表と確かめ済みに載せる');
});
runM('旅館業：以前は民泊新法・時期わからない・登記は居宅', ryo(a => { a.K03 = { v: 'yes', src: '県の届出住宅の一覧' }; }), r => {
  ok(/以前は民泊新法の届出で営業していたようです。/.test((topicOf(r, 'moj_shurui')?.facts || []).join()) && /以前は民泊新法の届出で営業していた施設が、旅館業/.test(pts(r, 'zei')), '旅館：切り替え・時期不明：法務局に事実を添え、税に聞く');
});
runM('旅館業：以前は民泊新法ではない', ryo(a => { a.K03 = { v: 'no' }; }), r => {
  ok(!/民泊新法の届出で営業/.test(all(r)), '旅館：切り替えなし：切り替えの文は出さない');
});
runM('民泊：切り替えの質問は旅館業だけ', M(a => { a.K03 = { v: 'yes', src: 'x', date: '令和6年' }; }), r => {
  ok(!buildSequence(baseM(), dataM).some(x => x.q === 'K03') && !/切り替え/.test(all(r)), '民泊：切り替えの質問は出さず、前の答えも使わない');
});
runM('民泊：工業専用地域', M(a => { a.T03 = { v: 'kos' }; }), r => {
  ok(/工業専用地域/.test(pts(r, 'minpaku')) && stOf(r).basho === 'chk', '民泊：工業専用地域：住宅を建てられない地域だと聞く');
});
runM('民泊：低層住居専用地域', M(a => { a.T03 = { v: 'tei' }; }), r => { ok(stOf(r).basho === 'unk' && !topicOf(r, 'kenchiku_youto'), '民泊：低層住居専用地域は未確認（条例の期間の制限を民泊の担当に聞く。建築の担当には聞かない）'); });
runM('旅館業：市街化調整区域', ryo(a => { a.T01 = { v: 'chosei' }; }), r => {
  ok(/第42条・第43条/.test(pts(r, 'kaihatsu')) && /開発登録簿/.test(pts(r, 'kaihatsu')) && r.docs.some(d => d.id === 'kaihatsu_toroku') && stOf(r).basho === 'chk', '旅館：調整区域：用途の変更の許可と開発登録簿');
  ok(!/3,000㎡/.test(all(r)), '旅館：調整区域：用途地域の答えは使わない');
});
runM('民泊：市街化調整区域', M(a => { a.T01 = { v: 'chosei' }; }), r => {
  ok(/許可の条件/.test(pts(r, 'kaihatsu')) && !/第42条・第43条/.test(pts(r, 'kaihatsu')), '民泊：調整区域：建てたときの許可の条件を聞く');
});
runM('特区民泊', M(a => { a.K02 = { v: 'tokku', src: '市の特区民泊の一覧' }; a.D01 = { v: 'notyet' }; }), r => {
  ok(topicOf(r, 'tokku')?.points.length === 2 && topicOf(r, 'tokku').dept === 'hokenjo' && stOf(r).kenchiku === 'unk' && stOf(r).basho === 'unk', '特区：認定と場所の決まりを聞く');
  ok(lawIds(r, 'tokku').includes('tokku_13'), '特区：国家戦略特別区域法が根拠');
});
runM('営業のかたちがわからない', M(a => { a.K02 = { v: 'unk' }; }), r => {
  ok(/届出が出ているか/.test(pts(r, 'minpaku')) && /旅館業の許可や、特区民泊の認定/.test(pts(r, 'ryokan')) && r.first.to === 'doc-eigyo_kakunin', '不明：届出・許可の両方を聞き、まず番号を探す');
  ok(stOf(r).eigyo === 'unk' && stOf(r).kenchiku === 'unk' && stOf(r).basho === 'unk', '不明：営業のかたちに関わる状況は未確認');
});
runM('貸し出されていないようだ', M(a => { a.K01 = { v: 'no' }; a.K02 = { v: 'unk' }; a.K04 = { v: 'unk' }; }), r => {
  ok(!ids(r).includes('minpaku') && !ids(r).includes('hokenjo') && r.memo.length === 1 && /確かめられませんでした/.test(r.status.find(x => x.id === 'eigyo').text), '貸していない：届出・許可は聞かない');
});
runM('民泊：登記簿がまだない', M(a => { a.P01 = { v: 'none' }; }), r => {
  ok(r.first.to === 'dept-moj' && /家屋番号/.test(pts(r, 'moj_kaoku')) && stOf(r).toki === 'unk' && !r.done.some(x => /登記上の種類/.test(x)), '登記簿なし：家屋番号の調べ方から（前の答えは使わない）');
});
runM('自宅の一部で旅館', ryo(a => { a.K04 = { v: 'live' }; }), r => {
  ok(/住む部分の割合/.test(pts(r, 'zei')) && stOf(r).zei === 'chk', '自宅兼旅館：住む部分の割合を確かめてもらう');
  ok(stOf(r).toki === 'chk' && /種類を2つ登記することになるか/.test(pts(r, 'moj_shurui')) && /第113条/.test(notesOf(r, 'moj_shurui')), '自宅兼旅館：登記は要確認にして、法務局に種類を2つにするかを聞く');
});
runM('旅館業：人が住んでいるかわからない', ryo(a => { a.K04 = { v: 'unk' }; }), r => {
  ok(stOf(r).toki === 'chk' && /種類の変更の登記が要るか/.test(pts(r, 'moj_shurui')) && /1月1日の使い方を含めて/.test(pts(r, 'zei')) && /第382条/.test(notesOf(r, 'zei')), '旅館：住み方不明：法務局と税の担当課に聞く');
});
runM('旅館業：登記は居宅・旅館で宿泊専用', ryo(a => { a.B02 = { v: 'kyotaku_ryokan', text: '居宅・旅館' }; }), r => {
  ok(stOf(r).toki === 'chk' && /居宅の部分がなくなり/.test(pts(r, 'moj_shurui')), '旅館：居宅・旅館で宿泊専用：種類の変更を聞く');
});
runM('旅館業：登記は居宅・旅館で自宅の一部', ryo(a => { a.B02 = { v: 'kyotaku_ryokan', text: '居宅・旅館' }; a.K04 = { v: 'live' }; }), r => {
  ok(stOf(r).toki === 'ok' && !topicOf(r, 'moj_shurui'), '旅館：居宅・旅館で自宅の一部：登記は食い違いなし');
});
runM('民泊：登記が旅館', M(a => { a.B02 = { v: 'ryokan' }; }), r => {
  ok(/民泊新法の住宅として扱っているか/.test(pts(r, 'minpaku')) && stOf(r).toki === 'chk', '民泊：登記が旅館：住宅としての扱いを聞く');
});
runM('民泊：用途地域わからない', M(a => { a.T03 = { v: 'unk' }; }), r => {
  ok(/用途地域/.test(pts(r, 'toshi_kuiki')) && r.first.to === 'doc-toshizu_youto' && stOf(r).basho === 'unk', '用途地域不明：都市計画図で確かめる');
});
// 2026-12-04 の9か所の直し
const stText = (r, id) => r.status.find(x => x.id === id).text;
runM('直し：民泊新法＋宿泊専用', M(a => { a.K04 = { v: 'none' }; }), r => {
  ok(stOf(r).kenchiku === 'chk' && /第21条/.test(stText(r, 'kenchiku')) && /前提が成り立ちません/.test(stText(r, 'kenchiku')) && /営業の届出の確かめ状況とあわせて/.test(stText(r, 'kenchiku')), '直し1：民泊新法で宿泊専用なら、建築は要確認');
  ok(stOf(r).shobo === 'unk' && /^家主が住んでいない形なので/.test(stText(r, 'shobo')) && /2017年10月27日/.test(stText(r, 'shobo')), '直し4：家主が住んでいない形なら、消防の文を変える（未確認のまま）');
});
for (const v of ['zuiji', 'boshu']) runM(`直し：民泊新法＋${v}`, M(a => { a.K04 = { v }; }), r => {
  ok(stOf(r).kenchiku === 'na' && /^家主が住んでいない形なので/.test(stText(r, 'shobo')), `直し4：${v} も家主が住んでいない形（建築は対象外のまま）`);
});
for (const v of ['live', 'unk']) runM(`直し：民泊新法＋${v}`, M(a => { a.K04 = { v }; }), r => {
  ok(stOf(r).kenchiku === 'na' && /^宿泊施設としての消防の扱いは/.test(stText(r, 'shobo')), `直し4：${v} は消防の文を変えない`);
});
runM('直し：旅館業＋宿泊専用の消防', ryo(), r => {
  ok(/^宿泊施設としての消防の扱いは/.test(stText(r, 'shobo')), '直し4：旅館業では消防の文を変えない');
});
for (const v of ['tei', 'chu']) runM(`直し：民泊新法＋${v}`, M(a => { a.T03 = { v }; }), r => {
  ok(stOf(r).basho === 'unk' && /^住居専用地域は、条例で民泊を営める期間（平日など）を制限している自治体が多い地域です。民泊の担当に聞きます。$/.test(stText(r, 'basho')), `直し2：民泊新法で${v}なら、場所は未確認`);
});
runM('直し：民泊新法＋第一種住居地域', baseM(), r => { ok(stOf(r).basho === 'ok', '直し2：住居専用地域でなければ、場所はこれまでどおり'); });
runM('直し：特区民泊＋商業地域', M(a => { a.K02 = { v: 'tokku', src: '市の特区民泊の一覧', srcDate: '2026年11月3日' }; a.T03 = { v: 'sho' }; }), r => {
  ok(stOf(r).basho === 'unk' && stText(r, 'basho') === '用途地域：商業地域・準工業地域など。特区民泊を営める場所の決まり（条例など）を、担当に聞きます。', `直し3：特区民泊の場所に用途地域を入れる（${stText(r, 'basho')}）`);
});
runM('直し：特区民泊＋都市計画区域の外', M(a => { a.K02 = { v: 'tokku', src: '市の特区民泊の一覧', srcDate: '2026年11月3日' }; a.T01 = { v: 'gai' }; }), r => {
  ok(stText(r, 'basho') === '特区民泊を営める場所の決まり（条例など）を、担当に聞きます。', '直し3：用途地域を聞いていなければ、用途地域は書かない');
});
runM('直し：営業のかたちの資料の日付', baseM(), r => {
  ok(r.done.includes('営業のかたち：民泊新法の届出（予約サイトの施設のページ、2026年11月2日）、番号 M123456789'), '直し5：確かめ済みに資料の日付を出す');
  ok(topicOf(r, 'minpaku').facts.includes('予約サイトの施設のページ（2026年11月2日）によると、民泊新法の届出で営業しているようです。'), '直し5：わかっていることに資料の日付を出す');
  const csv = toCSV(r, baseM(), dataM);
  ok(csv.includes('2026年11月2日）、番号 M123456789') && csv.includes('資料の日付、または見た日：2026年11月2日'), '直し5：CSVに資料の日付を出す');
});
runM('直し：前の版で保存した営業のかたち（日付なし）', M(a => { delete a.K02.srcDate; }), r => {
  ok(r.done.includes('営業のかたち：民泊新法の届出（予約サイトの施設のページ）、番号 M123456789') && topicOf(r, 'minpaku').facts.includes('予約サイトの施設のページによると、民泊新法の届出で営業しているようです。'), '直し5：日付がない前のデータは、日付なしで出す');
});
{
  const k02 = dataM.questions.questions.find(q => q.id === 'K02');
  ok(k02.fields.map(f => f.k).join() === 'src,srcDate,num,date' && k02.fields[1].required && k02.fields[1].type === 'date' && k02.fields[1].label === '資料の日付、または見た日', '直し5：K02に資料の日付の欄（必須）');
  ok(k02.help.endsWith('一覧は更新が遅れることがあります。一覧の更新日も見ておきます。'), '直し6：K02の説明文に一覧の更新日');
}
{
  // 答えを変えると、いらなくなった答え（用途地域・建築の記録）は結果に使わない
  const s1 = ryo(a => { a.D01 = { v: 'rec_jutaku', date: '平成5年' }; a.T03 = { v: 'tei' }; });
  const s2 = merge(s1, s => { s.answers.K02 = { v: 'minpaku', src: 'x' }; s.answers.T01 = { v: 'chosei' }; });
  const r2 = evaluate(s2, dataM);
  ok(!JSON.stringify(r2).includes('平成5年') && !/低層/.test(JSON.stringify(r2)) && !buildSequence(s2, dataM).some(x => x.q === 'D01' || x.q === 'T03'), '民泊：答えを変えると、いらなくなった答えは使わない');
  const f = parseImport(serialize({ ...baseM(), name: 'さくら町の貸し家', type: 'minpaku' }));
  ok(f.type === 'minpaku' && f.name === 'さくら町の貸し家' && JSON.stringify(evaluate(f, dataM)) === JSON.stringify(evaluate(baseM(), dataM)), '民泊：保存したファイルに種類が入り、読み込むと同じ結果');
  ok(parseImport(serialize({ ...base(), name: '甲' })).type === 'reihai' && parseImport(JSON.stringify({ app: 'tochi-tatemono', v: 2, name: '乙', state: base() })).type === 'reihai', '種類のない前のファイルは礼拝施設などとして読む');
  ok(normalizeBook({ items: [{ name: 'a', type: 'minpaku' }, { name: 'b', type: 'xx' }] }).items.map(x => x.type).join() === 'minpaku,reihai', '知らない種類は礼拝施設などとして読む');
}
{
  // 2026-12-04 マンション・又貸し・住宅ローン（フラット35）・何として届け出たか
  const hasJhf = r => ids(r).split(",").includes("jhf");
  runM("区分建物：規約はわからない", M(a => { a.B21 = { v: "yes" }; a.M01 = { v: "unk" }; }), r => {
    ok(/管理規約に民泊を禁止する定めがないこと/.test(pts(r, "minpaku")) && lawIds(r, "minpaku").includes("minpakuKi_4") && stOf(r).eigyo === "ok", "区分建物：届出のときの規約の確かめ方を聞く");
    ok(r.done.includes("建物の登記：区分建物（マンションの一室など）"), "区分建物：確かめ済みに載る");
  });
  runM("区分建物：規約で禁止", M(a => { a.B21 = { v: "yes" }; a.M01 = { v: "kinshi", src: "管理規約第12条" }; }), r => {
    ok(/禁止しているようです（管理規約第12条）/.test(pts(r, "minpaku")) && !/定めがないこと/.test(pts(r, "minpaku")) && lawIds(r, "minpaku").includes("kubun_33"), "規約で禁止：食い違いを聞く");
    ok(stOf(r).eigyo === "chk" && /管理規約では民泊を禁止/.test(stText(r, "eigyo")), "規約で禁止：営業の届出は要確認");
    ok(r.done.includes("マンションの管理規約：規約で民泊を禁止している（管理規約第12条）"), "規約で禁止：確かめ済みに載る");
  });
  runM("区分建物：旅館業では規約を聞かない", ryo(a => { a.B21 = { v: "yes" }; }), r => {
    ok(!/管理規約/.test(pts(r, "minpaku") + pts(r, "ryokan")), "旅館業：規約の質問は出さない");
  });
  runM("自宅：又貸し・規約・機構は聞かない", baseM(), r => {
    ok(!/又貸し|管理規約/.test(pts(r, "minpaku")) && !hasJhf(r), "自宅：又貸し・規約・機構は出さない");
  });
  runM("別荘：何として届け出たか", M(a => { a.K04 = { v: "zuiji" }; }), r => {
    ok(/ときどき住んでいることを、届出のときにどの書類で確かめたか/.test(pts(r, "minpaku")) && /又貸しを承諾した書面/.test(pts(r, "minpaku")) && /登記事項証明書/.test(notesOf(r, "minpaku")), "別荘：届出の書類と又貸しの承諾を聞く");
  });
  runM("宿泊専用：どの書類で確かめたか", M(a => { a.K04 = { v: "none" }; }), r => {
    ok(/どれとして届け出ているか/.test(pts(r, "minpaku")) && /どの書類で確かめたか/.test(pts(r, "minpaku")) && /又貸し/.test(pts(r, "minpaku")) && !hasJhf(r), "宿泊専用：届出の中身を聞く（機構の抵当権がなければ機構は出さない）");
  });
  runM("宿泊専用＋機構の抵当権", M(a => { a.K04 = { v: "none" }; a.R01 = { v: "yes", date: "2024年5月" }; a.K02.date = "2023年4月"; }), r => {
    ok(hasJhf(r) && /住むという条件に合った使い方/.test(pts(r, "jhf")) && topicOf(r, "jhf").notes.length === 3 && stOf(r).loan === "chk" && /法律ではない/.test(r.status.find(x => x.id === "loan").law), "機構：宿泊専用なら伝える（ローンの行は要確認）");
    ok(topicOf(r, "jhf").facts.some(x => /乙区）に、住宅金融支援機構の抵当権があります（2024年5月受付）/.test(x)) && topicOf(r, "jhf").facts.some(x => /届出・許可などの日：2023年4月/.test(x)), "機構：わかっていることに乙区と届出の日");
    ok(r.timeline.some(t => /住宅金融支援機構の名前で抵当権/.test(t.text)) && r.timeline.some(t => /民泊新法の届出（予約サイト/.test(t.text)), "機構：時系列に両方の日付");
    ok(!/違反|不正/.test(pts(r, "jhf")), "機構：違反・不正とは書かない");
  });
  runM("自宅＋機構の抵当権（民泊）", M(a => { a.R01 = { v: "yes" }; }), r => ok(!hasJhf(r) && stOf(r).loan === "unk" && /案内に書かれていない/.test(stText(r, "loan")), "機構：家主同居の民泊では出さない（ローンの行は未確認）"));
  runM("自宅兼旅館＋機構の抵当権", ryo(a => { a.K04 = { v: "live" }; a.R01 = { v: "yes" }; }), r => ok(hasJhf(r) && /旅館業の許可/.test(pts(r, "jhf")) && stOf(r).loan === "chk", "機構：旅館業として使っていれば伝える"));
  runM("住み方不明＋機構の抵当権", M(a => { a.K04 = { v: "unk" }; a.R01 = { v: "yes" }; }), r => ok(hasJhf(r) && /外からはわかりません/.test(pts(r, "jhf")) && stOf(r).loan === "unk", "機構：宿泊の手がかりがあれば伝える"));
  runM("手がかりなし＋機構の抵当権", M(a => { a.K01 = { v: "unk" }; a.K02 = { v: "unk" }; a.K04 = { v: "unk" }; a.R01 = { v: "yes" }; }), r => ok(!hasJhf(r), "機構：宿泊の手がかりがなければ出さない"));
  runM("番号がわからない：標識", M(a => { a.K02 = { v: "unk" }; }), r => ok(/標識が、人から見やすい場所に掲げられているか/.test(pts(r, "minpaku")) && lawIds(r, "minpaku").includes("minpaku_13"), "不明：標識も聞く"));

  // いろいろな答え（わからない・答えていないを混ぜて）でも、決まりが守られる
  let seed = 777;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const sample = f => f.type === 'select' ? pick(f.options).v : f.type === 'date' ? pick(['平成5年', '2021年3月', '令和2年']) : 'テスト';
  for (let k = 0; k < 400; k++) {
    const st = { answers: {}, lands: [], bldgs: [] };
    for (const q of dataM.questions.questions) {
      if (rnd() < 0.15) continue;
      let a;
      if (q.type === 'areas') a = rnd() < 0.4 ? { v: 'unk' } : { v: 'val', areas: [pick(['80', '150', '200', '250']), '40'] };
      else { a = q.options ? { v: pick(q.options).v } : {}; for (const f of q.fields || []) if (rnd() < 0.6 || f.required) a[f.k] = sample(f); }
      st.answers[q.id] = a;
    }
    const r = evaluate(st, dataM);
    const before = fail;
    common(r, `民泊：いろいろな答え${k + 1}`, st, dataM);
    statusCheck(r, `民泊：いろいろな答え${k + 1}`);
    if (fail > before) { console.log(JSON.stringify(st)); break; }
  }
}

// ---- 建築確認の情報をネットで見られる自治体（data/etsuran.json） ----
{
  const E = J('data/etsuran.json');
  const tags = Object.keys(E.tags);
  ok(E.places.length > 0, 'etsuran：自治体が1つ以上ある');
  ok(new Set(E.places.map(p => p.code)).size === E.places.length, 'etsuran：コードが重ならない');
  for (const p of E.places) {
    const name = `etsuran：${p.pref}${p.name === p.pref ? '' : p.name}`;
    ok(['A', 'B', 'C'].includes(p.kind) && E.kinds[p.kind], `${name}：分け方が A・B・C`);
    ok(p.tag === null || tags.includes(p.tag), `${name}：頭の言葉が決まったもの`);
    ok([p.system_url, p.info_url].some(u => /^https?:\/\//.test(u || '')), `${name}：リンクがある`);
    ok(/^\d{4}-\d{2}-\d{2}$/.test(p.checked), `${name}：確認日がある`);
    const isPref = p.name === p.pref;
    ok(!!p.area === isPref && Array.isArray(p.ken_tanto_cities) === isPref,`${name}：都道府県だけに担当の範囲がある`);
    ok(!/抜き取り|抜き出し|検索で確認|検索[23]回|自動：|手作業|推定|読めず|開けず|tempSeq|robots|Chrome|Google/.test(p.note + (p.area || '')), `${name}：作業の経過を書いていない`);
    // 所在地から探せる：市区はその市区、都道府県が担当する市はその都道府県
    if (!isPref) ok(findEtsuran(`${p.pref}${p.name}1-1`, E)[0]?.code === p.code, `${name}：所在地から見つかる`);
    for (const c of p.ken_tanto_cities || []) ok(findEtsuran(`${p.pref}${c}1-1`, E)[0]?.code === p.code && findEtsuran(`${p.pref}${c}1-1`, E)[0]?.via === 'ken', `${name}：担当する市（${c}）から見つかる`);
  }
  ok(!/ken_tanto|_cities/.test(E.area_note + E.about + JSON.stringify(E.kinds) + JSON.stringify(E.cautions)), 'etsuran：画面に出す説明に項目の名前（英字）がない');
  const f = a => findEtsuran(a, E).map(h => `${h.name}:${h.via}`).join();
  ok(f('東京都墨田区押上1-1') === '墨田区:city' && f('墨田区押上1-1') === '墨田区:city' && f('〒131-0045 東京都墨田区') === '墨田区:city', 'etsuran：墨田区の住所→墨田区');
  ok(f('神奈川県横浜市中区1-1') === '横浜市:city', 'etsuran：横浜市→横浜市（県の仕組みは出ない）');
  ok(f('大阪府東大阪市1-1') === '東大阪市:city' && f('大阪市北区1-1') === '大阪市:city', 'etsuran：東大阪市と大阪市を取りちがえない');
  ok(f('北海道夕張市本町1') === '北海道:ken' && f('東京都東村山市1-1') === '東京都:ken', 'etsuran：都道府県が担当する市→その都道府県');
  ok(f('神奈川県足柄下郡箱根町1') === '神奈川県:town' && f('東京都西多摩郡瑞穂町1') === '東京都:town', 'etsuran：町村→都道府県（町村として）');
  ok(f('神奈川県相模原市1-1') === '' && f('東京都新宿区1-1') === '' && f('さくら町1') === '' && f('') === '' && f('長野県大町市1') !== '長野県:town', 'etsuran：一覧にない市区・都道府県のない町は出さない');
  ok(findEtsuran('東京都墨田区', null).length === 0, 'etsuran：一覧が読めなくても止まらない');
  // 結果：まずすること（地図の地域・登録の地域だけ変える。町村・申し込みの地域・住所なしは窓口のまま）
  const dE = { ...data, etsuran: E }, dME = { ...dataM, etsuran: E };
  const firstOf = (st, d) => { const r = evaluate(st, d); return r.first?.to === 'doc-gaiyosho' ? r.first.text : `(${r.first?.to})`; };
  const ryoAt = addr => ryo(a => { if (addr) a.P02 = { addr }; else delete a.P02; });
  ok(/墨田区の地図（インターネット）/.test(firstOf(ryoAt('東京都墨田区押上1-1'), dME)), '民泊：墨田区：まず墨田区の地図で見る');
  ok(/横浜市では、利用の登録をすれば/.test(firstOf(ryoAt('横浜市中区1-1'), dME)), '民泊：横浜市：登録すれば家から見られる');
  ok(/^まず、建築の担当課の窓口で/.test(firstOf(ryoAt('東京都西多摩郡瑞穂町1'), dME)) && /^まず、建築の担当課の窓口で/.test(firstOf(ryoAt('大阪府大阪市北区1-1'), dME)) && /^まず、建築の担当課の窓口で/.test(firstOf(ryoAt(''), dME)), '民泊：町村・申し込みの地域・住所なしは窓口のまま');
  ok(evaluate(ryoAt('東京都墨田区押上1-1'), dME).etsuran[0]?.name === '墨田区' && evaluate(ryoAt(''), dME).etsuran.length === 0, '民泊：結果に見つかった自治体が入る');
  const rq = merge(base(), s => { s.answers.P02 = { addr: '東京都墨田区押上1-1' }; s.answers.T01 = { v: 'shigaika' }; });
  const rr = evaluate(rq, dE);
  common(rr, 'etsuran：礼拝施設：墨田区', rq);
  ok(rr.etsuran[0]?.name === '墨田区' && rr.first?.to === 'doc-gaiyosho' && /墨田区の地図/.test(rr.first.text), '礼拝施設：墨田区：見つかり、まず墨田区の地図で見る');
  ok(/^まず、建築の担当課の窓口で/.test(firstOf(merge(base(), s => { s.answers.P02 = { addr: '群馬県みどり市1-1' }; }), dE)), '礼拝施設：申し込みの地域は窓口のまま');
}

// ---- 本物の登記簿（手元だけ） ----
const priv = new URL('tests/private/real-cases.json', root);
if (existsSync(priv)) {
  for (const c of JSON.parse(readFileSync(priv, 'utf8'))) run(`本物：${c.name}`, c.state, r => {
    for (const t of c.expect.topics || []) ok(!!topicOf(r, t), `本物：${c.name}：${t} が出る`);
    for (const t of c.expect.noTopics || []) ok(!topicOf(r, t), `本物：${c.name}：${t} は出ない`);
    for (const [t, re] of Object.entries(c.expect.match || {})) ok(new RegExp(re).test(pts(r, t)), `本物：${c.name}：${t} に「${re}」`);
  });
} else console.log('（本物の登記簿のテストは tests/private/real-cases.json がないので飛ばしました）');

console.log(`通ったもの ${pass} 件／通らなかったもの ${fail} 件`);
process.exit(fail ? 1 : 0);
