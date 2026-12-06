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
export const CHOICE_MARKS = ['①', '②', '③', '④', '⑤'];
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
