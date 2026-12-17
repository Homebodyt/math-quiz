// 발표 전용 화면 (030, 2026-12 사용자 요청): 교실 컴퓨터에서 로그인 없이 수업 코드(6자리, 그날 밤 12시까지)로 수업 자료를 띄움.
// - 031: 코드는 하루 하나 → 넣으면 수업 자료 목록(과목 탭, 연결 문제지의 과목 · 없으면 '기타')에서 골라 발표, [자료 바꾸기]로 다시 고름
// - 코드 칸은 별표(사용자 요청: 유출 방지), 열면 이 탭에만 기억(sessionStorage) → 탭을 닫으면 다시 넣어야 함
// - 장 넘기기: ◀ ▶ · 키보드 화살표/PageUp·PageDown(발표용 리모컨)/스페이스 · 그림 아무 곳이나 누르면 다음 장, 오른쪽 버튼은 앞 장(사용자 요청)
// - [열기]를 누르면 바로 전체 화면(사용자 요청: 화면 가득)
// - 연결된 문제지가 있으면 수업 모드 시작/끝(사용자 선택: 교실 컴퓨터에서도 가능) · 상태(숫자만) · 결과(문항별 정답률, 이름 없음)
// - 선생님이 코드를 끄거나 시간이 지나면 다음 확인(5초) 때 코드 화면으로 돌아감
import { api } from './api.js?v=69';
import { SUBJECTS, DEFAULT_THRESHOLD } from './config.js?v=30';
import { esc, CHOICE_MARKS } from './grade.js';
import { fracText, mathText, problemHtml } from './paper.js?v=15';
import { Ink, inkTool, setInkWidth, INK_COLORS } from './ink.js?v=2';
import { conceptHtml, parseLesson, lessonSteps, lessonSlideHtml } from './concept.js?v=7';

const $ = (id) => document.getElementById(id);
const KEY = 'math-quiz-present-code', DKEY = 'math-quiz-present-deck';
let list = [], tab = '전체';
let code = null, deck = null, idx = 0, status = null, poll = null, busy = false;
let stageInk = null, probInk = null;   // 049 필기 칸 (아래에서 만듦)

