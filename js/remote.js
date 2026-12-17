// 065 폰 리모컨 (2026-12 사용자와 고른 A안): 교실 컴퓨터 교실 화면(present.html)이 올린 지금 장을 1초마다 받아 보여 주고,
// ◀ ▶를 누르면 칠판이 넘어감(서버 명령 번호). 판서 메모(수업 흐름의 % 줄) · 예제 정답 · 해설은 이 폰에만.
import { api } from './api.js?v=71';
import { esc, CHOICE_MARKS } from './grade.js';
import { mathText, fracText, problemHtml } from './paper.js?v=15';
import { conceptHtml, lessonSlideHtml } from './concept.js?v=7';
import { setupBack } from './back.js?v=5';

const $ = (id) => document.getElementById(id);
let code = null, timer = null, last = '', fails = 0, wake = null;

// 2026-12 사용자: 리모컨은 교무실용 → 교무실에 로그인한 선생님만(서버 066도 막음). 코드 입력창 없음:
// 로그인돼 있으면 내 오늘 코드로 바로 연결, 꺼져 있으면 [오늘 교실 코드 켜고 연결], 로그인 안 됐으면 로그인 칸만
function show(id) { for (const v of ['rm-code', 'rm-main']) $(v).classList.toggle('hidden', v !== id); }
function toHome(msg = '') { code = null; clearTimeout(timer); last = ''; home(false, msg); }
// 2026-12 사용자: 새 창(크롬 X 탭)으로 열려 불편 → 교사 화면 안의 겹친 칸(iframe)으로 엶. 그때 [나가기]는 리모컨을 닫고 교무실로
const inApp = window.parent !== window;
if (inApp) document.body.classList.add('in-app');
function leave() {
  if (inApp) { code = null; clearTimeout(timer); last = ''; wake?.release?.().catch(() => {}); parent.postMessage({ type: 'rm-close' }, location.origin); return; }
  if (confirm('리모컨을 끝낼까요? 교실 화면은 그대로예요.')) toHome();
}
$('rm-out').addEventListener('click', leave);
$('rm-back').addEventListener('click', leave);
// 교사 화면의 뒤로 버튼: 관찰 칸이 열려 있으면 그것만 닫음(true), 아니면 false → 리모컨을 닫음
window.rmBack = () => { const o = $('rm-obs'); if (o && !o.classList.contains('hidden')) { $('ob-close').click(); return true; } return false; };
// 리모컨 안을 누른 뒤에는 뒤로 버튼이 이 칸(iframe)으로 옴 → 관찰 칸 닫기, 아니면 리모컨 닫기 (방문 기록 칸은 안 씀: 교사 화면 기록과 섞임)
if (inApp && typeof window.CloseWatcher === 'function') setupBack(() => { if (!window.rmBack()) leave(); return true; });

