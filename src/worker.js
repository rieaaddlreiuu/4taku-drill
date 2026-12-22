// 問題を外から追加するための窓口（/api/questions）。ほかのファイルは public/ からそのまま配信される。
//   GET    /api/questions       追加された問題の一覧（だれでも読める）
//   POST   /api/questions       追加する（パスワードが要る）
//   DELETE /api/questions/<id>  追加した問題を消す（パスワードが要る。public/questions/ の問題は消せない）
// パスワードは Cloudflare のシークレット ADD_PASSWORD に入れる。コードや設定ファイルには書かない。
import { DurableObject } from 'cloudflare:workers';
import '../public/format.js';
import catalog from './catalog.json';  // 問題ファイルにある科目・用語・問題の id（scripts/catalog.mjs が作る）

const { parse, format } = globalThis.QuizFormat;

const MIN_PASSWORD = 16;          // これより短いパスワードでは、窓口を開けない
const MAX_BODY = 100 * 1024;      // 1回に送れる大きさ（バイト）
const MAX_PER_REQUEST = 100;      // 1回に追加できる問題数
const MAX_TOTAL = 3000;           // 追加した問題の合計の上限
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const json = (status, body, headers) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
});
const fail = (status, error, more, headers) => json(status, { error, ...more }, headers);

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (e) {
      console.error(e);
      return fail(500, 'サーバーの中で失敗しました（' + String(e && e.message || e).slice(0, 150) + '）');
    }
  },
};

async function handle(request, env) {
  const { pathname } = new URL(request.url);
  const m = pathname.match(/^\/api\/questions(?:\/([0-9a-z]{1,20}))?$/);
  if (!m) return new Response('Not Found', { status: 404 });
  const id = m[1];
  // 保存場所に頼む。デプロイの直後などに切れたときは、つなぎ直して一度だけやり直す（どの操作も、2回届いても結果は同じ）
  const connect = () => env.STORE.get(env.STORE.idFromName('main'), { locationHint: 'apac' });
  const store = async run => {
    try { return await run(connect()); } catch (e) { if (!e.retryable || e.overloaded) throw e; return run(connect()); }
  };

  if (request.method === 'GET' && !id) return json(200, { questions: await store(s => s.list()) });

  const adding = request.method === 'POST' && !id;
  const removing = request.method === 'DELETE' && id;
  if (!adding && !removing) return fail(405, 'この操作はできません', null, { Allow: id ? 'DELETE' : 'GET, POST' });

  // ここから先は書き込みなので、パスワードを確かめる
  const password = (env.ADD_PASSWORD || '').trim();
  if (password.length < MIN_PASSWORD) return fail(503, '追加用のパスワードが、サーバーに設定されていません（' + MIN_PASSWORD + '文字以上が必要です）');
  const { success } = await env.WRITE_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
  if (!success) return fail(429, '短い時間に試しすぎです。1分ほど待ってください', null, { 'Retry-After': '60' });
  const given = (request.headers.get('Authorization') || '').match(/^Bearer +(.+)$/i);
  if (!given || !(await same(given[1].trim(), password))) return fail(401, 'パスワードが違います', null, { 'WWW-Authenticate': 'Bearer' });

  if (removing) return (await store(s => s.remove(id))) ? json(200, { removed: id }) : fail(404, '追加した問題の中に見つかりません');

  if (+request.headers.get('Content-Length') > MAX_BODY) return fail(413, '一度に送れる大きさを超えています');
  const raw = await request.arrayBuffer();
  if (raw.byteLength > MAX_BODY) return fail(413, '一度に送れる大きさを超えています');
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); } catch (e) { return fail(400, 'JSON として読み取れません'); }
  if (!body || typeof body !== 'object') return fail(400, 'JSON として読み取れません');
  const { status, ...result } = await store(s => s.add({ subject: body.subject, topic: body.topic, text: body.text, newSubject: body.newSubject === true }));
  return json(status, result);
}

