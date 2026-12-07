'use strict';

const books = window.QUIZ_BANK || [];
const bankById = new Map(books.map(book => [book.id, book]));
const questions = books.flatMap(book => book.questions.map(question => {
  question.id = `${book.id}/${question.chapter}/${question.number}`;
  question.bookId = book.id;
  return question;
}));
const byId = new Map(questions.map(question => [question.id, question]));
const modeNames = {practice: '顺序练习', exam: '模拟考试', study: '背题模式', wrong: '错题重练', favorites: '收藏复习', search: '搜索结果', 'exam-review': '试卷回顾'};
const STORAGE = 'radiation-safety-research-2022-v1';
const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const count = new Intl.NumberFormat('zh-CN');
const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[char]));
const fmt = value => count.format(value);
const correct = (answer, selection) => answer.length === selection.length && answer.every(letter => selection.includes(letter));
const chapterNames = [...new Set(questions.map(question => question.chapter))];
const scoped = scope => scope === 'all' ? questions : questions.filter(question => question.chapter === scope);
let data = load();
let session = null;
let page = 'home';
let searchQuery = '';
let sheetBlock = 0;

function load() {
  const blank = {scope: 'all', stats: {}, favorites: {}, practice: {}, exam: null};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    if (!saved || typeof saved !== 'object') return blank;
    for (const key of ['stats', 'favorites', 'practice']) {
      if (saved[key] && typeof saved[key] === 'object') blank[key] = saved[key];
    }
    if (chapterNames.includes(saved.scope)) blank.scope = saved.scope;
    if (saved.exam?.ids?.length && saved.exam.ids.every(id => byId.has(id))) blank.exam = saved.exam;
  } catch (error) {
    return blank;
  }
  return blank;
}

function save() {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(data));
  } catch (error) {
    announce('浏览器无法保存本次学习记录');
  }
}

function announce(message) {
  document.querySelector('#announcement').textContent = message;
}

