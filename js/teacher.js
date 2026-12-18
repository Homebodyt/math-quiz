import { api, isDemo, demoByUrl, COLLEAGUE_DOMAIN } from './api.js?v=74';
import { esc, imgHtml, CHOICE_MARKS } from './grade.js';
import { resizeImage } from './image.js';
import { drawWorkThumb } from './pad.js?v=3';
import { setupBack } from './back.js?v=5';
import { fracText } from './paper.js?v=15';
import { DEFAULT_THRESHOLD, SUBJECTS, KINDS, kindOf, stars, DEFAULT_TARGET_GRADE, SUPABASE_URL, SUPABASE_ANON_KEY, classPoints, addBin, accBin, wAcc, ACC_NOTE, setSort, seriesLabel, UNIT_TYPES } from './config.js?v=30';

const $ = (id) => document.getElementById(id);
const state = { problems: [], sets: [], summary: [], tab: 'home', last: null, groups: [], groupSet: new Map() };
// 자세한 풀이 기록은 필요할 때만 받아 둠: 'set:<id>' / 'stu:<학번>' → 기록 목록
const detail = new Map();

// ---------------- 공통 ----------------
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}
function fail(e) { $('global-error').textContent = e?.message || String(e); console.error(e); }
const pct = (ok, n) => (n ? Math.round((ok / n) * 100) : 0);
// 묶음 성취도(유형 · 학생 · 차시): 별 비율 3:5:2 + 안 푼 심화는 0 (config wAcc). 문항 하나는 그대로 정답률 pct
const missOf = (x) => (x.b ? x.b.reduce((t, e) => t + e[2], 0) : 0);
const accOf = (x) => (x.b ? wAcc(x.b) : pct(x.ok, x.n));
function fmtSec(sec) {
  if (sec == null || !Number.isFinite(sec)) return '';
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}분 ${s}초` : `${s}초`;
}
const fmtDate = (s) => new Date(s).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const short = (s, n = 42) => { s = String(s).replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n) + '…' : s; };
function classOf(no) {
  return /^\d{5}$/.test(no) ? `${no[0]}학년 ${Number(no.slice(1, 3))}반` : '기타';
}
// 068 수업반(이동수업): 반 상자 값 'g:수업반id'면 그 명단, 아니면 학번 반
const gLabel = (g) => `${SUBJ_SHORT[g.subject] || g.subject} ${g.name}`;
function inCls(no, cls) {
  if (!cls || cls === 'all') return true;
  if (cls.startsWith('g:')) return !!state.groupSet.get(cls)?.has(no);
  return classOf(no) === cls;
}
function setGroups(gs) { state.groups = gs || []; state.groupSet = new Map(state.groups.map((g) => ['g:' + g.id, new Set(g.members)])); }
// 반 상자 옵션: 수업반(과목 순) 묶음 + 학번 반 묶음. subj를 주면 그 과목 수업반만
function clsOptions(hakbun, sel, { subj = null, count = null } = {}) {
  const gs = state.groups.filter((g) => !subj || g.subject === subj).sort((a, b) => gLabel(a).localeCompare(gLabel(b), 'ko', { numeric: true }));
  const o = (v, l) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}${count ? count(v) : ''}</option>`;
  const hb = [...hakbun].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  if (!gs.length) return hb.map((c) => o(c, c)).join('');
  return `<optgroup label="수업반">${gs.map((g) => o('g:' + g.id, gLabel(g))).join('')}</optgroup>` + (hb.length ? `<optgroup label="학번 반">${hb.map((c) => o(c, c)).join('')}</optgroup>` : '');
}
function answerText(p, val) {
  if (val === '' || val == null) return '무응답';
  if (p?.kind === 'choice') return `${CHOICE_MARKS[Number(val) - 1] ?? val}`;
  return String(val).split('|').join(' 또는 ');
}
document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// 툴팁 (data-tip 속성)
const tip = $('tooltip');
document.addEventListener('mouseover', (e) => {
  const el = e.target.closest('[data-tip]');
  if (!el) { tip.classList.add('hidden'); return; }
  tip.textContent = el.dataset.tip;
  tip.classList.remove('hidden');
});
document.addEventListener('mousemove', (e) => {
  if (tip.classList.contains('hidden')) return;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  let x = e.clientX + 14, y = e.clientY + 14;
  if (x + w > innerWidth - 8) x = e.clientX - w - 14;
  if (y + h > innerHeight - 8) y = e.clientY - h - 14;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
});

// ---------------- 화면 이동 (2026-12 사용자와 고름: 위 탭 줄 대신 처음 화면 + 카드) ----------------
// 폰: 처음 화면 카드를 누르면 그 화면 + 위 [‹ 처음 화면] 줄, 뒤로 버튼 = 처음 화면. 넓은 화면: #tabs가 왼쪽 메뉴
const VIEWS = ['home', 'dash', 'sets', 'students', 'classes', 'bank', 'decks', 'tasks', 'settings'];
const VIEW_NAME = { dash: '분석', sets: '문제지 · 자료', bank: '문제지 · 자료', decks: '문제지 · 자료', students: '설정', classes: '설정', settings: '설정', tasks: '수행평가' };
// 2026-12 사용자: 메뉴 카드 4개 한 줄씩 — 문제지 · 자료 = [문제지|문제 은행|수업 자료], 설정 = [학생 명단|수업반|동료 교사 · 드라이브]
const NAV_OF = { bank: 'sets', decks: 'sets', classes: 'students', settings: 'students' };
const OWNER_VIEWS = ['students', 'classes', 'bank', 'decks', 'settings'];   // 동료 교사(보기 권한)는 못 봄 → 문제지 · 자료는 문제지만(칩 숨김), 설정 카드 없음
function setTab(tab) {
  if (!VIEWS.includes(tab) || (isViewer() && OWNER_VIEWS.includes(tab))) tab = 'home';
  state.tab = tab;
  const nav = NAV_OF[tab] || tab;
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === nav)));
  document.querySelectorAll('.sub-chips [data-tab-go]').forEach((b) => b.classList.toggle('on', b.dataset.tabGo === tab));
  for (const t of VIEWS) $('tab-' + t).classList.toggle('hidden', t !== tab);
  $('nav-back').classList.toggle('hidden', tab === 'home');
  $('nav-title').textContent = VIEW_NAME[tab] || '';
  if (tab === 'home') renderHome();
  if (tab === 'dash') renderDash();
  if (tab === 'bank') renderBank();
  if (tab === 'sets') renderSets();
  if (tab === 'decks') renderDecks();
  if (tab === 'students') renderStudents();
  if (tab === 'classes') renderGroups();
  if (tab === 'tasks') renderTasks();
  if (tab === 'settings') { renderColleagues(); renderDrive(); }
}
function go(tab) { setTab(tab); window.scrollTo({ top: 0 }); }
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });
$('btn-nav-home').addEventListener('click', () => go('home'));
document.addEventListener('click', (e) => { const b = e.target.closest('[data-tab-go]'); if (b) go(b.dataset.tabGo); });