// 文字列が同じかを、どこまで合っていたかが時間からわからない方法で比べる
async function same(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map(s => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

// 追加された問題を入れておく場所（SQLite つきの Durable Object。サイト全体で1つだけ使う）
export class QuestionStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS questions (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      subject TEXT NOT NULL, topic TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL)`);
  }

  list() {
    return this.sql.exec('SELECT id, subject, topic, text, created_at AS createdAt FROM questions ORDER BY seq').toArray();
  }

  remove(id) {
    return this.sql.exec('DELETE FROM questions WHERE id = ?', id).rowsWritten > 0;
  }

  // 1つでもまちがいがあれば、何も追加しない。すでにある問題は数に入れずにとばす（同じ内容を送り直しても増えない）
  add({ subject, topic, text, newSubject }) {
    const no = (error, more) => ({ status: 400, error, ...more });
    if (typeof subject !== 'string' || typeof text !== 'string' || (topic != null && typeof topic !== 'string')) return no('subject（科目名）と text（問題）を文字列で送ってください');
    subject = subject.trim();
    topic = (topic || '').trim();
    if (!subject || subject.length > 40 || /[\n\r\t]/.test(subject) || CONTROL.test(subject)) return no('科目名は1〜40文字にしてください');
    if (topic.length > 60 || /[\n\r\t]/.test(topic) || CONTROL.test(topic)) return no('単元名は60文字までにしてください');
    if (CONTROL.test(text)) return no('問題に、使えない制御文字が入っています');

    const { questions, errors } = parse(subject, text, topic);
    if (errors.length) return no('問題の書き方にまちがいがあります', { errors: errors.map(e => ({ line: e.i + 1, message: e.msg })) });
    if (!questions.length) return no('問題がありません（Q. で始まる行から書いてください）');
    if (questions.length > MAX_PER_REQUEST) return no('一度に追加できるのは ' + MAX_PER_REQUEST + '問までです');

    const base = Object.hasOwn(catalog, subject) ? catalog[subject] : null;
    const subjects = [...new Set(Object.keys(catalog).concat(this.sql.exec('SELECT DISTINCT subject FROM questions').toArray().map(r => r.subject)))];
    if (!subjects.includes(subject) && !newSubject) return no('「' + subject + '」という科目はありません。新しい科目として足すなら newSubject を true にしてください', { subjects });

    // 前提の用語は、同じ科目のどこか（今回送った分も含む）で扱われていないといけない
    const terms = new Set((base ? base.terms : []).concat(questions.flatMap(q => q.about)));
    for (const { text: t } of this.sql.exec('SELECT text FROM questions WHERE subject = ?', subject)) {
      const m = t.match(/^(?:扱う|基礎): (.+)$/m);
      if (m) m[1].split(', ').forEach(x => terms.add(x));
    }
    const lost = questions.flatMap(q => q.pre.filter(p => !terms.has(p)).map(p => ({ line: q.i + 1, message: '前提「' + p + '」を扱う問題がありません。用語名をそろえてください（Q. ' + q.head + '…）' })));
    if (lost.length) return no('前提の用語が見つかりません', { errors: lost });

    const have = new Set(base ? base.ids : []);
    const fresh = questions.filter(q => !have.has(q.id) && have.add(q.id) && !this.sql.exec('SELECT 1 FROM questions WHERE id = ?', q.id).toArray().length);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM questions').one().n + fresh.length > MAX_TOTAL) return no('追加できる問題の合計（' + MAX_TOTAL + '問）を超えます');
    const now = Date.now();
    this.ctx.storage.transactionSync(() => {
      for (const q of fresh) this.sql.exec('INSERT INTO questions (id, subject, topic, text, created_at) VALUES (?, ?, ?, ?, ?)', q.id, q.subject, q.topic, format(q), now);
    });
    return { status: fresh.length ? 201 : 200, added: fresh.map(q => q.id), skipped: questions.length - fresh.length };
  }
}
