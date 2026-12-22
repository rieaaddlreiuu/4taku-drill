// 追加の窓口（/api/questions）の試験。手元のサーバー（npm run dev -- --port 8788）を動かしてから npm test で実行する。
// パスワードは .dev.vars の ADD_PASSWORD を使う。追加した問題は、最後に消す。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8788';
assert.match(BASE, /^http:\/\/(127\.0\.0\.1|localhost):/, '手元のサーバーでだけ実行できます');
const PW = readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8').match(/ADD_PASSWORD="?([^"\n]+)/)[1];
let ip = 0;  // 回数の制限は相手ごとに数えるので、制限の試験以外では毎回ちがう相手のふりをする
const call = async (method, path, { pw = PW, body, from, headers } = {}) => {
  const r = await fetch(BASE + '/api/questions' + path, {
    method,
    headers: { 'CF-Connecting-IP': from || '10.0.0.' + (++ip), ...(pw == null ? {} : { Authorization: 'Bearer ' + pw }), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* JSON でない返事 */ }
  return { status: r.status, data, text, headers: r.headers };
};
const post = (body, o) => call('POST', '', { ...o, body });
const ids = async () => (await call('GET', '', { pw: null })).data.questions.map(q => q.id);
const q = (n, extra = '') => `Q. 試験用の問題 ${n}\n* 正解\n- 誤り1\n- 誤り2\n- 誤り3\n> 解説\n${extra}`;
const S = '代数学Ⅱ';

const before = await ids();
test.after(async () => { for (const id of await ids()) if (!before.includes(id)) await call('DELETE', '/' + id); assert.deepEqual(await ids(), before); });

test('一覧はパスワードなしで読める', async () => {
  const r = await call('GET', '', { pw: null });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.questions));
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('パスワードがない・違う・一部だけでは、追加も削除もできない', async () => {
  const n = (await ids()).length;
  for (const pw of [null, '', 'x', PW.slice(0, -1), PW + 'x', PW.toUpperCase(), 'undefined', 'null']) {
    assert.equal((await post({ subject: S, text: q('不正') }, { pw })).status, 401, '追加: ' + pw);
    assert.equal((await call('DELETE', '/abc', { pw })).status, 401, '削除: ' + pw);
  }
  assert.equal((await post({ subject: S, text: q('不正') }, { pw: null, headers: { Authorization: 'Basic ' + btoa('a:' + PW) } })).status, 401);
  assert.equal((await fetch(BASE + '/api/questions?password=' + PW, { method: 'POST', headers: { 'CF-Connecting-IP': '10.1.0.1' }, body: '{}' })).status, 401);
  assert.equal((await ids()).length, n);
});

test('追加すると一覧に出て、送り直しても増えず、消せる', async () => {
  const body = { subject: S, topic: 'テンソル積', text: q('追加', '扱う: テンソル積の計算\n前提: 直和, 商加群') + '\n## 完全列\n' + q('追加2') };
  const a = await post(body);
  assert.equal(a.status, 201); assert.equal(a.data.added.length, 2); assert.equal(a.data.skipped, 0);
  const got = (await call('GET', '', { pw: null })).data.questions.filter(x => a.data.added.includes(x.id));
  assert.deepEqual(got.map(x => [x.subject, x.topic]), [[S, 'テンソル積'], [S, '完全列']]);
  assert.match(got[0].text, /^Q\. 試験用の問題 追加\n\* 正解\n- 誤り1/);
  assert.match(got[0].text, /扱う: テンソル積の計算\n前提: 直和, 商加群$/);
  const again = await post(body);
  assert.equal(again.status, 200); assert.deepEqual(again.data.added, []); assert.equal(again.data.skipped, 2);
  for (const id of a.data.added) assert.equal((await call('DELETE', '/' + id)).status, 200);
  assert.equal((await call('DELETE', '/' + a.data.added[0])).status, 404);
});

test('同時に同じ問題を送っても、1つしか入らない', async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => post({ subject: S, text: q('同時') })));
  assert.equal(rs.reduce((n, r) => n + r.data.added.length, 0), 1);
});

test('問題ファイルにある問題は重ねて追加されず、消せもしない', async () => {
  const src = readFileSync(new URL('../public/questions/daisu2.js', import.meta.url), 'utf8').replace(/\r/g, '');
  const block = src.slice(src.indexOf('Q. '), src.indexOf('\n\n', src.indexOf('Q. ')));
  const r = await post({ subject: S, text: block });
  assert.equal(r.status, 200); assert.equal(r.data.skipped, 1);
});

