// 데모 모드용 예시 문제와 '가상 학생' 풀이 기록 (실제 학생 데이터 아님)
import { answersMatch } from './grade.js';

const PROBLEMS = [
  ['다항식의 연산', 'short', '(x+2)(x−3)을 전개했을 때 x의 계수를 구하시오.', null, '-1', 'x² − x − 6 이므로 x의 계수는 −1'],
  ['다항식의 연산', 'short', 'A = x² + 2x + 1, B = x² − x + 3 일 때, A − B 의 x의 계수를 구하시오.', null, '3', 'A − B = 3x − 2'],
  ['다항식의 연산', 'choice', '(a+b)² = 25, ab = 4 일 때, a² + b² 의 값은?', ['15', '17', '19', '21', '23'], '2', 'a² + b² = (a+b)² − 2ab = 25 − 8 = 17'],
  ['나머지정리', 'short', 'f(x) = x³ − 2x + 5 를 x − 1 로 나눈 나머지를 구하시오.', null, '4', 'f(1) = 1 − 2 + 5 = 4'],
  ['나머지정리', 'short', 'x³ + ax + 2 가 x + 2 로 나누어떨어질 때, 상수 a 의 값을 구하시오.', null, '-3', 'f(−2) = −8 − 2a + 2 = 0 → a = −3'],
  ['나머지정리', 'choice', 'f(x) = x² + 3x + k 를 x − 2 로 나눈 나머지가 12 일 때, 상수 k 의 값은?', ['0', '1', '2', '3', '4'], '3', 'f(2) = 4 + 6 + k = 12 → k = 2'],
  ['인수분해', 'short', 'x² − 5x + 6 = (x − a)(x − b) 일 때, a + b 의 값을 구하시오.', null, '5', '(x − 2)(x − 3) 이므로 a + b = 5'],
  ['인수분해', 'choice', 'x³ − 8 = (x − 2)(x² + ax + 4) 일 때, 상수 a 의 값은?', ['−4', '−2', '0', '2', '4'], '4', 'x³ − 8 = (x − 2)(x² + 2x + 4)'],
  ['인수분해', 'short', 'x² − 9 = (x + a)(x − a) 일 때, 양수 a 의 값을 구하시오.', null, '3', '합차 공식: x² − 3²'],
  ['복소수', 'short', 'i² + i⁴ 의 값을 구하시오.', null, '0', 'i² = −1, i⁴ = 1'],
  ['복소수', 'short', '(2 + i)(2 − i) 의 값을 구하시오.', null, '5', '4 − i² = 4 + 1 = 5'],
  ['복소수', 'choice', '(1 + i)² 의 값은?', ['2', '−2', '2i', '−2i', '0'], '3', '1 + 2i + i² = 2i'],
  ['이차방정식', 'short', '이차방정식 x² − 4x + 3 = 0 의 두 근의 합을 구하시오.', null, '4', '근과 계수의 관계: 두 근의 합 = 4'],
  ['이차방정식', 'short', '이차방정식 x² + 2x + k = 0 이 중근을 가질 때, 상수 k 의 값을 구하시오.', null, '1', 'D/4 = 1 − k = 0'],
  ['이차방정식', 'choice', 'x² − 3x + 1 = 0 의 두 근을 α, β 라 할 때, α² + β² 의 값은?', ['5', '6', '7', '8', '9'], '3', '(α+β)² − 2αβ = 9 − 2 = 7'],
  ['이차함수', 'short', '이차함수 y = x² − 4x + 7 의 최솟값을 구하시오.', null, '3', 'y = (x − 2)² + 3'],
  ['이차함수', 'short', '이차함수 y = −(x − 1)² + 5 의 그래프의 꼭짓점의 y좌표를 구하시오.', null, '5', '꼭짓점 (1, 5)'],
  ['이차함수', 'choice', '이차함수 y = x² + 2x + k 의 그래프가 x축에 접할 때, 상수 k 의 값은?', ['−1', '0', '1', '2', '4'], '3', 'D/4 = 1 − k = 0 → k = 1'],
];

