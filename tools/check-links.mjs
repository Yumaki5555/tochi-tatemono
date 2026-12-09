// リンクと中身の確認。
//  1. data/laws.json の条文を e-Gov 法令API から取り、check の語句が含まれるか照合する（!で始まる語句は含まれないこと）
//  2. 国などの案内（guides）のページが開けるか、check の語句があるか確かめる
//  3. data/documents.json・data/departments.json・index.html にあるほかのリンクが開けるか確かめる
// 使い方：node tools/check-links.mjs          … 確かめるだけ
//         node tools/check-links.mjs --write  … 結果を data/laws.json の verified に書き込む（照合できないものは null）
// 結果は tools/check-report.txt にも保存する。
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const lawsData = JSON.parse(read('data/laws.json'));
const today = new Date().toLocaleDateString('sv-SE');
const write = process.argv.includes('--write');
const lines = [];
const log = s => { console.log(s); lines.push(s); };

const plain = xml => xml
  .replace(/<ArticleTitle>([^<]*)<\/ArticleTitle>/g, '\n$1\n')
  .replace(/<ParagraphNum>([^<]*)<\/ParagraphNum>/g, '\n[$1] ')
  .replace(/<[^>]+>/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();

const fullCache = {};
async function lawText(lawId, art) {
  if (art.startsWith('別表')) {
    if (!fullCache[lawId]) fullCache[lawId] = await (await fetch(`https://laws.e-gov.go.jp/api/1/lawdata/${lawId}`)).text();
    const tables = fullCache[lawId].match(/<AppdxTable[\s\S]*?<\/AppdxTable>/g) || [];
    const t = tables.find(x => (x.match(/<AppdxTableTitle[^>]*>([^<]*)</) || [])[1]?.startsWith(art));
    if (!t) throw new Error('別表が見つかりません');
    return plain(t);
  }
  const x = await (await fetch(`https://laws.e-gov.go.jp/api/1/articles;lawId=${lawId};article=${art}`)).text();
  if (!/<Code>0<\/Code>/.test(x)) throw new Error('条文を取得できません');
  return plain(x.split('<LawContents>')[1] || '');
}

const missing = (text, phrases) => {
  const flat = text.replace(/\s/g, '');
  return phrases.filter(p => p.startsWith('!') ? flat.includes(p.slice(1)) : !flat.includes(p.replace(/\s/g, '')));
};

async function getPage(url) {
  const r = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (link check)' } });
  const buf = Buffer.from(await r.arrayBuffer());
  const type = r.headers.get('content-type') || '';
  let cs = (type.match(/charset=([\w-]+)/i) || [])[1];
  if (!cs && /html/i.test(type)) cs = (buf.toString('latin1').match(/charset=["']?([\w-]+)/i) || [])[1];
  let text = '';
  if (/html|text/i.test(type)) {
    try { text = new TextDecoder(cs || 'utf-8').decode(buf); } catch { text = buf.toString('utf8'); }
  }
  return { status: r.status, type, text };
}

let ng = 0;
log(`確認日 ${today}`);
log('■ 条文（e-Gov 法令API）');
for (const a of lawsData.articles) {
  const law = lawsData.laws[a.law];
  const label = a.art.startsWith('別表') ? a.art : `第${a.art.replace('_', '条の').replace(/_/g, 'の').replace(/^(\d+)$/, '$1条')}`;
  try {
    const miss = missing(await lawText(law.id, a.art), a.check);
    log(`${miss.length ? 'NG' : 'OK'} ${law.name} ${label}${miss.length ? ' 合わない語句：' + miss.join(' / ') : ''}`);
    if (miss.length) { ng++; a.verified = null; } else a.verified = today;
  } catch (e) { log(`NG ${law.name} ${label} ${e.message}`); ng++; a.verified = null; }
}

log('■ 国などの案内');
for (const g of lawsData.guides) {
  try {
    const p = await getPage(g.url);
    const miss = p.status === 200 ? missing(p.text, g.check) : [];
    const ok = p.status === 200 && !miss.length;
    log(`${ok ? 'OK' : 'NG'} ${g.title} (${p.status})${miss.length ? ' 合わない語句：' + miss.join(' / ') : ''}`);
    if (ok) g.verified = today; else { ng++; g.verified = null; }
  } catch (e) { log(`NG ${g.title} ${e.message}`); ng++; g.verified = null; }
}

log('■ そのほかのリンク');
const urls = new Set();
const collect = v => { if (typeof v === 'string' && /^https?:\/\//.test(v)) urls.add(v); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
const tryRead = p => { try { return read(p); } catch { log(`（${p} はまだありません）`); return ''; } };
for (const p of ['data/documents.json', 'data/departments.json', 'data/etsuran.json']) { const s = tryRead(p); if (s) collect(JSON.parse(s)); }
for (const m of tryRead('index.html').matchAll(/href="(https?:[^"]+)"/g)) urls.add(m[1]);
for (const m of tryRead('js/app.js').matchAll(/['"](https:\/\/[^'"]+)['"]/g)) urls.add(m[1]);
// プログラムからの読み込みを 403 で断るサイト（ブラウザでは開ける。2026-12-09 に LoGoフォーム11件をブラウザで確かめた）
const refusesBots = u => /^https:\/\/logoform\.jp\//.test(u);
let manual = 0;
for (const u of urls) {
  try {
    const p = await getPage(u);
    const ok = p.status >= 200 && p.status < 400;
    if (!ok && p.status === 403 && refusesBots(u)) { log(`手で ${u} (403・ブラウザで確かめる)`); manual++; continue; }
    log(`${ok ? 'OK' : 'NG'} ${u} (${p.status})`);
    if (!ok) ng++;
  } catch (e) { log(`NG ${u} ${e.message}`); ng++; }
}

if (manual) log(`ブラウザで確かめるもの ${manual} 件（プログラムからは断られるサイト）`);
log(ng ? `確かめられなかったもの ${ng} 件` : 'すべて確かめられました');
writeFileSync(new URL('tools/check-report.txt', root), lines.join('\n') + '\n');
if (write) {
  const row = o => '    ' + JSON.stringify(o).replace(/","/g, '", "').replace(/":/g, '": ').replace(/,"/g, ', "');
  const out = ['{', `  "note": ${JSON.stringify(lawsData.note)},`, '  "laws": {',
    Object.entries(lawsData.laws).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v).replace(/":/g, '": ').replace(/,"/g, ', "').replace(/^\{/, '{ ').replace(/\}$/, ' }')}`).join(',\n'),
    '  },', '  "articles": [', lawsData.articles.map(row).join(',\n'), '  ],', '  "guides": [', lawsData.guides.map(row).join(',\n'), '  ]', '}'];
  writeFileSync(new URL('data/laws.json', root), out.join('\n') + '\n');
  log('data/laws.json の verified を書き込みました');
}
process.exit(ng ? 1 : 0);