test('1問でも書き方がまちがっていれば、何も追加しない', async () => {
  const n = (await ids()).length;
  const cases = {
    '正解がない': 'Q. あ\n- い\n- う', '正解が2つ': 'Q. あ\n* い\n* う', '選択肢が1つ': 'Q. あ\n* い', '同じ選択肢': 'Q. あ\n* い\n- い',
    '問題文が空': 'Q.\n* い\n- う', '2問目の Q. を忘れた': 'あ\n* い\n- う',
  };
  for (const [name, bad] of Object.entries(cases)) {
    const r = await post({ subject: S, text: q('正しいほう ' + name) + '\n' + bad });
    assert.equal(r.status, 400, name); assert.ok(r.data.errors.length, name);
  }
  for (const text of ['', '// メモだけ', '## 単元だけ', 'あ\n* い']) assert.equal((await post({ subject: S, text })).status, 400, text);
  const line = await post({ subject: S, text: q(1) + '\n\nQ. あ\n- い\n- う' });
  assert.equal(line.data.errors[0].line, 9);
  assert.equal((await ids()).length, n);
});

test('知らない科目・知らない前提・おかしな値を弾く', async () => {
  const r = await post({ subject: '代数学II', text: q('科目名の打ちまちがい') });
  assert.equal(r.status, 400); assert.ok(r.data.subjects.includes(S));
  assert.equal((await post({ subject: S, text: q('前提', '扱う: 直和\n前提: 存在しない用語') })).status, 400);
  assert.equal((await post({ subject: S, text: q('扱う', '基礎: 試験の用語') + '\n' + q('同じ回の前提', '扱う: 直和\n前提: 試験の用語') })).status, 201);
  assert.equal((await post({ subject: S, text: q('前に足した用語を使う', '扱う: 直和\n前提: 試験の用語') })).status, 201);
  assert.equal((await post({ subject: 'constructor', text: q('科目名ではない') })).status, 400);
  const ok = await post({ subject: '試験の科目', newSubject: true, text: q('新しい科目') });
  assert.equal(ok.status, 201);
  for (const body of ['', '[', 'null', '1', '[]', { subject: S }, { text: q(1) }, { subject: 1, text: q(1) }, { subject: S, text: 1 }, { subject: S, topic: 1, text: q(1) },
    { subject: ' ', text: q(1), newSubject: true }, { subject: 'あ'.repeat(41), text: q(1), newSubject: true }, { subject: 'あ\nい', text: q(1), newSubject: true },
    { subject: S, topic: 'あ'.repeat(61), text: q(1) }, { subject: S, text: q('\u0001') }, { subject: '試験2', newSubject: 'true', text: q(1) }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
});

test('大きすぎる送信と、多すぎる問題を弾く', async () => {
  assert.equal((await post({ subject: S, text: q('あ'.repeat(40000)) })).status, 413);
  assert.equal((await post({ subject: S, text: Array.from({ length: 101 }, (_, i) => q('多い' + i)).join('\n') })).status, 400);
});

test('決めた窓口以外は開いていない', async () => {
  assert.equal((await call('PUT', '', { body: '{}' })).status, 405);
  assert.equal((await call('DELETE', '')).status, 405);
  assert.equal((await call('GET', '/abc')).status, 405);
  for (const p of ['/api', '/api/questions/', '/api/questions/a/b', '/api/other', '/.dev.vars', '/wrangler.jsonc', '/src/worker.js', '/README.md', '/../.dev.vars']) {
    const r = await fetch(BASE + p);
    assert.equal(r.status, 404, p); assert.ok(!(await r.text()).includes(PW), p);
  }
  const evil = await call('GET', '', { pw: null, headers: { Origin: 'https://example.com' } });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
});

test('短い時間に試しすぎると、正しいパスワードでも待たされる', async () => {
  const from = '10.9.9.' + (Date.now() % 250);
  const codes = [];
  for (let i = 0; i < 25; i++) codes.push((await call('DELETE', '/abc', { pw: 'wrong' + i, from })).status);
  assert.equal(codes[0], 401); assert.equal(codes.at(-1), 429);
  assert.equal((await call('DELETE', '/abc', { from })).status, 429);
});
