// 모의고사 시험지처럼 문제를 보여 주는 도구
// - 한글은 명조, 숫자·영문은 Times 계열, 문자(x, a, f …)는 기울임
// - (가)(나) 조건은 네모 상자, ㄱ.ㄴ.ㄷ.은 <보기> 상자
// - 맨 끝 출처 줄 "[… · 3점]"에서 배점을 뽑아 문장 끝에 [3점]
import { esc, imgHtml } from './grade.js';

// 문제 그림(표·그래프)은 글자 크기에 맞춰 같이 커지고 작아지게: 원래 폭 20px = 1em (표 칸 여백이 넓어 본문보다 조금 작게)
// (표 그림 속 글자가 17px로 그려져 있어 본문 글자와 크기가 같아짐. 화면보다 넓으면 max-width로 줄어듦)
document.addEventListener('load', (e) => {
  const t = e.target;
  if (t.tagName === 'IMG' && t.classList.contains('prob-img') && t.closest('.q') && t.naturalWidth) {
    t.style.width = (t.naturalWidth / 20).toFixed(2) + 'em';
  }
}, true);

// 위·아래 첨자 숫자와 문자(2ᵃ, xₖ …) → 시험지 글씨로 (목록에 없는 첨자 글자는 폰 기본 글꼴로 보여 모양이 달라짐)
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁺': '+', '⁻': '−', 'ⁿ': 'n', 'ᵃ': 'a', 'ᵇ': 'b', 'ᶜ': 'c', 'ᵈ': 'd', 'ᵉ': 'e', 'ᶠ': 'f', 'ᵍ': 'g', 'ʰ': 'h', 'ⁱ': 'i', 'ʲ': 'j', 'ᵏ': 'k', 'ˡ': 'l', 'ᵐ': 'm', 'ᵒ': 'o', 'ᵖ': 'p', 'ʳ': 'r', 'ˢ': 's', 'ᵗ': 't', 'ᵘ': 'u', 'ᵛ': 'v', 'ʷ': 'w', 'ˣ': 'x', 'ʸ': 'y', 'ᶻ': 'z' };
const SUB = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', 'ₙ': 'n', 'ᵣ': 'r', 'ₖ': 'k', 'ₐ': 'a', 'ₑ': 'e', 'ₒ': 'o', 'ₓ': 'x', 'ₕ': 'h', 'ₗ': 'l', 'ₘ': 'm', 'ₚ': 'p', 'ₛ': 's', 'ₜ': 't', 'ᵢ': 'i', 'ⱼ': 'j', 'ᵤ': 'u', 'ᵥ': 'v', '₊': '+', '₋': '−' };
const SUP_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐᵒᵖʳˢᵗᵘᵛʷˣʸᶻ]+/;
const SUB_RE = /[₀₁₂₃₄₅₆₇₈₉ₙᵣₖₐₑₒₓₕₗₘₚₛₜᵢⱼᵤᵥ₊₋]+/;
const TOKEN = /((?:[A-Za-z][\u0304\u0302]?)+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐᵒᵖʳˢᵗᵘᵛʷˣʸᶻ]+|[₀₁₂₃₄₅₆₇₈₉ₙᵣₖₐₑₒₓₕₗₘₚₛₜᵢⱼᵤᵥ₊₋]+)/;   // X̄ (윗줄) · p̂ (모자)도 글자와 함께
const conv = (s, map, italic) => [...s].map((c) => {
  const v = map[c];
  return /[a-z]/.test(v) && italic ? `<i>${v}</i>` : esc(v);
}).join('');

