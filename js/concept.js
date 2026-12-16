// 개념 카드 글 꾸미기 (059) — 학생 풀기 화면 · 발표 화면(063)이 같이 씀
import { mathText } from './paper.js?v=14';

// 개념 글 꾸미기 (2026-12 사용자: 글만 이어져 눈에 안 들어옴 → 공식 칸 · 그림 줄 · 요점 · 예시)
// 줄 머리 '= ' 공식 칸(크게) · '> ' 그림 줄(바로 위 공식 칸 안, [묶음] · ∨ 끼울 자리 · | 칸막이 · ○ 공 · 나머지 상자, ' :: ' 뒤는 설명)
// '- 이름: 설명' 요점 · '예: ' 예시 · 그 밖은 보통 줄
// 식은 중간에서 줄이 안 바뀌게: '→' 뒤 식(쉼표마다 한 덩어리)을 묶음 (사용자: 예시 식이 × 뒤에서 끊겨 보기 안 좋음)
const HANGUL = /[가-힣]/;
// 짧은 괄호 덩어리 '(반대 경우)' · 'P(X = a)'(앞 글자 P · E · V도 함께 — 떨어지면 P가 기울어짐) · '(x = x′ + 1)'는 안 끊김 (분수가 있는 줄은 분수 찾기를 깨지 않게 그대로)
const mt = (t) => (t.includes('/') ? mathText(t) : t.split(/([A-Za-z]?\([^()]{1,12}\))/).map((c, k) => (k % 2 ? `<span class="nw">${mathText(c)}</span>` : mathText(c))).join(''));
const nw = (t) => (HANGUL.test(t) && t.length > 12 ? mt(t) : `<span class="nw">${mathText(t)}</span>`);   // 긴 한글 문장은 그냥 흘림
// 쉼표로 나누되 괄호 안의 쉼표는 그대로: B(12, 1/6)이 둘로 갈라져 괄호 짝이 깨지지 않게
function splitTop(t) {
  const out = []; let d = 0, at = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if ('({['.includes(c)) d++;
    else if (')}]'.includes(c)) d = Math.max(0, d - 1);
    else if (c === ',' && !d && /\s/.test(t[i + 1] || '')) { out.push(t.slice(at, i)); at = i + 1; while (/\s/.test(t[at] || '')) at++; }
  }
  return [...out, t.slice(at)];
}
function ccMath(l) {
  const k = l.lastIndexOf('→');
  if (k < 0) return mt(l);
  return mt(l.slice(0, k)) + splitTop(l.slice(k + 1).trim()).map((c, i) => (i ? nw(c) : nw('→ ' + c))).join(', ');   // → 는 식과 함께
}
// 공식 줄: ' · '로 나뉜 조각마다. 한글이 없는 조각은 통째로, '이름: 식'이면 식만 묶음
const ccFormula = (t) => t.split(' · ').map((c) => {
  if (!HANGUL.test(c)) return `<span class="nw">${mathText(c)}</span>`;
  const m = /^([^:]+:\s*)(.+)$/.exec(c);
  return m && !HANGUL.test(m[2]) ? mt(m[1]) + nw(m[2]) : mt(c);
}).join(' · ');
function ccDiagram(line) {
  const [chips, cap] = line.split(' :: ');
  const html = (chips.match(/\[[^\]]*\]|\S+/g) || []).map((t) => {
    if (t === '∨') return '<span class="cc-slot">∨</span>';
    if (t === '|') return '<span class="cc-bar"></span>';
    if (t === '○') return '<span class="cc-ball"></span>';
    if (/^[→↑←↓]$/.test(t)) return `<span class="cc-arrow">${t}</span>`;
    if (t.startsWith('[')) return `<span class="cc-chip on">${mathText(t.slice(1, -1).trim())}</span>`;
    return `<span class="cc-chip">${mathText(t)}</span>`;
  }).join('');
  return `<div class="cc-dia"><span class="cc-chips">${html}</span>${cap ? `<span class="cc-cap">${ccMath(cap)}</span>` : ''}</div>`;
}
export function conceptHtml(body) {
  let out = '', box = false;
  const close = () => { if (box) { out += '</div>'; box = false; } };
  for (const raw of String(body).split('\n')) {
    const l = raw.trim(); if (!l) continue;
    if (l.startsWith('= ')) { close(); out += `<div class="cc-f"><div class="cc-fl">${ccFormula(l.slice(2))}</div>`; box = true; continue; }
    if (l.startsWith('> ')) { if (!box) { out += '<div class="cc-f">'; box = true; } out += ccDiagram(l.slice(2)); continue; }
    close();
    let m;
    if ((m = /^-\s*([^:]{1,14}):\s*(.+)$/.exec(l))) out += `<p class="cc-pt"><b>${mathText(m[1])}</b>${ccMath(m[2])}</p>`;
    else if ((m = /^예\s*:\s*(.+)$/.exec(l))) out += `<p class="cc-ex"><span class="cc-ex-t">예</span>${ccMath(m[1])}</p>`;
    else out += `<p>${mathText(l)}</p>`;
  }
  close();
  return `<div class="paper-text cc-body">${out}</div>`;
}