function toast(msg) {
  const t = $('pv-toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.add('hidden'), 3000);
}
function show(id) {
  for (const v of ['pv-code', 'pv-pick', 'pv-show', 'pv-res', 'pv-prob', 'pv-rv']) $(v).classList.toggle('hidden', v !== id);
  if (id !== 'pv-prob' && focused) setFocus(null);   // 설명 중 문제 화면을 닫으면 학생 화면은 '설명 중'만
  if (stageInk) setPen(penOn);   // 필기는 보이는 화면에서만
}

// ── 코드 넣기
function toCode(msg = '') {
  code = null; deck = null; list = []; status = null; clearInterval(poll);
  try { sessionStorage.removeItem(KEY); sessionStorage.removeItem(DKEY); } catch { /* 무시 */ }
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('pv-in').value = ''; $('pv-err').textContent = msg;
  show('pv-code'); $('pv-in').focus();
}
$('pv-in').addEventListener('input', () => { $('pv-in').value = $('pv-in').value.replace(/\D/g, '').slice(0, 6); $('pv-err').textContent = ''; });
$('pv-form').addEventListener('submit', (e) => {
  e.preventDefault();
  // 전체 화면은 누른 순간에만 허락되므로 코드 확인 전에 먼저 켬(코드가 틀리면 다시 끔)
  // 폰에서는 저절로 전체 화면을 켜지 않음(고르기 화면이 가려짐) — [가로로 보기] · [전체 화면]으로
  if (/^\d{6}$/.test($('pv-in').value) && !document.fullscreenElement && !isPhone()) document.documentElement.requestFullscreen?.().catch(() => {});
  open($('pv-in').value);
});

async function open(c, deckId = null) {
  if (!/^\d{6}$/.test(c)) { $('pv-err').textContent = '코드 6자리를 넣어 주세요.'; return; }
  $('pv-go').disabled = true;
  try {
    const r = await api.presentOpen(c);
    code = c; list = r.decks || []; tab = '전체';
    try { sessionStorage.setItem(KEY, c); } catch { /* 무시 */ }
    if (deckId && list.some((d) => d.id === deckId)) await pick(deckId, false); else showPick();
  } catch (err) {
    $('pv-err').textContent = err.message; $('pv-in').value = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  finally { $('pv-go').disabled = false; }
}

// ── 수업 자료 고르기 (2026-12 사용자 요청)
// 맨 윗줄 필터 [전체] + 과목(미적분Ⅱ까지 4과목은 자료가 없어도 늘 보임) + [기타](있을 때만)
// 맨 위 '최근에 띄운 자료' = 마지막으로 띄운 자료와 같은 과목에서 앞뒤 2개씩(±2차시, 5개), 아래는 가나다 순(숫자는 크기대로: 2차시 → 10차시)
const subjOf = (d) => d.subject || '기타';
const byTitle = (a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true });
const safeImg = (u) => (u && /^(https?:\/\/|data:image\/)/i.test(u) ? `<img src="${esc(u)}" alt="" loading="lazy">` : '<span></span>');
// 062: 슬라이드 없이 문제지만 고른 것(noslides)은 '슬라이드 없음 · 예제 N'
const nText = (d) => (d.noslides || !d.n ? `${d.lesson ? '수업 흐름' : '슬라이드 없음'}${d.n_ex ? ` · 예제 ${d.n_ex}` : ''}` : `${d.n}장`);
const cardHtml = (d, last) => `<button type="button" class="pv-card${last ? ' last' : ''}" data-id="${esc(d.id)}">${safeImg(d.thumb)}
  ${last ? '<em>지난번에 띄움</em>' : ''}<b>${esc(d.title)}</b><small>${nText(d)}${d.set_title && d.set_title !== d.title ? ` · ${esc(d.set_title)}` : ''}</small></button>`;
// 아래 목록은 그림 없는 제목 목록(사용자: 교실 컴퓨터에서 내리기 불편) — [전체]는 과목마다 세로 칸, 과목 필터는 여러 칸으로 흘림
// 찾기 칸(띄어쓰기 · 대소문자 무시): 치면 바로 거르고 '최근에 띄운 자료'는 숨김, 맞는 게 하나면 Enter로 열기
const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, '');
const rowHtml = (d) => `<button type="button" class="pv-tl" data-id="${esc(d.id)}"><b>${esc(d.title)}</b><small>${nText(d)}</small></button>`;
let found = [];
function showPick() {
  clearInterval(poll); deck = null; status = null;
  try { sessionStorage.removeItem(DKEY); } catch { /* 무시 */ }
  document.title = '수업 자료 고르기 · 발표 화면';
  $('pv-q').value = '';
  show('pv-pick'); renderPick(); $('pv-pick').scrollTop = 0;
  if (!isPhone()) $('pv-q').focus({ preventScroll: true });   // 폰은 자판이 화면을 가려서 안 함
}
function renderPick() {
  const subs = ['전체', ...SUBJECTS, ...(list.some((d) => !d.subject || !SUBJECTS.includes(d.subject)) ? ['기타'] : [])];
  const inTab = (d, t) => t === '전체' || (t === '기타' ? !SUBJECTS.includes(d.subject) : d.subject === t);
  if (!subs.includes(tab)) tab = '전체';
  $('pv-tabs').innerHTML = subs.map((x) => {
    const n = list.filter((d) => inTab(d, x)).length;
    return `<button type="button" data-tab="${esc(x)}" class="${x === tab ? 'on' : ''}${n ? '' : ' empty'}">${esc(x)} <small>${n}</small></button>`;
  }).join('');
  const q = norm($('pv-q').value);
  const shown = list.filter((d) => inTab(d, tab) && (!q || norm(d.title).includes(q) || norm(d.set_title).includes(q))).sort(byTitle);
  found = q ? shown : [];
  // 최근에 띄운 자료: 과목마다 한 줄(그 과목에서 마지막으로 띄운 것 ±2, 가나다 순) — 방금 띄운 과목이 위, 30일 넘게 안 띄운 과목은 숨김
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const rows = q ? [] : [...new Set(shown.map(subjOf))].map((sub) => {
    const same = shown.filter((d) => subjOf(d) === sub);
    const last = same.filter((d) => d.last_shown_at && d.last_shown_at >= since).sort((x, y) => y.last_shown_at.localeCompare(x.last_shown_at))[0];
    if (!last) return null;
    const i = same.indexOf(last), from = Math.max(0, Math.min(i - 2, same.length - 5));
    return { sub, last, near: same.slice(from, from + 5) };
  }).filter(Boolean).sort((x, y) => y.last.last_shown_at.localeCompare(x.last.last_shown_at));
  $('pv-recent').innerHTML = rows.length ? `<h2>최근에 띄운 자료</h2>${rows.map((r) => `<div class="pv-row-near">
      <span class="pv-sub">${esc(r.sub)}</span><div class="pv-grid pv-near">${r.near.map((d) => cardHtml(d, d === r.last)).join('')}</div></div>`).join('')}` : '';
  const head = q ? `<h2>찾은 자료 <small>${shown.length}개${shown.length === 1 ? ' · Enter를 누르면 열려요' : ''}</small></h2>` : `<h2>${esc(tab)} <small>가나다 순</small></h2>`;
  let body;
  if (!shown.length) body = `<p class="pv-empty">${q ? '찾는 자료가 없어요.' : list.length ? `'${esc(tab)}' 과목 수업 자료가 아직 없어요.` : '아직 올린 수업 자료가 없어요. 선생님 화면 → 문제지 → 수업 자료에서 PDF를 올려 주세요.'}</p>`;
  else if (tab === '전체') {
    const cols = [...SUBJECTS, '기타'].map((sub) => [sub, shown.filter((d) => (sub === '기타' ? !SUBJECTS.includes(d.subject) : d.subject === sub))]).filter(([, l]) => l.length);
    body = `<div class="pv-cols">${cols.map(([sub, l]) => `<div class="pv-col"><h3>${esc(sub)} <small>${l.length}</small></h3>${l.map(rowHtml).join('')}</div>`).join('')}</div>`;
  } else body = `<div class="pv-flow">${shown.map(rowHtml).join('')}</div>`;
  $('pv-grid').innerHTML = head + body;
}
$('pv-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  tab = b.dataset.tab; renderPick();
});
$('pv-q').addEventListener('input', renderPick);
$('pv-q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && found.length === 1) pick(found[0].id);
  else if (e.key === 'Escape') { $('pv-q').value = ''; renderPick(); }
});
$('pv-recent').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) pick(b.dataset.id); });
$('pv-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) pick(b.dataset.id); });
$('pv-pick-out').addEventListener('click', () => { if (confirm('발표 화면을 나갈까요? 다시 열려면 코드를 넣어야 해요.')) toCode(); });
async function pick(id, review = true) {
  try {
    deck = await api.presentDeck(code, id);
    try { sessionStorage.setItem(DKEY, id); } catch { /* 무시 */ }
    document.title = `${deck.title} · 발표 화면`;
    loadInk(); buildSeq();
    idx = 0; status = null; rvClasses = []; show('pv-show'); draw(); setLiveUi(); barWake();
    loadReview(review);   // 지난 수업 복습할 반이 있으면 (새로 고른 자료면) 복습 화면부터
    clearInterval(poll);
    if (deck.set) { await refresh(); poll = setInterval(refresh, 5000); }
  } catch (err) {
    if (/코드 시간이 지났/.test(err.message)) toCode('선생님이 코드를 껐거나 시간이 지났어요. 새 코드를 넣어 주세요.');
    else toast(err.message);
  }
}
// 발표 중 다른 자료로 (목록을 새로 받아 옴: 그사이 올린 자료도 보이게)
$('pv-switch').addEventListener('click', async () => {
  try { list = (await api.presentOpen(code)).decks || []; showPick(); }
  catch (err) { if (/코드/.test(err.message)) toCode('선생님이 코드를 껐거나 시간이 지났어요. 새 코드를 넣어 주세요.'); else toast(err.message); }
});

// ── 슬라이드
let wipeKey = null;   // 064 빈 화면을 켠 장
// 빈 화면 켜기 · 끄기 (필기 도구 줄 · 아래 줄 [빈 화면] · 폰 리모컨, 2026-12 사용자: 오른쪽 판서 칸 대신 필요할 때만)
function setWipe(on) {
  const e = seq[idx]; if (!e || !vis('pv-show') || e.type === 'blank') return;
  const k = on ? e.key : null; if (k === wipeKey) return;
  wipeKey = k; draw();
  if (on && !penOn) setPen(true);   // 빈 화면은 쓰려고 켜는 것 → 필기도 같이 켬
}
$('pv-wipe').addEventListener('click', () => setWipe(!wipeKey));
function draw() {
  const n = seq.length;
  idx = Math.max(0, Math.min(idx, n - 1));
  const e = seq[idx];
  if (wipeKey !== e?.key) wipeKey = null;
  const w = !!wipeKey;   // 064 빈 화면: 지금 장을 가리고 빈 칠판에 따로 씀(장 필기와 따로 기억)
  $('pv-miss')?.remove();
  $('pv-img').classList.toggle('hidden', e?.type !== 'page' || w);
  $('pv-ex').classList.toggle('hidden', e?.type !== 'ex' || w);
  $('pv-blank').classList.toggle('hidden', e?.type !== 'blank' && !w);
  $('pv-cc').classList.add('hidden');   // 2026-12 사용자: 개념 정리도 수업 흐름 장과 같은 카드(같은 글자 크기 · 왼쪽 선 · 오른쪽 판서 칸)
  $('pv-lc').classList.toggle('hidden', (e?.type !== 'lc' && e?.type !== 'cc') || w);
  // 064: 슬라이드 없는 수업(문제지 · 수업 흐름)은 왼쪽 위에 차시 제목 + 지금 단계가 늘 보임
  const lt = !!e && !(deck.pages || []).length;
  $('pv-stage').classList.toggle('lt', lt);
  // 풀이 공간 넓게(2026-12 사용자: 개념 · 교과서 칩 때문에 풀 공간이 좁음): 예제 · 빈 칠판 · 빈 화면에서는 제목만 작게 한 줄
  $('pv-stage').classList.toggle('lt-min', lt && (w || e.type === 'ex' || e.type === 'blank'));
  $('pv-lt').classList.toggle('hidden', !lt);
  if (lt) { const ph = phaseOf(idx); const tag = deck.lesson ? parseLesson(deck.lesson).tag : ''; $('pv-lt').innerHTML = `<b>${esc(deck.title)}</b>${tag ? `<span class="pv-tag">${esc(tag)}</span>` : ''}<span class="pv-ph">${PHASES.map((p) => `<i class="${p === ph ? 'on' : ''}">${p}</i>`).join('')}</span>`; ltPad(); }
  $('pv-stage').classList.toggle('pv-board', !!e && (e.type !== 'page' || w));
  if (!e) miss('이 수업 자료에 장이 없어요. 선생님 화면에서 PDF를 다시 올려 주세요.');
  else if (e.type === 'page') $('pv-img').src = deck.pages[e.i];
  else if (e.type === 'ex') drawEx(e.ex);
  else if (e.type === 'lc') { $('pv-lc-card').innerHTML = lessonSlideHtml(e.slide, esc); lcShow(e); fitLc(); $('pv-lc').scrollTop = 0; }
  else if (e.type === 'cc') { $('pv-lc-card').innerHTML = `<span class="lc-kind">개념 정리</span><div class="lc-h">${esc(e.cc.category)}</div><div class="lc-cc">${conceptHtml(e.cc.body)}</div>`; fitLc(); $('pv-lc').scrollTop = 0; }
  else $('pv-blank').className = `pv-blank bg-${e.bg || 'line'}`;
  if (w) $('pv-blank').className = 'pv-blank bg-plain';
  $('pv-pg').textContent = n ? `${idx + 1} / ${n}${e.type === 'ex' ? ` · 예제 ${exName(e.ex)}` : e.type === 'blank' ? ' · 빈 칠판' : e.type === 'cc' ? ' · 개념 정리' : e.type === 'lc' ? (e.slide.kind ? ` · ${e.slide.kind}` : '') : ''}${w ? ' · 빈 화면' : ''}` : '0 / 0';
  $('pv-prev').disabled = $('pv-sl').disabled = idx <= 0 && !(e?.type === 'lc' && e.shown > 0);
  $('pv-next').disabled = $('pv-sr').disabled = idx >= n - 1;
  if (e) { const k = w ? e.key + '~w' : e.key; stageInk.bind(k, inkList(k)); }
  const wb = $('pv-wipe'); wb.classList.toggle('hidden', !e || e.type === 'blank'); wb.textContent = w ? '원래 화면' : '빈 화면'; wb.classList.toggle('on', w);
  inkbarUi();
  for (const k of [idx + 1, idx - 1]) if (seq[k]?.type === 'page') { const im = new Image(); im.src = deck.pages[seq[k].i]; }   // 앞뒤 장 미리 받기
  rmSync();
}
// 그림을 못 받으면(인터넷 · 지운 자료) 깨진 그림 대신 안내
function miss(msg) {
  $('pv-img').classList.add('hidden');
  if (!$('pv-miss')) $('pv-stage').insertAdjacentHTML('beforeend', '<p id="pv-miss" class="pv-miss"></p>');
  $('pv-miss').textContent = msg;
}
$('pv-img').addEventListener('error', () => { if ($('pv-img').getAttribute('src')) miss('이 장 그림을 불러오지 못했어요.\n인터넷 연결을 확인하고 새로고침해 보세요.'); });
// 064: 수업 흐름 장은 줄을 하나씩 나타낸 뒤 다음 장으로, 뒤로 갈 때는 줄을 하나씩 숨기고 앞 장은 다 보인 채로
// 장이 화면보다 길면 글자를 조금씩 줄임(최소 70 %) — 숨긴 줄도 자리를 차지하므로 처음 그릴 때 한 번 재면 됨
function fitLc() {
  const box = $('pv-lc'), card = $('pv-lc-card');
  card.style.fontSize = '';
  let f = parseFloat(getComputedStyle(card).fontSize); const min = f * 0.7;
  while (box.scrollHeight > box.clientHeight + 1 && f > min) { f *= 0.95; card.style.fontSize = f + 'px'; }
}
// 내용은 왼쪽 위 제목 줄 바로 아래부터(제목 줄이 한 줄이든 두 줄이든 — 폰 가로에서 너무 아래서 시작했음)
function ltPad() {
  const st = $('pv-stage'), lt = $('pv-lt');
  if (lt.classList.contains('hidden') || !lt.offsetHeight) return;   // 화면이 숨겨진 채(지난 수업 복습 등)로 재면 0 → 카드가 제목 밑으로 파고들었음
  st.style.setProperty('--lt-b', Math.round(lt.getBoundingClientRect().bottom - (lt.offsetParent || st).getBoundingClientRect().top + Math.min(20, innerHeight * .025)) + 'px');
}
if (window.ResizeObserver) new ResizeObserver(() => ltPad()).observe($('pv-lt'));   // 숨겨졌다 보일 때 · 글꼴을 받은 뒤 다시 잼
addEventListener('resize', () => { ltPad(); if (['lc', 'cc'].includes(seq[idx]?.type) && !$('pv-lc').classList.contains('hidden')) fitLc(); });
// 새로 나온 줄을 잠깐 연한 노란색으로(사용자 승인 B안: 학생 눈이 방금 나온 줄로)
const lcFlash = (i) => { const el = document.querySelectorAll('#pv-lc-card .lc-s')[i]; if (!el) return; el.classList.remove('lc-new'); void el.offsetWidth; el.classList.add('lc-new'); };
const lcShow = (e) => { document.querySelectorAll('#pv-lc-card .lc-s').forEach((el, i) => el.classList.toggle('lc-hide', i >= (e.shown || 0))); };
const go = (d) => {
  if (!deck) return;
  const e = seq[idx];
  if (e?.type === 'lc' && !wipeKey) {
    const n = lessonSteps(e.slide), k = e.shown || 0;
    if ((d > 0 && k < n) || (d < 0 && k > 0)) { e.shown = k + d; lcShow(e); if (d > 0) lcFlash(k); rmSync(); $('pv-prev').disabled = $('pv-sl').disabled = idx <= 0 && e.shown <= 0; return; }
  }
  if (idx + d < 0 || idx + d >= seq.length) return;
  idx += d;
  const ne = seq[idx];
  if (d < 0 && ne?.type === 'lc') ne.shown = lessonSteps(ne.slide);
  draw();
};
// ── 065 폰 리모컨 (선생님 폰 remote.html): 칠판은 지금 장을 올리고(바뀔 때만), 폰의 ◀ ▶ 명령을 받아 넘김.
// 판서 메모(% 줄) · 예제 정답 · 해설은 폰에만 보임. 폰이 1분 안에 연결돼 있으면 1초마다, 아니면 4초마다 확인
let rmLast = '', rmT = null, rmN = null, rmOn = false, rmPollT = null;
function rmLabel(e) {
  if (!e) return '';
  if (e.type === 'lc') return e.slide.h;
  if (e.type === 'ex') return `예제 ${exName(e.ex)}`;
  if (e.type === 'cc') return `개념 정리 · ${e.cc.category}`;
  if (e.type === 'blank') return '빈 칠판';
  return `${seq.indexOf(e) + 1}장`;
}
let rmT0 = 0, rmDeck = null;
const rmMin = (e) => { const t = (e?.notes || e?.slide?.notes || []).map((x) => /^시간\s*:\s*(\d+)/.exec(x)).find(Boolean); return t ? Number(t[1]) : 0; };
function rmPos() {
  const e = seq[idx]; if (!e) return null;
  if (rmDeck !== deck.id || Date.now() - rmT0 > 150 * 60e3) { rmDeck = deck.id; rmT0 = Date.now(); }   // 2026-12: 칠판을 켜 둔 채 다음 날이면 '수업 654분' → 2시간 반 넘으면 새로 잼   // 수업 시간 재기: 칠판에서 이 자료를 연 때부터
  const p = { title: deck.title, sid: deck.set?.id || null, subj: list.find((d) => d.id === deck.id)?.subject || null, pg: $('pv-pg').textContent, i: idx, n: seq.length, type: e.type, label: rmLabel(e), next: rmLabel(seq[idx + 1]) || null,
    phase: (deck.pages || []).length ? null : phaseOf(idx), wipe: !!wipeKey, notes: e.notes || e.slide?.notes || [], t0: rmT0,
    map: seq.length <= 60 ? seq.map((x) => [rmLabel(x), rmMin(x)]) : null };
  if (e.type === 'lc') Object.assign(p, { slide: { h: e.slide.h, kind: e.slide.kind, lines: e.slide.lines }, shown: e.shown || 0 });
  if (e.type === 'ex') { const x = e.ex; p.ex = { label: x.label, kind: x.kind, body: x.body, choices: x.choices, image_url: x.image_url, answer: x.answer, explanation: x.explanation }; }
  if (e.type === 'cc') p.cc = { category: e.cc.category, body: e.cc.body };
  if (e.type === 'page') p.img = deck.pages[e.i] || null;
  return p;
}
function rmSync() {
  clearTimeout(rmT);
  rmT = setTimeout(async () => {
    if (!code || !deck) return;
    const p = rmPos(), s = JSON.stringify(p);
    if (s === rmLast) return;
    rmLast = s;
    try { await api.presentSync(code, deck.id, p); } catch { rmLast = ''; }
  }, 200);
}
async function rmTick() {
  clearTimeout(rmPollT);
  if (code && deck && !document.hidden) {
    try {
      const r = await api.presentBoardPoll(code);
      if (rmN === null) rmN = r.n;
      else if (r.n !== rmN) {
        const k = Math.min(3, Math.max(1, r.n - rmN)); rmN = r.n;   // 사이에 여러 번 눌렀으면 3번까지
        if (r.cmd === 'blank' || r.cmd === 'unblank') setWipe(r.cmd === 'blank');   // 069 폰에서 빈 화면 켜기 · 끄기
        else if (vis('pv-show')) for (let j = 0; j < k; j++) go(r.cmd === 'prev' ? -1 : 1);
      }
      if (r.remote && !rmOn) rmLast = '';   // 폰이 새로 연결되면 지금 장을 다시 올림
      rmOn = !!r.remote; if (rmOn) rmSync();
    } catch { /* 인터넷 끊김 등 */ }
  }
  rmPollT = setTimeout(rmTick, rmOn ? 1000 : 4000);
}
setTimeout(rmTick, 1500);
$('pv-sl').addEventListener('click', () => go(-1));
$('pv-sr').addEventListener('click', () => go(1));
$('pv-prev').addEventListener('click', () => go(-1));
$('pv-next').addEventListener('click', () => go(1));
$('pv-stage').addEventListener('click', () => go(1));
$('pv-stage').addEventListener('contextmenu', (e) => { e.preventDefault(); go(-1); });
document.addEventListener('keydown', (e) => {
  if (!$('pv-res').classList.contains('hidden')) { if (e.key === 'Escape') closeResult(); return; }
  if (!$('pv-rv').classList.contains('hidden')) { if (e.key === 'Escape') show('pv-show'); return; }
  if (!$('pv-prob').classList.contains('hidden')) {
    if (e.key === 'Escape') closeResult();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); probGo(1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); probGo(-1); }
    return;
  }
  if ($('pv-show').classList.contains('hidden')) return;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(-1); }
  else if (e.key === 'Home') { idx = 0; draw(); }
  else if (e.key === 'End') { idx = seq.length - 1; draw(); }
  else if (e.key === 'f' || e.key === 'F') fullscreen();
});
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => toast('이 브라우저는 전체 화면을 못 해요. F11 키를 눌러 보세요.'));
}
$('pv-full').addEventListener('click', fullscreen);
document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('pv-fs', !!document.fullscreenElement); $('pv-full').textContent = document.fullscreenElement ? '전체 화면 끝' : '전체 화면';
  // 2026-12 사용자 폰: 가로로 보기 → [전체 화면 끝]이면 돌린 화면이 남아 내용이 사라지고 먹통 → 폰에서 전체 화면이 끝나면 원래 세로 화면으로
  if (!document.fullscreenElement && isPhone()) document.body.classList.remove('pv-rot');
  barWake(); rotUi(); relayout();
});
// 화면 크기 · 방향이 바뀐 뒤(브라우저 막대가 다시 생기는 등) 지금 장을 다시 그림
let relayT = null;
function relayout() { clearTimeout(relayT); relayT = setTimeout(() => { if (deck && seq.length && !$('pv-show').classList.contains('hidden')) { draw(); if (penOn) inkbarUi(); } }, 400); }

