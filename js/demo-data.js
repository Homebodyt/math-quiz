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
  ['중복순열', 'short', '숫자 1, 2, 3 중에서 중복을 허락하여 4개를 택해 일렬로 나열하는 경우의 수를 구하시오.', null, '81', '핵심: 중복순열 ₃Π₄\n3⁴ = 81\n답: 81'],
  ['중복순열', 'choice', '집합 X = {1, 2, 3}에서 집합 Y = {a, b}로의 함수의 개수는?', ['6', '8', '9', '12', '16'], '2', '핵심: 정의역 원소마다 공역에서 하나씩\n2³ = 8\n답: ② 8'],
  ['같은 것이 있는 순열', 'short', '5개의 문자 a, a, b, c, d를 모두 일렬로 나열하는 경우의 수를 구하시오.', null, '60', '핵심: 같은 것이 있는 순열\n5! ÷ 2! = 60\n답: 60'],
  ['같은 것이 있는 순열', 'choice', '6개의 숫자 1, 1, 2, 2, 2, 3을 모두 일렬로 나열하는 경우의 수는?', ['30', '45', '60', '90', '120'], '3', '핵심: 같은 것이 있는 순열\n6! ÷ (2! × 3!) = 60\n답: ③ 60'],
  ['중복조합', 'short', 'x + y + z = 5를 만족시키는 음이 아닌 정수 x, y, z의 순서쌍의 개수를 구하시오.', null, '21', '핵심: 중복조합 ₃H₅\n₇C₂ = 21\n답: 21'],
  ['중복조합', 'choice', '서로 다른 종류의 사탕 3가지 중에서 중복을 허락하여 4개를 고르는 경우의 수는?', ['10', '12', '15', '18', '20'], '3', '핵심: 중복조합 ₃H₄\n₆C₂ = 15\n답: ③ 15'],
];
// 단계 힌트(045) 예시: 문제 본문 → [힌트 1 쓸 개념, 힌트 2 첫 줄]
export const DEMO_HINTS = {
  '숫자 1, 2, 3 중에서 중복을 허락하여 4개를 택해 일렬로 나열하는 경우의 수를 구하시오.': ['자리마다 1, 2, 3 중 하나를 고르는 중복순열 ₙΠᵣ = nʳ', '자리 4개 × 숫자 3가지 → ₃Π₄'],
  '집합 X = {1, 2, 3}에서 집합 Y = {a, b}로의 함수의 개수는?': ['정의역 원소마다 공역 원소 하나를 고름 → 중복순열', 'X의 원소 3개가 각각 a, b 중 하나 → ₂Π₃'],
  '5개의 문자 a, a, b, c, d를 모두 일렬로 나열하는 경우의 수를 구하시오.': ['같은 것이 있는 순열: 전체 n! 을 같은 것의 개수 ! 로 나눔', 'a가 2개 → 5! ÷ 2!'],
  '6개의 숫자 1, 1, 2, 2, 2, 3을 모두 일렬로 나열하는 경우의 수는?': ['같은 것이 있는 순열', '1이 2개, 2가 3개 → 6! ÷ (2! × 3!)'],
  'x + y + z = 5를 만족시키는 음이 아닌 정수 x, y, z의 순서쌍의 개수를 구하시오.': ['음이 아닌 정수해의 개수 = 중복조합 ₙHᵣ (n = 문자 수, r = 합)', '문자 3개, 합 5 → ₃H₅ = ₇C₅'],
  '서로 다른 종류의 사탕 3가지 중에서 중복을 허락하여 4개를 고르는 경우의 수는?': ['순서 없이 중복을 허락해 고르기 → 중복조합 ₙHᵣ = ₙ₊ᵣ₋₁Cᵣ', '3가지에서 4개 → ₃H₄ = ₆C₄'],
};
// 쌍둥이 문제(오답노트 '비슷한 문제'): 원래 문제 번호(0부터) → [형식, 문제, 보기, 정답, 해설]
const TWINS = {
  3: ['short', 'f(x) = x³ − 3x + 4 를 x − 2 로 나눈 나머지를 구하시오.', null, '6', '핵심: 나머지정리 — f(2)\nf(2) = 8 − 6 + 4 = 6\n답: 6'],
  4: ['short', 'x³ + ax + 6 이 x + 2 로 나누어떨어질 때, 상수 a 의 값을 구하시오.', null, '-1', '핵심: 인수정리 — f(−2) = 0\n−8 − 2a + 6 = 0\n답: −1'],
  5: ['choice', 'f(x) = x² + 2x + k 를 x − 1 로 나눈 나머지가 7 일 때, 상수 k 의 값은?', ['2', '3', '4', '5', '6'], '3', '핵심: 나머지정리 — f(1) = 7\n1 + 2 + k = 7 → k = 4\n답: ③ 4'],
  15: ['short', '이차함수 y = x² − 6x + 11 의 최솟값을 구하시오.', null, '2', '핵심: 완전제곱식으로 바꾸기\ny = (x − 3)² + 2\n답: 2'],
  16: ['short', '이차함수 y = −(x + 2)² + 7 의 그래프의 꼭짓점의 y좌표를 구하시오.', null, '7', '핵심: y = a(x − p)² + q 의 꼭짓점은 (p, q)\n꼭짓점 (−2, 7)\n답: 7'],
  17: ['choice', '이차함수 y = x² + 4x + k 의 그래프가 x축에 접할 때, 상수 k 의 값은?', ['1', '2', '3', '4', '5'], '4', '핵심: x축에 접함 → 판별식 = 0\nD/4 = 4 − k = 0\n답: ④ 4'],
  18: ['short', '숫자 1, 2 중에서 중복을 허락하여 5개를 택해 일렬로 나열하는 경우의 수를 구하시오.', null, '32', '핵심: 중복순열 ₂Π₅\n2⁵ = 32\n답: 32'],
  19: ['choice', '집합 X = {1, 2}에서 집합 Y = {a, b, c}로의 함수의 개수는?', ['6', '8', '9', '12', '27'], '3', '핵심: 정의역 원소마다 공역에서 하나씩\n3² = 9\n답: ③ 9'],
  20: ['short', '5개의 문자 b, b, c, c, d를 모두 일렬로 나열하는 경우의 수를 구하시오.', null, '30', '핵심: 같은 것이 있는 순열\n5! ÷ (2! × 2!) = 30\n답: 30'],
  21: ['choice', '6개의 숫자 1, 1, 2, 2, 3, 3을 모두 일렬로 나열하는 경우의 수는?', ['30', '45', '60', '90', '120'], '4', '핵심: 같은 것이 있는 순열\n6! ÷ (2! × 2! × 2!) = 90\n답: ④ 90'],
  22: ['short', 'x + y + z = 4를 만족시키는 음이 아닌 정수 x, y, z의 순서쌍의 개수를 구하시오.', null, '15', '핵심: 중복조합 ₃H₄\n₆C₂ = 15\n답: 15'],
  23: ['choice', '서로 다른 종류의 과일 4가지 중에서 중복을 허락하여 3개를 고르는 경우의 수는?', ['10', '15', '20', '24', '35'], '3', '핵심: 중복조합 ₄H₃\n₆C₃ = 20\n답: ③ 20'],
};

