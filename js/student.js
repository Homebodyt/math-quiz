import { api, isDemo, demoByUrl } from './api.js?v=74';
import { problemHtml, bodyHtml, mathText, fracText } from './paper.js?v=15';
import { Pad, drawWorkThumb, workIsEmpty, nextPadBg, padBgName } from './pad.js?v=3';
import { setupBack } from './back.js?v=5';
import { conceptHtml } from './concept.js?v=7';
import { resizeImage } from './image.js?v=2';
import { esc, imgHtml, easyPinReason, CHOICE_MARKS } from './grade.js';
import { DEFAULT_THRESHOLD, SUBJECTS, MAX_TRIES, KINDS, kindOf, RETRY_DAYS, kstDay, GRADE_CUTS, DEFAULT_TARGET_GRADE, TIME_MIN_TAKERS, timeRatio, classPoints, CONSENT_VER, addBin, wAcc, wAccParts, ACC_NAMES, setSort, SERIES, SERIES_PASS, UNIT_TYPES, unitOf, timeEst, blendTargets } from './config.js?v=30';

const $ = (id) => document.getElementById(id);
// 데모(?demo)는 다른 이름으로 저장 → 실제 로그인 정보와 섞이지 않음
const STUDENT_KEY = isDemo ? 'math-quiz-student-demo' : 'math-quiz-student';   // 학번·이름 (다음에 자동 입력)
const PIN_KEY = isDemo ? 'math-quiz-pin-demo' : 'math-quiz-pin';
// '이 기기에서 비밀번호 기억하기'(학생 개인 기기용): localStorage에 30일 (로그아웃 · 비밀번호 틀림이면 지움)
const PIN_KEEP_KEY = PIN_KEY + '-keep';
const PIN_KEEP_DAYS = 30;
function keepPin(pin) { localStorage.setItem(PIN_KEEP_KEY, JSON.stringify({ pin, until: Date.now() + PIN_KEEP_DAYS * 864e5 })); }
function keptPin() {
  try { const d = JSON.parse(localStorage.getItem(PIN_KEEP_KEY)); if (d?.pin && d.until > Date.now()) return d.pin; } catch { /* 무시 */ }
  localStorage.removeItem(PIN_KEEP_KEY);
  return null;
}             // 비밀번호는 이 창을 닫으면 사라짐 (sessionStorage)
const VIEWS = ['view-login', 'view-home', 'view-notes', 'view-sets', 'view-result', 'view-record', 'view-class', 'view-wait', 'view-focus', 'view-task', 'view-note', 'view-practice', 'view-series'];
let student = null; // { no, name, pin }
let current = null; // { set, problems, answers, times, idx, done }

function show(view) {
  for (const v of VIEWS) $(v).classList.toggle('hidden', v !== view);
  window.scrollTo(0, 0);
  if (typeof placeNote === 'function') placeNote();
}
function setWho() {
  $('who').textContent = student ? `${student.no} ${student.name}` : '';
  $('btn-change').classList.toggle('hidden', !student);
}
function fail(e) { $('global-error').textContent = e?.message || String(e); }
const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : 0);
function fmtSec(sec) {
  if (sec == null) return '';
  const m = Math.floor(sec / 60), s2 = sec % 60;
  return m ? `${m}분 ${s2}초` : `${s2}초`;
}
const fmtDate = (s) => new Date(s).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

// ---------------- 개인정보 수집 · 이용 동의 (052, 2026-12 사용자 요청) ----------------
// 처음 가입할 때 비밀번호를 정하기 전에 한 번 · 그전에 가입한 학생(또는 안내문이 바뀌면)은 다음 로그인 때 한 번. 동의하지 않으면 앱을 못 씀
const NO_CONSENT = '동의하지 않으면 이 앱을 쓸 수 없어요. 선생님께 말씀드리면 다른 방법으로 수업에 참여할 수 있어요.';
function askConsent() {
  return new Promise((resolve) => {
    const d = $('dlg-consent');
    $('cs-chk').checked = false; $('cs-ok').disabled = true; $('cs-error').textContent = '';
    d.querySelector('.consent-text').scrollTop = 0;
    let done = false;
    const fin = (v) => { if (done) return; done = true; d.removeEventListener('cancel', onCancel); d.close(); resolve(v); };
    const onCancel = (e) => { e.preventDefault(); fin(false); };
    d.addEventListener('cancel', onCancel);
    $('cs-ok').onclick = () => fin(true);
    $('cs-no').onclick = () => fin(false);
    d.showModal();
  });
}
$('cs-chk').addEventListener('change', () => { $('cs-ok').disabled = !$('cs-chk').checked; });
// 로그인한 학생이 아직 이번 판 안내문에 동의하지 않았으면 물어봄 → false면 로그아웃
async function ensureConsent(no, name, pin) {
  let ver;
  try { ver = (await api.studentConsent(no, name, pin)).ver; } catch { return true; }   // 인터넷 문제 등은 다음 로그인 때 다시
  if (ver >= CONSENT_VER) return true;
  if (!(await askConsent())) return false;
  try { await api.studentConsent(no, name, pin, CONSENT_VER); } catch { /* 다음 로그인 때 다시 물어봄 */ }
  return true;
}

// ---------------- 로그인 ----------------
let pendingNew = false;
// 비밀번호 보기 (눈 모양)
document.querySelectorAll('.fl-eye').forEach((b) => b.addEventListener('click', () => {
  const i = b.parentElement.querySelector('input'); const on = i.type === 'password';
  i.type = on ? 'text' : 'password'; b.classList.toggle('on', on); b.setAttribute('aria-label', on ? '비밀번호 숨기기' : '비밀번호 보기');
}));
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
      try { await api.studentConsent(no, name, pin, CONSENT_VER); } catch { /* 다음 로그인 때 다시 물어봄 */ }
    } else {
      const res = await api.checkStudent(no, name, pin, false);
      if (res.status === 'new') {
        const why = easyPinReason(pin, no);
        if (why) { $('login-error').textContent = `처음 오셨네요! 비밀번호를 정해야 하는데, ${why}`; $('in-pin').value = ''; $('in-pin').focus(); return; }
        if (!(await askConsent())) { $('login-error').textContent = NO_CONSENT; return; }
        pendingNew = true;
        $('pin-new-box').classList.remove('hidden');
        $('btn-login').textContent = '비밀번호 정하고 시작하기';
        $('in-pin2').value = '';
        $('in-pin2').focus();
        return;
      }
      if (!(await ensureConsent(no, name, pin))) { $('login-error').textContent = NO_CONSENT; return; }
    }
    student = { no, name, pin };
    localStorage.setItem(STUDENT_KEY, JSON.stringify({ no, name }));
    sessionStorage.setItem(PIN_KEY, pin);
    if ($('in-remember').checked) keepPin(pin); else localStorage.removeItem(PIN_KEEP_KEY);
    resetNewBox();
    setWho();
    showHome();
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
  if (inSolve()) { tStop(); saveDraft(); leaveClass(); }
  sessionStorage.removeItem(PIN_KEY);
  localStorage.removeItem(PIN_KEEP_KEY);
  student = null;
  // 다른 학생이 들어올 수 있으니 앞 학생 자료를 비움
  homeLoaded = false; lastRec = null; lastTime = null; lastSteps = null; lastPrac = null; lastNote = null; setCache = { sets: [], done: new Map(), tasks: [] };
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
    lastRec = rec;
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

// 문제지 · 기록 · 수행평가 · 시간 · 오답노트를 한 번에 받음 (처음 화면과 문제지 목록이 같이 씀)
async function loadAll() {
  const sets = await api.listOpenSets();
  const notes = await submitLeftovers(sets);
  const [done, tasks, times, steps, prac] = await Promise.all([doneSets(), api.listOpenTasks(student.no, student.name, student.pin).catch(() => []),
    api.getTimeStats(student.no, student.name, student.pin).catch(() => null), api.getMySteps(student.no, student.name, student.pin).catch(() => null),
    api.getPracticeList(student.no, student.name, student.pin).catch(() => null), loadNote(),
    api.getSpeedRank(student.no, student.name, student.pin).then((r) => { lastRank = r; }).catch(() => { lastRank = null; }),
    api.getMyClassLog(student.no, student.name, student.pin).then((r) => { lastClass = r; }).catch(() => {}),
    api.getMyEvents(student.no, student.name, student.pin).then((r) => { lastEvents = r; }).catch(() => { lastEvents = null; })]);
  setCache = { sets, done, tasks };
  // 048: 지금 수업에서 이미 낸 문제지면 설명 시간을 따라감 (앱을 다시 열어도)
  const lv = sets.find((s) => s.live_on && (done.get(s.id) || []).some((a) => a.created_at && Date.parse(a.created_at) >= Date.parse(s.live_at) - 2000));
  if (lv) watchLive(lv.id, lv.title, lv.live_at);
  lastTime = times; lastSteps = steps; if (prac) lastPrac = prac;
  $('class-note').innerHTML = notes.map((n) => `<p>${esc(n)}</p>`).join('');
  $('class-note').classList.toggle('hidden', !notes.length);
}
let listView = 'sets';   // 풀기 · 결과에서 돌아갈 목록 (문제지 목록 | 단원 문제집)
const backToList = () => (listView === 'series' ? showSeries() : showSets());
async function showSets() {
  listView = 'sets';
  $('global-error').textContent = '';
  show('view-sets');
  if (setCache.sets.length) renderSetList(); else $('set-list').innerHTML = '<li class="muted">불러오는 중…</li>';
  try { await loadAll(); renderSetList(); }
  catch (e) { $('set-list').innerHTML = ''; if (isAuthError(e.message)) { authFailed(e.message); return; } fail(e); }
}
$('sets-back').addEventListener('click', () => showHome());
const subjOf = (s) => s.subject || '확률과 통계';
// 목록 맨 위 그림: 고른 과목마다 다른 수학 그림 (흰 선, 노을색 바탕 위)
const W = (o) => `rgba(122,92,60,${o})`;   // 위쪽 띠 그림 색 (아이보리 바탕 위 갈색 선)
const INK = '#7a5c3c';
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
      + `<path d="${ex}" fill="none" stroke="${INK}" stroke-width="2.5"/><path d="${lp}" fill="none" stroke="${W(.75)}" stroke-width="2"/>`
      + T(64, 22, 'y = 2ˣ', 13) + T(118, 92, 'y = log₂x', 12, .8);
  }
  if (subject === '미적분Ⅰ') {
    // 곡선과 접선 (미분계수)
    const f = (x) => 70 - 40 * Math.sin((x - 20) / 26);
    const x0 = 34, m = -40 / 26 * Math.cos((x0 - 20) / 26), y0 = f(x0);
    return axis(118, 14) + `<path d="${pathOf(f, 14, 168)}" fill="none" stroke="${INK}" stroke-width="2.5"/>`
      + `<line x1="${x0 - 22}" y1="${(y0 - m * 22).toFixed(1)}" x2="${x0 + 34}" y2="${(y0 + m * 34).toFixed(1)}" stroke="${W(.75)}" stroke-width="1.6" stroke-dasharray="5 3"/>`
      + `<circle cx="${x0}" cy="${y0.toFixed(1)}" r="4.5" fill="${INK}"/>` + T(x0 + 12, y0 + 26, "f′(a)", 14);
  }
  if (subject === '미적분Ⅱ') {
    // 곡선 아래 넓이 (정적분)
    const f = (x) => 112 - (10 + 0.0055 * (x - 10) ** 2);
    let area = `M60 118`; for (let x = 60; x <= 132; x += 2) area += ` L${x} ${f(x).toFixed(1)}`; area += ' L132 118Z';
    return `<line x1="0" y1="118" x2="170" y2="118" stroke="${W(.6)}" stroke-width="1.5"/>`
      + `<path d="${area}" fill="${W(.3)}"/><path d="${pathOf(f, 0, 160)}" fill="none" stroke="${INK}" stroke-width="2.5"/>`
      + T(56, 130, 'a', 12) + T(129, 130, 'b', 12) + T(8, 40, '∫ f(x) dx', 15);
  }
  if (subject === '확률과 통계') {
    // 이항분포 막대그래프
    const h = [3, 8, 16, 24, 27, 22, 14, 7, 3];
    return h.map((v, i) => `<rect x="${12 + i * 17}" y="${118 - v * 3.6}" width="13" height="${v * 3.6}" rx="3" fill="${i === 4 ? INK : W(.45)}"/>`).join('')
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
  if (live.length) { main = '지금 수업 중이에요'; sub = '아래 [수업 들어가기]를 눌러요'; }
  else if (todo) { main = `안 푼 문제지 <b>${todo}</b>개`; sub = ''; }
  else if (retry) { main = `다시 풀 문제지 <b>${retry}</b>개`; sub = ''; }
  else if (inSubject.length) { main = '모두 풀었어요'; sub = ''; }
  else { main = '아직 열린 문제지가 없어요'; sub = ''; }
  $('hero-main').innerHTML = main;
  $('hero-sub').innerHTML = esc(sub);   // 과목은 아래 과목 버튼 줄에 보이므로 뺌 (띠를 작게)
  $('hero-art').innerHTML = heroArt(subject);
}
// 상태: 안 푼 것 / 다시 풀 것(가장 최근 점수가 만점이 아니고 기회가 남음) / 다 맞음(가장 최근 만점) / 기회 끝
function setState(s) {
  const t = setCache.done.get(s.id) || [];
  if (!t.length) return 'todo';
  const last = t[t.length - 1];
  if (last.score >= last.total) return 'perfect';
  return t.length < MAX_TRIES ? 'retry' : 'over';
}
// 지금 바로 다시 풀 수 있는지 (다 맞지 않았고 · 기회가 남았고 · 기다리는 날이 지남)
function setCanRetry(s) {
  if (setState(s) !== 'retry') return false;
  const t = setCache.done.get(s.id);
  return kstDay(t[t.length - 1].created_at) + RETRY_DAYS <= kstDay(Date.now());
}
// 수업 중 카드 (처음 화면 · 문제지 목록 맨 위)
function renderLive() {
  const html = setCache.sets.filter((s) => s.live_on).map((s) => `
    <div class="live-card"><div class="live-tag"><span class="live-dot"></span>수업 중</div>
      <strong>${esc(s.title)}</strong><span class="muted small">${s.problem_count}문항 · 태블릿에 풀이를 쓰며 풀어요</span>
      <button class="primary" data-live-set="${esc(s.id)}">수업 들어가기</button></div>`).join('');
  $('live-sets').innerHTML = html; $('sets-live').innerHTML = html;
}
// 문제지 종류 (학습지 · 실전 점검 · 보충 …, 교사가 정함). 고른 것은 기억하지 않음
let kindFilter = 'all';
function renderSetList() {
  const { done } = setCache;
  const live = setCache.sets.filter((s) => s.live_on);
  const sets = setCache.sets.filter((s) => !s.live_on && !s.series_step);   // 단원 문제집은 따로 메뉴
  // 수업 중인 문제지는 맨 위에 크게 (과목 · 종류 · 상태 상자와 상관없이)
  renderLive();
  const saved = localStorage.getItem(SUBJECT_KEY);
  const subjects = [...new Set([...SUBJECTS, ...sets.map(subjOf)])];
  const sel = saved && subjects.includes(saved) ? saved : 'all';
  // 과목 상자 (과목이 늘어나도 되게 펼침 상자, 고른 과목은 기기에 기억). 이름이 잘리지 않게 개수는 안 붙임
  $('f-subject').innerHTML = ['all', ...subjects].map((sub) =>
    `<option value="${esc(sub)}"${sub === sel ? ' selected' : ''}>${sub === 'all' ? '전체' : esc(sub)}</option>`).join('');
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
  const stateOf = setState, canRetry = setCanRetry;
  renderHero(live, bySubject, stateOf, canRetry, sel);
  const STATES = [['all', '전체'], ['todo', '안 푼 것'], ['retry', '다시 풀 것'], ['perfect', '다 맞음'], ['over', '기회 끝']];
  if (!STATES.some(([v]) => v === doneFilter)) doneFilter = 'all';
  $('f-done').innerHTML = STATES.map(([v, t]) => {
    const n = byKind.filter((s) => v === 'all' || stateOf(s) === v).length;
    return (v === 'all' || n || v === doneFilter) ? `<option value="${v}"${v === doneFilter ? ' selected' : ''}>${t} (${n})</option>` : '';
  }).join('');
  const list = byKind.filter((s) => doneFilter === 'all' || stateOf(s) === doneFilter).sort(setSort);
  const grouped = kindFilter === 'all' && new Set(list.map(kindOf)).size > 1;   // 종류가 섞이면 종류마다 작은 제목
  $('set-empty').textContent = sets.length === 0 ? '지금 풀 수 있는 문제지가 없습니다.'
    : bySubject.length === 0 ? `‘${sel}’ 과목에 공개된 문제지가 아직 없어요. 과목을 ‘전체’로 바꾸면 다른 과목도 볼 수 있어요.`
    : ({ todo: '안 푼 문제지가 없어요. 모두 풀었어요!', retry: '다시 풀 문제지가 없어요.', perfect: '아직 다 맞은 문제지가 없어요.', over: '기회를 다 쓴 문제지가 없어요.' })[doneFilter] || '문제지가 없어요.';
  $('set-empty').classList.toggle('hidden', list.length > 0);
  $('set-list').innerHTML = list.map((s, i) => {
    const head = grouped && (i === 0 || kindOf(list[i - 1]) !== kindOf(s)) ? `<li class="set-group">${esc(kindOf(s))}<span>${list.filter((x) => kindOf(x) === kindOf(s)).length}</span></li>` : '';
    return head + setRowHtml(s, sel);
  }).join('');
}
// 문제지 한 줄 (문제지 목록 · 단원 문제집이 같이 씀). title · meta를 주면 그것으로
function setRowHtml(s, sel, title = null, meta = null) {
  const { done } = setCache, stateOf = setState;
    const tries = done.get(s.id) || [];
    const left = MAX_TRIES - tries.length;
    // 다시 풀기는 마지막으로 푼 날부터 RETRY_DAYS일 뒤부터 → 그전엔 'M/D부터' (눌리지 않음)
    const from = tries.length ? kstDay(tries[tries.length - 1].created_at) + RETRY_DAYS : 0;
    const wait = from > kstDay(Date.now());
    const fromLabel = () => { const d = new Date(from * 864e5); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}부터`; };
    // 처음엔 [풀기] 하나, 제출한 뒤엔 [풀기][해설]을 가로로 작게 (다시 풀 기회를 다 쓰면 [해설]만)
    const btn = tries.length === 0
      ? `<button class="primary" data-set="${esc(s.id)}" data-title="${esc(s.title)}">풀기</button>`
      : `<div class="set-btns">${left > 0
          && !wait ? `<button class="primary" data-set="${esc(s.id)}" data-title="${esc(s.title)}">풀기</button>` : ''}
          <button class="soft" data-review="${esc(s.id)}" data-title="${esc(s.title)}">해설</button>${s.challenge_count ? `<button class="soft chal-btn" data-chal="${esc(s.id)}" data-title="${esc(s.title)}" title="심화 ${s.challenge_count}문제">다음 걸음 ›</button>` : ''}</div>`;
    const scores = tries.map((a, k) => `<span class="try-n">${k + 1}회</span> ${a.score}/${a.total}`);
    return `<li class="set-row${tries.length ? ' set-done' : ' set-todo'}${stateOf(s) === 'perfect' ? ' set-perfect' : ''}"><strong class="set-title">${esc(title ?? s.title)}</strong>
        <div class="muted small set-meta">${meta ?? `${sel === 'all' ? `<span class="subject-tag">${esc(subjOf(s))}</span> · ` : ''}${s.problem_count}문항`}</div>
        ${tries.length ? '' : btn}
        ${tries.length ? `<div class="set-tries"><span class="done-mark">✓ 완료 <span class="done-score">${scores[0]}</span></span>${scores.slice(1).map((x) => `<span class="done-mark more">${x}</span>`).join('')}${stateOf(s) === 'perfect' ? '<span class="perfect-tag">다 맞음</span>' : left > 0 && wait ? `<span class="retry-wait" title="다시 풀기는 마지막으로 푼 날부터 ${RETRY_DAYS}일 뒤부터">다시 풀기 ${fromLabel()}</span>` : ''}${(() => { const l = tries[tries.length - 1]; const p = l.total ? Math.round(100 * l.score / l.total) : 0; return `<span class="try-bar" title="가장 최근 ${p}%"><i style="width:${p}%"></i></span>`; })()}</div>${btn}` : ''}</li>`;
}
$('f-subject').addEventListener('change', (ev) => {
  localStorage.setItem(SUBJECT_KEY, ev.target.value);
  renderSetList();
});
$('f-done').addEventListener('change', (ev) => { doneFilter = ev.target.value; renderSetList(); });
$('f-kind').addEventListener('change', (ev) => { kindFilter = ev.target.value; renderSetList(); });

async function onLiveClick(ev) {
  const b = ev.target.closest('[data-live-set]');
  if (!b) return;
  b.disabled = true;
  try { await enterClass(setCache.sets.find((s) => s.id === b.dataset.liveSet)); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } fail(e); }
  finally { b.disabled = false; }
}
$('live-sets').addEventListener('click', onLiveClick);
$('sets-live').addEventListener('click', onLiveClick);
async function onSetClick(ev) {
  const rv = ev.target.closest('button[data-review]');
  if (rv) { showReview(rv.dataset.review, rv.dataset.title, rv); return; }
  const ch = ev.target.closest('button[data-chal]');
  if (ch) { startChallenge(ch.dataset.chal, ch.dataset.title, 'list'); return; }
  const b = ev.target.closest('button[data-set]');
  if (!b) return;
  b.disabled = true;
  try {
    let problems = await api.getSetProblems(b.dataset.set);
    if (!problems.length) { alert('지금 수업 중인 문제지예요.\n선생님이 [풀이 시작]을 누르면 열려요. 맨 위 ‘수업 중’ 칸으로 들어와 기다려 주세요.'); return; }   // 051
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
    const concepts = setCache.sets.find((x) => x.id === b.dataset.set)?.series_step === 1 ? await fetchConcepts(problems) : null;   // 059
    current = { set: { id: b.dataset.set, title: b.dataset.title }, mode: 'solo', problems, concepts, answers: { ...(resume?.answers || {}) },
      works: PEN_DEVICE ? { ...(resume?.works || {}) } : {}, times: { ...(resume?.times || {}) }, hints: { ...(resume?.hints || {}) },
      idx: Math.min(resume?.idx || 0, problems.length - 1), done: false, onlyWrong,
      cSeen: [...(resume?.cSeen || [])], cAuto: true };   // 059: 개념 카드가 저절로 (다시 풀 때도 — 사용자 요청)
    openSolve();
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    fail(e); b.disabled = false;
  }
}
$('set-list').addEventListener('click', onSetClick);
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
    dlg.onclose = () => resolve(null);   // 다른 방법으로 닫혀도(뒤로 버튼 등) 취소로
    dlg.showModal();
  });
}

// 학습지 번호(01, 생각 2 …)가 있으면 그것을, 없으면 순서 번호
function labelOf(p, i) { return p?.label || String(i + 1); }
// 단계 힌트 (045, 2026-12 사용자와 의논): 막히면 [힌트 1] 쓸 개념 → [힌트 2] 첫 줄. 몇 개 봤는지 제출할 때 같이 보냄(선생님 대시보드)
// 해설은 답이라 풀기 전엔 안 줌. 한 번 연 힌트는 계속 보임(기기에 저장)
function renderHint(p) {
  const box = $('cl-hint'); if (!box) return;
  const hs = Array.isArray(p.hints) ? p.hints.filter((h) => String(h || '').trim()) : [];
  const cc = conceptOf(p);
  const ccHtml = cc ? `<details class="cc-mini"><summary>개념 보기 · ${esc(p.category)}</summary>${conceptHtml(cc)}</details>` : '';
  if (!hs.length) { box.innerHTML = ccHtml; return; }
  const n = Math.min(current.hints?.[p.id] || 0, hs.length);
  box.innerHTML = ccHtml + hs.slice(0, n).map((h, k) => `<div class="hint-card"><div class="hint-h">힌트 ${k + 1}${k === 0 ? ' · 쓸 개념' : ' · 첫 줄'}</div><div class="paper-text">${expHtml(h)}</div></div>`).join('')
    + (n < hs.length ? `<button type="button" class="hint-btn soft" data-hint="${n + 1}">${n ? '힌트 하나 더 보기' : '막혔어요 · 힌트 보기'} (${n + 1}/${hs.length})</button>` : '');
}
$('cl-problem').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-cc-go]')) {
    const p = current.problems[current.idx];
    (current.cSeen ||= []).includes(p.category) || current.cSeen.push(p.category);
    saveDraft(); showClassProblem();
    return;
  }
  const hb = ev.target.closest('[data-hint]');
  if (hb) {
    const p = current.problems[current.idx];
    current.hints ||= {}; current.hints[p.id] = Number(hb.dataset.hint);
    renderHint(p); classTouched(); saveDraft();
    return;
  }
  const b = ev.target.closest('.choice');
  if (!b) return;
  const box = b.closest('[data-pid]');
  box.querySelectorAll('.choice').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  current.answers[box.dataset.pid] = b.dataset.val;
  classTouched();
  saveDraft();
});
$('cl-problem').addEventListener('input', (ev) => {
  if (!ev.target.classList.contains('short-input')) return;
  current.answers[ev.target.closest('[data-pid]').dataset.pid] = ev.target.value;
  classTouched();
  saveDraft();
});

function answeredCount() {
  return current.problems.filter((p) => String(current.answers[p.id] ?? '').trim() !== '').length;
}
// 수업 참여 점수용(043): 그 문제를 5초 넘게 보고 낸 답만 '푼 문제'로 셈 (다 찍은 답은 빼기)
const SOLVE_MIN_SECS = 5;
function solvedCount() {
  return current.problems.filter((p) => String(current.answers[p.id] ?? '').trim() !== '' && curSec(p) > SOLVE_MIN_SECS).length;
}
async function submitNow(errEl) {
  try {
    const res = await api.submitAttempt(current.set.id, student.no, student.name, student.pin, current.answers, roundTimes(current.times), !!current.onlyWrong, current.hints || {});
    current.done = true;
    clearDraft(current.set.id);
    leaveClass();
    // 방금 낸 응시를 바로 기록에 (다음 회 고르기 · 목록이 새로 받기 전에도 맞게)
    { const m = setCache.done, l = m.get(current.set.id) || []; l.push({ set_id: current.set.id, score: res.score, total: res.total, created_at: res.created_at || new Date().toISOString() }); m.set(current.set.id, l); }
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
// 제출에 성공하면 지움. 7일 지난 것은 버림. 보던 번호 · 문제마다 쓴 시간 · 펜 풀이도 저장(자리를 비운 시간은 안 셈)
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
  if (!current || current.done || !current.problems || !current.times || !student) return;
  const times = {};   // 지금 보고 있는 문제에 쓴 시간까지
  for (const p of current.problems) { const v = curSec(p); if (v) times[p.id] = Math.round(v * 10) / 10; }
  const d = { pids: current.problems.map((p) => p.id), mode: current.mode, onlyWrong: !!current.onlyWrong, answers: current.answers,
    works: current.works, idx: current.idx, times, hints: current.hints || {}, cSeen: current.cSeen || [], savedAt: Date.now() };
  if (current.mode === 'class') Object.assign(d, { classLive: current.classLive, awayN: current.awayN || 0, awaySecs: current.awaySecs || 0 });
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
const PEN_DEVICE = Math.min(screen.width, screen.height) >= 600;   // 태블릿(짧은 쪽 600px 이상)만 펜 풀이 칸, 폰은 답만
document.body.classList.toggle('no-pen', !PEN_DEVICE);
let clockTimer = null;
const inSolve = () => !!current && !current.done && !!current.problems && !$('view-class').classList.contains('hidden');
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
  // 051: 선생님이 [풀이 시작]을 눌러야 문제가 열림 → 그전엔 대기 화면. 마감이 지났으면 풀던 것이 있을 때만 들어가 제출
  let f = null;
  try { f = await api.getLiveFocus(s.id); } catch { /* 문제 받기에서 다시 확인 */ }
  if (f?.phase === 'wait') { showWait(s); return; }
  if (f?.phase === 'closed') {
    const d0 = loadDraft(s.id);
    const has = d0 && sameTime(d0.classLive, s.live_at) && (Object.values(d0.answers || {}).some((v) => String(v ?? '').trim() !== '') || Object.values(d0.works || {}).some((w) => w));
    if (!has) { alert('이번 수업 풀이 시간이 끝났어요.\n선생님 설명을 들어 주세요.'); return; }
  }
  let problems = await api.getSetProblems(s.id);
  if (!problems.length) { showWait(s); return; }
  problems.forEach((p, i) => { p.label = labelOf(p, i); });
  // 같은 수업에서 풀던 것이 있으면 묻지 않고 이어서
  const d = loadDraft(s.id);
  const resume = d && sameTime(d.classLive, s.live_at) && d.pids.every((id) => problems.some((p) => p.id === id)) ? d : null;
  if (!resume && d) clearDraft(s.id);
  current = { set: { id: s.id, title: s.title }, mode: 'class', problems, answers: { ...(resume?.answers || {}) }, works: { ...(resume?.works || {}) },
    times: { ...(resume?.times || {}) }, hints: { ...(resume?.hints || {}) }, done: false, onlyWrong: false, classLive: s.live_at, idx: Math.min(resume?.idx || 0, problems.length - 1), enteredAt: Date.now(), touched: false,
    awayN: resume?.awayN || 0, awaySecs: resume?.awaySecs || 0 };
  openSolve();
  classPing();
  clearInterval(classTimer); classTimer = setInterval(classPing, 15000);
  watchLive(s.id, s.title, s.live_at);   // 048: 선생님이 설명을 시작하면 3초 안에 알게
  if (f) applyPhase(f);
}
// ---------------- 수업 노트 (2026-12 사용자 요청: 대기 · 설명 시간에 필기, 서버가 아니라 이 기기에만) ----------------
// 수업(문제지 + 수업 시작 시각)마다 노트 하나. 대기 화면 · 설명 화면(띄운 문제가 없을 때)에서 같은 노트(풀이 중 [노트] 버튼은 사용자 요청으로 뺌).
// localStorage 'math-quiz-cnote:학번:문제지:수업시작' = {t, title, d}, 30일 · 20개까지. [이미지로 저장]은 그림 파일(아이패드: 공유 → 이미지 저장)
const CNOTE_PFX = 'math-quiz-cnote:';
let cnPad = null, cnKey = null, cnTitle = '', cnT = null;
const cnKeyOf = (setId, liveAt) => `${CNOTE_PFX}${student?.no}:${setId}:${liveAt ? new Date(liveAt).getTime() : 0}`;
function cnRead(k) { try { return JSON.parse(localStorage.getItem(k)) || null; } catch { return null; } }
function cnSaveNow() {
  clearTimeout(cnT); cnT = null;
  if (!cnPad || !cnKey) return;
  try {
    if (cnPad.isEmpty()) localStorage.removeItem(cnKey);
    else localStorage.setItem(cnKey, JSON.stringify({ t: Date.now(), title: cnTitle, d: cnPad.data() }));
    $('cn-save').textContent = cnPad.isEmpty() ? '' : '이 기기에 저장됨 ✓';
  } catch { $('cn-save').textContent = '기기 저장 공간이 부족해요 · 이미지로 저장해 두세요'; }
}
function cnPrune() {   // 30일 지난 것 · 20개 넘는 것 지움
  const xs = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(CNOTE_PFX)) xs.push([k, cnRead(k)?.t || 0]); }
  xs.sort((a, b) => b[1] - a[1]);
  xs.forEach(([k, t], i) => { if (i >= 20 || Date.now() - t > 30 * 864e5) localStorage.removeItem(k); });
}
function noteTarget() {
  if (!PEN_DEVICE || !student) return null;
  if (!$('view-wait').classList.contains('hidden') && waitSet) return { slot: 'cn-slot-wait', key: cnKeyOf(waitSet.id, waitSet.live_at), title: waitSet.title };
  if (!$('view-focus').classList.contains('hidden') && fx && !fx.pid && watch) return { slot: 'cn-slot-focus', key: cnKeyOf(watch.setId, watch.liveAt), title: watch.title };
  return null;
}
function placeNote() {
  const t = noteTarget();
  if (!t) { if (cnKey) cnSaveNow(); return; }
  const box = $('cn-box');
  if (box.parentElement.id !== t.slot) $(t.slot).appendChild(box);
  if (!cnPad) {
    cnPad = new Pad($('cn-pad-wrap'), $('cn-pad'), () => { clearTimeout(cnT); cnT = setTimeout(cnSaveNow, 800); });
    wirePadTools(box.querySelector('.pad-tools'), () => cnPad);
  }
  if (t.key !== cnKey) {
    if (cnKey) cnSaveNow();
    cnKey = t.key; cnTitle = t.title || '';
    cnPrune();
    cnPad.load(cnRead(cnKey)?.d || '');
    $('cn-save').textContent = cnPad.isEmpty() ? '' : '이 기기에 저장됨 ✓';
  } else cnPad.layout();
}
document.addEventListener('visibilitychange', () => { if (document.hidden && cnKey) cnSaveNow(); });
// 이미지로 저장: 흰 바탕 + 위에 제목 · 날짜 + 노트 (쓴 데까지)
$('cn-img').addEventListener('click', async () => {
  if (!cnPad || cnPad.isEmpty()) { alert('아직 노트에 쓴 것이 없어요.'); return; }
  cnSaveNow();
  const W = 1000, src = document.createElement('canvas');
  drawWorkThumb(src, cnPad.data(), W);
  const dpr = src.width / W, head = 70, h = src.height / dpr;
  const c = document.createElement('canvas');
  c.width = Math.round(W * dpr); c.height = Math.round((h + head + 20) * dpr);
  const g = c.getContext('2d');
  g.scale(dpr, dpr);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, h + head + 20);
  const d = new Date(), day = `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  g.fillStyle = '#3a2f25'; g.font = '600 26px sans-serif'; g.fillText(cnTitle || '수업 노트', 30, 44);
  g.fillStyle = '#8a7a68'; g.font = '18px sans-serif'; g.textAlign = 'right'; g.fillText(`수업 노트 · ${day}`, W - 30, 44);
  g.strokeStyle = '#e6dccb'; g.lineWidth = 2; g.beginPath(); g.moveTo(30, head - 6); g.lineTo(W - 30, head - 6); g.stroke();
  g.drawImage(src, 0, head, W, h);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) { alert('그림을 만들지 못했어요.'); return; }
  const name = `수업노트_${(cnTitle || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40)}_${d.getMonth() + 1}${String(d.getDate()).padStart(2, '0')}.png`;
  const file = new File([blob], name, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: '수업 노트' }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
});