// ── 폰: 가로로 보기 (2026-12 사용자 요청: 폰을 돌리면 가로 화면, 버튼으로도)
// 폰을 돌리면 화면이 저절로 가로 배치가 됨(css). 버튼은 전체 화면 + 가로 고정(screen.orientation.lock),
// 그게 안 되는 폰(아이폰 등 · 자동 회전 잠금)은 화면을 css로 90도 돌려 보여 줌(body.pv-rot)
const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
const isLand = () => document.body.classList.contains('pv-rot') || matchMedia('(orientation: landscape)').matches;
let rotLocked = false;
function rotUi() {
  if (rotLocked && !document.fullscreenElement) rotLocked = false;   // 전체 화면이 끝나면 고정도 풀림
  $('pv-rotate').classList.toggle('hidden', !isPhone());
  $('pv-rotate').textContent = isLand() ? '세로로 보기' : '가로로 보기';
}
async function rotate() {
  if (document.body.classList.contains('pv-rot')) { document.body.classList.remove('pv-rot'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); rotUi(); relayout(); return; }
  if (isLand()) {   // 가로 → 세로
    try { if (rotLocked) await screen.orientation.lock('portrait'); else screen.orientation?.unlock?.(); } catch { /* 무시 */ }
    rotLocked = false; setTimeout(rotUi, 300); return;
  }
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    await screen.orientation.lock('landscape');
    rotLocked = true;
    await new Promise((r) => setTimeout(r, 600));
    if (!matchMedia('(orientation: landscape)').matches) throw new Error('안 돌아감');
  } catch {
    try { if (rotLocked) screen.orientation.unlock(); } catch { /* 무시 */ }
    rotLocked = false;
    document.body.classList.add('pv-rot');   // 고정이 안 되면 화면을 돌려서
  }
  rotUi(); barWake(); relayout();
}
$('pv-rotate').addEventListener('click', rotate);
addEventListener('resize', rotUi);
screen.orientation?.addEventListener?.('change', () => { rotUi(); relayout(); });
document.addEventListener('touchstart', () => { if (!penOn) barWake(); }, { passive: true });
rotUi();
$('pv-out').addEventListener('click', () => { if (confirm('발표 화면을 나갈까요? 다시 열려면 코드를 넣어야 해요.')) toCode(); });