// 처음 화면: 오늘 수업(교실 코드 · 리모컨 — 2026-12 사용자: 아래 문제지 3줄은 공간만 차지해 뺌, 수업 중이면 '지금 볼 것'에) · 지금 볼 것(손이 필요한 것만) · 메뉴 카드
const homeCache = { students: null, tasks: null, events: null };
// 미도달: 최근 7일 안에 응시가 있는 가장 최근 차시(한 걸음만) — 학생 점수 < 기준
function homeBelow() {
  const rows = state.summary.filter((r) => (r.stage || 1) === 1 && Date.now() - Date.parse(r.created_at) < 7 * 864e5);
  if (!rows.length) return null;
  const sid = rows.reduce((a, r) => (r.created_at > a.created_at ? r : a)).set_id;
  const by = new Map();
  for (const r of state.summary) if (r.set_id === sid && (r.stage || 1) === 1) { const x = by.get(r.student_no) || { ok: 0, n: 0 }; x.ok += r.ok; x.n += r.n; by.set(r.student_no, x); }
  const th = threshold(), low = [...by.values()].filter((x) => x.n && (100 * x.ok) / x.n < th).length;
  return { set: state.sets.find((x) => x.id === sid), n: by.size, low };
}
async function renderHome() {
  const d = new Date();
  $('home-date').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${'일월화수목금토'[d.getDay()]})`;
  renderDayCode();
  loadTT();
  drawHomeRest();
  if (!isViewer()) api.listStudents().then((x) => { homeCache.students = x; drawHomeRest(); }, () => {});
  api.listTasks().then((x) => { homeCache.tasks = x; tkState.tasks = x; drawHomeRest(); }, () => {});
  loadEvents();
}
// 메뉴 카드 그림 — 교실 화면 연결 마크(RM_MARK)와 같은 모양: 모래색 동그라미 안 아이보리 물건 + 진한 갈색 선 (2026-12 사용자: 일관성)
const HM_SVG = (d) => `<svg viewBox="0 0 100 100">${d}</svg>`;
const HM_IC = {
  dash: HM_SVG('<rect x="12" y="16" width="62" height="50" rx="6" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5"/><path d="M26 54V44M38 54V34M50 54V39M62 54V27" stroke="#3a2f25" stroke-width="6" stroke-linecap="round"/><path d="M30 76H56" stroke="#3a2f25" stroke-width="5" stroke-linecap="round"/><circle cx="72" cy="70" r="13" fill="#3a2f25" stroke="#b9895a" stroke-width="3"/><path d="M82 80l9 9" stroke="#3a2f25" stroke-width="7" stroke-linecap="round"/><circle cx="72" cy="70" r="6.5" fill="#fbf7f0"/>'),
  sets: HM_SVG('<rect x="30" y="10" width="48" height="62" rx="5" fill="#fbf7f0" stroke="#3a2f25" stroke-width="4" opacity=".55"/><path d="M20 22h34l12 12v54H20z" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5" stroke-linejoin="round"/><path d="M54 22v12h12" fill="none" stroke="#3a2f25" stroke-width="4.5" stroke-linejoin="round"/><path d="M30 50h26M30 62h26M30 74h16" stroke="#3a2f25" stroke-width="4.5" stroke-linecap="round"/>'),
  tasks: HM_SVG('<rect x="20" y="18" width="56" height="70" rx="7" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5"/><rect x="34" y="10" width="28" height="15" rx="5" fill="#3a2f25" stroke="#b9895a" stroke-width="3"/><path d="M34 52l9 9 17-19" fill="none" stroke="#3a2f25" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><path d="M34 75h28" stroke="#3a2f25" stroke-width="4.5" stroke-linecap="round"/>'),
  events: HM_SVG('<rect x="14" y="20" width="72" height="66" rx="8" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5"/><path d="M14 40h72" stroke="#3a2f25" stroke-width="5"/><path d="M32 12v16M68 12v16" stroke="#3a2f25" stroke-width="6" stroke-linecap="round"/><rect x="52" y="52" width="20" height="18" rx="4" fill="#3a2f25" stroke="#b9895a" stroke-width="3"/><path d="M28 56h12M28 70h12" stroke="#3a2f25" stroke-width="4.5" stroke-linecap="round"/>'),
  students: HM_SVG('<path d="M50.0 24.0 L56.6 16.7 L63.0 18.6 L64.4 28.4 L68.4 31.6 L78.3 31.1 L81.4 37.0 L75.5 44.9 L76.0 50.0 L83.3 56.6 L81.4 63.0 L71.6 64.4 L68.4 68.4 L68.9 78.3 L63.0 81.4 L55.1 75.5 L50.0 76.0 L43.4 83.3 L37.0 81.4 L35.6 71.6 L31.6 68.4 L21.7 68.9 L18.6 63.0 L24.5 55.1 L24.0 50.0 L16.7 43.4 L18.6 37.0 L28.4 35.6 L31.6 31.6 L31.1 21.7 L37.0 18.6 L44.9 24.5Z" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5" stroke-linejoin="round"/><circle cx="50" cy="50" r="10" fill="#3a2f25"/>'),
};
function drawHomeRest() {
  if (state.tab !== 'home') return;
  // 2026-12 사용자: '지금 볼 것' 카드는 뺌 — 수업 중은 오늘 수업 카드 안 한 줄, 미도달 · 수행평가 · 새 가입은 메뉴 카드 설명 · 빨간 숫자로
  const below = homeBelow(), stu = homeCache.students, tasks = homeCache.tasks || [];
  const newStu = stu ? stu.filter((x) => x.created_at && Date.now() - Date.parse(x.created_at) < 2 * 864e5).length : 0;
  $('home-live').innerHTML = state.sets.filter((x) => x.live_on).map((s) => `<button type="button" class="hd-row" data-home-live="${esc(s.id)}"><span class="hd-tag live">수업 중</span><span class="hd-t">${esc(s.title)}</span>›</button>`).join('');
  const open = state.sets.filter((x) => x.is_open && !x.series_step).length, closed = state.sets.filter((x) => !x.is_open && !x.series_step).length;
  const cards = [
    ['dash', '분석', below?.low && below.set ? `미도달 ${below.low}명 · ${below.set.title}` : '차시별 · 유형별 · 학생별', true],
    ['sets', '문제지 · 자료', isViewer() ? `문제지 ${open}개` : `공개 ${open} · 비공개 ${closed} · 문제 은행 · 수업 자료`],
    ['tasks', '수행평가', homeCache.tasks ? `받는 중 ${tasks.filter(tkOpen).length}개 · 전체 ${tasks.length}개` : '제출 받기 · 현황'],
    ['events', '일정', evHomeSub()],
    ['students', '설정', `${stu ? `학생 ${stu.length}명 · ` : '학생 명단 · '}수업반 ${state.groups.length}개 · 동료 교사 · 드라이브`, false, newStu],
  ].filter(([t]) => !(isViewer() && OWNER_VIEWS.includes(t)));
  // 미도달이 있으면 분석 카드 = 그 차시, 새 가입이 있으면 설정 카드 = '최근 2일 가입만'
  const goAttr = (t) => (t === 'dash' && below?.low && below.set ? `data-home-below="${esc(below.set.id)}"` : t === 'students' && newStu ? 'data-home-new' : t === 'events' ? 'data-home-ev' : `data-tab-go="${t}"`);
  $('home-menu').innerHTML = cards.map(([t, name, sub, main, dot]) => `<button type="button" class="hm-card${main ? ' main' : ''}" ${goAttr(t)}><i class="hm-ic">${HM_IC[t]}</i><span class="hm-tx"><b>${name}</b><span>${esc(sub)}</span></span>${dot ? `<i class="hm-dot">${dot}</i>` : ''}<i class="hm-go">›</i></button>`).join('');
}
$('tab-home').addEventListener('click', (e) => {
  const lv = e.target.closest('[data-home-live]'); if (lv) { openLive(lv.dataset.homeLive); return; }
  const bl = e.target.closest('[data-home-below]');
  if (bl) { picks.set = bl.dataset.homeBelow; setDashView('set'); go('dash'); return; }
  if (e.target.closest('[data-home-new]')) { $('stu-new-only').checked = true; go('students'); }
  if (e.target.closest('[data-home-ev]')) openEvents();
});

async function loadAll() {
  $('global-error').textContent = '';
  const [problems, sets, , tix, speed, groups] = await Promise.all([api.listProblems(), api.listSets(), loadSummary(),
    api.dashTimeIndex().catch(() => null), api.speedBoard().catch(() => null), api.listClassGroups().catch(() => [])]);   // 시간 지수 · 속도 순위 · 수업반은 실패해도 대시보드는 보임
  state.speed = speed; setGroups(groups);
  // 쌍둥이 문제(오답노트 '비슷한 문제', twin_of)는 문제 은행 · 문제지 고르기에서 빼고 원래 문제 → 쌍둥이로 둠
  state.twins = new Map(problems.filter((p) => p.twin_of).map((p) => [p.twin_of, p]));
  Object.assign(state, { problems: problems.filter((p) => !p.twin_of), sets, tix });
  detail.clear();
}
// 서버에서 합친 요약 → 기록 한 줄과 같은 모양(맞은 수 ok · 푼 수 n 이 들어 있음)
async function loadSummary() {
  const latest = $('f-latest').value === 'latest';
  const raw = await api.dashSummary(latest);
  state.items = new Map(raw.items.map(([id, ok, n]) => [id, { ok: +ok, n: +n }]));
  // 11번째 값 = 단계(053: 1 학습지 · 2 · 3 심화 처음 답). 차시 점수 · 미도달은 1단계만, 유형별 · 학생별은 모두
  state.summary = raw.rows.map(([set_id, student_no, student_name, category, ok, n, sec, secN, created_at, difficulty, stage]) =>
    ({ set_id, student_no, student_name, category, ok: +ok, n: +n, sec: +sec, secN: +secN, created_at, difficulty: +difficulty || 2, stage: +stage || 1 }));
}
// 자세한 기록(한 학습지 또는 한 학생): 한 줄 = 한 문항
// 시간은 믿을 수 있는 것만(time_ok: 찍은 답 · 답만 빨리 입력한 응시는 뺌, 024)
const timeOk = (r) => r.seconds != null && (r.time_ok ?? true);
const w = (r) => ({ ...r, difficulty: +r.difficulty || 2, ok: r.is_correct ? 1 : 0, n: 1, sec: timeOk(r) ? r.seconds : 0, secN: timeOk(r) ? 1 : 0 });
async function getDetail(key, filter) {
  if (!detail.has(key)) detail.set(key, (await api.listResponses(filter)).map(w));
  return detail.get(key);
}

// ---------------- 분석 ----------------
// src: 요약(state.summary) 또는 자세한 기록. 둘 다 한 줄에 ok(맞은 수) · n(푼 수)가 있음
// 난이도 상자: '★ N개까지'면 별이 N개 이하인 문제만으로 계산 (요약 · 자세한 기록 모두 줄마다 difficulty)
function analyze(src, setId = 'all', baseOnly = false) {
  const cls = $('f-class').value, latestOnly = $('f-latest').value === 'latest';
  const dmax = Number($('f-diff').value) || 99;
  let rows = src.filter((r) => (setId === 'all' || r.set_id === setId) && inCls(r.student_no, cls) && r.difficulty <= dmax && (!baseOnly || (r.stage || 1) === 1));
  if (latestOnly && rows.length && rows[0].attempt_id) {   // 요약은 서버에서 이미 거름
    const latest = new Map();
    for (const r of rows) {
      const k = r.set_id + '|' + r.student_no;
      const cur = latest.get(k);
      if (!cur || r.created_at > cur.created_at) latest.set(k, { id: r.attempt_id, created_at: r.created_at });
    }
    const keep = new Set([...latest.values()].map((v) => v.id));
    rows = rows.filter((r) => keep.has(r.attempt_id));
  } else if (!latestOnly) rows = rows.filter((r) => !r.carried);   // '틀린 문제만 다시'에서 옮겨 온 답은 두 번 세지 않음
  const cats = new Map(), students = new Map(), items = new Map(), attempts = new Set();
  for (const r of rows) {
    if (r.attempt_id) attempts.add(r.attempt_id);
    const c = cats.get(r.category) || { name: r.category, ok: 0, n: 0, sec: 0, secN: 0 };
    c.n += r.n; c.ok += r.ok; c.sec += r.sec; c.secN += r.secN; addBin(c, r.difficulty, r.ok, r.n);
    cats.set(r.category, c);

    let s = students.get(r.student_no);
    if (!s) { s = { no: r.student_no, name: r.student_name, at: r.created_at, ok: 0, n: 0, sec: 0, secN: 0, cats: new Map() }; students.set(r.student_no, s); }
    if (r.created_at >= s.at) { s.name = r.student_name; s.at = r.created_at; }
    s.n += r.n; s.ok += r.ok; s.sec += r.sec; s.secN += r.secN; addBin(s, r.difficulty, r.ok, r.n);
    const sc = s.cats.get(r.category) || { ok: 0, n: 0 };
    sc.n += r.n; sc.ok += r.ok; addBin(sc, r.difficulty, r.ok, r.n);
    s.cats.set(r.category, sc);

    if (!r.problem_id) continue;   // 문항별은 자세한 기록에만
    const it = items.get(r.problem_id) || { id: r.problem_id, ok: 0, n: 0, wrong: new Map(), sec: 0, secN: 0, okTimes: [], who: [] };
    it.n++;
    it.sec += r.sec; it.secN += r.secN;
    if (r.is_correct && r.secN) it.okTimes.push(r.seconds);
    if (r.is_correct) it.ok++; else { it.wrong.set(r.given ?? '', (it.wrong.get(r.given ?? '') || 0) + 1); it.who.push({ no: r.student_no, name: r.student_name, given: r.given }); }
    items.set(r.problem_id, it);
  }
  const tot = {};
  for (const r of rows) addBin(tot, r.difficulty, r.ok, r.n);
  // 054 성취도: 학생이 낸 문제지의 심화 중 아직 안 푼 문제 = 0 (요약에만 심화 줄(stage)이 있음, 차시별(한 걸음만)은 빼고)
  if (!baseOnly && rows.length && 'stage' in rows[0]) {
    const pmap = new Map(state.problems.map((p) => [p.id, p])), setById = new Map(state.sets.map((x) => [x.id, x]));
    const tried = new Map(), took = new Set();
    for (const r of rows) {
      if ((r.stage || 1) === 1) took.add(r.student_no + '|' + r.set_id);
      else { const k = [r.student_no, r.set_id, r.category, accBin(r.difficulty)].join('|'); tried.set(k, (tried.get(k) || 0) + r.n); }
    }
    for (const key of took) {
      const [no, sid] = key.split('|'), st = setById.get(sid);
      if (!st?.challenge_ids?.length) continue;
      const avail = new Map();
      for (const pid of st.challenge_ids) {
        const p = pmap.get(pid); if (!p || (p.difficulty || 2) > dmax) continue;
        const k = p.category + '|' + accBin(p.difficulty), e = avail.get(k) || { n: 0, d: p.difficulty || 2, cat: p.category }; e.n++; avail.set(k, e);
      }
      const stu = students.get(no);
      for (const [k, e] of avail) {
        const miss = e.n - (tried.get(no + '|' + sid + '|' + k) || 0); if (miss <= 0) continue;
        let sc = stu.cats.get(e.cat); if (!sc) { sc = { ok: 0, n: 0 }; stu.cats.set(e.cat, sc); }
        let c = cats.get(e.cat); if (!c) { c = { name: e.cat, ok: 0, n: 0, sec: 0, secN: 0 }; cats.set(e.cat, c); }
        for (const x of [stu, sc, c, tot]) addBin(x, e.d, 0, 0, miss);
      }
    }
  }
  const catList = [...cats.values()].map((c) => ({ ...c, acc: accOf(c) })).sort((a, b) => a.acc - b.acc || a.name.localeCompare(b.name, 'ko'));
  const stuList = [...students.values()].sort((a, b) => a.no.localeCompare(b.no, 'ko', { numeric: true }));
  return { rows, catList, stuList, items, attempts: attempts.size, tot };
}

function threshold() {
  const v = Number($('f-th').value);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : DEFAULT_THRESHOLD;
}

// 순차 색상 (정답률 낮음 → 밝음, 높음 → 진함)
// 색은 css 변수(--heat-1 … --heat-6)에서 읽어 디자인 테마를 따른다
const RAMP_DEFAULT = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac'];
let RAMP = null;
function heatColor(v) {
  if (!RAMP) {
    const cs = getComputedStyle(document.documentElement);
    RAMP = [20, 40, 60, 80, 100, 101].map((max, k) => [max,
      cs.getPropertyValue(`--heat-${k + 1}`).trim() || RAMP_DEFAULT[k],
      k < 3 ? (cs.getPropertyValue('--heat-ink-light').trim() || '#191919') : (cs.getPropertyValue('--heat-ink-dark').trim() || '#ffffff')]);
  }
  return RAMP.find(([max]) => v < max) || RAMP[RAMP.length - 1];
}

function fillFilters() {
  const keepCls = $('f-class').value;
  const classes = new Set(state.summary.map((r) => classOf(r.student_no)));
  $('f-class').innerHTML = '<option value="all">전체</option>' + clsOptions(classes, keepCls);
  if ([...$('f-class').options].some((o) => o.value === keepCls)) $('f-class').value = keepCls;
}

// 작은 막대 (점선 = 보충 기준)
const mbar = (v, th) => `<span class="mbar${v < th ? ' low' : ''}"><span style="width:${v}%"></span><i style="left:${th}%"></i></span>`;
let dashView = 'set';
const picks = { set: 'all', cat: 'all', stu: 'all' };
const PICK_LABEL = { set: '차시', cat: '유형', stu: '학생' };
const byNo = (x, y) => x.no.localeCompare(y.no, 'ko', { numeric: true });
function setDashView(v) {
  dashView = v;
  document.querySelectorAll('#dash-seg button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === v)));
  renderDash();
}
function fillPick(all) {
  let opts;
  if (dashView === 'set') opts = [['all', '전체 차시'], ...[...state.sets].sort(setSort).map((x) => [x.id, x.title])];
  else if (dashView === 'cat') opts = [['all', '전체 유형'], ...[...all.catList].sort((x, y) => x.name.localeCompare(y.name, 'ko')).map((c) => [c.name, c.name])];
  else opts = [['all', '전체 학생'], ...all.stuList.map((st) => [st.no, `${st.no} ${st.name}`])];
  if (!opts.some(([v]) => v === picks[dashView])) picks[dashView] = 'all';
  $('pick-label').textContent = PICK_LABEL[dashView];
  $('f-pick').innerHTML = opts.map(([v, t]) => `<option value="${esc(v)}"${v === picks[dashView] ? ' selected' : ''}>${esc(t)}</option>`).join('');
}

let dashSeq = 0;
async function renderDash() {
  const th = threshold();
  const seq = ++dashSeq;
  // (예전 '학습지 제외' 칸은 사용자와 의논해 없앰: 항상 모든 문제지로 계산 — 학생 내 기록과 같게)
  $('f-grade').classList.toggle('hidden', dashView === 'set' || !state.tix);
  const all = analyze(state.summary);
  timeIndex(all);
  fillPick(all);
  // 차시별은 학습지(한 걸음) 문제만: 차시 점수 · 미도달은 모두가 푼 문제로 (심화는 아래 '두 걸음 · 세 걸음' 칸에 따로)
  let a = dashView === 'set' ? analyze(state.summary, 'all', true) : all;
  if (dashView === 'set' && picks.set !== 'all') {
    const key = 'set:' + picks.set;
    if (!detail.has(key)) {
      $('dash-content').innerHTML = '<p class="muted view-hint">불러오는 중…</p>';
      try {
        const pids = (state.sets.find((x) => x.id === picks.set)?.problem_ids || []).filter((id) => state.twins.has(id));
        const hasC = !!state.sets.find((x) => x.id === picks.set)?.challenge_ids?.length;
        const [, fb, tw, ch] = await Promise.all([getDetail(key, { set_id: picks.set }), api.listFeedback(picks.set).catch(() => []),
          pids.length ? api.listTwinTries({ problem_ids: pids }).catch(() => []) : [], hasC ? api.listChallengeTries(picks.set).catch(() => []) : []]);
        detail.set('fb:' + picks.set, fb); detail.set('tw:' + picks.set, tw); detail.set('ch:' + picks.set, ch);
      } catch (e) { fail(e); return; }
      if (seq !== dashSeq) return;   // 그사이 다른 것을 골랐음
    }
    a = analyze(detail.get(key), picks.set);
  }
  state.last = all;
  for (const x of [all, a]) for (const st of x.stuList) st.weak = [...st.cats.values()].filter((c) => accOf(c) < th).length;
  const empty = state.summary.length === 0;
  $('dash-empty').classList.toggle('hidden', !empty);
  $('dash-body').classList.toggle('hidden', empty);
  if (empty) return;
  if (!all.rows.length) {   // 남은 기록이 없음
    $('kpis').innerHTML = '';
    $('dash-content').innerHTML = '<p class="muted view-hint">학습지를 빼면 남는 풀이 기록이 없어요.</p>';
    return;
  }

  const total = a.rows.reduce((t, r) => t + r.n, 0) + missOf(a.tot);
  const accAll = total ? accOf(a.tot) : 0;
  $('kpis').innerHTML = `
    <div><b>${a.stuList.length}</b><span>응시 학생</span></div>
    <div class="${total && accAll < th ? 'k-bad' : ''}"><b>${total ? accAll + '%' : '-'}</b><span>성취도 <small>${ACC_NOTE}</small></span></div>
    <div class="${a.catList.some((c) => c.acc < th) ? 'k-bad' : ''}"><b>${a.catList.filter((c) => c.acc < th).length}</b><span>기준 미만 유형</span></div>
    <div class="k-bad-if"><b>${a.stuList.filter((x) => accOf(x) < th).length}</b><span>미도달 학생${Number($('f-diff').value) ? ` <small>★${$('f-diff').value}까지</small>` : ''}</span></div>`;

  const lastK = $('kpis').querySelector('.k-bad-if');
  lastK.classList.toggle('k-bad', lastK.querySelector('b').textContent !== '0');
  let html;
  if (dashView === 'set') html = picks.set === 'all' ? setSummaryHtml(a, th) : setDetailHtml(a, th);
  else if (dashView === 'cat') html = catHtml(all, th);
  else html = stuHtml(all, th);
  $('dash-content').innerHTML = html;
}

// 문항당 평균 풀이 시간 (찍은 답 · 빨리 입력한 응시는 이미 빠짐)
const avgT = (x) => (x.secN ? fmtSec(x.sec / x.secN) : '');
const timeTag = (x) => (x.secN ? `<span class="acc-tm" title="문항당 평균 풀이 시간">${avgT(x)}</span>` : '');
// 맞힌 학생 시간 중 빠른 순 4% (학생 '내 기록'과 같은 계산)
function topPct(times, f = 0.04) {
  if (!times.length) return null;
  const a = [...times].sort((x, y) => x - y), pos = (a.length - 1) * f, lo = Math.floor(pos);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (pos - lo);
}
// 목표 등급 시간 지수(025 dash_time_index): 내 시간 ÷ 그 등급 기준 시간(맞힌 처음 풀이, 푼 학생 10명 이상 문항만)
// 1.0 = 그 등급 학생만큼 빠름. 위 상자(반 · 난이도)를 똑같이 적용. '최근 응시만'과 상관없이 처음 푼 기록
const TIX_MIN = 2;   // 학생 한 명의 한 유형은 문항 2개부터
let tixGrade = Number(localStorage.getItem('math-quiz-dash-grade')) || DEFAULT_TARGET_GRADE;
$('f-grade').value = String(tixGrade);
$('f-grade').addEventListener('change', (e) => { tixGrade = Number(e.target.value); localStorage.setItem('math-quiz-dash-grade', String(tixGrade)); renderDash(); });
function timeIndex(a) {
  for (const c of a.catList) { c.tix = null; c.tixStu = []; }
  for (const st of a.stuList) { st.tix = new Map(); st.tixAll = null; }
  if (!state.tix) return;
  const cls = $('f-class').value, dmax = Number($('f-diff').value) || 99;
  const gi = tixGrade - 1, cat = new Map(), stu = new Map();
  for (const r of state.tix) {
    const [no, category, diff, lesson, cnt] = r;
    if (!inCls(no, cls) || +diff > dmax) continue;
    const sum = +r[5 + gi], okN = +r[13 + gi];
    const c = cat.get(category) || { n: 0, sum: 0, ok: 0 }; c.n += +cnt; c.sum += sum; c.ok += okN; cat.set(category, c);
    const k = no + '|' + category, s = stu.get(k) || { no, category, n: 0, sum: 0, ok: 0 }; s.n += +cnt; s.sum += sum; s.ok += okN; stu.set(k, s);
  }
  const stuOf = new Map(a.stuList.map((st) => [st.no, st]));
  const all = new Map();   // 학생 전체(모든 유형): 학생별 줄의 'N등급 ×1.3'
  for (const s of stu.values()) {
    const st = stuOf.get(s.no); if (!st) continue;
    if (s.n >= TIX_MIN) st.tix.set(s.category, { v: s.sum / s.n, n: s.n, ok: s.ok });
    const t = all.get(s.no) || { n: 0, sum: 0, ok: 0 }; t.n += s.n; t.sum += s.sum; t.ok += s.ok; all.set(s.no, t);
  }
  for (const [no, t] of all) if (t.n >= TIX_MIN) stuOf.get(no).tixAll = { v: t.sum / t.n, n: t.n, ok: t.ok };
  for (const c of a.catList) {
    const x = cat.get(c.name);
    if (x) c.tix = { v: x.sum / x.n, n: x.n, ok: x.ok };
    c.tixStu = a.stuList.filter((st) => st.tix.has(c.name)).map((st) => ({ st, t: st.tix.get(c.name) }));
  }
}
const fmtX = (v) => `×${v.toFixed(1)}`;
const isSlow = (v) => v >= 1.05;   // 보이는 값(소수 첫째 자리)이 ×1.1 이상일 때만 '느림'
const tixTag = (t) => (t ? `<span class="acc-tx ${isSlow(t.v) ? 'slow' : 'fast'}" title="${tixGrade}등급 기준 시간 대비">${tixGrade}등급 ${fmtX(t.v)}</span>` : '');
// 학생 이름 칸 (왼쪽 색 띠: 빨강 = 미도달/틀림, 초록 = 도달). 누르면 학생별로 이동
const whoList = (arr, kind) => `<ul class="who-list">${arr.map(({ st, v, extra }) => {
  const low = kind ? kind === 'low' : v < threshold();
  return `<li class="${low ? 'low' : 'ok'}"><button class="who" data-goto-stu="${esc(st.no)}"><span class="who-no">${esc(st.no)}</span> ${esc(st.name)}</button>${extra ?? `<span class="who-v">${v}%</span>`}</li>`;
}).join('')}</ul>`;
const subH = (kind, label, n, note = '') => `<div class="sub-h ${kind}"><span class="sh-dot"></span>${label}<span class="sh-n">${n}명</span>${note ? `<span class="sh-note">${note}</span>` : ''}</div>`;

// 차시별 (전체): 학습지마다 정답률 · 미도달(그 학습지 점수가 기준 미만) 학생 수
function setSummaryHtml(all, th) {
  const per = new Map();
  for (const r of all.rows) {
    let m = per.get(r.set_id); if (!m) { m = { ok: 0, n: 0, sec: 0, secN: 0, stu: new Map() }; per.set(r.set_id, m); }
    m.n += r.n; m.ok += r.ok; m.sec += r.sec; m.secN += r.secN; addBin(m, r.difficulty, r.ok, r.n);
    const sc = m.stu.get(r.student_no) || { ok: 0, n: 0 }; sc.n += r.n; sc.ok += r.ok; addBin(sc, r.difficulty, r.ok, r.n); m.stu.set(r.student_no, sc);
  }
  const rows = state.sets.filter((x) => per.has(x.id)).sort(setSort).map((x) => {
    const m = per.get(x.id), acc = accOf(m);
    const low = [...m.stu.values()].filter((sc) => accOf(sc) < th).length;
    return `<button class="acc-row" data-pick-set="${esc(x.id)}">
      <div class="acc-1"><span class="acc-name">${esc(x.title)}</span>${timeTag(m)}<span class="acc-val${acc < th ? ' bad' : ''}">${acc}%</span></div>
      <div class="acc-2">${mbar(acc, th)}<span class="acc-meta">${low ? `<b class="bad">미도달 ${low}명</b>` : '<span class="good">모두 도달</span>'} / ${m.stu.size}명</span></div></button>`;
  });
  return `<p class="muted small view-hint">차시를 누르면 그 학습지의 <strong>문항별 정답률</strong>과 <strong>미도달 학생</strong>이 보여요. 시간은 문항당 평균 풀이 시간.</p>
    <div class="acc-list">${rows.join('') || '<p class="muted">아직 푼 학습지가 없어요.</p>'}</div>`;
}

// 차시별 (하나): 미도달 학생 + 문항별
function setDetailHtml(a, th) {
  const set = state.sets.find((x) => x.id === picks.set);
  if (!a.rows.length) return '<p class="muted view-hint">이 학습지는 아직 푼 학생이 없어요.</p>';
  const stus = a.stuList.map((st) => ({ st, v: accOf(st), extra: `<span class="who-v">${st.ok}/${st.n}</span>` }));
  const low = stus.filter((x) => x.v < th).sort((x, y) => x.v - y.v || byNo(x.st, y.st));
  const pass = stus.filter((x) => x.v >= th).sort((x, y) => byNo(x.st, y.st));
  const pmap = new Map(state.problems.map((p) => [p.id, p]));
  const order = new Map((set?.problem_ids || []).map((id, i) => [id, i]));
  const items = [...a.items.values()].map((it) => ({ ...it, acc: pct(it.ok, it.n), p: pmap.get(it.id) })).filter((it) => it.p)
    .sort((x, y) => (order.get(x.id) ?? 999) - (order.get(y.id) ?? 999));
  // 해설 보고 '이해했어요 / 모르겠어요' (학생이 누른 것)
  const names = new Map(state.last.stuList.map((st) => [st.no, st]));
  const fb = new Map();
  for (const f of detail.get('fb:' + picks.set) || []) {
    if (!fb.has(f.problem_id)) fb.set(f.problem_id, { yes: 0, no: [] });
    const x = fb.get(f.problem_id);
    if (f.understood) x.yes++; else x.no.push(names.get(f.student_no) || { no: f.student_no, name: '' });
  }
  const tw = new Map();   // 문항 → 학번 → 비슷한 문제 맞힘?
  for (const t of detail.get('tw:' + picks.set) || []) { if (!tw.has(t.problem_id)) tw.set(t.problem_id, new Map()); tw.get(t.problem_id).set(t.student_no, t.is_correct || t.review_ok === true); }
  const hn = new Map();   // 단계 힌트(045): 문항 → { n: 힌트 본 학생, ok: 그중 맞힘 }
  for (const x of a.rows) if (x.hint_n > 0 && !x.carried) { const h = hn.get(x.problem_id) || { n: 0, ok: 0 }; h.n++; if (x.is_correct) h.ok++; hn.set(x.problem_id, h); }
  for (const it of items) { it.fb = fb.get(it.id); it.tw = tw.get(it.id) || new Map(); it.hint = hn.get(it.id); }
  return `
    <details class="acc">
      <summary><div class="acc-1"><span class="acc-name">학생 점수</span><span class="acc-meta">${low.length ? `<b class="bad">미도달 ${low.length}명</b>` : '<span class="good">모두 도달</span>'} / ${stus.length}명</span></div></summary>
      <div class="acc-body">
        ${low.length ? `${subH('low', '미도달', low.length, `점수 ${th}% 미만`)}${whoList(low, 'low')}
          <div class="acc-actions"><button class="small-btn" data-copy="${esc(low.map(({ st }) => `${st.no} ${st.name}`).join('\n'))}">미도달 명단 복사</button></div>` : ''}
        ${pass.length ? `${subH('ok', '도달', pass.length)}${whoList(pass, 'ok')}` : ''}
      </div>
    </details>
    <div class="sec-title">문항별 정답률</div>
    <div class="acc-list">${items.map((it) => itemHtml(it, th)).join('')}</div>${chalHtml(set)}`;
}
// 심화 문제 (046): 문항마다 도전한 학생 · 맞힌 학생 (반 상자를 따름, 점수엔 안 들어감)
function chalHtml(set) {
  const ids = set?.challenge_ids || [];
  if (!ids.length) return '';
  const cls = $('f-class').value, pmap = new Map(state.problems.map((p) => [p.id, p]));
  const tries = (detail.get('ch:' + set.id) || []).filter((t) => inCls(t.student_no, cls));
  const th = threshold(), sorted = [...tries].sort((x, y) => String(x.created_at).localeCompare(String(y.created_at)));
  const stOf = (id) => set.challenge_stages?.[id] || ((pmap.get(id)?.difficulty || 2) >= 4 ? 3 : 2);
  const row = (id) => {
    const p = pmap.get(id); if (!p) return '';
    // 학생마다 처음 낸 답(정답률) + 나중에라도 맞힘
    const first = new Map(), ever = new Map();
    for (const t of sorted) if (t.problem_id === id) { if (!first.has(t.student_no)) first.set(t.student_no, t.is_correct); ever.set(t.student_no, ever.get(t.student_no) || t.is_correct); }
    const ok1 = [...first.values()].filter(Boolean).length, okE = [...ever.values()].filter(Boolean).length, acc = pct(ok1, first.size);
    return `<div class="acc-row chal-row"><div class="acc-1"><span class="acc-name item-name">${esc(p.label ? p.label + ' · ' : '')}${esc(short(p.body, 40))}</span><span class="acc-meta">${stars(p.difficulty || 2)}</span></div>
      <div class="acc-2">${first.size ? mbar(acc, th) : ''}<span class="acc-meta">${first.size ? `처음 답 <b>${acc}%</b> (${first.size}명) · 나중에 맞힘 <b class="good">${okE}명</b>` : '아직 푼 학생이 없어요'}</span></div></div>`;
  };
  // 단계마다: 끝까지 간 학생(그 단계 모든 문제에 답) 수
  const reached = (st) => { const need = ids.filter((id) => stOf(id) === st); const by = new Map();
    for (const t of tries) if (need.includes(t.problem_id)) { const s = by.get(t.student_no) || new Set(); s.add(t.problem_id); by.set(t.student_no, s); }
    return { tried: by.size, done: [...by.values()].filter((s) => s.size === need.length).length }; };
  return [2, 3].map((st) => {
    const xs = ids.filter((id) => stOf(id) === st); if (!xs.length) return '';
    const r = reached(st);
    return `<div class="sec-title">${st === 2 ? '두 걸음' : '세 걸음'} <span class="muted small sec-sub">심화 ${xs.length}문제 · 들어간 학생 ${r.tried}명 · 끝까지 ${r.done}명</span></div>
      <div class="acc-list">${xs.map(row).join('')}</div>`;
  }).join('');
}
// 틀린 학생을 쓴 답별로 묶음 (사용자와 의논: 학생이 많아도 줄 수 = 오답 종류 수, 오개념 설명에 바로 씀). 많은 답부터
function ansGroups(it) {
  const g = new Map();
  for (const w of it.who) { const k = answerText(it.p, w.given) || ''; if (!g.has(k)) g.set(k, []); g.get(k).push(w); }
  return `<div class="ans-groups">${[...g.entries()].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0], 'ko', { numeric: true })).map(([a, ws]) => `
    <div class="ans-g"><div class="ans-g-h"><b class="ans-g-a">${a ? esc(a) : '빈칸'}</b>${a ? ' 쓴 학생' : ''} <span class="ans-g-n">${ws.length}명</span></div>
      <div class="ans-g-names">${[...ws].sort(byNo).map((w) => { const t = it.tw?.get(w.no);
        return `<button class="who-chip${t === true ? ' tw-ok' : t === false ? ' tw-no' : ''}" data-goto-stu="${esc(w.no)}">${esc(w.name || w.no)}${t === true ? ' ✓' : ''}</button>`; }).join('')}</div></div>`).join('')}</div>`;
}
// 오답노트 '비슷한 문제' 결과 한 줄 (틀린 학생 중 몇 명이 풀었고 맞혔는지)
function twinSum(it) {
  if (!state.twins.has(it.id)) return '';
  const tried = [...it.who].filter((w) => it.tw.has(w.no)), ok = tried.filter((w) => it.tw.get(w.no)).length;
  return `<p class="small tw-sum">오답노트 비슷한 문제: 틀린 ${it.who.length}명 중 <b>${tried.length}명</b> 풀어 봄 · <b class="good">${ok}명 해결 ✓</b>${tried.length - ok ? ` · 해결 못 함 ${tried.length - ok}명` : ''}
    <span class="muted">(이름 옆 ✓ = 해결)</span></p>`;
}
function itemHtml(it, th) {
  return `
    <details class="acc">
      <summary>
        <div class="acc-1"><span class="acc-name item-name">${it.p.label ? `<b>${esc(it.p.label)}</b> ` : ''}${esc(short(it.p.body, 40))}</span>${timeTag(it)}<span class="acc-val${it.acc < th ? ' bad' : ''}">${it.acc}%</span></div>
        <div class="acc-2">${mbar(it.acc, th)}<span class="acc-meta">${it.acc < th ? '<b class="bad">미도달</b>' : '<span class="good">도달</span>'} · 틀린 학생 ${it.n - it.ok}명 / ${it.n}명${it.hint ? ` · 힌트 본 학생 ${it.hint.n}명` : ''}${it.fb?.no.length ? ` <br><b class="fb-no">해설 보고도 모르겠다 ${it.fb.no.length}명</b>` : ''}</span></div>
      </summary>
      <div class="acc-body">
        <p class="muted small" style="margin:0 0 4px">유형: ${esc(it.p.category)}</p>
        <p class="item-body">${fracText(it.p.body)}</p>
        <p class="small">정답 <b>${esc(answerText(it.p, it.p.answer))}</b></p>
        ${it.hint ? `<p class="small">힌트를 보고 푼 학생 <b>${it.hint.n}명</b> · 그중 맞힘 <b>${it.hint.ok}명</b> <span class="muted">(정답률에는 그대로 들어가요)</span></p>` : ''}
        ${it.secN ? `<p class="small item-time">풀이 시간: 전체 평균 <b>${avgT(it)}</b>${it.okTimes.length >= 3
          ? `<br>맞힌 학생 ${it.okTimes.length}명: 평균 <b>${fmtSec(it.okTimes.reduce((t, v) => t + v, 0) / it.okTimes.length)}</b> · 상위 4% <b>${fmtSec(topPct(it.okTimes))}</b>`
          : it.okTimes.length ? ` <span class="muted">(맞힌 학생 ${it.okTimes.length}명 · 3명부터 상위 4% 계산)</span>` : ''}</p>` : ''}
        ${it.who.length ? `${subH('low', '틀린 학생', it.who.length, '쓴 답별로')}
        ${ansGroups(it)}${twinSum(it)}
        <div class="acc-actions"><button class="small-btn" data-copy="${esc(it.who.map((w) => `${w.no} ${w.name}`).join('\n'))}">틀린 학생 명단 복사</button></div>` : '<p class="muted small">모든 학생이 맞혔어요.</p>'}
        <div class="acc-actions"><button class="small-btn" data-works="${esc(it.id)}">펜 풀이 보기</button></div><div class="wk-grid lv-grid"></div>
        ${it.fb ? `<p class="small fb-sum">해설 보고: 이해했어요 <b class="good">${it.fb.yes}명</b> · 모르겠어요 <b class="bad">${it.fb.no.length}명</b></p>
        ${it.fb.no.length ? `${subH('low', '해설을 봐도 모르겠다는 학생', it.fb.no.length)}${whoList([...it.fb.no].sort(byNo).map((st) => ({ st, extra: '' })), 'low')}` : ''}` : ''}
      </div>
    </details>`;
}

// 유형별: 누르면(또는 위에서 고르면) 미도달 학생
function catHtml(a, th) {
  const list = picks.cat === 'all' ? a.catList : a.catList.filter((c) => c.name === picks.cat);
  const one = picks.cat !== 'all';
  return `${one ? '' : '<p class="muted small view-hint">유형을 누르면 <strong>미도달 학생</strong>(그 유형 성취도가 기준 미만)이 보여요.</p>'}
  <div class="acc-list">${list.map((c) => {
    const allS = a.stuList.map((st) => ({ st, sc: st.cats.get(c.name) })).filter((x) => x.sc).map((x) => ({ ...x, v: accOf(x.sc) }));
    const low = allS.filter((x) => x.v < th).sort((x, y) => x.v - y.v || byNo(x.st, y.st));
    const pass = allS.filter((x) => x.v >= th).sort((x, y) => byNo(x.st, y.st));
    return `
    <details class="acc" data-cat="${esc(c.name)}"${one ? ' open' : ''}>
      <summary>
        <div class="acc-1"><span class="acc-name">${esc(c.name)}</span>${timeTag(c)}<span class="acc-val${c.acc < th ? ' bad' : ''}">${c.acc}%</span></div>
        <div class="acc-2">${mbar(c.acc, th)}${tixTag(c.tix)}<span class="acc-meta">${low.length ? `<b class="bad">미도달 ${low.length}명</b>` : '<span class="good">모두 도달</span>'} / ${allS.length}명</span></div>
      </summary>
      <div class="acc-body">
        ${low.length ? `${subH('low', '미도달', low.length, `성취도 ${th}% 미만`)}${whoList(low, 'low')}`
        : `<p class="muted small">이 유형은 모든 학생이 기준(${th}%) 이상이에요.</p>`}
        ${pass.length ? (one ? `${subH('ok', '도달', pass.length)}${whoList(pass, 'ok')}` : `<p class="muted small pass-line">도달 ${pass.length}명: ${pass.map(({ st }) => esc(st.name)).join(', ')}</p>`) : ''}
        ${slowHtml(c)}
        <p class="muted small">${c.ok} / ${c.n} 응답 정답${c.secN ? ` · 평균 풀이 시간 ${fmtSec(c.sec / c.secN)}` : ''}</p>
        <div class="acc-actions">
          ${low.length ? `<button class="small-btn" data-copy="${esc(low.map(({ st }) => `${st.no} ${st.name}`).join('\n'))}">미도달 명단 복사</button>` : ''}
          <button class="small-btn primary" data-supp="${esc(c.name)}">보충 문제지 만들기</button>
        </div>
      </div>
    </details>`;
  }).join('')}</div>`;
}

// 유형 펼치면: 목표 등급보다 느린 학생 (지수 큰 순). 정답률이 기준 이상인데 느리면 '연습 필요'
function slowHtml(c) {
  if (!state.tix) return '';
  if (!c.tix) return `<p class="muted small">풀이 시간: 푼 학생 10명 이상인 문항이 아직 없어 ${tixGrade}등급 기준을 못 정해요.</p>`;
  const slow = c.tixStu.filter((x) => isSlow(x.t.v)).sort((x, y) => y.t.v - x.t.v || byNo(x.st, y.st));
  return `<p class="small tix-line">${tixGrade}등급 기준 시간 대비 <b class="${isSlow(c.tix.v) ? 'slow' : 'fast'}">${fmtX(c.tix.v)}</b> <span class="muted">· 맞힌 풀이 ${c.tix.n}개 중 ${c.tix.ok}개 달성</span></p>
    ${slow.length ? `${subH('low', `${tixGrade}등급보다 느린 학생`, slow.length, '맞힌 문항 2개부터')}${whoList(slow.map(({ st, t }) => ({ st, extra: `<span class="who-v slow">${fmtX(t.v)}</span>` })), 'low')}`
      : c.tixStu.length ? `<p class="muted small">비교할 수 있는 ${c.tixStu.length}명 모두 ${tixGrade}등급 시간 안이에요.</p>` : ''}`;
}

// 학생별: 누르면(또는 위에서 고르면) 유형별 정답률
let stuSort = 'low', stuQuery = '';   // 기본: 정답률 낮은 학생부터 (사용자와 의논)
function stuHtml(a, th) {
  const one = picks.stu !== 'all';
  let list = one ? a.stuList.filter((st) => st.no === picks.stu) : a.stuList;
  if (stuSort === 'low') list = [...list].sort((x, y) => accOf(x) - accOf(y));
  if (stuSort === 'weak') list = [...list].sort((x, y) => y.weak - x.weak || accOf(x) - accOf(y));
  const order = new Map(a.catList.map((c, i) => [c.name, i]));
  return `${one ? '' : speedBoardHtml()}${one ? '' : `<div class="view-hint stu-head"><input id="stu-q" type="search" class="stu-q" placeholder="이름 · 학번 찾기" value="${esc(stuQuery)}" autocomplete="off">
      <select id="stu-sort" class="mini-select"><option value="no"${stuSort === 'no' ? ' selected' : ''}>학번순</option><option value="low"${stuSort === 'low' ? ' selected' : ''}>성취도 낮은순</option><option value="weak"${stuSort === 'weak' ? ' selected' : ''}>미도달 많은순</option></select></div>`}
  <div class="acc-list">${list.map((st) => {
    const v = accOf(st);
    const cats = [...st.cats].map(([name, c]) => ({ name, ...c, v: accOf(c) })).sort((x, y) => x.v - y.v || order.get(x.name) - order.get(y.name));
    return `
    <details class="acc" data-stu="${esc(st.no)}" data-q="${esc(st.no + ' ' + st.name)}"${one ? ' open' : ''}${!one && !stuMatch(st.no + ' ' + st.name) ? ' hidden' : ''}>
      <summary>
        <div class="acc-1"><span class="acc-name"><b>${esc(st.no)}</b> ${esc(st.name)}</span>${timeTag(st)}<span class="acc-val${v < th ? ' bad' : ''}">${v}%</span></div>
        <div class="acc-2">${mbar(v, th)}${tixTag(st.tixAll)}<span class="acc-meta">${st.weak ? `<b class="bad">미도달 ${st.weak}개 유형</b>` : '<span class="good">모든 유형 도달</span>'}</span></div>
      </summary>
      <div class="acc-body">
        <ul class="cat-rows">${cats.map((c) => `<li><span class="cr-name">${esc(c.name)}</span>${mbar(c.v, th)}<span class="cr-v${c.v < th ? ' bad' : ''}">${c.v}%</span><span class="muted small cr-n">${c.ok}/${c.n + missOf(c)}</span></li>`).join('')}</ul>
        ${practiceHtml(st, th)}
        <div class="acc-actions"><button class="small-btn" data-detail="${esc(st.no)}">틀린 문제 · 응시 기록</button></div>
      </div>
    </details>`;
  }).join('')}</div>`;
}

// 이번 주 속도 1·2·3등 (반마다) + 학년 1위 (039, 학생에게는 본인 것만 보임). 반 상자를 따름
function speedBoardHtml() {
  const rows = state.speed?.rows || [], cls = $('f-class').value;
  // 068: 줄마다 [.., 반 이름, 수업반 id] — 수업반에 든 학생은 수업반 안 등수
  const list = rows.filter((r) => cls === 'all' || (cls.startsWith('g:') ? r[6] === cls.slice(2) : !r[6] && classOf(r[0]) === cls));
  const w = state.speed?.week ? new Date(+new Date(state.speed.week) + 9 * 3600e3) : null;   // 한국 날짜로 읽기
  const by = new Map();
  const gName = (id) => { const g = state.groups.find((x) => x.id === id); return g ? gLabel(g) : null; };
  for (const r of list) { const c = r[6] ? gName(r[6]) || r[5] : classOf(r[0]); if (!by.has(c)) by.set(c, []); by.get(c).push(r); }
  const medal = (k) => `<span class="sb-m m${k}">${k}</span>`;
  return `<details class="speed-board"><summary><b>이번 주 속도 1·2·3등</b> <span class="muted small">${w ? `${w.getUTCMonth() + 1}/${w.getUTCDate()}(월)부터 · ` : ''}최근 2주 10문제 이상 맞힌 학생 중 · 학생은 본인 것만 봐요</span></summary>
    ${by.size ? [...by].map(([c, rs]) => `<div class="sb-row"><span class="sb-cls">${esc(c)}</span>${rs.filter((r) => r[2] <= 3).map((r) => `<button type="button" class="sb-who" data-goto-stu="${esc(r[0])}">${medal(r[2])}${esc(r[1] || r[0])}${r[3] ? '<span class="sb-top">학년 1위</span>' : ''}</button>`).join('')}</div>`).join('')
      : '<p class="muted small" style="margin:6px 0 0">아직 순위에 든 학생이 없어요. (최근 2주 동안 맞힌 문제가 10개 이상이어야 해요)</p>'}
