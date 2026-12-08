import { api, isDemo } from './api.js?v=16';
import { problemHtml, bodyHtml, mathText } from './paper.js?v=8';
import { Pad, drawWorkThumb, workIsEmpty } from './pad.js?v=1';
import { resizeImage } from './image.js?v=2';
import { esc, imgHtml, easyPinReason, CHOICE_MARKS } from './grade.js';
import { DEFAULT_THRESHOLD, SUBJECTS, MAX_TRIES, KINDS, kindOf, RETRY_DAYS, kstDay } from './config.js?v=13';

const $ = (id) => document.getElementById(id);
const STUDENT_KEY = 'math-quiz-student';   // 학번·이름 (다음에 자동 입력)
const PIN_KEY = 'math-quiz-pin';           // 비밀번호는 이 창을 닫으면 사라짐 (sessionStorage)
const VIEWS = ['view-login', 'view-sets', 'view-solve', 'view-timed', 'view-result', 'view-record', 'view-class', 'view-task'];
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
  if (current?.mode === 'class') { saveDraft(); leaveClass(); }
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
let setCache = { sets: [], done: new Map(), tasks: [] };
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
    const sets = await api.listOpenSets();
    const notes = await submitLeftovers(sets);
    const [done, tasks] = await Promise.all([doneSets(), api.listOpenTasks(student.no, student.name, student.pin).catch(() => [])]);
    setCache = { sets, done, tasks };
    renderSetList();
    $('class-note').innerHTML = notes.map((n) => `<p>${esc(n)}</p>`).join('');
    $('class-note').classList.toggle('hidden', !notes.length);
  } catch (e) { $('set-list').innerHTML = ''; fail(e); }
}
const subjOf = (s) => s.subject || '확률과 통계';
// 목록 맨 위 그림: 고른 과목마다 다른 수학 그림 (흰 선, 노을색 바탕 위)
const W = (o) => `rgba(255,255,255,${o})`;
const T = (x, y, t, sz = 13, o = .9) => `<text x="${x}" y="${y}" font-size="${sz}" fill="${W(o)}" font-style="italic" font-family="STIX Two Text, serif">${t}</text>`;
const pathOf = (f, x0, x1, step = 2) => { let d = ''; for (let x = x0; x <= x1; x += step) d += (d ? 'L' : 'M') + x + ' ' + f(x).toFixed(1); return d; };
function heroArt(subject) {
  const axis = (y = 118, x = 14) => `<line x1="0" y1="${y}" x2="170" y2="${y}" stroke="${W(.6)}" stroke-width="1.5"/><line x1="${x}" y1="8" x2="${x}" y2="128" stroke="${W(.6)}" stroke-width="1.5"/>`;
  if (subject === '대수') {
    // 지수함수와 로그함수 (y = x에 대칭)
    const ex = pathOf((x) => 118 - 9 * Math.pow(2, (x - 30) / 22), 0, 118);
    // 로그함수 = 지수함수를 y = x에 대해 뒤집은 것
    let lp = ''; for (let u = 0; u <= 118; u += 2) { const v = 118 - 9 * Math.pow(2, (u - 30) / 22); const X = 14 + (118 - v), Y = 118 - (u - 14); if (X <= 170 && Y >= 4) lp += (lp ? 'L' : 'M') + X.toFixed(1) + ' ' + Y.toFixed(1); }
    return axis(118, 14) + `<line x1="14" y1="118" x2="124" y2="8" stroke="${W(.45)}" stroke-dasharray="4 4"/>`
      + `<path d="${ex}" fill="none" stroke="#fff" stroke-width="2.5"/><path d="${lp}" fill="none" stroke="${W(.75)}" stroke-width="2"/>`
      + T(64, 22, 'y = 2ˣ', 13) + T(118, 92, 'y = log₂x', 12, .8);
  }
  if (subject === '미적분Ⅰ') {
    // 곡선과 접선 (미분계수)
    const f = (x) => 70 - 40 * Math.sin((x - 20) / 26);
    const x0 = 34, m = -40 / 26 * Math.cos((x0 - 20) / 26), y0 = f(x0);
    return axis(118, 14) + `<path d="${pathOf(f, 14, 168)}" fill="none" stroke="#fff" stroke-width="2.5"/>`
      + `<line x1="${x0 - 22}" y1="${(y0 - m * 22).toFixed(1)}" x2="${x0 + 34}" y2="${(y0 + m * 34).toFixed(1)}" stroke="${W(.75)}" stroke-width="1.6" stroke-dasharray="5 3"/>`
      + `<circle cx="${x0}" cy="${y0.toFixed(1)}" r="4.5" fill="#fff"/>` + T(x0 + 12, y0 + 26, "f′(a)", 14);
  }
  if (subject === '미적분Ⅱ') {
    // 곡선 아래 넓이 (정적분)
    const f = (x) => 112 - (10 + 0.0055 * (x - 10) ** 2);
    let area = `M60 118`; for (let x = 60; x <= 132; x += 2) area += ` L${x} ${f(x).toFixed(1)}`; area += ' L132 118Z';
    return `<line x1="0" y1="118" x2="170" y2="118" stroke="${W(.6)}" stroke-width="1.5"/>`
      + `<path d="${area}" fill="${W(.3)}"/><path d="${pathOf(f, 0, 160)}" fill="none" stroke="#fff" stroke-width="2.5"/>`
      + T(56, 130, 'a', 12) + T(129, 130, 'b', 12) + T(8, 40, '∫ f(x) dx', 15);
  }
  if (subject === '확률과 통계') {
    // 이항분포 막대그래프
    const h = [3, 8, 16, 24, 27, 22, 14, 7, 3];
    return h.map((v, i) => `<rect x="${12 + i * 17}" y="${118 - v * 3.6}" width="13" height="${v * 3.6}" rx="3" fill="${i === 4 ? '#fff' : W(.45)}"/>`).join('')
      + `<line x1="4" y1="118" x2="166" y2="118" stroke="${W(.7)}" stroke-width="1.5"/>` + T(6, 22, 'B(n, p)', 13, .85);
  }
  // 전체: 여러 과목 기호
  return [['∫', 14, 62, 40, -6, .9], ['√x', 64, 40, 22, 0, .85], ['π', 128, 34, 24, 8, .65], ['lim', 52, 90, 18, -4, .75], ['Σ', 112, 92, 32, 6, .9], ['∞', 10, 118, 20, 0, .55], ['log', 64, 122, 15, 0, .6], ['f′(x)', 116, 124, 15, -6, .65]]
    .map(([v, x, y, sz, r, o]) => `<text x="${x}" y="${y}" font-size="${sz}" fill="${W(o)}" font-style="italic" font-family="STIX Two Text, serif" transform="rotate(${r} ${x} ${y})">${v}</text>`).join('');
}
// 목록 맨 위 문구: 지금 할 일 (수업 중 → 안 푼 것 → 다시 풀 것 → 모두 풂)
function renderHero(live, inSubject, stateOf, canRetry, subject) {
  const todo = inSubject.filter((s) => stateOf(s) === 'todo').length;
  const retry = inSubject.filter(canRetry).length;
  const subj = subject === 'all' ? '모든 과목' : subject;
  let main, sub;
  const taskTodo = (setCache.tasks || []).filter((t) => !t.sub?.complete).length;
  if (live.length) { main = '지금 수업 중이에요'; sub = '아래 [수업 들어가기]를 눌러요'; }
  else if (taskTodo) { main = `낼 수행평가 <b>${taskTodo}</b>개`; sub = '아래 [제출하기]를 눌러요'; }
  else if (todo) { main = `안 푼 문제지 <b>${todo}</b>개`; sub = retry ? `다시 풀 수 있는 문제지 ${retry}개` : ''; }
  else if (retry) { main = `다시 풀 문제지 <b>${retry}</b>개`; sub = '틀린 문제만 골라 풀 수도 있어요'; }
  else if (inSubject.length) { main = '모두 풀었어요'; sub = '다시 풀기는 날짜가 되면 열려요'; }
  else { main = '아직 열린 문제지가 없어요'; sub = ''; }
  $('hero-main').innerHTML = main;
  $('hero-sub').innerHTML = [sub, subj].filter(Boolean).map(esc).join('<br>');
  $('hero-art').innerHTML = heroArt(subject);
}
// 문제지 종류 (학습지 · 실전 점검 · 보충 …, 교사가 정함). 고른 것은 기억하지 않음
let kindFilter = 'all';
function renderSetList() {
  const { done } = setCache;
  const live = setCache.sets.filter((s) => s.live_on);
  const sets = setCache.sets.filter((s) => !s.live_on);
  // 수업 중인 문제지는 맨 위에 크게 (과목 · 종류 · 상태 상자와 상관없이)
  $('live-sets').innerHTML = live.map((s) => `
    <div class="live-card"><div class="live-tag"><span class="live-dot"></span>수업 중</div>
      <strong>${esc(s.title)}</strong><span class="muted small">${s.problem_count}문항 · 태블릿에 풀이를 쓰며 풀어요</span>
      <button class="primary" data-live-set="${esc(s.id)}">수업 들어가기</button></div>`).join('');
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
  // 지금 바로 다시 풀 수 있는지 (다 맞지 않았고 · 기회가 남았고 · 기다리는 날이 지남)
  const canRetry = (s) => {
    if (stateOf(s) !== 'retry') return false;
    const t = done.get(s.id);
    return kstDay(t[t.length - 1].created_at) + RETRY_DAYS <= kstDay(Date.now());
  };
  renderTaskCards();
  renderHero(live, bySubject, stateOf, canRetry, sel);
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
          && !wait ? `<button class="primary" data-set="${esc(s.id)}" data-title="${esc(s.title)}" data-mode="${esc(s.mode || 'all')}">풀기</button>` : ''}
          <button class="soft" data-review="${esc(s.id)}" data-title="${esc(s.title)}">해설</button></div>`;
    const scores = tries.map((a, k) => `<span class="try-n">${k + 1}회</span> ${a.score}/${a.total}`);
    return `
      <li class="set-row${tries.length ? ' set-done' : ' set-todo'}${stateOf(s) === 'perfect' ? ' set-perfect' : ''}"><strong class="set-title">${esc(s.title)}</strong>
        <div class="muted small set-meta">${sel === 'all' ? `<span class="subject-tag">${esc(subjOf(s))}</span> · ` : ''}${s.problem_count}문항 <span class="pill mode-pill">${MODE_LABEL[s.mode] || MODE_LABEL.all}</span></div>
        ${tries.length ? '' : btn}
        ${tries.length ? `<div class="set-tries"><span class="done-mark">✓ 완료 <span class="done-score">${scores[0]}</span></span>${scores.slice(1).map((x) => `<span class="done-mark more">${x}</span>`).join('')}${stateOf(s) === 'perfect' ? '<span class="perfect-tag">다 맞음</span>' : left > 0 && wait ? `<span class="retry-wait" title="다시 풀기는 마지막으로 푼 날부터 ${RETRY_DAYS}일 뒤부터">다시 풀기 ${fromLabel()}</span>` : ''}${(() => { const l = tries[tries.length - 1]; const p = l.total ? Math.round(100 * l.score / l.total) : 0; return `<span class="try-bar" title="가장 최근 ${p}%"><i style="width:${p}%"></i></span>`; })()}</div>${btn}` : ''}</li>`;
  }).join('');
}
$('f-subject').addEventListener('change', (ev) => {
  localStorage.setItem(SUBJECT_KEY, ev.target.value);
  renderSetList();
});
$('f-done').addEventListener('change', (ev) => { doneFilter = ev.target.value; renderSetList(); });
$('f-kind').addEventListener('change', (ev) => { kindFilter = ev.target.value; renderSetList(); });

$('live-sets').addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-live-set]');
  if (!b) return;
  b.disabled = true;
  try { await enterClass(setCache.sets.find((s) => s.id === b.dataset.liveSet)); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } fail(e); }
  finally { b.disabled = false; }
});
$('set-list').addEventListener('click', async (ev) => {
  const rv = ev.target.closest('button[data-review]');
  if (rv) { showReview(rv.dataset.review, rv.dataset.title, rv); return; }
  const b = ev.target.closest('button[data-set]');
  if (!b) return;
  b.disabled = true;
  try {
    let problems = await api.getSetProblems(b.dataset.set);
    problems.forEach((p, i) => { p.label = labelOf(p, i); });   // 일부만 풀어도 원래 번호가 보이게
    let onlyWrong = false, resume = null;
    // 풀던 답이 저장돼 있으면 이어서 풀지 묻기
    const draft = loadDraft(b.dataset.set);
    const byId = new Map(problems.map((p) => [p.id, p]));
    if (draft && draft.pids.every((id) => byId.has(id))) {
      const n = Object.values(draft.answers || {}).filter((v) => String(v ?? '').trim() !== '').length;
      if (confirm(`풀던 답이 저장되어 있어요 (${n} / ${draft.pids.length}문항 답함).\n이어서 풀까요?\n\n[취소]를 누르면 저장된 답을 지우고 처음부터 풀어요.`)) {
        resume = draft; onlyWrong = !!draft.onlyWrong; problems = draft.pids.map((id) => byId.get(id));
      } else clearDraft(b.dataset.set);
    } else if (draft) clearDraft(b.dataset.set);
    // 이미 푼 문제지: 틀린 문제만 / 전체 다시 고르기
    if (!resume && b.closest('li.set-done')) {
      const rv = await api.getReview(b.dataset.set, student.no, student.name, student.pin);
      const wrong = new Set(rv.results.filter((r) => !r.is_correct).map((r) => r.problem_id));
      const pick = await askRetry(b.dataset.title, wrong.size, problems.length);
      if (!pick) { b.disabled = false; return; }
      if (pick === 'wrong') { onlyWrong = true; problems = problems.filter((p) => wrong.has(p.id)); }
    }
    current = { set: { id: b.dataset.set, title: b.dataset.title }, mode: b.dataset.mode || 'all', problems, answers: { ...(resume?.answers || {}) }, times: null, done: false, onlyWrong, resume };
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

for (const id of ['problem-list', 'timed-problem', 'cl-problem']) {
  $(id).addEventListener('click', (ev) => {
    const b = ev.target.closest('.choice');
    if (!b) return;
    const box = b.closest('[data-pid]');
    box.querySelectorAll('.choice').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    current.answers[box.dataset.pid] = b.dataset.val;
    if (id === 'problem-list') updateProgress();
    if (id === 'cl-problem') classTouched();
    saveDraft();
  });
  $(id).addEventListener('input', (ev) => {
    if (!ev.target.classList.contains('short-input')) return;
    current.answers[ev.target.closest('[data-pid]').dataset.pid] = ev.target.value;
    if (id === 'problem-list') updateProgress();
    if (id === 'cl-problem') classTouched();
    saveDraft();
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
    clearDraft(current.set.id);
    if (current.mode === 'class') leaveClass();
    renderResult(res);
  } catch (e) {
    // 비밀번호 문제면 답은 그대로 두고 다시 로그인하도록 안내
    errEl.textContent = isAuthError(e.message)
      ? `${e.message} — 오른쪽 위 '로그아웃' 후 다시 로그인하세요. (다시 로그인하면 답을 새로 입력해야 합니다)`
      : e.message;
  }
}

// ---------------- 풀던 답 자동 저장 ----------------
// 문제지마다 이 기기(localStorage)에 저장 → 창을 닫거나 전화가 와도 다시 [풀기]를 누르면 이어서 풀 수 있음.
// 제출에 성공하면 지움. 7일 지난 것은 버림. 시간 재며 풀기는 남은 순서 · 패스 · 쓴 시간도 저장(자리를 비운 시간은 안 셈)
const DRAFT_DAYS = 7;
const draftKey = (setId) => `math-quiz-draft:${student?.no}:${setId}`;
function loadDraft(setId) {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(setId)));
    return d && Array.isArray(d.pids) && Date.now() - d.savedAt < DRAFT_DAYS * 864e5 ? d : null;
  } catch { return null; }
}
function clearDraft(setId) { localStorage.removeItem(draftKey(setId)); }
function saveDraft() {
  if (!current || current.done || !current.problems || !student) return;
  const timedOn = !$('timed-box').classList.contains('hidden') && current.queue;
  const times = { ...(current.times || {}) };
  if (timedOn && current.queue.length && current.startAt) {   // 지금 보고 있는 문제에 쓴 시간까지
    const p = current.problems[current.queue[0]];
    times[p.id] = (times[p.id] || 0) + Math.round((performance.now() - current.startAt) / 1000);
  }
  const d = { pids: current.problems.map((p) => p.id), mode: current.mode, onlyWrong: !!current.onlyWrong, answers: current.answers, savedAt: Date.now() };
  if (current.mode === 'class') Object.assign(d, { classLive: current.classLive, works: current.works, idx: current.idx });
  if (timedOn) Object.assign(d, { queue: current.queue.map((i) => current.problems[i].id), passed: [...current.passed], times });
  try { localStorage.setItem(draftKey(current.set.id), JSON.stringify(d)); } catch { /* 저장 공간 부족 등은 무시 */ }
}
// 화면을 내리거나 다른 앱으로 갈 때도 저장
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDraft(); });
window.addEventListener('pagehide', saveDraft);

// ---------------- 수업 모드 ----------------
// 교사가 [수업 시작]을 누른 문제지: 한 문제씩, 위에 문제(답은 지금처럼 문제 안), 아래에 펜 풀이 칸.
// 답·풀이는 이 기기에 계속 저장(풀던 답 자동 저장과 같은 자리), 펜 풀이는 몇 초 뒤 서버에도 → 선생님이 실시간으로 봄.
// 15초마다 신호(live_ping) → 선생님이 [수업 끝]을 누르면 쓴 데까지 자동 제출. 아무것도 안 했으면 제출하지 않음(풀이 횟수 안 씀)
const sameTime = (a, b) => !!a && !!b && Math.abs(Date.parse(a) - Date.parse(b)) < 2;
const IDLE_WARN_MS = 3 * 60e3;   // 들어와서 3분 동안 아무것도 안 하면 경고
let pad = null, classTimer = null, workTimer = null;
const workDirty = new Set();
function getPad() {
  if (!pad) {
    pad = new Pad($('pad-wrap'), $('pad'), () => {
      const p = current.problems[current.idx];
      current.works[p.id] = pad.data();
      workDirty.add(p.id);
      classTouched();
      saveDraft();
      clearTimeout(workTimer); workTimer = setTimeout(flushWork, 2500);
    });
  }
  return pad;
}
function wroteCount() { return Object.values(current.works || {}).filter((d) => d).length; }
let pingSoon = null, lastPing = 0;
function classTouched() {
  current.touched = true;
  if (current.problems) { renderClassNav(); idleCheck(); }
  // 선생님 화면이 빨리 바뀌도록 무언가 하면 몇 초 뒤 신호 (5초에 한 번까지)
  if (!pingSoon) pingSoon = setTimeout(() => { pingSoon = null; classPing(); }, Math.max(3000, 5000 - (Date.now() - lastPing)));
}
async function enterClass(s) {
  const tries = setCache.done.get(s.id) || [];
  if (tries.length >= MAX_TRIES) { alert(`이 문제지는 이미 ${MAX_TRIES}번 다 풀었어요.\n수업 모드로는 풀 수 없어요. [해설]로 다시 보세요.`); return; }
  let problems = await api.getSetProblems(s.id);
  problems.forEach((p, i) => { p.label = labelOf(p, i); });
  // 같은 수업에서 풀던 것이 있으면 묻지 않고 이어서
  const d = loadDraft(s.id);
  const resume = d && sameTime(d.classLive, s.live_at) && d.pids.every((id) => problems.some((p) => p.id === id)) ? d : null;
  if (!resume && d) clearDraft(s.id);
  current = { set: { id: s.id, title: s.title }, mode: 'class', problems, answers: { ...(resume?.answers || {}) }, works: { ...(resume?.works || {}) },
    times: null, done: false, onlyWrong: false, classLive: s.live_at, idx: Math.min(resume?.idx || 0, problems.length - 1), enteredAt: Date.now(), touched: false };
  document.body.classList.add('in-class');
  $('cl-title').textContent = s.title;
  $('cl-who').textContent = `${student.no} ${student.name}`;
  $('cl-error').textContent = '';
  show('view-class');
  showClassProblem();
  // 서버에 없을 수도 있는 풀이(전에 저장 실패)도 다시 보냄
  for (const [pid, w] of Object.entries(current.works)) if (w) workDirty.add(pid);
  flushWork();
  classPing();
  clearInterval(classTimer); classTimer = setInterval(classPing, 15000);
}
function leaveClass() {
  clearInterval(classTimer); classTimer = null;
  clearTimeout(workTimer);
  document.body.classList.remove('in-class');
}
function showClassProblem() {
  const i = current.idx, p = current.problems[i];
  $('cl-problem').innerHTML = problemHtml(p, p.label, current.answers[p.id]);
  $('cl-problem').scrollTop = 0;
  getPad().load(current.works[p.id] || '');
  $('cl-prev').disabled = i === 0;
  $('cl-next').disabled = i === current.problems.length - 1;
  $('cl-pos').textContent = `${i + 1} / ${current.problems.length}`;
  renderClassNav();
  idleCheck();
}
// 번호 줄: 답함(진하게) · 풀이 씀(밑줄 점) · 지금 문제(테두리)
function renderClassNav() {
  $('cl-nav').innerHTML = current.problems.map((p, i) => {
    const ans = String(current.answers[p.id] ?? '').trim() !== '';
    const wrote = !!current.works[p.id];
    return `<button type="button" class="cl-n${ans ? ' ans' : ''}${wrote ? ' wrote' : ''}" data-i="${i}" aria-current="${i === current.idx}" aria-label="${esc(p.label)}번${ans ? ' 답함' : ''}${wrote ? ' 풀이 씀' : ''}">${esc(p.label)}</button>`;
  }).join('');
  $('cl-count').textContent = `답 ${answeredCount()} / ${current.problems.length}`;
}
function idleCheck() {
  const idle = !answeredCount() && !wroteCount() && Date.now() - current.enteredAt > IDLE_WARN_MS;
  $('cl-warn').classList.toggle('hidden', !idle);
}
function goClass(i) {
  if (i < 0 || i >= current.problems.length || i === current.idx) return;
  flushWork();
  current.idx = i;
  saveDraft();
  showClassProblem();
}
$('cl-nav').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) goClass(Number(b.dataset.i)); });
$('cl-prev').addEventListener('click', () => goClass(current.idx - 1));
$('cl-next').addEventListener('click', () => goClass(current.idx + 1));
$('cl-list').addEventListener('click', () => {
  if (!confirm('목록으로 나갈까요?\n쓴 답과 풀이는 저장돼요. 다시 들어오면 이어서 풀 수 있어요.')) return;
  flushWork(); saveDraft(); leaveClass(); showSets();
});
// 펜 도구 (수업 화면 · 수행평가 화면이 같이 씀)
function wirePadTools(bar, padOf) { bar.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const pd = padOf();
  if (b.dataset.color != null) pd.setColor(Number(b.dataset.color));
  else if (b.dataset.tool) pd.setTool(b.dataset.tool);
  else if (b.dataset.act === 'undo') pd.undo();
  else if (b.dataset.act === 'redo') pd.redo();
  else if (b.dataset.act === 'grow') { if (!pd.grow()) alert('더 늘릴 수 없어요.'); }
  else if (b.dataset.act === 'clear') { if (!pd.isEmpty() && confirm('이 문제 풀이를 모두 지울까요?')) pd.clear(); }
  bar.querySelectorAll('[data-color], [data-tool]').forEach((x) => {
    const on = pd.tool === 'pen' ? x.dataset.color != null && Number(x.dataset.color) === pd.color : x.dataset.tool === pd.tool;
    x.setAttribute('aria-pressed', String(on));
  });
}); }
wirePadTools(document.querySelector('#view-class .pad-tools'), getPad);
// 바뀐 풀이를 서버로 (실패하면 남겨 두고 다음에 다시)
let flushing = false;
async function flushWork() {
  clearTimeout(workTimer);
  if (flushing || !current?.works || current.done || !workDirty.size) return;
  flushing = true;
  setSaveState('saving');
  let failed = false;
  for (const pid of [...workDirty]) {
    const data = current.works[pid] || '';
    try {
      await api.saveWork(current.set.id, pid, student.no, student.name, student.pin, data);
      if ((current.works[pid] || '') === data) workDirty.delete(pid);
    } catch (e) { failed = true; if (isAuthError(e.message)) { $('cl-error').textContent = e.message; break; } }
  }
  flushing = false;
  setSaveState(failed ? 'offline' : workDirty.size ? 'saving' : 'saved');
  if (workDirty.size && !failed) { workTimer = setTimeout(flushWork, 1000); }
}
function setSaveState(s) {
  const el = $('cl-save');
  el.dataset.state = s;
  el.textContent = s === 'saving' ? '저장 중…' : s === 'offline' ? '인터넷 끊김 · 이 기기에 저장됨' : '저장됨 ✓';
}
async function classPing() {
  if (!current || current.mode !== 'class' || current.done) return;
  idleCheck();
  lastPing = Date.now();
  const active = current.touched; current.touched = false;
  try {
    const r = await api.livePing(current.set.id, student.no, student.name, student.pin,
      { answered: answeredCount(), wrote: wroteCount(), cur: current.idx + 1, active });
    if (workDirty.size) flushWork();
    if (current.mode === 'class' && !current.done && (!r.live_on || !sameTime(r.live_at, current.classLive))) await classEnded();
  } catch (e) {
    current.touched = current.touched || active;
    setSaveState('offline');
    if (isAuthError(e.message)) $('cl-error').textContent = e.message;
  }
}
// 선생님이 수업을 끝냄 → 쓴 데까지 자동 제출 (아무것도 안 했으면 제출하지 않음)
async function classEnded() {
  leaveClass();
  if (!answeredCount() && !wroteCount()) {
    current.done = true;
    clearDraft(current.set.id);
    alert('수업이 끝났어요.\n아무것도 쓰지 않아서 제출되지 않았어요.');
    showSets();
    return;
  }
  await flushWork();
  current.autoNote = '수업이 끝나서 쓴 데까지 자동으로 제출했어요.';
  await submitNow($('cl-error'));
  if (!current.done) { show('view-class'); document.body.classList.add('in-class'); }
}
$('cl-submit').addEventListener('click', async () => {
  const left = current.problems.length - answeredCount();
  if (!confirm(left ? `아직 ${left}문항에 답을 쓰지 않았어요. 그래도 제출할까요?\n(제출하면 고칠 수 없어요)` : '제출하면 고칠 수 없어요. 제출할까요?')) return;
  $('cl-submit').disabled = true;
  try {
    await flushWork();
    await submitNow($('cl-error'));
    if (current.done) leaveClass();
  } finally { $('cl-submit').disabled = false; }
});
// 수업이 끝난 뒤 처음 목록을 열 때: 그 수업에서 풀던 것이 남아 있으면 자동 제출
async function submitLeftovers(sets) {
  const notes = [];
  for (const s of sets) {
    const d = loadDraft(s.id);
    if (!d?.classLive || (s.live_on && sameTime(s.live_at, d.classLive))) continue;
    const hasAns = Object.values(d.answers || {}).some((v) => String(v ?? '').trim() !== '');
    const hasWork = Object.values(d.works || {}).some((w) => w);
    if (!hasAns && !hasWork) { clearDraft(s.id); continue; }
    try {
      for (const [pid, w] of Object.entries(d.works || {})) if (w) await api.saveWork(s.id, pid, student.no, student.name, student.pin, w);
      const res = await api.submitAttempt(s.id, student.no, student.name, student.pin, d.answers || {}, null, false);
      clearDraft(s.id);
      notes.push(`수업 때 풀던 ‘${s.title}’을(를) 자동으로 제출했어요. (${res.score} / ${res.total})`);
    } catch (e) { notes.push(`‘${s.title}’ 자동 제출 실패: ${e.message}`); }
  }
  return notes;
}
// 문제지 목록을 보고 있는 동안: 15초마다 수업 시작/끝을 확인
setInterval(async () => {
  if ($('view-sets').classList.contains('hidden') || document.visibilityState !== 'visible' || !student) return;
  try {
    const [sets, tasks] = await Promise.all([api.listOpenSets(), api.listOpenTasks(student.no, student.name, student.pin).catch(() => setCache.tasks)]);
    const key = (xs) => xs.filter((x) => x.live_on).map((x) => x.id + x.live_at).join();
    const tkey = (xs) => (xs || []).map((x) => x.id + x.open_until).join();
    if (key(sets) !== key(setCache.sets) || tkey(tasks) !== tkey(setCache.tasks)) showSets();
  } catch { /* 무시 */ }
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !student) return;
  if (!$('view-sets').classList.contains('hidden')) showSets();
  else if (current?.mode === 'class' && !current.done && !$('view-class').classList.contains('hidden')) classPing();
});

// ---------------- 수행평가 제출 ----------------
// 선생님이 [제출 받기]를 열어 둔 동안만. 사진 · 파일 · 글 · 펜 중 과제가 받는 것만 보임.
// 글과 펜은 이 기기에 저절로 저장(제출하면 지움). 사진 · 파일은 화면을 나가면 다시 골라야 함
const TASK_KIND = { photo: '사진', file: '파일', text: '글', pen: '펜' };
const MAX_FILE = 15 * 1024 * 1024;
let task = null, tkPad = null;
const taskDraftKey = (id) => `math-quiz-task:${student?.no}:${id}`;
const fmtWhen = (s) => { let d = new Date(s); const midnight = d.getHours() === 0 && d.getMinutes() === 0;
  if (midnight) d = new Date(d - 60e3);   // 자정은 '그날 밤 12시'로
  const today = d.toDateString() === new Date().toDateString();
  if (midnight) return `${today ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`} 밤 12시`;
  return `${today ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`} ${d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`; };
const untilText = (t) => (t.open_until ? `${fmtWhen(t.open_until)}까지 낼 수 있어요` : '선생님이 닫을 때까지 낼 수 있어요');
function subSummary(sub) {
  const n = {}; for (const f of sub.files || []) n[f.kind] = (n[f.kind] || 0) + 1;
  const parts = Object.entries(n).map(([k, c]) => `${TASK_KIND[k]} ${c}`);
  if ((sub.body || '').trim()) parts.push(`글 ${sub.body.trim().length}자`);
  return parts.join(' · ');
}
function renderTaskCards() {
  const ts = setCache.tasks || [];
  $('task-cards').innerHTML = ts.map((t) => {
    const s = t.sub;
    const state = !s ? '<span class="tk-state todo">아직 안 냈어요</span>'
      : !s.complete ? '<span class="tk-state warn">파일을 다 올리지 못했어요. 다시 내 주세요</span>'
      : `<span class="tk-state ok">✓ ${esc(fmtWhen(s.submitted_at))} 냄 · ${esc(subSummary(s))}</span>`;
    return `<div class="task-card${s?.complete ? ' done' : ''}"><div class="tk-tag">수행평가</div>
      <strong>${esc(t.title)}</strong><span class="small tk-until">${esc(untilText(t))} · ${t.kinds.map((k) => TASK_KIND[k]).join(' · ')}</span>
      ${state}<button class="${s?.complete ? 'soft' : 'primary'}" data-task="${esc(t.id)}">${s?.complete ? '다시 내기' : '제출하기'}</button></div>`;
  }).join('');
}
$('task-cards').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-task]');
  if (b) openTask(setCache.tasks.find((t) => t.id === b.dataset.task));
});
function openTask(t) {
  if (!t) return;
  const d = (() => { try { return JSON.parse(localStorage.getItem(taskDraftKey(t.id))) || {}; } catch { return {}; } })();
  task = { t, photos: [], files: [], body: d.body ?? (t.sub?.body || ''), pen: d.pen || '' };
  $('tk-title').textContent = t.title;
  $('tk-when').textContent = `${t.subject} · ${untilText(t)}`;
  $('tk-guide').innerHTML = t.guide ? t.guide.split('\n').map((l) => `<p>${esc(l)}</p>`).join('') : '';
  const s = t.sub;
  $('tk-prev').classList.toggle('hidden', !s);
  $('tk-prev').innerHTML = !s ? '' : s.complete
    ? `<strong>✓ ${esc(fmtWhen(s.submitted_at))}에 냈어요</strong> <span class="muted small">(${esc(subSummary(s))})</span><p class="small">다시 내면 앞에 낸 것은 모두 지워지고 새로 낸 것으로 바뀌어요. 사진 · 파일도 다시 넣어 주세요.</p>`
    : '<strong class="warn-text">지난번에 파일을 다 올리지 못했어요.</strong><p class="small">다시 넣고 제출해 주세요.</p>';
  for (const k of ['photo', 'file', 'text', 'pen']) $('tk-' + k).classList.toggle('hidden', !t.kinds.includes(k));
  $('tk-body').value = task.body;
  $('tk-error').textContent = ''; $('tk-progress').textContent = '';
  $('tk-submit').disabled = false;
  renderTaskFiles(); countBody();
  show('view-task');
  if (t.kinds.includes('pen')) {
    if (!tkPad) {
      tkPad = new Pad($('tk-pad-wrap'), $('tk-pad'), () => { task.pen = tkPad.data(); saveTaskDraft(); });
      wirePadTools(document.querySelector('#tk-pen .pad-tools'), () => tkPad);
    }
    tkPad.load(task.pen);
  }
}
function saveTaskDraft() {
  if (!task) return;
  try { localStorage.setItem(taskDraftKey(task.t.id), JSON.stringify({ body: task.body, pen: task.pen, at: Date.now() })); } catch { /* 저장 공간 부족 */ }
}
const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
function renderTaskFiles() {
  $('tk-photos').innerHTML = task.photos.map((p, i) => `<div class="tk-thumb"><img src="${p.url}" alt="사진 ${i + 1}"><button type="button" data-rm-photo="${i}" aria-label="사진 ${i + 1} 빼기">✕</button></div>`).join('');
  $('tk-files').innerHTML = task.files.map((f, i) => `<li><span class="tk-fname">${esc(f.name)}</span><span class="muted small">${fmtSize(f.blob.size)}</span><button type="button" class="link small" data-rm-file="${i}">빼기</button></li>`).join('');
}
function countBody() { const n = $('tk-body').value.length; $('tk-body-n').textContent = n ? `${n}자` : ''; }
$('tk-body').addEventListener('input', () => { task.body = $('tk-body').value; countBody(); saveTaskDraft(); });
$('tk-photos').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-rm-photo]'); if (!b) return;
  const [p] = task.photos.splice(Number(b.dataset.rmPhoto), 1); URL.revokeObjectURL(p.url); renderTaskFiles();
});
$('tk-files').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-rm-file]'); if (!b) return;
  task.files.splice(Number(b.dataset.rmFile), 1); renderTaskFiles();
});
$('tk-photo-in').addEventListener('change', async (ev) => {
  const list = [...ev.target.files]; ev.target.value = '';
  $('tk-progress').textContent = '사진 줄이는 중…';
  for (const f of list) {
    let blob = f;
    try { blob = await resizeImage(f, 2000, 'image/jpeg'); } catch { /* 줄이지 못하면 그대로 */ }
    if (blob.size > MAX_FILE) { alert(`사진이 너무 커요: ${f.name}`); continue; }
    task.photos.push({ blob, url: URL.createObjectURL(blob) });
  }
  $('tk-progress').textContent = '';
  renderTaskFiles();
});
$('tk-file-in').addEventListener('change', (ev) => {
  for (const f of ev.target.files) {
    if (f.size > MAX_FILE) { alert(`‘${f.name}’은(는) ${fmtSize(f.size)}라서 낼 수 없어요. 15MB까지 낼 수 있어요.`); continue; }
    if (!f.size) { alert(`‘${f.name}’은(는) 빈 파일이에요.`); continue; }
    task.files.push({ blob: f, name: f.name });
  }
  ev.target.value = '';
  renderTaskFiles();
});
// 펜 풀이 → 흰 바탕 PNG
async function penPng(str) {
  const tmp = document.createElement('canvas');
  drawWorkThumb(tmp, str, 1000);
  const c = document.createElement('canvas'); c.width = tmp.width; c.height = tmp.height;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(tmp, 0, 0);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
$('tk-back').addEventListener('click', () => {
  if ((task.photos.length || task.files.length) && !confirm('목록으로 나갈까요?\n고른 사진 · 파일은 다시 골라야 해요. (글 · 펜은 저장돼요)')) return;
  task = null; showSets();
});
$('tk-submit').addEventListener('click', async () => {
  const t = task.t;
  const files = [
    ...task.photos.map((p, i) => ({ kind: 'photo', name: `사진 ${i + 1}.jpg`, mime: p.blob.type, blob: p.blob })),
    ...task.files.map((f) => ({ kind: 'file', name: f.name, mime: f.blob.type, blob: f.blob })),
  ];
  if (t.kinds.includes('pen') && tkPad && !workIsEmpty(task.pen)) files.push({ kind: 'pen', name: '펜 풀이.png', mime: 'image/png', blob: await penPng(task.pen) });
  const body = t.kinds.includes('text') ? task.body.trim() : '';
  $('tk-error').textContent = '';
  if (!files.length && !body) { $('tk-error').textContent = `낼 것이 없어요. ${t.kinds.map((k) => TASK_KIND[k]).join(' · ')} 중 하나는 넣어 주세요.`; return; }
  if (files.length > 10) { $('tk-error').textContent = '사진 · 파일은 모두 합쳐 10개까지 낼 수 있어요.'; return; }
  const what = [files.length ? `파일 ${files.length}개` : '', body ? `글 ${body.length}자` : ''].filter(Boolean).join(' · ');
  if (!confirm(`${t.sub?.complete ? '앞에 낸 것을 지우고 ' : ''}${what}를 낼까요?`)) return;
  $('tk-submit').disabled = true;
  try {
    await api.submitTask(t.id, student.no, student.name, student.pin, body, files,
      (i, n) => { $('tk-progress').textContent = n ? `올리는 중 ${i} / ${n}…` : '보내는 중…'; });
    localStorage.removeItem(taskDraftKey(t.id));
    $('tk-progress').textContent = '';
    alert('제출했어요!\n선생님이 열어 둔 동안에는 다시 낼 수 있어요.');
    task = null; showSets();
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    $('tk-progress').textContent = '';
    $('tk-error').textContent = e.message + (/fetch|network|Failed/i.test(e.message) ? ' (인터넷 연결을 확인하고 다시 눌러 주세요)' : '');
    $('tk-submit').disabled = false;
  }
});

// ---------------- 시간 재며 한 문제씩 ----------------
let clockTimer = null;
function startTimedIntro() {
  $('timed-title').textContent = current.set.title;
  $('timed-progress').textContent = current.resume?.queue?.length
    ? `이어서 풀기 · 남은 ${current.resume.queue.length} / ${current.problems.length}문항` : `${current.problems.length}문항`;
  $('timed-error').textContent = '';
  $('timed-intro').classList.remove('hidden');
  $('timed-box').classList.add('hidden');
  show('view-timed');
}
$('btn-timed-cancel').addEventListener('click', showSets);
$('btn-timed-start').addEventListener('click', () => {
  // queue: 앞으로 풀 문제 순서(문제 번호 0부터). 패스하면 맨 뒤로 보낸다.
  const r = current.resume, idx = new Map(current.problems.map((p, i) => [p.id, i]));
  if (r?.queue?.length) {   // 이어서 풀기: 남은 순서 · 패스 · 쓴 시간 그대로
    current.queue = r.queue.map((id) => idx.get(id)).filter((i) => i != null);
    current.passed = new Set(r.passed || []);
    current.times = { ...(r.times || {}) };
  } else {
    current.queue = current.problems.map((_, i) => i);
    current.passed = new Set();   // 한 번이라도 패스한 문제
    current.times = {};           // 문제별 누적 시간(초)
  }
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
  let lastSave = performance.now();
  const tick = () => {
    $('timed-clock').textContent = fmtClock(before + Math.floor((performance.now() - current.startAt) / 1000));
    if (performance.now() - lastSave > 10000) { lastSave = performance.now(); saveDraft(); }   // 10초마다 저장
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
  saveDraft();
});
$('btn-timed-next').addEventListener('click', async () => {
  const p = current.problems[current.queue[0]], last = current.queue.length === 1;
  if (timedBlank(p) && !confirm(last
    ? '답을 입력하지 않았습니다. 이대로 제출할까요? (틀린 것으로 처리됩니다)'
    : '답을 입력하지 않았습니다. 이대로 넘어갈까요?\n(틀린 것으로 처리되고 다시 돌아올 수 없습니다. 나중에 풀려면 ‘패스’를 누르세요)')) return;
  if (last && !timedBlank(p) && !confirm('제출하면 수정할 수 없습니다. 제출할까요?')) return;
  addTime(p);
  current.queue.shift();
  if (!last) { showTimedProblem(); saveDraft(); return; }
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
// 작은 꺾은선 (0~100%), 점이 하나면 점만
function sparkline(ps) {
  const W = 64, H = 22, pad = 3;
  const x = (k) => ps.length === 1 ? W / 2 : pad + (k * (W - 2 * pad)) / (ps.length - 1);
  const y = (v) => H - pad - (v / 100) * (H - 2 * pad);
  const pts = ps.map((v, k) => `${x(k).toFixed(1)},${y(v).toFixed(1)}`);
  return `<svg class="spark" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <line x1="0" y1="${H - pad}" x2="${W}" y2="${H - pad}" class="spark-base"/>
    ${ps.length > 1 ? `<polyline points="${pts.join(' ')}" class="spark-line"/>` : ''}
    ${pts.map((p, k) => `<circle cx="${p.split(',')[0]}" cy="${p.split(',')[1]}" r="${k === ps.length - 1 ? 2.6 : 2}" class="spark-dot"/>`).join('')}</svg>`;
}
// 해설 글: 한 줄씩, 문자·지수·첨자는 시험지처럼
const expHtml = (t) => String(t).split('\n').map((l) => l.trim() ? `<p>${mathText(l)}</p>` : '').join('');

function renderResult(res, review = false) {
  $('result-title').textContent = current.set.title;
  $('result-score').textContent = `${res.total}문항 중 ${res.score}문항 정답`;
  $('result-note').textContent = review ? `${fmtDate(res.created_at)}에 낸 답 기준${res.tries > 1 ? ` (${res.tries}번째 풀이)` : ''}`
    : current.autoNote || (res.only_wrong ? `틀린 ${res.results.length}문항만 다시 풀었어요. 점수는 전에 맞힌 문제까지 합친 것이에요.` : '');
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
      ${(r.work ?? current?.works?.[r.problem_id]) ? `<div class="my-work"><div class="exp-h">내 풀이</div><canvas data-work="${esc(r.problem_id)}"></canvas></div>` : ''}
      ${r.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(r.explanation)}</div></div>` : ''}
      <div class="fb-row" data-pid="${esc(r.problem_id)}"><span class="fb-q">해설을 보니</span>
        <button type="button" class="fb-btn yes" data-fb="1" aria-pressed="${r.understood === true}">이해했어요</button>
        <button type="button" class="fb-btn no" data-fb="0" aria-pressed="${r.understood === false}">모르겠어요</button></div>
    </div>`).join('');
  show('view-result');
  // 내 펜 풀이 (제출 결과는 이 기기 것, 해설 다시 보기는 서버 것)
  for (const c of $('result-list').querySelectorAll('canvas[data-work]')) {
    const r = res.results.find((x) => x.problem_id === c.dataset.work);
    drawWorkThumb(c, r.work ?? current?.works?.[r.problem_id], c.parentElement.clientWidth, 520);
  }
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

  // 점수 변화: 문제지마다 1회 → 2회 → 3회 (최근에 푼 문제지부터)
  const bySet = new Map();
  for (const a of [...rec.attempts].sort((x, y) => x.created_at.localeCompare(y.created_at))) {
    const k = a.set_id || a.set_title;
    if (!bySet.has(k)) bySet.set(k, { title: a.set_title, list: [] });
    bySet.get(k).list.push(a);
  }
  const trends = [...bySet.values()].sort((x, y) => y.list.at(-1).created_at.localeCompare(x.list.at(-1).created_at));
  $('rec-attempts').innerHTML = trends.map(({ title, list }) => {
    const ps = list.map((a) => pct(a.score, a.total));
    const diff = ps.length > 1 ? ps.at(-1) - ps.at(-2) : null;   // 바로 전보다
    return `
    <li class="trend-row">
      <div class="trend-title">${esc(title)} <span class="muted small">${(d => `${d.getMonth() + 1}/${d.getDate()}`)(new Date(list.at(-1).created_at))}</span></div>
      <div class="trend-line">${sparkline(ps)}
        <span class="trend-ps">${list.map((a, k) => `<span class="tr-p${k === list.length - 1 ? ' last' : ''}" title="${k + 1}회 ${a.score}/${a.total}">${ps[k]}%</span>`).join('<span class="tr-arrow">→</span>')}</span>
        ${diff == null ? '' : `<span class="tr-diff ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '▲' : diff < 0 ? '▼' : ''}${Math.abs(diff)}%p</span>`}</div>
    </li>`;
  }).join('');
}
// 해설 '이해했어요 / 모르겠어요': 누른 것을 다시 누르면 표시 지움. 선생님 대시보드 문항별로 모임
$('result-list').addEventListener('click', async (ev) => {
  const b = ev.target.closest('.fb-btn');
  if (!b || !current?.set) return;
  const row = b.closest('.fb-row');
  const was = [...row.querySelectorAll('.fb-btn')].map((x) => x.getAttribute('aria-pressed'));
  const on = b.getAttribute('aria-pressed') !== 'true';
  row.querySelectorAll('.fb-btn').forEach((x) => x.setAttribute('aria-pressed', String(on && x === b)));
  try {
    await api.setFeedback(current.set.id, row.dataset.pid, student.no, student.name, student.pin, on ? b.dataset.fb === '1' : null);
  } catch (e) {
    row.querySelectorAll('.fb-btn').forEach((x, k) => x.setAttribute('aria-pressed', was[k]));
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    fail(e);
  }
});

// 비밀번호 바꾸기 (내 기록 화면 아래)
$('btn-pin-change').addEventListener('click', () => {
  for (const id of ['cp-old', 'cp-new', 'cp-new2']) $(id).value = '';
  $('cp-error').textContent = '';
  $('dlg-pin').showModal();
});
$('cp-cancel').addEventListener('click', () => $('dlg-pin').close());
$('form-pin').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const oldPin = $('cp-old').value.trim(), newPin = $('cp-new').value.trim();
  const err = (m) => { $('cp-error').textContent = m; };
  if (!/^[0-9]{4}$/.test(oldPin) || !/^[0-9]{4}$/.test(newPin)) return err('비밀번호는 숫자 4자리입니다.');
  if (newPin !== $('cp-new2').value.trim()) return err('새 비밀번호 두 개가 서로 달라요.');
  const why = easyPinReason(newPin, student.no);
  if (why) return err(why);
  $('cp-ok').disabled = true;
  try {
    await api.changePin(student.no, student.name, oldPin, newPin);
    student.pin = newPin;
    sessionStorage.setItem(PIN_KEY, newPin);
    $('dlg-pin').close();
    $('pin-done').classList.remove('hidden');
    setTimeout(() => $('pin-done').classList.add('hidden'), 4000);
  } catch (e) { err(e.message); }
  finally { $('cp-ok').disabled = false; }
});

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