// ---------------- 풀이 시작 전 대기 · 마감 카운트다운 (051, 2026-12 사용자와 의논) ----------------
let waitT = null, waitSet = null, waitPinged = 0;
function showWait(s) {
  waitSet = s;
  $('wt-title').textContent = s.title;
  document.body.classList.add('in-class');
  show('view-wait');
  clearInterval(waitT); waitT = setInterval(waitCheck, 2000);
  waitPing();
}
function stopWait() { clearInterval(waitT); waitT = null; waitSet = null; document.body.classList.remove('in-class'); }
function waitPing() {   // 선생님 화면에 '들어옴'으로 보이게
  if (!waitSet) return;
  waitPinged = Date.now();
  api.livePing(waitSet.id, student.no, student.name, student.pin, { answered: 0, wrote: 0, cur: null, active: false, pen: PEN_DEVICE }).catch(() => {});
}
let waitBusy = false;
async function waitCheck() {
  if (!waitSet || $('view-wait').classList.contains('hidden')) { if (waitSet && $('view-class').classList.contains('hidden')) stopWait(); else { clearInterval(waitT); waitT = null; } return; }
  if (waitBusy || document.visibilityState !== 'visible') return;
  waitBusy = true;
  try {
    const s = waitSet, r = await api.getLiveFocus(s.id);
    if (waitSet !== s) return;
    if (!r.live_on || !sameTime(r.live_at, s.live_at)) { stopWait(); alert('수업이 끝났어요.'); showHome(); return; }
    if (r.phase && r.phase !== 'wait') { clearInterval(waitT); waitT = null; waitSet = null; await enterClass(s); return; }
    if (Date.now() - waitPinged > 15000) waitPing();
  } catch { /* 인터넷이 잠깐 끊긴 것 등은 다음 확인 때 */ }
  finally { waitBusy = false; }
}
$('wt-list').addEventListener('click', () => { stopWait(); showHome(); });
// 선생님이 [풀이 끝]을 누르면 10초 카운트다운(서버가 알려 준 남은 초로) → 0이 되면 쓴 데까지 제출. [취소]면 다시 풀기
function applyPhase(r) {
  if (!current || current.mode !== 'class' || current.done || !r || !r.phase) return;
  if (r.phase === 'closing' && r.end_in != null) current.deadline = Date.now() + r.end_in * 1000;
  else if (r.phase === 'closed') current.deadline = Date.now();
  else current.deadline = null;
  deadlineTick();
}
function deadlineTick() {
  const on = !!current && current.mode === 'class' && !current.done && !!current.deadline;
  $('cl-dl').classList.toggle('hidden', !on);
  if (!on) return;
  const left = Math.ceil((current.deadline - Date.now()) / 1000);
  $('cl-dl-n').textContent = String(Math.max(0, left));
  if (left <= 0 && !current.closing) { current.closing = true; closeSubmit(); }
}
async function closeSubmit() {
  const empty = !answeredCount() && !wroteCount();
  await explainSubmit('풀이 시간이 끝나서 쓴 데까지 자동으로 제출했어요.');
  $('cl-dl').classList.add('hidden');
  if (empty) showHome();
}
// 풀기 화면 열기 (수업 · 혼자 풀기 같이)
function openSolve() {
  const cls = current.mode === 'class';
  document.body.classList.add('in-class');
  $('cl-tag').classList.toggle('hidden', !cls);
  $('cl-title').textContent = current.set.title;
  $('cl-who').textContent = `${student.no} ${student.name}`;
  $('cl-error').textContent = '';
  $('cl-warn').classList.add('hidden');
  $('cl-away').classList.add('hidden');
  $('cl-warn').textContent = PEN_DEVICE ? '아직 아무것도 쓰지 않았어요. 풀이를 아래 칸에 쓰고 답을 고르세요. (선생님 화면에도 보여요)'
    : '아직 아무것도 하지 않았어요. 문제를 풀고 답을 고르거나 입력하세요. (선생님 화면에도 보여요)';
  $('cl-save').classList.toggle('hidden', !cls && !PEN_DEVICE);   // 폰 혼자 풀기는 서버에 보낼 것이 없음
  setSaveState('saved');
  show('view-class');
  showClassProblem();
  // 서버에 없을 수도 있는 풀이(전에 저장 실패)도 다시 보냄
  for (const [pid, w] of Object.entries(current.works || {})) if (w) workDirty.add(pid);
  flushWork();
  clearInterval(clockTimer);
  let lastSave = performance.now();
  clockTimer = setInterval(() => {
    tickClock();
    deadlineTick();
    if (performance.now() - lastSave > 10000) { lastSave = performance.now(); saveDraft(); }   // 10초마다 저장
  }, 500);
}
function leaveClass() {
  awayAt = 0; clearTimeout(blurTimer); blurTimer = null;
  tStop();
  clearInterval(classTimer); classTimer = null;
  clearInterval(clockTimer); clockTimer = null;
  clearTimeout(workTimer);
  document.body.classList.remove('in-class');
}
// 059 개념 카드 (2026-12 사용자: 단원 문제집 STEP 1은 처음 공부 → 유형서처럼 개념을 먼저 보고 문제로)
// 유형마다 처음 보는 문제 앞에 한 번(처음 푸는 회만), 문제 아래 [개념 보기]로 언제든 다시. 개념은 정답과 상관없어 미리 보여도 됨
// 풀기 화면을 열기 전에 받음(문제가 먼저 보였다가 카드로 바뀌지 않게), 3초 넘거나 실패하면 카드 없이
async function fetchConcepts(problems) {
  try {
    const rows = await Promise.race([api.getConcepts(problems.map((p) => p.category)), new Promise((r) => setTimeout(() => r(null), 3000))]);
    return rows?.length ? new Map(rows.map((r) => [r.category, r.body])) : null;
  } catch { return null; }
}
const conceptOf = (p) => current?.concepts?.get(p.category) || '';
function showConceptCard(p) {
  $('view-class').classList.add('cc-on');
  $('cl-problem').innerHTML = `<div class="concept-card"><div class="cc-h">개념 정리</div><div class="cc-t">${esc(p.category)}</div>
    ${conceptHtml(conceptOf(p))}<button type="button" class="cc-go" data-cc-go>문제 풀기 ›</button></div>`;
  $('cl-problem').scrollTop = 0;
}
// 060: 단원 문제집만 난이도 ★ (서버가 그때만 difficulty를 줌 — 수업 학습지 · 실전 점검은 시험처럼 없음)
const starsHtml = (p) => (p.difficulty ? `<div class="q-stars" aria-label="난이도 별 ${p.difficulty}개">${'★'.repeat(p.difficulty)}<span class="off">${'★'.repeat(5 - p.difficulty)}</span></div>` : '');
function showClassProblem() {
  const i = current.idx, p = current.problems[i];
  $('view-class').classList.remove('cc-on');
  if (current.cAuto && conceptOf(p) && !(current.cSeen ||= []).includes(p.category)) {
    showConceptCard(p);
    $('cl-prev').disabled = i === 0;
    $('cl-next').disabled = i === current.problems.length - 1;
    $('cl-pos').textContent = `${i + 1} / ${current.problems.length}`;
    renderClassNav();
    return;   // 개념을 읽는 시간은 문제 시간에 안 넣음
  }
  // 2026-12 사용자(태블릿): 답을 고르고 화면 오른쪽 아래까지 가기 불편 → 이전 · 다음은 문제 바로 아래 오른쪽(펜 칸 있는 기기만)
  const last = i === current.problems.length - 1;
  const pnav = PEN_DEVICE ? `<div class="cl-pnav"><button type="button" class="auto" data-pn="-1"${i === 0 ? ' disabled' : ''}>◀ 이전</button>${last
    ? '<button type="button" class="primary auto" data-pn="submit">제출하기</button>'
    : '<button type="button" class="primary auto" data-pn="1">다음 ▶</button>'}</div>` : '';
  $('cl-problem').innerHTML = problemHtml(p, p.label, current.answers[p.id], starsHtml(p)) + '<div id="cl-hint" class="cl-hint"></div>' + pnav;
  renderHint(p);
  $('cl-problem').scrollTop = 0;
  if (PEN_DEVICE) getPad().load(current.works[p.id] || '');
  $('cl-prev').disabled = i === 0;
  $('cl-next').disabled = i === current.problems.length - 1;
  $('cl-pos').textContent = `${i + 1} / ${current.problems.length}`;
  renderClassNav();
  idleCheck();
  tStart(); tickClock();
}
// 번호 줄: 답함(진하게) · 풀이 씀(밑줄 점) · 지금 문제(테두리)
function renderClassNav() {
  $('cl-nav').innerHTML = current.problems.map((p, i) => {
    const ans = String(current.answers[p.id] ?? '').trim() !== '';
    const wrote = !!current.works[p.id];
    return `<button type="button" class="cl-n${ans ? ' ans' : ''}${wrote ? ' wrote' : ''}" data-i="${i}" aria-current="${i === current.idx}" aria-label="${esc(p.label)}번${ans ? ' 답함' : ''}${wrote ? ' 풀이 씀' : ''}">${esc(p.label)}</button>`;
  }).join('');
  const allAns = answeredCount() === current.problems.length && current.problems.length > 0;
  const cn = setCache.sets.find((x) => x.id === current.set.id)?.challenge_count || 0;
  $('cl-count').textContent = `답 ${answeredCount()} / ${current.problems.length}${allAns && cn && !current.onlyWrong ? ' · 내면 두 걸음 도전!' : ''}`;
  // 2026-12 사용자(태블릿): 1번을 풀고 오른쪽 아래 [제출하기]를 다음 버튼처럼 누르게 됨 →
  // 오른쪽 아래는 [다음 ▶](진하게), [제출하기]는 마지막 문제이거나 모두 답했을 때만
  const last = current.idx === current.problems.length - 1, sub = last || allAns;
  $('cl-next').classList.toggle('hidden', last);
  $('cl-next').classList.toggle('primary', !sub);
  // 태블릿은 이전 · 다음 · 마지막 문제 [제출하기]가 문제 아래(cl-pnav) → 아래 줄엔 모두 답했을 때만 [제출하기]
  $('cl-submit').classList.toggle('hidden', PEN_DEVICE ? !allAns : !sub);
}
function idleCheck() {
  if (current.mode !== 'class') return;
  const idle = !answeredCount() && !wroteCount() && Date.now() - current.enteredAt > IDLE_WARN_MS;
  $('cl-warn').classList.toggle('hidden', !idle);
}
function goClass(i) {
  if (i < 0 || i >= current.problems.length || i === current.idx) return;
  flushWork();
  tStop();
  current.idx = i;
  saveDraft();
  showClassProblem();
}
$('cl-nav').addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) goClass(Number(b.dataset.i)); });
$('cl-prev').addEventListener('click', () => goClass(current.idx - 1));
$('cl-next').addEventListener('click', () => goClass(current.idx + 1));
$('cl-problem').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pn]');
  if (!b) return;
  if (b.dataset.pn === 'submit') $('cl-submit').click();
  else goClass(current.idx + Number(b.dataset.pn));
});
// [그만 풀기] · [목록] · 뒤로 버튼(2026-12 사용자: 중간에 꺼야 할 때도 있음): 저장하고 나가기 / 지금까지 푼 것 제출 / 계속 풀기
function askStop() {
  const n = answeredCount(), all = current.problems.length;
  $('st-msg').textContent = current.mode === 'class'
    ? '쓴 답과 풀이는 저장돼요. 수업 중에 다시 들어오면 이어서 풀 수 있어요.'
    : '쓴 답 · 풀이 · 시간은 이 기기에 저장돼요. 나중에 다시 [풀기]를 누르면 이어서 풀 수 있어요.';
  $('st-submit').textContent = `지금까지 푼 것 제출하기 (답 ${n} / ${all})`;
  $('st-submit').classList.toggle('hidden', !n);
  $('st-note').textContent = n && n < all ? `제출하면 답을 안 쓴 ${all - n}문항은 틀린 것으로 채점되고, 풀이 횟수 1번을 써요.` : '';
  const dlg = $('dlg-stop');
  return new Promise((resolve) => {
    const done = (v) => { dlg.close(); resolve(v); };
    $('st-save').onclick = () => done('save');
    $('st-submit').onclick = () => done('submit');
    $('st-cancel').onclick = () => done(null);
    dlg.oncancel = (e) => { e.preventDefault(); done(null); };
    dlg.onclose = () => resolve(null);
    dlg.showModal();
  });
}
async function stopSolve() {
  const v = await askStop();
  if (v === 'save') { tStop(); flushWork(); saveDraft(); leaveClass(); backToList(); return; }
  if (v !== 'submit') return;
  try { tStop(); await flushWork(); await submitNow($('cl-error')); } finally { if (!current.done) tStart(); }
}
$('cl-list').addEventListener('click', stopSolve);
$('cl-stop').addEventListener('click', stopSolve);
// 왼쪽 위 '수학 한 걸음'을 누르면 처음 화면으로 (사용자 요청). 풀기 · 수행평가 화면에서는 [목록] 버튼과 같게 물어봄
function goHome() {
  if (!student) return;
  const cur = VIEWS.find((v) => !$(v).classList.contains('hidden'));
  if (cur === 'view-login') return;
  if (cur === 'view-class') { $('cl-list').click(); return; }
  if (cur === 'view-task') { $('tk-back').click(); return; }
  showHome();
}
$('brand-home').addEventListener('click', goHome);
$('brand-home').addEventListener('keydown', (e) => { if (e.key === 'Enter') goHome(); });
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
  else if (b.dataset.act === 'clear') { if (!pd.isEmpty() && confirm(bar.dataset.clear || '이 문제 풀이를 모두 지울까요?')) pd.clear(); }
  else if (b.dataset.act === 'bg') { nextPadBg(); pd.applyBg(); showPadBg(); }
  bar.querySelectorAll('[data-color], [data-tool]').forEach((x) => {
    const on = pd.tool === 'pen' ? x.dataset.color != null && Number(x.dataset.color) === pd.color : x.dataset.tool === pd.tool;
    x.setAttribute('aria-pressed', String(on));
  });
}); }
// 바탕 버튼 글자 (모든 펜 칸 같은 바탕)
function showPadBg() { document.querySelectorAll('.pt-bg').forEach((b) => { b.textContent = padBgName(); b.setAttribute('aria-label', '바탕: ' + padBgName()); }); }
showPadBg();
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
      { answered: answeredCount(), wrote: wroteCount(), cur: current.idx + 1, active, away: !!awayAt, awayN: current.awayN || 0, awaySecs: current.awaySecs || 0, pen: PEN_DEVICE, solved: solvedCount() });
    if (workDirty.size) flushWork();
    if (current.mode === 'class' && !current.done && (!r.live_on || !sameTime(r.live_at, current.classLive))) await classEnded();
    else applyPhase(r);
  } catch (e) {
    current.touched = current.touched || active;
    setSaveState('offline');
    if (isAuthError(e.message)) $('cl-error').textContent = e.message;
  }
}
// 딴짓 감지 (수업 모드만): 수업 화면을 떠나면(홈 · 다른 앱 · 다른 탭 · 화면 끔) 바로 선생님 화면에 '자리 비움',
// 돌아오면 횟수 · 시간을 더해 보냄. 화면은 보이는데 다른 창을 누르고 있는 것(분할 화면 등)은 5초 넘게 이어질 때만.
// 이 앱이 띄운 확인 창(confirm · alert)은 빼려고 감쌈
let awayAt = 0, blurTimer = null, inNative = false;
for (const k of ['alert', 'confirm']) {
  const f = window[k].bind(window);
  window[k] = (...a) => { inNative = true; try { return f(...a); } finally { setTimeout(() => { inNative = false; }, 500); } };
}
const inClassNow = () => !!current && current.mode === 'class' && !current.done && document.body.classList.contains('in-class');
function awayStart() {
  clearTimeout(blurTimer); blurTimer = null;
  if (awayAt || !inClassNow()) return;
  awayAt = Date.now();
  classPing();
}
function awayEnd() {
  clearTimeout(blurTimer); blurTimer = null;
  if (!awayAt) return;
  const secs = Math.round((Date.now() - awayAt) / 1000);
  awayAt = 0;
  if (!inClassNow()) return;
  if (secs >= 5) {   // 5초 안에 돌아오면(알림 확인 · 화면 잠깐 꺼짐 등) 세지 않음 — 042 참여 점수와 같이 사용자와 정함
    current.awayN = (current.awayN || 0) + 1;
    current.awaySecs = (current.awaySecs || 0) + secs;
    saveDraft();
    $('cl-away-t').textContent = `수업 중에 다른 화면으로 나갔어요 (${current.awayN}번째). 선생님 화면에 기록돼요.`;
    $('cl-away').classList.remove('hidden');
  }
  classPing();
}
$('cl-away-ok').addEventListener('click', () => $('cl-away').classList.add('hidden'));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') awayStart(); else if (document.hasFocus()) awayEnd(); });
window.addEventListener('blur', () => {
  if (inNative || document.visibilityState === 'hidden' || !inClassNow()) return;
  clearTimeout(blurTimer);
  blurTimer = setTimeout(() => { if (!document.hasFocus() && !inNative) awayStart(); }, 5000);
});
window.addEventListener('focus', () => { if (document.visibilityState === 'visible') awayEnd(); });
// 선생님이 수업을 끝냄 → 쓴 데까지 자동 제출 (아무것도 안 했으면 제출하지 않음)
async function classEnded() {
  leaveClass();
  if (!answeredCount() && !wroteCount()) {
    current.done = true;
    clearDraft(current.set.id);
    alert('수업이 끝났어요.\n아무것도 쓰지 않아서 제출되지 않았어요.');
    showHome();
    return;
  }
  await flushWork();
  current.autoNote = '수업이 끝나서 쓴 데까지 자동으로 제출했어요.';
  tStop();
  await submitNow($('cl-error'));
  if (!current.done) { show('view-class'); document.body.classList.add('in-class'); }
}
$('cl-submit').addEventListener('click', async () => {
  const left = current.problems.length - answeredCount();
  if (!confirm(left ? `아직 ${left}문항에 답을 쓰지 않았어요. 그래도 제출할까요?\n(제출하면 고칠 수 없어요)` : '제출하면 고칠 수 없어요. 제출할까요?')) return;
  $('cl-submit').disabled = true;
  try {
    tStop();
    await flushWork();
    await submitNow($('cl-error'));
  } finally { $('cl-submit').disabled = false; if (!current.done) tStart(); }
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
      const res = await api.submitAttempt(s.id, student.no, student.name, student.pin, d.answers || {}, roundTimes(d.times), false, d.hints || {});
      clearDraft(s.id);
      notes.push(`수업 때 풀던 ‘${s.title}’을(를) 자동으로 제출했어요. (${res.score} / ${res.total})`);
    } catch (e) { notes.push(`‘${s.title}’ 자동 제출 실패: ${e.message}`); }
  }
  return notes;
}
// ---------------- 선생님 설명 중 (048, 2026-12 사용자와 의논) ----------------
// 발표 화면에서 [풀이 끝 · 설명 시작]을 누르면: 수업에서 풀던 학생은 쓴 데까지 자동 제출(시간이 오래 걸렸다는 것도 기록으로 남게),
// 심화 · 다른 문제 풀기는 멈추고, 선생님이 띄운 문제만 보임(내 답 · 맞았는지 + 필기). [정답 · 해설 보기]를 누르면 해설도.
// [설명 끝] · 슬라이드로 돌아가면 원래 하던 화면으로. 수업에 들어온(또는 이번 수업에서 낸) 학생만, 3초마다 확인
let watch = null;   // { setId, title, liveAt }
let fx = null;      // 설명 화면 { setId, prev, rv, probs, pid, reveal, notes, dirty, t }
let fcPad = null, focusTimer = null, focusBusy = false;
function watchLive(setId, title, liveAt) {
  if (watch && watch.setId === setId && sameTime(watch.liveAt, liveAt)) return;
  watch = { setId, title, liveAt };
  clearInterval(focusTimer); focusTimer = setInterval(focusCheck, 3000);
}
function unwatch() { watch = null; clearInterval(focusTimer); focusTimer = null; }
async function focusCheck() {
  if (!watch || !student || focusBusy || document.visibilityState !== 'visible') return;
  focusBusy = true;
  try {
    const r = await api.getLiveFocus(watch.setId);
    if (!r.live_on || !sameTime(r.live_at, watch.liveAt)) { unwatch(); if (fx) await focusEnd(true); return; }
    if (!r.explain && current?.mode === 'class' && current.set.id === watch.setId) applyPhase(r);
    if (r.explain) await focusOn(r); else if (fx) await focusEnd();
  } catch { /* 인터넷이 잠깐 끊긴 것 등은 다음 확인 때 */ }
  finally { focusBusy = false; }
}
// 수업에서 풀던 중이면 쓴 데까지 제출 (아무것도 안 했으면 제출하지 않음)
async function explainSubmit(note = '선생님이 설명을 시작해서 쓴 데까지 자동으로 제출했어요.') {
  if (current.submitting || current.done) return;
  current.submitting = true;
  tStop();
  leaveClass();
  if (!answeredCount() && !wroteCount()) { current.done = true; clearDraft(current.set.id); return; }
  await flushWork();
  current.autoNote = note;
  try { await submitNow($('cl-error')); } finally { current.submitting = false; }
}
async function focusOn(r) {
  if (!fx) {
    const setId = watch.setId, title = watch.title;
    if (current?.mode === 'class' && !current.done && current.set.id === setId) await explainSubmit();
    else if (inSolve()) { tStop(); saveDraft(); flushWork(); }   // 다른 문제지를 혼자 풀던 중: 멈춤(이어서 풀 수 있게)
    if (cs?.q && !cs.res && cs.t0 != null) { cs.acc = chTime(); cs.t0 = null; }   // 심화 · 연습 시간 멈춤
    if (ps?.q && !ps.res && ps.t0 != null) { ps.acc = prTime(); ps.t0 = null; }
    const prev = VIEWS.find((v) => !$(v).classList.contains('hidden'));
    fx = { setId, prev, rv: null, probs: null, pid: undefined, reveal: false, notes: {}, dirty: false, t: null };
    $('fc-title').textContent = title;
    $('fc-save').textContent = '';
    $('fc-wait').classList.remove('hidden'); $('fc-body').classList.add('hidden');
    document.body.classList.add('in-class');
    show('view-focus');
    const [probs, rv, notes] = await Promise.all([
      api.getSetProblems(setId).catch(() => null),
      api.getReview(setId, student.no, student.name, student.pin).then((x) => new Map((x.results || []).map((y) => [y.problem_id, y]))).catch(() => new Map()),
      api.getMyFocusNotes(student.no, student.name, student.pin).catch(() => [])]);
    if (!fx || fx.setId !== setId) return;
    if (probs) probs.forEach((p, i) => { p.label = labelOf(p, i); });
    Object.assign(fx, { probs, rv });
    for (const [s, pid, d] of notes) if (s === setId) fx.notes[pid] = d;
  }
  if (!fx.probs) { fx.probs = await api.getSetProblems(fx.setId).catch(() => null); if (!fx.probs) return; fx.probs.forEach((p, i) => { p.label = labelOf(p, i); }); }
  if ((r.focus || null) !== fx.pid) await focusDraw(r.focus || null);
  if (!!r.reveal !== fx.reveal) { fx.reveal = !!r.reveal; focusExp(); }
}
async function focusDraw(pid) {
  await focusSaveNow();
  fx.pid = pid; fx.reveal = false;
  const p = pid && fx.probs.find((x) => x.id === pid);
  $('fc-wait').classList.toggle('hidden', !!p); $('fc-body').classList.toggle('hidden', !p);
  placeNote();
  if (!p) { $('fc-title').textContent = watch?.title || $('fc-title').textContent; return; }
  $('fc-title').textContent = `${watch?.title || ''} · ${p.label}번`;
  const mine = fx.rv.get(pid);
  $('fc-problem').innerHTML = problemHtml(p, p.label, mine ? mine.given : null);
  $('fc-problem').querySelectorAll('button, input').forEach((x) => { x.disabled = true; x.tabIndex = -1; });
  $('fc-mine').innerHTML = mine ? `내 답 ${fmtAnswer(mine, mine.given)} · ${mine.is_correct ? '<span class="ok">맞았어요</span>' : '<span class="no">틀렸어요</span>'}${mine.seconds != null ? ` · ${fmtSec(mine.seconds)}` : ''}`
    : '<span class="muted">이 문제는 낸 답이 없어요</span>';
  $('fc-exp').innerHTML = '';
  $('fc-problem').parentElement.scrollTop = 0;
  if (PEN_DEVICE) {
    if (!fcPad) {
      fcPad = new Pad($('fc-pad-wrap'), $('fc-pad'), () => {
        if (!fx?.pid) return;
        fx.notes[fx.pid] = fcPad.data(); fx.dirty = true;
        $('fc-save').dataset.state = 'saving'; $('fc-save').textContent = '저장 중…';
        clearTimeout(fx.t); fx.t = setTimeout(focusSaveNow, 2000);
      });
      wirePadTools(document.querySelector('#view-focus .pad-tools'), () => fcPad);
    }
    fcPad.load(fx.notes[pid] || '');
  }
}
function focusExp() {
  const mine = fx.pid && fx.rv.get(fx.pid);
  if (!fx.reveal || !fx.pid) { $('fc-exp').innerHTML = ''; return; }
  $('fc-exp').innerHTML = mine
    ? `<div class="exp"><div class="exp-h">정답 · 해설</div><p class="nt-ans">정답 <b>${fmtAnswer(mine, mine.answer)}</b></p>${mine.explanation ? `<div class="paper-text exp-body">${expHtml(mine.explanation)}</div>` : ''}</div>`
    : '<p class="muted small">문제지를 내지 않아서 해설은 여기 안 나와요. 앞 화면을 봐 주세요.</p>';
}
// 필기 저장 (오답노트 모아 보기에 '수업 때 내 필기'로 나옴)
async function focusSaveNow() {
  if (!fx) return;
  clearTimeout(fx.t);
  if (!fx.dirty || !fx.pid) return;
  const f = fx, pid = f.pid, data = f.notes[pid] || '';
  f.dirty = false;
  try {
    await api.saveFocusNote(f.setId, pid, student.no, student.name, student.pin, workIsEmpty(data) ? '' : data);
    if (fx === f && !f.dirty) { $('fc-save').dataset.state = 'saved'; $('fc-save').textContent = '필기 저장됨 ✓'; }
  } catch { f.dirty = true; if (fx === f) { $('fc-save').dataset.state = 'offline'; $('fc-save').textContent = '인터넷 끊김 · 다시 저장할게요'; f.t = setTimeout(focusSaveNow, 4000); } }
}
async function focusEnd(classOver = false) {
  const f = fx; if (!f) return;
  await focusSaveNow();
  fx = null;
  document.body.classList.remove('in-class');
  if (cs?.q && !cs.res && cs.t0 == null && !document.hidden) cs.t0 = Date.now();
  if (ps?.q && !ps.res && ps.t0 == null && !document.hidden) ps.t0 = Date.now();
  if (classOver || !f.prev || f.prev === 'view-home') { showHome(); return; }
  if (f.prev === 'view-sets') { showSets(); return; }
  if (f.prev === 'view-class') {
    if (current && !current.done && current.problems) { document.body.classList.add('in-class'); show('view-class'); tStart(); return; }
    showHome(); return;
  }
  show(f.prev);
}
// 문제지 목록을 보고 있는 동안: 15초마다 수업 시작/끝을 확인
const onList = () => ['view-home', 'view-sets', 'view-series'].some((v) => !$(v).classList.contains('hidden'));
const refreshList = () => (!$('view-home').classList.contains('hidden') ? showHome() : !$('view-series').classList.contains('hidden') ? showSeries() : showSets());
setInterval(async () => {
  if (!onList() || document.visibilityState !== 'visible' || !student) return;
  try {
    const [sets, tasks] = await Promise.all([api.listOpenSets(), api.listOpenTasks(student.no, student.name, student.pin).catch(() => setCache.tasks)]);
    const key = (xs) => xs.filter((x) => x.live_on).map((x) => x.id + x.live_at).join();
    const tkey = (xs) => (xs || []).map((x) => x.id + x.open_until).join();
    if (key(sets) !== key(setCache.sets)) showHome();   // 수업이 시작/끝나면 처음 화면(수업 카드)으로
    else if (tkey(tasks) !== tkey(setCache.tasks)) refreshList();
  } catch { /* 무시 */ }
}, 15000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !student) return;
  if (onList()) refreshList();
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
  task = null; showHome();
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
    task = null; showHome();
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    $('tk-progress').textContent = '';
    $('tk-error').textContent = e.message + (/fetch|network|Failed/i.test(e.message) ? ' (인터넷 연결을 확인하고 다시 눌러 주세요)' : '');
    $('tk-submit').disabled = false;
  }
});