</details>`;
}
const stuMatch = (t) => !stuQuery || t.replace(/\s/g, '').includes(stuQuery.replace(/\s/g, ''));
// 학생 펼치면: 정답률은 기준 이상인데 목표 등급보다 느린 유형 = 연습 필요
function practiceHtml(st, th) {
  if (!state.tix || !st.tix?.size) return '';
  const list = [...st.tix].map(([name, t]) => ({ name, t, sc: st.cats.get(name) })).filter((x) => x.sc && accOf(x.sc) >= th && isSlow(x.t.v)).sort((x, y) => y.t.v - x.t.v);
  return `<p class="small tix-line">연습 필요 <span class="muted">(맞히지만 ${tixGrade}등급보다 느림)</span>: ${list.length ? list.map((x) => `${esc(x.name)} <b class="slow">${fmtX(x.t.v)}</b>`).join(' · ') : '<span class="muted">없음</span>'}</p>`;
}
$('f-diff').addEventListener('change', renderDash);
for (const id of ['f-class', 'f-th']) $(id).addEventListener(id === 'f-th' ? 'input' : 'change', renderDash);
$('f-latest').addEventListener('change', async () => { try { await loadSummary(); fillFilters(); renderDash(); } catch (e) { fail(e); } });
$('f-pick').addEventListener('change', (e) => { picks[dashView] = e.target.value; renderDash(); });
$('btn-refresh').addEventListener('click', async () => { try { await loadAll(); fillFilters(); renderDash(); toast('새로고침했습니다'); } catch (e) { fail(e); } });
$('dash-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setDashView(b.dataset.view); });
$('dash-content').addEventListener('change', (e) => { if (e.target.id === 'stu-sort') { stuSort = e.target.value; renderDash(); } });
// 학생 찾기: 다시 그리지 않고 줄만 숨김(입력 중 글자 칸이 그대로 있게)
$('dash-content').addEventListener('input', (e) => {
  if (e.target.id !== 'stu-q') return;
  stuQuery = e.target.value.trim();
  $('dash-content').querySelectorAll('details[data-q]').forEach((d) => { d.hidden = !stuMatch(d.dataset.q); });
});
$('dash-content').addEventListener('click', async (e) => {
  const sup = e.target.closest('[data-supp]');
  if (sup) { openSetDialog(null, sup.dataset.supp); return; }
  const cp = e.target.closest('[data-copy]');
  if (cp) { try { await navigator.clipboard.writeText(cp.dataset.copy); toast('명단을 복사했습니다'); } catch { prompt('명단', cp.dataset.copy); } return; }
  const d = e.target.closest('[data-detail]');
  if (d) { openStudent(d.dataset.detail); return; }
  const wb = e.target.closest('[data-works]');
  if (wb) { showItemWorks(wb); return; }
  const ps = e.target.closest('[data-pick-set]');
  if (ps) { picks.set = ps.dataset.pickSet; renderDash(); return; }
  const g = e.target.closest('[data-goto-stu]');
  if (g) { picks.stu = g.dataset.gotoStu; setDashView('stu'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
});

// 수업 참여 점수(042): 평균 + 최근 수업 칩(누르면 깎인 이유)
function classLine(clog) {
  if (!clog?.length) return '';
  const setById = new Map(state.sets.map((x) => [x.id, x]));
  const ps = clog.map((x) => { const st = setById.get(x.set_id); return { x, st, p: classPoints(x, st?.problem_ids.length || 1) }; });
  const avg = ps.reduce((a, v) => a + v.p.total, 0) / ps.length;
  const md = (t) => { const d = new Date(Date.parse(t) + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  return `<p class="small cp-sum">수업 참여 평균 <b>${avg.toFixed(1)}</b> / 10 <span class="muted">(수업 ${ps.length}번)</span></p>
    <div class="cp-chips">${ps.slice(0, 8).map((v) => `<span class="cp-chip${v.p.total >= 10 ? ' full' : v.p.total <= 6 ? ' low' : ''}" title="${esc(`${v.st?.title || ''} · ${v.p.why.join(' · ') || '빠짐없이 참여'}`)}">${md(v.x.live_at)} <b>${v.p.total}</b></span>`).join('')}</div>
    ${ps.some((v) => v.p.why.length) ? `<p class="muted small" style="margin:2px 0 0">최근 깎인 이유: ${esc(ps.find((v) => v.p.why.length).p.why.join(' · '))}</p>` : ''}`;
}
// 관찰 메모 목록 (최근 것부터, 지우기)
function notesHtml(notes) {
  if (!notes.length) return '<p class="muted small" style="margin:4px 0 0">아직 메모가 없어요. 수업 화면에서 학생 풀이를 크게 볼 때도 남길 수 있어요.</p>';
  const setById = new Map(state.sets.map((x) => [x.id, x.title]));
  const md = (t) => { const d = new Date(Date.parse(t) + 9 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
  // 067 리모컨 관찰 칩: 칩마다 몇 번(많은 순)
  const tc = new Map(); for (const n of notes) if (n.tag) tc.set(n.tag, (tc.get(n.tag) || 0) + 1);
  const sum = tc.size ? `<p class="small note-sum">관찰 칩 ${[...tc].sort((a, b) => b[1] - a[1]).map(([t, c]) => `<span class="note-tag">${esc(t)} ${c}</span>`).join(' ')}</p>` : '';
  return sum + notes.map((n) => `<div class="note-item"><span class="note-d">${md(n.created_at)}</span><span class="note-b">${n.tag ? `<span class="note-tag">${esc(n.tag)}</span> ` : ''}${esc(n.body)}${n.ctx ? ` <span class="muted small">· ${esc(n.ctx)}</span>` : ''}${!n.ctx && n.set_id && setById.get(n.set_id) ? ` <span class="muted small">· ${esc(setById.get(n.set_id))}</span>` : ''}</span><button type="button" class="link small danger" data-del-note="${esc(String(n.id))}" data-no="${esc(n.student_no)}">지우기</button></div>`).join('');
}
// 유형별 연습(037): 정답률과 따로 한 줄 — 푼 문제 수 · 맞힌 비율 · 최근 7일
function pracLine(prac) {
  if (!prac?.length) return '';
  const pids = new Set(prac.map((t) => t.problem_id)), ok = prac.filter((t) => t.is_correct).length;
  const wk = prac.filter((t) => Date.now() - new Date(t.created_at) < 7 * 864e5).length;
  const cats = new Map();
  for (const t of prac) { const c = state.problems.find((p) => p.id === t.problem_id)?.category; if (c) cats.set(c, (cats.get(c) || 0) + 1); }
  const top = [...cats].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, n]) => `${esc(c)} ${n}`).join(' · ');
  return `<p class="small prac-sum">유형별 연습 <b>${prac.length}번</b> (${pids.size}문제) · 맞힘 ${pct(ok, prac.length)}%${wk ? ` · 최근 7일 ${wk}번` : ''} <span class="muted">(처음 답은 성취도에 들어감${top ? ` · ${top}` : ''})</span></p>`;
}
async function openStudent(no) {
  const th = threshold();
  let src;
  let tries;
  let prac = [];
  let clog = [], notes = [];
  try { [src, tries, prac, clog, notes] = await Promise.all([getDetail('stu:' + no, { student_no: no }), api.listTwinTries({ student_no: no }).catch(() => []), api.listPracticeTries({ student_no: no }).catch(() => []),
    api.listClassLog(no).catch(() => []), api.listNotes(no).catch(() => [])]); } catch (e) { fail(e); return; }
  const tw = new Map(tries.map((t) => [t.problem_id, t.is_correct || t.review_ok === true]));   // 비슷한 문제 또는 3일 뒤 복습으로 해결
  const a = analyze(src);
  const s = a.stuList.find((x) => x.no === no);
  if (!s) return;
  const sa = analyze(state.summary).stuList.find((x) => x.no === no) || s;   // 성취도 · 유형별은 요약으로 (심화 처음 답 · 안 푼 심화 포함, 학생별 목록과 같은 숫자)
  const pmap = new Map(state.problems.map((p) => [p.id, p]));
  const smap = new Map(state.sets.map((x) => [x.id, x.title]));
  const rows = a.rows.filter((r) => r.student_no === no);
  const atts = new Map();
  for (const r of rows) {
    const t = atts.get(r.attempt_id) || { set: smap.get(r.set_id) || '(삭제된 문제지)', at: r.created_at, ok: 0, n: 0 };
    t.n++; if (r.is_correct) t.ok++;
    atts.set(r.attempt_id, t);
  }
  // 틀린 문제: 유형별로 접어 둠, 펼치면 한 줄씩(문제지 · 번호 · 학생 답 / 정답), 줄을 누르면 문제 (사용자와 의논)
  const wrong = rows.filter((r) => !r.is_correct && pmap.has(r.problem_id)).sort((x, y) => y.created_at.localeCompare(x.created_at));
  const setById = new Map(state.sets.map((x) => [x.id, x]));
  const wg = new Map();
  for (const r of wrong) { const c = pmap.get(r.problem_id).category; if (!wg.has(c)) wg.set(c, []); wg.get(c).push(r); }
  const twChip = (pid) => (tw.get(pid) === true ? ' <span class="tw-chip ok">해결 ✓</span>' : tw.get(pid) === false ? ' <span class="tw-chip no">해결 못 함</span>' : '');
  const twPids = [...new Set(wrong.map((r) => r.problem_id))].filter((pid) => state.twins.has(pid));
  const twOk = twPids.filter((pid) => tw.get(pid) === true).length, twTried = twPids.filter((pid) => tw.has(pid)).length;
  const wline = (r) => { const p = pmap.get(r.problem_id), st = setById.get(r.set_id);
    return `<details class="wr-item"><summary><span class="wr-where">${esc(smap.get(r.set_id) || '(삭제된 문제지)')} · <b>${esc(st ? probLabel(st, r.problem_id) : (p.label || '?'))}번</b>${twChip(r.problem_id)}</span>
      <span class="wr-ans">학생 답 ${esc(answerText(p, r.given) || '빈칸')} / 정답 <b>${esc(answerText(p, p.answer))}</b></span></summary>
      <div class="wr-body"><p class="item-body">${fracText(p.body)}</p></div></details>`; };
  const attList = [...atts.values()].sort((x, y) => y.at.localeCompare(x.at));
  const attLine = (t) => `<li><span class="grow">${esc(t.set)}</span><span class="muted small">${fmtDate(t.at)}</span><strong>${t.ok}/${t.n}</strong></li>`;
  const cats = [...sa.cats].map(([name, c]) => ({ name, ...c, acc: accOf(c) })).sort((x, y) => x.acc - y.acc);
  $('student-detail').innerHTML = `
    <h2>${esc(s.name)} <span class="muted small">${esc(s.no)}</span></h2>
    <div class="card-head" style="margin:0 0 8px">
      <p style="margin:0">성취도 <strong>${accOf(sa)}%</strong> <span class="muted small">(${sa.ok} / ${sa.n + missOf(sa)} · ${ACC_NOTE})</span></p>
      <button class="auto" data-reset-pin="${esc(s.no)}" data-name="${esc(s.name)}">비밀번호 초기화</button>
    </div>
    <h3>유형별</h3>
    <div class="bars">${cats.map((c) => `
      <div class="bar-row${wg.has(c.name) ? ' has-wrong' : ''}" data-open-wrong="${esc(c.name)}"><div class="name">${esc(c.name)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${c.acc}%"></div><div class="bar-thresh" style="left:${th}%"></div></div>
        <div class="val"><span class="pct">${c.acc}%</span> <span class="muted small">(${c.ok}/${c.n + missOf(c)})</span> ${c.acc < th ? '<span class="flag">⚠</span>' : ''}</div></div>`).join('')}</div>
    <p class="muted small" style="margin:4px 0 0">유형을 누르면 그 유형의 틀린 문제가 펼쳐져요.</p>
    ${pracLine(prac)}
    ${classLine(clog)}
    <h3 style="margin-top:16px">관찰 메모 <span class="muted small">세특 근거 · 학생에게 안 보여요</span></h3>
    <form class="note-add" data-note-for="${esc(s.no)}" autocomplete="off"><input type="text" maxlength="500" placeholder="예: 중복조합을 공 나누기로 설명함" aria-label="관찰 메모"><button type="submit" class="small-btn primary">남기기</button></form>
    <div class="note-list">${notesHtml(notes)}</div>
    <h3 style="margin-top:16px">틀린 문제 (${wrong.length})</h3>
    ${twPids.length ? `<p class="small tw-sum" style="margin:0 0 6px">오답노트 해결 <b class="good">${twOk}</b> / ${twPids.length} <span class="muted">(비슷한 문제 있는 문항 · 풀어 봄 ${twTried})</span></p>` : ''}
    ${wrong.length ? [...wg.entries()].sort((x, y) => y[1].length - x[1].length).map(([c, list]) => `
      <details class="wrong-group" data-cat="${esc(c)}"><summary>${esc(c)} <span class="pill bad">✗ ${list.length}문항</span></summary>
        <div class="wr-list">${list.map(wline).join('')}</div></details>`).join('') : '<p class="muted">없음</p>'}
    <h3 style="margin-top:16px">응시 기록 <span class="muted small">최근 것부터</span></h3>
    <ul class="list">${attList.slice(0, 5).map(attLine).join('')}</ul>
    ${attList.length > 5 ? `<ul class="list hidden att-more">${attList.slice(5).map(attLine).join('')}</ul><button type="button" class="link small att-more-btn">더 보기 (${attList.length - 5}회 더)</button>` : ''}`;
  $('dlg-student').showModal();
}
$('student-detail').addEventListener('submit', async (e) => {
  const f = e.target.closest('[data-note-for]');
  if (!f) return;
  e.preventDefault();
  const inp = f.querySelector('input'), body = inp.value.trim(), no = f.dataset.noteFor;
  if (!body) return;
  try { await api.addNote(no, null, body); inp.value = ''; $('student-detail').querySelector('.note-list').innerHTML = notesHtml(await api.listNotes(no)); toast('메모를 남겼어요'); } catch (err) { fail(err); }
});
$('student-detail').addEventListener('click', async (e) => {
  const dn = e.target.closest('[data-del-note]');
  if (dn) {
    if (!confirm('이 메모를 지울까요?')) return;
    try { await api.deleteNote(Number(dn.dataset.delNote)); $('student-detail').querySelector('.note-list').innerHTML = notesHtml(await api.listNotes(dn.dataset.no)); } catch (err) { fail(err); }
    return;
  }
  const mb = e.target.closest('.att-more-btn');
  if (mb) { mb.previousElementSibling.classList.remove('hidden'); mb.remove(); return; }
  const ow = e.target.closest('[data-open-wrong]');
  if (ow) {
    const g = [...$('student-detail').querySelectorAll('.wrong-group')].find((d) => d.dataset.cat === ow.dataset.openWrong);
    if (g) { g.open = true; g.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    return;
  }
  const b = e.target.closest('[data-reset-pin]');
  if (!b) return;
  if (!confirm(`${b.dataset.name}(${b.dataset.resetPin}) 학생의 비밀번호를 초기화할까요?\n학생이 다음에 로그인할 때 새 비밀번호를 정합니다. 풀이 기록은 그대로 남습니다.`)) return;
  try { await api.resetStudentPin(b.dataset.resetPin); toast('비밀번호를 초기화했습니다'); } catch (err) { fail(err); }
});

// ---------------- 학생 (가입 받기 · 학생 목록) ----------------
const NEW_MS = 2 * 864e5;
async function renderStudents() {
  $('signup-box').innerHTML = '<span class="muted">불러오는 중…</span>';
  $('stu-list').innerHTML = '';
  try {
    const [until, list] = await Promise.all([api.getSignup(), api.listStudents()]);
    const open = until && new Date(until) > new Date();
    const when = (d) => { d = new Date(d); return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]}) ${d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`; };
    $('signup-box').innerHTML = open
      ? `<span class="dot on"></span><div class="grow"><strong>가입 받는 중</strong><div class="small muted">${esc(when(until))} 자동 닫힘</div></div>
         <button id="btn-signup" class="small-btn" data-open="0">닫기</button>`
      : `<span class="dot"></span><div class="grow"><strong>가입 닫힘</strong></div>
         <button id="btn-signup" class="small-btn primary" data-open="1">가입 받기 열기</button>`;
    const now = Date.now();
    const isNew = (st) => st.created_at && now - new Date(st.created_at) < NEW_MS;
    const shown = $('stu-new-only').checked ? list.filter(isNew) : list;
    $('stu-title').textContent = `가입한 학생 ${list.length}명`;
    $('stu-list').innerHTML = shown.map((st) => `
      <li class="stu-li">
        <div class="stu-line1"><strong>${esc(st.student_no)}</strong> <span>${esc(st.student_name)}</span>
          <button class="small-btn" data-edit-stu="${esc(st.student_no)}" data-name="${esc(st.student_name)}">수정</button>
          ${st.has_pin ? `<button class="small-btn" data-reset="${esc(st.student_no)}" data-name="${esc(st.student_name)}">비밀번호 초기화</button>` : ''}
          <button class="small-btn danger" data-del-stu="${esc(st.student_no)}" data-name="${esc(st.student_name)}">삭제</button></div>
        <div class="stu-line2 muted small">${isNew(st) ? '<span class="pill new-pill">새로 가입</span>' : ''}${!st.has_pin ? '<span class="pill">비밀번호 초기화됨</span>' : ''}${st.locked ? '<span class="pill warn-pill">잠김</span>' : ''}
          <span>${st.created_at ? esc(fmtDate(st.created_at)) + ' 가입' : ''}</span></div></li>`).join('')
      || `<li class="muted">${list.length ? '최근 2일 안에 가입한 학생이 없어요.' : '아직 가입한 학생이 없어요.'}</li>`;
  } catch (e) { $('signup-box').innerHTML = ''; fail(e); }
}
$('signup-box').addEventListener('click', async (e) => {
  const b = e.target.closest('#btn-signup');
  if (!b) return;
  b.disabled = true;
  try {
    const open = b.dataset.open === '1';
    await api.setSignup(open);
    toast(open ? '가입 받기를 열었어요 (24시간 뒤 저절로 닫힘)' : '가입 받기를 닫았어요');
    renderStudents();
  } catch (err) { fail(err); b.disabled = false; }
});
$('stu-new-only').addEventListener('change', renderStudents);

// 동료 교사 (담당 교사만 봄)
async function renderColleagues() {
  $('col-error').textContent = '';
  try {
    const list = (await api.listTeachers()).filter((t) => t.role === 'viewer');
    $('col-title').textContent = `동료 교사 ${list.length}명`;
    $('col-list').innerHTML = list.map((t) => {
      const byName = t.email.endsWith(COLLEAGUE_DOMAIN);
      const who = t.name || t.email.split('@')[0];
      return `
      <li class="stu-li"><div class="stu-line1"><strong>${esc(who)}</strong>${byName ? '' : ` <span class="muted small">${esc(t.email)}</span>`}
        <span class="col-acts">${t.has_account ? `<button class="small-btn" data-col-pw="${esc(t.email)}" data-col-who="${esc(who)}">비밀번호 초기화</button>` : ''}
        <button class="small-btn danger" data-col-del="${esc(t.email)}" data-col-who="${esc(who)}">빼기</button></span></div>
        <div class="stu-line2 small">${t.has_account ? `<span class="pill">로그인: ${byName ? `이름 '${esc(who)}'` : '이메일'}</span>` : '<span class="pill warn-pill">계정 없음</span> <span class="muted">빼고 이름으로 다시 추가해 주세요</span>'}</div></li>`;
    }).join('') || '<li class="muted small">아직 없어요. 이름과 처음 비밀번호를 넣어 추가하세요.</li>';
  } catch (e) { $('col-error').textContent = e.message; }
}
$('form-col').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('col-error').textContent = '';
  const name = $('col-name').value.replace(/\s/g, '');
  try {
    await api.createColleague(name, $('col-pw').value);
    $('col-name').value = ''; $('col-pw').value = '';
    toast(`${name} 선생님을 추가했어요`); renderColleagues();
  } catch (err) { $('col-error').textContent = err.message; }
});
$('col-list').addEventListener('click', async (e) => {
  const p = e.target.closest('[data-col-pw]');
  if (p) {
    const pw = prompt(`${p.dataset.colWho} 선생님의 새 비밀번호 (6글자 이상)`);
    if (pw == null) return;
    try { await api.resetColleaguePw(p.dataset.colPw, pw.trim()); toast('비밀번호를 바꿨어요'); } catch (err) { $('col-error').textContent = err.message; }
    return;
  }
  const b = e.target.closest('[data-col-del]');
  if (!b) return;
  const byName = b.dataset.colDel.endsWith(COLLEAGUE_DOMAIN);
  if (!confirm(`${b.dataset.colWho} 선생님을 동료 교사에서 뺄까요?\n(더 이상 교무실에 들어올 수 없어요${byName ? '. 로그인 계정도 지워요' : ''})`)) return;
  try { await api.removeColleague(b.dataset.colDel); toast('뺐어요'); renderColleagues(); } catch (err) { $('col-error').textContent = err.message; }
});
// 내 비밀번호 바꾸기 (동료 교사가 처음 비밀번호를 바꿀 때)
$('btn-my-pw').addEventListener('click', () => { $('form-my-pw').reset(); $('mp-error').textContent = ''; $('dlg-my-pw').showModal(); });
$('form-my-pw').addEventListener('submit', async (e) => {
  e.preventDefault();
  const a = $('mp-1').value, b = $('mp-2').value;
  if (a !== b) { $('mp-error').textContent = '두 비밀번호가 달라요.'; return; }
  try { await api.changeMyPassword(a); $('dlg-my-pw').close(); toast('비밀번호를 바꿨어요'); } catch (err) { $('mp-error').textContent = err.message; }
});
$('stu-list').addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-edit-stu]');
  if (ed) {
    editingStu = ed.dataset.editStu;
    $('e-no').value = ed.dataset.editStu; $('e-name').value = ed.dataset.name; $('e-error').textContent = '';
    $('dlg-stu').showModal();
    return;
  }
  const r = e.target.closest('[data-reset]'), d = e.target.closest('[data-del-stu]');
  try {
    if (r) {
      if (!confirm(`${r.dataset.name}(${r.dataset.reset}) 학생의 비밀번호를 초기화할까요?\n학생이 다음에 로그인할 때 새 비밀번호를 정합니다. 풀이 기록은 그대로 남습니다.`)) return;
      await api.resetStudentPin(r.dataset.reset); toast('비밀번호를 초기화했습니다');
    } else if (d) {
      if (!confirm(`${d.dataset.name}(${d.dataset.delStu}) 학생을 삭제할까요?\n이 학생의 풀이 기록(문제지 · 연습 · 수행평가 · 이해 표시)도 모두 지워지고 되돌릴 수 없어요.\n비밀번호를 잊은 거라면 '비밀번호 초기화'를 쓰세요.`)) return;
      await api.deleteStudent(d.dataset.delStu); toast('삭제했습니다');
    } else return;
    renderStudents();
  } catch (err) { fail(err); }
});

let editingStu = null;
$('form-stu').addEventListener('submit', async (e) => {
  e.preventDefault();
  const no = $('e-no').value.trim(), name = $('e-name').value.trim();
  if (no !== editingStu && !confirm(`학번을 ${editingStu} → ${no}(으)로 바꿀까요?\n풀이 기록도 새 학번으로 옮겨집니다.`)) return;
  try {
    await api.updateStudent(editingStu, no, name);
    $('dlg-stu').close(); toast('학생 정보를 고쳤습니다');
    await loadAll(); renderStudents();
  } catch (err) { $('e-error').textContent = err.message; }
});

// ---------------- 문제 은행 ----------------
function categories() { return [...new Set(state.problems.map((p) => p.category))].sort((a, b) => a.localeCompare(b, 'ko')); }