function view(kind) { $('rm-login').classList.toggle('hidden', kind !== 'login'); $('rm-mine').classList.toggle('hidden', kind !== 'btn'); }
async function home(auto = true, msg = '') {
  show('rm-code'); view(''); $('rm-msg').textContent = '확인 중…'; $('rm-err').textContent = msg;
  let pc = null;
  try { pc = await api.presentDayCode(null); } catch { /* 로그인 안 됨 */ }
  if (!pc) { $('rm-msg').textContent = '교무실 계정으로 로그인해 주세요'; view('login'); return; }
  if (pc.code && auto) return start(pc.code);
  $('rm-msg').innerHTML = pc.code ? '오늘 교실 코드 <b>' + pc.code.slice(0, 3) + ' ' + pc.code.slice(3) + '</b>' : '오늘 교실 코드가 꺼져 있어요';
  $('rm-mine').textContent = pc.code ? '연결' : '오늘 교실 코드 켜고 연결';
  $('rm-mine').dataset.c = pc.code || ''; view('btn');
}
$('rm-mine').addEventListener('click', async () => {
  const b = $('rm-mine'); b.disabled = true; $('rm-err').textContent = '';
  try { const c = b.dataset.c || (await api.presentDayCode(true))?.code; if (c) await start(c); }
  catch (err) { $('rm-err').textContent = err.message; }
  finally { b.disabled = false; }
});
// 비밀번호 보기 (눈 모양)
document.querySelectorAll('.fl-eye').forEach((b) => b.addEventListener('click', () => {
  const i = b.parentElement.querySelector('input'); const on = i.type === 'password';
  i.type = on ? 'text' : 'password'; b.classList.toggle('on', on); b.setAttribute('aria-label', on ? '비밀번호 숨기기' : '비밀번호 보기');
}));
$('rm-login').addEventListener('submit', async (e) => {
  e.preventDefault(); $('rm-go').disabled = true; $('rm-err').textContent = '';
  try { await api.signIn($('rm-email').value.trim(), $('rm-pw').value); $('rm-pw').value = ''; await home(); }
  catch (err) { $('rm-err').textContent = /invalid/i.test(err.message) ? '이메일이나 비밀번호가 맞지 않아요.' : err.message; }
  finally { $('rm-go').disabled = false; }
});

async function start(c) {
  try {
    const r = await api.presentRemoteGet(c);
    code = c; show('rm-main'); render(r); keepAwake(); tick();
  } catch (err) { home(false, err.message); }
}

// 1초마다 칠판 상태 받기
async function tick() {
  clearTimeout(timer);
  if (!code) return;
  if (!document.hidden) {
    try { render(await api.presentRemoteGet(code)); fails = 0; }
    catch (err) {
      if (/코드|로그인/.test(err.message)) { toHome(err.message); return; }
      if (++fails >= 3) state(false, '인터넷 연결을 확인해 주세요');
    }
  }
  timer = setTimeout(tick, 1000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && code) { keepAwake(); tick(); } });

function state(ok, text) { $('rm-dot').classList.toggle('on', ok); $('rm-state').textContent = text; }