// ---------------- 문제마다 시간 ----------------
// 모든 문제지를 한 문제씩 풀며 문제마다 시간을 잼(사용자 요청). 그 문제를 보고 있는 동안만 더함
// (다른 번호로 가거나 화면을 내리면 멈춤, 다시 오면 이어서). 서버는 한 문제 3600초까지 저장
function tStop() {
  if (!current?.viewAt) return;
  const p = current.problems[current.idx];
  current.times[p.id] = (current.times[p.id] || 0) + (performance.now() - current.viewAt) / 1000;
  current.viewAt = null;
}
function tStart() { if (inSolve() && document.visibilityState === 'visible' && !current.viewAt && !$('view-class').classList.contains('cc-on')) current.viewAt = performance.now(); }
const curSec = (p) => (current.times?.[p.id] || 0) + (current.viewAt && current.problems[current.idx] === p ? (performance.now() - current.viewAt) / 1000 : 0);
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
function tickClock() { if (inSolve()) $('cl-clock').textContent = fmtClock(Math.floor(curSec(current.problems[current.idx]))); }
function roundTimes(t) {
  if (!t) return null;
  const o = {};
  for (const [k, v] of Object.entries(t)) if (v >= 0.5) o[k] = Math.round(v);
  return o;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') tStop(); else tStart(); });

function paperBody(body) {
  const b = bodyHtml(body);
  return (b.source ? `<div class="q-src">${esc(b.source)}${b.points ? ` · ${esc(b.points)}점` : ''}</div>` : '') + b.html;
}
function fmtAnswer(r, val) {
  if (val === '' || val == null) return '(답 없음)';
  if (r.kind === 'choice') {
    const k = Number(val) - 1;
    return `${CHOICE_MARKS[k] ?? val} ${fracText(r.choices?.[k] ?? '')}`;
  }
  return fracText(String(val).split('|').join(' 또는 '));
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
    : current.autoNote || (res.only_wrong ? `틀린 ${res.results.length}문항만 다시 풀었어요. 점수는 전에 맞힌 문제까지 합친 것이에요.` : '');
  $('result-h').textContent = review ? '문항별 해설' : '문항별 채점';
  // 심화 문제 (046): 이 문제지에 있으면 결과 위에 도전 카드
  const cn = setCache.sets.find((x) => x.id === current.set.id)?.challenge_count || 0;
  $('result-chal').classList.toggle('hidden', !cn);
  // 053: 한 걸음(학습지) → 두 걸음 → 세 걸음. 절반도 못 맞혔으면 해설부터 권함(막지는 않음)
  const low = !review && res.total && res.score * 2 < res.total;
  if (cn) $('result-chal').innerHTML = `<div class="chal-in"><div><b>${stairsHtml(1)} 한 걸음 끝!</b><div class="muted small">${review ? '두 걸음 · 세 걸음(심화 ' + cn + '문제)은 언제든 풀 수 있어요'
      : low ? '먼저 아래에서 틀린 문제 해설을 읽고 두 걸음으로 가요' : '다 풀었어요! 두 걸음 · 세 걸음(심화 ' + cn + '문제)에 도전해 볼까요?'}</div></div>
    <button type="button" class="${low ? 'soft' : 'primary'}" data-chal-go="${esc(current.set.id)}">두 걸음 ›</button></div>`;
  renderResultNext(current.set.id);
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
        <span class="pill">${esc(r.category)}</span>${r.hint_n ? `<span class="pill">힌트 ${r.hint_n}개 봄</span>` : ''}</div>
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

$('btn-home').addEventListener('click', () => backToList());

// ---------------- 처음 화면 (2026-12 사용자 요청: 안내 + 메뉴로 들어가는 구조) ----------------
// 맨 위 인사 · 급한 카드(수업 중 · 수행평가) · 오늘 할 일 · 메뉴(수업 문제지 · 오답노트 · 단원 문제집 · 유형별 연습 · 내 기록)
let homeLoaded = false;
async function showHome() {
  checkFontOverride();
  $('global-error').textContent = '';
  show('view-home');
  if (homeLoaded) renderHome();
  else { $('home-main').textContent = `${student.name}님, 오늘도 한 걸음`; $('home-sub').textContent = '불러오는 중…'; }
  try { await loadAll(); homeLoaded = true; renderHome(); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } $('home-sub').textContent = ''; fail(e); }
}
// 유형별 풀이 속도가 빨라진 것(가장 최근 문제지 vs 그 전, 0.1 이상)
function speedUps() {
  return lastTime?.length ? timeModel(lastTime, targetGrade, 'all').types.filter((t) => t.prev != null && t.now <= t.prev - 0.1)
    .sort((a, b) => (a.now - a.prev) - (b.now - b.prev)) : [];
}
const fewNames = (xs, n = 2) => xs.slice(0, n).map((x) => esc(x.c)).join(' · ') + (xs.length > n ? ` 외 ${xs.length - n}개` : '');
// ---------------- 다가오는 일정 (072, 2026-12 사용자: 시험 · 수행평가 일정 + D-day) ----------------
// 교사가 넣은 일정(30일 안, 내 학년 · 반 · 수업반) + 앞으로 열릴 수행평가 제출 예약. 7일 안은 진하게.
// 시험 범위(단원 · 차시)가 있으면 범위 유형 중 약한 것 3개 → 유형별 연습, 범위 단원 문제집. D-14부터 오늘 할 일 '시험 대비'.
let lastEvents = null, evMore = false;
const EV_NEAR = 14;   // 처음에 보이는 범위(일)
const EV_KIND = { exam: '시험', task: '수행평가', etc: '안내' };
const WD = ['일', '월', '화', '수', '목', '금', '토'];
const evDay = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${m}/${dd}(${WD[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`; };
const ddayOf = (day, today) => Math.round((Date.parse(day) - Date.parse(today)) / 864e5);
const ddLabel = (n) => (n === 0 ? 'D-day' : `D-${n}`);
const hmOf = (t) => { const d = kstDate(t), h = d.getUTCHours(), m = d.getUTCMinutes(); return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${String(m).padStart(2, '0')}`; };
function evList() {
  if (!lastEvents) return [];
  const { today, events = [], tasks = [] } = lastEvents;
  const out = events.map((e) => ({ ...e, n: ddayOf(e.day, today), when: `${evDay(e.day)}${e.period ? ` ${e.period}교시` : ''}` }));
  for (const t of tasks) {
    const day = kstDate(t.s).toISOString().slice(0, 10);
    out.push({ id: 't' + t.id, kind: 'task', title: t.title, subject: t.subject, day, n: ddayOf(day, today), when: `${evDay(day)} ${hmOf(t.s)}부터 제출`, note: '', units: [], types: [] });
  }
  return out.sort((a, b) => a.n - b.n);
}
// 시험 범위 유형: 차시 문제지 유형 + 단원 유형 (교육과정 순서)
function evScope(e) {
  const us = UNIT_TYPES[e.subject] || [], set = new Set(e.types || []);
  for (const [u, cs] of us) if ((e.units || []).includes(u)) cs.forEach((c) => set.add(c));
  return [...set];
}
// 범위 안 약한 유형: 성취도 낮은 순 → 아직 안 푼 유형 (연습 문제가 있는 것 먼저)
function evWeak(e, k = 3) {
  const acc = new Map(typeData().list.filter((x) => x.acc != null).map((x) => [x.c, x.acc]));
  return evScope(e).map((c) => ({ c, acc: acc.get(c) ?? null, p: pracHas(c) }))
    .filter((x) => x.acc == null ? x.p : x.acc < 100)
    .sort((a, b) => (a.acc ?? 101) - (b.acc ?? 101) || b.p - a.p).slice(0, k);
}
const evExam = () => evList().find((e) => e.kind === 'exam' && evScope(e).length);
function evSerUnit(e) {
  const have = new Set(serSets().filter((s) => subjOf(s) === e.subject).map((s) => s.series_unit));
  const us = (e.units || []).length ? e.units : [...new Set(evScope(e).map((c) => unitOf(e.subject, c)[0]))];
  return us.find((u) => have.has(u));
}
// 줄을 누르면 펼침: 날짜 · 대상 범위(단원 · 차시 · 유형) · 자세한 안내 (2026-12 사용자 요청)
let evOpen = null;
function evDetail(e) {
  const li = (k, v) => `<div class="ev-dl"><dt>${k}</dt><dd>${v}</dd></div>`;
  let h = li('날짜', `${e.when}${e.n === 0 ? ' · 오늘' : ` · ${e.n}일 남음`}`);
  if (e.kind === 'task' && String(e.id).startsWith('t')) h += li('제출', '이 시간이 되면 처음 화면에 수행평가 칸이 생겨 낼 수 있어요');
  if ((e.units || []).length) h += li('범위 단원', esc(e.units.join(', ')));
  if ((e.sets || []).length) h += li('범위 차시', esc(e.sets.join(', ')));
  if (e.note) h += li('안내', esc(e.note));
  const det = String(e.detail || '').trim();
  return `<div class="ev-det">${h}${det ? `<p class="ev-detail">${esc(det)}</p>` : ''}</div>`;
}
function renderEvents() {
  // 2026-12 사용자: 가까운 2주(EV_NEAR) 안만 보이고 나머지(60일까지)는 [더 보기]. 2주 안이 없으면 가장 가까운 하나
  const all = evList(), ex = evExam();
  $('events').classList.toggle('hidden', !all.length);
  if (!all.length) return;
  let near = all.filter((e) => e.n <= EV_NEAR); if (!near.length) near = all.slice(0, 1);
  const rest = all.slice(near.length), list = evMore ? all : near;
  const row = (e) => `<button type="button" class="ev-row${e.n <= 7 ? ' soon' : ''}${evOpen === e.id ? ' open' : ''}" data-ev-open="${esc(e.id)}" aria-expanded="${evOpen === e.id}"><div class="ev-d"><b>${ddLabel(e.n)}</b></div>
    <div class="ev-tx"><b><span class="ev-k ev-${e.kind}">${EV_KIND[e.kind]}</span>${esc(e.title)}</b>
    <span>${e.when}${e.kind === 'exam' && (e.units || []).length ? ` · ${esc(e.units.join(', '))}` : ''}${e.note ? ` · <span class="ev-note">${esc(e.note)}</span>` : ''}</span></div><i class="ev-chev">⌄</i></button>${evOpen === e.id ? evDetail(e) : ''}`;
  let acts = '';
  if (ex) {
    const w = evWeak(ex), su = evSerUnit(ex);
    if (w.length || su) acts = `<div class="ev-acts"><p class="ev-al">${esc(ex.title)} 범위에서 먼저 볼 유형</p><div class="ev-tys">${w.map((x) => `<button type="button" class="ev-ty" data-go="go=${x.p ? 'prac' : 'type'}&c=${encodeURIComponent(x.c)}"><span>${esc(x.c)}</span><em>${x.acc == null ? '안 풀어 봄' : `${x.acc}%`}</em> ›</button>`).join('')}</div>
      ${su ? `<button type="button" class="ev-ser" data-go="go=series&c=${encodeURIComponent(su)}&sj=${encodeURIComponent(ex.subject)}">범위 단원 문제집 · ${esc(su)} ›</button>` : ''}</div>`;
  }
  const more = rest.length ? `<button type="button" class="ev-more" data-ev-more>${evMore ? '접기 ⌃' : `다른 일정 ${rest.length}개 더 보기 ⌄`}</button>` : '';
  $('ev-body').innerHTML = list.map(row).join('') + more + acts;
}

function renderHome() {
  renderClimb();
  renderEvents();
  renderLive();
  renderTaskCards();
  const live = setCache.sets.filter((s) => s.live_on), open = setCache.sets.filter((s) => !s.live_on && !s.series_step);
  const todo = open.filter((s) => setState(s) === 'todo'), retry = open.filter(setCanRetry);
  const taskTodo = (setCache.tasks || []).filter((t) => !t.sub?.complete).length;
  // 오늘 할 일: [종류, 이름표, 내용, 버튼, 누르면 할 일]
  const lines = [];
  if (todo.length) lines.push(['new', '새 문제지', `${esc(todo[0].title)}${todo.length > 1 ? ` 외 ${todo.length - 1}개` : ''}`, '풀기', 'go=todo']);
  const q = lastNote ? noteQueue() : [], rv = q.filter(reviewDue).length, tw = q.length - rv;
  if (q.length) lines.push(['note', '오답노트', [tw ? `비슷한 문제 ${tw}개` : '', rv ? `복습 ${rv}개` : ''].filter(Boolean).join(' · '), '풀기', 'go=twin']);
  if (lastRec?.items?.length) {
    const { list } = typeData();
    const concept = list.filter((x) => x.q === '개념' || x.q === '보충').sort((a, b) => a.acc - b.acc);
    const speed = list.filter((x) => x.q === '연습').sort((a, b) => b.idx - a.idx);
    const miss = list.filter((x) => x.q === '실수').sort((a, b) => a.acc - b.acc);
    if (concept.length) {
      const w = concept.find((x) => (lastNote || []).some((it) => it.category === x.c));
      const pc = !w && concept.find((x) => pracHas(x.c));
      lines.push(['concept', '개념부터', fewNames(concept), pc ? '연습' : '보기', w ? `go=wrong&c=${encodeURIComponent(w.c)}` : pc ? `go=prac&c=${encodeURIComponent(pc.c)}` : `go=type&c=${encodeURIComponent(concept[0].c)}`]);
    }
    if (speed.length) {
      const pSp = speed.find((x) => pracHas(x.c));
      lines.push(['speed', '속도 연습', fewNames(speed), pSp ? '연습' : '보기', pSp ? `go=prac&c=${encodeURIComponent(pSp.c)}` : `go=type&c=${encodeURIComponent(speed[0].c)}`]);
    }
    if (miss.length) lines.push(['miss', '실수 줄이기', fewNames(miss), '보기', `go=type&c=${encodeURIComponent(miss[0].c)}`]);
  }
  const ex = evExam();
  if (ex && ex.n <= 14) {
    const w = evWeak(ex);
    if (w.length) lines.unshift(['exam', '시험 대비', `${esc(ex.title)} ${ddLabel(ex.n)} · ${w.slice(0, 2).map((x) => esc(x.c)).join(' · ')}${w.length > 2 ? ` 외 ${w.length - 2}개` : ''}`, w[0].p ? '연습' : '보기', `go=${w[0].p ? 'prac' : 'type'}&c=${encodeURIComponent(w[0].c)}`]);
  }
  const sr = serRecs()[0];
  if (sr) lines.push(['ser', '단원 문제집', `${esc(sr.u.unit)} · ${SERIES[sr.u.rec].name}${sr.u.next.series_no ? ` · ${sr.u.next.series_no}회` : ''}`, '풀기', `go=series&c=${encodeURIComponent(sr.u.unit)}&sj=${encodeURIComponent(sr.sj)}`]);
  const ups = speedUps();
  if (ups.length) lines.push(['up', `${ICON_SPARK}빨라졌어요`, `${esc(ups[0].c)} ${fmtX(ups[0].prev)} → ${fmtX(ups[0].now)}${ups.length > 1 ? ` 외 ${ups.length - 1}개` : ''}`, '보기', `go=type&c=${encodeURIComponent(ups[0].c)}`]);
  $('today').classList.toggle('hidden', !homeLoaded);
  $('today-body').innerHTML = lines.length ? lines.map(([k, tag, tx, btn, go]) => `
    <button type="button" class="td-line" data-go="${go}"><span class="td-tag td-${k}">${tag}</span><span class="td-tx">${tx}</span><span class="td-go">${btn} ›</span></button>`).join('')
    : '<p class="td-done">지금은 할 일을 다 했어요. <span class="muted small">새 문제지가 열리면 여기에 보여요.</span></p>';
  // 인사 띠
  $('home-main').textContent = `${student.name}님, 오늘도 한 걸음`;
  $('home-sub').textContent = live.length ? '지금 수업 중이에요 · 아래 [수업 들어가기]를 눌러요'
    : taskTodo ? `낼 수행평가가 ${taskTodo}개 있어요` : lines.length ? `오늘 할 일 ${lines.filter((l) => l[0] !== 'up').length || 1}가지가 있어요` : '오늘 할 일을 다 했어요';
  const subj = localStorage.getItem(SUBJECT_KEY);
  $('home-art').innerHTML = heroArt(subj && SUBJECTS.includes(subj) ? subj : 'all');
  // 메뉴 안내 글
  const em = (n) => `<em>${n}</em>`;
  $('hm-sets-sub').innerHTML = !open.length ? '열린 문제지가 없어요'
    : todo.length || retry.length ? [todo.length ? `안 푼 것 ${em(todo.length + '개')}` : '', retry.length ? `다시 풀 것 ${em(retry.length + '개')}` : ''].filter(Boolean).join(' · ')
    : '모두 풀었어요';
  const notes = lastNote || [];
  $('hm-note-sub').innerHTML = !lastNote ? '' : notes.length ? `틀린 문제 ${notes.length}개 중 ${notes.filter(noteSolved).length}개 해결` : '아직 틀린 문제가 없어요';
  $('hm-note-n').textContent = q.length; $('hm-note-n').classList.toggle('hidden', !q.length);
  // 지금 할 일이 있는 메뉴만 진한 아이콘(2026-12 사용자와 의논: 늘 문제지 풀기만 진하면 뜻이 없음)
  $('hm-sets').classList.toggle('main', !!(todo.length || retry.length));
  const setsN = todo.length + retry.length;   // 지금 풀 수 있는 문제지 수 (사용자 요청: 오답노트처럼 빨간 숫자)
  $('hm-sets-n').textContent = setsN; $('hm-sets-n').classList.toggle('hidden', !setsN);
  $('hm-note').classList.toggle('main', !!q.length);
  const items = lastRec?.items || [], hardFrom = recHardFrom();
  const base = items.filter((it) => (it.difficulty || 2) < hardFrom);
  const cats = new Map();
  const tot = {};
  for (const it of base) { const c = cats.get(it.category) || { ok: 0, n: 0 }; c.n++; if (it.is_correct) c.ok++; addBin(c, it.difficulty, it.is_correct ? 1 : 0, 1); addBin(tot, it.difficulty, it.is_correct ? 1 : 0, 1); cats.set(it.category, c); }
  for (const u of untriedOf(hardFrom)) { const c = cats.get(u.category) || { ok: 0, n: 0 }; addBin(c, u.difficulty, 0, 0, 1); addBin(tot, u.difficulty, 0, 0, 1); cats.set(u.category, c); }
  const weak = [...cats.values()].filter((c) => wAcc(c.b) < DEFAULT_THRESHOLD).length;
  $('hm-rec-sub').innerHTML = !items.length ? '아직 푼 문제지가 없어요'
    : `성취도 ${em(wAcc(tot.b) + '%')}${weak ? ` · 더 공부할 유형 ${weak}개` : ''}`;
  // 유형별 연습: 연습 문제가 있을 때만
  const pr = lastPrac || [];
  $('hm-prac').classList.toggle('hidden', !pr.length);
  // 057 단원 문제집: 있을 때만
  const ser = serSets(), recs = serRecs();
  $('hm-ser').classList.toggle('hidden', !ser.length);
  $('hm-ser-sub').innerHTML = !ser.length ? '' : recs.length ? `추천 ${em(`${esc(recs[0].u.unit)} · ${SERIES[recs[0].u.rec].name}`)}${recs.length > 1 ? ` 외 ${recs.length - 1}` : ''}` : '모두 풀어 봤어요';
  const nMenu = 3 + !!pr.length + !!ser.length;
  document.querySelector('.home-menu').classList.toggle('four', nMenu === 4);
  document.querySelector('.home-menu').classList.toggle('five', nMenu === 5);
  const pDone = pr.filter((x) => x[4] > 0).length;
  $('hm-prac-sub').innerHTML = pDone ? `푼 문제 ${em(pDone + '개')} / ${pr.length}개` : `문제 ${em(pr.length + '개')} · 횟수 제한 없음`;
}
// ---------------- 단원 문제집 (057, 058 이름 STEP 1~3, 2026-12 사용자와 정함) ----------------
// 단원마다 고정 문제지: 한 걸음(★1~3) → 두 걸음(★2~4) → 세 걸음(★3~5), 각 1회 · 2회 …(단원 안 유형 섞음).
// 잠그지 않고 추천만: 최근 3회(적으면 다) 처음 점수 평균 SERIES_PASS% 이상 + 맞힌 문제 시간이 목표 등급 안(×1.05 미만, 시간 자료 2개 미만이면 통과로 봄) → 다음 걸음
let serSubj = null, serOpen = new Set();   // 펼친 '단원|걸음'
const serSets = () => setCache.sets.filter((s) => s.series_step && !s.live_on);
// 한 단원 · 한 걸음의 상태
function serStep(list) {
  const tried = list.filter((s) => (setCache.done.get(s.id) || []).length);
  const first = (s) => { const a = setCache.done.get(s.id)[0]; return a.total ? (100 * a.score) / a.total : 0; };
  const last3 = tried.slice(-3);
  const avg = last3.length ? Math.round(last3.reduce((a, s) => a + first(s), 0) / last3.length) : null;
  const ids = new Set(last3.map((s) => s.id)), gi = targetGrade - 1;
  const rs = (lastTime || []).filter((r) => ids.has(r.set_id) && !r.fast && !r.guess && r.my_ok && r.my_sec > 5)
    .map((r) => timeRatio(r.my_sec, (r.targets || [])[gi] ?? null));
  const tix = rs.length >= 2 ? idxOf(rs) : null;
  const need = Math.min(3, list.length);
  const pass = tried.length >= need && avg >= SERIES_PASS && (tix == null || !isSlow(tix));
  return { list, tried, avg, tix, need, pass, left: list.length - tried.length };
}
function serUnits() {
  const units = new Map();
  for (const s of serSets().filter((x) => subjOf(x) === serSubj).sort(setSort)) {
    const u = units.get(s.series_unit) || { unit: s.series_unit, steps: [null, [], [], []] };
    u.steps[s.series_step].push(s); units.set(s.series_unit, u);
  }
  for (const u of units.values()) {
    u.st = u.steps.map((l) => (l && l.length ? serStep(l) : null));
    // 추천 = 통과 못 했고 안 푼 회가 남은 가장 앞 걸음 → 없으면 안 푼 회가 남은 걸음 → 없으면 마지막 걸음
    const has = [1, 2, 3].filter((k) => u.st[k]);
    u.rec = has.find((k) => !u.st[k].pass && u.st[k].left) ?? has.find((k) => u.st[k].left && has.filter((j) => j < k).every((j) => u.st[j].pass)) ?? has.find((k) => u.st[k].left) ?? null;
    u.next = u.rec ? u.st[u.rec].list.find((s) => !(setCache.done.get(s.id) || []).length) : null;
  }
  return [...units.values()];
}
async function showSeries() {
  listView = 'series';
  $('global-error').textContent = '';
  show('view-series');
  renderSeries();
  try { await loadAll(); renderSeries(); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } fail(e); }
}
// 첫 화면 = 단원 목록(줄마다 STEP 1 · 2 · 3 진행 칸) → 단원을 누르면 그 단원의 STEP 3칸 + 회 목록 (2026-12 사용자: 회가 쌓여도 보기 쉽게 좁혀 가기)
let serUnit = null;   // 보고 있는 단원 (null = 단원 목록)
function renderSeries() {
  const all = serSets();
  // 과목은 늘 4개(SUBJECTS) 보여 줌, 문제집이 없는 과목은 '준비 중' (2026-12 사용자: 확통부터 만들고 대수 · 미적분Ⅰ도 만들 것)
  const subjects = [...SUBJECTS, ...new Set(all.map(subjOf).filter((x) => !SUBJECTS.includes(x)))];
  if (serSubj && !all.some((x) => subjOf(x) === serSubj)) serSubj = null;
  const units = serSubj ? serUnits() : [];
  const u = units.find((x) => x.unit === serUnit) || null;
  if (!u) serUnit = null;
  $('ser-title').textContent = u ? u.unit : serSubj || '단원 문제집';
  $('ser-back').textContent = u ? '‹ 단원 목록' : serSubj ? '‹ 과목' : '처음 화면';
  $('ser-sub').classList.toggle('hidden', !!serSubj);
  if (!all.length) { $('ser-main').innerHTML = '<div class="card"><p class="muted">아직 단원 문제집이 없어요. 선생님이 열면 여기에 보여요.</p></div>'; return; }
  if (!serSubj) {   // 과목 고르기
    const keep = serSubj;
    const rows = subjects.map((sj) => {
      const has = all.some((x) => subjOf(x) === sj);
      if (!has) return `<div class="su-row sj off"><span class="su-name"><b>${esc(sj)}</b><span class="small muted">준비 중</span></span></div>`;
      serSubj = sj; const us = serUnits(); serSubj = keep;
      const done = us.filter((x) => [1, 2, 3].every((k) => !x.st[k] || !x.st[k].left)).length, rec = us.find((x) => x.next);
      return `<button type="button" class="su-row sj${done === us.length ? ' done' : ''}" data-ser-pick="${esc(sj)}">
        <span class="su-name"><b>${esc(sj)}</b><span class="small muted">단원 ${us.length}개${done ? ` · <span class="good">다 푼 단원 ${done}개</span>` : ''}</span>${rec ? `<span class="small su-rec">추천 ${esc(rec.unit)} · ${SERIES[rec.rec].name}</span>` : ''}</span><span class="ser-ar">›</span></button>`;
    }).join('');
    $('ser-main').innerHTML = `<div class="card su-list">${rows}</div>`;
    return;
  }
  const note = `<p class="muted small ser-note">처음 낸 점수로 추천해요(다시 푼 점수는 안 셈). 최근 3회 평균 ${SERIES_PASS}% 이상 + 맞힌 문제를 목표 등급(내 기록에서 고름) 시간 안에 풀면 다음 STEP을 추천해요. 추천만 하고 막지는 않아요.</p>`;
  if (!u) {   // 단원 목록
    $('ser-main').innerHTML = `
      <div class="card su-list">${units.map((x) => {
        const sts = [1, 2, 3].map((k) => x.st[k]).filter(Boolean);
        const allDone = sts.every((st) => !st.left), top = x.st[3]?.pass;
        const tried = sts.reduce((a, st) => a + st.tried.length, 0), n = sts.reduce((a, st) => a + st.list.length, 0);
        const cell = (k) => { const st = x.st[k];
          const v = !st ? '<span class="su-v muted">–</span>' : st.pass ? '<span class="su-v pass">✓ 통과</span>' : x.rec === k ? `<span class="su-v rec">추천</span>` : `<span class="su-v">${st.tried.length}/${st.list.length}회</span>`;
          return `<span class="su-cell${!st ? ' off' : ''}"><small>${SERIES[k].name}</small>${v}</span>`; };
        return `<button type="button" class="su-row${allDone || top ? ' done' : ''}${x.rec && !allDone ? ' has-rec' : ''}" data-ser-unit="${esc(x.unit)}">
          <span class="su-name"><b>${esc(x.unit)}</b><span class="small muted">${allDone ? '<span class="good">다 풀었어요 ✓</span>' : top ? '<span class="good">STEP 3 통과 ✓</span>' : tried ? `${tried} / ${n}회 풀어 봄` : `${n}회 · 아직 안 풀었어요`}</span></span>
          <span class="su-cells">${[1, 2, 3].map(cell).join('')}</span><span class="ser-ar">›</span></button>`; }).join('')}</div>
      ${note}`;
    return;
  }
  if (u.rec && ![1, 2, 3].some((k) => serOpen.has(`${u.unit}|${k}`))) serOpen.add(`${u.unit}|${u.rec}`);
  const cont = u.next ? `<div class="card chal-card ser-cont"><div class="chal-in"><div><span class="muted small">이어서 풀기${u.st[u.rec]?.tried.length ? '' : ' · 추천'}</span><div><b>${esc(serName(u.next))}</b> <span class="muted small">${u.next.problem_count}문항</span></div></div>
      <button type="button" class="primary" data-set="${esc(u.next.id)}" data-title="${esc(u.next.title)}">풀기 ›</button></div></div>` : '';
  $('ser-main').innerHTML = `${cont}<div class="card ser-unit">
      ${[1, 2, 3].map((k) => {
        const st = u.st[k], key = `${u.unit}|${k}`, open = serOpen.has(key) && st;
        if (!st) return `<div class="ser-step off"><div class="ser-head"><span class="ser-name"><b>${SERIES[k].name}</b><span class="muted small">${SERIES[k].stars}</span></span><span class="muted small">준비 중</span></div></div>`;
        const line = !st.tried.length ? `${st.list.length}회 · 아직 안 풀었어요`
          : `${st.tried.length} / ${st.list.length}회 · 최근 ${Math.min(3, st.tried.length)}회 처음 점수 <b>${st.avg}%</b>${st.tix != null ? ` · 시간 ${fmtX(st.tix)}` : ''}`;
        const tag = st.pass ? '<span class="ser-tag pass">통과 ✓</span>' : u.rec === k ? '<span class="ser-tag rec">추천</span>' : '';
        const why = st.pass || !st.tried.length || st.tried.length < st.need ? ''
          : st.avg < SERIES_PASS ? `처음 점수 평균 ${SERIES_PASS}%가 되면 다음 STEP을 추천해요` : `맞힌 문제를 ${targetGrade}등급 목표 시간 안에 풀면 다음 STEP을 추천해요`;
        return `<div class="ser-step${open ? ' open' : ''}${u.rec === k ? ' is-rec' : ''}">
          <button type="button" class="ser-head" data-ser-key="${esc(key)}" aria-expanded="${!!open}">
            <span class="ser-name"><b>${SERIES[k].name}</b><span class="muted small">${SERIES[k].stars}${k === 1 ? ' · 유형 차례대로' : ' · 유형 섞음'}</span>${tag}</span><span class="ser-ar">›</span>
            <span class="ser-line small muted">${line}</span></button>
          ${open ? `${why ? `<p class="ser-why small">${why}</p>` : ''}<ul class="list ser-sets">${st.list.map((s) => setRowHtml(s, null, s.series_no ? `${s.series_no}회` : s.title, `${s.problem_count}문항`)).join('')}</ul>` : ''}
        </div>`;
      }).join('')}
      <p class="ser-foot muted small">${u.st[3]?.pass ? 'STEP 3까지 통과했어요! 이 단원은 탄탄해요.' : u.rec ? `추천 STEP은 <b>${SERIES[u.rec].name}</b> · 다른 STEP도 언제든 풀 수 있어요` : '모든 회를 풀어 봤어요'}</p>
    </div>${note}`;
}
$('ser-main').addEventListener('click', (ev) => {
  const sj = ev.target.closest('[data-ser-pick]');
  if (sj) { serSubj = sj.dataset.serPick; renderSeries(); window.scrollTo(0, 0); return; }
  const su = ev.target.closest('[data-ser-unit]');
  if (su) { serUnit = su.dataset.serUnit; renderSeries(); window.scrollTo(0, 0); return; }
  const h = ev.target.closest('[data-ser-key]');
  if (h) { const k = h.dataset.serKey; if (serOpen.has(k)) serOpen.delete(k); else serOpen.add(k); renderSeries(); return; }
  onSetClick(ev);
});
const serUp = () => { if (!serUnit && !serSubj) return false; if (serUnit) serUnit = null; else serSubj = null; renderSeries(); window.scrollTo(0, 0); return true; };
$('ser-back').addEventListener('click', () => { if (!serUp()) showHome(); });
// 다음 회 (사용자: 한 회를 내면 [다음 회 이어서 풀기]): 같은 STEP에서 이 회 뒤의 안 푼 회 → 앞쪽 안 푼 회 → 다음 STEP의 안 푼 첫 회
function serNextOf(setId) {
  const s = setCache.sets.find((x) => x.id === setId);
  if (!s?.series_step) return null;
  const untried = (x) => x.id !== setId && !(setCache.done.get(x.id) || []).length;
  const same = (k) => serSets().filter((x) => subjOf(x) === subjOf(s) && x.series_unit === s.series_unit && x.series_step === k).sort(setSort);
  const cur = same(s.series_step);
  const n = cur.find((x) => (x.series_no || 0) > (s.series_no || 0) && untried(x)) || cur.find(untried);
  if (n) return { s, next: n };
  const st = serStep(cur);   // 이 STEP을 다 풀었음 (방금 낸 것 포함, setCache.done에 들어 있음)
  for (let k = s.series_step + 1; k <= 3; k++) { const x = same(k).find(untried); if (x) return { s, next: x, stepUp: true, pass: st.pass, avg: st.avg }; }
  return { s, next: null };
}
const serName = (x) => `${SERIES[x.series_step].name}${x.series_no ? ` · ${x.series_no}회` : ''}`;
function renderResultNext(setId) {
  const r = serNextOf(setId), box = $('result-next');
  box.classList.toggle('hidden', !r);
  if (!r) return;
  box.innerHTML = r.next
    ? `<div class="chal-in"><div><b>${esc(serName(r.s))} 끝!</b><div class="muted small">${!r.stepUp ? `이어서 <b>${esc(serName(r.next))}</b>를 풀어요` : r.pass ? `${SERIES[r.s.series_step].name} 통과! 다음은 <b>${esc(serName(r.next))}</b>`
        : `이 STEP의 회를 다 풀었어요 · 처음 점수 평균 ${r.avg}%라 틀린 문제를 다시 풀어 봐도 좋아요 · 다음은 <b>${esc(serName(r.next))}</b>`}</div></div>
      <button type="button" class="${r.stepUp && !r.pass ? 'soft' : 'primary'}" data-set="${esc(r.next.id)}" data-title="${esc(r.next.title)}">다음 회 이어서 풀기 ›</button></div>`
    : `<div class="chal-in"><div><b>${esc(serName(r.s))} 끝!</b><div class="muted small">${esc(r.s.series_unit)}의 회를 모두 풀어 봤어요</div></div>
      <button type="button" class="primary" data-ser-unit-go="${esc(r.s.series_unit)}" data-sj="${esc(subjOf(r.s))}">단원 화면 ›</button></div>`;
}
$('result-next').addEventListener('click', (ev) => {
  const g = ev.target.closest('[data-ser-unit-go]');
  if (g) { serSubj = g.dataset.sj; serUnit = g.dataset.serUnitGo; showSeries(); return; }
  if (ev.target.closest('[data-set]')) { listView = 'series'; onSetClick(ev); }
});
// 처음 화면 메뉴 · 오늘 할 일에 쓸 추천 (과목마다 · 단원마다 하나)
function serRecs() {
  const keep = serSubj, out = [];
  for (const sj of new Set(serSets().map(subjOf))) { serSubj = sj; for (const u of serUnits()) if (u.next) out.push({ sj, u }); }
  serSubj = keep;
  return out;
}
// ---------------- 한 걸음 등산로 (처음 화면, 2026-12 사용자와 의논) ----------------
// 누적 걸음 = 문제 풀기 +1 · 맞히기 +1 · 문제지 제출 +5 (찍은 답 · 빨리 넘긴 응시는 0, 서버 036 get_my_steps), 하루 100까지, 줄지 않음.
// 학기마다 산 하나(1학기 3/1~, 2학기 8/15~), 쉼터 6개 + 정상. 등산로 모양은 앱 로고 W 곡선.
// 아래 줄 풀이 속도 등급 = 최근 맞힌 20문제(처음 푼 것, 찍은 답 빼고)에서 문제마다 '몇 등급 기준 시간 안인지'의 가운데 값, 10문제부터.
let lastSteps = null, climbOpen = false;
const STEP_DAY_MAX = 100, STEP_SUBMIT = 5;
const CLIMB_STOPS = [50, 120, 220, 350, 500, 650], CLIMB_TOP = 800;
const SPEED_N = 20, SPEED_MIN = 10;
const LOGO_PTS = [[12, 41.1], [13.4, 45.8], [14.9, 48.5], [16.3, 49.8], [17.7, 49.8], [19.1, 48.9], [20.6, 47.5], [22, 45.6], [23.4, 43.6], [24.9, 41.5], [26.3, 39.6], [27.7, 38], [29.1, 36.8], [30.6, 35.9], [32, 35.4], [33.4, 35.4], [34.9, 35.8], [36.3, 36.5], [37.7, 37.3], [39.1, 38.3], [40.6, 39.2], [42, 39.8], [43.4, 39.9], [44.9, 39.3], [46.3, 37.7], [47.7, 34.7], [49.1, 30], [50.6, 23.2], [52, 14]];
const kstDate = (t) => new Date(new Date(t).getTime() + 9 * 3600e3);   // 한국 날짜 (getUTC… 로 읽기)
function semesterOf(t) {
  const d = kstDate(t), y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate();
  if (m >= 3 && (m < 8 || (m === 8 && day < 15))) return { key: `${y}-1`, name: `${y}년 1학기` };
  const sy = m >= 8 ? y : y - 1;
  return { key: `${sy}-2`, name: `${sy}년 2학기` };
}
function stepModel(rows) {
  const days = new Map();   // 한국 날짜 → { solved, correct, submit }
  for (const [at, solved, correct, submit] of rows || []) {
    const k = kstDay(at), x = days.get(k) || { at, solved: 0, correct: 0, submit: 0 };
    x.solved += solved; x.correct += correct; if (submit) x.submit++;
    days.set(k, x);
  }
  for (const x of days.values()) x.steps = Math.min(STEP_DAY_MAX, x.solved + x.correct + STEP_SUBMIT * x.submit);
  const sem = semesterOf(Date.now()), today = kstDay(Date.now());
  let total = 0, week = 0; const past = new Map();
  for (const [k, x] of days) {
    const s = semesterOf(x.at);
    if (s.key === sem.key) { total += x.steps; if (k > today - 7) week += x.steps; }
    else past.set(s.key, (past.get(s.key) || 0) + x.steps);
  }
  const weekDays = [...days].filter(([k, x]) => k > today - 7 && x.steps).sort((a, b) => b[0] - a[0]).map(([, x]) => x);
  return { sem, total, week, weekDays, peaks: [...past.values()].filter((v) => v >= CLIMB_TOP).length };
}
// 맞힌 문제 하나의 속도 등급: 그 문제의 1~8등급 기준 시간 중 처음으로 안에 드는 등급 (없으면 9)
function rowSpeedGrade(r) {
  for (let g = 1; g <= 8; g++) { const t = r.targets[g - 1]; if (t == null || r.my_sec <= t) return g; }
  return 9;
}
function speedGradeAt(rows, until) {
  const xs = rows.filter((r) => r.at <= until).slice(0, SPEED_N);
  if (xs.length < SPEED_MIN) return null;
  const gs = xs.map(rowSpeedGrade).sort((a, b) => a - b), h = gs.length >> 1;
  return gs.length % 2 ? gs[h] : Math.round((gs[h - 1] + gs[h]) / 2);
}
function speedModel(times) {
  const rows = (times || []).filter((r) => r.my_ok && !r.guess && !r.fast && Array.isArray(r.targets) && r.my_sec != null)
    .sort((a, b) => b.at.localeCompare(a.at));
  const now = new Date().toISOString(), weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  const cur = speedGradeAt(rows, now), prev = speedGradeAt(rows, weekAgo);
  const semStart = semesterOf(Date.now()).key;
  let best = null;
  for (const at of new Set(rows.map((r) => r.at))) {
    if (semesterOf(at).key !== semStart) continue;
    const g = speedGradeAt(rows, at); if (g != null && (best == null || g < best)) best = g;
  }
  return { cur, prev, best, n: rows.length };
}
// 등산로 그림: 로고 W 곡선을 넓게 펴서, 지나온 길은 진하게
// 속도 등급 = 산에 사는 동물 (2026-12 사용자와 고름: 빠르기가 바로 와닿게, 산에 없는 동물은 빼고). [9등급, 8등급, …, 1등급]
const SPEED_ANIMALS = [
  ['달팽이', '<path d="M3 18.5h13.5c2.2 0 3.6-1.4 3.6-3.6"/><circle cx="10" cy="12.5" r="5.2"/><path d="M10 12.5a1.9 1.9 0 1 1 1.9-1.9M17.6 15.4l-.6-4.2M20 15l1.2-3.6"/>'],
  ['거북이', '<path d="M3.5 16.5a7.5 6 0 0 1 15 0z"/><path d="M7 11.5l2 2.5h4l2-2.5M9 14l-1 2.5M13 14l1 2.5"/><path d="M18.5 15.5c1 0 1.5-1 2.5-1s1.5 1 1 2h-3.5M6 16.5v2.5M16 16.5v2.5"/>'],
  ['고슴도치', '<path d="M3 17.5l1.5-4.5 1.5 2 1-4.5 2 3 1.5-4.5 1.5 4 2-3.5.8 4 2.2-1"/><path d="M16.8 13.5c2.2.3 4.2 1.8 4.2 3.2 0 .5-.4.8-1 .8H3"/><circle cx="18" cy="15" r=".6" fill="currentColor"/><path d="M7 17.5v2M14 17.5v2"/>'],
  ['다람쥐', '<path d="M9.5 20C3 19.5 2 9 7.5 8.2c3.2-.4 3.8 3.3 1.6 4.8"/><path d="M10 20c-.5-4 1.8-6.8 5-6.4 2.4.3 3 3.6 1.8 6.4z"/><circle cx="16.2" cy="10.6" r="2.6"/><path d="M15.4 8.3l.3-2 1.5 1.6M18.6 11.4l1.6.6"/>'],
  ['멧돼지', '<path d="M3 14c0-3.5 3-6 7.5-6 3 0 5 1 6.5 2.5l2.5.5c1 .3 1.5 1 1.5 2v1.5c0 .6-.4 1-1 1h-2.5c-1.2 1.6-3.5 2.5-6 2.5C6 18 3 16.5 3 14z"/><path d="M19 15l.5-2.3M16.5 10.3l.5-2.3M6 17.5V20M10 18v2.2M14.5 17.5V20M3 13.5 1.5 12"/><path d="M5 10.5l1-1.5 1.5 1M8 9l1-1.5 1.3 1.2"/><circle cx="16.3" cy="12.2" r=".5" fill="currentColor"/>'],
  ['토끼', '<path d="M9.6 10C8.5 6 8.4 2.6 9.8 2.6s2 3.5 1.9 7.2M14.3 9.8c.2-3.6 1.3-6.6 2.6-6.1 1.3.5.2 3.7-1.2 6.7"/><circle cx="12.5" cy="14.5" r="5"/><path d="M11.8 16.3h1.4M10.5 13.5v.1M14.5 13.5v.1"/>'],
  ['사슴', '<path d="M8.5 8.5C7 7 6 5 6.5 2.5M6.7 4.5 4.5 4M7.5 6.8 5 7M15.5 8.5C17 7 18 5 17.5 2.5M17.3 4.5l2.2-.5M16.5 6.8 19 7"/><path d="M8 9.5c-1.5-.3-3 .2-3.5 1.2 1 .8 2.2 1 3.4.8M16 9.5c1.5-.3 3 .2 3.5 1.2-1 .8-2.2 1-3.4.8"/><path d="M8 9.5c.5-1 2-1.5 4-1.5s3.5.5 4 1.5c.3 3-.8 7-2 9.5-.5 1-1.2 1.5-2 1.5s-1.5-.5-2-1.5c-1.2-2.5-2.3-6.5-2-9.5z"/><circle cx="10.2" cy="12.5" r=".5" fill="currentColor"/><circle cx="13.8" cy="12.5" r=".5" fill="currentColor"/><path d="M11.2 18.5h1.6"/>'],
  ['호랑이', '<path d="M5.5 8.5 4.5 4.5l4 1.8M18.5 8.5l1-4-4 1.8"/><path d="M4 13c0-4.5 3.6-7.5 8-7.5s8 3 8 7.5-3.6 7-8 7-8-2.5-8-7z"/><path d="M12 5.5v2.5M10 6l.6 1.8M14 6l-.6 1.8M4.3 11.5l2.2.5M4.5 14.5l2.2-.3M19.7 11.5l-2.2.5M19.5 14.5l-2.2-.3"/><path d="M10.8 14.5h2.4L12 15.8zM12 15.8v1M10.5 17.3c.9.5 2.1.5 3 0"/><path d="M8.8 11.5l1.4.4M15.2 11.5l-1.4.4"/>'],
  ['매', '<path d="M2 9.5c3 .2 6 1.2 8 3l2-2.5 2 2.5c2-1.8 5-2.8 8-3-1.8 2.2-4.5 4-7.2 4.8L12 19l-2.8-4.7C6.5 13.5 3.8 11.7 2 9.5z"/><path d="M11 9.8c.2-1 .6-1.6 1-1.6s.8.6 1 1.6"/>'],
];
const animalOf = (g) => SPEED_ANIMALS[9 - g];
const animalIc = (g) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${animalOf(g)[1]}</svg>`;
function speedRow(sp) {
  if (sp.cur == null) return `<span class="cl-lab">풀이 속도</span><span class="muted">맞힌 문제가 ${SPEED_MIN}개 넘으면 속도 등급이 나와요 (지금 ${sp.n}개)</span>`;
  const nm = (g) => animalOf(g)[0], up = sp.prev != null && sp.cur < sp.prev;
  // 아직 못 만난 동물은 '?' (사용자: 직접 올라가서 무슨 동물인지 확인하는 재미)
  const seen = Math.min(sp.cur, sp.best ?? 9, sp.prev ?? 9);
  const lad = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((g) => (g < seen ? `<span class="sp-st locked"><i>?</i><span>${g}</span></span>`
    : `<span class="sp-st${g > sp.cur ? ' past' : g === sp.cur ? ' me' : ''}" title="${g}등급 ${nm(g)}"><i>${animalIc(g)}</i><span>${g}</span></span>`)).join('');
  const down = sp.prev != null && sp.cur > sp.prev;   // 느려졌으면 탓하지 않고 '다시 올라가 봐요'
  const line = [
    sp.prev == null ? '' : up ? `지난주 ${nm(sp.prev)} → 이번 주 <b>${nm(sp.cur)}</b>` : down ? `지난주엔 ${nm(sp.prev)}까지 갔어요` : '지난주와 같아요',
    down ? '다시 올라가 봐요' : sp.cur > 1 ? (sp.cur - 1 >= seen ? `다음은 ${nm(sp.cur - 1)}` : `${sp.cur - 1}등급엔 어떤 동물이 있을까요?`) : '가장 빠른 동물까지 올라왔어요!',
    sp.best != null && sp.best < sp.cur && sp.best !== sp.prev ? `학기 최고 ${nm(sp.best)}` : '',
  ].filter(Boolean).join(' · ');
  // 숨은 효과 (사용자 요청: 최상위 학생 만족감, 도착하기 전엔 어디에도 설명 없음): 3·2·1등급 금색 단계 + 이번 주 반 1~3등 · 학년 1위
  const tier = sp.cur <= 3 ? ` b${sp.cur}` : '';
  const pill = sp.cur <= 3 ? `<span class="fx-pill p${sp.cur}">${ICON_SPARK}${['', '하늘 끝까지!', '최상위 속도', '상위 속도'][sp.cur]}</span>` : '';
  const rk = lastRank || {};
  const rank = rk.grade_top ? `<span class="fx-pill rk top">${ICON_SPARK}이번 주 학년 속도 1위</span>`
    : rk.cls_rank ? `<span class="fx-pill rk r${rk.cls_rank}">이번 주 우리 반 속도 ${rk.cls_rank}등</span>` : '';
  return `<div class="sp-top"><span class="cl-lab">풀이 속도</span><span class="sp-badge${tier}"><i>${animalIc(sp.cur)}</i>${nm(sp.cur)} · ${sp.cur}등급${sp.cur <= 2 ? '<span class="shine"></span>' : ''}</span>${up ? TREND_UP : ''}${pill}${rank}</div>
    <div class="sp-lad">${lad}</div><div class="sp-line muted">${line}</div>`;
}
function climbSvg(f, g = null, ring = '') {   // g: 속도 등급이 있으면 내 점 대신 그 동물이 오름 (사용자 아이디어)
  const X = (x) => 14 + (x - 12) * 7.3, Y = (y) => 8 + (y - 14) * 2.75;
  const d = 'M' + LOGO_PTS.map(([x, y]) => `${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join(' L');
  return `<svg class="climb-svg" viewBox="0 0 320 128" aria-hidden="true">
    <defs><linearGradient id="cl-gold" x1="0" x2="1"><stop offset="0" stop-color="#b9895a"/><stop offset="1" stop-color="#e2b864"/></linearGradient></defs>
    <path class="cl-trail" d="${d}"/><path class="cl-done" d="${d}" data-f="${f}"/><g class="cl-stops"></g>
    <circle class="cl-top" cx="${X(52)}" cy="${Y(14)}" r="6"/>${g ? `<g class="cl-me cl-me-an${ring}">${g === 1 ? '<circle r="20" class="cl-halo"/>' : ''}<circle r="13"/><g class="cl-me-ic" transform="translate(-9.6 -9.6) scale(.8)">${animalOf(g)[1]}</g></g>`
      : '<g class="cl-me"><circle r="9.5"/><circle r="3.6" class="cl-me-in"/></g>'}</svg>`;
}
function placeClimb(box, total) {
  const svg = box.querySelector('.climb-svg'); if (!svg) return;
  const done = svg.querySelector('.cl-done'), len = done.getTotalLength(), f = Math.min(1, total / CLIMB_TOP);
  done.style.strokeDasharray = `${len * f} ${len}`;
  svg.querySelector('.cl-stops').innerHTML = CLIMB_STOPS.map((s, i) => {
    const pt = done.getPointAtLength(len * s / CLIMB_TOP);
    return `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.2" class="${total >= s ? 'on' : ''}"/><text x="${pt.x.toFixed(1)}" y="${(pt.y + 17).toFixed(1)}">${i + 1}</text>`;
  }).join('');
  const me = done.getPointAtLength(len * f);
  svg.querySelector('.cl-me').setAttribute('transform', `translate(${me.x.toFixed(1)} ${me.y.toFixed(1)})`);
}
let lastRank = null;
// ---------------- 수업 참여 점수 (042, 2026-12 사용자 요청: 세특 근거 + 동기부여, 정답은 안 넣음) ----------------
let lastClass = null;   // [[문제지 제목, 수업 시작, 들어온 때, 답한 수, 풀이 쓴 수, 벗어난 수, 펜?, 문항 수], …] 최근 것부터
const classRow = (r) => ({ title: r[0], live_at: r[1], first_at: r[2], answered: r[3], wrote: r[4], away_n: r[5], pen: r[6], n: r[7], solved: r[8] });
const ptsHtml = (x) => { const p = classPoints(x, x.n); return { p, why: p.why.length ? p.why.map(esc).join(' · ') : '빠짐없이 참여했어요!' }; };
// 내 기록: 수업 참여 (평균 + 최근 5번)
function renderClassRec() {
  const rows = (lastClass || []).map(classRow);
  $('rec-class-card').classList.toggle('hidden', !rows.length);
  if (!rows.length) return;
  const ps = rows.map((x) => ({ x, ...ptsHtml(x) }));
  const avg = ps.reduce((a, v) => a + v.p.total, 0) / ps.length;
  const md = (t) => { const d = new Date(Date.parse(t) + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  $('rec-class').innerHTML = `<p class="cp-avg">평균 <b>${avg.toFixed(1)}</b> / 10 <span class="muted small">수업 ${ps.length}번</span></p>
    <ul class="cp-list">${ps.slice(0, 5).map((v) => `<li><span class="cp-d">${md(v.x.live_at)}</span><span class="cp-t"><b>${esc(v.x.title)}</b><span class="muted small">${v.why}</span></span><span class="cp-n${v.p.total >= 10 ? ' full' : ''}">${v.p.total}</span></li>`).join('')}</ul>
    <p class="muted small" style="margin:6px 0 0">제때 들어오기 2 · 문제 답하기 4 · 풀이 쓰기 2 · 화면 지키기 2 (맞고 틀림은 안 들어가요)</p>`;
}
// 등산로 위 내 동물 테두리: 학년 1위 · 반 1~3등(금 · 은 · 동), 아니면 1등급이면 금색
const ringOf = (sp) => (lastRank?.grade_top ? ' ring-top' : lastRank?.cls_rank ? ` ring-${lastRank.cls_rank}` : sp.cur === 1 ? ' ring-1' : '');
// 처음 도착한 순간 한 번만 축하 (3 · 2 · 1등급은 학기마다, 순위는 주마다)
function speedCelebrate(sp, semKey) {
  const k = (x) => `math-quiz-cele:${student.no}:${x}`, todo = [];
  if (sp.cur != null && sp.cur <= 3 && !localStorage.getItem(k(`${semKey}:g${sp.cur}`))) {
    todo.push([k(`${semKey}:g${sp.cur}`), sp.cur, `${sp.cur}등급, ${animalOf(sp.cur)[0]}${eulReul(animalOf(sp.cur)[0])} 만났어요!`,
      sp.cur === 1 ? '가장 높은 하늘까지 올라왔어요.<br>이번 학기 기록으로 남아요.' : '최상위 속도까지 올라왔어요.<br>이번 학기 기록으로 남아요.']);
  }
  const wk = lastRank?.week?.slice(0, 10);
  if (wk && (lastRank.grade_top || lastRank.cls_rank)) {
    const t = lastRank.grade_top ? 'top' : 'r' + lastRank.cls_rank;
    if (!localStorage.getItem(k(`${wk}:${t}`))) todo.push([k(`${wk}:${t}`), sp.cur, lastRank.grade_top ? '이번 주 학년 속도 1위!' : `이번 주 우리 반 속도 ${lastRank.cls_rank}등!`,
      '최근 2주 동안 꾸준히, 빠르게 풀었어요.<br>이번 주 동안 표시가 붙어 있어요.']);
  }
  if (!todo.length) return;
  celeQueue.push(...todo.filter(([key]) => !celeQueue.some((q) => q[0] === key)));
  if (!$('dlg-cele').open) celeNext();
}
const celeQueue = [];   // 등급 축하와 순위 축하가 같이 오면 차례로
function celeNext() {
  const x = celeQueue.shift(); if (!x) return;
  const [key, g, title, sub] = x;
  localStorage.setItem(key, '1');
  $('cele-body').innerHTML = `${[[8, 6, 16], [86, 12, 12], [12, 62, 10], [84, 58, 18], [48, 3, 10]].map(([x, y, w]) => `<span class="cele-s" style="left:${x}%;top:${y}%;width:${w}px;height:${w}px">${ICON_SPARK}</span>`).join('')}
    <div class="cele-big">${g ? animalIc(g) : ICON_SPARK}</div><b>${title}</b><p>${sub}</p>`;
  $('dlg-cele').showModal();
}
$('dlg-cele').addEventListener('close', () => setTimeout(celeNext, 250));
function renderClimb() {
  const box = $('climb');
  if (!homeLoaded || !lastSteps) { box.classList.add('hidden'); return; }
  const m = stepModel(lastSteps), sp = speedModel(lastTime);
  // 정상(800)에 오르면 같은 학기 안에서 다음 산으로 (2번째 산 · 3번째 쉼터 …)
  const mi = Math.floor(m.total / CLIMB_TOP), here = m.total - mi * CLIMB_TOP, mName = mi ? `${mi + 1}번째 산 · ` : '';
  const reached = CLIMB_STOPS.filter((s) => here >= s).length, top = false;
  const next = CLIMB_STOPS.find((s) => here < s) ?? CLIMB_TOP;
  // 새 쉼터 도착 알림 (한 번만)
  const seenKey = `math-quiz-climb-seen:${student.no}:${m.sem.key}`, seen = Number(localStorage.getItem(seenKey) || 0), lvl = mi * (CLIMB_STOPS.length + 1) + reached;
  const arrived = lvl > seen ? (!reached && mi ? `${mi === 1 ? '첫' : `${mi}번째`} 산 정상에 올랐어요! 이제 ${mi + 1}번째 산이에요` : `${mName}${reached}번째 쉼터에 도착했어요!`) : '';
  if (lvl !== seen) localStorage.setItem(seenKey, String(lvl));

  const dayLine = (x) => { const d = kstDate(x.at); return `<li><span>${d.getUTCMonth() + 1}/${d.getUTCDate()}(${'일월화수목금토'[d.getUTCDay()]})</span><span class="muted">문제 ${x.solved}개 풀기 · ${x.correct}개 맞힘${x.submit ? ` · 제출 ${x.submit}번` : ''}</span><b>+${x.steps}</b></li>`; };
  box.innerHTML = `
    <button type="button" class="climb-main" aria-expanded="${climbOpen}">
      <div class="climb-head"><b>한 걸음 등산로</b><span class="muted small">${m.sem.name}${mi ? ` · ${mi + 1}번째 산` : ''}${m.peaks ? ` · 지난 학기 오른 산 ${m.peaks}개` : ''}</span><span class="climb-total"><b>${m.total.toLocaleString()}</b> 걸음</span></div>
      ${arrived ? `<div class="climb-arrive">${ICON_SPARK}${arrived}</div>` : ''}
      ${climbSvg(null, sp.cur, ringOf(sp))}
      <div class="climb-sub">${top ? '정상에 올랐어요! 걸음은 계속 쌓여요' : `${mName}${reached ? `${reached}번째 쉼터 지남 · ` : ''}${next === CLIMB_TOP ? '정상' : `${CLIMB_STOPS.indexOf(next) + 1}번째 쉼터`}까지 <b>${next - here}걸음</b>`}
        <span class="muted"> · 이번 주 +${m.week}</span></div>
    </button>
    <div class="climb-speed">${speedRow(sp)}</div>
    <div class="climb-more${climbOpen ? '' : ' hidden'}">
      <p class="muted small">문제 풀기 +1 · 맞히기 +1 · 문제지 제출 +5 (오답노트 · 유형별 연습도 들어가요, 하루 ${STEP_DAY_MAX}걸음까지, 찍은 답은 빼요, 정상에 오르면 다음 산)<br>속도 등급: 최근 맞힌 ${SPEED_N}문제를 문제마다 등급별 기준 시간(고정)과 비교한 가운데 값이에요 (9등급 달팽이부터 동물 9단계, 올라가면 새 동물을 만나요)</p>
      ${m.weekDays.length ? `<ul class="climb-days">${m.weekDays.map(dayLine).join('')}</ul>` : '<p class="muted small">이번 주에는 아직 걸음이 없어요. 문제지를 풀면 올라가요.</p>'}
    </div>`;
  box.classList.remove('hidden');
  box.classList.toggle('fx-1', sp.cur === 1); box.classList.toggle('fx-2', sp.cur === 2);
  placeClimb(box, here);
  speedCelebrate(sp, m.sem.key);
}
$('climb').addEventListener('click', (ev) => {
  if (!ev.target.closest('.climb-main')) return;
  climbOpen = !climbOpen;
  $('climb').querySelector('.climb-more').classList.toggle('hidden', !climbOpen);
  $('climb').querySelector('.climb-main').setAttribute('aria-expanded', climbOpen);
});
// 내 기록의 그 유형 줄로 가서 잠깐 색칠
function goRecType(cat) {
  showRecord().then(() => {
    const row = [...document.querySelectorAll('#rec-time .tg-row')].find((r) => r.dataset.type === cat);
    if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); }
  });
}
const goHandler = (ev) => {
  const b = ev.target.closest('[data-go]'); if (!b) return;
  const p = new URLSearchParams(b.dataset.go), c = p.get('c');
  if (p.get('go') === 'todo') { doneFilter = 'todo'; showSets(); }
  else if (p.get('go') === 'series') { serUnit = c; serSubj = p.get('sj') || serSubj; showSeries(); }
  else if (p.get('go') === 'twin') startTwins();
  else if (p.get('go') === 'wrong') openGallery(c);
  else if (p.get('go') === 'prac') startPractice(c);
  else goRecType(c);
};
$('today-body').addEventListener('click', goHandler);
$('ev-body').addEventListener('click', (ev) => { if (ev.target.closest('[data-ev-more]')) { evMore = !evMore; renderEvents(); return; } const o = ev.target.closest('[data-ev-open]'); if (o) { evOpen = evOpen === o.dataset.evOpen ? null : o.dataset.evOpen; renderEvents(); return; } goHandler(ev); });
$('hm-sets').addEventListener('click', () => { doneFilter = 'all'; showSets(); });
$('hm-note').addEventListener('click', () => showNotes());
$('hm-ser').addEventListener('click', () => { serUnit = null; serSubj = null; showSeries(); });
$('hm-rec').addEventListener('click', () => showRecord());
$('hm-prac').addEventListener('click', () => { pracSubj = null; pracUnit = null; showPractice(); });

// ---------------- 오답노트 화면 (처음 화면 메뉴에서) ----------------
async function showNotes() {
  $('global-error').textContent = '';
  show('view-notes');
  if (lastNote) { renderNote(); renderNoteTypes(); } else $('note-body').innerHTML = '<p class="muted">불러오는 중…</p>';
  await loadNote();
  renderNote(); renderNoteTypes();
}
$('notes-back').addEventListener('click', () => showHome());
// 유형별 틀린 문제: 해결 안 된 것이 많은 유형부터, 누르면 모아 보기(그 유형), 비슷한 문제가 남았으면 [비슷한 문제 N ›]
function renderNoteTypes() {
  const items = lastNote || [];
  $('note-types-card').classList.toggle('hidden', !items.length);
  const cats = new Map();
  for (const it of items) {
    const c = cats.get(it.category) || { c: it.category, n: 0, left: 0, q: 0 };
    c.n++; if (!noteSolved(it)) c.left++; if (twinDue(it) || reviewDue(it)) c.q++;
    cats.set(it.category, c);
  }
  const list = [...cats.values()].sort((a, b) => b.left - a.left || b.n - a.n || a.c.localeCompare(b.c, 'ko'));
  $('note-types').innerHTML = list.map((x) => `<div class="nty-row">
      <button type="button" class="nty-main" data-nty="${esc(x.c)}"><b>${esc(x.c)}</b><span class="muted small">${x.left ? `해결 안 됨 <b class="nty-left">${x.left}</b> / ${x.n}` : `<span class="good">모두 해결 ✓</span> · ${x.n}개`}</span></button>
      ${x.q ? `<button type="button" class="link small nty-twin" data-nty-twin="${esc(x.c)}">비슷한 문제 ${x.q} ›</button>` : ''}</div>`).join('');
}
$('note-types').addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-nty-twin]'); if (t) { startTwins(t.dataset.ntyTwin); return; }
  const b = ev.target.closest('[data-nty]'); if (b) openGallery(b.dataset.nty);
});