// 055: 문제가 많아도 가볍게 — 50개씩 [더 보기], 그림은 보이는 문제만 따로 받음(목록엔 has_img만)
const BANK_PAGE = 50;
let bankShown = BANK_PAGE;
const bankImgs = new Map();   // 문제 id → 그림 주소
function renderBank() {
  const keep = $('bank-filter').value;
  $('bank-filter').innerHTML = '<option value="all">전체 유형</option>' + categories().map((c) => `<option>${esc(c)}</option>`).join('');
  if ([...$('bank-filter').options].some((o) => o.value === keep)) $('bank-filter').value = keep;
  const f = $('bank-filter').value;
  const list = state.problems.filter((p) => f === 'all' || p.category === f);
  $('bank-count').textContent = `${list.length}문항`;
  const shown = list.slice(0, bankShown);
  $('bank-list').innerHTML = shown.map((p) => `
    <li class="problem-li"><div class="grow">
      <div class="meta"><span class="pill blue">${esc(p.category)}</span><span class="pill">${p.kind === 'choice' ? '객관식' : '단답형'}</span>${p.label ? `<span class="pill">학습지 ${esc(p.label)}번</span>` : ''}<span class="pill diff-pill" title="난이도">${stars(p.difficulty)}</span>${p.practice ? `<span class="pill prac-pill" title="학생 유형별 연습에 보임">연습 · ${esc(p.subject || '확률과 통계')}</span>` : ''}</div>
      <div class="body">${fracText(p.body)}</div>
      ${p.image_url ? imgHtml(p.image_url, 'thumb') : bankImgs.has(p.id) ? imgHtml(bankImgs.get(p.id), 'thumb') : p.has_img ? `<div class="thumb-wait muted small" data-img-for="${esc(p.id)}">그림 불러오는 중…</div>` : ''}
      ${p.kind === 'choice' ? `<div class="small muted">${(p.choices || []).map((c, i) => `${CHOICE_MARKS[i]} ${fracText(c)}`).join('&nbsp;&nbsp; ')}</div>` : ''}
      <div class="small">정답: <strong>${esc(answerText(p, p.answer))}</strong></div>
      ${twinLine(p)}</div>
      <div class="li-actions"><button data-edit="${esc(p.id)}">수정</button><button class="danger" data-del="${esc(p.id)}">삭제</button></div></li>`).join('')
    || '<li class="muted">문제가 없습니다. ‘문제 추가’로 시작하세요.</li>';
  if (list.length > shown.length) $('bank-list').insertAdjacentHTML('beforeend', `<li class="bank-more"><button type="button" class="soft" data-bank-more>더 보기 (${shown.length} / ${list.length})</button></li>`);
  const need = [...$('bank-list').querySelectorAll('[data-img-for]')].map((x) => x.dataset.imgFor);
  if (need.length) api.getProblems(need).then((rows) => {
    for (const r of rows) {
      bankImgs.set(r.id, r.image_url);
      const el = $('bank-list').querySelector(`[data-img-for="${r.id}"]`);
      if (el) el.outerHTML = imgHtml(r.image_url, 'thumb') || '';
    }
  }).catch(() => {});
}
// 오답노트 '비슷한 문제'(쌍둥이): 원래 문제 아래 한 줄 + 수정 · 삭제 / 없으면 [+ 비슷한 문제]
function twinLine(p) {
  const t = state.twins.get(p.id);
  if (!t) return `<div class="twin-line"><button type="button" class="link small" data-twin-new="${esc(p.id)}">+ 비슷한 문제(오답노트용) 만들기</button></div>`;
  return `<div class="twin-line"><span class="pill tw-pill">비슷한 문제</span> <span class="small">${esc(short(t.body, 50))} · 정답 <b>${esc(answerText(t, t.answer))}</b></span>
    <span class="twin-acts"><button type="button" class="link small" data-twin-edit="${esc(p.id)}">수정</button><button type="button" class="link small danger-link" data-twin-del="${esc(t.id)}">삭제</button></span></div>`;
}
$('bank-filter').addEventListener('change', () => { bankShown = BANK_PAGE; renderBank(); });
$('bank-list').addEventListener('click', async (e) => {
  if (e.target.closest('[data-bank-more]')) { bankShown += BANK_PAGE * 2; renderBank(); return; }
  const tn = e.target.closest('[data-twin-new]');
  if (tn) { const o = state.problems.find((p) => p.id === tn.dataset.twinNew); openProblemDialog(null, o); return; }
  const te = e.target.closest('[data-twin-edit]');
  if (te) { const o = state.problems.find((p) => p.id === te.dataset.twinEdit); openProblemDialog(state.twins.get(o.id), o); return; }
  const td = e.target.closest('[data-twin-del]');
  if (td) {
    if (confirm('이 비슷한 문제를 삭제할까요?\n학생들이 푼 오답노트 기록도 함께 지워집니다.')) {
      try { await api.deleteProblem(td.dataset.twinDel); await loadAll(); renderBank(); toast('삭제했습니다'); } catch (err) { fail(err); }
    }
    return;
  }
  const ed = e.target.closest('[data-edit]');
  if (ed) openProblemDialog(state.problems.find((p) => p.id === ed.dataset.edit));
  const del = e.target.closest('[data-del]');
  if (del && confirm('이 문제를 삭제할까요?\n문제지에서도 빠지고, 이 문제에 대한 학생 풀이 기록도 함께 삭제됩니다.')) {
    try { await api.deleteProblem(del.dataset.del); await loadAll(); renderBank(); toast('삭제했습니다'); } catch (err) { fail(err); }
  }
});

let editingProblem = null, twinOrig = null;   // twinOrig: 비슷한 문제를 만들거나 고치는 중이면 원래 문제
$('p-choices').innerHTML = CHOICE_MARKS.map((m, i) => `<input type="text" data-ch="${i}" placeholder="${m}">`).join('');
function syncKind() {
  const choice = $('p-kind').value === 'choice';
  $('p-choice-box').classList.toggle('hidden', !choice);
  $('p-short-box').classList.toggle('hidden', choice);
}
$('p-kind').addEventListener('change', syncKind);
async function openProblemDialog(p, orig = null) {
  // 055: 목록엔 해설 · 힌트 · 그림이 없음 → 고치기 전에 그 문제 전체를 받음
  if (p && !('explanation' in p)) {
    try { const [full] = await api.getProblems([p.id]); if (full) p = full; } catch (e) { fail(e); return; }
  }
  editingProblem = p || null; twinOrig = orig;
  $('dlg-problem-title').textContent = orig ? (p ? '비슷한 문제 수정' : '비슷한 문제 만들기') : p ? '문제 수정' : '문제 추가';
  $('cat-options').innerHTML = categories().map((c) => `<option value="${esc(c)}">`).join('');
  $('p-cat').value = orig ? orig.category : p?.category || ($('bank-filter').value !== 'all' ? $('bank-filter').value : '');
  $('p-label').value = p?.label || '';
  $('p-diff').value = String(p?.difficulty || orig?.difficulty || localStorage.getItem('math-quiz-teacher-diff') || 2);
  $('p-kind').value = p?.kind || orig?.kind || 'choice';
  $('p-twin-note').classList.toggle('hidden', !orig);
  // 연습 문제 (037): 쌍둥이는 연습이 될 수 없음
  $('p-prac-box').classList.toggle('hidden', !!orig);
  $('p-subj').innerHTML = SUBJECTS.map((x) => `<option>${esc(x)}</option>`).join('');
  $('p-prac').checked = !orig && !!p?.practice;
  $('p-subj').value = p?.subject || localStorage.getItem('math-quiz-teacher-prac-subj') || '확률과 통계';
  $('p-subj-wrap').classList.toggle('hidden', !$('p-prac').checked);
  if (orig) $('p-twin-note').innerHTML = `오답노트용 비슷한 문제예요. 원래 문제: <b>${esc(short(orig.body, 60))}</b><br>문제지에는 들어가지 않고, 이 문제를 틀린 학생이 해설을 본 뒤 1번 풀어요.`;
  $('p-body').value = p?.body || '';
  document.querySelectorAll('#p-choices input').forEach((inp, i) => { inp.value = p?.choices?.[i] ?? ''; });
  $('p-answer-choice').value = p?.kind === 'choice' ? p.answer : '1';
  $('p-answer-short').value = p?.kind === 'short' ? p.answer : '';
  $('p-exp').value = p?.explanation || '';
  $('p-hint1').value = p?.hints?.[0] || ''; $('p-hint2').value = p?.hints?.[1] || '';
  $('p-error').textContent = '';
  imgState = { url: p?.image_url || null, blob: null };
  $('p-img-file').value = '';
  showImgPreview();
  syncKind();
  $('dlg-problem').showModal();
}
$('btn-new-problem').addEventListener('click', () => openProblemDialog(null));
$('p-prac').addEventListener('change', () => $('p-subj-wrap').classList.toggle('hidden', !$('p-prac').checked));
$('form-problem').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kind = $('p-kind').value;
  const choices = [...document.querySelectorAll('#p-choices input')].map((i) => i.value.trim());
  const p = {
    id: editingProblem?.id, category: $('p-cat').value.trim(), kind, body: $('p-body').value.trim(),
    choices: kind === 'choice' ? choices : null,
    answer: kind === 'choice' ? $('p-answer-choice').value : $('p-answer-short').value.trim(),
    explanation: $('p-exp').value.trim() || null,
    hints: [$('p-hint1').value.trim(), $('p-hint2').value.trim()].filter(Boolean),
    label: $('p-label').value.trim() || null,
    difficulty: Number($('p-diff').value) || 2,
    practice: !twinOrig && $('p-prac').checked, subject: $('p-subj').value,
  };
  if (p.practice) localStorage.setItem('math-quiz-teacher-prac-subj', p.subject);
  if (twinOrig) { p.twin_of = twinOrig.id; p.category = twinOrig.category; } else localStorage.setItem('math-quiz-teacher-diff', String(p.difficulty));
  if (kind === 'choice' && choices.some((c) => !c)) { $('p-error').textContent = '보기 5개를 모두 입력하세요.'; return; }
  if (!p.answer) { $('p-error').textContent = '정답을 입력하세요.'; return; }
  const btn = e.submitter || $('form-problem').querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    if (imgState.blob) { $('p-error').textContent = '그림 올리는 중…'; p.image_url = await api.uploadImage(imgState.blob); } else p.image_url = imgState.url;
    $('p-error').textContent = '';
    await api.saveProblem(p); bankImgs.clear(); await loadAll(); $('dlg-problem').close(); renderBank(); toast('저장했습니다'); } catch (err) { $('p-error').textContent = err.message; } finally { btn.disabled = false; }
});

// 문제 그림 선택 / 미리보기 / 빼기
let imgState = { url: null, blob: null };
let previewUrl = null;
function showImgPreview() {
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
  const src = imgState.blob ? (previewUrl = URL.createObjectURL(imgState.blob)) : imgState.url;
  $('p-img-preview').classList.toggle('hidden', !src);
  if (src) $('p-img-preview').src = src; else $('p-img-preview').removeAttribute('src');
  $('p-img-remove').classList.toggle('hidden', !src);
}
$('p-img-file').addEventListener('change', async () => {
  const f = $('p-img-file').files[0];
  if (!f) return;
  try {
    $('p-error').textContent = '그림 준비 중…';
    imgState = { url: null, blob: await resizeImage(f) };
    $('p-error').textContent = '';
    showImgPreview();
  } catch { $('p-error').textContent = '그림을 읽을 수 없습니다. 다른 사진으로 시도해 주세요.'; }
});
$('p-img-remove').addEventListener('click', () => { imgState = { url: null, blob: null }; $('p-img-file').value = ''; showImgPreview(); });

// 여러 문제 붙여넣기
let bulkRows = [];
function parseBulk(text) {
  const rows = [], errors = [];
  text.split(/\r?\n/).forEach((line, idx) => {
    if (!line.trim()) return;
    const c = line.split('\t').map((x) => x.trim());
    if (idx === 0 && c[0] === '유형') return;
    const kindRaw = c[1] || '';
    const kind = /객관|choice/i.test(kindRaw) ? 'choice' : /단답|주관|short/i.test(kindRaw) ? 'short' : null;
    const choices = c.slice(3, 8);
    const row = { category: c[0], kind, body: c[2], choices: kind === 'choice' ? choices : null, answer: c[8] || '', explanation: c[9] || null, image_url: c[10] || null };
    let err = '';
    if (!row.category || !row.body) err = '유형/문제가 비어 있음';
    else if (!kind) err = '형식은 객관식 또는 단답형';
    else if (!row.answer) err = '정답이 비어 있음';
    else if (kind === 'choice' && choices.filter(Boolean).length !== 5) err = '객관식 보기 5개 필요';
    else if (kind === 'choice' && !/^[1-5]$/.test(row.answer)) err = '객관식 정답은 1~5';
    else if (row.image_url && !/^https?:\/\//i.test(row.image_url)) err = '그림 주소는 http(s):// 로 시작해야 함';
    if (err) errors.push(`${idx + 1}번째 줄: ${err}`); else rows.push(row);
  });
  return { rows, errors };
}
$('btn-bulk').addEventListener('click', () => { $('bulk-text').value = ''; $('bulk-preview').textContent = ''; $('btn-bulk-save').disabled = true; $('dlg-bulk').showModal(); });
$('bulk-text').addEventListener('input', () => {
  const { rows, errors } = parseBulk($('bulk-text').value);
  bulkRows = rows;
  $('bulk-preview').innerHTML = `추가할 문제 <strong>${rows.length}</strong>개` + (errors.length ? `<div class="error">${errors.slice(0, 8).map(esc).join('<br>')}${errors.length > 8 ? '<br>…' : ''}</div>` : '');
  $('btn-bulk-save').disabled = rows.length === 0 || errors.length > 0;
});
$('form-bulk').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await api.insertProblems(bulkRows); await loadAll(); $('dlg-bulk').close(); renderBank(); toast(`${bulkRows.length}문항을 추가했습니다`); } catch (err) { $('bulk-preview').innerHTML = `<div class="error">${esc(err.message)}</div>`; }
});

// ---------------- 문제지 ----------------