// 분수 a/b → 위아래 분수 (2026-12 사용자 요청: 1/3 대신 시험지 같은 분수)
// n(A)/n(S) · V(X)/n 처럼 글자 + 괄호(함수 꼴)도 한 덩어리
// 위·아래는 숫자 · 문자 · 첨자 · √ 덩어리 또는 괄호 하나 (괄호는 벗김: (n+1)/2 → n+1 위, 2 아래)
const ATOM = String.raw`(?:[A-Za-z]\([^()]*\)|\([^()]*\)!?|[√−-]?[0-9A-Za-zσμπ.\u0304\u0302\u202f⁰¹²³⁴⁵⁶⁷⁸⁹ⁿₙᵣₖ₀₁₂₃₄₅₆₇₈₉ₘₚ₊₋]+!?)`;   // 059: 5!/(2! × 2!) · n!/(n − r)! 도 분수로
const FRAC = new RegExp(`(${ATOM})/(${ATOM})`, 'g');
const unwrap = (t) => (/^\(.*\)$/.test(t) ? t.slice(1, -1) : t);
// 근호 (2026-12 사용자 요청: 루트 기호를 교과서처럼) √n · √100 → 윗줄 아래에 n
// √(…) → 괄호를 벗기고 윗줄 아래에. 안에 분수가 있으면 근호도 그만큼 길게 (근호 모양은 늘어나는 선 그림)
const RAD_SVG = '<svg viewBox="0 0 10 20" preserveAspectRatio="none" aria-hidden="true"><path d="M.6 12.2 2.8 10.6 5.6 19.4 9.9.5" fill="none" stroke="currentColor" stroke-width="1.1" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>';
const radHtml = (body, tall) => `<span class="rad${tall ? ' tall' : ''}"><span class="rs">${RAD_SVG}<span class="sr">√</span></span><span class="rb">${body}</span></span>`;
const RAD_ATOM = /(√[0-9A-Za-zσμπ.\u0304\u0302\u202f]+)/;
const radAtoms = (s, inner) => s.split(RAD_ATOM).map((t, k) => (k % 2 ? radHtml(inner(t.slice(1))) : inner(t))).join('');
function fracWith(str, inner) {
  const s = String(str ?? '');
  const i = s.indexOf('√(');
  if (i >= 0) {   // √( … ) 짝 괄호 찾기
    let depth = 0, j = i + 1;
    for (; j < s.length; j++) { if (s[j] === '(') depth++; else if (s[j] === ')' && --depth === 0) break; }
    if (j < s.length) {
      const body = fracWith(s.slice(i + 2, j), inner);
      return fracWith(s.slice(0, i), inner) + radHtml(body, body.includes('class="frac"')) + fracWith(s.slice(j + 1), inner);
    }
  }
  return fracOnly(s, (x) => radAtoms(x, inner));
}
function fracOnly(s, inner) {
  let out = '', at = 0;
  for (const m of s.matchAll(FRAC)) {
    if (!/[0-9A-Za-zσμπ]/.test(m[1]) || !/[0-9A-Za-zσμπ]/.test(m[2])) continue;   // 숫자나 문자가 있어야 분수
    out += inner(s.slice(at, m.index))
      + `<span class="frac"><span class="fn">${inner(unwrap(m[1]))}</span><span class="fd">${inner(unwrap(m[2]))}</span></span>`;
    at = m.index + m[0].length;
  }
  out += inner(s.slice(at));
  return at ? stretchDelims(out) : out;
}
// 분수를 감싼 괄호 ( ) { } [ ] | | 는 분수 높이만큼 길게 (2026-12 사용자 요청: 괄호 안에 분수가 있으면 괄호가 위아래로 길어야)
// HTML 태그는 건너뛰고 글자만 짝을 맞춤. 짝 안에 분수가 있을 때만 바꿈 (짝이 안 맞으면 그대로)
const DL_OPEN = { '(': ')', '{': '}', '[': ']' };
function stretchDelims(html) {
  const ps = html.split(/(<[^>]*>)/).flatMap((t, k) => (k % 2 ? [t] : [...t]));
  const stack = [];
  for (let k = 0; k < ps.length; k++) {
    const c = ps[k];
    const top = stack[stack.length - 1];
    const close = (top && (top.c === '|' ? c === '|' : DL_OPEN[top.c] === c));
    if (close) {
      stack.pop();
      if (ps.slice(top.k + 1, k).some((t) => t.startsWith('<span class="frac"'))) {
        ps[top.k] = `<span class="dl dl-l">${top.c}</span>`;
        ps[k] = `<span class="dl dl-r">${c}</span>`;
      }
    } else if (DL_OPEN[c] || c === '|') stack.push({ c, k });
  }
  return ps.join('');
}
// 시험지 글씨(문자 기울임 · 첨자) + 분수
export const mathText = (str) => fracWith(str, plainMath);
// 분수만 (교사 화면 · 답 표시처럼 보통 글씨인 곳)
export const fracText = (str) => fracWith(str, esc);

// 한 줄의 글을 수식처럼 꾸민 HTML로 (입력은 날 글자, 출력은 안전한 HTML)
function plainMath(str) {
  const parts = String(str ?? '').split(TOKEN);
  let out = '';
  for (let k = 0; k < parts.length; k++) {
    const t = parts[k];
    if (!t) continue;
    if (k % 2 === 0) { out += esc(t); continue; }
    if (SUP_RE.test(t) && SUP_RE.exec(t)[0] === t) { out += `<sup>${conv(t, SUP, true)}</sup>`; continue; }
    if (SUB_RE.test(t) && SUB_RE.exec(t)[0] === t) { out += `<sub>${conv(t, SUB, true)}</sub>`; continue; }
    // 영문자
    const prev = parts[k - 1] ?? '', next = parts[k + 1] ?? '';
    const afterSub = k >= 2 && prev === '' && SUB_RE.test(parts[k - 2] || '');
    const letters = t.replace(/[\u0304\u0302]/g, '');
    const upright = letters.length > 1                                   // log, sin, cm …
      || (/^[CHP]$/.test(letters) && afterSub)                           // ₙCᵣ, ₙHᵣ, ₙPᵣ
      || (/^[PEV]$/.test(letters) && next.startsWith('('));              // P(A), E(X), V(X)
    // X̄ · x̄: 글꼴의 윗줄(U+0304)은 짧아서 글자 폭만큼 선을 따로 그림 (2026-12 사용자: X 위 바가 너무 짧음)
    const inner = esc(t).replace(/([A-Za-z])\u0304/g, (_, c) => `<span class="ovl${/[a-z]/.test(c) && !/[bdfhklt]/.test(c) ? ' lo' : ''}">${c}</span>`);
    out += upright ? `<span class="up">${inner}</span>` : `<i>${inner}</i>`;
  }
  return out;
}

