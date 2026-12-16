// 065 폰 리모컨 (2026-12 사용자와 고른 A안): 교실 컴퓨터 발표 화면(present.html)이 올린 지금 장을 1초마다 받아 보여 주고,
// ◀ ▶를 누르면 칠판이 넘어감(서버 명령 번호). 판서 메모(수업 흐름의 % 줄) · 예제 정답 · 해설은 이 폰에만.
import { api } from './api.js?v=66';
import { esc, CHOICE_MARKS } from './grade.js';
import { mathText, fracText, problemHtml } from './paper.js?v=14';
import { conceptHtml, lessonSlideHtml } from './concept.js?v=5';

const $ = (id) => document.getElementById(id);
const KEY = 'math-quiz-remote-code';
let code = null, timer = null, last = '', fails = 0, wake = null, teacher = false;

function show(id) { for (const v of ['rm-code', 'rm-main']) $(v).classList.toggle('hidden', v !== id); }
function toCode(msg = '') {
  code = null; clearTimeout(timer); last = '';
  try { sessionStorage.removeItem(KEY); } catch { /* 무시 */ }
  $('rm-in').value = ''; $('rm-err').textContent = msg; show('rm-code');
  if (teacher) mine(false);
}
$('rm-in').addEventListener('input', () => { $('rm-in').value = $('rm-in').value.replace(/\D/g, '').slice(0, 6); $('rm-err').textContent = ''; });
$('rm-form').addEventListener('submit', (e) => { e.preventDefault(); start($('rm-in').value); });
$('rm-out').addEventListener('click', () => { if (confirm('리모컨을 끝낼까요? 칠판 화면은 그대로예요.')) toCode(); });

async function start(c) {
  if (!/^\d{6}$/.test(c)) { $('rm-err').textContent = '코드 6자리를 넣어 주세요.'; return; }
  $('rm-go').disabled = true;
  try {
    const r = await api.presentRemoteGet(c);
    code = c; try { sessionStorage.setItem(KEY, c); } catch { /* 무시 */ }
    show('rm-main'); render(r); keepAwake(); tick();
  } catch (err) { $('rm-err').textContent = err.message; $('rm-in').value = ''; show('rm-code'); }
  finally { $('rm-go').disabled = false; }
}

// 1초마다 칠판 상태 받기
async function tick() {
  clearTimeout(timer);
  if (!code) return;
  if (!document.hidden) {
    try { render(await api.presentRemoteGet(code)); fails = 0; }
    catch (err) {
      if (/코드/.test(err.message)) { toCode(err.message); return; }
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
  const plan = p.map.slice(0, p.i + 1).reduce((a, [, m]) => a + (m || 0), 0);
  el.innerHTML = `수업 <b>${run}분</b>` + (plan ? ` · 계획 ${plan}분까지` : '');
  el.classList.toggle('late', !!plan && run > plan + 3);
}

function render(r) {
  const p = r?.pos;
  if (!p) { lastPos = null; clock(); state(true, '연결됨 · 칠판에서 수업 자료를 열면 여기에 나와요'); $('rm-title').textContent = ''; $('rm-pg').textContent = ''; $('rm-map').innerHTML = ''; $('rm-body').innerHTML = ''; navText(null); return; }
  state(true, '칠판과 연결됨');
  lastPos = p; clock();
  const s = JSON.stringify(p);
  if (s === last) return;
  last = s;
  $('rm-title').textContent = p.title || '';
  $('rm-pg').textContent = p.pg;
  $('rm-map').innerHTML = mapHtml(p);
  $('rm-map').querySelector('.cur')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  let h = '';
  if (p.wipe) h += '<div class="rm-flag">칠판은 지금 빈 화면이에요</div>';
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
  if (!p) { $('rm-prev').disabled = $('rm-fwd').disabled = true; return; }
  const steps = p.type === 'lc' ? (p.slide?.lines || []).filter((l) => l.step).length : 0, shown = p.shown || 0;
  const more = shown < steps, back = p.type === 'lc' && shown > 0;
  $('rm-prev').disabled = p.i <= 0 && !back;
  $('rm-fwd').disabled = p.i >= p.n - 1 && !more;
}
setInterval(clock, 20000);

async function send(cmd) {
  if (!code) return;
  try { await api.presentRemoteCmd(code, cmd); navigator.vibrate?.(15); setTimeout(tick, 350); }
  catch (err) { if (/코드/.test(err.message)) toCode(err.message); }
}
$('rm-prev').addEventListener('click', () => send('prev'));
$('rm-fwd').addEventListener('click', () => send('next'));

// 수업 중 폰 화면이 꺼지지 않게(되는 브라우저만)
async function keepAwake() { try { if (!wake || wake.released) wake = await navigator.wakeLock?.request('screen'); } catch { /* 무시 */ } }

// 2026-12 사용자: 리모컨 아이콘을 따로 만들지 않음. 이 폰 브라우저에 교무실 로그인이 되어 있으면 코드 입력창 없이
// 내 오늘 코드로 바로 연결(꺼져 있으면 [오늘 발표 코드 켜고 연결] 버튼만). 로그인 안 됐으면(학생 등) 코드 입력
const DEF_MSG = $('rm-msg').innerHTML;
function codeForm(on) { $('rm-form').classList.toggle('hidden', !on); $('rm-mine').classList.toggle('hidden', on); }
async function mine(auto = true) {
  show('rm-code'); codeForm(false); $('rm-msg').textContent = '확인 중…';
  let pc = null;
  try { pc = await api.presentDayCode(null); } catch { /* 로그인 안 됨 */ }
  if (!pc) { teacher = false; $('rm-msg').innerHTML = DEF_MSG; codeForm(true); $('rm-in').focus(); return; }
  teacher = true;
  if (pc.code && auto) return start(pc.code);
  $('rm-msg').innerHTML = pc.code ? '오늘 발표 코드 <b>' + pc.code.slice(0, 3) + ' ' + pc.code.slice(3) + '</b>' : '오늘 발표 코드가 꺼져 있어요';
  $('rm-mine').textContent = pc.code ? '연결' : '오늘 발표 코드 켜고 연결';
  $('rm-mine').dataset.c = pc.code || '';
}
$('rm-mine').addEventListener('click', async () => {
  const b = $('rm-mine'); b.disabled = true;
  try { const c = b.dataset.c || (await api.presentDayCode(true))?.code; if (c) await start(c); }
  catch (err) { $('rm-err').textContent = err.message; }
  finally { b.disabled = false; }
});

// 시작: 교사 화면 [폰 리모컨] 링크는 #c=코드로 열어 줌(주소에서 바로 지움), 아니면 이 탭에 기억한 코드
(() => {
  let c = /[#&]c=(\d{6})/.exec(location.hash)?.[1] || null;
  if (c) history.replaceState(null, '', location.pathname + location.search);
  else { try { c = sessionStorage.getItem(KEY); } catch { /* 무시 */ } }
  if (c) start(c); else mine();
})();
