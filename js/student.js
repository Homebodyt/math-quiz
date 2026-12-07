import { api, isDemo } from './api.js?v=14';
import { problemHtml, bodyHtml, mathText } from './paper.js?v=7';
import { esc, imgHtml, easyPinReason, CHOICE_MARKS } from './grade.js';
import { DEFAULT_THRESHOLD, SUBJECTS, MAX_TRIES, KINDS, kindOf, RETRY_DAYS, kstDay } from './config.js?v=13';

const $ = (id) => document.getElementById(id);
const STUDENT_KEY = 'math-quiz-student';   // 학번·이름 (다음에 자동 입력)
const PIN_KEY = 'math-quiz-pin';           // 비밀번호는 이 창을 닫으면 사라짐 (sessionStorage)
const VIEWS = ['view-login', 'view-sets', 'view-solve', 'view-timed', 'view-result', 'view-record'];
const MODE_LABEL = { all: '전체 보기', timed: '시간 재기', sheet: '답만 입력' };
let student = null; // { no, name, pin }
let current = null; // { set, problems, answers, times, idx, done }

function show(view) {
  for (const v of VIEWS) $(v).classList.toggle('hidden', v !== view);
  window.scrollTo(0, 0);
}
function setWho() {
  $('who').textContent = student ? `${student.no} ${student.name}` : '';
  $('btn-change').classList.toggle('hidden', !student);
  $('btn-record').classList.toggle('hidden', !student);
}
function fail(e) { $('global-error').textContent = e?.message || String(e); }
const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : 0);
function fmtSec(sec) {
  if (sec == null) return '';
  const m = Math.floor(sec / 60), s2 = sec % 60;
  return m ? `${m}분 ${s2}초` : `${s2}초`;
}
const fmtDate = (s) => new Date(s).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------------- 로그인 ----------------
let pendingNew = false;
$('form-login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('login-error').textContent = '';
  const no = $('in-no').value.trim(), name = $('in-name').value.trim(), pin = $('in-pin').value.trim();
  if (!/^[0-9]{4}$/.test(pin)) { $('login-error').textContent = '비밀번호는 숫자 4자리입니다.'; return; }
  $('btn-login').disabled = true;
  try {
    if (pendingNew) {
      if ($('in-pin2').value.trim() !== pin) { $('login-error').textContent = '두 비밀번호가 다릅니다. 다시 입력하세요.'; return; }
      await api.checkStudent(no, name, pin, true);
    } else {
      const res = await api.checkStudent(no, name, pin, false);
      if (res.status === 'new') {
        const why = easyPinReason(pin, no);
        if (why) { $('login-error').textContent = `처음 오셨네요! 비밀번호를 정해야 하는데, ${why}`; $('in-pin').value = ''; $('in-pin').focus(); return; }
        pendingNew = true;
        $('pin-new-box').classList.remove('hidden');
        $('btn-login').textContent = '비밀번호 정하고 시작하기';
        $('in-pin2').value = '';
        $('in-pin2').focus();
        return;
      }
    }
    student = { no, name, pin };
    localStorage.setItem(STUDENT_KEY, JSON.stringify({ no, name }));
    sessionStorage.setItem(PIN_KEY, pin);
    resetNewBox();
    setWho();
    showSets();
  } catch (e) {
    $('login-error').textContent = e.message;
  } finally {
    $('btn-login').disabled = false;
  }
});
function resetNewBox() {
  pendingNew = false;
  $('pin-new-box').classList.add('hidden');
  $('btn-login').textContent = '시작하기';
}
// 학번·이름을 바꾸면 '처음 오셨네요' 단계를 취소
for (const id of ['in-no', 'in-name']) $(id).addEventListener('input', () => { if (pendingNew) resetNewBox(); });

function logout() {
  sessionStorage.removeItem(PIN_KEY);
  student = null;
  setWho();
  $('in-pin').value = ''; $('in-pin2').value = '';
  resetNewBox();
  show('view-login');
}
$('btn-change').addEventListener('click', () => {
  localStorage.removeItem(STUDENT_KEY);
  $('in-no').value = ''; $('in-name').value = '';
  logout();
});
// 비밀번호가 틀렸거나 잠긴 경우: 로그인 화면으로
function authFailed(msg) {
  logout();
  $('login-error').textContent = msg;
}
const isAuthError = (m) => /비밀번호|잠겼|등록되지|등록된 정보/.test(m || '');