const ansText = (it) => {
  const g = String(it.answer ?? '');
  return it.kind === 'choice' && /^\d+$/.test(g) ? `${CHOICE_MARKS[Number(g) - 1] ?? g} ${fracText(it.choices?.[Number(g) - 1] ?? '')}` : fracText(g);
};
// 해설: 첫 줄 '핵심:'은 위에 굵게, '답:' 줄은 빼고(정답 칸에 있음), 나머지는 번호 단계
function solHtml(t) {
  const ls = String(t || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const key = ls.find((l) => /^핵심\s*:/.test(l));
  const steps = ls.filter((l) => l !== key && !/^답\s*:/.test(l));
  if (!key && !steps.length) return '';
  return `<div class="rm-sol"><div class="rm-cap">풀이 요약</div>${key ? `<p class="rm-key">${mathText(key.replace(/^핵심\s*:\s*/, ''))}</p>` : ''}`
    + (steps.length ? `<ol>${steps.map((l) => `<li>${mathText(l)}</li>`).join('')}</ol>` : '') + '</div>';
}
// 수업 메모(% 줄): '발문: …'처럼 앞 이름으로 색 칩, '시간: N분'은 카드 머리에
const TAGS = { 발문: 'ask', 예상: 'exp', 판서: 'brd', 실수: 'err', 팁: 'tip', 확인: 'ask' };
function notesHtml(notes) {
  let min = '', rows = '';
  for (const n of notes) {
    const m = /^(시간|발문|예상|판서|실수|팁|확인)\s*:\s*(.+)$/.exec(n);
    if (m && m[1] === '시간') { min = m[2]; continue; }
    const tag = m ? m[1] : '메모', txt = m ? m[2] : n;
    rows += `<li class="t-${TAGS[tag] || 'memo'}"><span class="rm-tag">${esc(tag === '예상' ? '예상 답' : tag)}</span><span>${mathText(txt)}</span></li>`;
  }
  if (!rows && !min) return '';
  return `<div class="rm-notes"><div class="rm-cap">수업 메모${min ? `<span class="rm-min">이 장 ${esc(min)}</span>` : ''}</div>${rows ? `<ul>${rows}</ul>` : ''}</div>`;
}
// 수업 지도: 장마다 작은 칸(지금 장 진하게, 지난 장 흐리게), 시간: 칠판에서 연 뒤 지난 분 · 이 장까지 계획
const short = (l) => String(l || '').replace(/^개념 정리 · /, '').replace(/^오늘의 수업$/, '시작');
function mapHtml(p) {
  if (!p.map || p.map.length < 2) return '';
  return `<ol class="rm-map">${p.map.map(([l], i) => `<li class="${i < p.i ? 'done' : i === p.i ? 'cur' : ''}"><b>${i + 1}</b>${esc(short(l))}</li>`).join('')}</ol>`;
}
let lastPos = null;
function clock() {
  const p = lastPos, el = $('rm-clock');
  if (!p?.t0 || !p.map) { el.textContent = ''; return; }
  const run = Math.max(0, Math.floor((Date.now() - p.t0) / 60000));
  if (run > 150) { el.textContent = ''; return; }   // 오래된 시작 시각(칠판을 켜 둔 채)이면 숨김
  const plan = p.map.slice(0, p.i + 1).reduce((a, [, m]) => a + (m || 0), 0);
  el.innerHTML = `수업 <b>${run}분</b>` + (plan ? ` · 계획 ${plan}분까지` : '');
  el.classList.toggle('late', !!plan && run > plan + 3);
}

function render(r) {
  const p = r?.pos;
  if (!p) { lastPos = null; clock(); state(true, '연결됨 · 교실 화면에서 수업 자료를 열면 여기에 나와요'); $('rm-title').textContent = ''; $('rm-pg').textContent = ''; $('rm-map').innerHTML = ''; $('rm-body').innerHTML = ''; navText(null); return; }
  state(true, '교실 화면과 연결됨');
  lastPos = p; clock();
  const s = JSON.stringify(p);
  if (s === last) return;
  last = s;
  $('rm-title').textContent = p.title || '';
  $('rm-pg').textContent = p.pg;
  $('rm-map').innerHTML = mapHtml(p);
  $('rm-map').querySelector('.cur')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  let h = '';
  if (p.wipe) h += '<div class="rm-flag">교실 화면은 지금 빈 화면이에요</div>';
  h += notesHtml(p.notes || []);
  if (p.type === 'lc' && p.slide) {
    h += `<div class="rm-slide pv-lc-card">${lessonSlideHtml(p.slide, esc)}</div>`;
  } else if (p.type === 'ex' && p.ex) {
    h += `<div class="rm-ans"><b>정답</b> ${ansText(p.ex)}</div>`;
    h += solHtml(p.ex.explanation);
    h += `<details class="rm-probd"><summary>문제 보기</summary><div class="rm-prob pv-paper q">${problemHtml({ ...p.ex, id: 'rm' }, esc(p.ex.label || '예제'), null)}</div></details>`;
  } else if (p.type === 'cc' && p.cc) {
    h += `<div class="rm-cc pv-cc-card"><div class="cc-h">개념 정리</div><div class="cc-t">${esc(p.cc.category)}</div>${conceptHtml(p.cc.body)}</div>`;
  } else if (p.type === 'page' && p.img && /^(https?:|data:image\/)/i.test(p.img)) {
    h += `<img class="rm-img" src="${esc(p.img)}" alt="">`;
  } else {
    h += `<div class="rm-flag">${esc(p.label || '')}</div>`;
  }
  $('rm-body').innerHTML = h;
  for (const el of $('rm-body').querySelectorAll('button, input')) { el.tabIndex = -1; if (el.tagName === 'INPUT') el.readOnly = true; }
  // 수업 흐름 장: 칠판에 이미 나온 줄은 진하게, 아직 안 나온 줄은 흐리게(다음에 나올 줄은 점선 표시)
  $('rm-body').querySelectorAll('.rm-slide .lc-s').forEach((el, i) => { el.classList.toggle('rm-dim', i >= (p.shown || 0)); el.classList.toggle('rm-upnext', i === (p.shown || 0)); });
  navText(p);
}
// 아래 버튼: 더 넘길 것이 없으면 흐리게
function navText(p) {
  if (!p) { $('rm-prev').disabled = $('rm-fwd').disabled = $('rm-wipe').disabled = true; return; }
  const steps = p.type === 'lc' ? (p.slide?.lines || []).filter((l) => l.step).length : 0, shown = p.shown || 0;
  const more = shown < steps, back = p.type === 'lc' && shown > 0;
  $('rm-prev').disabled = p.i <= 0 && !back;
  $('rm-fwd').disabled = p.i >= p.n - 1 && !more;
  // 069 빈 화면: 칠판 지금 장을 가리고 제목만 남긴 빈 칠판(누르면 칠판 필기도 켜짐), 다시 누르면 원래 화면
  const w = $('rm-wipe'); w.disabled = p.type === 'blank'; w.classList.toggle('on', !!p.wipe); w.textContent = p.wipe ? '원래 화면' : '빈 화면';
}
setInterval(clock, 20000);

async function send(cmd) {
  if (!code) return;
  try { await api.presentRemoteCmd(code, cmd); navigator.vibrate?.(15); setTimeout(tick, 350); }
  catch (err) { if (/코드|로그인/.test(err.message)) toHome(err.message); }
}
$('rm-prev').addEventListener('click', () => send('prev'));
$('rm-fwd').addEventListener('click', () => send('next'));
$('rm-wipe').addEventListener('click', () => send($('rm-wipe').classList.contains('on') ? 'unblank' : 'blank'));

// 수업 중 폰 화면이 꺼지지 않게(되는 브라우저만)
async function keepAwake() { try { if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen'); } catch { /* 무시 */ } }

// ── 067 관찰 칩 (2026-12 사용자: 태도 · 참여를 매번 적기 어려움 → 한 번 누르기). 이 폰에만 이름이 보이고 학생 화면엔 안 나감.
// 반 → 이름(여러 명) → 칩을 누르면 바로 저장(ctx = 지금 칠판 장), 잘못 눌렀으면 알림의 [취소]
const OBS_DEF = ['질문함', '발표', '다른 풀이', '친구 설명', '끝까지 고민', '오류 발견'];
const OBS_KEY = 'math-quiz-obs-tags', OBS_CLS = 'math-quiz-obs-class';
let obsStu = null, obsGroups = [], obsCls = '', obsSel = new Set(), obsToday = [], obsUndo = null, toastT = 0;
const obsTags = () => { try { const a = JSON.parse(localStorage.getItem(OBS_KEY)); if (Array.isArray(a) && a.length) return a; } catch { /* 기본 */ } return OBS_DEF; };
const clsOf = (no) => (/^\d{5}$/.test(no) ? `${no[0]}-${Number(no.slice(1, 3))}` : '기타');
// 068 수업반: 반 칩은 지금 칠판 과목의 수업반 먼저(그 과목 수업반이 없으면 다른 과목 수업반) → 학번 반. 값 'g:id' 또는 '1-2'
const SHORT = { '확률과 통계': '확통', '미적분Ⅰ': '미적Ⅰ', '미적분Ⅱ': '미적Ⅱ' };
const inObs = (no, c) => (c.startsWith('g:') ? !!obsGroups.find((g) => 'g:' + g.id === c)?.members.includes(no) : clsOf(no) === c);
const obsLabel = (no) => { const subj = lastPos?.subj; const g = obsGroups.find((x) => x.members.includes(no) && (!subj || x.subject === subj)) || obsGroups.find((x) => x.members.includes(no)); return g ? g.name : clsOf(no); };
const nameOf = (no) => obsStu?.find((x) => x.student_no === no)?.student_name || no;
const obsCtx = () => (lastPos ? [lastPos.title, lastPos.label].filter(Boolean).join(' · ').slice(0, 80) : '');

$('rm-obs-open').addEventListener('click', openObs);
$('ob-close').addEventListener('click', () => $('rm-obs').classList.add('hidden'));
async function openObs() {
  $('rm-obs').classList.remove('hidden');
  $('ob-ctx').textContent = obsCtx() || '수업 자료를 열면 지금 장이 함께 적혀요';
  drawChips();
  try {
    if (!obsStu) [obsStu, obsGroups] = await Promise.all([api.listStudents(), api.listClassGroups().catch(() => [])]);
    obsToday = await api.listNotesToday();
  } catch (err) { $('ob-names').innerHTML = `<p>${esc(err.message)}</p>`; return; }
  const subj = lastPos?.subj, byName = (a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true });
  const mine = obsGroups.filter((g) => g.subject === subj).sort(byName);
  const gs = mine.length ? mine : [...obsGroups].sort((a, b) => a.subject.localeCompare(b.subject) || byName(a, b));
  const cls = [...gs.map((g) => ['g:' + g.id, mine.length ? g.name : `${SHORT[g.subject] || g.subject} ${g.name}`]),
    ...[...new Set(obsStu.map((x) => clsOf(x.student_no)))].sort((a, b) => a.localeCompare(b, 'ko', { numeric: true })).map((c) => [c, c + '반'])];
  const vals = cls.map(([v]) => v);
  if (!vals.includes(obsCls)) obsCls = vals.includes(localStorage.getItem(OBS_CLS)) ? localStorage.getItem(OBS_CLS) : vals[0] || '';
  $('ob-classes').innerHTML = cls.map(([v, l], i) => `${i === gs.length && gs.length ? '<span class="ob-sep"></span>' : ''}<button type="button" data-c="${esc(v)}" class="${v === obsCls ? 'on' : ''}">${esc(l)}</button>`).join('');
  drawNames(); drawToday();
}
$('ob-classes').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-c]'); if (!b) return;
  obsCls = b.dataset.c; localStorage.setItem(OBS_CLS, obsCls); obsSel.clear();
  for (const x of $('ob-classes').querySelectorAll('button')) x.classList.toggle('on', x === b);
  drawNames();
});
function drawNames() {
  const list = (obsStu || []).filter((x) => inObs(x.student_no, obsCls));
  const cnt = new Map(); for (const n of obsToday) if (n.tag) cnt.set(n.student_no, (cnt.get(n.student_no) || 0) + 1);
  $('ob-names').innerHTML = list.length ? list.map((x) => `<button type="button" data-no="${esc(x.student_no)}" class="${obsSel.has(x.student_no) ? 'on' : ''}">${esc(x.student_name)}<small>${esc(obsCls.startsWith('g:') ? x.student_no : x.student_no.slice(-2) + '번')}</small>${cnt.get(x.student_no) ? `<i>${cnt.get(x.student_no)}</i>` : ''}</button>`).join('') : '<p>가입한 학생이 없어요</p>';
  drawSel();
}
$('ob-names').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-no]'); if (!b) return;
  const no = b.dataset.no; obsSel.has(no) ? obsSel.delete(no) : obsSel.add(no);
  b.classList.toggle('on', obsSel.has(no)); drawSel();
});
$('ob-clear').addEventListener('click', () => { obsSel.clear(); drawNames(); });
function drawSel() {
  const n = obsSel.size, first = [...obsSel][0];
  $('ob-sel').textContent = n ? `${nameOf(first)}${n > 1 ? ` 외 ${n - 1}명` : ''} · 칩을 누르면 바로 저장` : '학생을 고르세요 (여러 명 가능)';
  $('ob-clear').classList.toggle('hidden', !n);
  for (const b of $('ob-chips').children) b.disabled = !n;
}
function drawChips() {
  $('ob-chips').innerHTML = obsTags().map((t) => `<button type="button" data-t="${esc(t)}">${esc(t)}</button>`).join('');
  $('ob-edit-t').value = obsTags().join('\n'); drawSel();
}
$('ob-chips').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b && !b.disabled) saveObs(b.dataset.t, ''); });
$('ob-memo').addEventListener('submit', (e) => {
  e.preventDefault(); const t = $('ob-memo-t').value.trim();
  if (!obsSel.size) { toast('먼저 학생을 고르세요'); return; }
  if (t) saveObs('', t);
});
async function saveObs(tag, body) {
  const nos = [...obsSel], ctx = obsCtx(), sid = lastPos?.sid || null;
  try {
    const made = [];
    for (const no of nos) made.push(await api.addNote(no, sid, body, tag || null, ctx || null));
    navigator.vibrate?.(25);
    obsToday = [...made.reverse(), ...obsToday]; obsSel.clear(); $('ob-memo-t').value = '';
    drawNames(); drawToday();
    obsUndo = made;
    toast(`${nameOf(nos[0])}${nos.length > 1 ? ` 외 ${nos.length - 1}명` : ''} · ${tag || '메모'} 저장`, true);
  } catch (err) { toast(err.message); }
}
function toast(msg, undo = false) {
  clearTimeout(toastT); $('ob-toast-t').textContent = msg; $('ob-undo').classList.toggle('hidden', !undo);
  $('ob-toast').classList.remove('hidden');
  toastT = setTimeout(() => { $('ob-toast').classList.add('hidden'); obsUndo = null; }, 5000);
}
$('ob-undo').addEventListener('click', async () => {
  const u = obsUndo; obsUndo = null; $('ob-toast').classList.add('hidden'); if (!u) return;
  try { for (const n of u) await api.deleteNote(n.id); obsToday = obsToday.filter((x) => !u.includes(x)); drawNames(); drawToday(); toast('취소했어요'); }
  catch (err) { toast(err.message); }
});
function drawToday() {
  $('ob-n').textContent = obsToday.length ? `${obsToday.length}개` : '';
  const hm = (t) => new Date(t).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  $('ob-list').innerHTML = obsToday.length ? obsToday.map((n, i) => `<li><span class="t">${hm(n.created_at)}</span><span class="w">${esc(obsLabel(n.student_no))} ${esc(nameOf(n.student_no))} ${n.tag ? `<em>${esc(n.tag)}</em>` : ''}${n.body ? esc(n.body) : ''}${n.ctx ? `<small>${esc(n.ctx)}</small>` : ''}</span><button type="button" data-i="${i}">지우기</button></li>`).join('')
    : '<li class="none">아직 없어요</li>';
}
$('ob-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  const n = obsToday[+b.dataset.i]; if (!n || !confirm(`${nameOf(n.student_no)} · ${n.tag || n.body} 기록을 지울까요?`)) return;
  try { await api.deleteNote(n.id); obsToday = obsToday.filter((x) => x !== n); drawNames(); drawToday(); } catch (err) { toast(err.message); }
});
$('ob-edit-save').addEventListener('click', () => {
  const a = [...new Set($('ob-edit-t').value.split('\n').map((x) => x.trim().slice(0, 20)).filter(Boolean))].slice(0, 12);
  if (!a.length) return;
  localStorage.setItem(OBS_KEY, JSON.stringify(a)); $('ob-edit').open = false; drawChips(); toast('칩을 바꿨어요');
});
$('ob-edit-reset').addEventListener('click', () => { localStorage.removeItem(OBS_KEY); drawChips(); });

// 시작: 예전 #c=코드 주소는 지우기만(코드는 로그인한 내 것으로)
if (location.hash) history.replaceState(null, '', location.pathname + location.search);
home();