const SUBJ_SHORT = { '확률과 통계': '확통', '미적분Ⅰ': '미적Ⅰ', '미적분Ⅱ': '미적Ⅱ' };   // 문제지 목록 한 줄에 들어가게
function renderSets() {
  const takers = new Map();
  for (const r of state.summary) { if (!takers.has(r.set_id)) takers.set(r.set_id, new Set()); takers.get(r.set_id).add(r.student_no); }
  const subj = (s) => s.subject || '확률과 통계';
  const subjects = [...new Set([...SUBJECTS, ...state.sets.map(subj)])];
  const selS = $('ts-subject').value || 'all', selO = $('ts-open').value || 'all';
  $('ts-subject').innerHTML = ['all', ...subjects].map((x) => `<option value="${esc(x)}"${x === selS ? ' selected' : ''}>${x === 'all' ? '전체' : esc(x)} (${state.sets.filter((s) => x === 'all' || subj(s) === x).length})</option>`).join('');
  const list = state.sets.filter((s) => (selS === 'all' || subj(s) === selS) && (selO === 'all' || (selO === 'open') === !!s.is_open)).sort(setSort);
  const grouped = new Set(list.map(kindOf)).size > 1;   // 종류가 섞이면 종류마다 작은 제목 (학생 목록과 같은 순서)
  const info = (s) => `${s.problem_ids.length}문항${s.example_ids?.length ? ` + 예제 ${s.example_ids.length}` : ''}${s.challenge_ids?.length ? ` + 심화 ${s.challenge_ids.length}` : ''} · ${takers.get(s.id)?.size || 0}명`;
  const sw = (s) => `<button class="sw ${s.is_open ? 'on' : ''}" data-toggle="${esc(s.id)}" aria-pressed="${!!s.is_open}" title="눌러서 공개/비공개 바꾸기"><span class="sw-knob"></span>${s.is_open ? '공개' : '비공개'}</button>`;
  const btns = (s, noLive) => `${noLive && !s.live_on ? '' : `<button class="link small${s.live_on ? ' live-link' : ''}" data-live="${esc(s.id)}">${s.live_on ? '수업 화면' : '수업'}</button>`}<button class="link small" data-edit="${esc(s.id)}">수정</button><button class="link small danger" data-del="${esc(s.id)}">삭제</button>`;
  const liveTag = (s) => (s.live_on ? '<span class="live-tag"><span class="live-dot"></span>수업 중</span> ' : '');
  const row = (s, inner) => `<li class="tset">
      <div class="tset-1"><strong class="tset-title">${liveTag(s)}${esc(s.title)}</strong>${sw(s)}</div>
      <div class="tset-2"><span class="muted small grow">${inner ? '' : `${selS === 'all' ? esc(SUBJ_SHORT[subj(s)] || subj(s)) + ' · ' : ''}${esc(kindOf(s))} · `}${info(s)}</span>${btns(s)}</div></li>`;
  // 단원 문제집: 회가 많아져도 짧게 — 단원 · STEP마다 한 줄(공개 n/m + 한꺼번에 공개), 누르면 회 목록
  const opened = stepOpen();
  const CAR = '<svg class="tstep-car" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const bulkSw = (k, on, n) => `<button class="sw ${on === n ? 'on' : on ? 'part' : ''}" data-bulk="${esc(k)}" title="한꺼번에 공개/비공개"><span class="sw-knob"></span>${on === n ? '모두 공개' : on ? `공개 ${on}/${n}` : '비공개'}</button>`;
  const step = (k) => {
    const g = list.filter((x) => stepKey(x) === k), s0 = g[0], on = g.filter((x) => x.is_open).length, open = opened.has(k);
    return `<li class="tstep${open ? ' open' : ''}">
      <div class="tstep-1"><button class="tstep-head" data-step="${esc(k)}" aria-expanded="${open}">${CAR}
        <span class="tstep-t"><strong>STEP ${s0.series_step}</strong><span class="muted small">${g.length}회${g.some((x) => x.live_on) ? ' · 수업 중' : ''}</span></span></button>
        ${bulkSw(k, on, g.length)}</div>
      ${open ? `<ul class="tstep-list">${g.map((s) => `<li class="tser"><span class="tser-no">${liveTag(s)}${s.series_no}회</span><span class="muted small grow">${s.problem_ids.length}문항 · ${takers.get(s.id)?.size || 0}명</span>${btns(s, true)}${sw(s)}</li>`).join('')}</ul>` : ''}</li>`;
  };
  // 단원 한 줄(그 단원 모두 공개/비공개) → 펼치면 STEP 줄 → 펼치면 회 (2026-12 사용자: 과목 → 단원 → STEP → 회, 학생 화면과 같은 순서)
  const unitBlock = (k) => {
    const g = list.filter((x) => x.series_step && unitKey(x) === k), on = g.filter((x) => x.is_open).length, open = opened.has(k);
    const keys = [...new Set(g.map(stepKey))];
    return `<li class="tstep tunit${open ? ' open' : ''}">
      <div class="tstep-1"><button class="tstep-head" data-step="${esc(k)}" aria-expanded="${open}">${CAR}
        <span class="tstep-t"><strong>${esc(g[0].series_unit || '단원 없음')}</strong><span class="muted small">STEP ${keys.length}개 · ${g.length}회${g.some((x) => x.live_on) ? ' · 수업 중' : ''}</span></span></button>
        ${bulkSw(k, on, g.length)}</div>
      ${open ? `<ul class="tstep-list tsubj-list tunit-list">${keys.map(step).join('')}</ul>` : ''}</li>`;
  };
  // 과목 한 줄(그 과목 단원 문제집 모두 공개/비공개) → 펼치면 단원 줄
  const subjBlock = (k, sj) => {
    const g = list.filter((x) => x.series_step && subj(x) === sj), on = g.filter((x) => x.is_open).length, open = opened.has(k);
    const units = [...new Set(g.map(unitKey))];
    return `<li class="tstep tsubj${open ? ' open' : ''}">
      <div class="tstep-1"><button class="tstep-head" data-step="${esc(k)}" aria-expanded="${open}">${CAR}
        <span class="tstep-t"><strong>${esc(sj)}</strong><span class="muted small">단원 ${units.length}개 · ${g.length}회${g.some((x) => x.live_on) ? ' · 수업 중' : ''}</span></span></button>
        ${bulkSw(k, on, g.length)}</div>
      ${open ? `<ul class="tstep-list tsubj-list">${units.map(unitBlock).join('')}</ul>` : ''}</li>`;
  };
  // 학습지도 과목마다 한 줄(그 과목 학습지 모두 공개/비공개) → 펼치면 문제지 두 줄씩
  const lessonBlock = (k, kd, sj) => {
    const g = list.filter((x) => !x.series_step && kindOf(x) === kd && subj(x) === sj), on = g.filter((x) => x.is_open).length, open = opened.has(k);
    return `<li class="tstep tsubj${open ? ' open' : ''}">
      <div class="tstep-1"><button class="tstep-head" data-step="${esc(k)}" aria-expanded="${open}">${CAR}
        <span class="tstep-t"><strong>${esc(sj)}</strong><span class="muted small">${esc(kd)} ${g.length}개${g.some((x) => x.live_on) ? ' · 수업 중' : ''}</span></span></button>
        ${bulkSw(k, on, g.length)}</div>
      ${open ? `<ul class="tstep-list tsubj-list tles-list">${g.map((x) => row(x, true)).join('')}</ul>` : ''}</li>`;
  };
  const done = new Set();
  $('set-list').innerHTML = list.map((s, i) => {
    const head = grouped && (i === 0 || kindOf(list[i - 1]) !== kindOf(s)) ? `<li class="set-group">${esc(kindOf(s))}<span>${list.filter((x) => kindOf(x) === kindOf(s)).length}</span></li>` : '';
    const lesson = !s.series_step && LESSON.has(kindOf(s));
    if (!s.series_step && !lesson) return head + row(s);
    const k = lesson ? lessonKey(kindOf(s), subj(s)) : 'S|' + subj(s);
    if (done.has(k)) return head;
    done.add(k);
    return head + (lesson ? lessonBlock(k, kindOf(s), subj(s)) : subjBlock(k, subj(s)));
  }).join('')
    || `<li class="muted">${state.sets.length ? '조건에 맞는 문제지가 없습니다.' : '문제지가 없습니다.'}</li>`;
}
// 과목마다 한 줄로 접는 종류(교과서 · 학습지), 키 L|과목(학습지 — 예전 그대로) · L|교과서|과목
const LESSON = new Set(['교과서', '학습지']);
const lessonKey = (kd, sj) => (kd === '학습지' ? 'L|' : `L|${kd}|`) + sj;
// 한꺼번에 공개/비공개할 문제지: S|과목 = 그 과목 단원 문제집 · L|과목 = 그 과목 학습지 · U|과목|단원 · 과목|단원|STEP
const bulkSets = (k) => {
  const sj = (x) => x.subject || '확률과 통계';
  if (k.startsWith('S|')) return { g: state.sets.filter((x) => x.series_step && sj(x) === k.slice(2)), name: `${k.slice(2)} 단원 문제집`, unit: '회' };
  if (k.startsWith('L|')) { const g = state.sets.filter((x) => !x.series_step && LESSON.has(kindOf(x)) && lessonKey(kindOf(x), sj(x)) === k); return { g, name: `${sj(g[0] || {})} ${g[0] ? kindOf(g[0]) : ''}`, unit: '개' }; }
  if (k.startsWith('U|')) { const [, s0, u] = k.split('|'); return { g: state.sets.filter((x) => x.series_step && unitKey(x) === k), name: `${s0} ${u}`, unit: '회' }; }
  const [, u, st] = k.split('|');
  return { g: state.sets.filter((x) => x.series_step && stepKey(x) === k), name: `${u} · STEP ${st}`, unit: '회' };
};
const unitKey = (s) => `U|${s.subject || '확률과 통계'}|${s.series_unit || ''}`;
const stepKey = (s) => `${s.subject || '확률과 통계'}|${s.series_unit || ''}|${s.series_step}`;
const STEP_OPEN_KEY = 'math-quiz-tstep-open';
function stepOpen() { try { return new Set(JSON.parse(localStorage.getItem(STEP_OPEN_KEY)) || []); } catch { return new Set(); } }
$('ts-subject').addEventListener('change', renderSets);
$('ts-open').addEventListener('change', renderSets);
$('set-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.step) {   // 단원 문제집 STEP 펼치기 · 접기 (기기에 기억)
    const o = stepOpen(); o.has(b.dataset.step) ? o.delete(b.dataset.step) : o.add(b.dataset.step);
    localStorage.setItem(STEP_OPEN_KEY, JSON.stringify([...o])); renderSets(); return;
  }
  if (!b || (isViewer() && !b.dataset.live)) return;   // 동료 교사는 [수업]만
  try {
    if (b.dataset.bulk) {   // 모두 공개면 모두 비공개로, 아니면 모두 공개로
      const { g, name, unit } = bulkSets(b.dataset.bulk);
      const to = !g.every((x) => x.is_open);
      if (!confirm(`${name} ${g.length}${unit}를 모두 ${to ? '공개' : '비공개로'} 할까요?`)) return;
      for (const s of g) if (!!s.is_open !== to) await api.setOpen(s.id, to);
      toast(`${name} ${g.length}${unit}를 모두 ${to ? '공개했어요' : '비공개로 했어요'}`);
    }
    else if (b.dataset.toggle) { const s = state.sets.find((x) => x.id === b.dataset.toggle); await api.setOpen(s.id, !s.is_open); }
    else if (b.dataset.live) { openLive(b.dataset.live); return; }
    else if (b.dataset.edit) { openSetDialog(state.sets.find((x) => x.id === b.dataset.edit)); return; }
    else if (b.dataset.del) {
      if (!confirm('문제지를 삭제할까요?\n· 문제는 문제 은행에 남고, 다른 문제지에 안 쓰는 문제는 \'유형별 연습\' 문제로 바뀌어요.\n· 이 문제지의 학생 풀이 기록은 함께 삭제돼요.')) return;
      const r = await api.deleteSet(b.dataset.del);
      if (r?.practice) toast(`문제지를 지웠어요 · ${r.practice}문제는 유형별 연습으로 남겼어요`);
    }
    await loadAll(); fillFilters(); renderSets();
  } catch (err) { fail(err); }
});
$('btn-new-set').addEventListener('click', () => openSetDialog(null));
// ---------------- 수업 모드 (교사) ----------------
// 문제지 목록의 [수업] → 수업 화면: 시작/끝, 학생마다 상태 · 답한 수 · 펜 풀이(지금 보는 문항 또는 고른 문항)를 5초마다 새로
const LV_IDLE_MS = 3 * 60e3, LV_STALL_MS = 5 * 60e3, LV_LOST_MS = 45e3;
const live = { set: null, liveAt: null, seen: new Map(), work: new Map(), atts: new Map(), since: null, timer: null, roster: null, cls: null, sig: '', list: [] };
const probLabel = (s, pid) => { const i = s.problem_ids.indexOf(pid); const p = state.problems.find((x) => x.id === pid); return p?.label || String(i + 1); };
async function openLive(setId) {
  const s = state.sets.find((x) => x.id === setId);
  if (!s) return;
  Object.assign(live, { set: s, liveAt: s.live_at, seen: new Map(), work: new Map(), atts: new Map(), since: null, cls: null, sig: '' });
  try { live.roster = await api.listStudents(); } catch { live.roster = live.roster || []; }
  $('lv-prob').innerHTML = `<option value="cur">학생이 지금 보는 문항</option>` + s.problem_ids.map((pid) => `<option value="${esc(pid)}">${esc(probLabel(s, pid))}번</option>`).join('');
  liveHead();
  $('lv-grid').innerHTML = s.live_at ? '<p class="muted">불러오는 중…</p>' : '';
  $('dlg-live').showModal();
  await pollLive();
  clearInterval(live.timer);
  live.timer = setInterval(() => { if (live.set.live_on || Date.now() - Date.parse(live.set.live_ended_at || 0) < 5 * 60e3) pollLive(); }, 5000);
}
$('dlg-live').addEventListener('close', () => { clearInterval(live.timer); live.timer = null; renderSets(); });
function liveHead() {
  const s = live.set;
  const hm = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  $('lv-title').textContent = s.title;
  $('lv-state').innerHTML = s.live_on ? `<span class="live-tag"><span class="live-dot"></span>수업 중</span> <span class="muted small">${hm(s.live_at)} 시작</span>`
    : s.live_at ? `<span class="muted small">수업 끝남 · ${hm(s.live_at)}~${s.live_ended_at ? hm(s.live_ended_at) : ''}</span>`
    : '<span class="muted small">[수업 시작]을 누르면 학생 태블릿 목록 맨 위에 이 문제지가 뜨고, 펜으로 풀이를 쓰며 풀어요.</span>';
  $('lv-toggle').textContent = s.live_on ? '수업 끝' : s.live_at ? '새 수업 시작' : '수업 시작';
  $('lv-toggle').classList.toggle('danger-btn', !!s.live_on);
  solveHead();
}
// 051 풀이 시작 · 끝 (교실 화면과 같은 단계, 서버 기준): 대기 → [풀이 시작] → [풀이 끝](10초 뒤 마감, 학생 화면에 카운트다운) → [바로 마감] · [취소]
function solveHead() {
  const s = live.set, ph = s.live_on ? live.phase || 'wait' : null;
  const left = ph === 'closing' ? Math.max(0, Math.ceil((live.endAt - Date.now()) / 1000)) : 0;
  $('lv-solve').classList.toggle('hidden', !ph || ph === 'closed');
  $('lv-solve-cancel').classList.toggle('hidden', ph !== 'closing');
  if (ph) $('lv-solve').textContent = { wait: '풀이 시작', solve: '풀이 끝', closing: `바로 마감 · ${left}초`, closed: '' }[ph];
  if (ph === 'closing' && left <= 0) live.phase = 'closed';
  if (ph) $('lv-state').querySelector('.lv-ph')?.remove();
  if (ph) $('lv-state').insertAdjacentHTML('beforeend', ` <span class="muted small lv-ph">· ${{ wait: '풀이 시작 전(학생은 대기 화면)', solve: '풀이 중', closing: '마감 중', closed: '풀이 끝' }[ph]}</span>`);
}
async function solvePhase() {
  if (!live.set?.live_on) { live.phase = null; return; }
  try { const r = await api.getLiveFocus(live.set.id); if (live.phase === 'wait' && r.phase && r.phase !== 'wait') live.solveSeen = Date.now(); live.phase = r.phase || 'wait'; live.endAt = r.end_in != null ? Date.now() + r.end_in * 1000 : 0; } catch { /* 다음에 */ }
}
let solveT = null;
async function solveDo(act) {
  $('lv-solve').disabled = true;
  try {
    const r = await api.setSolve(live.set.id, act);
    if (act === 'start') live.solveSeen = Date.now();
    live.phase = r.phase; live.endAt = r.end_in != null ? Date.now() + r.end_in * 1000 : 0;
    solveHead(); renderLive();
  } catch (e) { alert(e.message); }
  finally { $('lv-solve').disabled = false; }
}
$('lv-solve').addEventListener('click', () => solveDo({ wait: 'start', solve: 'end', closing: 'now' }[live.phase || 'wait'] || 'start'));
$('lv-solve-cancel').addEventListener('click', () => solveDo('cancel'));
solveT = setInterval(() => { if (live.phase === 'closing' && $('dlg-live').open) solveHead(); }, 500);
$('lv-toggle').addEventListener('click', async () => {
  const s = live.set;
  const msg = s.live_on ? '수업을 끝낼까요?\n학생 기기에서 쓴 데까지 15초 안에 자동으로 제출돼요. (아무것도 안 쓴 학생은 제출되지 않아요)'
    : s.live_at ? '새 수업을 시작할까요?\n지난 수업 화면 기록은 새 수업과 따로 보여요.'
    : '수업을 시작할까요?\n이 문제지가 공개되고, 학생 태블릿에 ‘수업 중’으로 떠요. 수업 모드로 낸 것도 풀이 횟수(3번)에 들어가요.';
  if (!confirm(msg)) return;
  $('lv-toggle').disabled = true;
  try {
    const r = await api.setLive(s.id, !s.live_on);
    if (r.live_on) Object.assign(s, { live_on: true, live_at: r.live_at, live_ended_at: null, is_open: true });
    else Object.assign(s, { live_on: false, live_ended_at: new Date().toISOString() });
    Object.assign(live, { liveAt: s.live_at, seen: new Map(), work: new Map(), atts: new Map(), since: null, sig: '' });
    liveHead();
    await pollLive();
  } catch (e) { alert(e.message); }
  finally { $('lv-toggle').disabled = false; }
});
async function pollLive() {
  await solvePhase(); if (live.set) solveHead();
  if (!live.liveAt) { renderLive(); return; }
  try {
    const r = await api.liveBoard(live.set.id, live.liveAt, live.since);
    live.seen = new Map(r.seen.map((x) => [x.student_no, x]));
    for (const w of r.work) { live.work.set(w.student_no + '|' + w.problem_id, w); if (!live.since || w.updated_at > live.since) live.since = w.updated_at; }
    live.atts = new Map();
    for (const a of r.attempts.sort((x, y) => x.created_at.localeCompare(y.created_at))) live.atts.set(a.student_no, a);
    // 053: 제출한 학생이 이번 수업에서 들어간 심화 단계(두 걸음 · 세 걸음)
    live.stage = new Map();
    if (live.set.challenge_ids?.length && live.atts.size) {
      const ts = await api.listChallengeTries(live.set.id).catch(() => []);
      const stOf = (id) => live.set.challenge_stages?.[id] || 2;
      for (const t of ts) if (t.created_at >= live.liveAt) live.stage.set(t.student_no, Math.max(live.stage.get(t.student_no) || 1, stOf(t.problem_id)));
    }
    $('lv-error').textContent = '';
  } catch (e) { $('lv-error').textContent = '불러오기 실패 (5초 뒤 다시): ' + e.message; }
  renderLive();
}
$('lv-class').addEventListener('change', () => { live.cls = $('lv-class').value; live.sig = ''; renderLive(); });
$('lv-prob').addEventListener('change', () => { live.sig = ''; renderLive(); });
// 초 → '40초' · '2분 10초' · '12분'
function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}초`;
  const m = Math.floor(sec / 60), r = sec % 60;
  return m >= 10 || !r ? `${m}분` : `${m}분 ${r}초`;
}
function liveStatus(no) {
  const now = Date.now(), a = live.atts.get(no), x = live.seen.get(no);
  if (a) { const sg = live.stage?.get(no); return { k: 'done', t: `제출 ${a.score}/${a.total}${sg ? ` · ${sg === 3 ? '세 걸음' : '두 걸음'}` : ''}` }; }
  if (!x) return { k: 'out', t: live.set.live_on ? '안 들어옴' : '참여 안 함' };
  if (live.set.live_on && x.away_since) return { k: 'away', t: `자리 비움 · ${fmtDur((now - Date.parse(x.away_since)) / 1e3)}째` };
  if (!x.answered && !x.wrote) {
    if (!live.set.live_on) return { k: 'idle', t: '⚠ 아무것도 안 함 · 제출 안 됨' };
    if (live.set.live_on && (live.phase || 'wait') === 'wait') return { k: 'on', t: '풀이 시작 기다림' };   // 051
    const base = Math.max(Date.parse(x.first_at), Date.parse(live.set.solve_at || 0) || 0, live.solveSeen || 0);
    if (now - base > LV_IDLE_MS) return { k: 'idle', t: '⚠ 아무것도 안 함' };
  }
  if (!live.set.live_on) return { k: 'lost', t: '제출 안 됨' };
  if (now - Date.parse(x.seen_at) > LV_LOST_MS) return { k: 'lost', t: '연결 끊김' };
  if (x.active_at && now - Date.parse(x.active_at) > LV_STALL_MS) return { k: 'stall', t: `${Math.floor((now - Date.parse(x.active_at)) / 60e3)}분째 그대로` };
  return { k: 'on', t: `풀이 중${x.cur ? ` · ${probLabel(live.set, live.set.problem_ids[x.cur - 1])}번` : ''}` };
}
function renderLive() {
  const s = live.set;
  // 반 상자: 들어온 학생이 가장 많은 반이 기본
  const classes = new Map();
  for (const st of live.roster || []) { const c = classOf(st.student_no); classes.set(c, (classes.get(c) || 0) + 1); }
  const seenCls = new Map();
  for (const no of live.seen.keys()) seenCls.set(classOf(no), (seenCls.get(classOf(no)) || 0) + 1);
  for (const c of seenCls.keys()) if (!classes.has(c)) classes.set(c, 0);
  // 068: 이 문제지 과목의 수업반이 있으면 들어온 학생이 가장 많은 수업반이 기본
  const subj = s.subject || '확률과 통계', gs = state.groups.filter((g) => g.subject === subj);
  if (!live.cls && live.seen.size) {
    const gc = gs.map((g) => [g, [...live.seen.keys()].filter((no) => g.members.includes(no)).length]).sort((a, b) => b[1] - a[1]);
    if (gc[0]?.[1]) live.cls = 'g:' + gc[0][0].id;
    else if (seenCls.size) live.cls = [...seenCls].sort((a, b) => b[1] - a[1])[0][0];
  }
  const cls = live.cls || 'joined';
  const lvCount = (v) => { const n = v.startsWith('g:') ? (state.groupSet.get(v)?.size || 0) : classes.get(v) || 0; return n ? ` (${n}명)` : ''; };
  $('lv-class').innerHTML = `<option value="joined">들어온 학생만 (${live.seen.size})</option>` + clsOptions(classes.keys(), cls, { subj, count: lvCount });
  $('lv-class').value = cls;
  const names = new Map((live.roster || []).map((st) => [st.student_no, st.student_name]));
  for (const x of live.seen.values()) names.set(x.student_no, x.student_name || names.get(x.student_no) || '');
  for (const a of live.atts.values()) if (!names.has(a.student_no)) names.set(a.student_no, a.student_name);
  let nos = cls === 'joined' ? [...new Set([...live.seen.keys(), ...live.atts.keys()])]
    : [...names.keys()].filter((no) => inCls(no, cls));
  nos.sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const pick = $('lv-prob').value;
  live.list = nos.map((no) => {
    const x = live.seen.get(no), st = liveStatus(no);
    const pid = pick === 'cur' ? (x?.cur ? s.problem_ids[x.cur - 1] : s.problem_ids[0]) : pick;
    const w = live.work.get(no + '|' + pid);
    return { no, name: names.get(no) || '', st, x, pid, data: w?.data || '', at: w?.updated_at || '' };
  });
  const cnt = (k) => live.list.filter((v) => v.st.k === k).length;
  $('lv-kpis').innerHTML = s.live_at ? `
    <span><b>${live.list.filter((v) => v.x).length}</b> 들어옴</span>
    <span><b>${cnt('done')}</b> 제출</span>
    <span class="${cnt('idle') ? 'bad' : ''}"><b>${cnt('idle')}</b> 아무것도 안 함</span>
    <span><b>${cnt('stall') + cnt('lost')}</b> 멈춤 · 끊김</span>
    <span class="${cnt('away') ? 'bad' : ''}"><b>${live.list.filter((v) => v.x?.away_n || v.st.k === 'away').length}</b> 다른 화면 감</span>
    ${cls === 'joined' ? '' : `<span><b>${cnt('out')}</b> ${s.live_on ? '안 들어옴' : '참여 안 함'}</span>`}` : '';
  const sig = JSON.stringify(live.list.map((v) => [v.no, v.st.t, v.pid, v.at, v.x?.answered, v.x?.wrote, v.x?.away_n, v.x?.away_secs, v.x?.pen]));
  if (sig === live.sig) return;
  live.sig = sig;
  $('lv-grid').innerHTML = !s.live_at ? '' : live.list.map((v, i) => `
    <button type="button" class="lv-card k-${v.st.k}" data-i="${i}">
      <div class="lv-c1"><span class="who-no">${esc(v.no)}</span> <strong>${esc(v.name)}</strong></div>
      <div class="lv-st">${esc(v.st.t)}${v.x ? `<span class="lv-pts" title="수업 참여 점수 (10점)">참여 ${classPoints({ ...v.x, live_at: s.live_at }, s.problem_ids.length).total}</span>` : ''}</div>
      <div class="lv-c2 muted small">${v.x ? `답 ${v.x.answered}/${s.problem_ids.length} · 풀이 ${v.x.wrote}문항` : '&nbsp;'}${pick === 'cur' && v.x ? ` · <b>${esc(probLabel(s, v.pid))}번</b>` : ''}</div>
      ${v.x?.away_n ? `<div class="lv-away">다른 화면 ${v.x.away_n}번 · ${fmtDur(v.x.away_secs || 0)}</div>` : ''}
      ${v.data ? '<canvas class="lv-thumb"></canvas>' : `<div class="lv-empty">${v.x ? '이 문항 풀이 없음' : ''}</div>`}
    </button>`).join('') || `<p class="muted">${cls === 'joined' ? '아직 들어온 학생이 없어요.' : '이 반 학생이 없어요.'}</p>`;
  $('lv-grid').querySelectorAll('.lv-card').forEach((card) => {
    const c = card.querySelector('canvas');
    if (c) drawWorkThumb(c, live.list[card.dataset.i].data, card.clientWidth - 18, 170);
  });
}
$('lv-grid').addEventListener('click', (e) => {
  const c = e.target.closest('.lv-card');
  if (!c) return;
  const s = live.set;
  openWorkView(live.list.map((v) => ({ title: `${v.no} ${v.name}`, sub: `${probLabel(s, v.pid)}번 · ${v.st.t}`, data: v.data, no: v.no, setId: s.id })), Number(c.dataset.i));
});

// 풀이 크게 보기 (수업 화면 · 대시보드 공통): ◀ ▶로 다음 학생
let wk = { list: [], i: 0 };
function openWorkView(list, i) {
  wk = { list, i };
  showWork();
  if (!$('dlg-work').open) $('dlg-work').showModal();
}
function showWork() {
  const v = wk.list[wk.i];
  $('wk-name').textContent = v.title;
  $('wk-sub').textContent = v.sub || '';
  $('wk-prev').disabled = wk.i === 0;
  $('wk-next').disabled = wk.i === wk.list.length - 1;
  const c = $('wk-canvas');
  if (v.data) { c.classList.remove('hidden'); $('wk-empty').classList.add('hidden'); drawWorkThumb(c, v.data, $('wk-body').clientWidth - 24); }
  else { c.classList.add('hidden'); $('wk-empty').classList.remove('hidden'); }
  $('wk-body').scrollTop = 0;
  $('wk-note').classList.toggle('hidden', !v.no);   // 수업 화면에서 연 것만: 그 학생 관찰 메모
  $('wk-note-in').value = '';
}
$('wk-note').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = wk.list[wk.i], body = $('wk-note-in').value.trim();
  if (!v?.no || !body) return;
  try { await api.addNote(v.no, v.setId, body); $('wk-note-in').value = ''; toast(`${v.title} 메모를 남겼어요`); } catch (err) { fail(err); }
});
$('wk-prev').addEventListener('click', () => { if (wk.i > 0) { wk.i--; showWork(); } });
$('wk-next').addEventListener('click', () => { if (wk.i < wk.list.length - 1) { wk.i++; showWork(); } });

// 대시보드 문항 칸의 [펜 풀이 보기]: 학생마다 가장 최근 응시의 풀이
async function showItemWorks(btn) {
  const pid = btn.dataset.works, box = btn.closest('.acc-body').querySelector('.wk-grid');
  btn.disabled = true;
  box.innerHTML = '<p class="muted small">불러오는 중…</p>';
  try {
    const rows = detail.get('set:' + picks.set) || [];
    const attAt = new Map(rows.map((r) => [r.attempt_id, r.created_at]));
    const okOf = new Map(rows.filter((r) => r.problem_id === pid).map((r) => [r.attempt_id, r.is_correct]));
    const names = new Map(rows.map((r) => [r.student_no, r.student_name]));
    const best = new Map();
    for (const w of await api.listWork(picks.set, pid)) {
      const at = attAt.get(w.attempt_id) || '';
      const b = best.get(w.student_no);
      if (!b || at > b.at) best.set(w.student_no, { ...w, at });
    }
    const list = [...best.values()].sort((a, b) => a.student_no.localeCompare(b.student_no, 'ko', { numeric: true }))
      .map((w) => ({ no: w.student_no, name: names.get(w.student_no) || '', ok: okOf.get(w.attempt_id), data: w.data }));
    if (!list.length) { box.innerHTML = '<p class="muted small">펜 풀이가 없어요. (수업 모드로 푼 학생만 풀이가 남아요)</p>'; return; }
    box.innerHTML = list.map((v, i) => `<button type="button" class="lv-card ${v.ok === false ? 'k-idle' : 'k-done'}" data-wi="${i}">
      <div class="lv-c1"><span class="who-no">${esc(v.no)}</span> <strong>${esc(v.name)}</strong> ${v.ok == null ? '' : v.ok ? '<span class="good">✓</span>' : '<span class="bad">✗</span>'}</div>
      <canvas class="lv-thumb"></canvas></button>`).join('');
    box.querySelectorAll('.lv-card').forEach((card) => drawWorkThumb(card.querySelector('canvas'), list[card.dataset.wi].data, card.clientWidth - 18, 150));
    box.onclick = (e) => {
      const c = e.target.closest('[data-wi]');
      if (c) openWorkView(list.map((v) => ({ title: `${v.no} ${v.name}`, sub: v.ok == null ? '' : v.ok ? '맞음' : '틀림', data: v.data })), Number(c.dataset.wi));
    };
  } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
  finally { btn.disabled = false; }
}


let editingSet = null, picked = [], pickedC = [], pickedE = [], pickedS = {};   // pickedS: 심화 단계(053) {문제 id: 2 두 걸음 | 3 세 걸음}   // pickedC: 심화 문제(046), pickedE: 예제(049, 교사가 칠판에서 풂)
function renderPicker() {
  const f = $('s-filter').value;
  const items = state.items;   // 문항마다 기존 정답률 (요약에서)
  const groups = new Map();
  for (const p of state.problems) if (f === 'all' || p.category === f) { if (!groups.has(p.category)) groups.set(p.category, []); groups.get(p.category).push(p); }
  $('s-picker').innerHTML = [...groups].map(([cat, ps]) => `<h4>${esc(cat)}</h4>${ps.map((p) => {
    const it = items?.get(p.id);
    return `<div class="pk-row${pickedC.includes(p.id) ? ' pk-c' : pickedE.includes(p.id) ? ' pk-e' : ''}"><label><input type="checkbox" value="${esc(p.id)}" ${picked.includes(p.id) ? 'checked' : ''}>
      <span>${esc(short(p.body, 70))} <span class="muted small">${stars(p.difficulty || 2)} · ${p.kind === 'choice' ? '객관식' : '단답형'}${it ? ` · 기존 정답률 ${pct(it.ok, it.n)}%` : ' · 아직 출제 안 됨'}</span></span></label>
      <label class="pk-chal pk-ex" title="선생님이 교실 화면에서 풀어 주는 예제 (교실 화면에 크게, 학생 점수엔 안 들어감)"><input type="checkbox" data-ex="${esc(p.id)}" ${pickedE.includes(p.id) ? 'checked' : ''}>예제</label>
      <label class="pk-chal" title="학습지를 낸 학생이 이어서 풀 심화 문제"><input type="checkbox" data-chal="${esc(p.id)}" ${pickedC.includes(p.id) ? 'checked' : ''}>심화</label>${pickedC.includes(p.id)
        ? `<button type="button" class="pk-stage" data-stage-of="${esc(p.id)}" title="누르면 두 걸음 ↔ 세 걸음">${stageOf(p) === 3 ? '세 걸음' : '두 걸음'}</button>` : ''}</div>`;
  }).join('')}`).join('') || '<p class="muted">문제 은행에 문제가 없습니다.</p>';
  pickCount();
}
// 심화 단계: 고른 적 없으면 ★4 이상은 세 걸음, 나머지는 두 걸음
const stageOf = (p) => pickedS[p.id] || ((p.difficulty || 2) >= 4 ? 3 : 2);
const pickCount = () => {
  const n3 = pickedC.filter((id) => stageOf(state.problems.find((p) => p.id === id) || { id }) === 3).length;
  $('s-count').textContent = picked.length;
  $('s-ccount').textContent = (pickedE.length ? ` + 예제 ${pickedE.length}` : '') + (pickedC.length ? ` + 두 걸음 ${pickedC.length - n3} · 세 걸음 ${n3}` : '');
};
$('s-picker').addEventListener('click', (e) => {
  const b = e.target.closest('[data-stage-of]'); if (!b) return;
  const p = state.problems.find((x) => x.id === b.dataset.stageOf) || { id: b.dataset.stageOf };
  pickedS[p.id] = stageOf(p) === 3 ? 2 : 3; renderPicker();
});
// 예제 순서: 번호(label '예제 2' 의 2)대로, 번호가 없으면 고른 순서
const exNum = (p) => { const m = /(\d+)/.exec(p?.label || ''); return m ? Number(m[1]) : 999; };
const exOrder = (ids) => [...ids].sort((a, b) => exNum(state.problems.find((p) => p.id === a)) - exNum(state.problems.find((p) => p.id === b)));
function syncSeries() {
  const on = !!$('s-series').value;
  document.querySelectorAll('.s-series-f').forEach((el) => el.classList.toggle('hidden', !on));
  if (on) $('s-kind').value = '단원 문제집'; else if (['단원 문제집', '걸음 시리즈'].includes($('s-kind').value)) $('s-kind').value = '실전 점검';
  if (on && !$('s-no').value) {   // 다음 회 번호
    const u = $('s-unit').value.trim(), st = Number($('s-series').value);
    const nos = state.sets.filter((x) => x.series_unit === u && x.series_step === st && x.id !== editingSet?.id).map((x) => x.series_no || 0);
    if (u) $('s-no').value = (nos.length ? Math.max(...nos) : 0) + 1;
  }
}
$('s-series').addEventListener('change', syncSeries);
$('s-unit').addEventListener('change', () => { if (!editingSet?.series_no) $('s-no').value = ''; syncSeries(); });
function openSetDialog(set, suppCategory) {
  editingSet = set || null;
  $('dlg-set-title').textContent = set ? '문제지 수정' : suppCategory ? `보충 문제지 만들기 · ${suppCategory}` : '문제지 만들기';
  $('s-title').value = set?.title || (suppCategory ? `[보충] ${suppCategory}` : '');
  $('s-open').checked = set ? set.is_open : true;
  // 과목: 기존 문제지는 그 과목, 새 문제지는 마지막으로 고른 과목
  const subj = set?.subject || localStorage.getItem('math-quiz-teacher-subject') || '확률과 통계';
  $('s-subject').innerHTML = [...new Set([...SUBJECTS, subj])].map((x) => `<option>${esc(x)}</option>`).join('');
  $('s-subject').value = subj;
  // 종류: 기존 문제지는 그 종류, 보충은 '보충', 새 문제지는 마지막으로 고른 종류. 목록에 없는 종류도 직접 적을 수 있음
  $('kind-list').innerHTML = [...new Set([...KINDS, ...state.sets.map(kindOf)])].map((x) => `<option value="${esc(x)}"></option>`).join('');
  $('s-kind').value = set ? kindOf(set) : suppCategory ? '보충' : (localStorage.getItem('math-quiz-teacher-kind') || '학습지');
  // 057 단원 문제집: STEP · 단원 · 회 (단원은 쓴 적 있는 것 제안, 새 회는 그 단원 · STEP의 다음 번호)
  $('s-series').value = set?.series_step ? String(set.series_step) : '';
  $('unit-list').innerHTML = [...new Set(state.sets.map((x) => x.series_unit).filter(Boolean))].map((x) => `<option value="${esc(x)}"></option>`).join('');
  $('s-unit').value = set?.series_unit || ''; $('s-no').value = set?.series_no ?? '';
  syncSeries();
  pickedC = set ? [...(set.challenge_ids || [])] : [];
  pickedS = set ? { ...(set.challenge_stages || {}) } : {};
  pickedE = set ? [...(set.example_ids || [])] : [];
  picked = set ? [...set.problem_ids] : suppCategory ? state.problems.filter((p) => p.category === suppCategory).map((p) => p.id) : [];
  $('s-filter').innerHTML = '<option value="all">전체 유형 보기</option>' + categories().map((c) => `<option>${esc(c)}</option>`).join('');
  $('s-filter').value = suppCategory || 'all';
  $('s-error').textContent = suppCategory
    ? (picked.length < 5 ? `‘${suppCategory}’ 유형 문제가 ${picked.length}개뿐입니다. 문제 은행에 새 문제를 추가하면 처음 보는 문제로 보충할 수 있어요.` : '')
    : '';
  $('s-error').style.color = suppCategory ? 'var(--text-2)' : '';
  renderPicker();
  $('dlg-set').showModal();
}
$('s-filter').addEventListener('change', renderPicker);
$('s-picker').addEventListener('change', (e) => {
  const c = e.target.dataset.chal, x = e.target.dataset.ex;
  if (c) {   // 심화: 기본 문제 · 예제에서는 빠짐
    if (e.target.checked) { if (!pickedC.includes(c)) pickedC.push(c); picked = picked.filter((y) => y !== c); pickedE = pickedE.filter((y) => y !== c); } else pickedC = pickedC.filter((y) => y !== c);
    renderPicker(); return;
  }
  if (x) {   // 예제: 기본 문제 · 심화에서는 빠짐
    if (e.target.checked) { if (!pickedE.includes(x)) pickedE.push(x); picked = picked.filter((y) => y !== x); pickedC = pickedC.filter((y) => y !== x); } else pickedE = pickedE.filter((y) => y !== x);
    renderPicker(); return;
  }
  const id = e.target.value;
  if (e.target.checked) { if (!picked.includes(id)) picked.push(id); pickedC = pickedC.filter((y) => y !== id); pickedE = pickedE.filter((y) => y !== id); } else picked = picked.filter((y) => y !== id);
  e.target.closest('.pk-row')?.classList.remove('pk-c', 'pk-e');
  if (e.target.checked) e.target.closest('.pk-row')?.querySelectorAll('[data-chal], [data-ex]').forEach((cb) => { cb.checked = false; });
  pickCount();
});
$('form-set').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('s-error').style.color = '';
  if (!picked.length) { $('s-error').textContent = '문제를 1개 이상 선택하세요.'; return; }
  // 문제 은행 순서(유형 → 등록순)대로 정렬, 기존 문제지는 기존 순서 유지 후 새 문제 뒤에 추가
  const order = new Map(state.problems.map((p, i) => [p.id, i]));
  const ids = editingSet
    ? [...editingSet.problem_ids.filter((id) => picked.includes(id)), ...picked.filter((id) => !editingSet.problem_ids.includes(id)).sort((a, b) => order.get(a) - order.get(b))]
    : [...picked].sort((a, b) => order.get(a) - order.get(b));
  try {
    localStorage.setItem('math-quiz-teacher-subject', $('s-subject').value);
    const kind = $('s-kind').value.trim() || '실전 점검';
    if (!editingSet) localStorage.setItem('math-quiz-teacher-kind', kind);
    const sstep = Number($('s-series').value) || null;
    if (sstep && !$('s-unit').value.trim()) { $('s-error').textContent = '단원 문제집은 단원을 적어 주세요.'; return; }
    const sid = await api.saveSet({ id: editingSet?.id, title: $('s-title').value.trim(), is_open: $('s-open').checked, mode: 'timed', subject: $('s-subject').value, kind: sstep ? '단원 문제집' : kind, problem_ids: ids, challenge_ids: [...pickedC], challenge_stages: Object.fromEntries(pickedC.map((id) => [id, stageOf(state.problems.find((p) => p.id === id) || { id })])), example_ids: exOrder(pickedE) });
    if (sstep || editingSet?.series_step) await api.setSeries(sid || editingSet?.id, sstep, $('s-unit').value.trim(), Number($('s-no').value) || null);
    await loadAll(); fillFilters();
    $('dlg-set').close();
    setTab('sets');
    toast('문제지를 저장했습니다');
  } catch (err) { $('s-error').textContent = err.message; }
});

// ---------------- 수행평가 ----------------
const TK_KIND = { photo: '사진', file: '파일', text: '글', pen: '펜' };
const tkState = { tasks: [], editing: null, opening: null, subsTask: null, subs: [], roster: null, cls: 'all' };
const whenK = (s) => { let d = new Date(s); const midnight = d.getHours() === 0 && d.getMinutes() === 0;
  if (midnight) d = new Date(d - 60e3);   // 자정은 '그날 밤 12시'로
  const today = d.toDateString() === new Date().toDateString();
  if (midnight) return `${today ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`} 밤 12시`;
  return `${today ? '오늘' : `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`} ${d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`; };