// ---------------- 내 기록 ----------------
async function showRecord() {
  $('global-error').textContent = '';
  show('view-record');
  $('rec-summary').innerHTML = '<p class="muted">불러오는 중…</p>';
  $('rec-time').innerHTML = '';
  let rec;
  try {
    [rec, lastTime] = await Promise.all([api.getMyRecord(student.no, student.name, student.pin),
      api.getTimeStats(student.no, student.name, student.pin).catch(() => null)]);
  } catch (e) {
    if (isAuthError(e.message)) { authFailed(e.message); return; }
    $('rec-summary').innerHTML = ''; fail(e); return;
  }
  lastRec = rec;
  renderRecord();
  renderClassRec();
  api.getMyClassLog(student.no, student.name, student.pin).then((r) => { lastClass = r; renderClassRec(); }).catch(() => {});
}
// 성취도에 넣을 문제: '전체'(기본, 054 사용자: 안 풀면 0이라 도전해도 안 떨어짐) · '★4개까지' · '★3개까지'. 기기에 기억 (새 키: 예전 기본 ★3이 남지 않게)
const REC_LEVEL_KEY = 'math-quiz-rec-level2';
let lastRec = null, lastTime = null;
$('f-rec-level').value = ['3', '4'].includes(localStorage.getItem(REC_LEVEL_KEY)) ? localStorage.getItem(REC_LEVEL_KEY) : '5';
function recHardFrom() { return Number($('f-rec-level').value) + 1; }   // 이 별 개수부터 성취도에서 뺌 (전체면 6)
// 낸 문제지의 심화 중 아직 안 푼 문제 (054, 성취도에서 0)
function untriedOf(hardFrom, from = '') { return (lastRec?.untried || []).filter((u) => (u.difficulty || 2) < hardFrom && (!from || u.created_at >= from)); }
$('f-rec-level').addEventListener('change', (ev) => {
  localStorage.setItem(REC_LEVEL_KEY, ev.target.value);
  if (lastRec) renderRecord();
});
function renderRecord() {
  const rec = lastRec;
  renderTypes();
  const th = DEFAULT_THRESHOLD;
  const hardFrom = recHardFrom();   // 이 별 개수부터 고난도
  const items = rec.items || [];
  if (!items.length) {
    $('rec-summary').innerHTML = '<p>아직 푼 문제지가 없습니다. 문제지를 풀면 여기에 기록이 쌓입니다.</p>';
    return;
  }
  // 고난도(★5)는 정답률 · 더 공부할 유형에서 빼고 따로 한 줄로 보여 줌 (틀린 문제 목록에는 그대로 나옴)
  const isHard = (it) => (it.difficulty || 2) >= hardFrom;
  const hard = items.filter(isHard), base = items.filter((it) => !isHard(it));
  const cats = new Map();
  for (const it of items) {
    const c = cats.get(it.category) || { name: it.category, ok: 0, n: 0, wrong: [] };
    if (!isHard(it)) { c.n++; if (it.is_correct) c.ok++; addBin(c, it.difficulty, it.is_correct ? 1 : 0, 1); }
    if (!it.is_correct) c.wrong.push(it);
    cats.set(it.category, c);
  }
  const tot = {}, unt = untriedOf(hardFrom);
  for (const i of base) addBin(tot, i.difficulty, i.is_correct ? 1 : 0, 1);
  for (const u of unt) { const c = cats.get(u.category) || { name: u.category, ok: 0, n: 0, wrong: [] }; addBin(c, u.difficulty, 0, 0, 1); addBin(tot, u.difficulty, 0, 0, 1); cats.set(u.category, c); }
  const allCats = [...cats.values()].map((c) => ({ ...c, acc: c.b ? wAcc(c.b) : 0 }))
    .sort((a, b) => a.acc - b.acc || a.name.localeCompare(b.name, 'ko'));
  const list = allCats.filter((c) => c.b);
  const ok = base.filter((i) => i.is_correct).length;
  const weak = list.filter((c) => c.acc < th);
  const hardOk = hard.filter((i) => i.is_correct).length;

  // 한 줄에 3칸 (교사 대시보드 요약과 같은 모양)
  $('rec-summary').innerHTML = `
    <div class="kpi-strip rec-kpis">
      <div><span>성취도</span><b>${tot.b ? wAcc(tot.b) + '%' : '–'}</b><small>${ok} / ${base.length + unt.length} 문항</small></div>
      <div><span>푼 문제지</span><b>${new Set(items.filter((i) => i.stage !== 4).map((i) => i.set_title)).size}개</b><small>응시 ${rec.attempts.length}회</small></div>
      <div><span>더 공부할 유형</span><b class="${weak.length ? 'bad' : ''}">${weak.length}개</b><small>성취도 ${th}% 미만</small></div>
    </div>
    ${items.some((i) => i.stage > 1) ? '<p class="muted small rec-chal-note">심화 · 유형별 연습은 처음 낸 답만 성취도에 들어가요.</p>' : ''}
    ${tot.b ? accHowHtml(tot.b, hard.length && hardFrom <= 5 ? hardFrom : 0) : ''}
    ${hard.length ? `<p class="rec-hard"><span class="diff-pill pill">★${hardFrom}${hardFrom < 5 ? '~5' : ''}</span> 고난도 <b>${hardOk} / ${hard.length}</b> 맞음 <span class="muted">(성취도에서 제외)</span></p>` : ''}`;
}
// 성취도 계산 방법 (2026-12 사용자: '별 비율 3:5:2'만으로는 학생이 모름 → 내 숫자로 풀어서 보여 줌)
function accHowHtml(b, hardFrom) {
  const parts = wAccParts(b), all = wAcc(b), miss = parts.some((x) => x.miss);
  return `<details class="acc-how"><summary>내 성취도 ${all}%는 어떻게 계산해요?</summary>
    <p>성취도는 <b>어려운 문제까지 얼마나 해냈는지</b>예요. 난이도마다 따로 계산한 뒤 정해진 비율로 섞어요. 유형별 성취도도 같은 방법이에요.</p>
    <table class="acc-how-t"><tr><th>문제</th><th>맞힘</th><th>성취</th><th>반영</th></tr>
      ${parts.map((x) => `<tr><td>${ACC_NAMES[x.k]}</td><td>${x.ok} / ${x.d}${x.miss ? `<small class="muted"> (안 푼 ${x.miss})</small>` : ''}</td><td>${x.acc}%</td><td><b>${x.w}%</b></td></tr>`).join('')}</table>
    <p class="acc-how-f">${parts.map((x) => `${x.acc}% × ${x.w}%`).join(' + ')} → <b>${all}%</b></p>
    <p class="muted small">반영 비율은 <b>쉬운 문제 30 · 보통 문제 50 · 어려운 문제 20</b>이에요.
      ${miss ? '<b>아직 안 푼 심화 문제는 0점</b>으로 들어가요. 도전해서 맞히면 성취도가 오르고, 틀려도 내려가지 않아요. ' : '낸 문제지의 심화 문제를 안 풀면 0점으로 들어가요. 도전해서 맞히면 오르고, 틀려도 내려가지 않아요. '}
      내 문제지에 그 난이도 문제가 아예 없으면 그 칸은 빼고 나머지 비율로 나눠요(위 '반영'이 실제 비율).${hardFrom ? ` 지금은 위 상자에서 ★${hardFrom}${hardFrom < 5 ? '~5' : ''}를 빼 두었어요.` : ''}</p>
  </details>`;
}
// ---------------- 오답노트 (028, 사용자와 의논) ----------------
// 한 번이라도 틀린 문제를 누적(문제마다 한 줄). 버튼 두 개: [비슷한 문제 풀기](한 문제씩, 기회 1번) · [틀린 문제 모아 보기](유형 탭 + 카드 넘기기)
// 비슷한 문제를 틀리면 3일 뒤 원래 문제 복습(1번). 해결 = 비슷한 문제 맞힘 · 복습 맞힘 · 문제지를 다시 풀어 맞힘. 정답률 · 시간에는 안 넣음
let lastNote = null;
const todayStr = () => new Date(kstDay(Date.now()) * 864e5).toISOString().slice(0, 10);
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const noteSolved = (it) => it.twin_ok === true || it.review_ok === true || it.fixed;
const twinDue = (it) => it.has_twin && it.twin_ok == null && !it.fixed;
const reviewWait = (it) => it.twin_ok === false && it.review_ok == null && !it.fixed && !!it.review_from;
const reviewDue = (it) => reviewWait(it) && it.review_from <= todayStr();
const noteQueue = (cat = null) => (lastNote || []).filter((it) => (twinDue(it) || reviewDue(it)) && (!cat || it.category === cat))
  .sort((a, b) => reviewDue(b) - reviewDue(a) || a.category.localeCompare(b.category, 'ko') || a.wrong_at.localeCompare(b.wrong_at));