// 아래 줄: 저절로 숨지 않음(2026-12 사용자: 언제 생기고 없어지는지 모르겠음 → 예전엔 전체 화면에서 3초 뒤 숨고 화면을 만지면 다시 뜸).
// 줄 끝 [⌄]로 접고, 접으면 오른쪽 아래 작은 손잡이(장 번호 ⌃)를 눌러 펼침. 기기에 기억. 전체 화면에서 마우스 커서만 3초 뒤 숨김
const BAR_FOLD_KEY = 'math-quiz-present-bar-fold';
let barFold = false;
try { barFold = localStorage.getItem(BAR_FOLD_KEY) === '1'; } catch { /* 무시 */ }
function barUi() {
  $('pv-bar').classList.toggle('pv-hide', barFold);
  $('pv-unfold').classList.toggle('hidden', !barFold);
  $('pv-unfold-pg').textContent = $('pv-pg').textContent;
}
function setBarFold(v) {
  barFold = v; try { localStorage.setItem(BAR_FOLD_KEY, v ? '1' : '0'); } catch { /* 무시 */ }
  menuClose(); barUi();
  setTimeout(() => { if (['lc', 'cc'].includes(seq[idx]?.type) && !$('pv-lc').classList.contains('hidden')) fitLc(); if (penOn) inkbarUi(); }, 350);
}
$('pv-fold').addEventListener('click', (ev) => { ev.stopPropagation(); setBarFold(true); });
$('pv-unfold').addEventListener('click', (ev) => { ev.stopPropagation(); setBarFold(false); });
new MutationObserver(() => { $('pv-unfold-pg').textContent = $('pv-pg').textContent; }).observe($('pv-pg'), { childList: true, characterData: true, subtree: true });
barUi();
let barT = null;
function barWake() {
  document.body.classList.remove('pv-nocursor');
  clearTimeout(barT);
  if (document.fullscreenElement) barT = setTimeout(() => document.body.classList.add('pv-nocursor'), 3000);
}
document.addEventListener('mousemove', (e) => { if (!(penOn && e.buttons)) barWake(); });   // 마우스로 쓰는 동안은 아래 줄을 띄우지 않음

// ── 수업 모드 (연결된 문제지)
async function refresh() {
  if (!code || !deck) return;
  const id = deck.id;
  try { const st = await api.presentStatus(code, id); if (deck?.id !== id) return; status = st; }
  catch (err) {
    if (/코드 시간이 지났/.test(err.message)) toCode('선생님이 코드를 껐거나 시간이 지났어요. 새 코드를 넣어 주세요.');
    return;   // 인터넷이 잠깐 끊긴 것 등은 그냥 다음 확인 때 다시
  }
  setLiveUi();
}
function setLiveUi() {
  const has = !!deck?.set && !!status?.set;
  const chip = $('pv-chip'), live = $('pv-live'), res = $('pv-result');
  live.classList.toggle('hidden', !has);
  $('pv-explain').classList.toggle('hidden', !has || !status.live_on);
  // 051: 단계마다 한 버튼 — 풀이 시작 → 풀이 끝(10초 뒤 마감) → 바로 마감 → (설명) → 설명 끝
  const ph = has && status.live_on ? (status.explain ? 'explain' : status.phase || 'wait') : null;
  if (ph) {
    const nearDone = ph === 'solve' && status.joined > 0 && status.done >= Math.ceil(status.joined * 0.8);
    $('pv-explain').textContent = { wait: '풀이 시작', solve: '풀이 끝', closing: '바로 마감', closed: '설명 시작', explain: '설명 끝' }[ph];
    $('pv-explain').className = 'pv-explain' + (ph === 'explain' ? ' on' : ph === 'wait' ? ' go' : nearDone ? ' glow' : '');
    $('pv-explain').title = nearDone ? '들어온 학생 대부분이 다 풀었어요' : '';
  }
  cdSync(ph === 'closing' ? status.end_in : null);
  res.classList.toggle('hidden', !has || !status.results);
  $('pv-wrongs').classList.toggle('hidden', !has || !status.results);
  chip.classList.toggle('hidden', !has || !status.live_on);
  if (!has) return;
  if (status.live_on) {
    const ph2 = status.explain ? 'explain' : status.phase || 'wait';
    // 진행 막대: 들어온 학생들이 답한 문항 수 합 / (들어온 수 × 문항 수) — 이름 없이 숫자만
    const pct = status.joined && status.total ? Math.min(100, Math.round(100 * (status.answered || 0) / (status.joined * status.total))) : 0;
    const bar = ph2 === 'solve' || ph2 === 'closing' ? `<span class="pv-prog" title="답한 문항 ${pct}%"><i style="width:${pct}%"></i></span>` : '';
    chip.innerHTML = `<span class="pv-dot"></span>${{ wait: '풀이 시작 전', solve: '풀이 중', closing: '마감 중', closed: '풀이 끝', explain: '설명 중' }[ph2]} · 들어옴 ${status.joined}`
      + (ph2 === 'wait' ? '명' : ` · 다 푼 학생 ${status.done}`) + bar
      + (status.stage2 || status.stage3 ? `<span class="pv-steps" title="심화에 들어간 학생 수">두 걸음 ${status.stage2 || 0}${status.stage3 ? ` · 세 걸음 ${status.stage3}` : ''}</span>` : '');
    live.textContent = '수업 끝내기'; live.className = 'pv-end';
  } else {
    live.textContent = '수업 시작'; live.className = 'pv-start';
  }
}
$('pv-live').addEventListener('click', async () => {
  if (busy || !status?.set) return;
  const on = !status.live_on;
  if (!on) focused = null;
  const msg = on ? `'${status.set.title}' 수업을 시작할까요?\n학생 화면 맨 위에 '수업 중'이 떠서 들어올 수 있어요.`
    : '수업을 끝낼까요?\n학생들이 푼 것은 저절로 제출돼요.';
  if (!confirm(msg)) return;
  busy = true; $('pv-live').disabled = true;
  try { await api.presentLive(code, deck.id, on); toast(on ? '수업을 시작했어요' : '수업을 끝냈어요. 학생 답이 모이면 [결과 보기]가 나와요'); await refresh(); }
  catch (err) { toast(err.message); }
  finally { busy = false; $('pv-live').disabled = false; }
});

