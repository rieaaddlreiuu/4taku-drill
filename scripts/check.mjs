// 問題ファイル（public/questions/）の検査。GitHub Actions（.github/workflows/questions.yml）が、PR と main への push のたびに動かす。
//   node scripts/check.mjs               まちがいがあれば一覧を出して失敗する
//   node scripts/check.mjs --base <ref>  さらに、<ref>（PR の行き先）からの変更が「問題を足しただけ」かどうかを調べ、
//                                        GITHUB_OUTPUT があれば automerge=true / false を書く
// 「問題を足しただけ」とは、変えたファイルが public/questions/ の .js だけで、ファイルを消しておらず、
// <ref> にある問題がすべて、1文字も変わらずに残っていること。
import { readFileSync, readdirSync, existsSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadQuestions } from './questions.mjs';
import '../public/format.js';

const { format } = globalThis.QuizFormat;
const root = new URL('../', import.meta.url);
const DIR = 'public/questions/';

const readHere = name => {
  const url = new URL(DIR + name, root);
  return existsSync(url) ? readFileSync(url, 'utf8') : null;
};

// まちがいを調べる。{ questions, errors }
function check(read, listDir) {
  const { names, questions, errors } = loadQuestions(read);
  if (listDir) {
    for (const f of listDir()) if (f !== 'index.js' && f.endsWith('.js') && !names.includes(f)) errors.push(f + ' が index.js の一覧にありません（一覧にないファイルは読み込まれません）');
  }
  const seen = new Map();
  for (const q of questions) {
    if (seen.has(q.id)) errors.push(q.where + '：同じ問題が ' + seen.get(q.id) + ' にもあります（Q. ' + q.head + '…）');
    else seen.set(q.id, q.where);
  }
  // 前提の用語は、同じ科目のどこかで 扱う:／基礎: に書かれていないといけない
  const terms = new Map();
  for (const q of questions) for (const t of q.about) (terms.get(q.subject) || terms.set(q.subject, new Set()).get(q.subject)).add(t);
  for (const q of questions) for (const p of q.pre) {
    if (!(terms.get(q.subject) || new Set()).has(p)) errors.push(q.where + '：前提「' + p + '」を扱う問題が ' + q.subject + ' にありません（Q. ' + q.head + '…）');
  }
  if (!questions.length && !errors.length) errors.push('問題が1つも読み取れません');
  return { questions, errors };
}

const args = process.argv.slice(2);
const baseAt = args.indexOf('--base');
const base = baseAt >= 0 ? args[baseAt + 1] : null;
if (baseAt >= 0 && !base) { console.error('--base のあとに比べる先（例：origin/main）を書いてください'); process.exit(2); }

const here = check(readHere, () => readdirSync(new URL(DIR, root)));
if (here.errors.length) {
  console.error('問題ファイルに ' + here.errors.length + ' 件のまちがいがあります');
  for (const e of here.errors) console.error('  ' + e);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'automerge=false\n');
  process.exit(1);
}
const count = {};
for (const q of here.questions) count[q.subject] = (count[q.subject] || 0) + 1;
console.log('問題ファイルにまちがいはありません：' + Object.entries(count).map(([s, n]) => s + ' ' + n + '問').join('、') + '（計 ' + here.questions.length + '問）');

if (base) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  const reasons = [];
  const changed = git('diff', '--name-status', '--no-renames', base + '...HEAD').split('\n').filter(Boolean).map(l => l.split('\t'));
  if (!changed.length) reasons.push('変更がありません');
  for (const [status, path] of changed) {
    if (!/^public\/questions\/[A-Za-z0-9_-]+\.js$/.test(path)) reasons.push(path + '：問題ファイル以外の変更です');
    else if (status !== 'A' && status !== 'M') reasons.push(path + '：ファイルを消しています');
  }
  const readBase = name => { try { return git('show', base + ':' + DIR + name); } catch { return null; } };
  const before = check(readBase, null);
  if (before.errors.length) reasons.push(base + ' の問題ファイルにまちがいがあるので、比べられません');
  const now = new Map(here.questions.map(q => [q.id, q]));
  const lost = before.questions.filter(q => !now.has(q.id));
  const edited = before.questions.filter(q => now.has(q.id) && (format(q) !== format(now.get(q.id)) || q.topic !== now.get(q.id).topic));
  if (lost.length) reasons.push('今ある問題を ' + lost.length + '問 消すか、問題文・正解を書きかえています（' + lost.slice(0, 3).map(q => q.where).join('、') + '…）');
  if (edited.length) reasons.push('今ある問題を ' + edited.length + '問 書きかえています（' + edited.slice(0, 3).map(q => q.where).join('、') + '…）');
  const ok = !reasons.length;
  if (ok) console.log('問題を ' + (here.questions.length - before.questions.length) + '問 足しただけの変更です（自動でマージしてよい）');
  else { console.log('自動ではマージしません：'); for (const r of reasons) console.log('  ' + r); }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'automerge=' + ok + '\n');
}