const NAMES = ['김민준', '이서연', '박도윤', '최하은', '정시우', '강지유', '조하준', '윤서윤', '장은우', '임지아',
  '한건우', '오수아', '서현우', '신채원', '권지호', '황다은', '안유준', '송예린', '류준서', '전소율',
  '홍민재', '고나연', '문태윤', '양하린', '배지훈', '남궁솔', '유하람', '노은서', '백시안', '허도현',
  '구아린', '성준혁', '차예나', '주지안', '우서진', '민가온'];
// 059 개념 카드 예시 (실제 DB concepts 표와 같은 글)
export const DEMO_CONCEPTS = {
 "합의 법칙·곱의 법칙": "= 따로 일어나면 더하기: m + n\n= 이어서 일어나면 곱하기: m × n\n- 또는: 합의 법칙 (둘 중 하나만)\n- 그리고 · 각각: 곱의 법칙 (둘 다 차례로)\n예: 티셔츠 3종류, 바지 2종류를 하나씩 → 3 × 2 = 6",
 "기준을 정해 경우 나누기": "= 고를 수 있는 값이 가장 적은 자리부터\n> 백 십 [일] :: 세 자리 홀수 → 일의 자리(5가지) 먼저\n- 나누기: 겹치지도, 빠지지도 않게\n- 마지막: 경우마다 센 수를 모두 더하기\n예: 서로 다른 숫자로 된 세 자리 홀수 (0~9) → 일 5 × 백 8 × 십 8 = 320",
 "여사건으로 세기": "= (구하는 수) = (전체) − (반대 경우)\n- 신호: '적어도 하나', '~가 아닌'\n- 반대 경우: '하나도 없는' 경우를 세기\n예: 동전 3개, 적어도 한 개 앞면 → 2³ − 1 = 7",
 "순열과 조합의 관계": "= 나열: ₙPᵣ = n!/(n − r)!\n= 고르기: ₙCᵣ = ₙPᵣ/r!\n- 순서가 정해짐: 크기순 · 차례대로 → 자리만 고르면 됨 (조합)\n예: 1~9에서 a < b < c로 세 수 → ₉C₃ = 84",
 "이웃하는·이웃하지 않는 배열": "= 이웃함: 묶어서 나열 × 묶음 안 바꾸기\n> [A B] C D E :: 4! × 2!\n= 이웃 안 함: 나머지 나열 × 사이에 끼우기\n> ∨ C ∨ D ∨ E ∨ :: 3! × ₄P₂\n예: A, B가 이웃하게 5명 세우기 → 4! × 2! = 48",
 "중복순열": "= ₙΠᵣ = nʳ\n> 4 4 4 :: 자리마다 4가지 → 4³\n- 방향: '누가 → 무엇을' 고르는지 정하고, 고르는 쪽 수만큼 곱하기\n예: 3명이 동아리 4개 중 하나씩 → ₄Π₃ = 4³ = 64",
 "조건이 있는 중복순열": "= 조건 자리 먼저, 나머지는 중복순열\n> [2] 3 3 3 :: 0, 1, 2로 네 자리 → 맨 앞은 0 빼고 2가지\n- 적어도 하나: 여사건 (전체 − 하나도 없음)\n예: 0, 1, 2로 만드는 네 자리 자연수 → 2 × 3³ = 54",
 "같은 것이 있는 순열": "= n!/(p! × q! × r!)\n> a a b b c :: 5!/(2! × 2!)\n- 나누는 이유: 같은 것끼리 바꿔도 같은 나열\n예: a, a, b, b, c를 일렬로 → 30",
 "조건이 있는 같은 것이 있는 순열": "= 순서가 정해진 것 → 같은 문자로 바꾸기\n> [X] c [X] d :: a, b를 X, X로 → 4!/2!\n- 자리가 정해진 것: 그 자리 먼저 채우고 나머지 나열\n예: a, b, c, d를 a가 b보다 앞에 오도록 → 12",
 "중복조합": "= ₙHᵣ = ₙ₊ᵣ₋₁Cᵣ\n> ○ ○ | ○ | ○ :: 공 4개 + 칸막이 2개 → ₆C₂\n- 적어도 1개씩: 먼저 1개씩 주고 남은 것만 나누기\n예: 3종류 과일에서 4개 고르기 → ₃H₄ = ₆C₄ = 15",
 "방정식의 정수해 (중복조합)": "= x + y + z = n (0 이상) → ₃Hₙ\n> ○ ○ | ○ ○ ○ | :: x = 2, y = 3, z = 0\n- 자연수해: 1씩 먼저 주고 0 이상으로 (x = x′ + 1)\n예: x + y + z = 5의 음이 아닌 정수해 → ₃H₅ = 21",
 "이항정리 – 특정 항의 계수": "= (a + b)ⁿ의 일반항: ₙCᵣ aⁿ⁻ʳ bʳ\n- 순서: 일반항 → 지수 맞추기(r 구하기) → 계수 계산\n- 주의: 부호(−)와 숫자의 거듭제곱까지 곱하기\n예: (x + 2)⁵에서 x³의 계수 → ₅C₂ × 2² = 40",
 "함수의 개수": "= 함수: nᵐ · 일대일: ₙPₘ\n= f(a) < f(b): ₙCₘ · f(a) ≤ f(b): ₙHₘ\n- 기호: m = X 원소 수, n = Y 원소 수\n예: X 3개 → Y 4개: 함수 4³ = 64, 일대일 ₄P₃ = 24",
 "치역·합성 조건이 있는 함수": "= 치역 고르기 × 고른 값을 모두 쓰는 함수\n- 모두 쓰기: 전체 − 일부만 쓰는 경우 (여사건)\n- 합성 조건: f(1), f(2), …를 차례로 정하며 확인\n예: {1, 2, 3} → {1, 2, 3}, 치역 원소 2개 → ₃C₂ × (2³ − 2) = 18",
 "최단 경로의 수": "= (a + b)!/(a! × b!)\n> → → → ↑ ↑ :: 가로 3, 세로 2 → 5!/(3! × 2!)\n- 꼭 지나는 점: 나누어 곱하기\n- 지나지 않는 점: 전체에서 빼기\n예: 가로 3칸, 세로 2칸 → 10"
};

