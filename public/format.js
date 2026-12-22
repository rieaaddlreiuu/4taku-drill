'use strict';
// 問題の書き方（README.md）を読み取る部分。
// 画面（app.js）とサーバー（src/worker.js）の両方で使うので、ブラウザだけの機能（document など）はここに書かない。
(root => {
  // テキストを読み取り、{ questions, errors } を返す。errors の i は、テキストの何行目か（0 から）
  // firstTopic は、最初の「## 単元名」より前にある問題の単元
  function parse(subject, text, firstTopic) {
    const questions = [], errors = [];
    let topic = firstTopic || 'その他';
    let cur = null;

    const finish = () => {
      if (!cur) return;
      const q = cur; cur = null;
      const head = q.stmt.join(' ').slice(0, 24);
      const bad = msg => { errors.push({ i: q.i, msg: msg + '（Q. ' + head + '…）' }); };
      const nOk = q.choices.filter(c => c.ok).length;
      if (!q.stmt.length) return bad('問題文が空です');
      if (q.choices.length < 2) return bad('選択肢が2つ以上ありません');
      if (q.choices.length > 6) return bad('選択肢が7つ以上あります');
      if (nOk === 0) return bad('正解（* で始まる行）がありません');
      if (nOk > 1) return bad('正解（* で始まる行）が2つ以上あります');
      if (new Set(q.choices.map(c => c.text)).size !== q.choices.length) return bad('同じ選択肢が2つあります');
      const stmt = q.stmt.join('\n');
      const answer = q.choices.findIndex(c => c.ok);
      // 記録は id で覚えている。id の作り方を変えると、これまでの記録がすべて消えるので変えない
      const id = hash(subject + '\u0001' + stmt + '\u0001' + q.choices[answer].text);
      questions.push({ id, subject, topic: q.topic, stmt, choices: q.choices.map(c => c.text), answer, expl: q.expl.join('\n'),
        about: q.about, pre: q.pre, basic: q.basic, i: q.i, head });
    };

    text.split(/\r?\n/).forEach((raw, i) => {
      const t = raw.trim();
      if (!t || t.startsWith('//')) return;
      let m;
      if ((m = t.match(/^##\s+(.+)$/))) { finish(); topic = m[1].trim(); return; }
      if ((m = t.match(/^Q[.．:：]\s*(.*)$/))) { finish(); cur = { i, topic, stmt: m[1] ? [m[1]] : [], choices: [], expl: [], about: [], pre: [], basic: false }; return; }
      if (!cur) { errors.push({ i, msg: '問題（Q. で始まる行）より前にある行です「' + t.slice(0, 20) + '」' }); return; }
      // 扱う: その問題が確かめる用語 / 基礎: 扱うと同じで、その用語だけを確かめる易しい問題 / 前提: 解くのに要る用語（おまかせの出題で使う）
      if ((m = t.match(/^(扱う|基礎|前提)\s*[:：]\s*(.*)$/))) {
        const names = m[2].split(/\s*[,、，]\s*/).map(x => x.trim()).filter(Boolean);
        (m[1] === '前提' ? cur.pre : cur.about).push(...names);
        if (m[1] === '基礎') cur.basic = true;
        return;
      }
      if ((m = t.match(/^([*\-])\s+(.+)$/)) && !cur.expl.length) { cur.choices.push({ ok: m[1] === '*', text: m[2].trim() }); return; }
      if ((m = t.match(/^>\s?(.*)$/))) { cur.expl.push(m[1]); return; }
      if (cur.expl.length && /^\*\s/.test(t)) { errors.push({ i, msg: '解説のあとに選択肢があります。次の問題なら Q. から書き始めてください「' + t.slice(0, 20) + '」' }); return; }
      if (cur.expl.length) { cur.expl.push(t); return; }
      if (!cur.choices.length) { cur.stmt.push(t); return; }
      errors.push({ i, msg: '選択肢のあとに、* - > のどれでも始まらない行があります「' + t.slice(0, 20) + '」' });
    });
    finish();
    return { questions, errors };
  }

  // 読み取った1問を、同じ書き方のテキストに戻す
  function format(q) {
    const lines = q.stmt.split('\n');
    lines[0] = 'Q. ' + lines[0];
    q.choices.forEach((c, i) => lines.push((i === q.answer ? '* ' : '- ') + c));
    if (q.expl) q.expl.split('\n').forEach(l => lines.push('> ' + l));
    if (q.about.length) lines.push((q.basic ? '基礎: ' : '扱う: ') + q.about.join(', '));
    if (q.pre.length) lines.push('前提: ' + q.pre.join(', '));
    return lines.join('\n');
  }

  function hash(str) {  // cyrb53
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  root.QuizFormat = { parse, format };
})(globalThis);