// ── 설명 시간 (048, 2026-12 사용자와 의논): [풀이 끝 · 설명 시작] → 학생들이 푼 것은 저절로 제출(오래 걸린 것도 기록),
// 심화 · 다른 문제는 멈추고 학생 화면엔 지금 크게 띄운 문제만(내 답 + 필기). [정답 · 해설 보기]도 학생 화면에 같이. [설명 끝]이면 풀림
let focused = null;   // 학생 화면에 띄운 문제 id (설명 중일 때만)
function setFocus(pid, rev = false) {
  if (!status?.explain || !code || !deck) { focused = null; return; }
  focused = pid;
  api.presentFocus(code, deck.id, pid, rev).catch(() => {});
}
async function doExplain() {
  if (busy) return;
  busy = true; $('pv-explain').disabled = true;
  try {
    await api.presentExplain(code, deck.id, true);
    status.explain = true; setLiveUi();
    toast('학생 답을 모으는 중이에요… (몇 초 걸려요)');
    // 학생 기기가 3초마다 확인하고 자동 제출 → 들어온 학생이 다 내거나 15초가 지나면 많이 틀린 문제로
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await new Promise((ok) => setTimeout(ok, 2500));
      try { const st = await api.presentStatus(code, deck.id); status = st; setLiveUi(); if (st.joined && st.submitted >= st.joined) break; } catch { /* 다음에 */ }
    }
    await openWrongs();
  } catch (err) { toast(err.message); }
  finally { busy = false; $('pv-explain').disabled = false; }
}
async function endExplain() {
  busy = true; $('pv-explain').disabled = true;
  try { await api.presentExplain(code, deck.id, false); focused = null; status.explain = false; setLiveUi(); toast('설명을 끝냈어요. 학생들은 하던 것을 이어서 해요'); }
  catch (err) { toast(err.message); }
  finally { busy = false; $('pv-explain').disabled = false; }
}
$('pv-explain').addEventListener('click', () => {
  if (busy || !status?.live_on) return;
  if (status.explain) return endExplain();
  const ph = status.phase || 'wait';
  if (ph === 'wait') return solveAct('start');
  if (ph === 'solve') return solveAct('end');
  if (ph === 'closing') return solveAct('now');
  return doExplain();
});
// ── 풀이 시작 · 끝 (051, 2026-12 사용자와 의논): [풀이 시작]을 눌러야 학생 화면에 문제가 열림, [풀이 끝] → 10초 카운트다운(학생 화면에도) →
// 0이면 학생 기기가 쓴 데까지 제출 → 설명(많이 틀린 문제). 카운트다운 중 [바로 마감] · [취소]. 마감 시각은 서버 기준
async function solveAct(act) {
  busy = true; $('pv-explain').disabled = true;
  try {
    const r = await api.presentSolve(code, deck.id, act);
    Object.assign(status, { phase: r.phase, end_in: r.end_in });
    if (act === 'start') { status.explain = false; toast('풀이를 시작했어요. 학생 화면에 문제가 열려요'); }
    setLiveUi();
    if (r.phase === 'closed') { busy = false; await doExplain(); }
  } catch (err) { toast(err.message); }
  finally { busy = false; $('pv-explain').disabled = false; }
}
let cdEnd = 0, cdT = null, cdFired = false;
function cdSync(endIn) {
  if (endIn == null) { if (cdT) { clearInterval(cdT); cdT = null; } $('pv-cd').classList.add('hidden'); cdEnd = 0; return; }
  const end = Date.now() + endIn * 1000;
  if (!cdEnd) cdFired = false;
  if (!cdEnd || Math.abs(end - cdEnd) > 1500) cdEnd = end;   // 5초마다 받는 값으로 조금씩 맞춤
  $('pv-cd').classList.remove('hidden');
  if (!cdT) cdT = setInterval(cdTick, 200);
  cdTick();
}
function cdTick() {
  const left = Math.ceil((cdEnd - Date.now()) / 1000);
  $('pv-cd-n').textContent = String(Math.max(0, left));
  if (left <= 0 && !cdFired) {
    cdFired = true; clearInterval(cdT); cdT = null; cdEnd = 0;
    $('pv-cd').classList.add('hidden');
    status.phase = 'closed';
    doExplain();
  }
}
$('pv-cd-now').addEventListener('click', () => { if (!busy) solveAct('now'); });
$('pv-cd-cancel').addEventListener('click', () => { if (!busy) { cdFired = true; solveAct('cancel'); } });

