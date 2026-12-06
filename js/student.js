import { api, isDemo } from './api.js';
import { esc, imgHtml, CHOICE_MARKS } from './grade.js';

const $ = (id) => document.getElementById(id);
const STUDENT_KEY = 'math-quiz-student';
let student = null;
let current = null; // { set, problems, answers }

function show(view) {
  for (const v of ['view-login', 'view-sets', 'view-solve', 'view-result']) $(v).classList.toggle('hidden', v !== view);
  window.scrollTo(0, 0);
}
function setWho() {
  $('who').textContent = student ? `${student.no} ${student.name}` : '';
  $('btn-change').classList.toggle('hidden', !student);
}
function fail(e) { $('global-error').textContent = e?.message || String(e); }

async function showSets() {
  $('global-error').textContent = '';
  show('view-sets');
  $('set-list').innerHTML = '<li class="muted">불러오는 중…</li>';
  try {
    const sets = await api.listOpenSets();
    $('set-empty').classList.toggle('hidden', sets.length > 0);
    $('set-list').innerHTML = sets.map((s) => `
      <li><div class="grow"><strong>${esc(s.title)}</strong><div class="muted small">${s.problem_count}문항</div></div>
      <button class="primary" data-set="${esc(s.id)}" data-title="${esc(s.title)}">풀기</button></li>`).join('');
  } catch (e) { $('set-list').innerHTML = ''; fail(e); }
}

$('set-list').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-set]');
  if (!b) return;
  b.disabled = true;
  try {
    const problems = await api.getSetProblems(b.dataset.set);
    current = { set: { id: b.dataset.set, title: b.dataset.title }, problems, answers: {} };
    renderSolve();
  } catch (e) { fail(e); b.disabled = false; }
});

function renderSolve() {
  const { set, problems } = current;
  $('solve-title').textContent = set.title;
  $('solve-error').textContent = '';
  $('problem-list').innerHTML = problems.map((p, i) => `
    <div class="problem" data-pid="${esc(p.id)}">
      <div><span class="qno">${i + 1}.</span><span class="pill">${p.kind === 'choice' ? '객관식' : '단답형'}</span></div>
      <div class="body">${esc(p.body)}</div>
      ${imgHtml(p.image_url)}
      ${p.kind === 'choice'
        ? `<div class="choices">${(p.choices || []).map((c, k) => `
            <button type="button" class="choice" aria-pressed="false" data-val="${k + 1}">
              <span class="mark">${CHOICE_MARKS[k]}</span><span>${esc(c)}</span></button>`).join('')}</div>`
        : `<input type="text" class="short-input" inputmode="text" maxlength="50" placeholder="답 입력" aria-label="${i + 1}번 답">`}
    </div>`).join('');
  updateProgress();
  show('view-solve');
}

$('problem-list').addEventListener('click', (ev) => {
  const b = ev.target.closest('.choice');
  if (!b) return;
  const box = b.closest('.problem');
  box.querySelectorAll('.choice').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  current.answers[box.dataset.pid] = b.dataset.val;
  updateProgress();
});
$('problem-list').addEventListener('input', (ev) => {
  if (!ev.target.classList.contains('short-input')) return;
  current.answers[ev.target.closest('.problem').dataset.pid] = ev.target.value;
  updateProgress();
});

function answeredCount() {
  return current.problems.filter((p) => String(current.answers[p.id] ?? '').trim() !== '').length;
}
function updateProgress() {
  $('solve-progress').textContent = `${answeredCount()} / ${current.problems.length} 문항 답함`;
}

$('btn-back').addEventListener('click', () => {
  if (answeredCount() > 0 && !confirm('입력한 답이 사라집니다. 목록으로 돌아갈까요?')) return;
  showSets();
});

$('btn-submit').addEventListener('click', async () => {
  const left = current.problems.length - answeredCount();
  if (left > 0 && !confirm(`아직 ${left}문항을 풀지 않았습니다. 그래도 제출할까요?`)) return;
  if (left === 0 && !confirm('제출하면 수정할 수 없습니다. 제출할까요?')) return;
  $('btn-submit').disabled = true;
  try {
    const res = await api.submitAttempt(current.set.id, student.no, student.name, current.answers);
    renderResult(res);
  } catch (e) {
    $('solve-error').textContent = e.message;
  } finally {
    $('btn-submit').disabled = false;
  }
});

function fmtAnswer(r, val) {
  if (val === '' || val == null) return '(답 없음)';
  if (r.kind === 'choice') {
    const k = Number(val) - 1;
    return `${CHOICE_MARKS[k] ?? val} ${esc(r.choices?.[k] ?? '')}`;
  }
  return esc(String(val).split('|').join(' 또는 '));
}

function renderResult(res) {
  $('result-title').textContent = current.set.title;
  $('result-score').textContent = `${res.total}문항 중 ${res.score}문항 정답`;
  const cats = new Map();
  for (const r of res.results) {
    const c = cats.get(r.category) || { ok: 0, n: 0 };
    c.n++; if (r.is_correct) c.ok++;
    cats.set(r.category, c);
  }
  $('result-cats').innerHTML = `<ul class="list">${[...cats].map(([name, c]) => `
    <li><span class="grow">${esc(name)}</span><span>${c.ok} / ${c.n}</span>
    ${c.ok === c.n ? '<span class="pill good">✓ 잘했어요</span>' : c.ok / c.n < 0.5 ? '<span class="pill bad">! 복습 필요</span>' : '<span class="pill">조금 더</span>'}</li>`).join('')}</ul>`;
  $('result-list').innerHTML = res.results.map((r, i) => `
    <div class="result-item">
      <div><span class="qno"><strong>${i + 1}.</strong></span>
        ${r.is_correct ? '<span class="pill good">✓ 정답</span>' : '<span class="pill bad">✗ 오답</span>'}
        <span class="pill">${esc(r.category)}</span></div>
      <div class="body" style="white-space:pre-wrap;margin-top:6px">${esc(r.body)}</div>
      ${imgHtml(r.image_url)}
      <div class="ans">내 답: ${fmtAnswer(r, r.given)}${r.is_correct ? '' : ` &nbsp;·&nbsp; 정답: <strong>${fmtAnswer(r, r.answer)}</strong>`}</div>
      ${r.explanation ? `<div class="exp">해설: ${esc(r.explanation)}</div>` : ''}
    </div>`).join('');
  show('view-result');
}

$('btn-home').addEventListener('click', showSets);

$('form-login').addEventListener('submit', (ev) => {
  ev.preventDefault();
  student = { no: $('in-no').value.trim(), name: $('in-name').value.trim() };
  if (!student.no || !student.name) return;
  localStorage.setItem(STUDENT_KEY, JSON.stringify(student));
  setWho();
  showSets();
});
$('btn-change').addEventListener('click', () => {
  localStorage.removeItem(STUDENT_KEY);
  student = null;
  setWho();
  $('in-no').value = ''; $('in-name').value = '';
  show('view-login');
});

// 시작
$('demo-banner').classList.toggle('hidden', !isDemo);
try { student = JSON.parse(localStorage.getItem(STUDENT_KEY)); } catch { student = null; }
setWho();
if (student) showSets(); else show('view-login');
