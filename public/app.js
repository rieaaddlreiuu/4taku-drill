'use strict';
// 4択ドリル本体。問題は questions/*.js が QUIZ.add() で渡すテキストを、ここで読み取る（書き方は README.md）。
(() => {
  const KEY = '4taku-drill:v1';
  const COUNTS = [10, 20, 50, 0];  // 0 は「すべて」
  const MODES = [['all', 'すべて'], ['new', 'まだ解いていない'], ['wrong', '前回まちがえた'], ['auto', 'おまかせ']];

  const sources = [];     // QUIZ.add で渡されたもの {subject, text, file, line}
  const loadErrors = [];  // ファイルを読めなかったときのメッセージ
  let fileList = [];
  let Q = [];             // 読み取れた問題
  let subjects = [];      // [{name, topics:[{name, key, qs}]}]
  let concepts = new Map(); // 用語 { key, subject, name, qs, pre, order }（キーは「科目\u0001用語」）
  let parseErrors = [];

  const $app = document.getElementById('app');
  const store = loadStore();
  const view = { name: 'loading', session: null };

  // ---------- 問題ファイルから呼ばれる ----------
  window.QUIZ = {
    add(subject, text) {
      const script = document.currentScript;
      const file = script ? (script.getAttribute('src') || '').replace(/^.*\//, '') : '';
      sources.push({ subject: String(subject).trim(), text: String(text), file, line: callerLine(file) });
    },
    files(list) {
      fileList = list.slice();
      let pending = fileList.length;
      if (!pending) return init();
      const done = () => { if (--pending === 0) init(); };
      for (const name of fileList) {
        const s = document.createElement('script');
        s.src = 'questions/' + name;
        s.async = false;  // 一覧の順に実行する
        s.onload = done;
        s.onerror = () => { loadErrors.push(name + ' が見つかりません（questions/index.js のファイル名を確かめてください）'); done(); };
        document.head.appendChild(s);
      }
    },
  };

  // QUIZ.add を呼んだ行の番号（エラー表示用。分からなければ null）
  function callerLine(file) {
    if (!file) return null;
    try {
      const frame = (new Error().stack || '').split('\n').find(l => l.includes(file));
      const m = frame && frame.match(/:(\d+):\d+\)?\s*$/);
      return m ? +m[1] : null;
    } catch (e) { return null; }
  }

  window.addEventListener('error', e => {
    if (e.filename && e.filename.includes('/questions/')) {
      const f = decodeURIComponent(e.filename.replace(/^.*\//, ''));
      loadErrors.push(f + ' ' + e.lineno + '行目：' + e.message);
    }
  });

  // ---------- 読み取り ----------
  function init() {
    for (const name of fileList) {
      if (!sources.some(s => s.file === name) && !loadErrors.some(m => m.startsWith(name + ' '))) {
        loadErrors.push(name + ' から問題を読み取れませんでした（文中にバッククォート ` や ${ がないか、QUIZ.add の形が崩れていないか確かめてください）');
      }
    }
    parseAll();
    renderHome();
  }

  function parseAll() {
    Q = []; parseErrors = [];
    const seen = new Set();
    for (const src of sources) {
      const lines = src.text.split(/\r?\n/);
      const where = i => src.file + (src.line != null ? ' ' + (src.line + i) + '行目' : '');
      let topic = 'その他';
      let cur = null;

      const finish = () => {
        if (!cur) return;
        const q = cur; cur = null;
        const head = q.stmt.join(' ').slice(0, 24);
        const bad = msg => { parseErrors.push(where(q.i) + '：' + msg + '（Q. ' + head + '…）'); };
        const nOk = q.choices.filter(c => c.ok).length;
        if (!q.stmt.length) return bad('問題文が空です');
        if (q.choices.length < 2) return bad('選択肢が2つ以上ありません');
        if (q.choices.length > 6) return bad('選択肢が7つ以上あります');
        if (nOk === 0) return bad('正解（* で始まる行）がありません');
        if (nOk > 1) return bad('正解（* で始まる行）が2つ以上あります');
        if (new Set(q.choices.map(c => c.text)).size !== q.choices.length) return bad('同じ選択肢が2つあります');
        const stmt = q.stmt.join('\n');
        const answer = q.choices.findIndex(c => c.ok);
        const id = hash(src.subject + '\u0001' + stmt + '\u0001' + q.choices[answer].text);
        if (seen.has(id)) return bad('同じ問題がすでにあります');
        seen.add(id);
        Q.push({ id, subject: src.subject, topic: q.topic, stmt, choices: q.choices.map(c => c.text), answer, expl: q.expl.join('\n'),
          about: q.about, pre: q.pre, basic: !!q.basic, where: where(q.i), head });
      };

      lines.forEach((raw, i) => {
        const t = raw.trim();
        if (!t || t.startsWith('//')) return;
        let m;
        if ((m = t.match(/^##\s+(.+)$/))) { finish(); topic = m[1].trim(); return; }
        if ((m = t.match(/^Q[.．:：]\s*(.*)$/))) { finish(); cur = { i, topic, stmt: m[1] ? [m[1]] : [], choices: [], expl: [], about: [], pre: [] }; return; }
        if (!cur) { parseErrors.push(where(i) + '：問題（Q. で始まる行）より前にある行です「' + t.slice(0, 20) + '」'); return; }
        // 扱う: その問題が確かめる用語 / 基礎: 扱うと同じで、その用語だけを確かめる易しい問題 / 前提: 解くのに要る用語（おまかせの出題で使う）
        if ((m = t.match(/^(扱う|基礎|前提)\s*[:：]\s*(.*)$/))) {
          const names = m[2].split(/\s*[,、，]\s*/).map(x => x.trim()).filter(Boolean);
          (m[1] === '前提' ? cur.pre : cur.about).push(...names);
          if (m[1] === '基礎') cur.basic = true;
          return;
        }
        if ((m = t.match(/^([*\-])\s+(.+)$/)) && !cur.expl.length) { cur.choices.push({ ok: m[1] === '*', text: m[2].trim() }); return; }
        if ((m = t.match(/^>\s?(.*)$/))) { cur.expl.push(m[1]); return; }
        if (cur.expl.length) { cur.expl.push(t); return; }
        if (!cur.choices.length) { cur.stmt.push(t); return; }
        parseErrors.push(where(i) + '：選択肢のあとに、* - > のどれでも始まらない行があります「' + t.slice(0, 20) + '」');
      });
      finish();
    }

    // 科目・単元ごとにまとめる（出てきた順）
    subjects = [];
    for (const q of Q) {
      let s = subjects.find(x => x.name === q.subject);
      if (!s) subjects.push(s = { name: q.subject, topics: [] });
      let t = s.topics.find(x => x.name === q.topic);
      if (!t) s.topics.push(t = { name: q.topic, key: q.subject + '\u0001' + q.topic, qs: [] });
      t.qs.push(q);
    }

    // 用語ごとにまとめる。用語の前提は、その用語を扱う問題の前提を合わせたもの。
    // 用語の順（学ぶ順）は、その用語の基礎問題がファイルに出てくる順（基礎問題がなければ、最初に扱う問題の順）
    concepts = new Map();
    Q.forEach((q, qi) => q.about.forEach(name => {
      const key = ck(q.subject, name);
      let c = concepts.get(key);
      if (!c) concepts.set(key, c = { key, subject: q.subject, name, qs: [], pre: [], order: qi, hasBasic: false });
      if (q.basic && !c.hasBasic) { c.order = qi; c.hasBasic = true; }
      c.qs.push(q);
    }));
    Q.forEach(q => q.about.forEach(name => {
      const c = concepts.get(ck(q.subject, name));
      q.pre.forEach(p => { if (p !== name && !c.pre.includes(p)) c.pre.push(p); });
    }));
    for (const q of Q) {
      for (const p of q.pre) {
        if (!concepts.has(ck(q.subject, p))) parseErrors.push(q.where + '：前提「' + p + '」を扱う問題がありません（扱う: ' + p + ' の問題を足すか、用語名をそろえてください）（Q. ' + q.head + '…）');
      }
    }
    concepts.forEach(c => c.pre.sort((a, b) => (concepts.get(ck(c.subject, a)) || { order: 1e9 }).order - (concepts.get(ck(c.subject, b)) || { order: 1e9 }).order));
  }

  const ck = (subject, name) => subject + '\u0001' + name;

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

  // ---------- 記録 ----------
  function loadStore() {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* 壊れていたら作り直す */ }
    if (!o || typeof o !== 'object') o = {};
    o.q = o.q && typeof o.q === 'object' ? o.q : {};
    o.d = o.d && typeof o.d === 'object' ? o.d : {};  // 日ごとの回答数 { "2026-12-15": {n, c} }
    o.k = o.k && typeof o.k === 'object' ? o.k : {};  // 用語ごとの記録 { "科目\u0001用語": {n, c, s（続けて正解した回数）, t} }
    o.s = Object.assign({ off: [], open: [], mode: 'all', count: 20, theme: null }, o.s);  // theme が null なら OS の設定に合わせる
    return o;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* 保存できない環境では記録しない */ } }

  function record(q, ok) {
    const r = store.q[q.id] || (store.q[q.id] = { n: 0, c: 0, last: 0 });
    r.n++; if (ok) r.c++;
    r.last = ok ? 1 : 0;
    r.t = Date.now();
    const day = store.d[dayKey()] || (store.d[dayKey()] = { n: 0, c: 0 });
    day.n++; if (ok) day.c++;
    for (const name of q.about) {
      const key = ck(q.subject, name);
      const k = store.k[key] || (store.k[key] = { n: 0, c: 0, s: 0 });
      k.n++;
      if (ok) { k.c++; k.s++; } else k.s = 0;
      k.t = Date.now();
    }
    save();
  }

  // 用語の状態。4択は当てずっぽうでも当たるので、2回続けて正解したら「わかっている」とする
  //   ok: わかっている / weak: まちがえたあと、まだ2回続けて正解していない / once: 1回だけ正解 / new: まだ解いていない
  function cstat(key) {
    const k = store.k[key];
    if (!k || !k.n) return 'new';
    if (k.s >= 2) return 'ok';
    if (k.n > k.c) return 'weak';
    return 'once';
  }
  const CSTAT_LABEL = { ok: 'わかっている', weak: 'あやしい', once: '1回正解', new: 'まだ' };

  function dayKey(d = new Date()) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function dayLabel(key) {
    const [y, m, d] = key.split('-').map(Number);
    const w = '日月火水木金土'[new Date(y, m - 1, d).getDay()];
    return (y !== new Date().getFullYear() ? y + '年' : '') + m + '月' + d + '日（' + w + '）';
  }

  function inMode(q, mode) {
    if (mode === 'auto') return q.about.length > 0;
    const r = store.q[q.id];
    if (mode === 'new') return !r || !r.n;
    if (mode === 'wrong') return !!r && r.n > 0 && r.last === 0;
    return true;
  }
  function selectedQs() {
    const off = new Set(store.s.off);
    return Q.filter(q => !off.has(q.subject + '\u0001' + q.topic));
  }
  // solved: 1回以上解いた問題、wrong / lastOk: 最後の答えがまちがい / 正解だった問題、n / c: のべの回答数と正解数
  function stats(qs) {
    let solved = 0, wrong = 0, lastOk = 0, n = 0, c = 0;
    for (const q of qs) {
      const r = store.q[q.id];
      if (!r || !r.n) continue;
      solved++;
      if (r.last === 0) wrong++; else lastOk++;
      n += r.n; c += r.c;
    }
    return { total: qs.length, solved, wrong, lastOk, n, c };
  }
  const pct = (c, n) => n ? Math.round(100 * c / n) + '%' : '<span class="zero">—</span>';

  // ---------- 表示の補助 ----------
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // _{..} ^{..} と、1文字の _x ^x を下付き・上付きにする。\_ \^ はそのまま出す
  function fmt(s) {
    let h = esc(s).replace(/\\_/g, '\u0001').replace(/\\\^/g, '\u0002');
    let prev;
    do {
      prev = h;
      h = h.replace(/([_^])\{([^{}]*)\}/g, (m, k, x) => k === '_' ? '<sub>' + x + '</sub>' : '<sup>' + x + '</sup>');
    } while (h !== prev);
    h = h.replace(/([_^])([^\s{}<&\u0001\u0002、。，．）)])/gu, (m, k, x) => k === '_' ? '<sub>' + x + '</sub>' : '<sup>' + x + '</sup>');
    // f̂ や x̄ のような結合文字は、記号の位置がずれない書体で出す（ȳ のような合成済みの文字も分解してそろえる）
    h = h.replace(/[\u00C0-\u024F]/g, ch => ch.normalize('NFD'));
    h = h.replace(/[\p{L}\p{N}][\u0300-\u036f]+/gu, m => '<span class="cm">' + m + '</span>');
    return h.replace(/\u0001/g, '_').replace(/\u0002/g, '^').replace(/\n/g, '<br>');
  }
  function shuffle(a) {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const num = n => n ? String(n) : '<span class="zero">0</span>';

  // ---------- トップ ----------
  function renderHome() {
    view.name = 'home';
    setNav('home');
    const off = new Set(store.s.off);
    const open = new Set(store.s.open);
    const errs = loadErrors.concat(parseErrors);
    let h = '';

    if (errs.length) {
      h += '<section class="notice"><h2>問題ファイルに直すところがあります（その問題は出題されません）</h2><ul>' +
        errs.map(m => '<li>' + esc(m) + '</li>').join('') + '</ul></section>';
    }

    if (!Q.length) {
      $app.innerHTML = h + '<p>問題がありません。questions/ に問題ファイルを置き、questions/index.js に書き足してください。</p>';
      return;
    }

    h += '<h2>出題する範囲</h2>' +
      '<div class="tools"><button class="link" data-act="all">すべて選ぶ</button><button class="link" data-act="none">すべて外す</button></div>' +
      '<table class="scope"><thead><tr><th>科目・単元</th><th>問題</th><th>解いた</th><th>前回まちがい</th><th class="hide-sp"></th></tr></thead>';

    subjects.forEach((s, si) => {
      const all = s.topics.flatMap(t => t.qs);
      const st = stats(all);
      const nOn = s.topics.filter(t => !off.has(t.key)).length;
      const isOpen = open.has(s.name);
      h += '<tbody>' +
        '<tr class="subj"><td><label><input type="checkbox" data-subj="' + si + '"' + (nOn === s.topics.length ? ' checked' : '') +
        (nOn > 0 && nOn < s.topics.length ? ' data-mixed' : '') + '>' + esc(s.name) + '</label> ' +
        '<button class="toggle" data-toggle="' + si + '" aria-expanded="' + isOpen + '">単元' + (isOpen ? '▾' : '▸') + '</button></td>' +
        '<td>' + st.total + '</td><td>' + num(st.solved) + '</td><td>' + num(st.wrong) + '</td><td class="hide-sp"></td></tr>';
      s.topics.forEach(t => {
        const tt = stats(t.qs);
        h += '<tr class="topic"' + (isOpen ? '' : ' hidden') + '><td><label><input type="checkbox" data-topic="' + esc(t.key) + '"' +
          (off.has(t.key) ? '' : ' checked') + '>' + fmt(t.name) + '</label></td>' +
          '<td>' + tt.total + '</td><td>' + num(tt.solved) + '</td><td>' + num(tt.wrong) + '</td><td class="hide-sp"></td></tr>';
      });
      h += '</tbody>';
    });
    const tot = stats(Q);
    h += '<tbody><tr class="total"><td>合計</td><td>' + tot.total + '</td><td>' + tot.solved + '</td><td>' + tot.wrong + '</td><td class="hide-sp"></td></tr></tbody></table>';

    const sel = selectedQs();
    const pool = sel.filter(q => inMode(q, store.s.mode));
    const count = store.s.count;
    h += '<h2>出題のしかた</h2><div class="opt">' +
      '<span class="opt-l">問題</span><div class="seg">' +
      MODES.map(([v, label]) => '<label><input type="radio" name="mode" value="' + v + '"' + (store.s.mode === v ? ' checked' : '') + '><span>' +
        label + '（' + sel.filter(q => inMode(q, v)).length + '）</span></label>').join('') + '</div>' +
      '<span class="opt-l">問題数</span><div class="seg">' +
      COUNTS.map(c => '<label><input type="radio" name="count" value="' + c + '"' + (count === c ? ' checked' : '') + '><span>' +
        (c ? c + '問' : 'すべて') + '</span></label>').join('') + '</div></div>';

    const n = count ? Math.min(count, pool.length) : pool.length;
    const auto = store.s.mode === 'auto';
    const goText = !pool.length
      ? (auto ? '範囲に、おまかせで出せる問題（用語の印が付いた問題）がありません。いまは代数学Ⅱだけです' : '対象の問題がありません')
      : auto ? (count || pool.length) + '問。まちがえたら前提の用語へ下りて、わかるところから積み直します'
      : '対象の ' + pool.length + '問から ' + n + '問';
    h += '<p class="go"><button class="btn primary" data-act="start"' + (pool.length ? '' : ' disabled') + '>始める</button>' +
      '<span class="sub">' + goText + '</span></p>';

    $app.innerHTML = h;
    $app.querySelectorAll('input[data-mixed]').forEach(el => { el.indeterminate = true; });
  }

  // ---------- 記録 ----------
  function renderStats() {
    view.name = 'stats';
    setNav('stats');
    const open = new Set(store.s.open);
    const tot = stats(Q);
    let h = '<h2>全体</h2><p class="summary">';
    h += tot.n
      ? Q.length + '問のうち ' + tot.solved + '問を解き、' + tot.lastOk + '問は前回正解しています。のべ ' + tot.n + '回答えて、正答率は ' + Math.round(100 * tot.c / tot.n) + '% です。'
      : 'まだ1問も解いていません。';
    h += '</p>';

    const row = (cls, name, st, hidden) => '<tr class="' + cls + '"' + (hidden ? ' hidden' : '') + '><td>' + name + '</td>' +
      '<td>' + num(st.solved) + '<span class="of"> / ' + st.total + '</span></td><td>' + num(st.lastOk) + '</td><td>' + pct(st.c, st.n) + '</td></tr>';
    h += '<h2>科目・単元ごと</h2><table class="scope stats"><thead><tr><th>科目・単元</th><th>解いた</th><th>前回正解</th><th>正答率</th></tr></thead>';
    subjects.forEach((s, si) => {
      const isOpen = open.has(s.name);
      h += '<tbody>' + row('subj', esc(s.name) + ' <button class="toggle" data-toggle="' + si + '" aria-expanded="' + isOpen + '">単元' + (isOpen ? '▾' : '▸') + '</button>', stats(s.topics.flatMap(t => t.qs)), false);
      s.topics.forEach(t => { h += row('topic', fmt(t.name), stats(t.qs), !isOpen); });
      h += '</tbody>';
    });
    h += '<tbody>' + row('total', '合計', tot, false) + '</tbody></table>';
    h += '<p class="note">正答率は、同じ問題を何回か解いたときも1回ずつ数えたものです。</p>';

    // 用語ごとの状態（用語の印が付いた科目だけ）
    subjects.forEach(s => {
      const list = [...concepts.values()].filter(c => c.subject === s.name).sort((a, b) => a.order - b.order);
      if (!list.length) return;
      const cnt = { ok: 0, weak: 0, once: 0, new: 0 };
      list.forEach(c => cnt[cstat(c.key)]++);
      h += '<h2>用語ごと（' + esc(s.name) + '）</h2><p class="summary">' + list.length + '語のうち、わかっている ' + cnt.ok + '・あやしい ' + cnt.weak +
        '・1回正解 ' + cnt.once + '・まだ ' + cnt.new + '。2回続けて正解すると「わかっている」になります。</p>' +
        '<table class="scope terms"><thead><tr><th>用語</th><th>状態</th><th>正解 / 回答</th></tr></thead><tbody>' +
        list.map(c => {
          const st = cstat(c.key), k = store.k[c.key] || { n: 0, c: 0 };
          return '<tr class="st-' + st + '"><td>' + fmt(c.name) + '</td><td>' + CSTAT_LABEL[st] + '</td><td>' +
            (k.n ? k.c + '<span class="of"> / ' + k.n + '</span>' : '<span class="zero">—</span>') + '</td></tr>';
        }).join('') + '</tbody></table>';
    });

    const days = Object.keys(store.d).filter(k => store.d[k].n).sort().reverse().slice(0, 30);
    h += '<h2>日ごとの記録</h2>';
    h += days.length
      ? '<table class="scope days"><thead><tr><th>日付</th><th>答えた</th><th>正解</th><th>正答率</th></tr></thead><tbody>' +
        days.map(k => { const d = store.d[k]; return '<tr><td>' + dayLabel(k) + '</td><td>' + d.n + '</td><td>' + d.c + '</td><td>' + pct(d.c, d.n) + '</td></tr>'; }).join('') +
        '</tbody></table>'
      : '<p class="sub">まだ記録がありません。</p>';

    if (tot.n) h += '<p class="foot"><button class="link" data-act="reset">記録を消す</button></p>';
    $app.innerHTML = h;
  }

  function setNav(name) {
    document.querySelectorAll('.nav a').forEach(a => {
      if (a.dataset.nav === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  function setTopic(key, on) {
    const off = new Set(store.s.off);
    if (on) off.delete(key); else off.add(key);
    store.s.off = [...off];
  }

  // トップか記録の画面を描き直し、操作していた部品にフォーカスを戻す
  function rerender() {
    const a = document.activeElement;
    let sel = null;
    if (a && $app.contains(a)) {
      if (a.dataset.topic != null) sel = 'input[data-topic="' + CSS.escape(a.dataset.topic) + '"]';
      else if (a.dataset.subj != null) sel = 'input[data-subj="' + a.dataset.subj + '"]';
      else if (a.dataset.toggle != null) sel = 'button[data-toggle="' + a.dataset.toggle + '"]';
      else if (a.dataset.act) sel = 'button[data-act="' + a.dataset.act + '"]';
      else if (a.name) sel = 'input[name="' + a.name + '"][value="' + CSS.escape(a.value) + '"]';
    }
    if (view.name === 'stats') renderStats(); else renderHome();
    const el = sel && $app.querySelector(sel);
    if (el) el.focus({ preventScroll: true });
  }

  // ---------- 出題 ----------
  const makeItem = (q, note) => ({ q, order: shuffle(q.choices.map((_, i) => i)), picked: null, note: note || '' });

  function start(list) {
    if (!list && store.s.mode === 'auto') return startAuto();
    let pool = list ? list.slice() : selectedQs().filter(q => inMode(q, store.s.mode));
    shuffle(pool);
    if (!list && store.s.count) pool = pool.slice(0, store.s.count);
    if (!pool.length) return;
    view.session = { items: pool.map(q => makeItem(q)), i: 0 };
    renderQuiz();
    window.scrollTo(0, 0);
  }

  // ---------- おまかせ：まちがえたら前提の用語へ下り、わかるところから積み直す ----------
  // stack には「前提を確かめている途中の問題」を積む。{ subject, about（その問題の用語）, q, pending（まだ確かめていない前提）, tries }
  function startAuto() {
    const range = selectedQs().filter(q => q.about.length);
    if (!range.length) return;
    const s = { auto: true, items: [], i: 0, target: store.s.count || range.length, stack: [], passed: new Set(), stuck: new Set(), fails: {}, range };
    const first = autoNext(s);
    if (!first) return;
    s.items.push(first);
    view.session = s;
    renderQuiz();
    window.scrollTo(0, 0);
  }

  function autoNext(s) {
    while (s.stack.length) {
      const f = s.stack[s.stack.length - 1];
      // わかっている前提、この回ですでに正解した前提、2回試しても正解しなかった前提は先へ進める
      while (f.pending.length) {
        const key = ck(f.subject, f.pending[0]);
        if (cstat(key) === 'ok' || s.passed.has(key) || s.stuck.has(key) || (f.tries[f.pending[0]] || 0) >= 2 || !concepts.has(key)) f.pending.shift();
        else break;
      }
      if (f.pending.length) {
        const name = f.pending[0];
        f.tries[name] = (f.tries[name] || 0) + 1;
        const q = pickFor(s, f.subject, name);
        if (q) return makeItem(q, '前の問題の前提「' + name + '」を確かめます');
        f.pending.shift();
        continue;
      }
      // 前提を確かめ終えたので、元の用語に戻る（できれば別の問題で）。元の用語がこの回で2回まちがえた用語なら戻らない
      s.stack.pop();
      if (s.stuck.has(ck(f.subject, f.about))) continue;
      const q = pickFor(s, f.subject, f.about, f.q) || f.q;
      return makeItem(q, '前提を確かめたので、「' + f.about + '」に戻ります');
    }
    const c = chooseConcept(s);
    if (c) {
      const q = pickFor(s, c.subject, c.name);
      if (q) return makeItem(q);
    }
    // 残りの用語がどれも、この回で2回まちがえた用語の先にあるなら、問題を続けても身につかないので区切る
    if (s.stuck.size) { s.endedStuck = true; return null; }
    // 範囲の用語がすべてわかっているときは、前に解いてから時間がたった問題を復習する
    const recent = new Set(s.items.slice(-4).map(x => x.q.id));
    const rest = s.range.filter(q => !recent.has(q.id));
    if (!rest.length) return null;
    const lastT = q => (store.q[q.id] && store.q[q.id].t) || 0;
    return makeItem(shuffle(rest.slice()).sort((a, b) => lastT(a) - lastT(b))[0]);
  }

  // 次に取り組む用語を選ぶ。あやしい用語 → まだの用語 → 1回だけ正解した用語の順で、
  // その用語の前提にあやしい・まだの用語があれば、先にそちらへ下りる（範囲の外の単元の前提にも下りる）
  function chooseConcept(s) {
    const keys = new Set();
    s.range.forEach(q => q.about.forEach(name => keys.add(ck(q.subject, name))));
    const list = [...keys].map(k => concepts.get(k)).filter(Boolean).sort((a, b) => a.order - b.order);
    const recent = new Set(s.items.slice(-3).flatMap(x => x.q.about.map(name => ck(x.q.subject, name))));
    // この回で2回まちがえた用語（stuck）と、直前に出した用語は後回しにする。
    // 下りた先が後回しの用語なら、その用語に頼る用語もとばして、別の用語を選ぶ
    const allows = [k => !recent.has(k) && !s.stuck.has(k), k => !s.stuck.has(k)];
    for (const allow of allows) {
      for (const want of ['weak', 'new', 'once']) {
        for (const c of list) {
          if (cstat(c.key) !== want) continue;
          const t = descend(c, new Set());
          if (allow(t.key)) return t;
        }
      }
    }
    return null;
  }
  function descend(c, seen) {
    seen.add(c.key);
    for (const p of c.pre) {
      const pc = concepts.get(ck(c.subject, p));
      if (!pc || seen.has(pc.key)) continue;
      const st = cstat(pc.key);
      if (st === 'weak' || st === 'new') return descend(pc, seen);
    }
    return c;
  }

  // 用語を確かめる問題を1つ選ぶ。この回でまだ出していない問題、基礎問題、前提の少ない問題、
  // まだ解いたことのない問題、前に解いてから時間がたった問題を先にする
  function pickFor(s, subject, name, avoid) {
    const c = concepts.get(ck(subject, name));
    if (!c) return null;
    const recent = new Set(s.items.slice(-4).map(x => x.q.id));
    let cands = c.qs.filter(q => q !== avoid && !recent.has(q.id));
    if (!cands.length) cands = c.qs.filter(q => q !== avoid);
    if (!cands.length) return null;
    const asked = q => s.items.filter(x => x.q === q).length;
    const rec = q => store.q[q.id] || { n: 0, t: 0 };
    return shuffle(cands.slice()).sort((a, b) =>
      asked(a) - asked(b) || b.basic - a.basic || a.pre.length - b.pre.length || rec(a).n - rec(b).n || (rec(a).t || 0) - (rec(b).t || 0))[0];
  }

  // 答えたあと：正解なら確かめていた前提を通過にし、まちがえたら前提へ下りる
  function autoAfter(s, it, ok) {
    const q = it.q;
    const top = s.stack[s.stack.length - 1];
    if (ok) {
      q.about.forEach(name => { const key = ck(q.subject, name); s.passed.add(key); s.stuck.delete(key); });
      if (top && top.pending.length && q.about.includes(top.pending[0])) top.pending.shift();
      return;
    }
    q.about.forEach(name => {
      const key = ck(q.subject, name);
      s.passed.delete(key);
      s.fails[key] = (s.fails[key] || 0) + 1;
      if (s.fails[key] >= 2) s.stuck.add(key);
    });
    if (s.stack.length >= 4) return;  // 深く下りすぎない
    const onPath = new Set(s.stack.map(f => f.about));
    const pending = q.pre.filter(p => {
      const key = ck(q.subject, p);
      return concepts.has(key) && !onPath.has(p) && !q.about.includes(p) && cstat(key) !== 'ok' && !s.passed.has(key) && !s.stuck.has(key);
    });
    if (pending.length) s.stack.push({ subject: q.subject, about: q.about[0], q, pending, tries: {} });
  }

  function renderQuiz() {
    view.name = 'quiz';
    setNav('home');
    const s = view.session, it = s.items[s.i], q = it.q;
    const answered = it.picked !== null;
    const total = s.auto ? s.target : s.items.length;
    const last = s.i === total - 1;
    const pos = it.order.indexOf(q.answer) + 1;  // 正解が何番目に出ているか

    let h = '<div class="qmeta"><span class="where">' + esc(q.subject) + '・' + fmt(q.topic) + '</span>' +
      '<span class="count">' + (s.i + 1) + ' / ' + total + '</span>' +
      '<button class="link" data-act="quit">やめる</button></div>' +
      (it.note ? '<p class="qnote">' + esc(it.note) + '</p>' : '') +
      '<div class="stmt">' + fmt(q.stmt) + '</div><ol class="choices">';
    it.order.forEach((ci, k) => {
      let cls = '', tag = '';
      if (answered) {
        if (ci === q.answer) { cls = ' is-correct'; tag = '正解'; }
        else if (ci === it.picked) { cls = ' is-mine'; tag = 'あなたの答え'; }
      }
      h += '<li><button class="choice' + cls + '" data-pick="' + ci + '"' + (answered ? ' disabled' : '') + '>' +
        '<span class="no">' + (k + 1) + '</span><span class="tx">' + fmt(q.choices[ci]) + '</span><span class="tag">' + tag + '</span></button></li>';
    });
    h += '</ol>';

    if (!answered) {
      h += '<p class="dunno"><button class="link" data-pick="-1">わからない<span class="key">（0）</span></button></p>';
    } else {
      const ok = it.picked === q.answer;
      const verdict = ok ? '○ 正解' : it.picked === -1 ? 'わからない' : '× 不正解';
      h += '<div class="fb"><p class="verdict">' + verdict + (ok ? '' : '<span class="sub">正解は ' + pos + '</span>') + '</p>' +
        (q.expl ? '<div class="expl">' + fmt(q.expl) + '</div>' : '') +
        '<button class="btn primary" id="next" data-act="next">' + (last ? '結果を見る' : '次へ') + '<span class="key">（Enter）</span></button></div>';
    }
    $app.innerHTML = h;

    if (answered) {
      const nb = document.getElementById('next');
      nb.focus({ preventScroll: true });
      nb.scrollIntoView({ block: 'nearest' });
    }
  }

  function pick(ci) {
    const s = view.session, it = s.items[s.i];
    if (it.picked !== null) return;
    it.picked = ci;
    record(it.q, ci === it.q.answer);
    if (s.auto) autoAfter(s, it, ci === it.q.answer);
    renderQuiz();
  }

  function next() {
    const s = view.session;
    if (s.auto && s.i === s.items.length - 1 && s.items.length < s.target) {
      const nx = autoNext(s);
      if (nx) s.items.push(nx);
    }
    if (s.i < s.items.length - 1) { s.i++; renderQuiz(); window.scrollTo(0, 0); }
    else renderResult();
  }

  // ---------- 結果 ----------
  function renderResult() {
    const s = view.session;
    const done = s.items.filter(x => x.picked !== null);
    if (!done.length) { renderHome(); return; }
    view.name = 'result';
    setNav('home');
    const wrong = done.filter(x => x.picked !== x.q.answer);
    const okN = done.length - wrong.length;

    let h = '<h2>結果</h2><p class="score">' + done.length + '問中 <b>' + okN + '</b>問正解</p>';
    if (s.auto) {
      const touched = [...new Set(done.flatMap(x => x.q.about.map(name => ck(x.q.subject, name))))];
      const weak = touched.filter(k => cstat(k) === 'weak').map(k => concepts.get(k)).filter(Boolean).sort((a, b) => a.order - b.order);
      if (s.endedStuck) {
        // つまずいた用語のうち、前提にほかのつまずいた用語がないもの（いちばん根もとの穴）を挙げる
        const stuckC = [...s.stuck].map(k => concepts.get(k)).filter(Boolean);
        const roots = stuckC.filter(c => !c.pre.some(p => s.stuck.has(ck(c.subject, p))));
        const stuck = (roots.length ? roots : stuckC).sort((a, b) => a.order - b.order).map(c => '「' + fmt(c.name) + '」');
        h += '<p class="weakline">' + stuck.join('') + 'で2回つまずきました。ほかに今出せる用語がないので、ここで区切ります。' +
          'ノートや教科書で' + stuck.join('') + 'を見直してから、もう一度おまかせで始めてください。</p>';
      }
      h += '<p class="weakline">' + (weak.length
        ? 'あやしい用語：' + weak.map(c => fmt(c.name)).join('、') + '（記録の画面で、用語ごとの状態を見られます）'
        : 'この回に出た用語で、あやしいものはありません。') + '</p>';
    }
    h += '<p class="acts">' +
      (wrong.length ? '<button class="btn primary" data-act="retry">まちがえた' + wrong.length + '問をもう一度</button>' : '') +
      '<button class="btn' + (wrong.length ? '' : ' primary') + '" data-act="again">同じ範囲で続ける</button>' +
      '<button class="btn" data-act="home">範囲を選び直す</button></p>';

    if (wrong.length) {
      h += '<h2>まちがえた問題</h2><ol class="review">' + wrong.map(x => {
        const q = x.q;
        return '<li><p class="where">' + esc(q.subject) + '・' + fmt(q.topic) + '</p>' +
          '<div class="stmt-s">' + fmt(q.stmt) + '</div>' +
          '<p class="ans ok"><b>正解</b><span>' + fmt(q.choices[q.answer]) + '</span></p>' +
          '<p class="ans"><b>あなたの答え</b><span>' + (x.picked === -1 ? 'わからない' : fmt(q.choices[x.picked])) + '</span></p>' +
          (q.expl ? '<div class="expl">' + fmt(q.expl) + '</div>' : '') + '</li>';
      }).join('') + '</ol>';
    }
    $app.innerHTML = h;
    window.scrollTo(0, 0);
  }

  // ---------- 操作 ----------
  $app.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.topic != null) { setTopic(t.dataset.topic, t.checked); }
    else if (t.dataset.subj != null) { subjects[+t.dataset.subj].topics.forEach(tp => setTopic(tp.key, t.checked)); }
    else if (t.name === 'mode') { store.s.mode = t.value; }
    else if (t.name === 'count') { store.s.count = +t.value; }
    else return;
    save();
    rerender();
  });

  $app.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.pick != null) { pick(+b.dataset.pick); return; }
    if (b.dataset.toggle != null) {
      const name = subjects[+b.dataset.toggle].name;
      const open = new Set(store.s.open);
      if (open.has(name)) open.delete(name); else open.add(name);
      store.s.open = [...open];
      save();
      rerender();
      return;
    }
    switch (b.dataset.act) {
      case 'all': store.s.off = []; save(); rerender(); break;
      case 'none': store.s.off = subjects.flatMap(s => s.topics.map(t => t.key)); save(); rerender(); break;
      case 'start': case 'again': start(); break;
      case 'retry': start(view.session.items.filter(x => x.picked !== null && x.picked !== x.q.answer).map(x => x.q)); break;
      case 'next': next(); break;
      case 'quit': renderResult(); break;
      case 'home': renderHome(); window.scrollTo(0, 0); break;
      case 'reset':
        if (confirm('これまでの記録（解いた問題と正誤、日ごとの記録、用語ごとの状態）をすべて消します。よろしいですか？')) { store.q = {}; store.d = {}; store.k = {}; save(); rerender(); }
        break;
    }
  });

  document.querySelector('.top').addEventListener('click', e => {
    const a = e.target.closest('a[data-nav]');
    if (!a) return;
    e.preventDefault();
    if (view.name === 'loading') return;
    if (a.dataset.nav === 'stats') renderStats(); else renderHome();
    window.scrollTo(0, 0);
  });

  // ---------- テーマ ----------
  const $theme = document.getElementById('theme');
  const darkQuery = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const t = store.s.theme || (darkQuery.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = t;
    $theme.textContent = t === 'dark' ? 'ライトにする' : 'ダークにする';
  }
  $theme.addEventListener('click', () => {
    store.s.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    save();
    applyTheme();
  });
  darkQuery.addEventListener('change', () => { if (!store.s.theme) applyTheme(); });
  applyTheme();

  document.addEventListener('keydown', e => {
    if (view.name !== 'quiz' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const it = view.session.items[view.session.i];
    if (it.picked === null) {
      const k = parseInt(e.key, 10);
      if (k >= 1 && k <= it.order.length) { e.preventDefault(); pick(it.order[k - 1]); }
      else if (e.key === '0') { e.preventDefault(); pick(-1); }
    } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
      if (e.key === 'Enter' && e.target.tagName === 'BUTTON') return;  // ボタン自身の Enter に任せる
      e.preventDefault();
      next();
    }
  });
})();