const SCHOOL_START = [8, 40], SCHOOL_END = [16, 30];   // 등교 ~ 하교 (오전 8:40 ~ 오후 4:30)
const tkNowWins = (t) => (t.windows || []).filter((w) => new Date(w.s) <= new Date() && new Date(w.e) > new Date());
const tkLater = (t) => (t.windows || []).filter((w) => new Date(w.s) > new Date());   // 아직 시작 안 한 예약
const tkManual = (t) => !!t.is_open && (!t.open_until || new Date(t.open_until) > new Date());
const tkOpen = (t) => tkManual(t) || tkNowWins(t).length > 0;
const tkEnd = (t) => {   // 지금 열린 것이 닫히는 때 (null = 닫을 때까지)
  if (t.is_open && !t.open_until) return null;
  const xs = [...(tkManual(t) ? [t.open_until] : []), ...tkNowWins(t).map((w) => w.e)];
  return xs.length ? new Date(Math.max(...xs.map((x) => +new Date(x)))).toISOString() : null;
};
const tkUntilText = (t) => { const e = tkEnd(t); return e ? whenK(e) + '까지' : '닫을 때까지'; };
const tkLaterText = (t) => { const l = tkLater(t); return l.length ? `예약 ${whenK(l[0].s)}부터${l.length > 1 ? ` 외 ${l.length - 1}번` : ''}` : ''; };
const agoText = (s) => { const m = Math.round((Date.now() - new Date(s)) / 60e3); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`; };

async function renderTasks() {
  $('task-list').innerHTML = '<li class="muted">불러오는 중…</li>';
  try {
    tkState.tasks = await api.listTasks();
    $('task-list').innerHTML = tkState.tasks.map((t) => {
      const on = tkOpen(t), later = tkLaterText(t);
      return `<li class="tset">
        <div class="tset-1"><strong class="tset-title">${esc(t.title)}</strong>
          <button class="sw ${on ? 'on' : ''}" data-tk-open="${esc(t.id)}" aria-pressed="${on}"><span class="sw-knob"></span>${on ? '받는 중' : later ? '예약' : '닫힘'}</button></div>
        ${later ? `<div class="tk-later"><button class="link small" data-tk-sched="${esc(t.id)}">${esc(later)}</button></div>` : ''}
        <div class="tset-2"><span class="muted small grow">${on ? `<b class="tk-on">${esc(tkUntilText(t))}</b> · ` : ''}${esc(t.subject)} · ${t.kinds.map((k) => TK_KIND[k]).join('·')} · 제출 ${t.sub_count}명</span>
          <button class="link small" data-tk-subs="${esc(t.id)}">제출 현황</button><button class="link small" data-tk-edit="${esc(t.id)}">수정</button><button class="link small danger" data-tk-del="${esc(t.id)}">삭제</button></div></li>`;
    }).join('') || '<li class="muted">아직 수행평가가 없어요. [+ 만들기]를 누르세요.</li>';
  } catch (e) { $('task-list').innerHTML = ''; fail(e); }
}
async function renderDrive() {
  $('drive-box').innerHTML = '<span class="muted">드라이브 연결 확인 중…</span>';
  try {
    const st = await api.getSyncStatus();
    const fresh = st.synced_at && Date.now() - new Date(st.synced_at) < 20 * 60e3;
    $('drive-box').innerHTML = `<span class="dot${fresh ? ' on' : ''}"></span><div class="grow"><strong>구글 드라이브 ${st.has_key && st.synced_at ? '연결됨' : '연결 안 됨'}</strong>
      <div class="small muted">${st.synced_at ? `마지막으로 가져간 때: ${esc(agoText(st.synced_at))}${fresh ? '' : ' (5분마다 와야 해요. 멈췄으면 Apps Script를 확인하세요)'}` : '학생이 낸 것은 앱에 저장돼요. 연결하면 드라이브로 옮겨져요.'}</div></div>
      <button id="btn-drive" class="small-btn${st.has_key && st.synced_at ? '' : ' primary'}">${st.has_key && st.synced_at ? '설정' : '연결하기'}</button>`;
  } catch (e) { $('drive-box').innerHTML = `<span class="muted small">${esc(e.message)}</span>`; }
}
$('drive-box').addEventListener('click', (e) => {
  if (!e.target.closest('#btn-drive')) return;
  $('drive-code-box').classList.add('hidden'); $('drive-error').textContent = '';
  $('dlg-drive').showModal();
});
$('btn-sync-key').addEventListener('click', async () => {
  const st = await api.getSyncStatus().catch(() => ({}));
  if (st.has_key && !confirm('이미 만든 연결 코드가 있어요. 새로 만들면 예전 코드는 멈춰요.\n(Apps Script에 새 코드를 다시 붙여 넣어야 해요) 새로 만들까요?')) return;
  $('drive-error').textContent = '';
  try {
    const [key, code] = await Promise.all([api.newSyncKey(), fetch('google/drive-sync.gs?v=1').then((r) => { if (!r.ok) throw new Error('코드 파일을 못 받았어요.'); return r.text(); })]);
    $('drive-code').value = code.replace('__SUPABASE_URL__', SUPABASE_URL || '(데모 모드)').replace('__ANON_KEY__', SUPABASE_ANON_KEY || '(데모 모드)').replace('__SYNC_KEY__', key);
    $('drive-code-box').classList.remove('hidden');
    renderDrive();
  } catch (e) { $('drive-error').textContent = e.message; }
});
$('btn-copy-code').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('drive-code').value); toast('코드를 복사했어요'); }
  catch { $('drive-code').select(); document.execCommand('copy'); toast('코드를 복사했어요'); }
});

// 만들기 · 고치기
function editTask(t = null) {
  tkState.editing = t;
  $('dlg-task-title').textContent = t ? '수행평가 고치기' : '수행평가 만들기';
  $('k-title').value = t?.title || '';
  const last = localStorage.getItem('math-quiz-teacher-subject');
  const sub = t?.subject || (SUBJECTS.includes(last) ? last : '확률과 통계');
  $('k-subject').innerHTML = [...new Set([...SUBJECTS, sub])].map((x) => `<option${x === sub ? ' selected' : ''}>${esc(x)}</option>`).join('');
  $('k-guide').value = t?.guide || '';
  document.querySelectorAll('[name="k-kind"]').forEach((c) => { c.checked = t ? t.kinds.includes(c.value) : true; });
  $('k-error').textContent = '';
  $('dlg-task').showModal();
}
$('btn-new-task').addEventListener('click', () => editTask());
$('form-task').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kinds = [...document.querySelectorAll('[name="k-kind"]:checked')].map((c) => c.value);
  if (!kinds.length) { $('k-error').textContent = '받을 것을 하나 이상 고르세요.'; return; }
  try {
    await api.saveTask({ id: tkState.editing?.id, title: $('k-title').value.trim(), subject: $('k-subject').value, guide: $('k-guide').value.trim(), kinds });
    $('dlg-task').close(); toast('저장했어요'); renderTasks();
  } catch (err) { $('k-error').textContent = err.message; }
});
$('task-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const t = tkState.tasks.find((x) => x.id === (b.dataset.tkOpen || b.dataset.tkEdit || b.dataset.tkDel || b.dataset.tkSubs || b.dataset.tkSched));
  if (!t || (isViewer() && !b.dataset.tkSubs)) return;   // 동료 교사는 [제출 현황]만
  try {
    if (b.dataset.tkEdit) editTask(t);
    else if (b.dataset.tkSubs) openSubs(t);
    else if (b.dataset.tkDel) {
      if (!confirm(`‘${t.title}’을(를) 지울까요?\n제출한 것(${t.sub_count}명)도 앱에서 모두 지워져요. 이미 드라이브로 옮긴 파일은 드라이브에 남아요.`)) return;
      await api.deleteTask(t.id); toast('지웠어요'); renderTasks();
    } else if (b.dataset.tkSched) openSched(t);
    else if (b.dataset.tkOpen) {
      if (tkOpen(t)) {
        const later = tkLater(t).length;
        if (!confirm(`‘${t.title}’ 제출 받기를 닫을까요?\n학생들이 더 이상 낼 수 없어요.${later ? `\n(앞으로의 예약 ${later}번은 남아요)` : ''}`)) return;
        await api.setTaskOpen(t.id, false); toast('닫았어요'); renderTasks();
      } else openDlgOpen(t);
    }
  } catch (err) { fail(err); }
});

// 제출 받기 열기 창: 바로 열기 + [날짜 · 시간 정해서 받기](예약 창)
const pad2 = (n) => String(n).padStart(2, '0');
const schoolStart = (d = new Date()) => { const x = new Date(d); x.setHours(SCHOOL_START[0], SCHOOL_START[1], 0, 0); return x; };
const schoolEnd = (d = new Date()) => { const x = new Date(d); x.setHours(SCHOOL_END[0], SCHOOL_END[1], 0, 0); return x; };
const DAYK = '일월화수목금토';
const dayK = (d) => `${d.getMonth() + 1}/${d.getDate()}(${DAYK[d.getDay()]})`;
const timeK = (d) => `${d.getHours() < 12 ? '오전' : '오후'} ${d.getHours() % 12 || 12}:${pad2(d.getMinutes())}`;
const sameDay = (a, b) => a.toDateString() === b.toDateString();
function openDlgOpen(t) {
  tkState.opening = t; $('op-title').textContent = t.title; $('op-error').textContent = '';
  const past = new Date() >= schoolEnd();
  $('op-school').disabled = past;
  $('op-school').querySelector('small').textContent = past ? '(오늘은 지났어요)' : '(오전 8:40 ~ 오후 4:30)';
  const n = tkLater(t).length;
  $('op-sched-n').textContent = n ? `(예약 ${n}개)` : '(예약)';
  $('dlg-open').showModal();
}
$('op-sched').addEventListener('click', () => { $('dlg-open').close(); openSched(tkState.opening); });

// 예약 목록 창
const sc = { wins: [] };   // [{s: Date, e: Date}]
function openSched(t) {
  tkState.opening = t; $('sc-title').textContent = t.title; $('sc-error').textContent = '';
  sc.wins = (t.windows || []).filter((w) => new Date(w.e) > new Date()).map((w) => ({ s: new Date(w.s), e: new Date(w.e) }));
  renderSched();
  $('dlg-sched').showModal();
  if (!sc.wins.length) openPick(-1);   // 처음이면 바로 날짜 고르기
}
function renderSched() {
  sc.wins.sort((a, b) => a.s - b.s);
  $('sc-wins').innerHTML = sc.wins.map((w, i) => `<li><button type="button" class="sc-row" data-i="${i}"><b>${i + 1}번</b><span><strong>${esc(dayK(w.s))}${sameDay(w.s, w.e) ? '' : ' ~ ' + esc(dayK(w.e))}</strong><br>${esc(timeK(w.s))} ~ ${esc(timeK(w.e))}</span></button>
    <button type="button" class="link small danger" data-del="${i}">빼기</button></li>`).join('')
    || '<li class="sc-empty muted small">아직 예약이 없어요. [+ 날짜 추가]를 누르세요.</li>';
}
$('sc-wins').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.del != null) { sc.wins.splice(Number(b.dataset.del), 1); renderSched(); }
  else if (b.dataset.i != null) openPick(Number(b.dataset.i));
});
$('sc-add').addEventListener('click', () => openPick(-1));
$('sc-save').addEventListener('click', async () => {
  $('sc-error').textContent = '';
  const bad = sc.wins.findIndex((w) => w.e <= new Date());
  if (bad >= 0) { $('sc-error').textContent = `${bad + 1}번은 이미 지난 시간이에요. 고치거나 빼 주세요.`; return; }
  try {
    await api.setTaskWindows(tkState.opening.id, sc.wins.map((w) => ({ s: w.s.toISOString(), e: w.e.toISOString() })));
    $('dlg-sched').close(); toast(sc.wins.length ? `예약했어요 (${sc.wins.length}번)` : '예약을 지웠어요'); renderTasks();
  } catch (err) { $('sc-error').textContent = err.message; }
});

// 날짜 · 시간 고르기 창 (앱 모양의 달력 + 시간 상자)
const pk = { i: -1, s: null, e: null, side: 0, month: null };
$('pk-h').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}시</option>`).join('');
$('pk-m').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i * 5}">${pad2(i * 5)}분</option>`).join('');
const atHM = (d, h, m) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x; };
function openPick(i) {
  pk.i = i; pk.side = 0; $('pk-error').textContent = '';
  if (i >= 0) { pk.s = new Date(sc.wins[i].s); pk.e = new Date(sc.wins[i].e); }
  else {
    const last = sc.wins[sc.wins.length - 1];
    if (last) { pk.s = new Date(+last.s + 864e5); pk.e = new Date(+last.e + 864e5); }   // 마지막 예약 다음 날, 같은 시각
    else { const d = new Date(Date.now() + 864e5); pk.s = schoolStart(d); pk.e = schoolEnd(d); }
  }
  pk.month = new Date(pk.s.getFullYear(), pk.s.getMonth(), 1);
  $('pk-ok').textContent = i >= 0 ? '바꾸기' : '넣기';
  renderPick();
  $('dlg-pick').showModal();
}
function renderPick() {
  $('pk-s').innerHTML = `${esc(dayK(pk.s))}<span>${esc(timeK(pk.s))}</span>`;
  $('pk-e').innerHTML = `${esc(sameDay(pk.s, pk.e) ? '같은 날' : dayK(pk.e))}<span>${esc(timeK(pk.e))}</span>`;
  document.querySelectorAll('.pk-seg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.side) === pk.side));
  const m = pk.month, today = new Date(); today.setHours(0, 0, 0, 0);
  const max = new Date(Date.now() + 60 * 864e5);
  $('pk-month').textContent = `${m.getFullYear()}년 ${m.getMonth() + 1}월`;
  $('pk-prev').disabled = m <= new Date(today.getFullYear(), today.getMonth(), 1);
  $('pk-next').disabled = new Date(m.getFullYear(), m.getMonth() + 1, 1) > max;
  const first = m.getDay(), n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const s0 = new Date(pk.s); s0.setHours(0, 0, 0, 0); const e0 = new Date(pk.e); e0.setHours(0, 0, 0, 0);
  const others = sc.wins.filter((_, j) => j !== pk.i);
  let h = '<span></span>'.repeat(first);
  for (let d = 1; d <= n; d++) {
    const day = new Date(m.getFullYear(), m.getMonth(), d);
    const cls = [day.getDay() === 0 ? 'sun' : day.getDay() === 6 ? 'sat' : '',
      +day === +s0 ? 'is-s' : '', +day === +e0 ? 'is-e' : '', day > s0 && day < e0 ? 'in' : '',
      +day === +today ? 'today' : '', others.some((w) => sameDay(w.s, day)) ? 'has' : ''].filter(Boolean).join(' ');
    h += `<button type="button" data-d="${d}" class="${cls}"${day < today || day > max ? ' disabled' : ''}>${d}</button>`;
  }
  $('pk-days').innerHTML = h;
  const cur = pk.side ? pk.e : pk.s;
  $('pk-ap').value = cur.getHours() < 12 ? '0' : '1';
  $('pk-h').value = String(cur.getHours() % 12 || 12);
  const mm = Math.round(cur.getMinutes() / 5) * 5;
  $('pk-m').value = String(mm >= 60 ? 55 : mm);
}
// 시작을 바꾸면 끝도 같은 길이만큼 따라감
function setPick(d) {
  if (pk.side === 0) { const len = pk.e - pk.s; pk.s = d; pk.e = new Date(+d + (len > 0 ? len : 50 * 60e3)); }
  else pk.e = d;
  $('pk-error').textContent = '';
  renderPick();
}
document.querySelector('.pk-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  pk.side = Number(b.dataset.side);
  const cur = pk.side ? pk.e : pk.s; pk.month = new Date(cur.getFullYear(), cur.getMonth(), 1);
  renderPick();
});
$('pk-prev').addEventListener('click', () => { pk.month = new Date(pk.month.getFullYear(), pk.month.getMonth() - 1, 1); renderPick(); });
$('pk-next').addEventListener('click', () => { pk.month = new Date(pk.month.getFullYear(), pk.month.getMonth() + 1, 1); renderPick(); });
$('pk-days').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-d]'); if (!b || b.disabled) return;
  const cur = pk.side ? pk.e : pk.s;
  const d = new Date(pk.month.getFullYear(), pk.month.getMonth(), Number(b.dataset.d), cur.getHours(), cur.getMinutes());
  setPick(d);
});
['pk-ap', 'pk-h', 'pk-m'].forEach((id) => $(id).addEventListener('change', () => {
  const h = (Number($('pk-h').value) % 12) + ($('pk-ap').value === '1' ? 12 : 0);
  setPick(atHM(pk.side ? pk.e : pk.s, h, Number($('pk-m').value)));
}));
document.querySelector('.pk-quick').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-hm]'); if (!b) return;
  const [h, m] = b.dataset.hm.split(':').map(Number);
  setPick(atHM(pk.side ? pk.e : pk.s, h, m));
});
$('pk-ok').addEventListener('click', () => {
  if (pk.e <= pk.s) { $('pk-error').textContent = '끝은 시작보다 뒤여야 해요.'; return; }
  if (pk.e <= new Date()) { $('pk-error').textContent = '이미 지난 시간이에요.'; return; }
  if (pk.e - Date.now() > 60 * 864e5) { $('pk-error').textContent = '60일 안으로 골라 주세요.'; return; }
  if (pk.i >= 0) sc.wins[pk.i] = { s: pk.s, e: pk.e };
  else { if (sc.wins.length >= 30) { $('pk-error').textContent = '예약은 30개까지 넣을 수 있어요.'; return; } sc.wins.push({ s: pk.s, e: pk.e }); }
  $('dlg-pick').close(); renderSched();
});
async function openTaskFor(min) {
  try {
    await api.setTaskOpen(tkState.opening.id, true, min);
    $('dlg-open').close(); toast('제출 받기를 열었어요'); renderTasks();
  } catch (err) { $('op-error').textContent = err.message; }
}
$('dlg-open').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-min]'); if (!b) return;
  let min = null;
  if (b.dataset.min === 'school') {   // 오늘 8:40 ~ 4:30만 (예약으로 넣음: 8:40 전이면 그때 열림)
    const s = schoolStart(), e2 = schoolEnd();
    if (e2 <= new Date()) { $('op-error').textContent = '오늘 하교 시간이 지났어요.'; return; }
    const t = tkState.opening;
    const keep = (t.windows || []).filter((w) => new Date(w.e) > new Date() && !(new Date(w.s) < e2 && new Date(w.e) > s));
    try {
      await api.setTaskWindows(t.id, [...keep, { s: s.toISOString(), e: e2.toISOString() }]);
      $('dlg-open').close(); toast(new Date() < s ? '오전 8:40에 열려요 (오후 4:30까지)' : '오후 4:30까지 열었어요'); renderTasks();
    } catch (err) { $('op-error').textContent = err.message; }
    return;
  } else if (b.dataset.min) min = Number(b.dataset.min);
  openTaskFor(min);
});