export const DEMO_PIN = '3847';   // 데모 학생 모두 같은 비밀번호

// 유형별 기본 정답 확률 (가상)
const BASE = { '다항식의 연산': 0.86, '나머지정리': 0.52, '인수분해': 0.74, '복소수': 0.82, '이차방정식': 0.66, '이차함수': 0.46,
  '중복순열': 0.78, '같은 것이 있는 순열': 0.62, '중복조합': 0.44 };

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// 데모 연습 문제 (037): 쌍둥이 문제를 본떠 연습 문제로 (옛 데모 저장본에도 한 번 넣음)
export function seedPractice(db) {
  if (db.practiceSeeded) return false;
  db.practiceSeeded = true;
  const subj = new Map();
  for (const st of db.sets) for (const id of st.problem_ids) subj.set(id, st.subject || '확률과 통계');
  db.problems.filter((p) => p.twin_of).forEach((t, k) => {
    db.problems.push({ id: `demo-pr${k + 1}`, category: t.category, kind: t.kind, body: t.body, choices: t.choices, answer: t.answer, explanation: t.explanation,
      difficulty: t.difficulty, practice: true, subject: subj.get(t.twin_of) || '확률과 통계', created_at: t.created_at });
  });
  return true;
}

export function makeDemoData() {
  const rand = rng(20261205);
  // 문제지 날짜: 약 45일 · 37일 · 13일 · 4일 전 (기간 '최근 1주 · 한 달' 보기용). 마지막 문제지(실전 점검)가 며칠 전이 되도록 오늘 기준으로 날짜를 정함 (기간 '최근 1주 · 한 달' 보기용)
  const day0 = new Date(Date.now() - 46 * 864e5); day0.setHours(9, 0, 0, 0);
  const t0 = day0.getTime();
  const problems = PROBLEMS.map(([category, kind, body, choices, answer, explanation], i) => ({
    id: `demo-p${i + 1}`, category, kind, body, choices, answer, explanation, difficulty: (i % 5) + 1,
    created_at: new Date(t0 + i * 1000).toISOString(),
  }));
  for (const [k, [kind, body, choices, answer, explanation]] of Object.entries(TWINS)) {
    const o = problems[Number(k)];
    problems.push({ id: `demo-tw${Number(k) + 1}`, category: o.category, kind, body, choices, answer, explanation, difficulty: o.difficulty, twin_of: o.id, created_at: o.created_at });
  }
  const sets = [
    { id: 'demo-s1', title: '1단원 형성평가 (다항식·나머지정리·인수분해)', is_open: true, mode: 'all', subject: '대수', problem_ids: problems.slice(0, 9).map((p) => p.id), created_at: new Date(t0).toISOString() },
    { id: 'demo-s2', title: '2단원 형성평가 (복소수·이차방정식·이차함수)', is_open: true, mode: 'timed', subject: '미적분Ⅰ', problem_ids: problems.slice(9, 18).map((p) => p.id), created_at: new Date(t0 + 86400000 * 8).toISOString() },
    { id: 'demo-s3', title: '1차시 중복순열 · 같은 것이 있는 순열 · 중복조합', is_open: true, mode: 'timed', subject: '확률과 통계', kind: '학습지', problem_ids: problems.slice(18).filter((_, k) => k % 2 === 0).map((p) => p.id), created_at: new Date(t0 + 86400000 * 32).toISOString() },
    { id: 'demo-s4', title: '실전 점검 1 : 경우의 수', is_open: true, mode: 'timed', subject: '확률과 통계', kind: '실전 점검', problem_ids: problems.slice(18).filter((_, k) => k % 2 === 1).map((p) => p.id), created_at: new Date(t0 + 86400000 * 41).toISOString() },
  ];
  const attempts = [];
  const responses = [];
  const byId = new Map(problems.map((p) => [p.id, p]));

  function take(set, no, name, skill, when, bonus = 0, rush = false, speed = 1) {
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
      // 가끔 찍은 답(5초 이하), rush면 답만 빨리 입력한 응시(모두 10초 이하) — 시간 계산에서 빠지는지 보기용
      const seconds = rush ? 3 + Math.floor(rand() * 7) : rand() < 0.04 ? 2 + Math.floor(rand() * 3)
        : Math.round((30 + (1 - BASE[p.category]) * 200 + rand() * 60) * (1 - skill) * speed);
      responses.push({ id: responses.length + 1, attempt_id: a.id, problem_id: pid, given, is_correct: ok, seconds });
    }
    a.score = score; a.total = set.problem_ids.length;
    attempts.push(a);
  }

  const students = {};
  NAMES.forEach((name, i) => {
    const no = `1${String(Math.floor(i / 12) + 1).padStart(2, '0')}${String((i % 12) + 1).padStart(2, '0')}`; // 10101 …
    const skill = (rand() - 0.5) * 0.5;
    take(sets[0], no, name, skill, Date.parse(sets[0].created_at) + 86400000 + i * 600000);
    take(sets[1], no, name, skill, Date.parse(sets[1].created_at) + 86400000 + i * 600000);
    if (i % 5 === 0) take(sets[0], no, name, skill, Date.parse(sets[0].created_at) + 3 * 86400000 + i * 600000, 0.15); // 재응시
    if (i % 9 !== 4) take(sets[2], no, name, skill, Date.parse(sets[2].created_at) + 86400000 + i * 600000, 0, i === 13);
    // 실전 점검: 절반은 연습해서 빨라짐(풀이 속도 '빨라지고 있어요' 알림 보기용)
    if (i % 3 !== 2) take(sets[3], no, name, skill, Date.parse(sets[3].created_at) + 86400000 + i * 600000, 0.05, false, i % 2 ? 1 : 0.7);
    students[no] = { name, pin: DEMO_PIN, created_at: new Date(t0 - 86400000 + i * 60000).toISOString() };
  });
  // 수행평가 하나 (받는 중, 몇 명 제출)
  const now = Date.now();
  const tasks = [{ id: 'demo-t1', title: '확률 탐구 보고서', subject: '확률과 통계', guide: '생활 속 확률 문제를 하나 골라 풀이와 함께 사진 또는 글로 내세요.',
    kinds: ['photo', 'file', 'text', 'pen'], is_open: true, open_until: null, opened_at: new Date(now - 3600e3).toISOString(), created_at: new Date(now - 864e5).toISOString(),
    windows: [{ s: new Date(now + 2 * 864e5).toISOString(), e: new Date(now + 2 * 864e5 + 8 * 3600e3).toISOString() }] }];
  const taskSubs = Object.entries(students).filter((_, k) => k % 3 !== 1).slice(0, 18).map(([no, st], k) => ({
    id: `demo-ts${k + 1}`, task_id: 'demo-t1', student_no: no, student_name: st.name, version: 1 + (k % 4 === 0 ? 1 : 0), file_count: 0, complete: true,
    body: '주사위 두 개를 던져 나온 눈의 합이 7일 확률을 구했습니다. 모든 경우 36가지 중 합이 7인 경우는 6가지이므로 1/6입니다.',
    submitted_at: new Date(now - (k + 1) * 900e3).toISOString(), synced_at: null, task_files: [] }));

  // 오답노트: 가상 학생 절반쯤이 틀린 문제의 쌍둥이를 풀어 봄 (데모 로그인용 10111은 비워 둠)
  const twinOf = new Map(problems.filter((p) => p.twin_of).map((p) => [p.twin_of, p]));
  const latest = new Map();
  for (const a of [...attempts].sort((x, y) => y.created_at.localeCompare(x.created_at))) if (!latest.has(a.student_no + a.set_id)) latest.set(a.student_no + a.set_id, a);
  const twinTries = [];
  for (const a of latest.values()) {
    const me = a.student_no === '10111';
    for (const r of responses.filter((x) => x.attempt_id === a.id && !x.is_correct && twinOf.has(x.problem_id))) {
      if (me) {   // 데모 로그인용 10111: 하나만 4일 전에 틀려 둠 → 복습 차례
        if (twinTries.some((t) => t.student_no === '10111')) continue;
        const t = twinOf.get(r.problem_id);
        twinTries.push({ student_no: '10111', problem_id: r.problem_id, twin_id: t.id, given: t.kind === 'choice' ? String((Number(t.answer) % 5) + 1) : String(Number(t.answer) + 1), is_correct: false, seconds: 75, created_at: new Date(Date.now() - 4 * 864e5).toISOString() });
        continue;
      }
      if (rand() < 0.5) continue;
      const t = twinOf.get(r.problem_id), ok = rand() < 0.65;
      twinTries.push({ student_no: a.student_no, problem_id: r.problem_id, twin_id: t.id, given: ok ? t.answer : (t.kind === 'choice' ? String((Number(t.answer) % 5) + 1) : String(Number(t.answer) + 1)), is_correct: ok, seconds: 40 + Math.floor(rand() * 90), created_at: new Date(+new Date(a.created_at) + 3600e3).toISOString() });
    }
  }
  return { problems, sets, attempts, responses, students, tasks, taskSubs, twinTries };
}
