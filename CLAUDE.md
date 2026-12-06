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
| `index.html`, `js/student.js` | 학생 화면 (학번·이름·비밀번호 4자리 로그인 → 문제지 → 풀이 → 결과·해설, 📊 내 기록) |
| `teacher.html`, `js/teacher.js` | 교사 화면 (대시보드 · 문제 은행 · 문제지), Supabase 이메일 로그인 |
| `js/api.js` | 데이터 계층. Supabase 구현과 데모(localStorage) 구현이 **같은 함수 목록**을 가진다 |
| `js/config.js` | Supabase URL·anon 키 (비우면 데모 모드), 보충 기준 정답률 |
| `js/grade.js` | 채점 규칙(`answersMatch`), `esc`, `imgHtml` |
| `js/paper.js` | 학생 풀이 화면을 **모의고사 시험지처럼** 그리기 (명조체, 문자 기울임, 조건·보기 상자, 배점, ①~⑤ 가로 배치) |
| `js/image.js` | 업로드 전 사진 축소(최대 1400px, webp) |
| `js/demo-data.js` | 데모용 예시 문제 18개와 가상 학생 24명 |
| `supabase/schema.sql` | DB 전체 설정 (새 프로젝트용) |
| `supabase/migrations/` | 기존 DB에 적용한 변경 (번호 순서대로) |

## 데이터베이스 (Supabase)
- 테이블: `teachers`(교사 이메일 허용 목록), `students`(학번·이름·비밀번호 해시·잠금), `problems`, `problem_sets`, `set_items`, `attempts`, `responses`
- 뷰: `response_view` (교사 분석용, security_invoker, 맨 끝 열 `seconds`)
- 문제지 풀이 방식 `problem_sets.mode`: `all`(전체 보기) · `timed`(시간 재며 한 문제씩, 패스 가능, 문항별 시간 `responses.seconds` 기록, 최대 3600초) · `sheet`(번호와 답 칸만)
- 그림: Storage 버킷 `problem-images` (공개 읽기, 교사만 업로드·수정·삭제)
- **학생(anon)은 테이블에 직접 접근 불가.** `get_open_sets`, `get_set_problems`, `check_student`, `submit_attempt`, `get_my_record` 함수만 호출한다.
  학생용 함수는 실패를 예외 대신 `{"error": "..."}`로 돌려준다(비밀번호 실패 횟수를 저장하려고). `js/api.js`의 `unwrap()`이 이를 오류로 바꾼다.
  비밀번호: pgcrypto bcrypt 해시. 틀린 횟수는 맞힐 때까지 누적, 5번째 10분·10번째부터 5번마다 1시간 잠금. 교사가 `students` 행을 지우면 초기화.
  쉬운 비밀번호(반복·연속·ABAB/AABB·학번 포함·흔한 숫자) 금지: SQL `easy_pin_reason`과 JS `easyPinReason`(grade.js)을 **같게** 유지 (1만 개 전수 비교로 검증함).
  정답·해설은 제출 후 `submit_attempt` 결과로만 내려간다. 학생에게 정답이 새지 않게 유지할 것.
- 교사 판별: `is_teacher()` = 로그인 이메일이 `teachers`에 있는지. RLS 정책이 모두 이것을 쓴다.
- 새 가입은 꺼 두었다 (`disable_signup = true`). 교사 계정은 Supabase 대시보드에서 직접 만든다.
- 적용된 마이그레이션: `schema.sql` → `002_problem_images.sql` → `003_student_pin.sql` → `004_pin_rules.sql` → `005_set_modes_and_time.sql`

## 작업 규칙
- **채점 규칙을 바꾸면 `js/grade.js`와 SQL `answers_match`를 같이** 고친다 (데모와 실제가 같아야 함).
- `js/api.js`에 함수를 추가하면 Supabase 쪽과 데모 쪽에 **둘 다** 넣는다.
- 사용자가 입력한 글은 화면에 넣을 때 반드시 `esc()`를 거친다. 그림 주소는 `imgHtml()`로만 넣는다.
- DB를 바꿀 때:
  1. `supabase/migrations/00N_설명.sql`로 만든다 (여러 번 실행해도 안전하게).
  2. 로컬 PostgreSQL로 먼저 시험한다.
  3. Supabase 관리 API(`api.supabase.com`, 사용자가 준 토큰)로 실행한다.
  4. 그다음에 코드를 push한다. 순서가 바뀌면 사이트가 잠깐 깨진다.