// 제출 현황
async function openSubs(t) {
  tkState.subsTask = t; tkState.cls = 'all';
  $('sb-title').textContent = t.title;
  $('sb-state').textContent = tkOpen(t) ? `제출 받는 중 · ${tkUntilText(t)}` : (tkLaterText(t) || '닫힘');
  $('dlg-subs').showModal();
  await loadSubs();
}
async function loadSubs() {
  $('sb-error').textContent = '';
  $('sb-body').innerHTML = '<p class="muted">불러오는 중…</p>';
  try {
    const [subs, roster] = await Promise.all([api.listTaskSubs(tkState.subsTask.id), tkState.roster ? tkState.roster : api.listStudents().catch(() => [])]);
    tkState.subs = subs; tkState.roster = roster;
    renderSubs();
  } catch (e) { $('sb-body').innerHTML = ''; $('sb-error').textContent = e.message; }
}
$('sb-refresh').addEventListener('click', () => { tkState.roster = null; loadSubs(); });
$('sb-class').addEventListener('change', (e) => { tkState.cls = e.target.value; renderSubs(); });
function renderSubs() {
  const { subs, roster } = tkState;
  const counts = new Map();
  for (const st of roster) counts.set(classOf(st.student_no), (counts.get(classOf(st.student_no)) || 0) + 1);
  for (const s of subs) if (!counts.has(classOf(s.student_no))) counts.set(classOf(s.student_no), 0);
  const cls = tkState.cls;
  const sbCount = (v) => ` (${v.startsWith('g:') ? (state.groupSet.get(v)?.size || 0) : counts.get(v) || 0}명)`;
  $('sb-class').innerHTML = `<option value="all">전체</option>` + clsOptions(counts.keys(), cls, { subj: tkState.subsTask?.subject || null, count: sbCount });
  const shown = subs.filter((s) => inCls(s.student_no, cls));
  const doneNos = new Set(subs.filter((s) => s.complete).map((s) => s.student_no));
  const missing = roster.filter((st) => inCls(st.student_no, cls) && !doneNos.has(st.student_no));
  const moved = shown.filter((s) => s.synced_at && s.complete).length;
  $('sb-kpis').innerHTML = `<div><b>${shown.filter((s) => s.complete).length}</b><span>낸 학생</span></div><div><b>${missing.length}</b><span>안 낸 학생</span></div><div><b>${moved}</b><span>드라이브로 옮김</span></div>`;
  const badge = (s) => {
    const n = {}; for (const f of s.task_files) n[f.kind] = (n[f.kind] || 0) + 1;
    return [...Object.entries(n).map(([k, c]) => `${TK_KIND[k]}${c > 1 ? ' ' + c : ''}`), s.body.trim() ? `글 ${s.body.trim().length}자` : ''].filter(Boolean).join(' · ');
  };
  const status = (s) => !s.complete ? '<span class="pill warn-pill">올리다 멈춤</span>'
    : s.synced_at ? `<span class="pill ok-pill">드라이브 ✓</span>` : '<span class="pill">옮기기 기다림</span>';
  $('sb-body').innerHTML = `
    ${shown.length ? `<div class="sb-list">${shown.map((s) => `
      <details class="sb-item" data-sub="${esc(String(s.id))}">
        <summary><strong>${esc(s.student_no)} ${esc(s.student_name || '')}</strong><span class="muted small">${esc(whenK(s.submitted_at))}${s.version > 1 ? ` · ${s.version}번째` : ''}</span>
          <span class="small sb-badge">${esc(badge(s))}</span>${status(s)}</summary>
        <div class="sb-detail"></div>
      </details>`).join('')}</div>` : '<p class="muted">아직 낸 학생이 없어요.</p>'}
    ${missing.length ? `<h3 class="sb-h">안 낸 학생 ${missing.length}명</h3><div class="sb-missing">${missing.map((st) => `<span>${esc(st.student_no)} ${esc(st.student_name)}</span>`).join('')}</div>` : ''}`;
}
$('sb-body').addEventListener('toggle', async (e) => {
  const d = e.target;
  if (!d.matches?.('details.sb-item') || !d.open || d.dataset.loaded) return;
  d.dataset.loaded = '1';
  const s = tkState.subs.find((x) => String(x.id) === d.dataset.sub);
  const box = d.querySelector('.sb-detail');
  const driveFile = (id) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
  box.innerHTML = `
    ${s.body.trim() ? `<div class="sb-text">${esc(s.body)}</div>` : ''}
    <div class="sb-files">${s.task_files.map((f) => `<div class="sb-file" data-fid="${esc(String(f.id))}" data-kind="${f.kind}" data-name="${esc(f.name)}">
      <div class="small"><strong>${esc(TK_KIND[f.kind])}</strong> ${esc(f.name)} <span class="muted">${Math.max(1, Math.round(f.size / 1024))}KB</span>
      ${f.drive_id ? `<a href="${driveFile(f.drive_id)}" target="_blank" rel="noopener">드라이브에서 열기 ↗</a>` : f.kind === 'file' ? '<button type="button" class="link small" data-dl>내려받기</button>' : ''}</div>
      ${!f.drive_id && f.kind !== 'file' ? '<div class="sb-img muted small">그림 불러오는 중…</div>' : ''}</div>`).join('')}</div>
    <div class="sb-actions">${s.drive_folder ? `<a href="https://drive.google.com/drive/folders/${encodeURIComponent(s.drive_folder)}" target="_blank" rel="noopener" class="small">드라이브 폴더 ↗</a>` : ''}
      <button type="button" class="link small danger" data-del-sub>이 제출 지우기</button></div>`;
  for (const el of box.querySelectorAll('.sb-file')) {
    const img = el.querySelector('.sb-img');
    if (!img) continue;
    try {
      const url = await api.getTaskFile(isDemo ? el.dataset.fid : Number(el.dataset.fid));
      img.innerHTML = url ? `<a href="${esc(url)}" target="_blank" rel="noopener"><img src="${esc(url)}" alt="${esc(el.dataset.name)}"></a>` : '데모: 큰 파일은 저장하지 않았어요.';
    } catch (err) { img.textContent = err.message; }
  }
}, true);
$('sb-body').addEventListener('click', async (e) => {
  const dl = e.target.closest('[data-dl]');
  if (dl) {
    const el = dl.closest('.sb-file');
    dl.disabled = true;
    try {
      const url = await api.getTaskFile(isDemo ? el.dataset.fid : Number(el.dataset.fid));
      if (!url) { alert('파일 내용이 없어요. (드라이브로 옮겨졌거나 데모 모드)'); return; }
      const blob = await (await fetch(url)).blob();
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = el.dataset.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (err) { alert(err.message); } finally { dl.disabled = false; }
    return;
  }
  const del = e.target.closest('[data-del-sub]');
  if (del) {
    const d = del.closest('details');
    const s = tkState.subs.find((x) => String(x.id) === d.dataset.sub);
    if (!confirm(`${s.student_no} ${s.student_name || ''}의 제출을 앱에서 지울까요?\n(드라이브로 옮긴 파일은 남아요. 제출 받는 중이면 학생이 다시 낼 수 있어요)`)) return;
    try { await api.deleteTaskSub(s.id); toast('지웠어요'); loadSubs(); } catch (err) { alert(err.message); }
  }
});

// 왼쪽 위 '수학 한 걸음 교무실'을 누르면 처음 화면 (2026-12: 탭 줄 대신 처음 화면 + 카드)
function goHome() {
  if ($('tabs').classList.contains('hidden')) return;   // 로그인 전
  go('home');
}
$('brand-home').addEventListener('click', goHome);
$('brand-home').addEventListener('keydown', (e) => { if (e.key === 'Enter') goHome(); });

// 휴대폰 뒤로 버튼: 칩 화면(문제 은행 · 수업 자료 → 문제지, 수업반 · 동료 교사 → 학생 명단), 다른 화면 → 처음 화면, 처음 화면에서는 '종료할까요?'
setupBack(() => {
  if (rmIsOpen()) { if (!$('rm-frame')?.contentWindow?.rmBack?.()) closeRemote(); return true; }
  if ($('tabs').classList.contains('hidden')) return false;   // 로그인 전
  if (NAV_OF[state.tab]) { go(NAV_OF[state.tab]); return true; }
  if (state.tab !== 'home') { go('home'); return true; }
  return false;
});

// ---------------- 수업 자료(교실 화면, 030) ----------------
// PDF → 장마다 그림(js/deck.js) → 올림. 교실 컴퓨터는 present.html에서 6자리 코드로만 엶(그날 밤 12시까지)
let decks = [], editingDeck = null;
const presentUrl = () => new URL('present.html' + (demoByUrl ? '?demo' : ''), location.href).href;
// 수업 자료 목록(2026-12 사용자 요청: 여러 개면 너무 길어짐 → 한 줄씩, 과목마다 접기, 수정 · 삭제는 제목을 눌러 여는 창에서)
// 교실 코드는 하루 하나, 교사마다 따로(031 · 033, 사용자 요청): 교실 컴퓨터에서 코드를 넣고 자료를 고름
async function renderDecks() {
  $('present-url').textContent = presentUrl().replace(/^https?:\/\//, '').replace(/\?demo$/, '');
  $('deck-list').innerHTML = '<li class="muted small">불러오는 중…</li>';
  try { [decks] = await Promise.all([api.listDecks(), renderDayCode()]); } catch (e) { $('deck-list').innerHTML = `<li class="error small">${esc(e.message)}</li>`; return; }
  drawDecks();
}
// 2026-12 사용자: 리모컨 아이콘을 따로 만들지 않음 → 오늘 코드가 켜져 있으면 어느 탭에서든 맨 위 [리모컨]
const rmUrl = (c) => new URL('remote.html' + (demoByUrl ? '?demo' : '') + '#c=' + c, location.href).href;
function setTopRemote(pc) {
  const a = $('top-rm'); a.classList.toggle('hidden', !pc?.code || isViewer());
  if (pc?.code) a.href = rmUrl(pc.code);
}
// 리모컨은 앱 안 겹친 칸(iframe)으로 (같은 주소 → 로그인 그대로). 리모컨 [나가기]가 'rm-close'를 보냄
const rmIsOpen = () => !$('rm-layer').classList.contains('hidden');
function openRemote() {
  // 열 때마다 새 iframe(주소를 바꾸면 방문 기록이 쌓여 뒤로 버튼이 꼬임)
  const f = document.createElement('iframe'); f.id = 'rm-frame'; f.title = '폰 리모컨'; f.allow = 'screen-wake-lock';
  f.src = new URL('remote.html' + (demoByUrl ? '?demo' : ''), location.href).href;
  $('rm-layer').replaceChildren(f); $('rm-layer').classList.remove('hidden'); document.body.classList.add('rm-open');
}
function closeRemote() {
  if (!rmIsOpen()) return;
  $('rm-layer').classList.add('hidden'); document.body.classList.remove('rm-open');
  $('rm-layer').replaceChildren();
  renderDayCode();   // 리모컨에서 코드를 켰을 수도 있음
}
window.addEventListener('message', (e) => { if (e.origin === location.origin && e.data?.type === 'rm-close') closeRemote(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('#top-rm, a.rm-btn'); if (!a) return;
  e.preventDefault(); openRemote();
});
// 리모컨 마크(교실 화면 + 폰 + 신호) — remote.html 카드 마크와 같은 그림
const RM_MARK = '<svg viewBox="0 0 100 100"><rect x="6" y="12" width="54" height="38" rx="6" fill="#fbf7f0" stroke="#3a2f25" stroke-width="5"/><path d="M14 39 q4 7 9 0 t9 -4 t8 3 t9 -15" fill="none" stroke="#3a2f25" stroke-width="4.5" stroke-linecap="round"/><circle cx="49" cy="23" r="3.6" fill="#3a2f25"/><path d="M22 60 H44" stroke="#3a2f25" stroke-width="5" stroke-linecap="round"/><path d="M63 57 A7 7 0 0 1 70 50 M56 57 A14 14 0 0 1 70 43" fill="none" stroke="#fbf7f0" stroke-width="4" stroke-linecap="round"/><rect x="68" y="54" width="26" height="40" rx="6" fill="#3a2f25" stroke="#b9895a" stroke-width="3"/><rect x="73" y="60" width="16" height="22" rx="2" fill="#fbf7f0"/><path d="M79 66.5 l4 4.5 l-4 4.5" fill="none" stroke="#3a2f25" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="81" cy="88" r="2" fill="#fbf7f0"/></svg>';
async function renderDayCode(pc) {
  try { pc = pc || await api.presentDayCode(null); } catch { pc = {}; }
  setTopRemote(pc);
  $('day-code').classList.toggle('on', !!pc?.code);
  $('day-code').innerHTML = `<div class="dc-em" aria-hidden="true">${RM_MARK}</div>` + (pc?.code
    ? `<div class="dc-txt"><span class="dc-lab">오늘 밤 12시까지</span><span class="dc-row"><span class="deck-code">${esc(pc.code.slice(0, 3))} ${esc(pc.code.slice(3))}</span><button type="button" class="dc-off" data-day-off>끄기</button></span></div>`
      + `<a class="rm-btn" href="${esc(rmUrl(pc.code))}">폰 리모컨</a>`
    : `<div class="dc-txt"><b class="dc-t">교실 화면 연결</b><span class="dc-lab">교실 컴퓨터용 코드</span></div><button type="button" class="dc-on" data-day-on>코드 켜기</button>`);
}
$('day-code').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  b.disabled = true;
  try {
    if (b.matches('[data-day-on]')) await renderDayCode(await api.presentDayCode(true));
    else if (b.matches('[data-day-off]')) { await renderDayCode(await api.presentDayCode(false)); toast('내 코드를 껐어요. 이 코드로 연 교실 화면이 곧 닫혀요'); }
  } catch (err) { fail(err); b.disabled = false; }
});
// ── 071 내 시간표: 처음 화면 '오늘 수업'에 지금 · 다음 수업 + 1~7교시 줄, [시간표 ›]로 요일 × 교시 표 ──
const PERIODS = [[520, 570], [580, 630], [640, 690], [700, 750], [820, 870], [880, 930], [940, 990]];   // 분: 8:40–9:30 … 15:40–16:30
const DOW = '일월화수목금토';
const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
const pTime = (p) => `${hm(PERIODS[p - 1][0])}–${hm(PERIODS[p - 1][1])}`;
const ttShort = (s) => SUBJ_SHORT[s] || s;
let tt = null;
async function loadTT() {
  try { tt = await api.getTimetable(); } catch { tt = tt || []; }
  drawTT(); if ($('dlg-tt').open) drawTTGrid();
}
setInterval(() => { if (state.tab === 'home' && tt) drawTT(); }, 30000);
function ttNextDay(fromDow) {   // 내일부터 다음 수업 있는 요일의 첫 수업
  for (let k = 1; k <= 7; k++) {
    const d = (fromDow + k) % 7, rows = tt.filter((t) => t.dow === d);
    if (rows.length) return { k, d, t: rows[0] };
  }
  return null;
}
function ttLast(t) {
  if (!t.last?.title) return '';
  const a = new Date(t.last.at);
  return `<div class="ttn-l">지난 수업 ${a.getMonth() + 1}/${a.getDate()} · ${esc(t.last.title)}</div>`;
}
const ttName = (t) => `${esc(t.subject)} · ${esc(t.cls)}${t.room ? `<span class="ttn-room"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 11s4-3.6 4-6.4A4 4 0 0 0 2 4.6C2 7.4 6 11 6 11z" fill="currentColor"/><circle cx="6" cy="4.6" r="1.4" class="hole"/></svg>교실 ${esc(t.room)}</span>` : ''}`;
function drawTT() {
  const el = $('tt-today'); if (!el || !tt) return;
  if (!tt.length) { el.innerHTML = `<button type="button" class="tt-empty" data-tt-open><span>시간표를 넣으면 지금 · 다음 수업을 알려 드려요</span><b>시간표 넣기 ›</b></button>`; return; }
  const now = new Date(), dow = now.getDay(), m = now.getHours() * 60 + now.getMinutes();
  const today = tt.filter((t) => t.dow === dow);
  const cur = today.find((t) => PERIODS[t.period - 1][0] <= m && m < PERIODS[t.period - 1][1]);
  const next = cur ? null : today.find((t) => PERIODS[t.period - 1][0] > m);
  let big;
  if (cur) {
    const [a, b] = PERIODS[cur.period - 1];
    big = `<div class="ttn now"><div class="ttn-t"><span>지금 · ${cur.period}교시 ${pTime(cur.period)}</span><span>${b - m}분 남음</span></div>
      <div class="ttn-c">${ttName(cur)}</div>${ttLast(cur)}<div class="ttn-bar"><i style="width:${Math.round((100 * (m - a)) / (b - a))}%"></i></div></div>`;
  } else if (next) {
    const left = PERIODS[next.period - 1][0] - m;
    big = `<div class="ttn"><div class="ttn-t"><span>다음 · ${next.period}교시 ${pTime(next.period)}</span><span class="ttn-k">${left <= 60 ? `${left}분 뒤` : `${hm(PERIODS[next.period - 1][0])} 시작`}</span></div>
      <div class="ttn-c">${ttName(next)}</div>${ttLast(next)}</div>`;
  } else {
    const nd = ttNextDay(dow), when = nd ? (nd.k === 1 ? '내일' : `${DOW[nd.d]}요일`) : '';
    big = `<div class="ttn end"><div class="ttn-c">${today.length ? '오늘 수업 끝' : '오늘은 수업이 없어요'}</div>
      ${nd ? `<div class="ttn-l">다음 수업 ${when} ${nd.t.period}교시 · ${esc(nd.t.subject)} ${esc(nd.t.cls)}</div>` : ''}</div>`;
  }
  const strip = today.length ? `<div class="tt-strip">${PERIODS.map(([, b], i) => {
    const t = today.find((x) => x.period === i + 1);
    const cls = [t ? '' : 'free', b <= m ? 'done' : '', t && t === cur ? 'cur' : '', t && t === next ? 'nx' : ''].filter(Boolean).join(' ');
    return `<div class="tts ${cls}"><b>${i + 1}</b><s>${t ? esc(ttShort(t.subject)) : '–'}</s><u>${t ? esc(t.cls) : ''}</u></div>`;
  }).join('')}</div>` : '';
  el.innerHTML = big + strip;
}
document.addEventListener('click', (e) => { if (e.target.closest('#tt-go, [data-tt-open]')) openTT(); });
async function openTT() {
  if (!tt) await loadTT();
  drawTTGrid(); $('dlg-tt').showModal();
}
function drawTTGrid() {
  let h = '<div class="tth"></div>' + [1, 2, 3, 4, 5].map((d) => `<div class="tth">${DOW[d]}</div>`).join('');
  for (let p = 1; p <= 7; p++) {
    h += `<div class="ttp"><b>${p}</b><small>${hm(PERIODS[p - 1][0])}</small></div>`;
    for (let d = 1; d <= 5; d++) {
      const t = tt.find((x) => x.dow === d && x.period === p);
      h += t ? `<button type="button" class="ttc s${Math.max(0, SUBJECTS.indexOf(t.subject))}" data-ttc="${d},${p}"><b>${esc(ttShort(t.subject))}</b><span>${esc(t.cls)}</span>${t.room ? `<small>${esc(t.room)}</small>` : ''}</button>`
        : `<button type="button" class="ttc e" data-ttc="${d},${p}" aria-label="${DOW[d]}요일 ${p}교시 비어 있음"></button>`;
    }
  }
  $('tt-grid').innerHTML = h;
}
// 칸 고르기 (2026-12 사용자와 정함): 이동수업 분반은 '1반' · 'A반' + 교실 '3-1', 원래 반 수업은 '3-3'('반' 없이, 교실 없음).
// 과목 칩 → [분반 | 학번 반] → 번호 칩만 눌러서 넣기. 분반 이름이 그 과목 수업반과 같으면 그 명단에 이어 붙임(지난 수업 줄)
const ttc = { d: 0, p: 0, subj: '', mode: 'bun', name: '', g: 3, c: 0, room: '', rg: 3, own: false };
const TT_LET = 'ABCDEFGHIJKL';   // 사용자 학교: 글자는 I를 넘기도 함, 번호는 많아야 3
const ttParse = (n) => { const m = /^([A-Z])(\d{1,2})?(반)?$/.exec(n); return m ? { L: m[1], N: +(m[2] || 0) } : null; };
function ttGroupFor(subj, name) { return state.groups.find((g) => g.subject === subj && g.name.replace(/\s/g, '') === name.replace(/\s/g, '')); }
function ttLastSubj() { return tt.at(-1)?.subject || '확률과 통계'; }
$('tt-grid').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ttc]'); if (!b) return;
  const [d, p] = b.dataset.ttc.split(',').map(Number);
  const t = tt.find((x) => x.dow === d && x.period === p);
  const hb = t && /^\d{3}$/.test(t.cls_key);
  const rm = (t?.room || tt.findLast((x) => x.room)?.room || '').match(/^(\d)-/);
  Object.assign(ttc, { d, p, subj: t?.subject || ttLastSubj(), mode: hb ? 'hb' : 'bun', name: hb ? '' : t?.cls || '',
    g: hb ? +t.cls_key[0] : 3, c: hb ? +t.cls_key.slice(1) : 0, room: t?.room || '', rg: rm ? +rm[1] : 3, own: false });
  if (t && !hb && !ttParse(t.cls) && !ttGroupFor(t.subject, t.cls)) ttc.own = true;
  $('ttc-title').innerHTML = `${DOW[d]}요일 ${p}교시 <span class="muted small">${pTime(p)}</span>`;
  $('ttc-error').textContent = '';
  $('ttc-clear').classList.toggle('hidden', !t);
  drawTTC(); $('dlg-ttc').showModal();
});
function drawTTC() {
  const chip = (attr, label, on, cls = '') => `<button type="button" class="ttc-chip${cls}${on ? ' on' : ''}" ${attr}>${esc(label)}</button>`;
  const subs = [...new Set([...SUBJECTS, ...tt.map((t) => t.subject)])];
  let h = `<p class="ttc-cap">과목</p><div class="ttc-chips">${subs.map((x) => chip(`data-subj="${esc(x)}"`, ttShort(x), x === ttc.subj)).join('')}</div>`;
  h += `<p class="ttc-cap">반</p><div class="ttc-seg"><button type="button" data-mode="bun" class="${ttc.mode === 'bun' ? 'on' : ''}">분반 · 이동수업 <small>A · A1</small></button><button type="button" data-mode="hb" class="${ttc.mode === 'hb' ? 'on' : ''}">원래 반 <small>3-3</small></button></div>`;
  if (ttc.mode === 'bun') {
    const gnames = state.groups.filter((g) => g.subject === ttc.subj).map((g) => g.name).sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
    // A · B 또는 A1 · A2 (사용자 학교 표기, '반'은 안 붙임): 글자 칩 + 번호 칩(없음 = 'A반'), 그 과목 수업반 이름은 위에 따로
    const cur = ttc.own ? null : ttParse(ttc.name), extra = gnames.filter((n) => !ttParse(n));
    if (extra.length) h += `<div class="ttc-chips">${extra.map((n) => chip(`data-name="${esc(n)}"`, n, !ttc.own && ttc.name === n)).join('')}</div>`;
    h += `<div class="ttc-chips lets">${[...TT_LET].map((L) => chip(`data-let="${L}"`, L, cur?.L === L)).join('')}</div>
      <div class="ttc-chips nums n4">${[0, 1, 2, 3].map((N) => chip(`data-num="${N}"`, N ? `${cur?.L || 'A'}${N}` : `${cur?.L || 'A'}`, cur && cur.N === N)).join('')}</div>
      <div class="ttc-chips">${chip('data-own', '직접 쓰기', ttc.own, ' dash')}</div>`;
    if (ttc.own) h += `<input id="ttc-name" type="text" maxlength="20" placeholder="예: 보충반 · 심화반 · 1반" value="${esc(ttc.name)}" autocomplete="off">`;
    h += `<p class="ttc-cap">교실</p><div class="ttc-room-g">${[1, 2, 3].map((g) => chip(`data-rg="${g}"`, `${g}학년`, ttc.rg === g, ' sm')).join('')}</div>
      <div class="ttc-chips nums">${Array.from({ length: 12 }, (_, i) => `${ttc.rg}-${i + 1}`).map((r) => chip(`data-room="${r}"`, r, ttc.room === r)).join('')}</div>
      <input id="ttc-room" type="text" maxlength="20" placeholder="다른 곳: 수학실 · 2층 세미나실" value="${/^\d-\d{1,2}$/.test(ttc.room) ? '' : esc(ttc.room)}" autocomplete="off">`;
  } else {
    h += `<div class="ttc-room-g">${[1, 2, 3].map((g) => chip(`data-hg="${g}"`, `${g}학년`, ttc.g === g, ' sm')).join('')}</div>
      <div class="ttc-chips nums">${Array.from({ length: 12 }, (_, i) => chip(`data-hc="${i + 1}"`, `${ttc.g}-${i + 1}`, ttc.c === i + 1)).join('')}</div>`;
  }
  $('ttc-main').innerHTML = h;
}
$('ttc-main').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.subj) ttc.subj = d.subj;
  else if (d.mode) ttc.mode = d.mode;
  else if (d.name) { ttc.name = d.name; ttc.own = false; }
  else if (d.let) { const c = ttParse(ttc.name); ttc.name = c?.N ? `${d.let}${c.N}` : d.let; ttc.own = false; }
  else if (d.num != null) { const L = ttParse(ttc.name)?.L || 'A', N = +d.num; ttc.name = N ? `${L}${N}` : L; ttc.own = false; }
  else if ('own' in d) { ttc.own = true; ttc.name = ''; }
  else if (d.rg) ttc.rg = +d.rg;
  else if (d.room) ttc.room = ttc.room === d.room ? '' : d.room;   // 다시 누르면 교실 지움
  else if (d.hg) { ttc.g = +d.hg; }
  else if (d.hc) ttc.c = +d.hc;
  else return;
  $('ttc-error').textContent = '';
  drawTTC();
  if ('own' in d) $('ttc-name').focus();
});
$('ttc-main').addEventListener('input', (e) => {
  if (e.target.id === 'ttc-name') ttc.name = e.target.value;
  if (e.target.id === 'ttc-room') { ttc.room = e.target.value; $('ttc-main').querySelectorAll('[data-room].on').forEach((x) => x.classList.remove('on')); }
});
$('form-ttc').addEventListener('submit', async (e) => {
  e.preventDefault();
  let key = '', cls, room = '';
  if (ttc.mode === 'hb') {
    if (!ttc.c) { $('ttc-error').textContent = '반을 골라 주세요.'; return; }
    key = `${ttc.g}${String(ttc.c).padStart(2, '0')}`; cls = `${ttc.g}-${ttc.c}`;
  } else {
    cls = ttc.name.trim();
    if (!cls) { $('ttc-error').textContent = '반을 골라 주세요.'; return; }
    const g = ttGroupFor(ttc.subj, cls); if (g) key = 'g:' + g.id;
    room = ttc.room.trim();
  }
  try { await api.saveTimetable(ttc.d, ttc.p, ttc.subj, key, cls, room); $('dlg-ttc').close(); await loadTT(); }
  catch (err) { $('ttc-error').textContent = err.message; }
});
$('ttc-clear').addEventListener('click', async () => {
  try { await api.saveTimetable(ttc.d, ttc.p, '', '', '', ''); $('dlg-ttc').close(); await loadTT(); }
  catch (err) { $('ttc-error').textContent = err.message; }
});
// 2026-12 사용자: 문제지 목록처럼 과목마다 접기(과목 = 연결 문제지의 과목, 없으면 '기타'), 안에서는 차시 숫자 순서
const DECK_PREFIX = /^[\s_\-]*[\[(【〔<]?\s*수업\s*자료\s*[\])】〕>]?[\s_\-:·]*/;   // PDF 파일 이름 앞 '[수업자료]'('(수업 자료)' · '수업자료_' 등도)는 빼고 제목으로
const deckName = (t) => t.replace(/\.pdf$/i, '').replace(DECK_PREFIX, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
function drawDecks() {
  const set = (id) => state.sets.find((x) => x.id === id);
  const subjOf = (d) => set(d.set_id)?.subject || (set(d.set_id) ? '확률과 통계' : '기타');
  const subs = [...new Set(decks.map(subjOf))].sort((a, b) => (a === '기타') - (b === '기타') || SUBJECTS.indexOf(a) - SUBJECTS.indexOf(b));
  const opened = stepOpen();
  const CAR = '<svg class="tstep-car" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const li = (d) => `
    <li class="deck-li" data-deck="${esc(d.id)}">
      ${imgHtml(d.pages?.[0], 'deck-thumb') || '<span class="deck-thumb"></span>'}
      <button type="button" class="deck-main" data-deck-edit>
        <span class="deck-t">${esc(d.title)}</span>
        <span class="deck-i">${(d.pages || []).length}장${set(d.set_id) ? ` · ${esc(set(d.set_id).title)}` : ''}</span></button>
    </li>`;
  $('deck-list').innerHTML = subs.map((sj) => {
    const k = 'D|' + sj, open = opened.has(k);
    const g = decks.filter((d) => subjOf(d) === sj).sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }));
    return `<li class="tstep tsubj${open ? ' open' : ''}">
      <div class="tstep-1"><button type="button" class="tstep-head" data-deck-grp="${esc(k)}" aria-expanded="${open}">${CAR}
        <span class="tstep-t"><strong>${esc(sj)}</strong><span class="muted small">수업 자료 ${g.length}개</span></span></button></div>
      ${open ? `<ul class="tstep-list tsubj-list tdeck-list">${g.map(li).join('')}</ul>` : ''}</li>`;
  }).join('') || '<li class="muted small">아직 올린 수업 자료가 없어요.</li>';
}
function deckSetOptions(sel) {
  $('dk-set').innerHTML = '<option value="">연결 안 함</option>' + state.sets.map((x) => `<option value="${esc(x.id)}"${x.id === sel ? ' selected' : ''}>${esc(x.title)}</option>`).join('');
}
// 예제 자리 (049): 연결 문제지의 예제마다 '몇 장 다음' / '자리 표시 장' / 마지막 장 다음
function deckExRows() {
  const d = editingDeck, set = state.sets.find((x) => x.id === $('dk-set').value);
  const ids = set?.example_ids || [];
  $('dk-ex').classList.toggle('hidden', !d || !ids.length);
  if (!d || !ids.length) return;
  const n = (d.pages || []).length, marks = d.ex_marks || {};
  $('dk-ex-rows').innerHTML = ids.map((pid, i) => {
    const p = state.problems.find((x) => x.id === pid), k = exNum(p) < 999 ? exNum(p) : i + 1, m = marks[k];
    const cur = m ? `${m.ph ? 'r' : 'a'}:${m.p}` : '', h = m?.h ?? (m?.ph ? m.p : null);
    const opts = [['', '마지막 장 다음'], ...(h != null ? [[`r:${h}`, `${h + 1}장 자리 ('예제 ${k}' 장)`]] : []), ...Array.from({ length: n }, (_, j) => [`a:${j}`, `${j + 1}장 다음`])];
    return `<label class="dk-ex-row"><span>예제 ${k} <small class="muted">${esc(short(p?.body || '', 24))}</small></span>
      <select data-exk="${k}">${opts.map(([v, t]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  }).join('');
}
function deckExMarks() {
  const out = {};
  for (const sel of $('dk-ex-rows').querySelectorAll('select[data-exk]')) {
    const [t, p] = sel.value.split(':');
    const old = (editingDeck?.ex_marks || {})[sel.dataset.exk], h = old?.h ?? (old?.ph ? old.p : null);
    if (sel.value) out[sel.dataset.exk] = { p: Number(p), ph: t === 'r', ...(h != null ? { h } : {}) };
    else if (h != null) out[sel.dataset.exk] = { p: -1, ph: false, h };   // 마지막 장 다음 (자리 표시 장은 기억)
  }
  return out;
}
$('dk-set').addEventListener('change', deckExRows);
function openDeckDialog(d) {
  editingDeck = d;
  $('form-deck').reset();
  $('dlg-deck-title').textContent = d ? '수업 자료 고치기' : '수업 자료 올리기';
  $('dk-file-row').classList.toggle('hidden', !!d);
  $('dk-file').required = !d;
  $('dk-title').value = d?.title || '';
  $('dk-title').dataset.auto = '';
  deckSetOptions(d?.set_id || '');
  $('dk-progress').textContent = ''; $('dk-error').textContent = '';
  $('dk-save').textContent = d ? '저장' : '올리기'; $('dk-save').disabled = false;
  $('dk-del').classList.toggle('hidden', !d);
  deckExRows();
  $('dlg-deck').showModal();
}
$('btn-new-deck').addEventListener('click', () => openDeckDialog(null));
$('dk-file').addEventListener('change', () => {
  const f = $('dk-file').files[0], t = $('dk-title');
  if (!f || (t.value.trim() && t.value !== t.dataset.auto)) return;   // 직접 쓴 제목은 그대로, 비었거나 저절로 넣은 제목이면 새 파일 이름으로
  t.value = t.dataset.auto = deckName(f.name);
  // '6차시 …'로 시작하면 같은 'N차시'로 시작하는 학습지가 하나뿐일 때 연결 문제지로 골라 둠
  const m = t.value.match(/^(\d+)\s*차시/);
  if (m && !$('dk-set').value) {
    const hit = state.sets.filter((x) => !x.series_step && new RegExp(`^${m[1]}\\s*차시`).test(x.title));
    if (hit.length === 1) { $('dk-set').value = hit[0].id; deckExRows(); }
  }
});
$('form-deck').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('dk-error').textContent = '';
  const title = $('dk-title').value.replace(DECK_PREFIX, '').trim(), setId = $('dk-set').value || null;
  const btn = $('dk-save'); btn.disabled = true;
  try {
    if (editingDeck) { await api.updateDeck(editingDeck.id, title, setId, $('dk-ex').classList.contains('hidden') ? null : deckExMarks()); toast('저장했어요'); }
    else {
      const f = $('dk-file').files[0];
      if (!f) throw new Error('PDF 파일을 골라 주세요.');
      $('dk-progress').textContent = 'PDF를 그림으로 바꾸는 중…';
      const { pdfToImages } = await import('./deck.js?v=5');
      const blobs = await pdfToImages(f, (i, n) => { $('dk-progress').textContent = `그림으로 바꾸는 중 ${i} / ${n}장`; });
      await api.createDeck(title, setId, blobs, (i, n) => { $('dk-progress').textContent = `올리는 중 ${i} / ${n}장`; }, blobs.marks || {});
      const nm = Object.keys(blobs.marks || {}).length;
      toast(`${blobs.length}장을 올렸어요${nm ? ` · 예제 자리 ${nm}곳을 찾았어요` : ''}`);
    }
    $('dlg-deck').close();
    renderDecks();
  } catch (err) { $('dk-error').textContent = err.message; $('dk-progress').textContent = ''; btn.disabled = false; }
});
$('dk-del').addEventListener('click', async () => {
  const d = editingDeck; if (!d || isViewer()) return;
  if (!confirm(`'${d.title}' 수업 자료를 지울까요? 슬라이드 그림도 같이 지워져요.`)) return;
  try { await api.deleteDeck(d); $('dlg-deck').close(); toast('지웠어요'); renderDecks(); } catch (err) { fail(err); }
});
$('deck-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.deckGrp) {   // 과목 펼치기 · 접기 (문제지 목록과 같은 기억)
    const o = stepOpen(); o.has(b.dataset.deckGrp) ? o.delete(b.dataset.deckGrp) : o.add(b.dataset.deckGrp);
    localStorage.setItem(STEP_OPEN_KEY, JSON.stringify([...o])); drawDecks(); return;
  }
  const d = decks.find((x) => x.id === b.closest('[data-deck]')?.dataset.deck); if (!d) return;
  try {
    if (isViewer()) return;
    if (b.matches('[data-deck-edit]')) openDeckDialog(d);
  } catch (err) { fail(err); b.disabled = false; }
});