// ---------------- 문제지 ----------------
// 문제지별 제출 기록 (오래된 것부터 1회, 2회, 3회). 실패해도 목록은 보여 줌
async function doneSets() {
  const m = new Map();
  try {
    const rec = await api.getMyRecord(student.no, student.name, student.pin);
    for (const a of [...(rec.attempts || [])].reverse()) {
      if (!a.set_id) continue;
      if (!m.has(a.set_id)) m.set(a.set_id, []);
      m.get(a.set_id).push(a);
    }
  } catch { /* 무시 */ }
  return m;
}
// 과목 필터: 고른 과목은 이 기기에 기억해 두고 다음에도 그 과목부터 보여 줌
const SUBJECT_KEY = 'math-quiz-subject';
let setCache = { sets: [], done: new Map() };
let doneFilter = 'all';
// 갤럭시에서 폰 글꼴을 바꾸면 삼성 인터넷 등은 사이트 글꼴(명조·STIX)을 폰 글꼴로 덮어씀 → 크롬으로 열도록 안내
// 확인 방법: 시험지 글꼴로 잰 글자 폭이 기본 글꼴과 같으면 덮어쓰인 것
let fontTipChecked = false;
async function checkFontOverride() {
  if (fontTipChecked) return; fontTipChecked = true;
  if (!/Android/i.test(navigator.userAgent) || localStorage.getItem('math-quiz-fonttip-off')) return;
  try {
    const sample = 'Wwqxyz0123 가나다';
    const faces = await document.fonts.load('40px "STIX Two Text"', 'Wwqxyz0123');
    if (!faces.length) return;   // 글꼴을 못 받았으면 판단하지 않음
    const c = document.createElement('canvas').getContext('2d');
    c.font = '40px "STIX Two Text", monospace'; const w1 = c.measureText(sample).width;
    c.font = '40px monospace'; const w2 = c.measureText(sample).width;
    c.font = '40px sans-serif'; const w3 = c.measureText(sample).width;
    if (Math.abs(w1 - w2) > 1 && Math.abs(w1 - w3) > 1) return;   // 시험지 글꼴이 제대로 쓰임
  } catch { return; }
  const ua = navigator.userAgent;
  const inChrome = /Chrome\//.test(ua) && !/SamsungBrowser|KAKAOTALK|NAVER|Whale|EdgA|OPR|; wv\)/.test(ua);
  const open = $('font-tip-open');
  if (inChrome) open.classList.add('hidden');
  else open.href = `intent://${location.host}${location.pathname}#Intent;scheme=https;package=com.android.chrome;end`;
  $('font-tip').classList.remove('hidden');
}
$('font-tip-close').addEventListener('click', () => {
  localStorage.setItem('math-quiz-fonttip-off', '1'); $('font-tip').classList.add('hidden');
});