// ── 예제 · 빈 칠판 · 전자칠판 필기 (049, 2026-12 사용자와 의논: 예제는 칠판에서 풀어 줌 → 예제 슬라이드를 만들지 않고
// 학습지 '예제'를 그 자리에 크게. PPT의 '예제 N' 장(올릴 때 찾음) 또는 교사가 정한 장 다음, 없으면 끝. 필기는 이 컴퓨터 이 탭에만(서버에 안 올림))
let seq = [], blanks = [], inkStore = {}, penOn = false;
const INK_KEY = 'math-quiz-present-ink:';
const exNumOf = (ex) => { const m = /(\d+)/.exec(ex.label || ''); return m ? Number(m[1]) : ex.pos; };
// 화면 글자: '예제 2(1)'처럼 소문항까지(2026-12, 3차시 예제 2(1) · 2(2)가 둘 다 '예제 2'로 보였음)
const exName = (ex) => /^예제\s*(\S.*)$/.exec(ex.label || '')?.[1] || exNumOf(ex);
function loadInk() {
  let v = null;
  try { v = JSON.parse(sessionStorage.getItem(INK_KEY + deck.id)); } catch { /* 무시 */ }
  inkStore = v?.ink || {}; blanks = v?.blanks || [];
  // 062: 슬라이드 없이 문제지로 열면 맨 앞에 제목만 쓴 빈 칠판(개념 판서) → 그다음 예제
  if (!v && !(deck.pages || []).length && !deck.lesson) blanks = [{ id: 'cover', bg: 'line', cover: true }];
}
let inkSaveT = null;
function saveInk() {
  clearTimeout(inkSaveT);
  const id = deck?.id;
  inkSaveT = setTimeout(() => { try { sessionStorage.setItem(INK_KEY + id, JSON.stringify({ ink: inkStore, blanks })); } catch { /* 공간 부족 */ } }, 400);
}
const inkList = (k) => (inkStore[k] ||= []);
stageInk = new Ink($('pv-stage'), saveInk);
probInk = new Ink(document.querySelector('.pv-prob-main'), saveInk);
// 보여 줄 차례: 장 · 예제 · 빈 칠판
// 064: 왼쪽 위 단계 표시 — 개념과 예제는 번갈아 나오므로 한 단계로
const PHASES = ['도입', '개념 · 예제', '풀기', '마무리'];
const PHASE_OF = { 시작: '-',   /* 첫 장은 단계 칩을 켜지 않음(2026-12 사용자) */ 도입: '도입', 개념: '개념 · 예제', 확인: '개념 · 예제', 요약: '개념 · 예제', 풀기: '풀기', 마무리: '마무리' };
// 빈 칠판처럼 단계가 없는 장은 바로 앞 장의 단계를 따름, 문제지만으로 띄운 수업은 개념 카드 · 예제가 '개념 · 예제'
function phaseOf(i) {
  for (let k = i; k >= 0; k--) { const e = seq[k]; if (e.phase) return e.phase; if (e.type === 'cc' || e.type === 'ex') return '개념 · 예제'; }
  return '도입';
}
function buildSeq() {
  const n = (deck.pages || []).length, marks = deck.ex_marks || {}, exs = deck.examples || [];
  const at = new Map(), placed = new Set();
  for (const ex of exs) {
    const m = marks[exNumOf(ex)];
    if (m && m.p >= 0 && m.p < n) { const a = at.get(m.p) || { rep: [], after: [] }; (m.ph ? a.rep : a.after).push(ex); at.set(m.p, a); placed.add(ex.id); }
  }
  const out = [], used = new Set();
  const push = (e) => {
    out.push(e);
    for (const b of blanks) if (b.after === e.key && !used.has(b.id)) { used.add(b.id); push({ type: 'blank', key: 'b' + b.id, bg: b.bg, b }); }
  };
  // 064: 슬라이드가 없고 수업 흐름 글이 있으면 그 순서대로(장 · 예제 자리 · 요약 = 그 유형 개념 카드), 글에 없는 예제는 [풀기] 장 앞에
  if (!n && deck.lesson) {
    const slides = parseLesson(deck.lesson), used2 = new Set();
    const exPush = (ex, notes) => { used2.add(ex.id); push({ type: 'ex', key: 'e' + ex.id, ex, phase: '개념 · 예제', notes }); };
    const rest = () => exs.filter((ex) => !used2.has(ex.id)).forEach((ex) => exPush(ex));
    slides.forEach((s, i) => {
      if (s.ex != null) { exs.filter((x) => !used2.has(x.id) && (s.sub ? exName(x) === s.ex + s.sub : exNumOf(x) === s.ex)).forEach((ex, j) => exPush(ex, j ? undefined : s.notes)); return; }
      if (s.kind === '풀기') rest();
      if (s.kind === '요약') { const c = (deck.concepts || []).find((x) => x.category === s.h); if (c) push({ type: 'cc', key: 'c' + c.category, cc: c, phase: '개념 · 예제', notes: s.notes }); return; }
      push({ type: 'lc', key: 'l' + i, slide: s, phase: PHASE_OF[s.kind] || '개념 · 예제' });
    });
    rest();
    for (const b of blanks) if (!used.has(b.id)) push({ type: 'blank', key: 'b' + b.id, bg: b.bg, b });
    seq = out;
    return;
  }
  const cover = blanks.find((b) => b.cover);
  if (cover) { used.add(cover.id); push({ type: 'blank', key: 'b' + cover.id, bg: cover.bg, b: cover, phase: '도입' }); }
  // 예제를 다른 곳으로 옮겼으면 '예제 N'만 쓴 자리 표시 장은 건너뜀
  const skip = new Set(Object.values(marks).filter((m) => m && m.h != null && !(m.ph && m.p === m.h)).map((m) => m.h));
  for (let i = 0; i < n; i++) {
    const a = at.get(i);
    if (!a?.rep.length && skip.has(i)) { a?.after.forEach((ex) => push({ type: 'ex', key: 'e' + ex.id, ex })); continue; }
    if (a?.rep.length) a.rep.forEach((ex) => push({ type: 'ex', key: 'e' + ex.id, ex }));
    else push({ type: 'page', key: 'p' + i, i });
    a?.after.forEach((ex) => push({ type: 'ex', key: 'e' + ex.id, ex }));
  }
  // 063: 슬라이드가 없으면(문제지로 수업) 유형이 처음 나오는 예제 앞에 그 유형 개념 카드, 예제에 없는 유형(학생 문제에만)은 예제 뒤에
  const ccs = n ? [] : (deck.concepts || []), ccDone = new Set();
  const ccPush = (cat) => { const c = ccs.find((x) => x.category === cat); if (c && !ccDone.has(cat)) { ccDone.add(cat); push({ type: 'cc', key: 'c' + cat, cc: c }); } };
  exs.filter((ex) => !placed.has(ex.id)).forEach((ex) => { ccPush(ex.category); push({ type: 'ex', key: 'e' + ex.id, ex }); });
  ccs.forEach((c) => ccPush(c.category));
  for (const b of blanks) if (!used.has(b.id)) push({ type: 'blank', key: 'b' + b.id, bg: b.bg, b });   // 붙을 자리가 사라진 빈 칠판은 끝에
  seq = out;
}
function drawEx(ex) {
  $('pv-ex-paper').innerHTML = problemHtml({ ...ex, id: ex.id || 'ex' }, esc(ex.label || `예제 ${exNumOf(ex)}`), null);
  for (const el of $('pv-ex-paper').querySelectorAll('button, input')) { el.tabIndex = -1; if (el.tagName === 'INPUT') el.readOnly = true; }
  $('pv-ex-exp').classList.add('hidden'); $('pv-ex-exp').innerHTML = '';
  $('pv-ex').classList.remove('rev');   // 선택지 · 답 칸은 [정답 · 해설 보기]를 누를 때만 (사용자: 풀이 공간이 더 중요)
  $('pv-ex-reveal').classList.toggle('hidden', ex.answer == null); $('pv-ex-reveal').textContent = '정답 · 해설 보기';
}
$('pv-ex-reveal').addEventListener('click', (e) => { e.stopPropagation(); const cur = seq[idx]; if (cur?.type === 'ex') { const open = toggleReveal(cur.ex, $('pv-ex-paper'), $('pv-ex-exp'), $('pv-ex-reveal')); if (open != null) $('pv-ex').classList.toggle('rev', open); } });
$('pv-ex').addEventListener('click', (e) => { if (e.target.closest('.pv-ex-side')) e.stopPropagation(); });   // 해설 칸을 눌러도 넘어가지 않게
// 필기 켜고 끄기 (보이는 화면의 필기 칸만 켜짐)
const vis = (id) => !$(id).classList.contains('hidden');
const curInk = () => (vis('pv-prob') ? probInk : stageInk);
function setPen(on) {
  penOn = on;
  stageInk.setOn(on && vis('pv-show')); probInk.setOn(on && vis('pv-prob'));
  document.body.classList.toggle('pv-penon', on);
  for (const b of document.querySelectorAll('.pv-pen')) { b.textContent = on ? '필기 끝' : '필기'; b.classList.toggle('on', on); }
  inkbarUi();
}
function wpopClose() { $('pv-wpop').classList.add('hidden'); $('pv-inkbar').querySelector('[data-ink="width"]').setAttribute('aria-expanded', 'false'); }
const BGS = [['plain', '민무늬'], ['line', '줄'], ['grid', '모눈']];
// 도구 줄 접기(2026-12 사용자: 폰 · 작은 화면에서 도구 줄이 문제를 가림) → 구석에 [● 도구] · 되돌리기만. 기기에 기억
const FOLD_KEY = 'math-quiz-ink-fold';
addEventListener('resize', () => { if (penOn) inkbarUi(); });
function setFold(f) { inkFold = f; try { localStorage.setItem(FOLD_KEY, f ? '1' : '0'); } catch { /* 무시 */ } }
for (const t of document.querySelectorAll('.pv-tools')) t.addEventListener('click', () => { setFold(false); inkbarUi(); });
let inkFold = false;
try { inkFold = localStorage.getItem(FOLD_KEY) === '1'; } catch { /* 무시 */ }
function inkbarUi() {
  const bar = $('pv-inkbar');
  bar.querySelectorAll('[data-ink-color]').forEach((b) => b.setAttribute('aria-pressed', String(!inkTool.eraser && Number(b.dataset.inkColor) === inkTool.color)));
  bar.querySelector('[data-ink="eraser"]').setAttribute('aria-pressed', String(inkTool.eraser));
  // 굵기: 버튼의 점 = 지금 굵기 · 색, 고르기 칸의 점도 지금 색으로
  const col = INK_COLORS[inkTool.color], DOT = [6, 9, 13, 18, 24];
  // 접으면 도구 줄을 숨기고 아래 줄 [필기 끝] 옆 [● 도구] 하나만 (2026-12 사용자)
  bar.classList.toggle('hidden', !penOn || inkFold || !(vis('pv-show') || vis('pv-prob')));
  for (const t of document.querySelectorAll('.pv-tools')) t.classList.toggle('hidden', !penOn || !inkFold);
  // 도구 줄 · 접은 버튼은 아래 버튼 줄 바로 위 (줄 높이가 폰 · 가로 · 전체 화면마다 달라서 재어 둠)
  {
    const foot = vis('pv-show') ? $('pv-bar') : document.querySelector('.pv-prob-foot');
    const r = foot?.getBoundingClientRect(), h = r && r.height ? innerHeight - r.top : 0;
    bar.style.top = 'auto'; bar.style.bottom = (h + 10) + 'px';
  }
  for (const ud of document.querySelectorAll('.pv-tools .iu-dot')) { ud.style.width = ud.style.height = DOT[inkTool.width] + 'px'; ud.style.background = inkTool.eraser ? '#fff' : col; }
  const dot = bar.querySelector('.iw-dot');
  dot.style.width = dot.style.height = DOT[inkTool.width] + 'px'; dot.style.background = col;
  bar.querySelectorAll('[data-ink-w]').forEach((b) => {
    const i = Number(b.dataset.inkW), d = b.querySelector('i');
    d.style.width = d.style.height = DOT[i] + 'px'; d.style.background = col;
    b.setAttribute('aria-pressed', String(i === inkTool.width));
  });
  const e = vis('pv-show') ? seq[idx] : null, blank = e?.type === 'blank';
  bar.querySelector('[data-ink="bg"]').classList.toggle('hidden', !blank);
  bar.querySelector('[data-ink="del"]').classList.toggle('hidden', !blank);
  // 064: 빈 화면 · 빈 칠판 +는 슬라이드 화면에서만, 빈 화면이 켜져 있으면 '원래 화면'
  const wb = bar.querySelector('[data-ink="wipe"]');
  wb.classList.toggle('hidden', !e || e.type === 'blank'); wb.textContent = wipeKey ? '원래 화면' : '빈 화면'; wb.setAttribute('aria-pressed', String(!!wipeKey));
  bar.querySelector('[data-ink="blankadd"]').classList.toggle('hidden', !e);
  if (blank) bar.querySelector('[data-ink="bg"]').textContent = `바탕: ${(BGS.find(([k]) => k === (e.bg || 'line')) || BGS[1])[1]}`;
}
for (const b of document.querySelectorAll('.pv-pen')) b.addEventListener('click', () => setPen(!penOn));
$('pv-inkbar').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  const act = b.dataset.ink;
  if (act !== 'width' && b.dataset.inkW == null) wpopClose();
  if (b.dataset.inkColor != null) { inkTool.color = Number(b.dataset.inkColor); inkTool.eraser = false; }
  else if (act === 'width') { const pop = $('pv-wpop'), open = pop.classList.toggle('hidden') === false; b.setAttribute('aria-expanded', String(open)); inkbarUi(); return; }
  else if (b.dataset.inkW != null) { setInkWidth(Number(b.dataset.inkW)); inkTool.eraser = false; wpopClose(); }
  else if (act === 'eraser') inkTool.eraser = !inkTool.eraser;
  else if (act === 'undo') curInk().undo();
  else if (act === 'clear') curInk().clear();
  else if (act === 'off') { setPen(false); return; }
  else if (act === 'fold') setFold(true);
  else if (act === 'bg' || act === 'del') {
    const e = seq[idx]; if (e?.type !== 'blank') return;
    if (act === 'bg') { const i = BGS.findIndex(([k]) => k === (e.b.bg || 'line')); e.b.bg = BGS[(i + 1) % BGS.length][0]; }
    else { blanks = blanks.filter((x) => x !== e.b); delete inkStore[e.key]; idx = Math.max(0, idx - 1); }
    saveInk(); buildSeq(); draw(); return;
  } else if (act === 'wipe') { setWipe(!wipeKey); return;
  } else if (act === 'blankadd') { if (vis('pv-show')) addBlank(); return;
  } else if (act === 'all') {
    if (!confirm('이 수업 자료에 쓴 필기와 빈 칠판을 모두 지울까요?\n(다른 반 수업 전에 누르면 돼요)')) return;
    inkStore = {}; blanks = []; saveInk(); buildSeq(); draw();
    if (vis('pv-prob')) drawProb();
    toast('필기를 모두 지웠어요');
    return;
  }
  inkbarUi();
});
// 빈 칠판: 지금 장 바로 뒤에 흰 판 (줄 · 모눈 · 민무늬)
function addBlank() {
  const e = seq[idx]; if (!e) return;
  const id = Date.now().toString(36);
  blanks.push({ id, after: e.key, bg: 'line' });
  saveInk(); buildSeq();
  idx = seq.findIndex((x) => x.key === 'b' + id); draw();
  if (!penOn) setPen(true);
}
// [⋯] 메뉴: 자료 바꾸기 · 가로로 보기 · 전체 화면 · 나가기 (누르면 닫힘)
const menuClose = () => { $('pv-menu').classList.add('hidden'); $('pv-more').setAttribute('aria-expanded', 'false'); };
$('pv-more').addEventListener('click', (ev) => {
  ev.stopPropagation();
  const open = $('pv-menu').classList.toggle('hidden') === false; $('pv-more').setAttribute('aria-expanded', String(open));
  if (open) { const r = $('pv-bar').getBoundingClientRect(); $('pv-menu').style.bottom = (innerHeight - r.top + 8) + 'px'; }   // 아래 줄은 옆으로 밀리는 칸이라 메뉴는 화면 기준(fixed)
});
$('pv-menu').addEventListener('click', () => setTimeout(menuClose, 0));
document.addEventListener('click', (ev) => { if (!ev.target.closest('#pv-menu, #pv-more')) menuClose(); });

