// public/questions/ の問題から、サーバーが重複や用語名を調べるための一覧（src/catalog.json）を作る。
// wrangler が動かす・デプロイするたびに自動で実行する（wrangler.jsonc の build）。
// 追加のたびに全部の問題を読み直すと、サーバーで使える計算時間を超えるおそれがあるので、先に作っておく。
import { readFileSync, writeFileSync } from 'node:fs';
import '../public/format.js';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const list = read('public/questions/index.js').replace(/\/\/.*$/gm, '').match(/QUIZ\.files\(\[([\s\S]*?)\]\)/);
if (!list) throw new Error('questions/index.js の一覧を読み取れません');

const catalog = {};
let total = 0;
for (const [, file] of list[1].matchAll(/["']([^"']+)["']/g)) {
  const add = (subject, strings) => {
    const { questions } = globalThis.QuizFormat.parse(String(subject).trim(), String(strings));
    const c = catalog[String(subject).trim()] ||= { terms: [], ids: [] };
    for (const q of questions) {
      c.ids.push(q.id);
      for (const t of q.about) if (!c.terms.includes(t)) c.terms.push(t);
      total++;
    }
  };
  new Function('QUIZ', read('public/questions/' + file))({ add });
}
if (!total) throw new Error('問題が1つも読み取れません');
writeFileSync(new URL('src/catalog.json', root), JSON.stringify(catalog) + '\n');
console.log('src/catalog.json: ' + Object.keys(catalog).length + '科目 ' + total + '問');