const NAMES = ['김민준', '이서연', '박도윤', '최하은', '정시우', '강지유', '조하준', '윤서윤', '장은우', '임지아',
  '한건우', '오수아', '서현우', '신채원', '권지호', '황다은', '안유준', '송예린', '류준서', '전소율',
  '홍민재', '고나연', '문태윤', '양하린'];

// 유형별 기본 정답 확률 (가상)
const BASE = { '다항식의 연산': 0.86, '나머지정리': 0.52, '인수분해': 0.74, '복소수': 0.82, '이차방정식': 0.66, '이차함수': 0.46 };

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function makeDemoData() {
  const rand = rng(20261205);
  const t0 = Date.parse('2026-11-02T09:00:00+09:00');
  const problems = PROBLEMS.map(([category, kind, body, choices, answer, explanation], i) => ({
    id: `demo-p${i + 1}`, category, kind, body, choices, answer, explanation, difficulty: (i % 5) + 1,
    created_at: new Date(t0 + i * 1000).toISOString(),
  }));
  const sets = [
    { id: 'demo-s1', title: '1단원 형성평가 (다항식·나머지정리·인수분해)', is_open: true, mode: 'all', subject: '대수', problem_ids: problems.slice(0, 9).map((p) => p.id), created_at: new Date(t0).toISOString() },
    { id: 'demo-s2', title: '2단원 형성평가 (복소수·이차방정식·이차함수)', is_open: true, mode: 'timed', subject: '미적분Ⅰ', problem_ids: problems.slice(9).map((p) => p.id), created_at: new Date(t0 + 86400000 * 7).toISOString() },
  ];
  const attempts = [];
  const responses = [];
  const byId = new Map(problems.map((p) => [p.id, p]));

  function take(set, no, name, skill, when, bonus = 0) {
    const a = { id: `demo-a${attempts.length + 1}`, set_id: set.id, student_no: no, student_name: name, created_at: new Date(when).toISOString() };
    let score = 0;
    for (const pid of set.problem_ids) {
      const p = byId.get(pid);
      const prob = Math.min(0.97, Math.max(0.05, BASE[p.category] + skill + bonus));
      let given;
      if (rand() < prob) given = p.answer.split('|')[0];
      else if (p.kind === 'choice') { const opts = ['1', '2', '3', '4', '5'].filter((x) => x !== p.answer); given = opts[Math.floor(rand() * 4)]; }
      else given = rand() < 0.15 ? '' : String(Number(p.answer) + (rand() < 0.5 ? -1 : 1) * (1 + Math.floor(rand() * 2)));
      const ok = answersMatch(given, p.answer);
      if (ok) score++;
      // 시간 재며 풀기 문제지만 풀이 시간(초)을 가상으로 넣음: 어려운 유형일수록 오래 걸림
      const seconds = set.mode === 'timed' ? Math.round(30 + (1 - BASE[p.category]) * 200 + rand() * 60) : null;
      responses.push({ id: responses.length + 1, attempt_id: a.id, problem_id: pid, given, is_correct: ok, seconds });
    }
    a.score = score; a.total = set.problem_ids.length;
    attempts.push(a);
  }

  NAMES.forEach((name, i) => {
    const no = `1${String(Math.floor(i / 12) + 1).padStart(2, '0')}${String((i % 12) + 1).padStart(2, '0')}`; // 10101 …
    const skill = (rand() - 0.5) * 0.5;
    take(sets[0], no, name, skill, Date.parse(sets[0].created_at) + 86400000 + i * 600000);
    take(sets[1], no, name, skill, Date.parse(sets[1].created_at) + 86400000 + i * 600000);
    if (i % 5 === 0) take(sets[0], no, name, skill, Date.parse(sets[0].created_at) + 3 * 86400000 + i * 600000, 0.15); // 재응시
  });

  return { problems, sets, attempts, responses };
}