// ── 결과 (이름 없이 숫자만)
const ansText = (it, g) => (it.kind === 'choice' && /^\d+$/.test(g) ? `${CHOICE_MARKS[Number(g) - 1] ?? g} ${fracText(it.choices?.[Number(g) - 1] ?? '')}` : fracText(g));
// 2026-12 사용자: 결과가 나오면 교사가 풀이할 문제를 고르고, 고른 문제는 예제처럼 보여 줌
// 줄을 누르면 고르기/빼기, 정답률 60% 아래(없으면 틀린 학생이 있는 낮은 3개)는 미리 골라 둠 → [고른 문제 풀이]
let picked = new Set(), pickedFor = '';
const itKey = (it) => String(it.id || it.label);
async function openResult() {
  try {
    const r = await api.presentResult(code, deck.id); lastRes = r;
    const sig = `${deck.id}|${r.title}|${r.students}`;
    if (sig !== pickedFor) { pickedFor = sig; picked = new Set(pickWrongs(r.items || []).map(itKey)); }
    $('pv-res-title').textContent = `${r.title} · 문항별 정답률`;
    $('pv-res-sub').textContent = r.items?.length ? `제출 ${r.students}명 · 풀이할 문제를 눌러 고르세요 · 이름 없이 숫자만 보여요` : `제출 ${r.students}명`;
    drawResRows();
    show('pv-res');
  } catch (err) { toast(err.message); }
}
function drawResRows() {
  const r = lastRes; if (!r) return;
  $('pv-res-body').innerHTML = (r.items || []).map((it) => {
    const pct = it.n ? Math.round((it.ok / it.n) * 100) : null;
    const on = picked.has(itKey(it));
    const wrong = it.wrong?.length ? `<div class="pv-wrong">많이 쓴 오답: ${it.wrong.map((w) => `<span>${ansText(it, String(w.given))} <b>${w.n}명</b></span>`).join(' · ')}</div>` : '';
    return `<div class="pv-row pv-pickable${on ? ' on' : ''}" data-item="${esc(itKey(it))}" role="checkbox" aria-checked="${on}" tabindex="0" title="풀이할 문제로 고르기"><span class="pv-no"><i class="pv-chk" aria-hidden="true"></i>${esc(it.label)}번</span>
      <div class="pv-track"><div class="pv-fill${pct != null && pct < DEFAULT_THRESHOLD ? ' low' : ''}" style="width:${pct ?? 0}%"></div></div>
      <b class="pv-pct">${pct == null ? '–' : pct + '%'}</b>${wrong}</div>`;
  }).join('') || '<p>아직 제출한 학생이 없어요.</p>';
  const n = (r.items || []).filter((it) => picked.has(itKey(it))).length;
  $('pv-res-wrong').textContent = n ? `고른 ${n}문제 풀이 ›` : '풀이할 문제를 고르세요';
  $('pv-res-wrong').disabled = !n;
}
function togglePick(k) { if (picked.has(k)) picked.delete(k); else picked.add(k); drawResRows(); }
function openPicked() {
  const list = (lastRes?.items || []).filter((it) => picked.has(itKey(it)));
  if (!list.length) return;
  openProbs(list, 'res', `고른 ${list.length}문제`);
}
function closeResult() { show('pv-show'); }
$('pv-result').addEventListener('click', openResult);
$('pv-res-close').addEventListener('click', closeResult);