function updateNav() {
  const wrong = questions.filter(question => data.stats[question.id] === false).length;
  const favorites = questions.filter(question => data.favorites[question.id]).length;
  document.querySelector('#nav-wrong').textContent = wrong ? fmt(wrong) : '';
  document.querySelector('#nav-favorites').textContent = favorites ? fmt(favorites) : '';
  for (const button of document.querySelectorAll('nav [data-action]')) {
    const selected = page === 'home' ? button.dataset.action === 'home' : button.dataset.action === session?.mode;
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

function showHome(restoreFocus = true) {
  page = 'home';
  session = null;
  main.replaceChildren(document.querySelector('#home-template').content.cloneNode(true));
  const pool = scoped(data.scope);
  const answered = pool.filter(question => Object.hasOwn(data.stats, question.id));
  const wrong = answered.filter(question => !data.stats[question.id]).length;
  const favorites = pool.filter(question => data.favorites[question.id]).length;
  const accuracy = answered.length ? `${Math.round(100 * (answered.length - wrong) / answered.length)}%` : '—';
  document.querySelector('#hero-description').textContent = [fmt(questions.length) + ' 道原题', ...chapterNames.map(chapter => chapter + ' ' + fmt(scoped(chapter).length) + ' 题')].join(' · ');
  const saved = data.practice[data.scope];
  const practice = saved && !saved.complete ? `继续顺序练习 · 第 ${saved.index + 1} 题` : '开始顺序练习';
  document.querySelector('#hero-practice').innerHTML = `${practice} <span aria-hidden="true">→</span>`;
  if (data.exam) main.querySelector('[data-action="exam-setup"]').textContent = '继续模拟考试';
  if (saved && !saved.complete) {
    main.querySelector('.hero-actions').insertAdjacentHTML('beforeend', '<button class="button hero-secondary" type="button" data-action="practice-reset">从头练习</button>');
  }
  document.querySelector('#stats').innerHTML = [['已练题目', fmt(answered.length)], ['最近作答正确率', accuracy], ['错题待练', fmt(wrong)], ['已收藏', fmt(favorites)]]
    .map(([label, value]) => `<div class="stat"><span>${label}</span><strong>${value}</strong></div>`).join('');
  const select = document.querySelector('#book-select');
  select.replaceChildren(new Option('全部章节', 'all'), ...chapterNames.map(chapter => new Option(chapter, chapter)));
  select.value = data.scope;
  const modes = [
    ['practice', '≡', '按原题顺序作答，自动保存进度'],
    ['exam-setup', '◷', '随机组卷，计时并在交卷后评分'],
    ['study', '✓', '直接查看正确选项，快速过题'],
    ['wrong', '↻', `当前范围 ${fmt(wrong)} 道错题，答对后移出`],
  ];
  document.querySelector('#mode-grid').innerHTML = modes.map(([action, icon, detail]) => `<button class="mode-card" type="button" data-action="${action}"><span class="mode-icon" aria-hidden="true">${icon}</span><strong>${modeNames[action] || '模拟考试'}</strong><small>${detail}</small></button>`).join('');
  document.querySelector('#search-input').value = searchQuery;
  updateNav();
  if (restoreFocus) {
    main.focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
}

function selectChapter(chapter) {
  data.scope = chapterNames.includes(chapter) ? chapter : 'all';
  save();
  showHome(false);
  document.querySelector('#book-select').focus();
  announce(data.scope === 'all' ? '已选择全部章节' : '已选择' + data.scope);
}

function start(mode, pool = scoped(data.scope), startFresh = false) {
  if (!pool.length) {
    const text = {wrong: '当前范围没有待练错题。', favorites: '答题时点「收藏」，可以在这里复习。', search: '没有找到匹配的题目，可以换个关键词或扩大练习范围。'}[mode];
    openDialog(modeNames[mode], `<p>${text || '当前范围没有题目。'}</p>`, '');
    return;
  }
  let progress = mode === 'practice' && !startFresh ? data.practice[data.scope] : null;
  if (progress?.complete) progress = null;
  session = {
    mode, scope: data.scope, ids: pool.map(q => q.id), index: Math.min(progress?.index || 0, pool.length - 1),
    selections: progress?.choices || {}, submitted: progress?.submitted || {},
  };
  rememberPractice();
  showQuiz();
}

function rememberPractice(complete = false) {
  if (session?.mode !== 'practice') return;
  const {scope, index, selections, submitted} = session;
  data.practice[scope] = {index, choices: selections, submitted, complete};
  save();
}

function examSetup() {
  if (data.exam) {
    session = data.exam;
    if (Date.now() >= session.deadline) finishExam();
    else showQuiz();
    return;
  }
  const available = examPool().length;
  openDialog('模拟考试', `<form id="exam-form" class="dialog-content">
    <p>范围为${esc(data.scope === 'all' ? '全部章节' : data.scope)}。每题等分，满分 100 分。</p>
    <label>题量<select name="size">${[20, 50, 100].filter(size => size <= available).map(size => `<option value="${size}"${size === 50 ? ' selected' : ''}>${size} 题</option>`).join('')}${available < 20 ? `<option value="${available}">${available} 题</option>` : ''}</select></label>
    <label>限时<select name="minutes"><option value="20">20 分钟</option><option value="45" selected>45 分钟</option><option value="60">60 分钟</option></select></label>
    </form>`, '<button class="button primary" type="submit" form="exam-form">开始考试</button>');
}

function examPool() {
  const used = new Set();
  return scoped(data.scope).filter(question => {
    if (question.figures.length || question.options.some(option => option.figures.length)) return true;
    const key = [question.stem, ...question.options.map(option => option.text)].join('\0').replace(/\s/g,'');
    if (used.has(key)) return false;
    used.add(key);
    return true;
  });
}

function startExam(size, minutes) {
  const pool = examPool();
  for (let index = pool.length - 1; index > 0; index--) {
    const random = Math.floor(Math.random() * (index + 1));
    [pool[index], pool[random]] = [pool[random], pool[index]];
  }
  session = {mode: 'exam', scope: data.scope, ids: pool.slice(0, size).map(q => q.id), index: 0,
    deadline: Date.now() + minutes * 60000, selections: {}};
  data.exam = session;
  save();
  dialog.close();
  showQuiz();
}

function showQuiz() {
  page = 'quiz';
  main.replaceChildren(document.querySelector('#quiz-template').content.cloneNode(true));
  if (session.mode === 'exam-review') {
    const back = main.querySelector('[data-action="home"]');
    back.dataset.action = 'exam-result';
    back.textContent = '← 返回成绩';
  }
  renderQuestion();
  updateNav();
  if (page === 'quiz') jumpToQuestion();
}

function figures(images, alt) {
  return images.map((image, index) => `<img class="question-image" src="figures/${image.file}" width="${image.width}" height="${image.height}" alt="${esc(alt)}${images.length > 1 ? ` ${index + 1}` : ''}">`).join('');
}

function renderQuestion() {
  const question = byId.get(session.ids[session.index]);
  const selection = session.selections[question.id] || [];
  const isExam = session.mode === 'exam';
  const isStudy = session.mode === 'study';
  const review = session.mode === 'exam-review';
  const graded = isStudy || review || (!isExam && session.submitted[question.id]);
  const favorite = Boolean(data.favorites[question.id]);
  document.querySelector('#mode-name').textContent = session.mode === 'search' ? `搜索结果 · ${searchQuery}` : modeNames[session.mode];
  document.querySelector('#position').textContent = `${fmt(session.index + 1)} / ${fmt(session.ids.length)}`;
  const progress = document.querySelector('#progress');
  progress.max = session.ids.length;
  progress.value = session.index + 1;
  progress.setAttribute('aria-label', '当前题目位置');
  const display = question.options.map(option => {
    const selected = selection.includes(option.key);
    const matching = question.answer.includes(option.key);
    const state = graded && matching ? 'correct' : graded && selected ? 'incorrect' : selected ? 'chosen' : '';
    const label = graded && matching ? '正确选项' : graded && selected ? '你的选择' : '';
    return `<button type="button" data-action="option" data-key="${option.key}" class="option ${state}" aria-pressed="${selected}"${graded ? ' disabled' : ''}>
      <span class="option-letter">${option.key}</span><span class="option-content">${esc(option.text)}${figures(option.figures, `选项 ${option.key} 原题图`)}${label ? `<span class="option-status">${label}</span>` : ''}</span></button>`;
  }).join('');
  const right = graded && correct(question.answer, selection);
  const outcome = isStudy ? '正确答案' : !selection.length ? '未作答 · 正确答案' : right ? '回答正确 · 正确答案' : '回答错误 · 正确答案';
  const answer = graded ? `<p class="answer-note${!isStudy && !right ? ' error' : ''}">${outcome} <strong>${question.answer.join('、')}</strong>${review && selection.length ? `　你的选择 ${selection.join('、')}` : ''}</p>` : '';
  const hint = question.type === '多选题' ? (isExam ? '可选多个答案，选择后自动保存' : '可选多个答案，选完后确认答案') : '';
  const book = bankById.get(question.bookId);
  document.querySelector('#question-card').innerHTML = `<div class="question-meta"><span class="tag">${question.type}</span><span class="muted">${esc(question.chapter)} · 原题第 ${question.number} 题</span><button type="button" class="button secondary compact favorite" data-action="favorite" aria-pressed="${favorite}">${favorite ? '★ 已收藏' : '☆ 收藏'}</button></div>
    <h1 id="question-title" class="question-title" tabindex="-1">${esc(question.stem)}</h1>${!graded && hint ? `<p class="question-hint">${hint}</p>` : ''}
    ${figures(question.figures, '题干原图')}<div class="options" role="group" aria-label="答案选项">${display}</div>${answer}
    <p class="source-line">来源 · ${esc(book.source)} · PDF 第 ${question.page} 页</p>`;
  const first = session.index === 0;
  const last = session.index === session.ids.length - 1;
  const confirmation = !graded && !isExam && question.type === '多选题';
  const nextLabel = last ? (review ? '返回成绩' : '完成练习') : '下一题 →';
  document.querySelector('#quiz-controls').innerHTML = `<button class="button secondary" type="button" data-action="previous"${first ? ' disabled' : ''}>← 上一题</button>
    <div class="controls-right">${confirmation ? `<button class="button primary" type="button" data-action="confirm-answer"${selection.length ? '' : ' disabled'}>确认答案</button>` : ''}
    ${isExam && last ? '' : `<button class="button ${confirmation ? 'secondary' : 'primary'}" type="button" data-action="next">${nextLabel}</button>`}
    ${isExam ? '<button class="button primary" type="button" data-action="exam-submit">交卷</button>' : ''}</div>`;
  renderSheet(document.querySelector('#sheet-inline'));
  updateTimer();
}

function renderSheet(target) {
  const blockSize = 80;
  const length = session.ids.length;
  const first = sheetBlock * blockSize;
  const end = Math.min(first + blockSize, length);
  const answered = session.ids.filter(id => session.mode === 'exam' || session.mode === 'exam-review' ? session.selections[id]?.length : session.submitted?.[id]).length;
  target.innerHTML = `<p class="sheet-summary">${session.mode === 'study' ? '点击题号跳转' : `已答 ${fmt(answered)} / ${fmt(length)}`}</p><div class="sheet-grid">${session.ids.slice(first, end).map((id, offset) => {
    const index = first + offset;
    const answered = session.selections[id]?.length && (session.mode === 'exam' || session.mode === 'exam-review' || session.submitted?.[id]);
    const wrong = answered && session.mode !== 'exam' && !correct(byId.get(id).answer, session.selections[id]);
    const status = wrong ? ' · 错误' : answered ? ' · 已答' : '';
    return `<button class="sheet-number ${wrong ? 'wrong' : answered ? 'answered' : ''}" type="button" data-action="jump" data-index="${index}" aria-label="第 ${index + 1} 题${status}"${index === session.index ? ' aria-current="true"' : ''}>${index + 1}</button>`;
  }).join('')}</div>
    ${length > blockSize ? `<div class="sheet-jump"><button class="button secondary compact" type="button" data-action="sheet-page" data-offset="-1" aria-label="上一组题号"${first === 0 ? ' disabled' : ''}>‹</button><span class="muted">${first + 1}–${end}</span><button class="button secondary compact" type="button" data-action="sheet-page" data-offset="1" aria-label="下一组题号"${end === length ? ' disabled' : ''}>›</button></div>` : ''}
    <form class="sheet-jump" data-form="jump"><input type="number" name="number" min="1" max="${length}" placeholder="题号" aria-label="跳转题号" required><button class="button secondary compact" type="submit">跳转</button></form>`;
}

function jumpToQuestion() {
  sheetBlock = Math.floor(session.index / 80);
  renderSheet(document.querySelector('#sheet-inline'));
  document.querySelector('#question-title').focus({preventScroll: true});
  window.scrollTo(0, 0);
}

function jump(index) {
  if (!Number.isInteger(index) || index < 0 || index >= session.ids.length) return;
  if (dialog.open) dialog.close();
  session.index = index;
  rememberPractice();
  if (session.mode === 'exam') save();
  renderQuestion();
  if (page === 'quiz') jumpToQuestion();
}

function choose(key) {
  const question = byId.get(session.ids[session.index]);
  const previous = session.selections[question.id] || [];
  if (question.type === '多选题') {
    session.selections[question.id] = previous.includes(key) ? previous.filter(letter => letter !== key) : [...previous, key].sort();
  } else {
    session.selections[question.id] = [key];
    if (session.mode !== 'exam') {
      submitAnswer();
      return;
    }
  }
  if (session.mode === 'exam') save();
  else rememberPractice();
  renderQuestion();
  main.querySelector(`[data-key="${key}"]`)?.focus({preventScroll: true});
}

function submitAnswer() {
  const id = session.ids[session.index];
  const question = byId.get(id);
  const selection = session.selections[id] || [];
  if (session.submitted[id] || !selection.length) return;
  session.submitted[id] = true;
  data.stats[id] = correct(question.answer, selection);
  rememberPractice();
  save();
  renderQuestion();
  updateNav();
  announce(`${data.stats[id] ? '回答正确' : '回答错误'}，正确答案 ${question.answer.join('、')}`);
  main.querySelector('[data-action="next"]')?.focus({preventScroll: true});
}

function favorite() {
  const id = session.ids[session.index];
  if (data.favorites[id]) delete data.favorites[id];
  else data.favorites[id] = true;
  save();
  updateNav();
  const button = main.querySelector('[data-action="favorite"]');
  button.setAttribute('aria-pressed', String(Boolean(data.favorites[id])));
  button.textContent = data.favorites[id] ? '★ 已收藏' : '☆ 收藏';
}

function updateTimer() {
  if (session?.mode !== 'exam') return;
  const seconds = Math.ceil((session.deadline - Date.now()) / 1000);
  if (seconds <= 0) {
    finishExam();
    return;
  }
  const timer = document.querySelector('#timer');
  if (!timer) return;
  timer.hidden = false;
  timer.classList.toggle('urgent', seconds <= 60);
  timer.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  timer.setAttribute('aria-label', `剩余 ${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`);
}

let examResult = null;

function finishExam() {
  examResult = session;
  for (const id of examResult.ids) {
    const selection = examResult.selections[id] || [];
    if (selection.length) data.stats[id] = correct(byId.get(id).answer, selection);
  }
  data.exam = null;
  save();
  if (dialog.open) dialog.close();
  showExamResult();
}

function showExamResult() {
  const {ids, selections} = examResult;
  const right = ids.filter(id => correct(byId.get(id).answer, selections[id] || [])).length;
  const missed = ids.filter(id => !selections[id]?.length).length;
  const wrong = ids.length - right - missed;
  page = 'result';
  session = null;
  main.innerHTML = `<section class="result-card"><h1>模拟考试成绩</h1><strong class="score">${Math.round(right * 100 / ids.length)} 分</strong><p>共 ${ids.length} 题 · 答对 ${right} · 答错 ${wrong} · 未答 ${missed}</p>
    <div class="result-actions"><button class="button primary" type="button" data-action="exam-review">查看试卷</button>
    ${wrong ? '<button class="button secondary" type="button" data-action="exam-retry">重练本次错题</button>' : ''}<button class="button secondary" type="button" data-action="home">返回首页</button></div></section>`;
  updateNav();
  main.focus();
  window.scrollTo(0, 0);
}

function finishPractice() {
  if (session.mode === 'exam-review') {
    showExamResult();
    return;
  }
  const completion = session.mode === 'practice';
  const attempted = session.ids.filter(id => session.submitted[id]);
  const right = attempted.filter(id => correct(byId.get(id).answer, session.selections[id])).length;
  rememberPractice(completion);
  page = 'result';
  main.innerHTML = `<section class="result-card"><h1>${modeNames[session.mode]}结束</h1><p>${session.mode === 'study' ? `本组共 ${fmt(session.ids.length)} 题。` : `本组共 ${fmt(session.ids.length)} 题，已答 ${fmt(attempted.length)} 题，答对 ${fmt(right)} 题。`}</p>
    <div class="result-actions"><button class="button primary" type="button" data-action="home">返回首页</button>${completion ? '<button class="button secondary" type="button" data-action="practice-fresh">从头再练</button>' : ''}</div></section>`;
  main.focus();
  window.scrollTo(0, 0);
}

function openDialog(title, content, actions) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<h2 id="dialog-title">${title}</h2><div class="dialog-content">${content}</div><div class="dialog-actions"><button class="button secondary" type="button" data-action="close-dialog">${actions ? '取消' : '关闭'}</button>${actions}</div>`;
  dialog.showModal();
}

document.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const {action} = button.dataset;
  switch (action) {
    case 'home': showHome(); break;
    case 'practice': start('practice'); break;
    case 'practice-reset': openDialog('从头练习', '<p>当前范围的顺序练习将从第 1 题开始。已记录的错题和收藏会保留。</p>', '<button class="button primary" type="button" data-action="practice-fresh">重新开始</button>'); break;
    case 'practice-fresh': if (dialog.open) dialog.close(); start('practice', scoped(data.scope), true); break;
    case 'study': start('study'); break;
    case 'wrong': start('wrong', (button.closest('nav') ? questions : scoped(data.scope)).filter(q => data.stats[q.id] === false)); break;
    case 'favorites': start('favorites', questions.filter(q => data.favorites[q.id])); break;
    case 'exam-setup': examSetup(); break;
    case 'exam-submit': {
      const left = session.ids.filter(id => !session.selections[id]?.length).length;
      openDialog('确认交卷', `<p>${left ? `还有 ${left} 题未答，交卷后按零分计。` : '已完成所有题目。'}</p>`, '<button class="button primary" type="button" data-action="exam-finish">交卷并查看成绩</button>');
      break;
    }
    case 'exam-finish': finishExam(); break;
    case 'exam-result': showExamResult(); break;
    case 'exam-review': session = {...examResult, mode: 'exam-review', index: 0}; showQuiz(); break;
    case 'exam-retry': start('wrong', examResult.ids.filter(id => examResult.selections[id]?.length && !correct(byId.get(id).answer, examResult.selections[id])).map(id => byId.get(id))); break;
    case 'option': choose(button.dataset.key); break;
    case 'confirm-answer': submitAnswer(); break;
    case 'favorite': favorite(); break;
    case 'previous': jump(session.index - 1); break;
    case 'next': if (session.index + 1 < session.ids.length) jump(session.index + 1); else finishPractice(); break;
    case 'jump': jump(Number(button.dataset.index)); break;
    case 'sheet': {
      sheetBlock = Math.floor(session.index / 80);
      openDialog('答题卡', '<div id="sheet-modal"></div>', '');
      renderSheet(document.querySelector('#sheet-modal'));
      break;
    }
    case 'sheet-page': {
      sheetBlock += Number(button.dataset.offset);
      const target = dialog.open ? document.querySelector('#sheet-modal') : document.querySelector('#sheet-inline');
      renderSheet(target);
      target.querySelector('.sheet-number')?.focus();
      break;
    }
    case 'close-dialog': dialog.close(); break;
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'book-select') selectChapter(event.target.value);
});

document.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  if (form.id === 'search-form') {
    searchQuery = document.querySelector('#search-input').value.trim();
    if (!searchQuery) return;
    const terms = searchQuery.toLowerCase().split(/\s+/);
    const pool = scoped(data.scope).filter(q => {
      const text = [q.stem, ...q.options.map(option => option.text)].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
    start('search', pool);
  } else if (form.id === 'exam-form') {
    const values = new FormData(form);
    startExam(Number(values.get('size')), Number(values.get('minutes')));
  } else if (form.dataset.form === 'jump') {
    jump(Number(new FormData(form).get('number')) - 1);
  }
});

if (questions.length) {
  showHome(false);
  setInterval(updateTimer, 250);
} else {
  main.textContent = '题库文件未能加载。请确认 index.html、bank.js 和 figures 文件夹位于同一个目录。';
}