const whereOf = (it) => `${esc(it.set_title || '')}${it.label || it.pos != null ? ` · <b>${esc(it.label || String(it.pos + 1))}번</b>` : ''}`;
function noteChips(it) {
  const c = [];
  if (it.fixed) c.push('<span class="tw-chip ok">다시 풀어 맞힘</span>');
  if (it.twin_ok === true) c.push('<span class="tw-chip ok">해결 ✓</span>');
  if (it.review_ok === true) c.push('<span class="tw-chip ok">복습으로 해결 ✓</span>');
  if (it.review_ok === false) c.push('<span class="tw-chip no">복습 못 함</span>');
  if (reviewDue(it)) c.push('<span class="tw-chip due">복습 차례</span>');
  else if (reviewWait(it)) c.push(`<span class="tw-chip no">복습 ${md(it.review_from)}부터</span>`);
  if (twinDue(it)) c.push('<span class="tw-chip new">비슷한 문제 남음</span>');
  if (it.n_wrong > 1) c.push(`<span class="tw-chip bad">${it.n_wrong}번 틀림</span>`);
  return c.join(' ');
}
let focusNotes = [];   // 048: 수업 설명 때 쓴 내 필기 [[set_id, problem_id, data], …]
async function loadNote() {
  api.getMyFocusNotes(student.no, student.name, student.pin).then((x) => { focusNotes = x || []; }).catch(() => {});
  try { lastNote = (await api.getWrongNote(student.no, student.name, student.pin)).items || []; } catch { lastNote = null; }
  return lastNote;
}
function renderNote() {
  const items = lastNote;
  if (!items) { $('note-body').innerHTML = '<p class="muted">오답노트를 불러오지 못했어요.</p>'; return; }
  if (!items.length) { $('note-body').innerHTML = '<p class="muted">아직 틀린 문제가 없어요.</p>'; return; }
  const solved = items.filter(noteSolved).length, q = noteQueue(), rv = q.filter(reviewDue).length;
  const wait = items.filter((it) => reviewWait(it) && !reviewDue(it)).map((it) => it.review_from).sort();
  $('note-body').innerHTML = `
    <div class="note-stat"><span>${q.length ? `지금 풀 것 <b class="note-big">${q.length}</b>개` : '지금 풀 것 없음'}</span><span class="muted small">틀린 문제 ${items.length}개 중 ${solved}개 해결</span></div>
    <div class="note-btns">
      <button type="button" class="primary note-go" data-note="twin"${q.length ? '' : ' disabled'}>비슷한 문제 풀기${q.length ? ` <b class="note-n">${q.length}</b>` : ''}</button>
      <button type="button" class="soft note-go" data-note="all">틀린 문제 모아 보기</button>
    </div>
    ${rv ? `<p class="note-hint">복습 차례 <b>${rv}개</b> · 비슷한 문제를 틀린 지 3일이 지나 원래 문제를 다시 풀 수 있어요.</p>`
      : wait.length ? `<p class="muted small note-hint">복습 ${wait.length}개는 ${md(wait[0])}부터 풀 수 있어요.</p>`
      : q.length ? '' : '<p class="muted small note-hint">지금 풀 비슷한 문제가 없어요.</p>'}`;
}
$('note-body').addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-note]'); if (!b) return;
  if (b.dataset.note === 'twin') startTwins(); else openGallery();
});
// 오답노트 화면 (view-note): 비슷한 문제 풀기(mode 'twin') · 모아 보기(mode 'all')
let ns = null;
$('nt-back').addEventListener('click', () => showNotes());
function startTwins(cat = null, only = null) {
  const list = only ? [only] : noteQueue(cat);
  if (!list.length) { alert('지금 풀 비슷한 문제가 없어요.'); return; }
  ns = { mode: 'twin', list, i: 0, done: [] };
  show('view-note');
  $('nt-title').textContent = '비슷한 문제 풀기';
  const cats = [...new Set(list.map((it) => it.category))];
  if (cat || only || cats.length < 2) { ntShow(); return; }
  $('nt-sub').textContent = `풀 문제 ${list.length}개 · 문제마다 기회 1번`;
  $('nt-main').innerHTML = `<div class="card"><h2 style="margin-top:0">어떤 유형부터 풀까요?</h2><div class="nt-cats">
    <button type="button" class="primary nt-cat" data-cat="">전체 <b>${list.length}</b></button>
    ${cats.map((c) => `<button type="button" class="soft nt-cat" data-cat="${esc(c)}">${esc(c)} <b>${list.filter((it) => it.category === c).length}</b></button>`).join('')}</div></div>`;
}
async function ntShow() {
  const it = ns.list[ns.i], review = reviewDue(it);
  $('nt-sub').innerHTML = `<b>${ns.i + 1}</b> / ${ns.list.length} · 기회 1번 · 정답률엔 안 들어가요`;
  $('nt-main').innerHTML = '<div class="card"><p class="muted">불러오는 중…</p></div>';
  window.scrollTo(0, 0);
  let q;
  if (review) q = { id: it.problem_id, kind: it.kind, body: it.body, choices: it.choices, image_url: it.image_url };
  else {
    try {
      const st = await api.getTwin(student.no, student.name, student.pin, it.problem_id);
      if (st.status === 'done') { it.twin_ok = st.is_correct; ns.i++; return ns.i < ns.list.length ? ntShow() : ntEnd(); }
      q = st.twin;
    } catch (e) { $('nt-main').innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`; return; }
  }
  ns.q = q; ns.review = review; ns.t0 = Date.now();
  $('nt-main').innerHTML = `<div class="card paper nt-paper">
    <div class="nt-tag">${review ? '<span class="tw-chip due">복습 · 원래 문제</span>' : '<span class="tw-chip new">비슷한 문제</span>'} <span class="muted small">${esc(it.category)} · 원래 ${whereOf(it)}</span></div>
    <div class="nt-q">${problemHtml(q, '', null)}</div>
    ${review ? '<p class="muted small">3일 전 비슷한 문제를 틀렸던 원래 문제예요. 해설 없이 다시 풀어 보세요.</p>'
      : `<details class="nt-hint"><summary>막히면: 원래 문제와 해설 보기</summary>
        <div class="paper-text nt-orig">${paperBody(it.body)}</div>${imgHtml(it.image_url)}
        ${it.explanation ? `<div class="exp"><div class="exp-h">원래 문제 해설</div><div class="paper-text exp-body">${expHtml(it.explanation)}</div></div>` : ''}</details>`}
    <div class="nt-act"><button type="button" class="primary nt-submit">답 내기</button></div></div>`;
}
async function ntSubmit(btn) {
  const it = ns.list[ns.i], q = ns.q, box = $('nt-main');
  const given = q.kind === 'choice' ? (box.querySelector('.choice[aria-pressed="true"]')?.dataset.val || '') : (box.querySelector('.short-input')?.value || '').trim();
  if (!given) { alert(q.kind === 'choice' ? '답을 골라 주세요.' : '답을 입력해 주세요.'); return; }
  if (!confirm('기회는 한 번이에요. 이 답으로 낼까요?')) return;
  btn.disabled = true;
  const secs = Math.round((Date.now() - ns.t0) / 1000);
  let res;
  try {
    res = ns.review ? await api.submitReview(student.no, student.name, student.pin, it.problem_id, given, secs)
      : await api.submitTwin(student.no, student.name, student.pin, it.problem_id, given, secs);
  } catch (e) { alert(e.message); btn.disabled = false; return; }
  if (ns.review) { it.review_ok = !!res.is_correct; it.review_given = given; }
  else { it.twin_ok = !!res.is_correct; it.twin_given = given; if (!res.is_correct) { const d = new Date((kstDay(Date.now()) + RETRY_DAYS) * 864e5); it.review_from = d.toISOString().slice(0, 10); } }
  ns.done.push({ it, ok: !!res.is_correct, review: ns.review });
  box.querySelectorAll('.nt-q button, .nt-q input').forEach((x) => { x.disabled = true; });
  box.querySelector('.nt-hint')?.removeAttribute('open');
  const last = ns.i + 1 >= ns.list.length;
  box.querySelector('.nt-act').outerHTML = `<div class="tw-res ${res.is_correct ? 'ok' : 'no'}">${res.is_correct ? '맞혔어요! 해결 ✓'
      : ns.review ? '아쉬워요. 해설을 천천히 읽고 선생님께 물어봐요.' : `아쉬워요. ${md(it.review_from)}부터 원래 문제로 복습할 수 있어요.`}
      <div class="small">내 답 ${fmtAnswer(q, given)} / 정답 <b>${fmtAnswer(q, res.answer)}</b></div></div>
    ${res.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(res.explanation)}</div></div>` : ''}
    <div class="nt-act"><button type="button" class="primary nt-next">${last ? '끝 ▶' : '다음 문제 ▶'}</button></div>`;
}
function ntEnd() {
  const ok = ns.done.filter((d) => d.ok).length;
  $('nt-sub').textContent = '';
  $('nt-main').innerHTML = `<div class="card nt-end"><h2 style="margin-top:0">${ns.done.length}문제 중 <span class="good">${ok}개 해결 ✓</span></h2>
    <ul class="nt-end-list">${ns.done.map((d) => `<li><span>${d.review ? '복습 · ' : ''}${esc(d.it.category)} <span class="muted small">${whereOf(d.it)}</span></span>
      ${d.ok ? '<span class="tw-chip ok">해결 ✓</span>' : `<span class="tw-chip no">${d.review ? '복습 못 함' : `복습 ${md(d.it.review_from)}부터`}</span>`}</li>`).join('')}</ul>
    <div class="note-btns"><button type="button" class="soft" data-nt-end="all">틀린 문제 모아 보기</button><button type="button" class="primary" data-nt-end="rec">오답노트로</button></div></div>`;
}
// 모아 보기: 유형 탭 + 카드 한 장씩(◀ ▶ · 옆으로 밀기). 해결 안 된 것부터, 최근 것부터
function openGallery(cat = '', pid = null) {
  ns = { mode: 'all', cat, i: 0 };
  show('view-note');
  $('nt-title').textContent = '틀린 문제 모아 보기';
  galRender(pid);
}
function galList() {
  return (lastNote || []).filter((it) => !ns.cat || it.category === ns.cat)
    .sort((a, b) => noteSolved(a) - noteSolved(b) || b.wrong_at.localeCompare(a.wrong_at) || (a.pos ?? 0) - (b.pos ?? 0));
}
function galRender(pid = null) {
  const all = lastNote || [], list = galList();
  if (pid) ns.i = Math.max(0, list.findIndex((x) => x.problem_id === pid));
  ns.i = Math.min(ns.i, Math.max(0, list.length - 1));
  const cats = [...new Set(all.map((it) => it.category))].map((c) => [c, all.filter((it) => it.category === c)])
    .sort((x, y) => y[1].filter((it) => !noteSolved(it)).length - x[1].filter((it) => !noteSolved(it)).length || x[0].localeCompare(y[0], 'ko'));
  const tab = (c, xs, label) => `<button type="button" class="nt-tab" aria-pressed="${ns.cat === c}" data-tab="${esc(c)}">${esc(label)} <small>${xs.filter((it) => !noteSolved(it)).length}/${xs.length}</small></button>`;
  $('nt-sub').innerHTML = `유형 옆 숫자: 아직 해결 안 된 문제 / 틀린 문제`;
  const it = list[ns.i];
  $('nt-main').innerHTML = `<div class="nt-tabs">${tab('', all, '전체')}${cats.map(([c, xs]) => tab(c, xs, c)).join('')}</div>
    ${it ? `<div class="nt-nav"><button type="button" class="soft nt-prev"${ns.i ? '' : ' disabled'}>◀</button><span><b>${ns.i + 1}</b> / ${list.length}</span><button type="button" class="soft nt-nextc"${ns.i + 1 < list.length ? '' : ' disabled'}>▶</button></div>
    <div class="card paper nt-paper nt-card">
      <div class="nt-tag"><span class="muted small">${esc(it.category)} · ${whereOf(it)}</span></div>
      <div class="nt-chips">${noteChips(it)}</div>
      <div class="nt-q">${problemHtml({ id: it.problem_id, kind: it.kind, body: it.body, choices: it.choices, image_url: it.image_url }, '', it.given)}</div>
      <p class="nt-ans">내 답 ${fmtAnswer(it, it.given)} / 정답 <b>${fmtAnswer(it, it.answer)}</b></p>
      ${it.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(it.explanation)}</div></div>` : ''}
      ${focusNotes.some((x) => x[1] === it.problem_id) ? '<div class="my-work"><div class="exp-h">수업 때 내 필기</div><canvas class="fc-note"></canvas></div>' : ''}
      ${it.twin_ok != null ? `<div class="tw"><div class="tw-h">비슷한 문제 ${it.twin_ok ? '<span class="tw-chip ok">해결 ✓</span>' : '<span class="tw-chip no">못 맞힘</span>'}</div>
        <button type="button" class="soft small tw-view">비슷한 문제와 해설 보기</button></div>` : ''}
      ${twinDue(it) || reviewDue(it) ? `<div class="nt-act"><button type="button" class="primary nt-one">${reviewDue(it) ? '이 문제 복습하기' : '이 문제의 비슷한 문제 풀기'}</button></div>` : ''}
    </div>` : '<div class="card"><p class="muted">틀린 문제가 없어요.</p></div>'}`;
  $('nt-main').querySelectorAll('.nt-q button, .nt-q input').forEach((x) => { x.disabled = true; });
  const fc = $('nt-main').querySelector('canvas.fc-note');
  if (fc && it) drawWorkThumb(fc, focusNotes.find((x) => x[1] === it.problem_id)[2], fc.parentElement.clientWidth, 520);
}
$('nt-main').addEventListener('click', async (ev) => {
  const t = ev.target;
  const ch = t.closest('.choice');
  if (ch && !ch.disabled) { ch.closest('.q-choices').querySelectorAll('.choice').forEach((x) => x.setAttribute('aria-pressed', String(x === ch))); return; }
  if (t.closest('.nt-cat')) { const c = t.closest('.nt-cat').dataset.cat; if (c) ns.list = ns.list.filter((it) => it.category === c); ntShow(); return; }
  if (t.closest('.nt-submit')) { ntSubmit(t.closest('.nt-submit')); return; }
  if (t.closest('.nt-next')) { ns.i++; if (ns.i < ns.list.length) ntShow(); else ntEnd(); return; }
  const e = t.closest('[data-nt-end]');
  if (e) { if (e.dataset.ntEnd === 'all') openGallery(); else showNotes(); return; }
  const tb = t.closest('.nt-tab'); if (tb) { ns.cat = tb.dataset.tab; ns.i = 0; galRender(); return; }
  if (t.closest('.nt-prev')) { ns.i--; galRender(); return; }
  if (t.closest('.nt-nextc')) { ns.i++; galRender(); return; }
  if (t.closest('.nt-one')) { startTwins(null, galList()[ns.i]); return; }
  const tv = t.closest('.tw-view');
  if (tv) {
    const it = galList()[ns.i], box = tv.closest('.tw'); tv.disabled = true;
    try {
      const st = await api.getTwin(student.no, student.name, student.pin, it.problem_id);
      box.insertAdjacentHTML('beforeend', `<div class="nt-q">${problemHtml(st.twin, '', st.given)}</div>
        <p class="nt-ans">내 답 ${fmtAnswer(st.twin, st.given)} / 정답 <b>${fmtAnswer(st.twin, st.twin.answer)}</b></p>
        ${st.twin.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(st.twin.explanation)}</div></div>` : ''}`);
      box.querySelectorAll('.nt-q button, .nt-q input').forEach((x) => { x.disabled = true; });
      tv.remove();
    } catch (err) { alert(err.message); tv.disabled = false; }
  }
});
// 모아 보기 카드: 옆으로 밀어 넘기기
let swX = null, swY = null;
$('nt-main').addEventListener('touchstart', (e) => { if (ns?.mode !== 'all' || !e.target.closest('.nt-card')) { swX = null; return; } swX = e.touches[0].clientX; swY = e.touches[0].clientY; }, { passive: true });
$('nt-main').addEventListener('touchend', (e) => {
  if (swX == null) return;
  const dx = e.changedTouches[0].clientX - swX, dy = e.changedTouches[0].clientY - swY; swX = null;
  if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.7) return;
  const n = galList().length, i = ns.i + (dx < 0 ? 1 : -1);
  if (i >= 0 && i < n) { ns.i = i; galRender(); }
});
// ---------------- 유형별 연습 (037, 2026-12 사용자와 의논) ----------------
// 문제 은행의 '연습 문제'를 유형을 골라 한 문제씩. 횟수 제한 · 3일 기다림 없음, 낼 때마다 정답 · 해설.
// 안 푼 것(쉬운 것부터) → 마지막에 틀린 것 → 오래전에 푼 것 순. 걸음 · 속도 등급에 들어가고, 처음 낸 답은 성취도에도 들어감(056).
let lastPrac = null, ps = null;
const PR = { id: 0, subj: 1, cat: 2, diff: 3, n: 4, lastOk: 5, everOk: 6, at: 7, firstOk: 9, firstSec: 10, factor: 11 };
const pracHas = (c) => (lastPrac || []).some((x) => x[PR.cat] === c);
const stars = (n) => '★'.repeat(n);
async function showPractice(cat = null) {
  $('global-error').textContent = '';
  ps = null; cs = null;
  show('view-practice');
  $('pr-title').textContent = '유형별 연습';
  $('pr-sub').textContent = '유형을 고르면 한 문제씩 나와요 · 횟수 제한 없음 · 처음 낸 답이 성취도에 들어가요';
  if (lastPrac) renderPracList(cat); else $('pr-main').innerHTML = '<div class="card"><p class="muted">불러오는 중…</p></div>';
  try { lastPrac = await api.getPracticeList(student.no, student.name, student.pin); renderPracList(cat); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } $('pr-main').innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`; }
}
let pracSubj = null, pracUnit = null;   // 고른 과목 · 단원 (null = 과목 목록 · 단원 목록)
// 유형 하나의 기록: 문제 수 · 푼 문제 · 다시 풀 것 · 처음 답 정답률 · 맞힌 문제의 시간 지수(목표 등급, 5초 이하 찍은 답 빼고)
function pracStat(xs) {
  const c = { n: xs.length, tried: 0, wrong: 0, lo: 9, hi: 0, f: 0, fOk: 0, tSum: 0, tN: 0 };
  for (const x of xs) {
    if (x[PR.n]) c.tried++; if (x[PR.lastOk] === false) c.wrong++;
    c.lo = Math.min(c.lo, x[PR.diff]); c.hi = Math.max(c.hi, x[PR.diff]);
    if (x[PR.firstOk] != null) {
      c.f++;
      if (x[PR.firstOk]) {
        c.fOk++;
        const sec = x[PR.firstSec];
        if (sec > 5) { const t = blendTargets(timeEst(x[PR.diff], x[PR.factor]))[targetGrade - 1]; c.tSum += timeRatio(sec, t); c.tN++; }
      }
    }
  }
  c.acc = c.f ? Math.round((100 * c.fOk) / c.f) : null;
  c.tix = c.tN >= 2 ? c.tSum / c.tN : null;
  return c;
}
const pracStatLine = (c) => !c.f ? '' : `<span class="pr-first small">처음 낸 답 <b>${c.fOk}/${c.f}</b> 맞힘${c.f >= 3 ? ` (${c.acc}%)` : ''}${c.tix != null ? ` · 시간 <b class="${isSlow(c.tix) ? 'slow' : 'fast'}">${fmtX(c.tix)}</b> ${speedWord(c.tix)}` : ''}</span>`;
// 과목 → 단원 → 유형 (2026-12 사용자: 과목이 늘면 유형이 너무 길게 나열됨, 단원 문제집과 같은 순서로 좁혀 가기)
function pracTree(subj) {
  const units = new Map();
  for (const x of (lastPrac || []).filter((y) => y[PR.subj] === subj)) {
    const [u, i] = unitOf(subj, x[PR.cat]);
    const key = u || '';
    if (!units.has(key)) units.set(key, { unit: u, cats: new Map() });
    const cs = units.get(key).cats;
    if (!cs.has(x[PR.cat])) cs.set(x[PR.cat], { c: x[PR.cat], i, xs: [] });
    cs.get(x[PR.cat]).xs.push(x);
  }
  const order = (UNIT_TYPES[subj] || []).map((x) => x[0]);
  return [...units.values()].sort((a, b) => (order.indexOf(a.unit) + 1 || 99) - (order.indexOf(b.unit) + 1 || 99))
    .map((u) => ({ ...u, cats: [...u.cats.values()].sort((a, b) => a.i - b.i || a.c.localeCompare(b.c, 'ko')).map((c) => ({ ...pracStat(c.xs), c: c.c })) }));
}
function renderPracList(focus = null) {
  const all = lastPrac || [];
  if (!all.length) { $('pr-main').innerHTML = '<div class="card"><p class="muted">아직 연습 문제가 없어요. 선생님이 넣으면 여기에 보여요.</p></div>'; return; }
  const has = new Set(all.map((x) => x[PR.subj]));
  const subjects = [...SUBJECTS, ...[...has].filter((x) => !SUBJECTS.includes(x))];
  if (focus) { const x = all.find((y) => y[PR.cat] === focus); if (x) { pracSubj = x[PR.subj]; pracUnit = unitOf(pracSubj, focus)[0] || ''; } }
  if (pracSubj && !has.has(pracSubj)) pracSubj = null;
  const weak = new Set(lastRec?.items?.length ? typeData().list.filter((x) => ['개념', '보충', '연습'].includes(x.q)).map((x) => x.c) : []);
  const sum = (cats) => cats.reduce((a, c) => ({ n: a.n + c.n, tried: a.tried + c.tried, f: a.f + c.f, fOk: a.fOk + c.fOk, rec: a.rec + (weak.has(c.c) ? 1 : 0) }), { n: 0, tried: 0, f: 0, fOk: 0, rec: 0 });
  const bar = (t) => `<span class="pr-bar"><i style="width:${Math.round(100 * t.tried / t.n)}%"></i></span>`;
  const tree = pracSubj ? pracTree(pracSubj) : [];
  const flat = tree.length === 1 && !tree[0].unit;   // 단원을 정하지 않은 과목: 유형만
  let u = flat ? tree[0] : tree.find((x) => (x.unit || '') === pracUnit) || null;
  if (!u) pracUnit = null;
  $('pr-title').textContent = u && !flat ? u.unit : pracSubj || '유형별 연습';
  $('pr-back').textContent = u && !flat ? '‹ 단원 목록' : pracSubj ? '‹ 과목' : '처음 화면';
  $('pr-sub').textContent = '유형을 고르면 한 문제씩 나와요 · 횟수 제한 없음 · 처음 낸 답이 성취도에 들어가요';
  $('pr-sub').classList.toggle('hidden', !!pracSubj);
  if (!pracSubj) {   // 과목 고르기 (단원 문제집과 같게 4과목 늘 보임)
    $('pr-main').innerHTML = `<div class="card su-list">${subjects.map((sj) => {
      if (!has.has(sj)) return `<div class="su-row sj off"><span class="su-name"><b>${esc(sj)}</b><span class="small muted">준비 중</span></span></div>`;
      const tr = pracTree(sj), t = sum(tr.flatMap((x) => x.cats)), nu = tr.filter((x) => x.unit).length;
      return `<button type="button" class="su-row sj" data-pr-subj="${esc(sj)}">
        <span class="su-name"><b>${esc(sj)}</b><span class="small muted">${nu ? `단원 ${nu}개 · ` : ''}${t.n}문제 · 푼 문제 ${t.tried}${t.rec ? ` · <span class="su-rec">추천 유형 ${t.rec}개</span>` : ''}</span></span><span class="ser-ar">›</span></button>`;
    }).join('')}</div>`;
    return;
  }
  if (!u) {   // 단원 목록
    const order = (UNIT_TYPES[pracSubj] || []).map((x) => x[0]);
    const names = [...order, ...tree.map((x) => x.unit).filter((x) => !order.includes(x))];
    $('pr-main').innerHTML = `<div class="card su-list">${names.map((name) => {
      const x = tree.find((y) => y.unit === name);
      if (!x) return `<div class="su-row off"><span class="su-name"><b>${esc(name)}</b><span class="small muted">준비 중</span></span></div>`;
      const t = sum(x.cats);
      return `<button type="button" class="su-row pr-unit${t.rec ? ' has-rec' : ''}" data-pr-unit="${esc(x.unit || '')}">
        <span class="su-name"><b>${esc(x.unit)}</b><span class="small muted">유형 ${x.cats.length}개 · ${t.n}문제${t.rec ? ` · <span class="su-rec">추천 유형 ${t.rec}개</span>` : ''}</span>
          ${bar(t)}<span class="small muted">${t.tried < t.n ? `푼 문제 <b>${t.tried}</b> / ${t.n}` : '<span class="good">다 풀어 봤어요 ✓</span>'}${t.f ? ` · 처음 낸 답 ${t.fOk}/${t.f} 맞힘` : ''}</span></span><span class="ser-ar">›</span></button>`;
    }).join('')}</div>`;
    return;
  }
  // 추천 유형(지금 할 일의 개념부터 · 보충 · 속도 연습)을 맨 위로, 그 안과 나머지는 교육과정 순서 (2026-12 사용자 요청)
  const recs = u.cats.filter((c) => weak.has(c.c)), rest = u.cats.filter((c) => !weak.has(c.c));
  const head = (t) => `<div class="pr-group small">${t}</div>`;
  $('pr-main').innerHTML = `
    <div class="card pr-list">${recs.length ? head(`먼저 연습하면 좋은 유형 ${recs.length}개`) : ''}${[...recs, ...(recs.length && rest.length ? [null] : []), ...rest].map((c) => !c ? head('나머지 유형') : `
      <button type="button" class="pr-row${c.c === focus ? ' flash' : ''}" data-pr-cat="${esc(c.c)}">
        <span class="pr-name"><b>${esc(c.c)}</b>${weak.has(c.c) ? '<span class="pr-tag">추천</span>' : ''}<span class="muted small">${stars(c.lo)}${c.hi > c.lo ? ` ~ ${stars(c.hi)}` : ''} · ${c.n}문제</span></span>
        <span class="pr-bar"><i style="width:${Math.round(100 * c.tried / c.n)}%"></i></span>
        <span class="pr-stat small">${c.tried < c.n ? `푼 문제 <b>${c.tried}</b> / ${c.n}` : '<span class="good">다 풀어 봤어요 ✓</span>'}${c.wrong ? ` · <span class="pr-wrong">다시 풀 것 ${c.wrong}</span>` : ''}${pracStatLine(c)}</span>
        <span class="pr-go">${c.tried < c.n || c.wrong ? '풀기' : '또 풀기'} ›</span>
      </button>`).join('')}</div>
    ${u.cats.some((c) => c.f) ? `<p class="muted small ser-note">처음 낸 답만 세요(다시 푼 답은 안 셈). 시간은 맞힌 문제를 ${targetGrade}등급 목표 시간과 비교한 값이에요(내 기록에서 목표 등급을 바꿀 수 있어요).</p>` : ''}`;
  if (focus) $('pr-main').querySelector('.pr-row.flash')?.scrollIntoView({ block: 'center' });
}
const pracUp = () => {
  if (!pracSubj) return false;
  const tree = pracTree(pracSubj), flat = tree.length === 1 && !tree[0].unit;
  if (pracUnit != null && !flat) pracUnit = null; else { pracSubj = null; pracUnit = null; }
  renderPracList(); window.scrollTo(0, 0); return true;
};
// 다음 문제: 안 푼 것(쉬운 것부터) → 마지막에 틀린 것(오래된 것부터) → 맞힌 것 중 가장 오래전에 푼 것
function pracNext(cat, skip = null) {
  const xs = (lastPrac || []).filter((x) => x[PR.cat] === cat && x[PR.id] !== skip);
  const rank = (x) => (!x[PR.n] ? 0 : x[PR.lastOk] === false ? 1 : 2);
  xs.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a[PR.diff] - b[PR.diff] : String(a[PR.at]).localeCompare(String(b[PR.at]))));
  return xs[0] || (lastPrac || []).find((x) => x[PR.id] === skip) || null;
}
function startPractice(cat) {
  if (!pracHas(cat)) { showPractice(); return; }
  ps = { cat, done: 0, ok: 0, last: null }; cs = null;
  show('view-practice');
  $('pr-title').textContent = cat;
  $('pr-back').textContent = '‹ 유형 목록'; $('pr-sub').classList.remove('hidden');
  prShow();
}
// 그 문제를 보고 있는 동안만 시간을 셈 (화면을 내리면 멈춤)
const prTime = () => (ps?.t0 != null ? ps.acc + (Date.now() - ps.t0) : ps?.acc || 0);
document.addEventListener('visibilitychange', () => {
  if (!ps || ps.res || fx) return;
  if (document.hidden) { ps.acc = prTime(); ps.t0 = null; } else if (ps.t0 == null) ps.t0 = Date.now();
});
async function prShow() {
  const x = pracNext(ps.cat, ps.last);
  const xs = (lastPrac || []).filter((y) => y[PR.cat] === ps.cat), tried = xs.filter((y) => y[PR.n]).length;
  $('pr-sub').innerHTML = `푼 문제 <b>${tried}</b> / ${xs.length}${ps.done ? ` · 이번에 ${ps.done}문제 중 <b>${ps.ok}개</b> 맞힘` : ''}`;
  $('pr-main').innerHTML = '<div class="card"><p class="muted">불러오는 중…</p></div>';
  window.scrollTo(0, 0);
  let q;
  try { q = await api.getPracticeProblem(student.no, student.name, student.pin, x[PR.id]); }
  catch (e) { $('pr-main').innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`; return; }
  Object.assign(ps, { q, x, res: null, acc: 0, t0: document.hidden ? null : Date.now() });
  $('pr-main').innerHTML = `<div class="card paper nt-paper">
    <div class="nt-tag"><span class="tw-chip ${!x[PR.n] ? 'new' : x[PR.lastOk] === false ? 'due' : 'ok'}">${!x[PR.n] ? '새 문제' : x[PR.lastOk] === false ? '다시 풀기' : `${x[PR.n] + 1}번째 풀기`}</span> <span class="muted small">${esc(ps.cat)} · ${stars(x[PR.diff])}</span></div>
    <div class="nt-q">${problemHtml(q, '', null)}</div>
    <div class="nt-act"><button type="button" class="soft pr-list-btn">유형 목록</button><button type="button" class="primary pr-submit">답 내기</button></div></div>`;
}
async function prSubmit(btn) {
  const q = ps.q, box = $('pr-main');
  const given = q.kind === 'choice' ? (box.querySelector('.choice[aria-pressed="true"]')?.dataset.val || '') : (box.querySelector('.short-input')?.value || '').trim();
  if (!given) { alert(q.kind === 'choice' ? '답을 골라 주세요.' : '답을 입력해 주세요.'); return; }
  btn.disabled = true;
  const secs = Math.round(prTime() / 1000);
  let res;
  try { res = await api.submitPractice(student.no, student.name, student.pin, q.id, given, secs); }
  catch (e) { alert(e.message); btn.disabled = false; return; }
  ps.res = res; ps.t0 = null; ps.done++; if (res.is_correct) ps.ok++; ps.last = q.id;
  const tgt = blendTargets(timeEst(ps.x[PR.diff], ps.x[PR.factor]))[targetGrade - 1];
  const fmtSec = (v) => (v < 60 ? `${v}초` : `${Math.floor(v / 60)}분${v % 60 ? ` ${v % 60}초` : ''}`);
  const x = ps.x; x[PR.n]++; x[PR.lastOk] = !!res.is_correct; if (res.is_correct) x[PR.everOk] = true; x[PR.at] = new Date().toISOString();
  const xs = (lastPrac || []).filter((y) => y[PR.cat] === ps.cat);
  $('pr-sub').innerHTML = `푼 문제 <b>${xs.filter((y) => y[PR.n]).length}</b> / ${xs.length} · 이번에 ${ps.done}문제 중 <b>${ps.ok}개</b> 맞힘`;
  box.querySelectorAll('.nt-q button, .nt-q input').forEach((el) => { el.disabled = true; });
  box.querySelector('.nt-act').outerHTML = `<div class="tw-res ${res.is_correct ? 'ok' : 'no'}">${res.is_correct ? '맞혔어요!' : '아쉬워요. 해설을 읽고 다음에 다시 나오면 풀어 봐요.'}
      <div class="small">내 답 ${fmtAnswer(q, given)} / 정답 <b>${fmtAnswer(q, res.answer)}</b> · ${fmtSec(secs)}${tgt != null ? ` <span class="muted">(${targetGrade}등급 목표 ${fmtSec(tgt)}${res.is_correct && secs > 5 && secs <= tgt ? ' 안 ✓' : ''})</span>` : ''}</div></div>
    ${res.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(res.explanation)}</div></div>` : ''}
    <div class="nt-act"><button type="button" class="soft pr-list-btn">유형 목록</button><button type="button" class="primary pr-next">다음 문제 ▶</button></div>`;
}
$('pr-back').addEventListener('click', () => { if (cs) chalBack(); else if (ps) showPractice(ps.cat); else if (!pracUp()) showHome(); });
$('pr-main').addEventListener('click', (ev) => {
  const t = ev.target;
  const ch = t.closest('.choice');
  if (ch && !ch.disabled) { ch.closest('.q-choices').querySelectorAll('.choice').forEach((y) => y.setAttribute('aria-pressed', String(y === ch))); return; }
  const sj = t.closest('[data-pr-subj]'); if (sj) { pracSubj = sj.dataset.prSubj; pracUnit = null; renderPracList(); window.scrollTo(0, 0); return; }
  const pu = t.closest('[data-pr-unit]'); if (pu) { pracUnit = pu.dataset.prUnit; renderPracList(); window.scrollTo(0, 0); return; }
  const r = t.closest('[data-pr-cat]'); if (r) { startPractice(r.dataset.prCat); return; }
  if (t.closest('.pr-submit')) { prSubmit(t.closest('.pr-submit')); return; }
  if (t.closest('.pr-next')) { prShow(); return; }
  if (t.closest('.pr-list-btn')) showPractice(ps?.cat);
  if (t.closest('.ch-submit')) { chSubmit(t.closest('.ch-submit')); return; }
  if (t.closest('.ch-next')) { chShow(); return; }
  const sg = t.closest('[data-ch-stage]'); if (sg && cs) { chGoStage(Number(sg.dataset.chStage)); return; }
  const hb = t.closest('[data-ch-hint]');
  if (hb && cs?.q) { cs.hint = Number(hb.dataset.chHint); chHint(); return; }
  if (t.closest('.ch-back')) chalBack();
});
// ---------------- 심화 문제 (046, 2026-12 사용자: 다 푼 학생은 심화 · 못 푼 학생도 나중에) ----------------
// 문제지를 한 번 낸 학생만. 유형별 연습처럼 한 문제씩, 낼 때마다 정답 · 해설, 횟수 제한 없음. 점수 · 정답률엔 안 들어감(걸음 · 속도엔 들어감)
let cs = null;
const chTime = () => (cs?.t0 != null ? cs.acc + (Date.now() - cs.t0) : cs?.acc || 0);
document.addEventListener('visibilitychange', () => {
  if (!cs?.q || cs.res || fx) return;
  if (document.hidden) { cs.acc = chTime(); cs.t0 = null; } else if (cs.t0 == null) cs.t0 = Date.now();
});
async function startChallenge(setId, title, from = 'sets') {
  ps = null;
  cs = { setId, title, from, list: [], done: 0, ok: 0, last: null, stage: 0 };
  show('view-practice');
  $('pr-title').textContent = title;
  $('pr-back').textContent = '뒤로'; $('pr-sub').classList.remove('hidden');
  $('pr-sub').textContent = '';
  $('pr-main').innerHTML = '<div class="card"><p class="muted">불러오는 중…</p></div>';
  try { cs.list = await api.getChallenges(setId, student.no, student.name, student.pin); }
  catch (e) { if (isAuthError(e.message)) { authFailed(e.message); return; } $('pr-main').innerHTML = `<div class="card"><p class="error">${esc(e.message)}</p></div>`; return; }
  if (!cs.list.length) { $('pr-main').innerHTML = '<div class="card"><p class="muted">이 문제지에는 심화 문제가 없어요.</p></div>'; return; }
  chShow();
}
function chalBack() { const from = cs?.from; cs = null; if (from === 'result') show('view-result'); else backToList(); }
// 053 단계: 한 걸음(학습지, 낸 뒤라 늘 끝) → 두 걸음(stage 2) → 세 걸음(stage 3). 다음 단계는 앞 단계 문제에 모두 답을 내면 열림(맞고 틀림 상관없이)
const STEP_NAMES = ['', '한 걸음', '두 걸음', '세 걸음'];
function stairsHtml(at, open = at) {
  return `<span class="stairs" aria-label="${STEP_NAMES[at]}">${[1, 2, 3].map((k) => `<i class="${k < at ? 'done' : k === at ? 'cur' : k <= open ? 'open' : ''}"></i>`).join('')}</span>`;
}
const chOf = (st) => cs.list.filter((x) => (x.stage || 2) === st);
const chStages = () => [2, 3].filter((st) => chOf(st).length);
const chAllTried = (st) => chOf(st).every((x) => x.n > 0);
const chOpen = (st) => st <= 2 || !chOf(2).length || chAllTried(2);
// 처음 단계: 열린 단계 중 아직 안 푼 문제가 있는 가장 앞 단계 → 없으면 못 맞힌 문제가 있는 단계 → 마지막 열린 단계
function chStartStage() {
  const open = chStages().filter(chOpen);
  return open.find((st) => chOf(st).some((x) => !x.n)) || open.find((st) => chOf(st).some((x) => !x.ever_ok)) || open[open.length - 1] || 2;
}
// 다음 문제: 그 단계에서 아직 못 맞힌 것(안 푼 것 → 틀린 것) → 맞힌 것 중 오래 안 푼 것. 방금 푼 것은 하나뿐일 때만 다시
function chPick() {
  const rank = (x) => (!x.n ? 0 : !x.ever_ok ? 1 : 2);
  const pool = chOf(cs.stage), xs = pool.filter((x) => x.id !== cs.last);
  return [...xs].sort((a, b) => rank(a) - rank(b) || (a.difficulty || 2) - (b.difficulty || 2))[0] || pool[0] || cs.list[0];
}
function chSub() {
  const sts = chStages(), open = Math.max(...sts.filter(chOpen));
  const tabs = sts.map((st) => {
    const xs = chOf(st), tried = xs.filter((x) => x.n).length, ok = xs.filter((x) => x.ever_ok).length;
    const on = chOpen(st);
    return `<button type="button" class="ch-step${st === cs.stage ? ' on' : ''}" data-ch-stage="${st}"${on ? '' : ' disabled'}>
      <b>${STEP_NAMES[st]}</b><small>${on ? `${tried}/${xs.length} 풀어 봄${ok ? ` · ${ok} 맞힘` : ''}` : `${STEP_NAMES[st - 1]}을 다 풀면 열려요`}</small></button>`;
  }).join('');
  $('pr-sub').innerHTML = `<div class="ch-steps">${stairsHtml(cs.stage, open)}${tabs}</div>
    <div class="muted small">처음 낸 답이 정답률 · 풀이 시간에 들어가요${cs.done ? ` · 이번에 ${cs.done}문제 풀어 봄` : ''}</div>`;
}
function chGoStage(st) { if (!chOpen(st) || !chOf(st).length) return; cs.stage = st; cs.last = null; chShow(); }
$('pr-sub').addEventListener('click', (ev) => { const b = ev.target.closest('[data-ch-stage]'); if (b && cs && !b.disabled) chGoStage(Number(b.dataset.chStage)); });
function chShow() {
  if (!cs.stage || !chOpen(cs.stage)) cs.stage = chStartStage();
  const q = chPick();
  Object.assign(cs, { q, res: null, acc: 0, hint: 0, t0: document.hidden ? null : Date.now() });
  chSub();
  window.scrollTo(0, 0);
  $('pr-main').innerHTML = `<div class="card paper nt-paper">
    <div class="nt-tag"><span class="tw-chip ${!q.n ? 'new' : !q.ever_ok ? 'due' : 'ok'}">${!q.n ? '새 문제' : !q.ever_ok ? '다시 도전' : '맞힌 문제'}</span> <span class="muted small">${esc(q.category)} · ${stars(q.difficulty || 2)}</span></div>
    <div class="nt-q">${problemHtml(q, '', null)}</div>
    <div id="ch-hint" class="cl-hint"></div>
    <div class="nt-act"><button type="button" class="soft ch-back">그만하기</button><button type="button" class="primary ch-submit">답 내기</button></div></div>`;
  chHint();
}
function chHint() {
  const box = $('ch-hint'), q = cs.q; if (!box) return;
  const hs = Array.isArray(q.hints) ? q.hints.filter((h) => String(h || '').trim()) : [];
  const n = Math.min(cs.hint, hs.length);
  box.innerHTML = cs.res || !hs.length ? '' : hs.slice(0, n).map((h, k) => `<div class="hint-card"><div class="hint-h">힌트 ${k + 1}${k === 0 ? ' · 쓸 개념' : ' · 첫 줄'}</div><div class="paper-text">${expHtml(h)}</div></div>`).join('')
    + (n < hs.length ? `<button type="button" class="hint-btn soft" data-ch-hint="${n + 1}">${n ? '힌트 하나 더 보기' : '막혔어요 · 힌트 보기'} (${n + 1}/${hs.length})</button>` : '');
}
async function chSubmit(btn) {
  const q = cs.q, box = $('pr-main');
  const given = q.kind === 'choice' ? (box.querySelector('.choice[aria-pressed="true"]')?.dataset.val || '') : (box.querySelector('.short-input')?.value || '').trim();
  if (!given) { alert(q.kind === 'choice' ? '답을 골라 주세요.' : '답을 입력해 주세요.'); return; }
  btn.disabled = true;
  const secs = Math.round(chTime() / 1000);
  let res;
  try { res = await api.submitChallenge(cs.setId, q.id, student.no, student.name, student.pin, given, secs); }
  catch (e) { alert(e.message); btn.disabled = false; return; }
  cs.res = res; cs.t0 = null; cs.done++; if (res.is_correct) cs.ok++; cs.last = q.id;
  q.n++; q.last_ok = !!res.is_correct; if (res.is_correct) q.ever_ok = true;
  chSub(); chHint();
  box.querySelectorAll('.nt-q button, .nt-q input').forEach((el) => { el.disabled = true; });
  const pool = chOf(cs.stage), more = pool.length > 1;
  // 이번 답으로 이 단계를 다 풀었으면: 다음 단계 열림 안내(처음 답이 절반도 안 맞으면 해설 다시 보기를 먼저 권함)
  if (q.n === 1) q.first_ok = !!res.is_correct;
  const justDone = q.n === 1 && chAllTried(cs.stage);
  const next = justDone && cs.stage === 2 && chOf(3).length ? 3 : 0;
  const firstOk = pool.filter((x) => x.first_ok).length;
  const stepMsg = !justDone ? '' : `<div class="ch-done"><b>${STEP_NAMES[cs.stage]} 끝! 걸음 +5</b>${next
    ? `<div class="small">${firstOk * 2 < pool.length ? `처음에 맞힌 문제가 ${firstOk}/${pool.length}개예요. 틀린 문제를 한 번 더 풀어 보고 가도 좋아요. ` : ''}세 걸음이 열렸어요.</div>
       <button type="button" class="primary" data-ch-stage="3">세 걸음 ›</button>` : cs.stage === 3 ? '<div class="small">마지막 계단까지 올라왔어요!</div>' : ''}</div>`;
  box.querySelector('.nt-act').outerHTML = `<div class="tw-res ${res.is_correct ? 'ok' : 'no'}">${res.is_correct ? '맞혔어요! 심화 문제도 해냈어요.' : '아쉬워요. 해설을 읽고 나중에 다시 도전해 봐요.'}
      <div class="small">내 답 ${fmtAnswer(q, given)} / 정답 <b>${fmtAnswer(q, res.answer)}</b> · ${secs < 60 ? `${secs}초` : `${Math.floor(secs / 60)}분 ${secs % 60}초`}</div></div>${stepMsg}
    ${res.explanation ? `<div class="exp"><div class="exp-h">해설</div><div class="paper-text exp-body">${expHtml(res.explanation)}</div></div>` : ''}
    <div class="nt-act"><button type="button" class="soft ch-back">그만하기</button>${more ? '<button type="button" class="primary ch-next">다음 문제 ▶</button>' : ''}</div>`;
}
$('result-chal').addEventListener('click', (e) => { const b = e.target.closest('[data-chal-go]'); if (b) startChallenge(b.dataset.chalGo, current.set.title, 'result'); });
// 풀이 시간: 목표 등급(9등급제) 기준 시간과 비교. 기준 시간 = 문제마다 고정된 예상 시간(★ 기본표 × time_factor, 038)
// 학생 기록으로 움직이지 않음. null 이면 '맞히기만 하면 달성'
const TARGET_KEY = 'math-quiz-target-grade', PERIOD_KEY = 'math-quiz-time-period';
let targetGrade = Number(localStorage.getItem(TARGET_KEY)) || DEFAULT_TARGET_GRADE;
let timePeriod = localStorage.getItem(PERIOD_KEY) || 'all';
const PERIODS = { all: ['전체', 0], month: ['최근 한 달', 30], week: ['최근 1주', 7] };
const fmtX = (v) => `×${v.toFixed(1)}`;
const isSlow = (v) => v >= 1.05;   // 보이는 값(소수 첫째 자리)이 ×1.1 이상일 때만 '느림'
// ×지수를 쉬운 말로 (사용자 요청: 학생이 숫자만 보고는 뜻을 모를 수 있음)
const speedWord = (v) => (!isSlow(v) ? '목표 달성' : v < 1.35 ? '조금 느림' : v < 2 ? '느림' : '많이 느림');
const QUAD = { 개념: ['개념 부족', 'q-bad'], 연습: ['연습 필요', 'q-slow'], 실수: ['실수 주의', 'q-miss'], 완성: ['완성', 'q-good'] };
const QUAD_ORDER = ['개념', '연습', '실수', '완성'];
const idxOf = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
// 시간 계산 (내 기록 카드와 목록 위 알림이 같이 씀)
// period 'all': 변화 = 가장 최근 문제지 vs 그 전 / 'month' · 'week': 그 기간 vs 그 전
function timeModel(rows, grade, period = 'all') {
  rows = rows.filter((r) => r.src !== 'practice');   // 연습(037)은 문제지 비교에서 뺌 (속도 등급에는 들어감)
  const gi = grade - 1;
  const enough = (r) => Array.isArray(r.targets) || (r.n_all ?? 0) >= TIME_MIN_TAKERS;   // 035부터 예상 시간이 있어 늘 비교
  const tgt = (r) => (r.targets || [])[gi] ?? null;
  const ratioOf = (r) => (!r.fast && !r.guess && r.my_ok && enough(r) ? timeRatio(r.my_sec, tgt(r)) : null);
  const valid = rows.filter((r) => !r.fast);
  const days = PERIODS[period]?.[1] || 0, from = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
  const cur = days ? valid.filter((r) => r.at >= from) : valid, before = days ? valid.filter((r) => r.at < from) : [];
  const ix = (list) => list.filter((r) => ratioOf(r) != null);
  const idxRows = ix(cur);
  const all = idxOf(idxRows.map(ratioOf)), prevAll = days ? idxOf(ix(before).map(ratioOf)) : null;
  const cats = new Map();
  for (const r of cur) { const c = r.category || '기타'; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(r); }
  const types = [...cats.entries()].map(([c, list]) => {
    const acc = Math.round(100 * list.filter((r) => r.my_ok).length / list.length);
    const ixs = ix(list);
    const idx = ixs.length >= (days ? 1 : 2) ? idxOf(ixs.map(ratioOf)) : null;   // 기간을 고르면 1문항부터
    const q = idx == null ? null : acc >= DEFAULT_THRESHOLD ? (isSlow(idx) ? '연습' : '완성') : (isSlow(idx) ? '개념' : '실수');
    let prev = null, now = null, key = '';
    if (days) {
      const p = ix(before.filter((r) => (r.category || '기타') === c));
      if (p.length && idx != null) { prev = idxOf(p.map(ratioOf)); now = idx; }
    } else {
      const bySet = new Map();
      for (const r of ixs) { if (!bySet.has(r.set_id)) bySet.set(r.set_id, { id: r.set_id, at: r.at, v: [] }); bySet.get(r.set_id).v.push(ratioOf(r)); }
      const ss = [...bySet.values()].sort((a, b) => a.at.localeCompare(b.at));
      if (ss.length >= 2) { now = idxOf(ss.at(-1).v); prev = idxOf(ss.slice(0, -1).flatMap((s) => s.v)); key = ss.at(-1).id; }
    }
    return { c, acc, n: list.length, ixN: ixs.length, idx, q, prev, now, key };
  }).sort((a, b) => (a.q ? QUAD_ORDER.indexOf(a.q) : 9) - (b.q ? QUAD_ORDER.indexOf(b.q) : 9) || (b.idx ?? 0) - (a.idx ?? 0));
  return { enough, tgt, ratioOf, idxRows, all, prevAll, reach: idxRows.filter((r) => !isSlow(ratioOf(r))).length, types, cur };
}
// 시간 변화 표시 (사용자와 의논: ▼▲ 화살표는 헷갈림 → 빨라지면 반짝이 + 초록 알약, 느려지면 오르막 선 + 베이지 알약으로 응원)
const ICON_SPARK = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1.5c.7 5.4 2.9 8.4 9.5 10.5-6.6 2.1-8.8 5.1-9.5 10.5-.7-5.4-2.9-8.4-9.5-10.5 6.6-2.1 8.8-5.1 9.5-10.5z"/></svg>';
const ICON_CLIMB = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>';
const TREND_UP = `<span class="trend-pill up">${ICON_SPARK}빨라졌어요!</span>`;
const TREND_DOWN = `<span class="trend-pill down">${ICON_CLIMB}다음엔 더 빠르게!</span>`;
const trendHtml = (prev, now, label) => {
  const d = now - prev;
  return `<span class="tg-trend">${label} ${fmtX(prev)} → ${fmtX(now)} ${Math.abs(d) < 0.05 ? '<span class="muted">그대로</span>' : d < 0 ? TREND_UP : TREND_DOWN}</span>`;
};
// 내 기록 '유형별' 카드 (사용자 요청: 정답률 · 풀이 시간을 한 카드로)
// 정답률 = 문제지마다 가장 최근 응시(★ 고난도 빼기, '더 공부할 유형'과 같음), 시간 = 처음 푼 기록의 목표 등급 지수
// 기간 상자는 둘 다에 적용(정답률은 그 기간에 마지막으로 푼 문제지만)
// 유형별 정답률 × 시간 진단 (내 기록 '유형별' 카드와 처음 화면 '오늘 할 일'이 같이 씀)
function typeData() {
  const rows = lastTime ? lastTime.filter((r) => r.src !== 'practice') : lastTime, items = lastRec?.items || [];
  const th = DEFAULT_THRESHOLD, g = targetGrade, P = timePeriod, plabel = PERIODS[P][0];
  const hardFrom = recHardFrom();
  const days = PERIODS[P][1], from = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
  const accMap = new Map();
  for (const it of items) {
    if ((it.difficulty || 2) >= hardFrom || (from && it.created_at < from)) continue;
    const c = accMap.get(it.category) || { ok: 0, n: 0 }; c.n++; if (it.is_correct) c.ok++; addBin(c, it.difficulty, it.is_correct ? 1 : 0, 1); accMap.set(it.category, c);
  }
  for (const u of untriedOf(hardFrom, from)) { const c = accMap.get(u.category) || { ok: 0, n: 0 }; addBin(c, u.difficulty, 0, 0, 1); accMap.set(u.category, c); }
  const m = rows?.length ? timeModel(rows, g, P) : null;
  const tMap = new Map((m?.types || []).map((t) => [t.c, t]));
  // 유형 목록: 정답률이 있는 유형 + 시간만 있는 유형(★ 고난도만 푼 경우 등)
  const names = [...new Set([...accMap.keys(), ...tMap.keys()])];
  const list = names.map((c) => {
    const a = accMap.get(c), t = tMap.get(c), acc = a ? wAcc(a.b) : null, idx = t?.idx ?? null;
    const q = acc == null ? null : idx == null ? (acc < th ? '보충' : null) : acc >= th ? (isSlow(idx) ? '연습' : '완성') : (isSlow(idx) ? '개념' : '실수');
    return { c, a, acc, t, idx, q };
  }).sort((x, y) => ((x.q === '보충' ? 0.5 : x.q ? QUAD_ORDER.indexOf(x.q) : 9) - (y.q === '보충' ? 0.5 : y.q ? QUAD_ORDER.indexOf(y.q) : 9)) || (x.acc ?? 101) - (y.acc ?? 101) || x.c.localeCompare(y.c, 'ko'));
  return { rows, items, th, g, P, plabel, hardFrom, days, from, m, tMap, list };
}
function renderTypes() {
  const { rows, th, g, P, plabel, days, from, m, list } = typeData();
  const head = `<div class="tg-head">
    <label class="sel-box"><span>기간</span><select id="f-time-period">${Object.entries(PERIODS).map(([k, [t]]) => `<option value="${k}"${k === P ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    ${rows ? `<label class="sel-box"><span>목표 등급 (시간)</span><select id="f-target-grade">${[1, 2, 3, 4, 5, 6, 7, 8].map((k) => `<option value="${k}"${k === g ? ' selected' : ''}>${k}등급</option>`).join('')}</select></label>` : ''}</div>`;
  const allCls = m?.all == null ? '' : isSlow(m.all) ? 'slow' : 'fast';
  const sum = !m ? '' : m.idxRows.length ? `
    <div class="kpi-strip rec-kpis time-kpis">
      <div><span>내 시간 (1문제)</span><b>${fmtSec(Math.round(idxOf(m.idxRows.map((r) => r.my_sec))))}</b><small>맞힌 ${m.idxRows.length}문항 평균</small></div>
      <div><span>목표 달성</span><b>${m.reach} / ${m.idxRows.length}</b><small>${g}등급 시간 안</small></div>
      <div><span>목표보다</span><b class="${allCls}">${fmtX(m.all)}</b><small>${m.prevAll != null ? `${speedWord(m.all)} · 그 전 ${fmtX(m.prevAll)}${m.all < m.prevAll - 0.05 ? ` <span class="trend-ic up" title="빨라졌어요">${ICON_SPARK}</span>` : m.all > m.prevAll + 0.05 ? ` <span class="trend-ic down" title="다음엔 더 빠르게">${ICON_CLIMB}</span>` : ''}` : speedWord(m.all)}</small></div>
    </div>` : `<p class="muted small">${P === 'all' ? '' : `${plabel} 동안 `}시간을 비교할 문제가 아직 없어요. (내가 맞힌 문제부터 비교해요)</p>`;
  const tlabel = P === 'all' ? '지난번' : '그 전';
  const chip = (q) => (q === '보충' ? '<span class="tg-q q-bad">보충</span>' : q ? `<span class="tg-q ${QUAD[q][1]}">${QUAD[q][0]}</span>` : '');
  const types = list.length ? `<div class="tg-types">
    ${list.map((x) => `<div class="tg-row" data-type="${esc(x.c)}">
      <div class="tg-top"><b class="tg-name">${esc(x.c)}</b>${chip(x.q)}</div>
      <div class="tg-mid">
        ${x.acc == null ? '<span class="muted small tg-none">성취도: ★ 고난도 문제만 풀었어요</span>'
          : `<span class="tg-bar acc"><i style="width:${x.acc}%" class="${x.acc < th ? 'low' : ''}"></i><em class="th" style="left:${th}%"></em></span><span class="tg-acc${x.acc < th ? ' bad' : ''}"><b>${x.acc}%</b> <small class="muted">${x.a.ok}/${x.a.n + x.a.b.reduce((t, e) => t + e[2], 0)}</small></span>`}
        ${!rows ? '' : x.idx == null ? `<span class="tg-x none" title="시간을 비교할 문항이 부족해요">시간 –</span>` : `<b class="tg-x ${isSlow(x.idx) ? 'slow' : 'fast'}" title="${g}등급 학생보다 ${x.idx.toFixed(1)}배 걸림">${fmtX(x.idx)}<small>${speedWord(x.idx)}</small></b>`}
      </div>
      ${x.t?.prev != null ? trendHtml(x.t.prev, x.t.now, tlabel) : ''}
    </div>`).join('')}
  </div>` : `<p class="muted small">${P === 'all' ? '아직 푼 문제지가 없어요.' : `${plabel} 동안 푼 문제지가 없어요.`}</p>`;
  const legend = `<details class="time-foot-d"><summary class="muted small">ⓘ 보는 법</summary><p class="muted small time-foot">막대: 성취도(점선 ${th}%) · <b>×1.4</b>: ${g}등급 학생보다 1.4배 걸림(맞힌 문제, ×1.0 = 목표).<br>
    연습 필요 → 시간 재며 다시 풀기 · 실수 주의 → 검토 습관 · 개념 부족 → 개념부터 · 변화: ${P === 'all' ? '가장 최근 문제지 vs 그 전' : `${plabel} vs 그 전`}</p></details>`;
  // 문제지별 풀이 시간 (접어 둠)
  let detail = '';
  if (m && rows.length) {
    const sets = new Map(), curIds = new Set(m.cur.map((r) => r.set_id));
    for (const r of rows) {
      if (days && !curIds.has(r.set_id) && r.at < from) continue;
      const k = r.set_id || r.set_title; if (!sets.has(k)) sets.set(k, { title: r.set_title, at: r.at, fast: r.fast, list: [] }); sets.get(k).list.push(r);
    }
    const est = () => '';   // 038부터 모든 문제가 같은 고정 기준
    const cell = (t, r) => (t == null ? `<td class="small">맞히면 달성${est(r)}</td>` : `<td>${fmtSec(t)}${est(r)}</td>`);
    detail = `<details class="time-all"><summary>문제지별 풀이 시간 <span class="muted small">${sets.size}개</span></summary>
    ${[...sets.values()].map((s, si) => `
    <details class="time-set"${si === 0 ? ' open' : ''}>
      <summary>${esc(s.title || '문제지')} <span class="muted small">${(d => `${d.getMonth() + 1}/${d.getDate()}`)(new Date(s.at))}</span></summary>
      ${s.fast ? '<p class="muted small time-note">문제를 너무 빨리 지나가고(모두 10초 이하) 많이 틀려서 답만 입력한 것으로 보고 비교에서 뺐어요.</p>' : ''}
      <table class="time-tbl"><thead><tr><th>번호</th><th>내 시간</th><th>목표(${g}등급)</th><th>1등급</th></tr></thead><tbody>
      ${s.list.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((r, i) => {
        const v = m.ratioOf(r);
        const mine = `<td><b>${fmtSec(r.my_sec)}</b>${v == null ? '' : !isSlow(v) ? '<small class="fast">달성</small>' : `<small class="slow">${fmtX(v)}</small>`}</td>`;
        const rest = s.fast ? '<td colspan="2" class="muted small">비교 안 함</td>'
          : !m.enough(r) ? `<td colspan="2" class="muted small">자료 부족 (푼 학생 ${r.n_all ?? 0}명 · ${TIME_MIN_TAKERS}명부터)</td>`
          : r.guess ? '<td colspan="2" class="muted small">5초 이하라 찍은 것으로 봐서 비교 안 함</td>'
          : cell(m.tgt(r), r) + cell((r.targets || [])[0] ?? null, r);
        return `<tr><td>${esc(r.label || String(i + 1))}${r.my_ok ? '' : ' <span class="bad small">✗</span>'}</td>${mine}${rest}</tr>`;
      }).join('')}
      </tbody></table>
    </details>`).join('')}
    <p class="muted small time-foot">목표 시간: 문제마다 정해 둔 <b>등급별 기준 시간</b>이에요(난이도 ★와 문제 길이로 정함, 수능 응시생 기준 예상). 다른 학생 기록에 따라 바뀌지 않아서, 내가 빨라지면 그만큼 등급이 올라가요. '맞히면 달성'은 그 등급은 맞히기만 하면 된다는 뜻. 찍은 것 같은 답(5초 이하, 객관식은 다른 학생도 빨리 맞힌 문제만 인정)과 모두 10초 이하로 넘기고 많이 틀린 응시는 뺍니다. ✗는 내가 틀린 문제.</p>
    </details>`;
  }
  $('rec-time').innerHTML = head + sum + types + legend + detail;
}
$('rec-time').addEventListener('change', (ev) => {
  if (ev.target.id === 'f-target-grade') { targetGrade = Number(ev.target.value); localStorage.setItem(TARGET_KEY, String(targetGrade)); }
  else if (ev.target.id === 'f-time-period') { timePeriod = ev.target.value; localStorage.setItem(PERIOD_KEY, timePeriod); }
  else return;
  renderTypes();
});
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
    if (keptPin()) keepPin(newPin);
    $('dlg-pin').close();
    $('pin-done').classList.remove('hidden');
    setTimeout(() => $('pin-done').classList.add('hidden'), 4000);
  } catch (e) { err(e.message); }
  finally { $('cp-ok').disabled = false; }
});