// ── 많이 틀린 문제 (044, 2026-12 사용자와 의논: 예제는 슬라이드, 학생이 많이 푼 문제 중 많이 틀린 것만 큰 화면으로)
// 정답률이 기준(60%) 아래인 문제를 낮은 순으로, 없으면 틀린 학생이 있는 문제 중 낮은 3개. 이름 없이 숫자만, 정답 · 해설은 눌러야 보임
let lastRes = null, probs = [], pIdx = 0, probFrom = 'show';
const pctOf = (it) => (it.n ? Math.round((it.ok / it.n) * 100) : null);
function pickWrongs(items) {
  const has = items.filter((it) => it.n > 0 && it.ok < it.n).sort((a, b) => a.ok / a.n - b.ok / b.n || (b.n - b.ok) - (a.n - a.ok));
  const low = has.filter((it) => pctOf(it) < DEFAULT_THRESHOLD);
  return low.length ? low : has.slice(0, 3);
}
async function openWrongs() { await openResult(); }   // 결과 화면에서 고르기 (예전: 60% 아래를 바로 크게)
function openProbs(list, from, note, title = null) {
  probs = list; pIdx = 0; probFrom = from; probs.note = note; probs.title = title;
  drawProb(); show('pv-prob');
}
const expHtml = (t) => String(t).split('\n').map((l) => (l.trim() ? `<p>${mathText(l)}</p>` : '')).join('');
function drawProb() {
  const it = probs[pIdx]; if (!it) return;
  const pct = pctOf(it);
  $('pv-prob-title').textContent = `${probs.title || lastRes?.title || ''} · ${it.label}번`;
  $('pv-prob-list').textContent = probFrom === 'review' ? '반 다시 고르기' : '문제 다시 고르기';
  $('pv-prob-sub').textContent = `${probs.note} · 이름 없이 숫자만 보여요`;
  $('pv-paper').innerHTML = problemHtml({ ...it, id: it.id || 'p' }, esc(it.label), null);
  for (const el of $('pv-paper').querySelectorAll('button, input')) { el.tabIndex = -1; if (el.tagName === 'INPUT') el.readOnly = true; }
  const wrong = it.wrong?.length ? `<div class="pv-st-h">많이 쓴 오답</div>${it.wrong.map((w) => `<div class="pv-st-w"><span>${ansText(it, String(w.given))}</span><b>${w.n}명</b></div>`).join('')}` : '';
  $('pv-stat').innerHTML = `<div class="pv-st-pct${pct != null && pct < DEFAULT_THRESHOLD ? ' low' : ''}">${pct == null ? '–' : pct + '%'}</div>
    <div class="pv-st-n">${it.n}명 중 ${it.ok}명 맞힘${it.left != null ? `<br>아직 해결 못 한 학생 <b>${it.left}명</b>` : ''}</div>${wrong}`;
  $('pv-exp').classList.add('hidden'); $('pv-exp').innerHTML = '';
  $('pv-prob').classList.remove('rev');
  $('pv-reveal').classList.toggle('hidden', it.answer == null); $('pv-reveal').textContent = '정답 · 해설 보기';
  $('pv-ppg').textContent = `${pIdx + 1} / ${probs.length}`;
  // 복습은 마지막 문제에서 ▶(리모컨 · 화살표도) 누르면 바로 슬라이드 첫 장으로 (2026-12 사용자: 슬라이드를 또 눌러야 하나?)
  const toSlides = probFrom === 'review' && pIdx >= probs.length - 1;
  $('pv-pprev').disabled = pIdx === 0; $('pv-pnext').disabled = pIdx >= probs.length - 1 && !toSlides;
  $('pv-pnext').textContent = toSlides ? '슬라이드 시작 ▶' : '▶'; $('pv-pnext').classList.toggle('pv-go-slides', toSlides);
  $('pv-prob').querySelector('.pv-prob-main').scrollTop = 0;
  if (probFrom !== 'review') setFocus(it.id || null, false);
  $('pv-psl').disabled = $('pv-pprev').disabled; $('pv-psr').disabled = $('pv-pnext').disabled;
  const k = `w:${it.id || it.label}`;
  probInk.bind(k, inkList(k)); setTimeout(() => probInk.layout(), 300);   // 글꼴이 늦게 와도 필기 칸이 문제 길이를 덮게
}
// 정답 · 해설 보이기/가리기 (많이 틀린 문제 · 복습 · 예제 같이 씀) → 열렸으면 true
function toggleReveal(it, paper, exp, btn) {
  if (!it || it.answer == null) return null;
  const open = exp.classList.contains('hidden');
  const ans = String(it.answer).split('|')[0];
  if (it.kind === 'choice') for (const b of paper.querySelectorAll('.choice')) b.setAttribute('aria-pressed', String(open && b.dataset.val === ans));
  else { const inp = paper.querySelector('.short-input'); if (inp) inp.value = open ? ans : ''; }
  exp.innerHTML = `<div class="pv-exp-a">정답 ${ansText(it, ans)}</div>${it.explanation ? `<div class="pv-exp-b">${expHtml(it.explanation)}</div>` : ''}`;
  exp.classList.toggle('hidden', !open);
  btn.textContent = open ? '정답 · 해설 가리기' : '정답 · 해설 보기';
  return open;
}
function reveal() {
  const it = probs[pIdx];
  const open = toggleReveal(it, $('pv-paper'), $('pv-exp'), $('pv-reveal'));
  if (open != null) $('pv-prob').classList.toggle('rev', open);
  if (open != null && probFrom !== 'review') setFocus(it.id || null, open);
}
function probGo(d) {
  const n = pIdx + d;
  if (n >= 0 && n < probs.length) { pIdx = n; drawProb(); }
  else if (d > 0 && probFrom === 'review') { idx = 0; draw(); show('pv-show'); barWake(); }
}
$('pv-wrongs').addEventListener('click', () => openWrongs());
$('pv-res-wrong').addEventListener('click', openPicked);
$('pv-reveal').addEventListener('click', reveal);
$('pv-pprev').addEventListener('click', () => probGo(-1));
$('pv-pnext').addEventListener('click', () => probGo(1));
$('pv-psl').addEventListener('click', () => probGo(-1));
$('pv-psr').addEventListener('click', () => probGo(1));
$('pv-prob-close').addEventListener('click', closeResult);
$('pv-prob-list').addEventListener('click', () => (probFrom === 'review' ? openReview() : openResult()));
// ── 지난 수업 복습 (047, 2026-12 사용자와 의논한 수업 흐름 ①): 반을 고르면 그 반이 같은 과목에서 가장 최근에 수업 모드로 푼 문제지
// (오늘 자료의 문제지는 빼고)에서 아직 해결 못 한 학생(오답노트로 해결한 학생 빼고)이 많은 2문제. 교실 컴퓨터는 반을 모르므로 버튼으로 고름
let rvClasses = [];
async function loadReview(open) {
  const id = deck?.id;
  try { const r = await api.presentReview(code, id); if (deck?.id !== id) return; rvClasses = r.classes || []; }
  catch { rvClasses = []; }
  $('pv-review').classList.toggle('hidden', !rvClasses.length);
  if (open && rvClasses.length) openReview();
}
function openReview() {
  // 068: [값, 이름] 짝(수업반 'g:id' · 학번 반), 예전 서버는 '102' 글자
  $('pv-rv-cls').innerHTML = rvClasses.map((c) => { const [v, l] = Array.isArray(c) ? c : [c, c + '반']; return `<button type="button" data-cls="${esc(v)}" data-label="${esc(l)}">${esc(l)}</button>`; }).join('');
  $('pv-rv-msg').textContent = '';
  show('pv-rv');
}
$('pv-review').addEventListener('click', openReview);
$('pv-rv-skip').addEventListener('click', () => { show('pv-show'); barWake(); });
$('pv-rv-cls').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-cls]'); if (!b) return;
  try {
    const r = await api.presentReview(code, deck.id, b.dataset.cls);
    const L = b.dataset.label;
    if (!r.set) { $('pv-rv-msg').textContent = `${L}은 지난 수업 기록이 없어요.`; return; }
    if (!r.items?.length) { $('pv-rv-msg').textContent = `${L}은 '${r.set.title}'에서 틀린 문제를 모두 해결했어요!`; return; }
    openProbs(r.items, 'review', `${L} 지난 수업 · 아직 해결 못 한 학생이 많은 ${r.items.length}문제`, r.set.title);
  } catch (err) { toast(err.message); }
});
// 결과 목록 줄을 누르면 고르기/빼기
$('pv-res-body').addEventListener('click', (e) => { const row = e.target.closest('[data-item]'); if (row) togglePick(row.dataset.item); });
$('pv-res-body').addEventListener('keydown', (e) => { const row = e.target.closest('[data-item]'); if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); togglePick(row.dataset.item); } });

// 옛 파일 막기(2026-12 사용자 폰이 고친 뒤에도 옛 화면을 보여 줌): 서버의 present.html이 다른 present.js 버전을 부르면
// 브라우저 기억을 새것으로 바꾸고 다시 읽음. 버전마다 한 번만(끝없이 다시 읽지 않게). 코드 · 고르기 화면에서만(수업 중엔 안 함)
async function checkFresh() {
  try {
    const mine = /[?&]v=(\d+)/.exec(import.meta.url)?.[1];
    const t = await (await fetch('present.html', { cache: 'reload' })).text();
    const live = /present\.js\?v=(\d+)/.exec(t)?.[1];
    if (!mine || !live || live === mine) return;
    const k = 'math-quiz-present-fresh:' + live;
    if (sessionStorage.getItem(k)) return;
    sessionStorage.setItem(k, '1');
    await Promise.all([...t.matchAll(/(?:href|src)="([^"]+\?v=\d+)"/g)].map((m) => fetch(m[1], { cache: 'reload' }).catch(() => {})));
    location.reload();
  } catch { /* 인터넷 끊김 등: 그냥 둠 */ }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (!$('pv-code').classList.contains('hidden') || !$('pv-pick').classList.contains('hidden'))) checkFresh();
});

// 시작: 이 탭에서 연 코드가 있으면 바로
checkFresh();
(() => {
  let saved = null;
  try { saved = sessionStorage.getItem(KEY); } catch { /* 무시 */ }
  let savedDeck = null;
  try { savedDeck = sessionStorage.getItem(DKEY); } catch { /* 무시 */ }
  if (saved) open(saved, savedDeck); else { show('pv-code'); $('pv-in').focus(); }
})();
