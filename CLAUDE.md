# 개발 메모 (math-quiz)

고등학교 수학 교사가 쓰는 **문제 풀이 · 유형별 정답률 분석** 웹앱.
사용자(교사)는 개발자가 아니므로 **설명은 한국어로, 쉬운 말로** 한다. 주로 폰으로 작업한다.

## 주소
- 학생용: https://homebodyt.github.io/math-quiz/
- 교사용: https://homebodyt.github.io/math-quiz/teacher.html
- GitHub: https://github.com/Homebodyt/math-quiz (GitHub Pages, `main` 브랜치 루트를 그대로 배포)
- Supabase 프로젝트 ref: `liqfdljmcqelidxrbwnv` (서울, ap-northeast-2, Free 요금제)

## 구조
빌드 도구 없음. 순수 HTML/CSS/JS(ES 모듈). `main`에 push하면 1~2분 뒤 사이트에 반영된다.

| 파일 | 역할 |
|---|---|
| `index.html`, `js/student.js` | 학생 화면 (학번·이름 입력 → 문제지 → 풀이 → 결과·해설) |
| `teacher.html`, `js/teacher.js` | 교사 화면 (대시보드 · 문제 은행 · 문제지), Supabase 이메일 로그인 |
| `js/api.js` | 데이터 계층. Supabase 구현과 데모(localStorage) 구현이 **같은 함수 목록**을 가진다 |
| `js/config.js` | Supabase URL·anon 키 (비우면 데모 모드), 보충 기준 정답률 |
| `js/grade.js` | 채점 규칙(`answersMatch`), `esc`, `imgHtml` |
| `js/image.js` | 업로드 전 사진 축소(최대 1400px, webp) |
| `js/demo-data.js` | 데모용 예시 문제 18개와 가상 학생 24명 |
| `supabase/schema.sql` | DB 전체 설정 (새 프로젝트용) |
| `supabase/migrations/` | 기존 DB에 적용한 변경 (번호 순서대로) |

## 데이터베이스 (Supabase)
- 테이블: `teachers`(교사 이메일 허용 목록), `problems`, `problem_sets`, `set_items`, `attempts`, `responses`
- 뷰: `response_view` (교사 분석용, security_invoker)
- 그림: Storage 버킷 `problem-images` (공개 읽기, 교사만 업로드·수정·삭제)
- **학생(anon)은 테이블에 직접 접근 불가.** `get_open_sets`, `get_set_problems`, `submit_attempt` 함수만 호출한다.
  정답·해설은 제출 후 `submit_attempt` 결과로만 내려간다. 학생에게 정답이 새지 않게 유지할 것.
- 교사 판별: `is_teacher()` = 로그인 이메일이 `teachers`에 있는지. RLS 정책이 모두 이것을 쓴다.
- 새 가입은 꺼 두었다 (`disable_signup = true`). 교사 계정은 Supabase 대시보드에서 직접 만든다.
- 적용된 마이그레이션: `schema.sql` → `002_problem_images.sql`

## 작업 규칙
- **채점 규칙을 바꾸면 `js/grade.js`와 SQL `answers_match`를 같이** 고친다 (데모와 실제가 같아야 함).
- `js/api.js`에 함수를 추가하면 Supabase 쪽과 데모 쪽에 **둘 다** 넣는다.
- 사용자가 입력한 글은 화면에 넣을 때 반드시 `esc()`를 거친다. 그림 주소는 `imgHtml()`로만 넣는다.
- DB를 바꿀 때:
  1. `supabase/migrations/00N_설명.sql`로 만든다 (여러 번 실행해도 안전하게).
  2. 로컬 PostgreSQL로 먼저 시험한다.
  3. Supabase 관리 API(`api.supabase.com`, 사용자가 준 토큰)로 실행한다.
  4. 그다음에 코드를 push한다. 순서가 바뀌면 사이트가 잠깐 깨진다.
- Supabase 토큰은 사용자가 작업 때마다 새로 만들어 보안 입력창으로 넣고, 끝나면 지운다. 토큰이 없으면 먼저 요청한다.
- 화면을 바꾼 뒤에는 데모 모드 사본(`js/config.js`를 비운 복사본)으로 Playwright 테스트를 하고, 실제 DB에는 시험 데이터를 넣지 않는다.
- 작업 환경에서는 `github.io`와 `*.supabase.co`에 직접 접속할 수 없다. 배포 확인은 GitHub Actions 실행 결과로 하고, 실제 화면 확인은 사용자에게 부탁한다.
- 커밋 작성자는 `Homebodyt`로 한다.

## 지금까지의 결정
- 호스팅은 GitHub Pages + Supabase (Netlify, 구글 Apps Script는 검토 후 제외)
- 학생은 로그인 없이 학번·이름만 입력한다 (본인 확인은 안 됨 → 수업 중 사용 권장)
- 학번 5자리(예: 10203)면 반을 자동으로 구분한다
- 기본 보충 기준 정답률: 60%
- 홈 화면 앱 아이콘: 교사용(파랑 막대그래프), 학생용(초록 √x)
- 예시 문제 18개와 예시 문제지 2개(비공개)가 실제 DB에 들어 있다

## 앞으로 할 일 (사용자가 언급한 것)
- 학습지(사진/PDF)의 문제를 문제 은행으로 옮기기 (그래프 그림 포함)
- 기본 디자인 바꾸기 (원하는 방향은 아직 안 정함)