// 내 기록 처음 볼 때 한 번만 '보는 법' 안내 ([알겠어요]를 누르면 다시 안 뜸)
const REC_GUIDE_KEY = 'math-quiz-rec-guide-off';
$('rec-guide').classList.toggle('hidden', localStorage.getItem(REC_GUIDE_KEY) === '1');
$('rec-guide-ok').addEventListener('click', () => { localStorage.setItem(REC_GUIDE_KEY, '1'); $('rec-guide').classList.add('hidden'); });
$('btn-result-record').addEventListener('click', showRecord);
$('btn-record-back').addEventListener('click', () => showHome());

// 휴대폰 뒤로 버튼: 앞 화면으로 (처음 화면 · 로그인에서는 '종료할까요?')
setupBack(() => {
  const cur = VIEWS.find((v) => !$(v).classList.contains('hidden'));
  if (!student || cur === 'view-home' || cur === 'view-login') return false;
  if (cur === 'view-focus') return true;   // 선생님 설명 중: 뒤로 버튼으로 못 나감 (설명이 끝나면 저절로)
  if (cur === 'view-class') { $('cl-list').click(); return true; }
  if (cur === 'view-wait') { $('wt-list').click(); return true; }   // 푸는 중: '목록으로 나갈까요?' 확인
  if (cur === 'view-task') { $('tk-back').click(); return true; }
  if (cur === 'view-note') { showNotes(); return true; }
  if (cur === 'view-practice' && cs) { chalBack(); return true; }
  if (cur === 'view-practice' && ps) { showPractice(ps.cat); return true; }
  if (cur === 'view-practice' && pracUp()) return true;
  if (cur === 'view-result') { backToList(); return true; }
  if (cur === 'view-series' && serUp()) return true;
  showHome();
  return true;
});