async function showSets() {
  checkFontOverride();
  $('global-error').textContent = '';
  show('view-sets');
  $('set-list').innerHTML = '<li class="muted">불러오는 중…</li>';
  try {
    const [sets, done] = await Promise.all([api.listOpenSets(), doneSets()]);
    setCache = { sets, done };
    renderSetList();
  } catch (e) { $('set-list').innerHTML = ''; fail(e); }
}
const subjOf = (s) => s.subject || '확률과 통계';
// 문제지 종류 (학습지 · 실전 점검 · 보충 …, 교사가 정함). 고른 것은 기억하지 않음
let kindFilter = 'all';
function renderSetList() {
  const { sets, done } = setCache;
  const saved = localStorage.getItem(SUBJECT_KEY);
  const subjects = [...new Set([...SUBJECTS, ...sets.map(subjOf)])];
  const sel = saved && subjects.includes(saved) ? saved : 'all';
  const count = (sub) => sets.filter((s) => sub === 'all' || subjOf(s) === sub).length;
  $('f-subject').innerHTML = ['all', ...subjects].map((sub) =>
    `<option value="${esc(sub)}"${sub === sel ? ' selected' : ''}>${sub === 'all' ? '전체' : esc(sub)} (${count(sub)})</option>`).join('');
  $('subject-hint').innerHTML = saved ? ''
    : `<span class="subject-first">‘과목’ 상자를 눌러 내 과목을 골라 주세요. 다음부터 그 과목 문제지만 먼저 보여요.</span>`;
  const bySubject = sets.filter((s) => sel === 'all' || subjOf(s) === sel);
  // 종류 상자: 정해 둔 순서(KINDS) 먼저, 새로 생긴 종류는 그 뒤에
  const kinds = [...new Set([...KINDS, ...bySubject.map(kindOf)])].filter((k) => bySubject.some((s) => kindOf(s) === k));
  if (!kinds.includes(kindFilter)) kindFilter = 'all';
  $('f-kind').innerHTML = ['all', ...kinds].map((k) =>
    `<option value="${esc(k)}"${k === kindFilter ? ' selected' : ''}>${k === 'all' ? '전체' : esc(k)} (${bySubject.filter((s) => k === 'all' || kindOf(s) === k).length})</option>`).join('');
  const byKind = bySubject.filter((s) => kindFilter === 'all' || kindOf(s) === kindFilter);
  // 상태: 안 푼 것 / 다시 풀 것(가장 최근 점수가 만점이 아니고 기회가 남음) / 다 맞음(가장 최근 만점) / 기회 끝
  const stateOf = (s) => {
    const t = done.get(s.id) || [];
    if (!t.length) return 'todo';
    const last = t[t.length - 1];
    if (last.score >= last.total) return 'perfect';
    return t.length < MAX_TRIES ? 'retry' : 'over';
  };
  const STATES = [['all', '전체'], ['todo', '안 푼 것'], ['retry', '다시 풀 것'], ['perfect', '다 맞음'], ['over', '기회 끝']];
  if (!STATES.some(([v]) => v === doneFilter)) doneFilter = 'all';
  $('f-done').innerHTML = STATES.map(([v, t]) => {
    const n = byKind.filter((s) => v === 'all' || stateOf(s) === v).length;
    return (v === 'all' || n || v === doneFilter) ? `<option value="${v}"${v === doneFilter ? ' selected' : ''}>${t} (${n})</option>` : '';
  }).join('');
  const list = byKind.filter((s) => doneFilter === 'all' || stateOf(s) === doneFilter);
  $('set-empty').textContent = sets.length === 0 ? '지금 풀 수 있는 문제지가 없습니다.'
    : bySubject.length === 0 ? `‘${sel}’ 과목에 공개된 문제지가 아직 없어요. 과목을 ‘전체’로 바꾸면 다른 과목도 볼 수 있어요.`
    : ({ todo: '안 푼 문제지가 없어요. 모두 풀었어요!', retry: '다시 풀 문제지가 없어요.', perfect: '아직 다 맞은 문제지가 없어요.', over: '기회를 다 쓴 문제지가 없어요.' })[doneFilter] || '문제지가 없어요.';
  $('set-empty').classList.toggle('hidden', list.length > 0);
  $('set-list').innerHTML = list.map((s) => {
    const tries = done.get(s.id) || [];
    const left = MAX_TRIES - tries.length;
    // 다시 풀기는 마지막으로 푼 날부터 RETRY_DAYS일 뒤부터 → 그전엔 'M/D부터' (눌리지 않음)
    const from = tries.length ? kstDay(tries[tries.length - 1].created_at) + RETRY_DAYS : 0;
    const wait = from > kstDay(Date.now());
    const fromLabel = () => { const d = new Date(from * 864e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}부터`; };
    // 처음엔 [풀기] 하나, 제출한 뒤엔 [풀기][해설]을 가로로 작게 (다시 풀 기회를 다 쓰면 [해설]만)
    const btn = tries.length === 0
      ? `<button class="primary" data-set="${esc(s.id)}" data-title="${esc(s.title)}" data-mode="${esc(s.mode || 'all')}">풀기</button>`
      : `<div class="set-btns">${left > 0
          && !wait ? `<button data-set="${esc(s.id)}" data-title="${esc(s.title)}" data-mode="${esc(s.mode || 'all')}">풀기</button>` : ''}
          <button class="primary" data-review="${esc(s.id)}" data-title="${esc(s.title)}">해설</button></div>`;
    const scores = tries.map((a, k) => `<span class="try-n">${k + 1}회</span> ${a.score}/${a.total}`);
    return `
      <li class="set-row${tries.length ? ' set-done' : ''}"><strong class="set-title">${esc(s.title)}</strong>
        <div class="muted small set-meta">${sel === 'all' ? `<span class="subject-tag">${esc(subjOf(s))}</span> · ` : ''}${s.problem_count}문항 <span class="pill mode-pill">${MODE_LABEL[s.mode] || MODE_LABEL.all}</span></div>
        ${tries.length ? '' : btn}
        ${tries.length ? `<div class="set-tries"><span class="done-mark">✓ 완료 <span class="done-score">${scores[0]}</span></span>${scores.slice(1).map((x) => `<span class="done-mark more">${x}</span>`).join('')}${stateOf(s) === 'perfect' ? '<span class="perfect-tag">다 맞음</span>' : left > 0 && wait ? `<span class="retry-wait" title="다시 풀기는 마지막으로 푼 날부터 ${RETRY_DAYS}일 뒤부터">다시 풀기 ${fromLabel()}</span>` : ''}</div>${btn}` : ''}</li>`;
  }).join('');
}
$('f-subject').addEventListener('change', (ev) => {
  localStorage.setItem(SUBJECT_KEY, ev.target.value);
  renderSetList();
});
$('f-done').addEventListener('change', (ev) => { doneFilter = ev.target.value; renderSetList(); });
$('f-kind').addEventListener('change', (ev) => { kindFilter = ev.target.value; renderSetList(); });

$('set-list').addEventListener('click', async (ev) => {
  const rv = ev.target.closest('button[data-review]');
  if (rv) { showReview(rv.dataset.review, rv.dataset.title, rv); return; }
  const b = ev.target.closest('button[data-set]');
  if (!b) return;
  b.disabled = true;
  try {
    let problems = await api.getSetProblems(b.dataset.set);
    problems.forEach((p, i) => { p.label = labelOf(p, i); });   // 일부만 풀어도 원래 번호가 보이게
    let onlyWrong = false;
    // 이미 푼 문제지: 틀린 문제만 / 전체 다시 고르기
    if (b.closest('li.set-done')) {
      const rv = await api.getReview(b.dataset.set, student.no, student.name, student.pin);
      const wrong = new Set(rv.results.filter((r) => !r.is_correct).map((r) => r.problem_id));
      const pick = await askRetry(b.dataset.title, wrong.size, problems.length);
      if (!pick) { b.disabled = false; return; }
      if (pick === 'wrong') { onlyWrong = true; problems = problems.filter((p) => wrong.has(p.id)); }
    }
    current = { set: { id: b.dataset.set, title: b.dataset.title }, mode: b.dataset.mode || 'all', problems, answers: {}, times: null, done: false, onlyWrong };
    if (current.mode === 'timed') startTimedIntro(); else renderSolve();
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    fail(e); b.disabled = false;
  }
});
// 다시 풀기 방식 고르기 → 'wrong' | 'all' | null(취소)
function askRetry(title, nWrong, nAll) {
  $('rt-title').textContent = title;
  $('rt-wrong').textContent = nWrong ? `틀린 문제만 (${nWrong}문항)` : '틀린 문제 없음';
  $('rt-wrong').disabled = nWrong === 0;
  $('rt-all').textContent = `전체 다시 (${nAll}문항)`;
  const dlg = $('dlg-retry');
  return new Promise((resolve) => {
    const done = (v) => { dlg.close(); resolve(v); };
    $('rt-wrong').onclick = () => done('wrong');
    $('rt-all').onclick = () => done('all');
    $('rt-cancel').onclick = () => done(null);
    dlg.oncancel = (e) => { e.preventDefault(); done(null); };
    dlg.showModal();
  });
}

// 학습지 번호(01, 생각 2 …)가 있으면 그것을, 없으면 순서 번호
function labelOf(p, i) { return p?.label || String(i + 1); }
// 문제 첫머리 몇 글자 (출처 줄 제외)
function snippet(body, n = 22) {
  const line = String(body || '').split('\n').map((x) => x.trim()).find((x) => x && !/^\[.*\]$/.test(x)) || '';
  return line.length > n ? line.slice(0, n) + '…' : line;
}
// 답만 입력: 먼저 '차시 확인' → 확인하면 답 칸
function renderSheetConfirm() {
  const { set, problems } = current;
  const m = /^\s*(\d+\s*차시)\s*[:·.\-]?\s*(.*)$/.exec(set.title);
  $('solve-progress').textContent = '';
  $('btn-submit').classList.add('hidden');
  $('problem-list').innerHTML = `
    <div class="sheet-confirm">
      <p class="sc-ask">종이 학습지 <strong>맨 위</strong>를 확인하세요</p>
      ${m ? `<div class="sc-badge">${esc(m[1].replace(/\s+/g, ''))}</div><div class="sc-title">${esc(m[2] || set.title)}</div>`
          : `<div class="sc-title">${esc(set.title)}</div>`}
      <div class="sc-first"><span class="muted small">첫 문제</span> ${esc(labelOf(problems[0], 0))}. ${esc(snippet(problems[0]?.body, 30))}</div>
      <p class="sc-q">들고 있는 학습지와 <strong>같은 차시</strong>인가요?</p>
      <div class="sc-btns">
        <button type="button" id="sc-no">아니요, 목록으로</button>
        <button type="button" class="primary" id="sc-yes">네, 같아요</button>
      </div>
    </div>`;
  $('sc-no').addEventListener('click', showSets);
  $('sc-yes').addEventListener('click', renderSheet);
  show('view-solve');
}
function renderSheet() {
  const { problems } = current;
  $('btn-submit').classList.remove('hidden');
  $('problem-list').innerHTML = `<p class="muted small">번호 옆 글이 종이 학습지 문제와 같은지 보며 답을 입력하세요.</p>` + problems.map((p, i) => {
    const lb = labelOf(p, i);
    return `
      <div class="sheet-row" data-pid="${esc(p.id)}">
        <span class="qno">${esc(lb)}</span>
        <div class="sheet-main">
          <div class="sheet-snip">${esc(snippet(p.body))}</div>
          ${p.kind === 'choice'
            ? `<div class="choices">${CHOICE_MARKS.map((mk, k) => `<button type="button" class="choice" aria-pressed="${String(current.answers[p.id]) === String(k + 1)}" aria-label="${esc(lb)}번 ${k + 1}" data-val="${k + 1}">${mk}</button>`).join('')}</div>`
            : `<input type="text" class="short-input" inputmode="text" maxlength="50" placeholder="답 입력" aria-label="${esc(lb)}번 답" value="${esc(current.answers[p.id] ?? '')}">`}
        </div>
      </div>`;
  }).join('');
  updateProgress();
  window.scrollTo(0, 0);
}
function renderSolve() {
  const { set, problems } = current;
  $('solve-title').textContent = set.title;
  $('solve-error').textContent = '';
  $('btn-submit').classList.remove('hidden');
  if (current.mode === 'sheet') { renderSheetConfirm(); return; }
  $('problem-list').innerHTML = problems.map((p, i) => problemHtml(p, i + 1, current.answers[p.id])).join('');
  updateProgress();
  show('view-solve');
}

for (const id of ['problem-list', 'timed-problem']) {
  $(id).addEventListener('click', (ev) => {
    const b = ev.target.closest('.choice');
    if (!b) return;
    const box = b.closest('[data-pid]');
    box.querySelectorAll('.choice').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    current.answers[box.dataset.pid] = b.dataset.val;
    if (id === 'problem-list') updateProgress();
  });
  $(id).addEventListener('input', (ev) => {
    if (!ev.target.classList.contains('short-input')) return;
    current.answers[ev.target.closest('[data-pid]').dataset.pid] = ev.target.value;
    if (id === 'problem-list') updateProgress();
  });
}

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
  try { await submitNow($('solve-error')); } finally { $('btn-submit').disabled = false; }
});

async function submitNow(errEl) {
  try {
    const res = await api.submitAttempt(current.set.id, student.no, student.name, student.pin, current.answers, current.times, !!current.onlyWrong);
    current.done = true;
    renderResult(res);
  } catch (e) {
    // 비밀번호 문제면 답은 그대로 두고 다시 로그인하도록 안내
    errEl.textContent = isAuthError(e.message)
      ? `${e.message} — 오른쪽 위 '로그아웃' 후 다시 로그인하세요. (다시 로그인하면 답을 새로 입력해야 합니다)`
      : e.message;
  }
}

// ---------------- 시간 재며 한 문제씩 ----------------
let clockTimer = null;
function startTimedIntro() {
  $('timed-title').textContent = current.set.title;
  $('timed-progress').textContent = `${current.problems.length}문항`;
  $('timed-error').textContent = '';
  $('timed-intro').classList.remove('hidden');
  $('timed-box').classList.add('hidden');
  show('view-timed');
}
$('btn-timed-cancel').addEventListener('click', showSets);
$('btn-timed-start').addEventListener('click', () => {
  // queue: 앞으로 풀 문제 순서(문제 번호 0부터). 패스하면 맨 뒤로 보낸다.
  current.queue = current.problems.map((_, i) => i);
  current.passed = new Set();   // 한 번이라도 패스한 문제
  current.times = {};           // 문제별 누적 시간(초)
  $('timed-intro').classList.add('hidden');
  $('timed-box').classList.remove('hidden');
  showTimedProblem();
});
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
function timedBlank(p) { return String(current.answers[p.id] ?? '').trim() === ''; }
function showTimedProblem() {
  const i = current.queue[0], p = current.problems[i], total = current.problems.length;
  const doneCnt = total - current.queue.length;
  const waiting = current.queue.filter((k) => current.passed.has(current.problems[k].id)).length;
  const revisit = current.passed.has(p.id);
  const before = current.times[p.id] || 0;   // 패스 전에 쓴 시간
  const saved = current.answers[p.id];
  $('timed-progress').textContent = `완료 ${doneCnt} / ${total}` + (waiting ? ` · 패스 ${waiting}` : '');
  $('timed-problem').innerHTML = problemHtml(p, i + 1, saved,
    revisit ? `<div class="revisit-note">↩ 패스했던 문제예요. 앞에서 쓴 시간 ${fmtClock(before)}에 이어서 잽니다.</div>` : '');
  const last = current.queue.length === 1;
  $('btn-timed-next').textContent = last ? '제출하기' : '다음 문제 →';
  $('btn-timed-next').disabled = false;
  // 남은 문제가 이것 하나면 패스할 곳이 없음
  $('btn-timed-pass').classList.toggle('hidden', last);
  $('btn-timed-pass').disabled = false;
  // 남은 문제가 모두 패스했던 문제(두 바퀴째)면 '그만 풀고 제출' 보이기
  const allPassed = current.queue.every((k) => current.passed.has(current.problems[k].id));
  $('btn-timed-stop').classList.toggle('hidden', !(allPassed && !last));
  current.startAt = performance.now();
  clearInterval(clockTimer);
  const tick = () => {
    $('timed-clock').textContent = fmtClock(before + Math.floor((performance.now() - current.startAt) / 1000));
  };
  tick();
  clockTimer = setInterval(tick, 250);
  window.scrollTo(0, 0);
}
// 지금 문제에 쓴 시간을 누적
function addTime(p) {
  current.times[p.id] = (current.times[p.id] || 0) + Math.round((performance.now() - current.startAt) / 1000);
}
$('btn-timed-pass').addEventListener('click', () => {
  const p = current.problems[current.queue[0]];
  addTime(p);
  current.passed.add(p.id);
  current.queue.push(current.queue.shift());
  showTimedProblem();
});
$('btn-timed-next').addEventListener('click', async () => {
  const p = current.problems[current.queue[0]], last = current.queue.length === 1;
  if (timedBlank(p) && !confirm(last
    ? '답을 입력하지 않았습니다. 이대로 제출할까요? (틀린 것으로 처리됩니다)'
    : '답을 입력하지 않았습니다. 이대로 넘어갈까요?\n(틀린 것으로 처리되고 다시 돌아올 수 없습니다. 나중에 풀려면 ‘패스’를 누르세요)')) return;
  if (last && !timedBlank(p) && !confirm('제출하면 수정할 수 없습니다. 제출할까요?')) return;
  addTime(p);
  current.queue.shift();
  if (!last) { showTimedProblem(); return; }
  await finishTimed();
});
$('btn-timed-stop').addEventListener('click', async () => {
  const n = current.queue.length;
  if (!confirm(`패스한 ${n}문항이 남았습니다. 그만 풀고 제출할까요?\n(남은 문제에 입력해 둔 답은 그대로 채점되고, 빈칸은 틀린 것으로 처리됩니다)`)) return;
  addTime(current.problems[current.queue[0]]);
  current.queue = [];
  await finishTimed();
});
async function finishTimed() {
  clearInterval(clockTimer);
  for (const id of ['btn-timed-next', 'btn-timed-pass', 'btn-timed-stop']) $(id).disabled = true;
  $('timed-error').textContent = '';
  // 답이 확정됐으니 화면을 잠가 고치지 못하게
  $('timed-problem').querySelectorAll('button, input').forEach((el) => { el.disabled = true; });
  await submitNow($('timed-error'));
  for (const id of ['btn-timed-next', 'btn-timed-pass', 'btn-timed-stop']) $(id).disabled = false;
}
// 풀이 중에 창을 닫으려 하면 경고
window.addEventListener('beforeunload', (e) => {
  const busy = current && !current.done && (!$('view-solve').classList.contains('hidden') || !$('timed-box').classList.contains('hidden'));
  if (busy) { e.preventDefault(); e.returnValue = ''; }
});

function paperBody(body) {
  const b = bodyHtml(body);
  return (b.source ? `<div class="q-src">${esc(b.source)}${b.points ? ` · ${esc(b.points)}점` : ''}</div>` : '') + b.html;
}
function fmtAnswer(r, val) {
  if (val === '' || val == null) return '(답 없음)';
  if (r.kind === 'choice') {
    const k = Number(val) - 1;
    return `${CHOICE_MARKS[k] ?? val} ${esc(r.choices?.[k] ?? '')}`;
  }
  return esc(String(val).split('|').join(' 또는 '));
}

// 해설: 이미 제출한 문제지의 가장 최근 응시 (내 답 · 정답 · 해설)
async function showReview(setId, title, btn) {
  $('global-error').textContent = '';
  if (btn) btn.disabled = true;
  try {
    const res = await api.getReview(setId, student.no, student.name, student.pin);
    current = { set: { id: setId, title }, problems: null, done: true };
    renderResult(res, true);
  } catch (e) { $('global-error').textContent = e.message; }
  finally { if (btn) btn.disabled = false; }
}
// 해설 글: 한 줄씩, 문자·지수·첨자는 시험지처럼
const expHtml = (t) => String(t).split('\n').map((l) => l.trim() ? `<p>${mathText(l)}</p>` : '').join('');

function renderResult(res, review = false) {
  $('result-title').textContent = current.set.title;
  $('result-score').textContent = `${res.total}문항 중 ${res.score}문항 정답`;
  $('result-note').textContent = review ? `${fmtDate(res.created_at)}에 낸 답 기준${res.tries > 1 ? ` (${res.tries}번째 풀이)` : ''}`
    : res.only_wrong ? `틀린 ${res.results.length}문항만 다시 풀었어요. 점수는 전에 맞힌 문제까지 합친 것이에요.` : '';
  $('result-h').textContent = review ? '문항별 해설' : '문항별 채점';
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
      <div><span class="qno"><strong>${esc(r.label || labelOf(current?.problems?.find((p) => p.id === r.problem_id), i))}.</strong></span>
        ${r.is_correct ? '<span class="pill good">✓ 정답</span>' : '<span class="pill bad">✗ 오답</span>'}
        <span class="pill">${esc(r.category)}</span></div>
      <div class="paper-text" style="margin-top:6px">${paperBody(r.body)}</div>
      ${imgHtml(r.image_url)}
      <div class="ans">내 답: ${fmtAnswer(r, r.given)}${r.is_correct ? '' : ` &nbsp;·&nbsp; 정답: <strong>${fmtAnswer(r, r.answer)}</strong>`}${r.seconds != null ? ` &nbsp;·&nbsp; 풀이 시간 ${fmtSec(r.seconds)}` : ''}</div>
      ${r.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(r.explanation)}</div></div>` : ''}
    </div>`).join('');
  const secs = res.results.map((r) => r.seconds).filter((v) => v != null);
  if (secs.length) $('result-score').textContent += ` · 총 ${fmtSec(secs.reduce((a, b) => a + b, 0))}`;
  show('view-result');
}

$('btn-home').addEventListener('click', showSets);

// ---------------- 내 기록 ----------------
async function showRecord() {
  $('global-error').textContent = '';
  show('view-record');
  $('rec-summary').innerHTML = '<p class="muted">불러오는 중…</p>';
  for (const id of ['rec-bars', 'rec-weak', 'rec-wrong', 'rec-attempts']) $(id).innerHTML = '';
  let rec;
  try {
    rec = await api.getMyRecord(student.no, student.name, student.pin);
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    $('rec-summary').innerHTML = ''; fail(e); return;
  }
  lastRec = rec;
  renderRecord();
}
// 정답률 기준: '★4개까지'(기본, ★5 고난도는 따로) 또는 '★3개까지'(★4·★5를 따로). 기기에 기억
const REC_LEVEL_KEY = 'math-quiz-rec-level';
let lastRec = null;
$('f-rec-level').value = localStorage.getItem(REC_LEVEL_KEY) === '3' ? '3' : '4';
$('f-rec-level').addEventListener('change', (ev) => {
  localStorage.setItem(REC_LEVEL_KEY, ev.target.value);
  if (lastRec) renderRecord();
});
function renderRecord() {
  const rec = lastRec;
  const th = DEFAULT_THRESHOLD;
  const hardFrom = Number($('f-rec-level').value) + 1;   // 이 별 개수부터 고난도
  const items = rec.items || [];
  if (!items.length) {
    $('rec-summary').innerHTML = '<p>아직 푼 문제지가 없습니다. 문제지를 풀면 여기에 기록이 쌓입니다.</p>';
    $('rec-weak-card').classList.add('hidden');
    $('rec-wrong').innerHTML = '<p class="muted">없음</p>';
    $('rec-attempts').innerHTML = '<li class="muted">없음</li>';
    return;
  }
  // 고난도(★5)는 정답률 · 더 공부할 유형에서 빼고 따로 한 줄로 보여 줌 (틀린 문제 목록에는 그대로 나옴)
  const isHard = (it) => (it.difficulty || 2) >= hardFrom;
  const hard = items.filter(isHard), base = items.filter((it) => !isHard(it));
  const cats = new Map();
  for (const it of items) {
    const c = cats.get(it.category) || { name: it.category, ok: 0, n: 0, wrong: [] };
    if (!isHard(it)) { c.n++; if (it.is_correct) c.ok++; }
    if (!it.is_correct) c.wrong.push(it);
    cats.set(it.category, c);
  }
  const allCats = [...cats.values()].map((c) => ({ ...c, acc: pct(c.ok, c.n) }))
    .sort((a, b) => a.acc - b.acc || a.name.localeCompare(b.name, 'ko'));
  const list = allCats.filter((c) => c.n > 0);
  const ok = base.filter((i) => i.is_correct).length;
  const weak = list.filter((c) => c.acc < th);
  const hardOk = hard.filter((i) => i.is_correct).length;

  // 한 줄에 3칸 (교사 대시보드 요약과 같은 모양)
  $('rec-summary').innerHTML = `
    <div class="kpi-strip rec-kpis">
      <div><span>전체 정답률</span><b>${base.length ? pct(ok, base.length) + '%' : '–'}</b><small>${ok} / ${base.length} 문항</small></div>
      <div><span>푼 문제지</span><b>${new Set(items.map((i) => i.set_title)).size}개</b><small>응시 ${rec.attempts.length}회</small></div>
      <div><span>더 공부할 유형</span><b class="${weak.length ? 'bad' : ''}">${weak.length}개</b><small>정답률 ${th}% 미만</small></div>
    </div>
    ${hard.length ? `<p class="rec-hard"><span class="diff-pill pill">★${hardFrom}${hardFrom < 5 ? '~5' : ''}</span> 고난도 <b>${hardOk} / ${hard.length}</b> 맞음 <span class="muted">(정답률에서 제외)</span></p>` : ''}`;

  $('rec-bars').innerHTML = list.map((c) => `
    <div class="bar-row">
      <div class="name" title="${esc(c.name)}">${esc(c.name)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${c.acc}%"></div><div class="bar-thresh" style="left:${th}%"></div></div>
      <div class="val"><span class="pct">${c.acc}%</span> <span class="muted small">(${c.ok}/${c.n})</span> ${c.acc < th ? '<span class="flag">⚠ <span class="flag-text">보충</span></span>' : ''}</div>
    </div>`).join('') + `
    <div class="axis"><span></span><div class="ticks"><span>0%</span><span>50%</span><span>100%</span></div><span></span></div>`;

  $('rec-weak-card').classList.remove('hidden');
  $('rec-weak').innerHTML = weak.length
    ? `<p>아래 유형은 정답률이 ${th}% 미만이에요. 교과서 개념과 틀린 문제의 해설을 다시 보세요.</p>
       <div>${weak.map((c) => `<span class="weak-chip">⚠ ${esc(c.name)} ${c.acc}%</span>`).join('')}</div>`
    : `<p>모든 유형이 ${th}% 이상이에요. 지금처럼 꾸준히 풀어 보세요.</p>`;

  const groups = allCats.filter((c) => c.wrong.length);
  $('rec-wrong').innerHTML = groups.length ? groups.map((c, gi) => `
    <details class="wrong-group" ${gi === 0 ? 'open' : ''}>
      <summary>${esc(c.name)} <span class="pill bad">✗ ${c.wrong.length}문항</span></summary>
      ${c.wrong.map((r) => `
        <div class="result-item">
          <div class="muted small">${esc(r.set_title)}</div>
          <div class="paper-text" style="margin-top:4px">${paperBody(r.body)}</div>
          ${imgHtml(r.image_url)}
          <div class="ans">내 답: ${fmtAnswer(r, r.given)} &nbsp;·&nbsp; 정답: <strong>${fmtAnswer(r, r.answer)}</strong></div>
          ${r.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(r.explanation)}</div></div>` : ''}
        </div>`).join('')}
    </details>`).join('') : '<p class="muted">틀린 문제가 없습니다.</p>';

  $('rec-attempts').innerHTML = rec.attempts.map((a) => `
    <li><span class="grow">${esc(a.set_title)}</span><span class="muted small">${fmtDate(a.created_at)}</span><strong>${a.score}/${a.total}</strong></li>`).join('');
}
$('btn-record').addEventListener('click', showRecord);
$('btn-result-record').addEventListener('click', showRecord);
$('btn-record-back').addEventListener('click', showSets);

// ---------------- 시작 ----------------
$('demo-banner').classList.toggle('hidden', !isDemo);
let saved = null;
try { saved = JSON.parse(localStorage.getItem(STUDENT_KEY)); } catch { saved = null; }
const savedPin = sessionStorage.getItem(PIN_KEY);
if (saved?.no && saved?.name && savedPin) {
  student = { ...saved, pin: savedPin };
  setWho();
  showSets();
} else {
  if (saved) { $('in-no').value = saved.no || ''; $('in-name').value = saved.name || ''; }
  setWho();
  show('view-login');
}
