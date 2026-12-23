// public/questions/ の問題ファイルを、コードとして動かさずに読み取る。
// 問題ファイルは画面ではそのまま JavaScript として動くので、決まった形（README.md の「問題を足す」）以外のものが
// 入っていないかをここで確かめる。形が崩れたファイルは、問題を読まずにまちがいとして返す。
import '../public/format.js';

const { parse } = globalThis.QuizFormat;

const lineOf = (src, pos) => src.slice(0, pos).split('\n').length;

// コメントと空白を読み飛ばす
function skip(src, pos) {
  for (;;) {
    const m = /\s*(?:\/\/[^\n]*)?/y;
    m.lastIndex = pos;
    const r = m.exec(src);
    if (!r || !r[0]) return pos;
    pos += r[0].length;
  }
}

// questions/index.js の一覧を読む。{ names, errors }
export function readIndex(src) {
  let pos = skip(src, 0);
  const head = /QUIZ\.files\(\[/y;
  head.lastIndex = pos;
  if (!head.exec(src)) return { names: [], errors: ['index.js ' + lineOf(src, pos) + '行目：QUIZ.files([ で始まっていません'] };
  pos = skip(src, head.lastIndex);
  const names = [];
  for (;;) {
    const item = /"([A-Za-z0-9_-]+\.js)"\s*(,?)/y;
    item.lastIndex = pos;
    const m = item.exec(src);
    if (!m) break;
    names.push(m[1]);
    pos = skip(src, item.lastIndex);
    if (!m[2]) break;
  }
  const tail = /\]\);/y;
  tail.lastIndex = pos;
  if (!tail.exec(src)) return { names, errors: ['index.js ' + lineOf(src, pos) + '行目：一覧の形が崩れています（"ファイル名.js", を並べ、]); で閉じてください。ファイル名は半角英数字・-・_ だけ）'] };
  pos = skip(src, tail.lastIndex);
  if (pos !== src.length) return { names, errors: ['index.js ' + lineOf(src, pos) + '行目：]); のあとに余計なものがあります'] };
  return { names, errors: [] };
}

// 科目のファイルを読む。{ sources: [{ subject, text, file, line }], errors }
// line は、text の1行目（String.raw` の行）がファイルの何行目か
export function readSubjectFile(file, src) {
  const sources = [], errors = [];
  let pos = skip(src, 0);
  while (pos < src.length) {
    const call = /QUIZ\.add\(\s*"([^"\\\n]+)"\s*,\s*String\.raw`([^`]*)`\s*\);/y;
    call.lastIndex = pos;
    const m = call.exec(src);
    if (!m) {
      errors.push(file + ' ' + lineOf(src, pos) + '行目：QUIZ.add("科目名", String.raw`…`); の形になっていません（問題の中にバッククォート ` がないか確かめてください）');
      return { sources: [], errors };
    }
    const line = lineOf(src, pos + m[0].indexOf('`'));
    const text = m[2];
    if (text.includes('${')) {
      errors.push(file + ' ' + (line + lineOf(text, text.indexOf('${')) - 1) + '行目：問題の中に ${ があります');
      return { sources: [], errors };
    }
    if (text.endsWith('\\')) {
      errors.push(file + ' ' + (line + lineOf(text, text.length) - 1) + '行目：問題の最後が \\ で終わっています');
      return { sources: [], errors };
    }
    sources.push({ subject: m[1].trim(), text, file, line });
    pos = skip(src, call.lastIndex);
  }
  if (!sources.length) errors.push(file + '：QUIZ.add が1つもありません');
  return { sources, errors };
}

// read(パス) は public/questions/ からの相対パスのファイルを文字列で返す（ないときは null）。
// { names, questions, errors }。questions には where（ファイル名と行番号）が付く
export function loadQuestions(read) {
  const errors = [];
  const index = read('index.js');
  if (index == null) return { names: [], questions: [], errors: ['index.js がありません'] };
  const { names, errors: indexErrors } = readIndex(index);
  errors.push(...indexErrors);
  const questions = [];
  for (const file of names) {
    const src = read(file);
    if (src == null) { errors.push(file + ' が見つかりません（index.js の一覧にあるファイル名を確かめてください）'); continue; }
    const r = readSubjectFile(file, src);
    errors.push(...r.errors);
    for (const s of r.sources) {
      const p = parse(s.subject, s.text);
      for (const e of p.errors) errors.push(file + ' ' + (s.line + e.i) + '行目：' + e.msg);
      for (const q of p.questions) questions.push({ ...q, file, where: file + ' ' + (s.line + q.i) + '行目' });
    }
  }
  return { names, questions, errors };
}