// ---------------- 시작 ----------------
$('demo-banner').classList.toggle('hidden', !isDemo);
if (demoByUrl) $('demo-banner').innerHTML = '<b>데모</b> · 가짜 학생 데이터예요 (실제 기록과 섞이지 않음). 학번 10101~10312 · 이름 · 비밀번호 3847 <a href="?demo=0">데모 끝내기</a>';
let saved = null;
try { saved = JSON.parse(localStorage.getItem(STUDENT_KEY)); } catch { saved = null; }
const savedPin = sessionStorage.getItem(PIN_KEY) || keptPin();
if (saved?.no && saved?.name && savedPin) {
  student = { ...saved, pin: savedPin };
  setWho();
  showHome();
  // 052: 저장된 로그인으로 바로 들어와도 동의 안 했으면 물어봄
  ensureConsent(student.no, student.name, student.pin).then((ok) => { if (!ok) { logout(); $('login-error').textContent = NO_CONSENT; } });
} else {
  if (saved) { $('in-no').value = saved.no || ''; $('in-name').value = saved.name || ''; }
  setWho();
  show('view-login');
}

// 060: 옛 파일 막기 (2026-12 사용자 폰이 고친 뒤에도 예전 화면 — 개념 카드 · ★가 안 보임). 발표 화면 checkFresh와 같은 방식:
// 서버 index.html이 다른 student.js 버전을 부르면 파일을 새로 받아 다시 읽음. 버전마다 한 번, 풀기 · 수업 · 제출 화면이 아닐 때만
const FRESH_SAFE = ['view-login', 'view-home', 'view-notes', 'view-sets', 'view-record', 'view-series'];
async function checkFresh() {
  try {
    if (!FRESH_SAFE.some((v) => !$(v).classList.contains('hidden'))) return;
    const mine = /[?&]v=(\d+)/.exec(import.meta.url)?.[1];
    const t = await (await fetch('index.html', { cache: 'reload' })).text();
    const live = /student\.js\?v=(\d+)/.exec(t)?.[1];
    if (!mine || !live || live === mine) return;
    const k = 'math-quiz-student-fresh:' + live;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, '1');
    await Promise.all([...t.matchAll(/(?:href|src)="([^"]+\?v=\d+)"/g)].map((m) => fetch(m[1], { cache: 'reload' }).catch(() => {})));
    if (!FRESH_SAFE.some((v) => !$(v).classList.contains('hidden'))) return;   // 받는 동안 풀기를 시작했으면 다음에
    location.reload();
  } catch { /* 인터넷 끊김 등: 그냥 둠 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkFresh(); });
setTimeout(checkFresh, 1500);
// 받침이 있으면 '을', 없으면 '를' (사슴을 · 호랑이를)
function eulReul(w) { const c = String(w || '').charCodeAt(String(w || '').length - 1) - 0xAC00; return c >= 0 && c < 11172 && c % 28 ? '을' : '를'; }