// ---------------- 로그인 / 시작 ----------------
// 동료 교사(보기 권한, 029): 대시보드 · 수업 · 수행평가 제출 현황만. 숨기는 것은 css 'body.viewer'
let myRole = 'owner';
const isViewer = () => myRole === 'viewer';
async function enter() {
  $('view-login').classList.add('hidden');
  $('tabs').classList.remove('hidden');
  $('btn-logout').classList.toggle('hidden', isDemo);
  try { myRole = await api.myRole(); } catch { myRole = 'owner'; }
  document.body.classList.toggle('viewer', isViewer());
  $('viewer-note').classList.toggle('hidden', !isViewer());
  if (isViewer() && OWNER_VIEWS.includes(state.tab)) state.tab = 'home';
  await loadAll();
  fillFilters();
  setTab(state.tab);
  if (!isViewer()) api.presentDayCode(null).then(setTopRemote, () => {});
}
$('pw-eye').addEventListener('click', () => {
  const on = $('in-pw').type === 'password';
  $('in-pw').type = on ? 'text' : 'password';
  $('pw-eye').classList.toggle('on', on);
  $('pw-eye').setAttribute('aria-label', on ? '비밀번호 숨기기' : '비밀번호 보기');
});
$('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('login-error').textContent = '';
  try {
    await api.signIn($('in-email').value.trim(), $('in-pw').value);
    if (!(await api.isTeacher())) {
      await api.signOut();
      throw new Error('교사로 등록되지 않은 계정입니다. Supabase의 teachers 테이블에 이메일을 추가하세요. (README 참고)');
    }
    await enter();
  } catch (err) { $('login-error').textContent = err.message; }
});
$('btn-logout').addEventListener('click', async () => { await api.signOut(); location.reload(); });
$('btn-reset-demo').addEventListener('click', () => { if (confirm('데모 데이터를 처음 상태로 되돌릴까요?')) { api.resetDemo(); location.reload(); } });

(async function init() {
  $('demo-banner').classList.toggle('hidden', !isDemo);
  if (demoByUrl) {   // 실제 사이트에서 ?demo 로 연 것
    const b = $('demo-banner'), reset = $('btn-reset-demo');
    const end = document.createElement('a'); end.href = '?demo=0'; end.textContent = '데모 끝내기'; end.className = 'small';
    b.textContent = '데모: 가짜 학생 36명(3개 반)의 예시 기록이에요. 실제 학생 데이터와 섞이지 않아요. ';
    b.append(reset, ' · ', end);
    document.querySelectorAll('a[href="index.html"]').forEach((a) => { a.href = 'index.html?demo'; });
  }
  $('f-th').value = DEFAULT_THRESHOLD;
  try {
    const session = await api.getSession();
    if (session && (await api.isTeacher())) await enter();
    else $('view-login').classList.remove('hidden');
  } catch (e) { fail(e); $('view-login').classList.remove('hidden'); }
})();

// 옛 파일 막기 (2026-12 사용자 폰이 고친 뒤에도 예전 문제지 목록을 보여 줌 — 학생 · 교실 화면 checkFresh와 같은 방식):
// 서버 teacher.html이 다른 teacher.js 버전을 부르면 파일을 새로 받아 다시 읽음. 버전마다 한 번, 열린 창(문제 · 문제지 고치기 · 수업 등)이 없을 때만
const freshSafe = () => !document.querySelector('dialog[open]');
async function checkFresh() {
  try {
    if (!freshSafe()) return;
    const mine = /[?&]v=(\d+)/.exec(import.meta.url)?.[1];
    const t = await (await fetch('teacher.html', { cache: 'reload' })).text();
    const live = /teacher\.js\?v=(\d+)/.exec(t)?.[1];
    if (!mine || !live || live === mine) return;
    const k = 'math-quiz-teacher-fresh:' + live;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, '1');
    await Promise.all([...t.matchAll(/(?:href|src)="([^"]+\?v=\d+)"/g)].map((m) => fetch(m[1], { cache: 'reload' }).catch(() => {})));
    if (!freshSafe()) return;   // 받는 동안 창을 열었으면 다음에
    location.reload();
  } catch { /* 인터넷 끊김 등: 그냥 둠 */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkFresh(); });
setTimeout(checkFresh, 1500);

// ---------------- 068 수업반 (이동수업) ----------------
// 2026-12 사용자: 이동수업이 많음 → 과목마다 수업반, 명단 붙여넣기 + 눌러 고치기. 한 학생은 과목마다 한 반(서버가 옮김)
const grp = { roster: null, edit: null, sel: new Set(), subject: '' };
async function renderGroups() {
  const box = $('group-list');
  if (!grp.roster) { try { grp.roster = await api.listStudents(); } catch { grp.roster = []; } }
  const reg = new Set(grp.roster.map((x) => x.student_no));
  const subs = [...new Set([...SUBJECTS, ...state.groups.map((g) => g.subject)])].filter((x) => state.groups.some((g) => g.subject === x));
  if (!subs.length) { box.innerHTML = '<div class="card"><p class="muted" style="margin:0">아직 수업반이 없어요. 위 [+ 수업반 만들기]로 시작하세요.</p></div>'; return; }
  box.innerHTML = subs.map((sj) => {
    const gs = state.groups.filter((g) => g.subject === sj).sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }));
    return `<div class="card grp-card"><div class="grp-subj">${esc(sj)} <span class="muted small">수업반 ${gs.length}개 · ${gs.reduce((a, g) => a + g.members.length, 0)}명</span></div>
      <ul class="list grp-list">${gs.map((g) => { const un = g.members.filter((no) => !reg.has(no)).length;
        return `<li><button type="button" class="grp-item" data-gid="${esc(g.id)}"><b>${esc(g.name)}</b><span class="muted small">${g.members.length}명${un ? ` · 가입 전 ${un}명` : ''}</span><span class="grp-go">고치기 ›</span></button></li>`; }).join('')}</ul></div>`;
  }).join('');
}
$('group-list').addEventListener('click', (e) => { const b = e.target.closest('[data-gid]'); if (b) openGroup(state.groups.find((g) => g.id === b.dataset.gid)); });
$('btn-new-group').addEventListener('click', () => openGroup(null));
async function openGroup(g) {
  if (!grp.roster) { try { grp.roster = await api.listStudents(); } catch { grp.roster = []; } }
  grp.edit = g; grp.sel = new Set(g?.members || []);
  const last = localStorage.getItem('math-quiz-group-subject');
  grp.subject = g?.subject || (SUBJECTS.includes(last) ? last : '확률과 통계');
  $('dlg-group-title').textContent = g ? `${g.name} 고치기` : '수업반 만들기';
  $('g-subject').innerHTML = [...new Set([...SUBJECTS, grp.subject])].map((x) => `<option${x === grp.subject ? ' selected' : ''}>${esc(x)}</option>`).join('');
  $('g-name').value = g?.name || ''; $('g-paste').value = ''; $('g-paste-msg').textContent = ''; $('g-error').textContent = '';
  $('g-paste-box').open = !g; $('g-del').classList.toggle('hidden', !g);
  drawGroupPick(); $('dlg-group').showModal();
}
$('g-subject').addEventListener('change', () => { grp.subject = $('g-subject').value; drawGroupPick(); });
// 학번 반마다 접은 칸: 이름 버튼(넣은 학생 진하게), 같은 과목 다른 수업반 학생은 그 반 이름 표시(누르면 이 반으로 옮김)
function drawGroupPick() {
  const names = new Map(grp.roster.map((x) => [x.student_no, x.student_name]));
  const other = new Map();
  for (const g of state.groups) if (g.subject === grp.subject && g.id !== grp.edit?.id) for (const no of g.members) other.set(no, g.name);
  const all = [...new Set([...names.keys(), ...grp.sel])].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true }));
  const by = new Map();
  for (const no of all) { const c = classOf(no); if (!by.has(c)) by.set(c, []); by.get(c).push(no); }
  const open = new Set([...$('g-pick').querySelectorAll('details[open]')].map((d) => d.dataset.c));
  $('g-pick').innerHTML = [...by].map(([c, nos]) => {
    const n = nos.filter((no) => grp.sel.has(no)).length;
    return `<details data-c="${esc(c)}"${open.has(c) || (n && !open.size) ? ' open' : ''}><summary><b>${esc(c)}</b> <span class="${n ? 'grp-n' : 'muted'} small">${n} / ${nos.length}명</span>
        <button type="button" class="link small" data-all="${esc(c)}">${n === nos.length ? '모두 빼기' : '모두 넣기'}</button></summary>
      <div class="grp-names">${nos.map((no) => `<button type="button" data-no="${esc(no)}" class="${grp.sel.has(no) ? 'on' : ''}">${esc(names.get(no) || '가입 전')}<small>${esc(no)}${other.has(no) && !grp.sel.has(no) ? ` · ${esc(other.get(no))}` : ''}</small></button>`).join('')}</div></details>`;
  }).join('') || '<p class="muted small">가입한 학생이 없어요. 명단을 붙여 넣으면 가입 전 학생도 넣을 수 있어요.</p>';
  $('g-count').textContent = `${grp.sel.size}명`;
}
$('g-pick').addEventListener('click', (e) => {
  const a = e.target.closest('[data-all]');
  if (a) {
    e.preventDefault();
    const nos = [...$('g-pick').querySelectorAll(`details[data-c="${CSS.escape(a.dataset.all)}"] [data-no]`)].map((b) => b.dataset.no);
    const allIn = nos.every((no) => grp.sel.has(no));
    for (const no of nos) allIn ? grp.sel.delete(no) : grp.sel.add(no);
    drawGroupPick(); return;
  }
  const b = e.target.closest('[data-no]'); if (!b) return;
  grp.sel.has(b.dataset.no) ? grp.sel.delete(b.dataset.no) : grp.sel.add(b.dataset.no);
  b.classList.toggle('on', grp.sel.has(b.dataset.no));
  const d = b.closest('details'), nos = [...d.querySelectorAll('[data-no]')], n = nos.filter((x) => grp.sel.has(x.dataset.no)).length;
  const sp = d.querySelector('summary span'); sp.textContent = `${n} / ${nos.length}명`; sp.className = `${n ? 'grp-n' : 'muted'} small`;
  d.querySelector('[data-all]').textContent = n === nos.length ? '모두 빼기' : '모두 넣기';
  $('g-count').textContent = `${grp.sel.size}명`;
});
$('g-paste-go').addEventListener('click', () => {
  const nos = [...new Set(($('g-paste').value.match(/(?<!\d)\d{5}(?!\d)/g) || []))];
  if (!nos.length) { $('g-paste-msg').textContent = '5자리 학번을 찾지 못했어요.'; return; }
  const reg = new Set(grp.roster.map((x) => x.student_no)), add = nos.filter((no) => !grp.sel.has(no));
  for (const no of nos) grp.sel.add(no);
  const un = nos.filter((no) => !reg.has(no)).length;
  $('g-paste-msg').textContent = `학번 ${nos.length}개 중 ${add.length}명을 새로 넣었어요${un ? ` (가입 전 ${un}명)` : ''}.`;
  $('g-paste').value = ''; drawGroupPick();
});
$('form-group').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('g-name').value.trim(), subject = $('g-subject').value;
  if (!name) { $('g-error').textContent = '반 이름을 넣어 주세요.'; return; }
  if (state.groups.some((g) => g.subject === subject && g.name === name && g.id !== grp.edit?.id)) { $('g-error').textContent = '같은 과목에 같은 이름의 반이 있어요.'; return; }
  const moving = state.groups.filter((g) => g.subject === subject && g.id !== grp.edit?.id).map((g) => [g.name, g.members.filter((no) => grp.sel.has(no)).length]).filter(([, n]) => n);
  if (moving.length && !confirm(`${moving.map(([nm, n]) => `${nm} ${n}명`).join(', ')}은 이 반으로 옮겨져요. 저장할까요?`)) return;
  try {
    await api.saveClassGroup(grp.edit?.id || null, subject, name, [...grp.sel]);
    localStorage.setItem('math-quiz-group-subject', subject);
    setGroups(await api.listClassGroups()); fillFilters(); $("dlg-group").close(); renderGroups(); toast(`${name}을 저장했어요 (${grp.sel.size}명)`);
  } catch (err) { $('g-error').textContent = err.message; }
});
$('g-del').addEventListener('click', async () => {
  const g = grp.edit; if (!g || !confirm(`${g.name}을 지울까요? 학생 기록은 그대로 남아요.`)) return;
  try { await api.deleteClassGroup(g.id); setGroups(await api.listClassGroups()); fillFilters(); $("dlg-group").close(); renderGroups(); toast('지웠어요'); }
  catch (err) { $('g-error').textContent = err.message; }
});

// ---------------- 072 시험 · 수행평가 일정 (2026-12 사용자: 교사가 넣으면 학생 처음 화면에 D-day) ----------------
// 처음 화면 메뉴 카드 '일정'(설명 = 가장 가까운 일정) → 목록 창 → 넣기 창(종류 · 이름 · 과목 · 날짜 · 교시 · 누구에게 · 시험 범위 · 한 줄 안내)
const EV_KIND = { exam: '시험', task: '수행평가', etc: '기타' };
const evToday = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
const evN = (day) => Math.round((Date.parse(day) - Date.parse(evToday())) / 864e5);
const evDD = (n) => (n === 0 ? 'D-day' : n > 0 ? `D-${n}` : `D+${-n}`);
const evDayK = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${m}/${dd}(${DOW[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]})`; };
async function loadEvents() {
  try { homeCache.events = await api.listEvents(); } catch { homeCache.events = homeCache.events || []; }
  drawHomeRest();
  if ($('dlg-evs').open) drawEvents();
}
function evHomeSub() {
  if (!homeCache.events) return '시험 · 수행평가 일정';
  const up = homeCache.events.filter((e) => evN(e.day) >= 0);
  return up.length ? `${evDD(evN(up[0].day))} ${up[0].title}${up.length > 1 ? ` 외 ${up.length - 1}개` : ''}` : '시험 · 수행평가 날짜를 넣으면 학생에게 D-day';
}
function evTargetLabel(ts) {
  if (!ts?.length) return '모든 학생';
  return ts.map((k) => {
    if (k.startsWith('y:')) return `${k.slice(2)}학년`;
    if (k.startsWith('c:')) return `${k[2]}-${+k.slice(3)}`;
    const g = state.groups.find((x) => 'g:' + x.id === k); return g ? gLabel(g) : '(지운 수업반)';
  }).join(' · ');
}
function openEvents() { drawEvents(); $('evs-error').textContent = ''; $('dlg-evs').showModal(); if (!homeCache.events) loadEvents(); }
function drawEvents() {
  const list = homeCache.events || [], up = list.filter((e) => evN(e.day) >= 0), past = list.filter((e) => evN(e.day) < 0).reverse();
  const row = (e) => { const n = evN(e.day);
    return `<button type="button" class="evs-row${n >= 0 && n <= 7 ? ' soon' : ''}${n < 0 ? ' past' : ''}" ${isViewer() ? 'disabled' : `data-ev="${esc(e.id)}"`}>
      <span class="evs-d">${evDD(n)}</span><span class="evs-tx"><b><i class="evs-k k-${e.kind}">${EV_KIND[e.kind]}</i>${esc(e.title)}</b>
      <span>${evDayK(e.day)}${e.period ? ` ${e.period}교시` : ''} · ${esc(evTargetLabel(e.targets))}${(e.units || []).length || (e.set_ids || []).length ? ' · 범위 있음' : ''}</span></span>${isViewer() ? '' : '<i class="evs-go">›</i>'}</button>`; };
  $('evs-list').innerHTML = !homeCache.events ? '<p class="muted small">불러오는 중…</p>'
    : (up.length ? up.map(row).join('') : '<p class="muted small evs-empty">다가오는 일정이 없어요.</p>')
      + (past.length ? `<details class="evs-past"><summary>지난 일정 ${past.length}개</summary>${past.map(row).join('')}</details>` : '');
}
$('evs-list').addEventListener('click', (e) => { const b = e.target.closest('[data-ev]'); if (b) openEv(homeCache.events.find((x) => x.id === b.dataset.ev)); });
$('evs-add').addEventListener('click', () => openEv(null));
const evf = {};
function openEv(ev) {
  const last = (homeCache.events || []).at(-1);
  const d0 = ev?.day || new Date(Date.now() + 9 * 36e5 + 7 * 864e5).toISOString().slice(0, 10);
  Object.assign(evf, { id: ev?.id || null, kind: ev?.kind || 'exam', title: ev?.title || '', subject: ev?.subject || last?.subject || ttLastSubjSafe(),
    day: ev?.day || '', period: ev?.period || null, note: ev?.note || '', detail: ev?.detail || '', targets: [...(ev?.targets || [])], units: [...(ev?.units || [])], set_ids: [...(ev?.set_ids || [])],
    month: d0.slice(0, 7) });
  $('ev-title').textContent = ev ? '일정 고치기' : '일정 넣기';
  $('ev-ok').textContent = ev ? '바꾸기' : '넣기';
  $('ev-del').classList.toggle('hidden', !ev);
  $('ev-error').textContent = '';
  drawEv(); $('dlg-ev').showModal(); $('dlg-ev').querySelector('.dlg-body').scrollTop = 0;
}
function ttLastSubjSafe() { return (tt || []).at(-1)?.subject || '확률과 통계'; }
function drawEv() {
  const chip = (attr, label, on, cls = '') => `<button type="button" class="ttc-chip${cls}${on ? ' on' : ''}" ${attr}>${esc(label)}</button>`;
  let h = `<p class="ttc-cap">종류</p><div class="ttc-chips">${Object.entries(EV_KIND).map(([k, v]) => chip(`data-kind="${k}"`, v, evf.kind === k)).join('')}</div>
    <p class="ttc-cap">이름</p><input id="ev-name" type="text" maxlength="40" autocomplete="off" value="${esc(evf.title)}" placeholder="${evf.kind === 'exam' ? '예: 1학기 중간고사' : evf.kind === 'task' ? '예: 확률 탐구 보고서' : '예: 단원 점검 퀴즈'}">
    <p class="ttc-cap">과목</p><div class="ttc-chips">${SUBJECTS.map((x) => chip(`data-esubj="${esc(x)}"`, SUBJ_SHORT[x] || x, evf.subject === x)).join('')}</div>`;
  // 날짜: 앱 모양 달력(수행평가 예약 고르기 창과 같은 모양), 오늘부터 1년
  const [Y, M] = evf.month.split('-').map(Number), first = new Date(Y, M - 1, 1).getDay(), n = new Date(Y, M, 0).getDate();
  const today = evToday(), max = new Date(Date.now() + 9 * 36e5 + 365 * 864e5).toISOString().slice(0, 10);
  const others = new Set((homeCache.events || []).filter((e) => e.id !== evf.id).map((e) => e.day));
  let days = '<span></span>'.repeat(first);
  for (let d = 1; d <= n; d++) {
    const ds = `${Y}-${String(M).padStart(2, '0')}-${String(d).padStart(2, '0')}`, w = (first + d - 1) % 7;
    const cls = [w === 0 ? 'sun' : w === 6 ? 'sat' : '', ds === evf.day ? 'is-s is-e' : '', ds === today ? 'today' : '', others.has(ds) ? 'has' : ''].filter(Boolean).join(' ');
    days += `<button type="button" data-eday="${ds}" class="${cls}"${ds < today || ds > max ? ' disabled' : ''}>${d}</button>`;
  }
  const curM = today.slice(0, 7);
  h += `<p class="ttc-cap">날짜${evf.day ? ` <span class="ev-pick">${evDayK(evf.day)} · ${evDD(evN(evf.day))}</span>` : ''}</p>
    <div class="ev-cal"><div class="pk-mon"><button type="button" data-emon="-1" aria-label="이전 달"${evf.month <= curM ? ' disabled' : ''}>‹</button><strong>${Y}년 ${M}월</strong><button type="button" data-emon="1" aria-label="다음 달">›</button></div>
    <div class="pk-week"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div><div class="pk-days">${days}</div></div>
    <p class="ttc-cap">교시</p><div class="ttc-chips">${chip('data-eper="0"', '정하지 않음', !evf.period, ' sm')}${[1, 2, 3, 4, 5, 6, 7].map((p) => chip(`data-eper="${p}"`, `${p}교시`, evf.period === p, ' sm')).join('')}</div>`;
  // 누구에게 (2026-12 사용자: 전체 · 학년은 한 줄 같은 모양, 그 아래 고른 과목의 개설반만)
  // 개설반 = 그 과목 수업반 + 시간표에서 그 과목을 가르치는 원래 반(3-3)
  const tg = (k) => evf.targets.includes(k);
  const opened = [...state.groups.filter((g) => g.subject === evf.subject).map((g) => ['g:' + g.id, g.name]),
    ...[...new Set((tt || []).filter((t) => t.subject === evf.subject && /^\d{3}$/.test(t.cls_key) && +t.cls_key.slice(1) > 0).map((t) => t.cls_key))].sort()
      .map((k) => ['c:' + k, `${k[0]}-${+k.slice(1)}`])].sort((a, b) => a[1].localeCompare(b[1], 'ko', { numeric: true }));
  h += `<p class="ttc-cap">누구에게</p><div class="ttc-chips ev-who">${chip('data-etg=""', '전체', !evf.targets.length, ' sm')}${[1, 2, 3].map((y) => chip(`data-etg="y:${y}"`, `${y}학년 전체`, tg('y:' + y), ' sm')).join('')}</div>
    <p class="ev-subcap">${esc(SUBJ_SHORT[evf.subject] || evf.subject)} 개설반</p>`
    + (opened.length ? `<div class="ttc-chips">${opened.map(([k, n]) => chip(`data-etg="${esc(k)}"`, n, tg(k), ' sm')).join('')}</div>`
      : '<p class="ev-hint">이 과목 개설반이 없어요. 수업반이나 시간표에 넣으면 여기 보여요.</p>');
  // 시험 범위: 단원 · 차시 문제지 (학생 화면이 범위 유형 중 약한 것을 골라 연습으로)
  if (evf.kind === 'exam') {
    const us = (UNIT_TYPES[evf.subject] || []).map((x) => x[0]);
    const ss = state.sets.filter((x) => !x.series_step && (x.subject || '확률과 통계') === evf.subject && LESSON.has(kindOf(x))).sort(setSort);
    h += `<p class="ttc-cap">시험 범위 <span class="ev-hint">학생에게 범위 안 약한 유형을 연습으로 이어 줘요</span></p>`
      + (us.length ? `<div class="ttc-chips">${us.map((u) => chip(`data-eunit="${esc(u)}"`, u, evf.units.includes(u), ' sm')).join('')}</div>` : '')
      + (ss.length ? `<details class="ev-sets"${evf.set_ids.length ? ' open' : ''}><summary>차시로 고르기${evf.set_ids.length ? ` · ${evf.set_ids.length}개` : ''}</summary><div class="ttc-chips">${ss.map((x) => chip(`data-eset="${esc(x.id)}"`, x.title, evf.set_ids.includes(x.id), ' sm')).join('')}</div></details>` : '')
      + (!us.length && !ss.length ? '<p class="muted small">이 과목은 아직 고를 단원 · 차시가 없어요.</p>' : '');
  }
  h += `<p class="ttc-cap">한 줄 안내 <span class="muted small">(선택)</span></p><input id="ev-note" type="text" maxlength="60" autocomplete="off" value="${esc(evf.note)}" placeholder="${evf.kind === 'exam' ? '예: 교과서 10~44쪽 · 계산기 없음' : '예: 준비물 태블릿'}">
    <p class="ttc-cap">자세한 안내 <span class="muted small">(선택 · 학생이 일정을 누르면 보여요)</span></p><textarea id="ev-detail" rows="4" maxlength="1000" placeholder="예: 시험 시간 50분 · 객관식 15문항, 서술형 5문항&#10;준비물: 컴퓨터용 사인펜">${esc(evf.detail)}</textarea>`;
  $('ev-main').innerHTML = h;
}
const evToggle = (arr, v) => { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); };
$('ev-main').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.kind) evf.kind = d.kind;
  else if (d.esubj) { if (evf.subject !== d.esubj) { evf.units = []; evf.set_ids = []; evf.targets = evf.targets.filter((k) => k.startsWith('y:')); } evf.subject = d.esubj; }
  else if (d.emon) { const [y, m] = evf.month.split('-').map(Number), t = new Date(y, m - 1 + +d.emon, 1); evf.month = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`; }
  else if (d.eday) evf.day = d.eday;
  else if (d.eper != null) evf.period = +d.eper || null;
  else if (d.etg != null) { if (!d.etg) evf.targets = []; else evToggle(evf.targets, d.etg); }
  else if (d.eunit) evToggle(evf.units, d.eunit);
  else if (d.eset) evToggle(evf.set_ids, d.eset);
  else return;
  $('ev-error').textContent = '';
  const open = $('ev-main').querySelector('.ev-sets')?.open, y = $('dlg-ev').querySelector('.dlg-body').scrollTop;
  drawEv();
  if (open) $('ev-main').querySelector('.ev-sets').open = true;
  $('dlg-ev').querySelector('.dlg-body').scrollTop = y;
});
$('ev-main').addEventListener('input', (e) => {
  if (e.target.id === 'ev-name') evf.title = e.target.value;
  if (e.target.id === 'ev-note') evf.note = e.target.value;
  if (e.target.id === 'ev-detail') evf.detail = e.target.value;
});
$('form-ev').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!evf.title.trim()) { $('ev-error').textContent = '이름을 넣어 주세요.'; $('ev-name').focus(); return; }
  if (!evf.day) { $('ev-error').textContent = '날짜를 골라 주세요.'; return; }
  const row = { ...evf, units: evf.kind === 'exam' ? evf.units : [], set_ids: evf.kind === 'exam' ? evf.set_ids : [] };
  try { await api.saveEvent(row); $('dlg-ev').close(); await loadEvents(); }
  catch (err) { $('ev-error').textContent = err.message; }
});
$('ev-del').addEventListener('click', async () => {
  if (!evf.id || !confirm('이 일정을 지울까요? 학생 화면에서도 사라져요.')) return;
  try { await api.deleteEvent(evf.id); $('dlg-ev').close(); await loadEvents(); }
  catch (err) { $('ev-error').textContent = err.message; }
});