const COND = /^\((가|나|다|라|마)\)\s*/;
const BOGI = /^(ㄱ|ㄴ|ㄷ|ㄹ)\.\s*/;
const SOURCE = /^\[(.+)\]$/;

// 문제 본문 → 시험지 모양 HTML
export function bodyHtml(body) {
  const lines = String(body ?? '').replace(/\r/g, '').split('\n');
  let source = '', points = '';
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const m = lines.length ? SOURCE.exec(lines[lines.length - 1].trim()) : null;
  if (m) {
    lines.pop();
    const pm = /\s*·?\s*(\d+)\s*점$/.exec(m[1]);
    if (pm) { points = pm[1]; source = m[1].slice(0, pm.index).trim(); } else source = m[1];
  }
  // 줄을 묶음으로: 일반 문장 / 조건 상자 / 보기 상자
  const blocks = [];
  for (const line of lines) {
    const kind = COND.test(line) ? 'cond' : BOGI.test(line) ? 'bogi' : 'p';
    const last = blocks[blocks.length - 1];
    if (kind !== 'p' && last && last.kind === kind) last.lines.push(line);
    else blocks.push({ kind, lines: [line] });
  }
  // 배점은 '?' 또는 '시오.'로 끝나는 마지막 문장 뒤에 (없으면 마지막 문장 뒤)
  if (points) {
    const ps = blocks.filter((b) => b.kind === 'p' && b.lines[0].trim());
    const target = [...ps].reverse().find((b) => /(\?|시오\.)\s*$/.test(b.lines[0])) || ps[ps.length - 1];
    if (target) target.points = points;
  }
  const html = blocks.map((b) => {
    if (b.kind === 'p') {
      if (!b.lines[0].trim()) return '<div class="q-gap"></div>';
      return `<p class="q-text">${mathText(b.lines[0])}${b.points ? ` <span class="q-pt">[${esc(b.points)}점]</span>` : ''}</p>`;
    }
    const re = b.kind === 'cond' ? COND : BOGI;
    const rows = b.lines.map((l) => {
      const mark = re.exec(l)[0].trim();
      return `<div class="box-row"><span class="box-mark">${esc(mark)}</span><span>${mathText(l.replace(re, ''))}</span></div>`;
    }).join('');
    return b.kind === 'bogi'
      ? `<div class="q-box bogi"><div class="bogi-title">&lt;보 기&gt;</div>${rows}</div>`
      : `<div class="q-box">${rows}</div>`;
  }).join('');
  return { html, source, points };
}

// 문제 하나 전체 (번호 · 본문 · 그림 · 보기/답 칸)
export function problemHtml(p, no, saved, extra = '') {
  const { html, source } = bodyHtml(p.body);
  let answer;
  if (p.kind === 'choice') {
    const cs = p.choices || [];
    // 보이는 폭: 한글 1칸, 숫자·영문·기호 반 칸. 수능처럼 되도록 한 줄에 5개 (한 칸 약 4글자까지)
    const vis = (c) => [...String(c)].reduce((w, ch) => w + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/.test(ch) ? 1 : 0.55), 0);
    const longest = Math.max(0, ...cs.map(vis));
    const cols = longest <= 4 ? 5 : longest <= 8 ? 3 : 1;   // 짧으면 한 줄에 5개, 길면 3개, 아주 길면 한 줄에 1개
    answer = `<div class="q-choices cols-${cols}">${cs.map((c, k) => `
      <button type="button" class="choice" aria-pressed="${String(saved) === String(k + 1)}" data-val="${k + 1}" aria-label="${k + 1}번 ${esc(c)}">
        <span class="mark">${k + 1}</span><span class="ctext">${mathText(c)}</span></button>`).join('')}</div>`;
  } else {
    answer = `<label class="q-answer"><span>답</span>
      <input type="text" class="short-input" inputmode="text" maxlength="50" aria-label="${no}번 답" value="${esc(saved ?? '')}"></label>`;
  }
  return `
    <div class="problem q" data-pid="${esc(p.id)}">
      ${extra}
      ${source ? `<div class="q-src">${esc(source)}</div>` : ''}
      <div class="q-main">
        <div class="q-no">${no}.</div>
        <div class="q-body">
          ${html}
          ${imgHtml(p.image_url)}
          ${answer}
        </div>
      </div>
    </div>`;
}
