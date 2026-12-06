// 채점 규칙 (supabase/schema.sql 의 answers_match 와 동일하게 유지)
// - 공백 무시, 대소문자 무시
// - 숫자는 값으로 비교 (예: "3" == "3.0" == "+3")
// - 정답이 여러 개면 | 로 구분 (예: "1/2|0.5")
export function normalize(t) {
  return String(t ?? '').replace(/\s+/g, '').toLowerCase();
}
export function answersMatch(given, correct) {
  const g = normalize(given);
  if (!g) return false;
  return String(correct ?? '').split('|').some((raw) => {
    const c = normalize(raw);
    if (!c) return false;
    if (g === c) return true;
    const isNum = (s) => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/.test(s);
    return isNum(g) && isNum(c) && Number(g) === Number(c);
  });
}
// 문제 그림: http(s) 주소나 데모용 data:image 만 허용
export function imgHtml(url, cls = 'prob-img') {
  if (!url || !/^(https?:\/\/|data:image\/)/i.test(url)) return '';
  const u = esc(url);
  return `<a class="img-link" href="${u}" target="_blank" rel="noopener"><img class="${cls}" src="${u}" alt="문제 그림" loading="lazy"></a>`;
}
// 쉬운 비밀번호 규칙 (supabase/migrations/004_pin_rules.sql 의 easy_pin_reason 과 같게 유지)
const COMMON_PINS = ['1004', '2580', '0852', '1379', '1590', '7410', '0147', '1471', '2468', '8642', '1357', '9753'];
export function easyPinReason(pin, no = '') {
  if (/^(\d)\1{3}$/.test(pin)) return '같은 숫자만 반복한 비밀번호는 쓸 수 없습니다.';
  const d = [...pin].map(Number);
  const asc = d.every((v, i) => i === 0 || v === d[i - 1] + 1);
  const desc = d.every((v, i) => i === 0 || v === d[i - 1] - 1);
  if (asc || desc) return '1234처럼 연속된 숫자는 쓸 수 없습니다.';
  if (/^(\d\d)\1$/.test(pin) || /^(\d)\1(\d)\2$/.test(pin)) return '1212, 1122처럼 반복되는 숫자는 쓸 수 없습니다.';
  if (no && String(no).includes(pin)) return '학번에 들어 있는 숫자는 쓸 수 없습니다.';
  if (COMMON_PINS.includes(pin)) return '너무 흔한 비밀번호입니다. 다른 숫자를 쓰세요.';
  return null;
}
export const CHOICE_MARKS = ['①', '②', '③', '④', '⑤'];
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