- Supabase 토큰: 환경(math-quiz)에 **Database만 Read & write, 나머지 Read only**인 좁은 권한 토큰(**만료 없음**, 학기·학년 말에 지우고 필요할 때 다시 만들도록 안내)을 저장해 두었다. 학습지 추가·DB 변경은 이걸로 한다. 로그인 설정·키·프로젝트 관리는 안 되며(403), 필요할 때만 사용자에게 넓은 권한 토큰을 잠깐 요청한다. 401이 나오면(삭제됨) 같은 설정으로 새로 만들어 달라고 한다.
- 화면을 바꾼 뒤에는 데모 모드 사본(`js/config.js`를 비운 복사본)으로 Playwright 테스트를 하고, 실제 DB에는 시험 데이터를 넣지 않는다.
- 작업 환경에서는 `github.io`와 `*.supabase.co`에 직접 접속할 수 없다. 배포 확인은 GitHub Actions 실행 결과로 하고, 실제 화면 확인은 사용자에게 부탁한다.
- 커밋 작성자는 `Homebodyt`로 한다.
- 폰 브라우저가 옛 파일을 기억하므로, 학생 화면 css/js를 바꾸면 `index.html`의 `?v=숫자`와 `student.js`의 `paper.js?v=숫자`를 올린다.

## 지금까지의 결정
- 호스팅은 GitHub Pages + Supabase (Netlify, 구글 Apps Script는 검토 후 제외)
- 학생은 학번·이름 + 스스로 정한 4자리 비밀번호로 로그인한다 (계정 가입 없음). 비밀번호는 sessionStorage(창 닫으면 다시 입력), 학번·이름은 localStorage
- 학생 '내 기록'은 문제지별 최근 응시 기준, 보충 기준은 config의 DEFAULT_THRESHOLD
- 학번 5자리(예: 10203)면 반을 자동으로 구분한다
- 기본 보충 기준 정답률: 60%
- 시간 재며 풀기: 시간 제한 없음. '다음'을 누른 문제는 끝(돌아갈 수 없음, 빈칸이면 확인 창). '패스'하면 맨 뒤로 가서 한 바퀴 돈 뒤 다시 나오고, 시간은 앞서 쓴 시간에 이어서 누적. 남은 문제가 모두 패스한 것이면 '그만 풀고 제출' 가능. 교사 대시보드에 유형별·문항별 평균 풀이 시간 표시
- 학생 문제 화면은 모의고사 모양 (글꼴: Noto Serif KR + STIX Two Text를 `fonts/`에 직접 넣어 둠 — Google 차단에 영향받지 않게). 단, 갤럭시에서 폰 글꼴을 바꾼 경우 삼성 인터넷은 사이트 글꼴을 무시하고 폰 글꼴로 덮어씀(사용자 폰에서 확인: 글꼴 받기 성공인데 폭 비교 같음). 웹에서 막을 방법 없음. 답만 입력 모드와 교사 화면은 기존 모양
- 홈 화면 앱 아이콘: 교사용(파랑 막대그래프), 학생용(초록 √x)
- 처음 넣었던 고1 예시 문제·문제지는 사용자가 지웠다. 실제 DB에는 옮긴 학습지 문제만 있다

## 문제 유형 이름 (2022 개정 교육과정 기준, 학습지를 옮길 때 반드시 이 이름을 그대로 쓴다)
유형별 정답률이 이 이름으로 묶이므로 철자·띄어쓰기까지 똑같이 쓴다. 교육과정 밖 내용(예: 원순열)은 넣지 않는다.

**확률과 통계 · Ⅰ. 경우의 수**
- 기본: `중복순열` · `같은 것이 있는 순열` · `중복조합` · `이항정리 – 특정 항의 계수`
- 응용: `조건이 있는 중복순열` · `조건이 있는 같은 것이 있는 순열` · `방정식의 정수해 (중복조합)` · `함수의 개수`
- (이항계수의 성질은 교육과정 포함 여부를 사용자에게 확인 전이라 보류)

원칙: 같은 개념은 묶고(한 유형에 문제가 1개면 정답률 판단이 어려움), 기본 공식과 조건이 있는 응용은 나눈다.
새 단원을 옮길 때는 유형 목록을 먼저 제안하고 사용자 확인을 받은 뒤 여기에 추가한다.

## 학습지 옮기는 방법
1. PDF/사진을 읽고 문항별로 유형·형식·보기·정답·해설을 표로 정리해 사용자에게 보여 준다.
2. 정답지가 없으면 직접 풀고, 가능하면 코드로 모든 경우를 세어 정답을 검증한다.
3. 문제 끝에 출처를 붙인다. 예: `[2026학년도 9월 모의평가 23번 · 2점]`. 지수는 위첨자(x³), 아래첨자는 ₙCᵣ처럼 유니코드.
   조건 (가)(나)는 한 줄씩(→ 네모 상자), 보기 ㄱ. ㄴ. ㄷ.도 한 줄씩(→ <보기> 상자). 출처 줄의 `N점`은 화면에서 문장 끝 `[N점]`으로 바뀐다 (`js/paper.js`). 출처는 문제 왼쪽 위에 작은 회색 글씨로 나온다.
4. 확인을 받은 뒤 관리 API로 넣고, 학습지 제목으로 문제지를 만들어 **비공개**로 둔다.

## 옮긴 학습지
- 실전 점검 1 : 경우의 수 (8문항, 기출, 비공개)

## 앞으로 할 일 (사용자가 언급한 것)
- 학습지 계속 옮기기 (그래프 그림 포함)
- 기본 디자인 바꾸기 (원하는 방향은 아직 안 정함)
