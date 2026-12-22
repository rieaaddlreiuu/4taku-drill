// public/questions/ の問題から、サーバーが重複や用語名を調べるための一覧（src/catalog.json）を作る。
// wrangler が動かす・デプロイするたびに自動で実行する（wrangler.jsonc の build）。
// 追加のたびに全部の問題を読み直すと、サーバーで使える計算時間を超えるおそれがあるので、先に作っておく。
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { loadQuestions } from './questions.mjs';

const root = new URL('../', import.meta.url);
const read = name => {
  const url = new URL('public/questions/' + name, root);
  return existsSync(url) ? readFileSync(url, 'utf8') : null;
};
const { names, questions } = loadQuestions(read);
if (!names.length) throw new Error('questions/index.js の一覧を読み取れません');

const catalog = {};
for (const q of questions) {
  const c = catalog[q.subject] ||= { terms: [], ids: [] };
  c.ids.push(q.id);
  for (const t of q.about) if (!c.terms.includes(t)) c.terms.push(t);
}
if (!questions.length) throw new Error('問題が1つも読み取れません');
writeFileSync(new URL('src/catalog.json', root), JSON.stringify(catalog) + '\n');
console.log('src/catalog.json: ' + Object.keys(catalog).length + '科目 ' + questions.length + '問');
