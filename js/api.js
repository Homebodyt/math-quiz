// 데이터 저장소: Supabase(실제 운영) 또는 데모(브라우저 localStorage)
import { SUPABASE_URL, SUPABASE_ANON_KEY, MAX_TRIES, RETRY_DAYS, kstDay, kindOf, GRADE_CUTS, TIME_MIN_TAKERS, TIME_EST_WEIGHT, timeEst, blendTargets, timeRatio } from './config.js?v=30';
import { answersMatch, easyPinReason } from './grade.js';
import { makeDemoData, seedPractice, DEMO_HINTS, DEMO_CONCEPTS } from './demo-data.js?v=11';
import { blobToDataUrl } from './image.js';

// 동료 교사는 이름으로 로그인: 이름 → 로그인 이메일 (SQL colleague_email과 같게, 070)
export const COLLEAGUE_DOMAIN = '@t.mathquiz.app';
export function loginEmail(id) {
  const v = String(id || '').trim();
  if (v.includes('@')) return v;
  const n = v.replace(/\s/g, '').toLowerCase();
  return 'c' + [...new TextEncoder().encode(n)].map((b) => b.toString(16).padStart(2, '0')).join('') + COLLEAGUE_DOMAIN;
}

// 주소 끝에 ?demo 를 붙이면 실제 사이트에서도 데모(가짜 학생 데이터, 이 브라우저에만 저장)로 봄. ?demo=0 이면 끝냄
// 이 창(탭)에서만 기억(sessionStorage) → 실제 DB와 섞이지 않음
const DEMO_FLAG = 'math-quiz-demo-on';
try {
  const q = new URLSearchParams(location.search).get('demo');
  if (q === '0') sessionStorage.removeItem(DEMO_FLAG); else if (q !== null) sessionStorage.setItem(DEMO_FLAG, '1');
} catch { /* 무시 */ }
export const demoByUrl = (() => { try { return sessionStorage.getItem(DEMO_FLAG) === '1'; } catch { return false; } })();
export const isDemo = !SUPABASE_URL || !SUPABASE_ANON_KEY || demoByUrl;

// ===================== Supabase =====================
let sb;
async function client() {
  if (!sb) {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  return sb;
}
function ok({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}
// Supabase는 한 번에 1000줄까지만 줌 → 1000줄씩 나눠 받기 (make: 매번 새 질의, 순서가 정해져 있어야 함)
async function pageAll(make) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const page = ok(await make().range(from, from + 999));
    all.push(...page);
    if (page.length < 1000) return all;
  }
}
// 파일 → base64 글자 (data: 앞부분 뺌)
async function blobToBase64(blob) { const u = await blobToDataUrl(blob); return u.slice(u.indexOf(',') + 1); }
// 072 일정 한 줄 (저장할 모양)
function evRow(ev) {
  const title = String(ev.title || '').trim().slice(0, 40);
  if (!title) throw new Error('이름을 넣어 주세요.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.day || '')) throw new Error('날짜를 골라 주세요.');
  return { kind: ['exam', 'task', 'etc'].includes(ev.kind) ? ev.kind : 'exam', title, subject: String(ev.subject || '').slice(0, 20), day: ev.day,
    period: ev.period ? +ev.period : null, note: String(ev.note || '').trim().slice(0, 60), detail: String(ev.detail || '').trim().slice(0, 1000), targets: ev.targets || [], units: ev.units || [], set_ids: ev.set_ids || [] };
}
// 학생용 함수는 실패를 {"error": "..."} 로 돌려준다
function unwrap(res) {
  if (res && res.error) throw new Error(res.error);
  return res;
}

const supabaseApi = {
  // 학생
  async listOpenSets() { return ok(await (await client()).rpc('get_open_sets')); },
  async getSetProblems(setId) { return ok(await (await client()).rpc('get_set_problems', { p_set_id: setId })); },
  async getConcepts(cats) { return ok(await (await client()).rpc('get_concepts', { p_categories: [...new Set(cats)] })); },   // 059 개념 카드
  async studentConsent(no, name, pin, ver = null) { return unwrap(ok(await (await client()).rpc('student_consent', { p_no: no, p_name: name, p_pin: pin, p_ver: ver }))); },
  async checkStudent(no, name, pin, create = false) {
    return unwrap(ok(await (await client()).rpc('check_student', { p_no: no, p_name: name, p_pin: pin, p_create: create })));
  },
  // hints = { 문제 id: 연 힌트 수 } (045)
  async submitAttempt(setId, no, name, pin, answers, times = null, onlyWrong = false, hints = null) {
    return unwrap(ok(await (await client()).rpc('submit_attempt', {
      p_set_id: setId, p_student_no: no, p_student_name: name, p_pin: pin, p_answers: answers, p_times: times, p_only_wrong: onlyWrong, p_hints: hints,
    })));
  },
  async getMyRecord(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_my_record', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 오답노트 쌍둥이 문제: 안 풀었으면 문제만, 풀었으면 내 답 · 정답 · 해설까지
  async getTwin(no, name, pin, problemId) {
    return unwrap(ok(await (await client()).rpc('get_twin', { p_student_no: no, p_student_name: name, p_pin: pin, p_problem_id: problemId })));
  },
  async submitTwin(no, name, pin, problemId, given, seconds) {
    return unwrap(ok(await (await client()).rpc('submit_twin', { p_student_no: no, p_student_name: name, p_pin: pin, p_problem_id: problemId, p_given: given, p_seconds: seconds })));
  },
  // 오답노트: 한 번이라도 틀린 문제 (누적, 문제마다 한 줄) + 비슷한 문제 · 복습 상태
  async getWrongNote(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_wrong_note', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 3일 뒤 복습: 비슷한 문제를 틀린 원래 문제를 1번 다시
  async submitReview(no, name, pin, problemId, given, seconds) {
    return unwrap(ok(await (await client()).rpc('submit_review', { p_student_no: no, p_student_name: name, p_pin: pin, p_problem_id: problemId, p_given: given, p_seconds: seconds })));
  },
  // 유형별 연습 (037): 연습 문제 목록 [[id, 과목, 유형, 난이도, 푼 횟수, 마지막 맞힘?, 맞힌 적?, 마지막 시각]] · 문제 하나(정답 없이) · 내기(정답 · 해설)
  async getPracticeList(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_practice_list', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  async getPracticeProblem(no, name, pin, problemId) {
    return unwrap(ok(await (await client()).rpc('get_practice_problem', { p_student_no: no, p_student_name: name, p_pin: pin, p_problem_id: problemId })));
  },
  async submitPractice(no, name, pin, problemId, given, seconds) {
    return unwrap(ok(await (await client()).rpc('submit_practice', { p_student_no: no, p_student_name: name, p_pin: pin, p_problem_id: problemId, p_given: given, p_seconds: seconds })));
  },
  // 이번 주 속도 순위 (039): 내가 반 1~3등인지 · 학년 1위인지만
  async getSpeedRank(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_speed_rank', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 수업 참여 기록 (042, 학생 본인): [[문제지 제목, 수업 시작, 들어온 때, 답한 수, 풀이 쓴 수, 벗어난 수, 펜 기기?, 문항 수, 5초 넘게 보고 답한 수(043)], …] 최근 것부터
  // 심화 문제 (046): 문제지를 한 번 낸 학생만. 정답 없이 + 내 기록 { problems: [{…, n, last_ok, ever_ok}] }
  async getChallenges(setId, no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_challenges', { p_set_id: setId, p_student_no: no, p_student_name: name, p_pin: pin }))).problems || [];
  },
  async submitChallenge(setId, problemId, no, name, pin, given, seconds) {
    return unwrap(ok(await (await client()).rpc('submit_challenge', { p_set_id: setId, p_problem_id: problemId, p_student_no: no, p_student_name: name, p_pin: pin, p_given: given, p_seconds: seconds })));
  },
  // 심화 문제 푼 기록 (교사): 한 문제지
  async listChallengeTries(setId) {
    return ok(await (await client()).from('practice_tries').select('student_no, problem_id, is_correct, created_at').eq('src_set', setId).order('created_at'));
  },
  async getMyClassLog(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_my_class_log', { p_student_no: no, p_student_name: name, p_pin: pin }))).rows || [];
  },
  // 풀이 시간 비교: 문항마다 내가 처음 푼 시간 · 맞힌 학생 중 상위 4% · 평균 (처음 푼 기록 기준)
  // 처음 화면 등산로: 걸음 계산용 기록 [[시각, 푼 수, 맞힌 수, 제출 보너스], …] (036)
  async getMySteps(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_my_steps', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  async getTimeStats(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_time_stats', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 해설: 이미 제출한 문제지의 가장 최근 응시 (내 답 · 정답 · 해설)
  async getReview(setId, no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_review', { p_set_id: setId, p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 해설 보고 '이해했어요(true) / 모르겠어요(false)', null이면 표시 지움
  async setFeedback(setId, problemId, no, name, pin, understood) {
    return unwrap(ok(await (await client()).rpc('set_feedback', { p_set_id: setId, p_problem_id: problemId, p_student_no: no, p_student_name: name, p_pin: pin, p_understood: understood })));
  },
  // 학생이 스스로 비밀번호 바꾸기
  async changePin(no, name, oldPin, newPin) {
    return unwrap(ok(await (await client()).rpc('change_pin', { p_student_no: no, p_student_name: name, p_old_pin: oldPin, p_new_pin: newPin })));
  },
  // 수업 모드 (학생): 15초마다 신호 → { live_on, live_at } (수업이 끝났는지 앎)
  async livePing(setId, no, name, pin, { answered = 0, wrote = 0, cur = null, active = false, away = null, awayN = null, awaySecs = null, pen = null, solved = null } = {}) {
    return unwrap(ok(await (await client()).rpc('live_ping', { p_set_id: setId, p_student_no: no, p_student_name: name, p_pin: pin, p_answered: answered, p_wrote: wrote, p_cur: cur, p_active: active, p_away: away, p_away_n: awayN, p_away_secs: awaySecs, p_pen: pen, p_solved: solved })));
  },
  // 펜 풀이 저장 (빈 글자면 지움). 제출하면 서버가 그 응시에 붙임
  async saveWork(setId, problemId, no, name, pin, data) {
    return unwrap(ok(await (await client()).rpc('save_work', { p_set_id: setId, p_problem_id: problemId, p_student_no: no, p_student_name: name, p_pin: pin, p_data: data || '' })));
  },
  // 수업 모드 (교사): 시작/끝 → { live_on, live_at }
  async setLive(setId, on) { return ok(await (await client()).rpc('set_live', { p_set_id: setId, p_on: on })); },
  async setSolve(setId, act) { return unwrap(ok(await (await client()).rpc('set_solve', { p_set_id: setId, p_act: act }))); },
  // 수업 화면: 참여 기록 · (since 이후 바뀐) 펜 풀이 · 이 수업 뒤 제출
  async liveBoard(setId, liveAt, since = null) {
    const c = await client();
    const [seen, work, attempts] = await Promise.all([
      c.from('live_seen').select('*').eq('set_id', setId).eq('live_at', liveAt),
      c.from('work').select('student_no, problem_id, data, updated_at, attempt_id').eq('set_id', setId).gt('updated_at', since || liveAt).order('updated_at').limit(2000),
      c.from('attempts').select('id, student_no, student_name, score, total, created_at').eq('set_id', setId).gte('created_at', liveAt),
    ]);
    return { seen: ok(seen), work: ok(work), attempts: ok(attempts) };
  },
  // 대시보드: 한 문항의 제출된 펜 풀이 [{student_no, attempt_id, data}]
  async listWork(setId, problemId) {
    return ok(await (await client()).from('work').select('student_no, attempt_id, data').eq('set_id', setId).eq('problem_id', problemId).not('attempt_id', 'is', null));
  },
  // 교사: 한 문제지의 이해 표시 [{student_no, problem_id, understood}]
  async listFeedback(setId) { return ok(await (await client()).from('feedback').select('student_no, problem_id, understood').eq('set_id', setId)); },
  // 비밀번호 초기화: 학생은 남기고 비밀번호만 비움 → 가입 기간이 아니어도 본인이 새로 정함
  async resetStudentPin(no) { ok(await (await client()).from('students').update({ pin_hash: null, failed_count: 0, locked_until: null }).eq('student_no', no)); },
  async deleteStudent(no) { ok(await (await client()).rpc('delete_student', { p_no: no })); },   // 041: 풀이 기록까지 모두
  async updateStudent(oldNo, no, name) { ok(await (await client()).rpc('update_student', { p_old_no: oldNo, p_new_no: no, p_new_name: name })); },
  async listStudents() { return ok(await (await client()).rpc('list_students')); },
  // 가입 받기: 열면 24시간 뒤 저절로 닫힘. 닫히는 시각(없으면 null)
  async getSignup() { const r = ok(await (await client()).from('app_settings').select('signup_until').eq('id', 1).maybeSingle()); return r?.signup_until || null; },
  async setSignup(open) { return ok(await (await client()).rpc('set_signup', { p_open: open })); },
  // 교사 로그인
  async getSession() { return (await (await client()).auth.getSession()).data.session; },
  async signIn(id, password) { ok(await (await client()).auth.signInWithPassword({ email: loginEmail(id), password })); },
  async signOut() { await (await client()).auth.signOut(); },
  async isTeacher() { return ok(await (await client()).rpc('is_teacher')); },
  // 수업 자료(발표 화면, 030)
  async listDecks() { return ok(await (await client()).from('decks').select('*').order('created_at', { ascending: false })); },
  // blobs: 장마다 그림, onProgress(i, n)
  // exMarks: 예제 자리 {"1": {p: 장(0부터), ph: 자리 표시 장?}} (049)
  async createDeck(title, setId, blobs, onProgress, exMarks = {}) {
    const c = await client();
    const d = ok(await c.from('decks').insert({ title, set_id: setId || null, ex_marks: exMarks || {} }).select().single());
    const dir = `${d.id}/${crypto.randomUUID().slice(0, 8)}`;
    const pages = [];
    try {
      for (let i = 0; i < blobs.length; i++) {
        const path = `${dir}/p${String(i + 1).padStart(3, '0')}.${blobs[i].type === 'image/webp' ? 'webp' : 'jpg'}`;
        ok(await c.storage.from('deck-pages').upload(path, blobs[i], { contentType: blobs[i].type, cacheControl: '31536000' }));
        pages.push(c.storage.from('deck-pages').getPublicUrl(path).data.publicUrl);
        onProgress?.(i + 1, blobs.length);
      }
      return ok(await c.from('decks').update({ pages }).eq('id', d.id).select().single());
    } catch (e) { await this.deleteDeck({ ...d, pages }).catch(() => {}); throw e; }
  },
  async updateDeck(id, title, setId, exMarks = null) {
    ok(await (await client()).from('decks').update({ title, set_id: setId || null, ...(exMarks ? { ex_marks: exMarks } : {}) }).eq('id', id));
  },
  async deleteDeck(d) {
    const c = await client();
    const paths = (d.pages || []).map((u) => decodeURIComponent(String(u).split('/deck-pages/')[1] || '')).filter(Boolean);
    if (paths.length) await c.storage.from('deck-pages').remove(paths);
    ok(await c.from('decks').delete().eq('id', d.id));
  },
  // 오늘 발표 코드(031): on null = 보기, true = 받기(있으면 그대로), false = 끄기
  async presentDayCode(on = null) { return ok(await (await client()).rpc('present_day_code', { p_on: on })); },
  // 교실 컴퓨터(로그인 없음): 코드로만
  async presentOpen(code) { return unwrap(ok(await (await client()).rpc('present_open', { p_code: code }))); },
  async presentDeck(code, deck) { return unwrap(ok(await (await client()).rpc('present_deck', { p_code: code, p_deck: deck }))); },
  async presentLive(code, deck, on) { return unwrap(ok(await (await client()).rpc('present_live', { p_code: code, p_deck: deck, p_on: on }))); },
  async presentStatus(code, deck) { return unwrap(ok(await (await client()).rpc('present_status', { p_code: code, p_deck: deck }))); },
  // 065 폰 리모컨: 칠판이 지금 장을 올림 · 폰 명령 확인 / 폰이 지금 장 받기 · ◀ ▶
  async presentSync(code, deck, pos) { return unwrap(ok(await (await client()).rpc('present_sync', { p_code: code, p_deck: deck, p_pos: pos }))); },
  async presentBoardPoll(code) { return unwrap(ok(await (await client()).rpc('present_board_poll', { p_code: code }))); },
  async presentRemoteGet(code) { return unwrap(ok(await (await client()).rpc('present_remote_get', { p_code: code }))); },
  async presentRemoteCmd(code, cmd) { return unwrap(ok(await (await client()).rpc('present_remote_cmd', { p_code: code, p_cmd: cmd }))); },
  // 설명 시간 (048): 시작/끝 · 학생 화면에 띄울 문제(null = 문제 없이 '설명 중') · 해설 열기
  async presentExplain(code, deck, on) { return unwrap(ok(await (await client()).rpc('present_explain', { p_code: code, p_deck: deck, p_on: on }))); },
  // 풀이 시작 · 끝 (051): act = start · end(10초 뒤, 카운트다운 중이면 바로) · now · cancel → { phase, end_in }
  async presentSolve(code, deck, act) { return unwrap(ok(await (await client()).rpc('present_solve', { p_code: code, p_deck: deck, p_act: act }))); },
  async presentFocus(code, deck, pid, reveal = false) { return unwrap(ok(await (await client()).rpc('present_focus', { p_code: code, p_deck: deck, p_pid: pid, p_reveal: reveal }))); },
  // 학생: { live_on, live_at, explain, focus, reveal } (비밀번호 없이, 3초마다)
  async getLiveFocus(setId) { return ok(await (await client()).rpc('get_live_focus', { p_set_id: setId })); },
  async saveFocusNote(setId, problemId, no, name, pin, data) {
    return unwrap(ok(await (await client()).rpc('save_focus_note', { p_set_id: setId, p_problem_id: problemId, p_student_no: no, p_student_name: name, p_pin: pin, p_data: data || '' })));
  },
  // 설명 때 쓴 내 필기 [[set_id, problem_id, data], …]
  async getMyFocusNotes(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_my_focus_notes', { p_student_no: no, p_student_name: name, p_pin: pin }))).rows || [];
  },
  async presentResult(code, deck) { return unwrap(ok(await (await client()).rpc('present_result', { p_code: code, p_deck: deck }))); },
  // 지난 수업 복습 (047): cls 없으면 { classes }, 있으면 { set, items(아직 해결 못 한 학생 많은 2문제) }
  async presentReview(code, deck, cls = null) { return unwrap(ok(await (await client()).rpc('present_review', { p_code: code, p_deck: deck, p_class: cls }))); },
  // 동료 교사(보기 권한, 029): 'owner' | 'viewer'
  async myRole() { return ok(await (await client()).rpc('my_role')) || 'owner'; },
  async listTeachers() { return ok(await (await client()).rpc('list_teachers')); },
  async addColleague(email, name) { ok(await (await client()).rpc('add_colleague', { p_email: email, p_name: name })); },
  async removeColleague(email) { ok(await (await client()).rpc('remove_colleague', { p_email: email })); },
  async createColleague(name, pw) { return ok(await (await client()).rpc('create_colleague', { p_name: name, p_pw: pw })); },
  async resetColleaguePw(email, pw) { ok(await (await client()).rpc('reset_colleague_pw', { p_email: email, p_pw: pw })); },
  async changeMyPassword(pw) { ok(await (await client()).auth.updateUser({ password: pw })); },
  // 문제 은행
  // 055: 목록은 가벼운 뷰(해설 · 힌트 · 그림 빼고, has_img)로, 1000개씩 나눠 받음 (Supabase는 한 번에 1000줄까지)
  async listProblems() {
    const c = await client();
    return pageAll(() => c.from('problem_list').select('*').order('category').order('created_at').order('id'));
  },
  // 문제 전체(해설 · 힌트 · 그림): 고치기 창 · 은행 그림
  async getProblems(ids) {
    const c = await client(), out = [];
    for (let i = 0; i < ids.length; i += 80) out.push(...ok(await c.from('problems').select('*').in('id', ids.slice(i, i + 80))));
    return out;
  },
  async saveProblem(p) {
    const c = await client();
    const row = { category: p.category, kind: p.kind, body: p.body, choices: p.choices, answer: p.answer, explanation: p.explanation, image_url: p.image_url || null, label: p.label || null, difficulty: p.difficulty || 2, practice: !!p.practice, subject: p.practice ? (p.subject || null) : null, hints: p.hints?.length ? p.hints : null };
    if (p.id) return ok(await c.from('problems').update(row).eq('id', p.id).select().single());
    if (p.twin_of) row.twin_of = p.twin_of;
    return ok(await c.from('problems').insert(row).select().single());
  },
  async insertProblems(rows) { return ok(await (await client()).from('problems').insert(rows).select()); },
  async deleteProblem(id) { ok(await (await client()).from('problems').delete().eq('id', id)); },
  async uploadImage(blob) {
    const c = await client();
    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
    const path = `${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
    ok(await c.storage.from('problem-images').upload(path, blob, { contentType: blob.type, cacheControl: '31536000' }));
    return c.storage.from('problem-images').getPublicUrl(path).data.publicUrl;
  },
  // 문제지
  async listSets() {
    const rows = ok(await (await client()).from('problem_sets').select('*, set_items(problem_id, position), set_challenges(problem_id, position, stage), set_examples(problem_id, position)').order('created_at', { ascending: false }));
    return rows.map((s) => ({
      id: s.id, title: s.title, is_open: s.is_open, mode: s.mode || 'all', subject: s.subject || '확률과 통계', kind: kindOf(s), created_at: s.created_at,
      live_on: !!s.live_on, live_at: s.live_at || null, live_ended_at: s.live_ended_at || null, solve_at: s.solve_at || null, solve_end_at: s.solve_end_at || null,
      problem_ids: (s.set_items || []).sort((a, b) => a.position - b.position).map((i) => i.problem_id),
      challenge_ids: (s.set_challenges || []).sort((a, b) => a.position - b.position).map((i) => i.problem_id),
      challenge_stages: Object.fromEntries((s.set_challenges || []).map((i) => [i.problem_id, i.stage || 2])),
      example_ids: (s.set_examples || []).sort((a, b) => a.position - b.position).map((i) => i.problem_id),
      series_step: s.series_step || null, series_unit: s.series_unit || null, series_no: s.series_no ?? null,
    }));
  },
  // 057 단원 문제집으로 정하기 / 빼기 (step null)
  async setSeries(id, step, unit, no) { ok(await (await client()).rpc('set_series', { p_set_id: id, p_step: step || null, p_unit: unit || null, p_no: no ?? null })); },
  async saveSet(s) {
    return ok(await (await client()).rpc('save_set', {
      p_id: s.id || null, p_title: s.title, p_is_open: s.is_open, p_problem_ids: s.problem_ids, p_mode: s.mode || 'all', p_subject: s.subject || '확률과 통계', p_kind: s.kind || '실전 점검',
      p_challenge_ids: s.challenge_ids ?? null, p_example_ids: s.example_ids ?? null,
      p_challenge_stages: s.challenge_ids ? s.challenge_ids.map((id) => s.challenge_stages?.[id] ?? null) : null,
    }));
  },
  async setOpen(id, isOpen) { ok(await (await client()).from('problem_sets').update({ is_open: isOpen }).eq('id', id)); },
  async deleteSet(id) { return ok(await (await client()).rpc('delete_set', { p_set_id: id })) || { practice: 0 }; },   // 050: 문제는 연습 문제로 남김
  // 대시보드 요약 { rows: (학습지·학생·유형)마다 [set_id, student_no, 이름, 유형, 맞은 수, 푼 수, 시간 합, 시간 기록 수, 마지막 응시],
  //                 items: 문항마다 [problem_id, 맞은 수, 푼 수] }
  async dashSummary(latest = false) { return ok(await (await client()).rpc('dash_summary', { p_latest: latest })); },
  // 풀이 시간 지수 (학생 · 유형 · 난이도 · 학습지 여부마다, 등급 8개). rows: [학번, 유형, 난이도, 학습지?, 문항 수, 지수 합 ×8, 달성 수 ×8]
  async dashTimeIndex() { return ok(await (await client()).rpc('dash_time_index')); },
  // 이번 주 속도 1·2·3등 (반) + 학년 1위: { week, rows: [[학번, 이름, 반 등수, 학년 1위?, 빠르기]] }
  async speedBoard() { return ok(await (await client()).rpc('speed_board')); },
  // 068 수업반(이동수업): [{id, subject, name, members: [학번]}]
  async listClassGroups() {
    const c = await client();
    const [g, m] = await Promise.all([c.from('class_groups').select('id, subject, name, created_at').order('created_at'), pageAll(() => c.from('class_members').select('group_id, student_no'))]);
    const gs = ok(g).map((x) => ({ ...x, members: [] })), by = new Map(gs.map((x) => [x.id, x]));
    for (const r of m) by.get(r.group_id)?.members.push(r.student_no);
    return gs;
  },
  async saveClassGroup(id, subject, name, members) { return ok(await (await client()).rpc('save_class_group', { p_id: id || null, p_subject: subject, p_name: name, p_members: members })); },
  async deleteClassGroup(id) { ok(await (await client()).from('class_groups').delete().eq('id', id)); },
  // 072 시험 · 수행평가 일정 (교사): 30일 전부터
  async listEvents() {
    const from = new Date(Date.now() - 30 * 864e5 + 9 * 36e5).toISOString().slice(0, 10);
    return ok(await (await client()).from('events').select('id, kind, title, subject, day, period, note, detail, targets, units, set_ids, created_at').gte('day', from).order('day').order('period', { nullsFirst: true }));
  },
  async saveEvent(ev) {
    const c = await client(), row = evRow(ev);
    if (ev.id) ok(await c.from('events').update(row).eq('id', ev.id)); else ok(await c.from('events').insert(row));
  },
  async deleteEvent(id) { ok(await (await client()).from('events').delete().eq('id', id)); },
  // 학생: { today, events: [{id, kind, title, subject, day, period, note, units, types}], tasks: [{id, title, subject, s, e}] }
  async getMyEvents(no, name, pin) { return unwrap(ok(await (await client()).rpc('get_my_events', { p_student_no: no, p_student_name: name, p_pin: pin }))); },
  // 071 내 시간표: [{dow 1~5, period 1~7, subject, cls_key('g:id' · 학번 앞 3자리 · ''), cls, room, last: {title, at} | null}]
  async getTimetable() { return ok(await (await client()).rpc('get_timetable')) || []; },
  async saveTimetable(dow, period, subject, key, cls, room) { ok(await (await client()).rpc('save_timetable', { p_dow: dow, p_period: period, p_subject: subject || '', p_key: key || '', p_cls: cls || '', p_room: room || '' })); },
  // 풀이 기록 하나하나: 한 학습지({set_id}) 또는 한 학생({student_no})만 (1000행씩 나눠 받기)
  // 오답노트 쌍둥이 문제 푼 기록 (교사): {student_no} 또는 {problem_ids: [...]}
  async listTwinTries(filter = {}) {
    const c = await client();
    const mk = () => { let q = c.from('twin_tries').select('student_no, problem_id, twin_id, given, is_correct, seconds, created_at, review_ok, review_at');
    if (filter.student_no) q = q.eq('student_no', filter.student_no);
    if (filter.problem_ids) q = q.in('problem_id', filter.problem_ids);
    return q.order('created_at').order('id'); };
    return pageAll(mk);
  },
  // 수업 참여 기록 (교사, 042): 한 학생의 live_seen 줄들
  async listClassLog(no) {
    return ok(await (await client()).from('live_seen').select('set_id, live_at, first_at, answered, wrote, away_n, away_secs, pen, solved').eq('student_no', no).order('live_at', { ascending: false }));
  },
  // 선생님 관찰 메모 (042, 세특 근거)
  async listNotes(no) {
    return ok(await (await client()).from('teacher_notes').select('id, student_no, set_id, body, tag, ctx, author, created_at').eq('student_no', no).order('created_at', { ascending: false }));
  },
  async addNote(no, setId, body, tag = null, ctx = null) {
    return ok(await (await client()).from('teacher_notes').insert({ student_no: no, set_id: setId || null, body: body || '', tag: tag || null, ctx: ctx || null }).select().single());
  },
  // 067 리모컨 관찰 칩: 오늘(한국 날짜) 내가 남긴 기록
  async listNotesToday() {
    const d = new Date(Date.now() + 9 * 3600e3); d.setUTCHours(0, 0, 0, 0);
    const me = (await (await client()).auth.getUser()).data?.user?.email?.toLowerCase() || '';
    return ok(await (await client()).from('teacher_notes').select('id, student_no, set_id, body, tag, ctx, created_at').eq('author', me).gte('created_at', new Date(d - 9 * 3600e3).toISOString()).order('created_at', { ascending: false }));
  },
  async deleteNote(id) { ok(await (await client()).from('teacher_notes').delete().eq('id', id)); },
  // 연습 문제 푼 기록 (교사): {student_no}
  async listPracticeTries(filter = {}) {
    const c = await client();
    return pageAll(() => { let q = c.from('practice_tries').select('student_no, problem_id, given, is_correct, seconds, created_at');
      if (filter.student_no) q = q.eq('student_no', filter.student_no);
      return q.order('created_at').order('id'); });
  },
  async listResponses(filter = {}) {
    const c = await client();
    const all = [];
    for (let from = 0; ; from += 1000) {
      let q = c.from('response_view').select('*');
      if (filter.set_id) q = q.eq('set_id', filter.set_id);
      if (filter.student_no) q = q.eq('student_no', filter.student_no);
      const page = ok(await q.order('id').range(from, from + 999));
      all.push(...page);
      if (page.length < 1000) break;
    }
    return all;
  },

  // ---------- 수행평가 ----------
  // 학생: 지금 제출 받는 과제 + 내 제출 상태
  async listOpenTasks(no, name, pin) {
    return unwrap(ok(await (await client()).rpc('get_open_tasks', { p_student_no: no, p_student_name: name, p_pin: pin })));
  },
  // 학생: 제출 (files: [{kind, name, mime, blob}]) → 글과 파일 목록을 먼저 보내고 파일을 하나씩 올림. onProgress(올린 수, 전체)
  async submitTask(taskId, no, name, pin, body, files, onProgress = () => {}) {
    const c = await client();
    const meta = files.map((f) => ({ kind: f.kind, name: f.name, mime: f.mime || f.blob.type || 'application/octet-stream', size: f.blob.size }));
    const r = unwrap(ok(await c.rpc('submit_task', { p_task_id: taskId, p_student_no: no, p_student_name: name, p_pin: pin, p_body: body, p_files: meta })));
    for (let i = 0; i < files.length; i++) {
      onProgress(i, files.length);
      const data = await blobToBase64(files[i].blob);
      unwrap(ok(await c.rpc('task_add_file', { p_file_id: r.file_ids[i], p_student_no: no, p_student_name: name, p_pin: pin, p_data: data })));
    }
    onProgress(files.length, files.length);
    return r;
  },
  // 교사
  async listTasks() {
    const rows = ok(await (await client()).from('tasks').select('*, task_subs(count)').order('created_at', { ascending: false }));
    return rows.map(({ task_subs, ...t }) => ({ ...t, sub_count: task_subs?.[0]?.count || 0 }));
  },
  async saveTask(t) {
    const row = { title: t.title, subject: t.subject, guide: t.guide || '', kinds: t.kinds };
    const c = await client();
    if (t.id) return ok(await c.from('tasks').update(row).eq('id', t.id).select().single());
    return ok(await c.from('tasks').insert(row).select().single());
  },
  async deleteTask(id) { ok(await (await client()).from('tasks').delete().eq('id', id)); },
  async setTaskOpen(id, open, minutes = null) { return ok(await (await client()).rpc('set_task_open', { p_task_id: id, p_open: open, p_minutes: minutes })); },
  // 예약: [{s, e}, …] (ISO 시각)
  async setTaskWindows(id, windows) { return ok(await (await client()).rpc('set_task_windows', { p_task_id: id, p_windows: windows })); },
  // 제출 목록 (파일 내용은 빼고)
  async listTaskSubs(taskId) {
    return ok(await (await client()).from('task_subs')
      .select('id, student_no, student_name, body, version, file_count, complete, submitted_at, synced_at, drive_folder, task_files(id, kind, name, mime, size, uploaded, drive_id)')
      .eq('task_id', taskId).order('student_no'));
  },
  async deleteTaskSub(id) { ok(await (await client()).from('task_subs').delete().eq('id', id)); },
  // 파일 하나 → data: 주소 (드라이브로 옮긴 뒤면 null)
  async getTaskFile(id) {
    const f = ok(await (await client()).from('task_files').select('mime, data').eq('id', id).single());
    return f.data ? `data:${f.mime};base64,${f.data}` : null;
  },
  async newSyncKey() { return ok(await (await client()).rpc('new_sync_key')); },
  async getSyncStatus() {
    const r = ok(await (await client()).from('app_settings').select('synced_at, sync_key_hash').eq('id', 1).maybeSingle());
    return { synced_at: r?.synced_at || null, has_key: !!r?.sync_key_hash };
  },
};

// ===================== 데모 (localStorage) =====================
const KEY = 'math-quiz-demo-v7';
function load() {
  let db = null;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { /* ignore */ }
  if (!db) { db = makeDemoData(); save(db); }
  if (seedPractice(db)) save(db);
  if (!db.seriesSeeded2) {   // 058: 옛 이름(걸음 시리즈) 예시는 지우고 다시
    db.sets = db.sets.filter((x) => !String(x.id).startsWith('demo-ser'));   // 057 단원 문제집 예시 (확통 Ⅰ. 경우의 수: STEP 1 3회 · STEP 2 2회 · STEP 3 1회)
    db.seriesSeeded2 = true;
    const pool = db.problems.filter((q) => !q.twin_of && !q.practice).slice(18), at = new Date(Date.now() - 3 * 864e5).toISOString();
    const pick = (lo, hi, k) => { const xs = pool.filter((q) => (q.difficulty || 2) >= lo && (q.difficulty || 2) <= hi); return [0, 1, 2].map((j) => xs[(k + j) % xs.length].id).filter((v, i, a) => a.indexOf(v) === i); };
    [[1, 1], [1, 2], [1, 3], [2, 1], [2, 2], [3, 1]].forEach(([st, no], i) => db.sets.push({ id: `demo-ser${i + 1}`, title: `경우의 수 STEP ${st} · ${no}회`, is_open: true, mode: 'timed',
      subject: '확률과 통계', kind: '단원 문제집', series_step: st, series_unit: 'Ⅰ. 경우의 수', series_no: no, problem_ids: pick(st, st + 2, no), created_at: at }));
    save(db);
  }
  if (!db.events) {   // 072 일정 예시: 5일 뒤 확통 시험(범위 = 확통 학습지) · 16일 뒤 기타
    const d = (k) => new Date(Date.now() + 9 * 36e5 + k * 864e5).toISOString().slice(0, 10), now = new Date().toISOString();
    const st = db.sets.find((x) => (x.subject || '확률과 통계') === '확률과 통계' && /학습지|차시/.test(x.title));
    db.events = [{ id: uid(), kind: 'exam', title: '1학기 중간고사', subject: '확률과 통계', day: d(5), period: 2, note: '교과서 10~29쪽 · 계산기 없음', detail: '시험 시간 50분 · 객관식 15문항, 서술형 5문항\n컴퓨터용 사인펜 · 수정테이프를 챙겨요\n서술형은 풀이 과정을 꼭 써야 점수가 있어요', targets: [], units: ['Ⅰ. 경우의 수'], set_ids: st ? [st.id] : [], created_at: now },
      { id: uid(), kind: 'etc', title: '단원 점검 퀴즈', subject: '확률과 통계', day: d(16), period: null, note: '수업 시작 10분', targets: [], units: [], set_ids: [], created_at: now }];
    save(db);
  }
  if (!db.hintsSeeded) { for (const p of db.problems) if (!p.hints && DEMO_HINTS[p.body]) p.hints = DEMO_HINTS[p.body]; db.hintsSeeded = true; save(db); }
  return db;
}
function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 60));

// 답만 빨리 입력한 응시 (시간이 잡힌 문항이 모두 10초 이하 + 점수 70% 미만) — SQL attempt_is_fast 와 같음
function demoFastAttempts(db) {
  const by = new Map();
  for (const r of db.responses) if (!r.carried) (by.get(r.attempt_id) || by.set(r.attempt_id, []).get(r.attempt_id)).push(r);
  return new Set([...by].filter(([, xs]) => xs.some((r) => r.seconds != null) && xs.every((r) => r.seconds == null || r.seconds <= 10)
    && xs.filter((r) => r.is_correct).length < 0.7 * xs.length).map(([id]) => id));
}
// 5초 이하로 맞힌 답을 시간에 넣어도 되나 — SQL fast_ok · fast_trusted 와 같음
function demoFastOk(db) {
  const fastBy = new Map(), prob = new Map(db.problems.map((p) => [p.id, p])), att = new Map(db.attempts.map((a) => [a.id, a]));
  for (const r of db.responses) if (!r.carried && r.seconds != null && r.seconds <= 5) {
    const x = fastBy.get(r.problem_id) || { n: 0, ok: 0 }; x.n++; if (r.is_correct) x.ok++; fastBy.set(r.problem_id, x);
  }
  const work = new Set((db.work || []).filter((w) => w.attempt_id).map((w) => w.attempt_id + '|' + w.problem_id));
  return (attemptId, problemId) => {
    if (att.get(attemptId)?.in_class && !work.has(attemptId + '|' + problemId)) return false;
    if (prob.get(problemId)?.kind === 'short') return true;
    const x = fastBy.get(problemId);
    return !!x && x.n >= 5 && x.ok > 0.7 * x.n;
  };
}
// 데모: 문항마다 기준이 되는 처음 푼 기록 + 등급별 기준 시간 (SQL first_pool · grade_targets 와 같음)
// 053 심화 단계: set.challenge_stages {문제 id: 2|3}, 없으면 ★4 이상이면 3
const demoStage = (db, s, pid) => s?.challenge_stages?.[pid] || ((db.problems.find((p) => p.id === pid)?.difficulty || 2) >= 4 ? 3 : 2);
// 심화의 처음 낸 답 (SQL chal_firsts)
function demoChalFirsts(db, no = null) {
  const setOf = new Map(db.sets.map((s) => [s.id, s])), by = new Map();
  for (const t of [...(db.practiceTries || [])].filter((x) => x.src_set && (!no || x.student_no === no)).sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const s = setOf.get(t.src_set); if (!s || !(s.challenge_ids || []).includes(t.problem_id)) continue;
    const k = [t.student_no, t.problem_id, t.src_set].join('|'); let e = by.get(k);
    if (!e) { e = { student_no: t.student_no, problem_id: t.problem_id, set_id: t.src_set, stage: demoStage(db, s, t.problem_id), given: t.given, is_correct: t.is_correct, seconds: t.seconds, created_at: t.created_at, ever_ok: false, n_wrong: 0, wrongs: [] }; by.set(k, e); }
    if (t.is_correct) e.ever_ok = true; else { e.n_wrong++; e.wrongs.push(t); }
  }
  return [...by.values()];
}
// 056: 연습 처음 답 (학생 · 문제마다 처음 한 번, 심화 빼고, 연습 문제만)
function demoPracFirsts(db, no = null) {
  const prac = new Set(db.problems.filter((p) => p.practice).map((p) => p.id)), by = new Map();
  for (const t of [...(db.practiceTries || [])].filter((x) => !x.src_set && prac.has(x.problem_id) && (!no || x.student_no === no)).sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const k = t.student_no + '|' + t.problem_id; if (!by.has(k)) by.set(k, t);
  }
  return [...by.values()];
}
function demoTimePool(db) {
  const atts = new Map(db.attempts.map((a) => [a.id, a]));
  const rs = db.responses.filter((r) => !r.carried && atts.has(r.attempt_id)).map((r) => ({ ...r, a: atts.get(r.attempt_id) }))
    .sort((x, y) => x.a.created_at.localeCompare(y.a.created_at));
  const fast = demoFastAttempts(db), fastOk = demoFastOk(db);
  const first = new Map();   // 학생/문항 → 처음 푼 기록 (연습(037)도: attempt_id 없음)
  const pr = (db.practiceTries || []).map((t) => ({ ...t, attempt_id: null, practice: !t.src_set, chal: !!t.src_set, a: { student_no: t.student_no, created_at: t.created_at, set_id: t.src_set || null } }));
  rs.push(...pr); rs.sort((x, y) => x.a.created_at.localeCompare(y.a.created_at));
  for (const r of rs) { const k = r.a.student_no + '/' + r.problem_id; if (!first.has(k)) first.set(k, r); }
  const pool = [...first.values()].filter((r) => r.seconds != null && !(r.is_correct && r.seconds <= 5 && !fastOk(r.attempt_id, r.problem_id)) && !fast.has(r.attempt_id));
  const stats = new Map();
  for (const r of pool) { const x = stats.get(r.problem_id) || { n_all: 0, ts: [] }; x.n_all++; if (r.is_correct) x.ts.push(r.seconds); stats.set(r.problem_id, x); }
  for (const x of stats.values()) {
    x.ts.sort((a, b) => a - b);
    x.targets = GRADE_CUTS.map((c) => { const k = Math.max(1, Math.ceil(c * x.n_all)); return k <= x.ts.length ? x.ts[k - 1] : null; });
  }
  // 예상 시간과 섞기 (SQL blend_targets)
  const prob = new Map(db.problems.map((p) => [p.id, p]));
  const blended = (pid) => { const p = prob.get(pid), x = stats.get(pid); return blendTargets(timeEst(p?.difficulty || 2, p?.time_factor), x?.targets, x?.n_all || 0); };
  return { first, fast, fastOk, pool, stats, blended };
}
// 데모: 이번 주 속도 순위 (SQL speed_board_at · speed_ranks 와 같음)
function demoWeekStart() {
  const k = new Date(Date.now() + 9 * 3600e3), dow = (k.getUTCDay() + 6) % 7;   // 월요일 = 0
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - dow) - 9 * 3600e3).toISOString();
}
function demoSpeedRanks(db) {
  const until = demoWeekStart(), from = new Date(new Date(until) - 14 * 864e5).toISOString();
  const atts = new Map(db.attempts.map((a) => [a.id, a])), prob = new Map(db.problems.map((p) => [p.id, p]));
  const fast = demoFastAttempts(db), fastOk = demoFastOk(db);
  const rs = [...db.responses.filter((r) => !r.carried && atts.has(r.attempt_id)).map((r) => ({ ...r, no: atts.get(r.attempt_id).student_no, at: atts.get(r.attempt_id).created_at })),
    ...(db.practiceTries || []).map((t) => ({ ...t, attempt_id: null, no: t.student_no, at: t.created_at }))].filter((r) => r.at < until).sort((x, y) => x.at.localeCompare(y.at));
  const first = new Map();
  for (const r of rs) { const k = r.no + '/' + r.problem_id; if (!first.has(k)) first.set(k, r); }
  const by = new Map();
  for (const r of first.values()) {
    const p = prob.get(r.problem_id);
    if (!p || !r.is_correct || r.seconds == null || !/^\d{5}$/.test(r.no) || (r.seconds <= 5 && !fastOk(r.attempt_id, r.problem_id)) || fast.has(r.attempt_id)) continue;
    const t1 = blendTargets(timeEst(p.difficulty || 2, p.time_factor))[0];
    (by.get(r.no) || by.set(r.no, []).get(r.no)).push({ at: r.at, ratio: Math.min(r.seconds / Math.max(t1, 1), 3) });
  }
  const list = [];
  for (const [no, xs] of by) {
    xs.sort((a, b) => b.at.localeCompare(a.at));
    const win = xs.filter((x) => x.at >= from), recent = win.slice(0, 20);   // 최근 2주 중 최근 20개
    if (win.length >= 10) list.push({ no, cls: no.slice(0, 3), grade: no[0], idx: recent.reduce((a, x) => a + x.ratio, 0) / recent.length });
  }
  const rank = (x, key) => 1 + list.filter((y) => y[key] === x[key] && y.idx < x.idx).length;
  for (const x of list) { x.cls_rank = rank(x, 'cls'); x.grade_rank = rank(x, 'grade'); }
  // 068: 수업반에 든 학생은 수업반 안에서 등수(데모는 과목 나누지 않고 같은 빠르기로), 수업반이 없으면 학번 반
  const groups = db.groups || [], inG = new Set(groups.flatMap((g) => g.members));
  const out = list.filter((x) => !inG.has(x.no)).map((x) => ({ ...x, cls_rank: 1 + list.filter((y) => !inG.has(y.no) && y.cls === x.cls && y.idx < x.idx).length, gid: null }));
  for (const g of groups) {
    const mem = list.filter((x) => g.members.includes(x.no));
    for (const x of mem) out.push({ ...x, cls: g.name, gid: g.id, cls_rank: 1 + mem.filter((y) => y.idx < x.idx).length });
  }
  return { week: until, list: out };
}
// 데모: response_view 와 같은 모양의 풀이 기록
function demoRows(db) {
  const att = new Map(db.attempts.map((a) => [a.id, a]));
  const fast = demoFastAttempts(db), fastOk = demoFastOk(db);
  const prob = new Map(db.problems.map((p) => [p.id, p]));
  return db.responses.filter((r) => att.has(r.attempt_id) && prob.has(r.problem_id)).map((r) => {
    const a = att.get(r.attempt_id);
    return { id: r.id, attempt_id: a.id, set_id: a.set_id, student_no: a.student_no, student_name: a.student_name, created_at: a.created_at, problem_id: r.problem_id, category: prob.get(r.problem_id).category, given: r.given, is_correct: r.is_correct, seconds: r.seconds ?? null, difficulty: prob.get(r.problem_id).difficulty || 2, carried: !!r.carried, hint_n: r.hint_n ?? null,
      time_ok: r.seconds != null && (r.seconds > 5 || (r.is_correct && fastOk(a.id, r.problem_id))) && !fast.has(r.attempt_id) };
  });
}

const demoInWin = (t) => (t.windows || []).filter((w) => new Date(w.s) <= new Date() && new Date(w.e) > new Date());
const demoTaskOpen = (t) => (!!t.is_open && (!t.open_until || new Date(t.open_until) > new Date())) || demoInWin(t).length > 0;
const demoTaskEnd = (t) => {   // 지금 열린 것이 닫히는 때 (null = 닫을 때까지)
  if (t.is_open && !t.open_until) return null;
  const xs = [...(t.is_open && new Date(t.open_until) > new Date() ? [t.open_until] : []), ...demoInWin(t).map((w) => w.e)];
  return xs.length ? new Date(Math.max(...xs.map((x) => +new Date(x)))).toISOString() : null;
};
// 데모: 그 학생이 이 문제를 한 번이라도 틀렸는지 — SQL twin_eligible(028) 과 같음
function demoTwinEligible(db, no, problemId) {
  const ids = new Set(db.attempts.filter((x) => x.student_no === no).map((a) => a.id));
  return db.responses.some((r) => ids.has(r.attempt_id) && r.problem_id === problemId && !r.is_correct);
}
const demoReviewFrom = (t) => (t && t.is_correct === false ? new Date((kstDay(t.created_at) + RETRY_DAYS) * 864e5).toISOString().slice(0, 10) : null);
// 데모 수업 자료: 처음엔 그림 3장짜리 예시 하나 (첫 확통 문제지에 연결)
function demoDeckSeed(db) {
  if (db.decks) { if (!db.exSeeded) { demoExSeed(db); save(db); } return; }
  const slide = (t, l1, l2) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#fff"/><text x="120" y="190" font-size="76" font-weight="700" fill="#3a2f25" font-family="sans-serif">${t}</text><rect x="120" y="225" width="200" height="10" fill="#b9895a"/><text x="120" y="400" font-size="52" fill="#222" font-family="serif">${l1}</text><text x="120" y="520" font-size="52" fill="#222" font-family="serif">${l2}</text></svg>`);
  const set = db.sets.find((x) => (x.subject || '').includes('확률')) || db.sets[0];
  db.decks = [{ id: 'deck-demo-1', title: '예시 · 중복조합 수업', set_id: set?.id || null, code: null, code_until: null, created_at: new Date().toISOString(),
    pages: [slide('오늘 배울 것', '1. 중복조합의 뜻', '2. 중복조합의 수 구하기'), slide('중복조합', '서로 다른 n개에서 중복을 허락하여', 'r개를 택하는 조합 → nHr = n+r−1Cr'), slide('같이 풀어 봐요', '학생 태블릿에서 문제를 풀어요', '선생님이 [수업 시작]을 누르면 열려요')] }];
  demoExSeed(db);
  save(db);
}
// 데모 예제 (049): 예시 자료 2장 다음에 '예제 1' 자리 표시 장 + 연결 문제지에 예제 하나
function demoExSeed(db) {
  if (db.exSeeded) return;
  db.exSeeded = true;
  const d = (db.decks || []).find((x) => x.id === 'deck-demo-1'); if (!d) return;
  const set = db.sets.find((x) => x.id === d.set_id); if (!set) return;
  const p = db.problems.find((x) => !x.twin_of && !x.practice && !set.problem_ids.includes(x.id) && x.category === '중복조합')
    || db.problems.find((x) => !x.twin_of && !set.problem_ids.includes(x.id));
  if (!p) return;
  set.example_ids = [p.id];
  d.pages.splice(2, 0, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#fff"/><text x="120" y="190" font-size="76" font-weight="700" fill="#3a2f25" font-family="sans-serif">예제 1</text></svg>'));
  d.ex_marks = { 1: { p: 2, ph: true, h: 2 } };
}
const demoCodeOk = (db, code) => !!(db.presentCode && db.presentCode.code === String(code || '').trim() && new Date(db.presentCode.until) > new Date());
// 설명 중 (048): 수업 중이고 설명 시작이 이번 수업 시작보다 나중
const demoExplaining = (s) => !!s.live_on && !!s.explain_at && !!s.live_at && s.explain_at > s.live_at;
// 051 풀이 단계 (SQL solve_phase와 같게): wait · solve · closing · closed
function demoPhase(s) {
  if (!s.live_on) return null;
  if (!s.solve_at || !s.live_at || s.solve_at < s.live_at) return 'wait';
  if (!s.solve_end_at || s.solve_end_at < s.solve_at) return 'solve';
  return Date.parse(s.solve_end_at) > Date.now() ? 'closing' : 'closed';
}
const demoEndIn = (s) => (demoPhase(s) === 'closing' ? Math.round(Math.max(0, Date.parse(s.solve_end_at) - Date.now()) / 100) / 10 : null);
function demoSolveAct(s, act) {
  if (!s) throw new Error('문제지를 찾을 수 없어요.');
  if (!s.live_on) throw new Error('수업 중일 때만 할 수 있어요.');
  const ph = demoPhase(s), now = Date.now(), iso = (t) => new Date(t).toISOString();
  if (act === 'start') Object.assign(s, { solve_at: iso(Math.max(now, Date.parse(s.live_at) + 1)), solve_end_at: null, explain_at: null, focus_pid: null, focus_reveal: false });
  else if (act === 'end' && (ph === 'solve' || ph === 'closing')) s.solve_end_at = iso(ph === 'closing' ? now : now + 10000);
  else if (act === 'now' && (ph === 'solve' || ph === 'closing')) s.solve_end_at = iso(now);
  else if (act === 'cancel' && ph === 'closing') s.solve_end_at = null;
  return { phase: demoPhase(s), end_in: demoEndIn(s) };
}
// 062: 수업 자료(PDF)가 없는 문제지도 발표 화면에서 바로 고름(학습지 · 실전 점검, 단원 문제집 · 보충 빼고) → 슬라이드 없는 자료처럼
const demoSetDecks = (db) => db.sets.filter((s) => !s.series_step && kindOf(s) !== '보충' && !(db.decks || []).some((d) => d.id === s.id || d.set_id === s.id))
  .map((s) => ({ id: s.id, title: s.title.slice(0, 80), pages: [], set_id: s.id, ex_marks: {}, created_at: s.created_at || '2026-01-01T00:00:00Z', noslides: true, last_shown_at: (db.setShown || {})[s.id] || null }));
const demoDeckByCode = (db, code, deck) => (demoCodeOk(db, code) ? ((db.decks || []).find((d) => d.id === deck) || demoSetDecks(db).find((d) => d.id === deck)) : null);
const demoApi = {
  async listOpenSets() {
    const db = load();
    return delay(db.sets.filter((s) => s.is_open).sort((a, b) => (b.live_on ? 1 : 0) - (a.live_on ? 1 : 0))
      .map((s) => ({ id: s.id, title: s.title, problem_count: s.problem_ids.length, mode: s.mode || 'all', subject: s.subject || '확률과 통계', kind: kindOf(s), live_on: !!s.live_on, live_at: s.live_at || null, challenge_count: (s.challenge_ids || []).length,
        series_step: s.series_step || null, series_unit: s.series_unit || null, series_no: s.series_no ?? null })));
  },
  async getSetProblems(setId) {
    const db = load();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (demoPhase(s) === 'wait') return delay([]);   // 051: 풀이 시작 전엔 문제를 주지 않음
    return delay(s.problem_ids.map((pid, i) => {
      const p = db.problems.find((x) => x.id === pid);
      return { id: p.id, position: i + 1, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, label: p.label || null, hints: p.hints || null,
        difficulty: s.series_step ? (p.difficulty || 2) : null };   // 060
    }));
  },
  async getConcepts(cats) {   // 059 개념 카드
    const want = new Set(cats);
    return delay(Object.entries(DEMO_CONCEPTS).filter(([k]) => want.has(k)).map(([category, body]) => ({ category, body })));
  },
  async studentConsent(no, name, pin, ver = null) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); const st = db.students[String(no).trim()];
    if (st && ver) { st.consent_ver = Math.max(st.consent_ver || 0, ver); st.consent_at = new Date().toISOString(); save(db); }
    return delay({ ver: st?.consent_ver || 0 });
  },
  async checkStudent(no, name, pin, create = false) {
    const db = load();
    db.students ||= {};
    no = String(no).trim(); name = String(name).trim();
    if (!no || !name) throw new Error('학번과 이름을 입력하세요.');
    if (!/^[0-9]{4}$/.test(pin || '')) throw new Error('비밀번호는 숫자 4자리입니다.');
    const st = db.students[no];
    // 등록된 학생이면 이름도 맞아야 함(띄어쓰기 무시) — SQL check_student 와 같음
    if (st && st.name.replace(/\s/g, '') !== name.replace(/\s/g, '')) throw new Error('학번과 이름이 등록된 정보와 맞지 않아요. 학번과 이름을 다시 확인하세요.');
    if (!st || st.pin == null) {
      // 데모: 교사가 한 번도 정하지 않았으면(signup_until 없음) 가입 열림으로 봄
      const open = db.signup_until === undefined || (db.signup_until && new Date(db.signup_until) > new Date());
      if (!st && !open) throw new Error('지금은 새로 가입할 수 없어요. 처음 왔다면 선생님께 말씀하세요. (학번을 잘못 넣지 않았는지도 확인하세요)');
      if (!create) return delay({ status: 'new' });
      const why = easyPinReason(pin, no);
      if (why) throw new Error(why);
      db.students[no] = { name, pin, created_at: st?.created_at || new Date().toISOString() }; save(db);
      return delay({ status: 'ok' });
    }
    if (st.pin !== pin) throw new Error('비밀번호가 맞지 않습니다.');
    return delay({ status: 'ok' });  // 이름은 등록된 것 유지
  },
  async getReview(setId, no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load();
    no = String(no).trim();
    const mine = db.attempts.filter((a) => a.set_id === setId && a.student_no === no).sort((x, y) => y.created_at.localeCompare(x.created_at));
    if (!mine.length) throw new Error('먼저 문제를 풀고 제출해야 해설을 볼 수 있어요.');
    const a = mine[0];
    const prob = new Map(db.problems.map((p) => [p.id, p]));
    const set = db.sets.find((x) => x.id === setId);
    const pos = new Map((set?.problem_ids || []).map((id, i) => [id, i]));
    const results = db.responses.filter((r) => r.attempt_id === a.id && prob.has(r.problem_id))
      .sort((x, y) => (pos.get(x.problem_id) ?? 9999) - (pos.get(y.problem_id) ?? 9999))
      .map((r) => { const p = prob.get(r.problem_id); return { problem_id: p.id, label: p.label || null, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, given: r.given, answer: p.answer, explanation: p.explanation, is_correct: r.is_correct, seconds: r.seconds ?? null, understood: db.feedback?.[no + '|' + p.id]?.understood ?? null, work: (db.work || []).find((w) => w.attempt_id === a.id && w.problem_id === p.id)?.data ?? null }; });
    return delay({ score: a.score, total: a.total, created_at: a.created_at, tries: mine.length, results });
  },
  async getMyRecord(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load();
    no = String(no).trim();
    const setTitle = new Map(db.sets.map((s) => [s.id, s.title]));
    const prob = new Map(db.problems.map((p) => [p.id, p]));
    const mine = db.attempts.filter((a) => a.student_no === no && setTitle.has(a.set_id)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const latest = new Map();
    for (const a of mine) if (!latest.has(a.set_id)) latest.set(a.set_id, a);
    const items = [];
    for (const a of latest.values()) {
      for (const r of db.responses.filter((x) => x.attempt_id === a.id && prob.has(x.problem_id))) {
        const p = prob.get(r.problem_id);
        const pos = (db.sets.find((x) => x.id === a.set_id)?.problem_ids || []).indexOf(r.problem_id);
        const base = { set_title: setTitle.get(a.set_id), created_at: a.created_at, stage: 1, category: p.category, is_correct: r.is_correct, kind: p.kind, difficulty: p.difficulty || 2, label: p.label || null, pos: pos < 0 ? null : pos };
        const tw = r.is_correct ? null : (db.twinTries || []).find((t) => t.student_no === no && t.problem_id === p.id);
        items.push(r.is_correct ? base : { ...base, problem_id: p.id, has_twin: db.problems.some((t) => t.twin_of === p.id), twin_ok: tw ? tw.is_correct : null, body: p.body, choices: p.choices, image_url: p.image_url || null, given: r.given, answer: p.answer, explanation: p.explanation });
      }
    }
    for (const c of demoChalFirsts(db, no)) {   // 053: 심화 처음 답
      const p = prob.get(c.problem_id); if (!p || !setTitle.has(c.set_id)) continue;
      const base = { set_title: setTitle.get(c.set_id), created_at: c.created_at, stage: c.stage, category: p.category, is_correct: c.is_correct, kind: p.kind, difficulty: p.difficulty || 2, label: p.label || null, pos: null };
      items.push(c.is_correct ? base : { ...base, problem_id: p.id, has_twin: db.problems.some((t) => t.twin_of === p.id), twin_ok: null, body: p.body, choices: p.choices, image_url: p.image_url || null, given: c.given, answer: p.answer, explanation: p.explanation });
    }
    for (const f of demoPracFirsts(db, no)) {   // 056: 유형별 연습 처음 답 (stage 4)
      const p = prob.get(f.problem_id);
      items.push({ set_title: '유형별 연습', created_at: f.created_at, stage: 4, category: p.category, is_correct: f.is_correct, kind: p.kind, difficulty: p.difficulty || 2, label: p.label || null, pos: null });
    }
    items.sort((x, y) => y.created_at.localeCompare(x.created_at) || x.stage - y.stage);
    // 054: 낸 문제지의 심화 중 아직 안 푼 문제 (성취도에서 0)
    const tried = new Set(demoChalFirsts(db, no).map((c) => c.problem_id + '|' + c.set_id)), untried = [];
    for (const a of latest.values()) {
      const st = db.sets.find((x) => x.id === a.set_id);
      for (const pid of st?.challenge_ids || []) { const p = prob.get(pid); if (p && !tried.has(pid + '|' + a.set_id)) untried.push({ set_title: st.title, created_at: a.created_at, stage: demoStage(db, st, pid), category: p.category, difficulty: p.difficulty || 2 }); }
    }
    return delay({ attempts: mine.map((a) => ({ set_id: a.set_id, set_title: setTitle.get(a.set_id), created_at: a.created_at, score: a.score, total: a.total })), items, untried });
  },
  async getTwin(no, name, pin, problemId) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const t = db.problems.find((x) => x.twin_of === problemId);
    if (!t) throw new Error('이 문제는 아직 비슷한 문제가 없어요.');
    const q = { id: t.id, kind: t.kind, body: t.body, choices: t.choices, image_url: t.image_url || null, label: t.label || null };
    const tr = (db.twinTries || []).find((x) => x.student_no === no && x.problem_id === problemId);
    if (tr) return delay({ status: 'done', given: tr.given, is_correct: tr.is_correct, twin: { ...q, answer: t.answer, explanation: t.explanation } });
    if (!demoTwinEligible(db, no, problemId)) throw new Error('틀린 문제만 비슷한 문제를 풀 수 있어요.');
    return delay({ status: 'new', twin: q });
  },
  async submitTwin(no, name, pin, problemId, given, seconds) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const t = db.problems.find((x) => x.twin_of === problemId);
    if (!t) throw new Error('이 문제는 아직 비슷한 문제가 없어요.');
    db.twinTries ||= [];
    if (db.twinTries.some((x) => x.student_no === no && x.problem_id === problemId)) throw new Error('비슷한 문제는 한 번만 풀 수 있어요.');
    if (!demoTwinEligible(db, no, problemId)) throw new Error('틀린 문제만 비슷한 문제를 풀 수 있어요.');
    given = String(given ?? '').slice(0, 100);
    const ok = answersMatch(given, t.answer);
    db.twinTries.push({ student_no: no, problem_id: problemId, twin_id: t.id, given, is_correct: ok, seconds: Math.min(3600, Math.max(0, seconds | 0)), created_at: new Date().toISOString() });
    save(db);
    return delay({ is_correct: ok, given, answer: t.answer, explanation: t.explanation });
  },
  async getWrongNote(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const setOf = new Map(db.sets.map((s) => [s.id, s])), prob = new Map(db.problems.map((p) => [p.id, p]));
    const mine = db.attempts.filter((a) => a.student_no === no && setOf.has(a.set_id)).sort((x, y) => y.created_at.localeCompare(x.created_at));
    const latestIds = new Set(); const seenSet = new Set();
    for (const a of mine) if (!seenSet.has(a.set_id)) { seenSet.add(a.set_id); latestIds.add(a.id); }
    const fixedNot = new Set(db.responses.filter((r) => latestIds.has(r.attempt_id) && !r.is_correct).map((r) => r.problem_id));
    const inLatest = new Set(db.responses.filter((r) => latestIds.has(r.attempt_id)).map((r) => r.problem_id));
    const by = new Map();
    for (const a of mine) for (const r of db.responses.filter((x) => x.attempt_id === a.id && !x.is_correct && prob.has(x.problem_id))) {
      const e = by.get(r.problem_id); if (e) { e.n_wrong++; continue; }
      by.set(r.problem_id, { a, r, n_wrong: 1 });
    }
    const items = [...by.values()].map(({ a, r, n_wrong }) => {
      const p = prob.get(r.problem_id), pos = setOf.get(a.set_id).problem_ids.indexOf(p.id);
      const t = (db.twinTries || []).find((x) => x.student_no === no && x.problem_id === p.id);
      return { problem_id: p.id, set_title: setOf.get(a.set_id).title, label: p.label || null, pos: pos < 0 ? null : pos, category: p.category, kind: p.kind, difficulty: p.difficulty || 2,
        body: p.body, choices: p.choices, image_url: p.image_url || null, given: r.given, answer: p.answer, explanation: p.explanation,
        wrong_at: a.created_at, n_wrong, fixed: inLatest.has(p.id) && !fixedNot.has(p.id),
        has_twin: db.problems.some((x) => x.twin_of === p.id), twin_ok: t ? t.is_correct : null, twin_given: t?.given ?? null, twin_at: t?.created_at ?? null,
        review_ok: t?.review_ok ?? null, review_given: t?.review_given ?? null, review_from: demoReviewFrom(t) };
    });
    for (const c of demoChalFirsts(db, no).filter((x) => !x.is_correct)) {   // 053: 심화를 처음에 틀린 문제
      const p = prob.get(c.problem_id); if (!p || !setOf.has(c.set_id) || by.has(p.id)) continue;
      const w = c.wrongs[c.wrongs.length - 1];
      items.push({ problem_id: p.id, set_title: setOf.get(c.set_id).title, label: p.label || null, pos: null, stage: c.stage, category: p.category, kind: p.kind, difficulty: p.difficulty || 2,
        body: p.body, choices: p.choices, image_url: p.image_url || null, given: w.given, answer: p.answer, explanation: p.explanation,
        wrong_at: w.created_at, n_wrong: c.n_wrong, fixed: c.ever_ok, has_twin: false, twin_ok: null, twin_given: null, twin_at: null, review_ok: null, review_given: null, review_from: null });
    }
    items.sort((x, y) => y.wrong_at.localeCompare(x.wrong_at));
    return delay({ items });
  },
  async submitReview(no, name, pin, problemId, given, seconds) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const t = (db.twinTries || []).find((x) => x.student_no === no && x.problem_id === problemId);
    if (!t || t.is_correct) throw new Error('비슷한 문제를 틀린 문제만 복습할 수 있어요.');
    if (t.review_ok != null) throw new Error('복습은 한 번만 할 수 있어요.');
    const from = demoReviewFrom(t);
    if (new Date(kstDay(Date.now()) * 864e5).toISOString().slice(0, 10) < from) throw new Error(`복습은 ${Number(from.slice(5, 7))}/${Number(from.slice(8))}부터 할 수 있어요.`);
    const p = db.problems.find((x) => x.id === problemId);
    given = String(given ?? '').slice(0, 100);
    Object.assign(t, { review_given: given, review_ok: answersMatch(given, p.answer), review_seconds: Math.min(3600, Math.max(0, seconds | 0)), review_at: new Date().toISOString() });
    save(db);
    return delay({ is_correct: t.review_ok, given, answer: p.answer, explanation: p.explanation });
  },
  async getPracticeList(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const mine = (db.practiceTries || []).filter((t) => t.student_no === no && !t.src_set).sort((a, b) => a.created_at.localeCompare(b.created_at));
    return delay(db.problems.filter((p) => p.practice && !p.twin_of)
      .sort((a, b) => a.category.localeCompare(b.category, 'ko') || (a.difficulty || 2) - (b.difficulty || 2) || a.created_at.localeCompare(b.created_at))
      .map((p) => { const ts = mine.filter((t) => t.problem_id === p.id); const last = ts[ts.length - 1];
        return [p.id, p.subject || '확률과 통계', p.category, p.difficulty || 2, ts.length, last ? last.is_correct : null, ts.some((t) => t.is_correct), last?.created_at || null,
          null, ts[0] ? ts[0].is_correct : null, ts[0] ? ts[0].seconds : null, p.time_factor ?? null]; }));
  },
  async getPracticeProblem(no, name, pin, problemId) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const p = load().problems.find((x) => x.id === problemId && x.practice && !x.twin_of);
    if (!p) throw new Error('지금은 풀 수 없는 연습 문제예요.');
    return delay({ id: p.id, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, label: p.label || null, category: p.category, difficulty: p.difficulty || 2, subject: p.subject || '확률과 통계' });
  },
  async submitPractice(no, name, pin, problemId, given, seconds) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const p = db.problems.find((x) => x.id === problemId && x.practice && !x.twin_of);
    if (!p) throw new Error('지금은 풀 수 없는 연습 문제예요.');
    given = String(given ?? '').slice(0, 100);
    if (!given.trim()) throw new Error('답을 입력해 주세요.');
    const ok = answersMatch(given, p.answer);
    (db.practiceTries ||= []).push({ student_no: no, problem_id: p.id, given, is_correct: ok, seconds: Math.min(3600, Math.max(0, seconds | 0)), created_at: new Date().toISOString() });
    save(db);
    return delay({ is_correct: ok, given, answer: p.answer, explanation: p.explanation });
  },
  async listPracticeTries(filter = {}) {
    const db = load();
    return delay((db.practiceTries || []).filter((x) => !filter.student_no || x.student_no === filter.student_no));
  },
  async getChallenges(setId, no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (!db.attempts.some((a) => a.set_id === setId && a.student_no === no)) throw new Error('문제지를 먼저 풀어서 내면 심화 문제에 도전할 수 있어요.');
    return delay((s.challenge_ids || []).map((pid) => db.problems.find((p) => p.id === pid)).filter(Boolean).map((p) => {
      const ts = (db.practiceTries || []).filter((t) => t.student_no === no && t.problem_id === p.id && t.src_set === setId);
      return { id: p.id, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, difficulty: p.difficulty || 2, hints: p.hints || null,
        stage: demoStage(db, s, p.id), n: ts.length, last_ok: ts.length ? ts[ts.length - 1].is_correct : null, ever_ok: ts.some((t) => t.is_correct), first_ok: ts.length ? ts[0].is_correct : null };
    }).sort((a, b) => a.stage - b.stage));
  },
  async submitChallenge(setId, problemId, no, name, pin, given, seconds) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    const p = s && (s.challenge_ids || []).includes(problemId) && db.problems.find((x) => x.id === problemId);
    if (!p) throw new Error('지금은 풀 수 없는 심화 문제예요.');
    if (!db.attempts.some((a) => a.set_id === setId && a.student_no === no)) throw new Error('문제지를 먼저 풀어서 내면 심화 문제에 도전할 수 있어요.');
    given = String(given ?? '').slice(0, 100);
    if (!given.trim()) throw new Error('답을 입력해 주세요.');
    const ok = answersMatch(given, p.answer);
    (db.practiceTries ||= []).push({ student_no: no, problem_id: p.id, given, is_correct: ok, seconds: Math.min(3600, Math.max(0, seconds | 0)), created_at: new Date().toISOString(), src_set: setId });
    save(db);
    return delay({ is_correct: ok, given, answer: p.answer, explanation: p.explanation });
  },
  async listChallengeTries(setId) {
    const db = load();
    return delay((db.practiceTries || []).filter((x) => x.src_set === setId).map((x) => ({ student_no: x.student_no, problem_id: x.problem_id, is_correct: x.is_correct, created_at: x.created_at })));
  },
  async getMyClassLog(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    return delay((db.liveSeen || []).filter((x) => x.student_no === no).sort((a, b) => b.live_at.localeCompare(a.live_at)).slice(0, 30).map((x) => {
      const st = db.sets.find((y) => y.id === x.set_id);
      return [st?.title || '', x.live_at, x.first_at, x.answered || 0, x.wrote || 0, x.away_n || 0, x.pen ?? null, st?.problem_ids.length || 0, x.solved ?? null];
    }));
  },
  async listClassLog(no) {
    const db = load();
    return delay((db.liveSeen || []).filter((x) => x.student_no === no).sort((a, b) => b.live_at.localeCompare(a.live_at))
      .map((x) => ({ set_id: x.set_id, live_at: x.live_at, first_at: x.first_at, answered: x.answered || 0, wrote: x.wrote || 0, away_n: x.away_n || 0, away_secs: x.away_secs || 0, pen: x.pen ?? null, solved: x.solved ?? null })));
  },
  async listNotes(no) {
    const db = load();
    return delay((db.notes || []).filter((x) => x.student_no === no).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  },
  async addNote(no, setId, body, tag = null, ctx = null) {
    const db = load(); db.notes ||= [];
    const n = { id: Date.now() + Math.random(), student_no: no, set_id: setId || null, body: String(body || '').slice(0, 500), tag: tag || null, ctx: ctx || null, author: 'demo@teacher', created_at: new Date().toISOString() };
    db.notes.push(n); save(db); return delay(n);
  },
  async listNotesToday() {
    const day = kstDay(Date.now());
    return delay((load().notes || []).filter((x) => kstDay(x.created_at) === day).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  },
  async deleteNote(id) { const db = load(); db.notes = (db.notes || []).filter((x) => x.id !== id); save(db); return delay(); },
  async listTwinTries(filter = {}) {
    const db = load();
    return delay((db.twinTries || []).filter((x) => (!filter.student_no || x.student_no === filter.student_no) && (!filter.problem_ids || filter.problem_ids.includes(x.problem_id))));
  },
  async getMySteps(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const fast = demoFastAttempts(db), fastOk = demoFastOk(db), out = [];
    for (const a of db.attempts.filter((x) => x.student_no === no)) {
      const rs = db.responses.filter((r) => r.attempt_id === a.id && !r.carried && String(r.given ?? '') !== ''
        && (r.seconds == null || r.seconds > 5 || (r.is_correct && fastOk(a.id, r.problem_id))));
      const f = fast.has(a.id);
      out.push([a.created_at, f ? 0 : rs.length, f ? 0 : rs.filter((r) => r.is_correct).length, !f]);
    }
    for (const t of (db.twinTries || []).filter((x) => x.student_no === no)) {
      out.push([t.created_at, t.given ? 1 : 0, t.given && t.is_correct ? 1 : 0, false]);
      if (t.review_at) out.push([t.review_at, t.review_given ? 1 : 0, t.review_given && t.review_ok ? 1 : 0, false]);
    }
    for (const t of (db.practiceTries || []).filter((x) => x.student_no === no)) {
      const c = !!t.given && (t.seconds == null || t.seconds > 5 || (t.is_correct && fastOk(null, t.problem_id)));
      out.push([t.created_at, c ? 1 : 0, c && t.is_correct ? 1 : 0, false]);
    }
    // 053: 심화 단계를 다 풀면 +5
    const cf = demoChalFirsts(db, no), stg = new Map();
    for (const c of cf) { const k = c.set_id + '|' + c.stage; const e = stg.get(k) || { n: 0, at: '' }; e.n++; if (c.created_at > e.at) e.at = c.created_at; stg.set(k, e); }
    for (const [k, e] of stg) {
      const [sid, st] = k.split('|'), s = db.sets.find((x) => x.id === sid);
      if (s && (s.challenge_ids || []).filter((pid) => demoStage(db, s, pid) === Number(st)).length === e.n) out.push([e.at, 0, 0, true]);
    }
    return delay(out.sort((x, y) => x[0].localeCompare(y[0])));
  },
  async getTimeStats(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const db = load(); no = String(no).trim();
    const setOf = new Map(db.sets.map((s) => [s.id, s])), prob = new Map(db.problems.map((p) => [p.id, p]));
    const { first, fast, fastOk, stats, blended } = demoTimePool(db);
    const out = [];
    for (const r of first.values()) {
      if (r.a.student_no !== no || r.seconds == null || !prob.has(r.problem_id)) continue;
      const p = prob.get(r.problem_id), st = setOf.get(r.a.set_id), x = stats.get(r.problem_id) || { n_all: 0, ts: [] }, t = blended(r.problem_id);
      out.push({ problem_id: r.problem_id, set_id: r.a.set_id, set_title: st?.title || (r.practice ? '연습' : ''), src: r.practice ? 'practice' : r.chal ? 'chal' : undefined, stage: r.chal ? demoStage(db, st, r.problem_id) : undefined, label: p.label || null, category: p.category, difficulty: p.difficulty || 2,
        at: r.a.created_at, position: st ? (r.chal ? 100 + (st.challenge_ids || []).indexOf(r.problem_id) : st.problem_ids.indexOf(r.problem_id)) : null, my_sec: r.seconds, my_ok: r.is_correct, fast: fast.has(r.attempt_id), guess: r.is_correct && r.seconds <= 5 && !fastOk(r.attempt_id, r.problem_id),
        n: x.ts.length, n_all: x.n_all, avg_sec: x.ts.length ? Math.round(x.ts.reduce((a, b) => a + b, 0) / x.ts.length) : null,
        est: false, top_sec: t[0], targets: t });
    }
    return delay(out.sort((x, y) => y.at.localeCompare(x.at) || (x.position ?? 0) - (y.position ?? 0)));
  },
  async getSpeedRank(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('아직 등록되지 않은 학생입니다.');
    const { week, list } = demoSpeedRanks(load()), mine = list.filter((x) => x.no === String(no).trim());
    const best = mine.length ? Math.min(...mine.map((x) => x.cls_rank)) : null;
    return delay({ week, cls_rank: best && best <= 3 ? best : null, grade_top: mine.some((x) => x.grade_rank === 1) });
  },
  async listClassGroups() { return delay(structuredClone(load().groups || [])); },
  async getTimetable() {
    const db = load(), sets = new Map((db.sets || []).map((x) => [x.id, x]));
    const last = (key, subj) => {
      const g = key.startsWith('g:') ? new Set((db.groups || []).find((x) => x.id === key.slice(2))?.members || []) : null;
      const hit = (no) => (g ? g.has(no) : /^\d{3}$/.test(key) && no.startsWith(key));
      const a = (db.attempts || []).filter((x) => x.in_class && (sets.get(x.set_id)?.subject || '확률과 통계') === subj && hit(x.student_no))
        .sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
      return a ? { title: sets.get(a.set_id).title, at: a.created_at } : null;
    };
    return delay((db.timetable || []).map((t) => ({ ...t, last: last(t.cls_key, t.subject) })).sort((x, y) => x.dow - y.dow || x.period - y.period));
  },
  async saveTimetable(dow, period, subject, key, cls, room) {
    const db = load(); db.timetable = (db.timetable || []).filter((t) => !(t.dow === dow && t.period === period));
    subject = String(subject || '').trim().slice(0, 20); cls = String(cls || '').trim().slice(0, 20);
    if (subject) {
      if (!cls) throw new Error('반을 골라 주세요.');
      db.timetable.push({ dow, period, subject, cls_key: String(key || '').slice(0, 40), cls, room: String(room || '').trim().slice(0, 20) });
    }
    save(db); return delay(null);
  },
  async saveClassGroup(id, subject, name, members) {
    const db = load(); db.groups ||= [];
    subject = String(subject || '').trim().slice(0, 20); name = String(name || '').trim().slice(0, 20);
    if (!subject || !name) throw new Error('과목과 반 이름을 넣어 주세요.');
    const nos = [...new Set((members || []).map((x) => String(x).trim().slice(0, 20)).filter(Boolean))];
    let g = id && db.groups.find((x) => x.id === id);
    if (!g) { g = { id: 'demo-g' + Date.now(), created_at: new Date().toISOString() }; db.groups.push(g); }
    Object.assign(g, { subject, name, members: nos });
    for (const o of db.groups) if (o !== g && o.subject === subject) o.members = o.members.filter((x) => !nos.includes(x));
    save(db); return delay(g.id);
  },
  async deleteClassGroup(id) { const db = load(); db.groups = (db.groups || []).filter((x) => x.id !== id); save(db); return delay(); },
  async listEvents() {
    const from = new Date(Date.now() - 30 * 864e5 + 9 * 36e5).toISOString().slice(0, 10);
    return delay(structuredClone((load().events || []).filter((e) => e.day >= from).sort((a, b) => a.day.localeCompare(b.day) || (a.period || 0) - (b.period || 0))));
  },
  async saveEvent(ev) {
    const db = load(); db.events = db.events || [];
    const row = evRow(ev), old = ev.id && db.events.find((x) => x.id === ev.id);
    if (old) Object.assign(old, row); else db.events.push({ id: uid(), created_at: new Date().toISOString(), ...row });
    save(db); return delay();
  },
  async deleteEvent(id) { const db = load(); db.events = (db.events || []).filter((x) => x.id !== id); save(db); return delay(); },
  async getMyEvents(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10), end = new Date(Date.now() + 9 * 36e5 + 60 * 864e5).toISOString().slice(0, 10);
    const keys = new Set(['y:' + no[0], 'c:' + no.slice(0, 3), ...(db.groups || []).filter((g) => g.members.includes(no)).map((g) => 'g:' + g.id)]);
    const probs = new Map((db.problems || []).map((p) => [p.id, p]));
    const events = (db.events || []).filter((e) => e.day >= today && e.day <= end && (!e.targets?.length || e.targets.some((k) => keys.has(k))))
      .sort((a, b) => a.day.localeCompare(b.day) || (a.period || 0) - (b.period || 0))
      .map((e) => ({ id: e.id, kind: e.kind, title: e.title, subject: e.subject, day: e.day, period: e.period, note: e.note, detail: e.detail || '', units: e.units || [], sets: (db.sets || []).filter((x) => (e.set_ids || []).includes(x.id)).map((x) => x.title),
        types: [...new Set((db.sets || []).filter((x) => (e.set_ids || []).includes(x.id)).flatMap((x) => (x.problem_ids || []).map((id) => probs.get(id)?.category)).filter(Boolean))] }));
    const now = Date.now(), lim = now + 61 * 864e5;
    const tasks = (db.tasks || []).filter((t) => !demoTaskOpen(t)).map((t) => {
      const w = (t.windows || []).filter((x) => +new Date(x.s) > now && +new Date(x.s) < lim).sort((a, b) => a.s.localeCompare(b.s))[0];
      return w && { id: t.id, title: t.title, subject: t.subject, s: w.s, e: w.e };
    }).filter(Boolean).sort((a, b) => a.s.localeCompare(b.s));
    return delay({ today, events, tasks });
  },
  async speedBoard() {
    const db = load(), { week, list } = demoSpeedRanks(db);
    return delay({ week, rows: list.filter((x) => x.cls_rank <= 3 || x.grade_rank === 1).sort((a, b) => a.cls.localeCompare(b.cls) || a.cls_rank - b.cls_rank)
      .map((x) => [x.no, db.students?.[x.no]?.name || '', x.cls_rank, x.grade_rank === 1, Math.round(x.idx * 1e4) / 1e4, x.cls, x.gid]) });
  },
  async dashTimeIndex() {
    const db = load();
    const prob = new Map(db.problems.map((p) => [p.id, p])), setOf = new Map(db.sets.map((s) => [s.id, s]));
    const { pool, stats, blended } = demoTimePool(db);
    const g = new Map();
    for (const r of pool) {
      const x = stats.get(r.problem_id), p = prob.get(r.problem_id);
      if (!r.is_correct || !x || !p || r.practice) continue;   // 연습은 교사 대시보드에서 뺌
      const tg = blended(r.problem_id);
      const lesson = (setOf.get(r.a.set_id)?.kind || '') === '학습지';
      const k = [r.a.student_no, p.category, p.difficulty || 2, lesson].join('|');
      let row = g.get(k);
      if (!row) { row = [r.a.student_no, p.category, p.difficulty || 2, lesson, 0, ...Array(8).fill(0), ...Array(8).fill(0)]; g.set(k, row); }
      row[4]++;
      tg.forEach((t, i) => { const v = timeRatio(r.seconds, t); row[5 + i] += v; if (v <= 1) row[13 + i]++; });
    }
    return delay([...g.values()]);
  },
  async resetStudentPin(no) { const db = load(); if (db.students?.[no]) db.students[no].pin = null; save(db); },
  async deleteStudent(no) {   // 041 과 같게: 계정 + 그 학번의 기록 모두
    const db = load(), mine = (x) => x.student_no === no, gone = new Set(db.attempts.filter(mine).map((a) => a.id));
    if (db.students) delete db.students[no];
    db.attempts = db.attempts.filter((a) => !gone.has(a.id));
    db.responses = db.responses.filter((r) => !gone.has(r.attempt_id));
    for (const k of ['work', 'practiceTries', 'twinTries', 'taskSubs', 'liveSeen', 'notes']) if (Array.isArray(db[k])) db[k] = db[k].filter((x) => !mine(x) && !gone.has(x.attempt_id));
    for (const k of Object.keys(db.feedback || {})) if (k.startsWith(no + '|')) delete db.feedback[k];
    save(db);
  },
  async updateStudent(oldNo, no, name) {
    const db = load(); no = String(no).trim(); name = String(name).trim();
    if (!no || !name) throw new Error('학번과 이름을 입력하세요.');
    if (!db.students?.[oldNo]) throw new Error('학생을 찾을 수 없습니다.');
    if (no !== oldNo && db.students[no]) throw new Error(`학번 ${no}은(는) 이미 가입한 학생이 있어요.`);
    const st = db.students[oldNo]; delete db.students[oldNo]; db.students[no] = { ...st, name };
    for (const a of db.attempts) if (a.student_no === oldNo) { a.student_no = no; a.student_name = name; }
    save(db); return delay();
  },
  async listStudents() {
    const db = load();
    return delay(Object.entries(db.students || {}).sort(([a], [b]) => a.localeCompare(b, 'ko', { numeric: true }))
      .map(([no, st]) => ({ student_no: no, student_name: st.name, created_at: st.created_at || null, has_pin: st.pin != null, locked: false })));
  },
  async getSignup() { const db = load(); return delay(db.signup_until === undefined ? new Date(Date.now() + 864e5).toISOString() : db.signup_until); },
  async setSignup(open) { const db = load(); db.signup_until = open ? new Date(Date.now() + 864e5).toISOString() : null; save(db); return delay(db.signup_until); },
  async submitAttempt(setId, no, name, pin, answers, times = null, onlyWrong = false, hints = null) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (db.attempts.filter((a) => a.set_id === setId && a.student_no === String(no).trim()).length >= MAX_TRIES) throw new Error('이 문제지는 3번까지만 풀 수 있어요. (처음 1번 + 다시 풀기 2번)');
    const lastAt = db.attempts.filter((a) => a.set_id === setId && a.student_no === String(no).trim()).map((a) => a.created_at).sort().pop();
    // 수업 중(또는 끝난 지 3시간 안)이면 '3일 기다림' 없음 — SQL submit_attempt 와 같음
    const inClass = !onlyWrong && (s.live_on || (s.live_ended_at && Date.now() - Date.parse(s.live_ended_at) < 3 * 3600e3));
    if (lastAt && !inClass && kstDay(Date.now()) < kstDay(lastAt) + RETRY_DAYS) {
      const d = new Date((kstDay(lastAt) + RETRY_DAYS) * 864e5);
      throw new Error(`다시 풀기는 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일부터 할 수 있어요. (마지막으로 푼 날부터 ${RETRY_DAYS}일 뒤)`);
    }
    // 틀린 문제만: 가장 최근 응시에서 맞힌 문제는 답을 옮겨 오고(carried) 나머지만 채점 (SQL submit_attempt 와 같음)
    let prevOk = null;
    if (onlyWrong) {
      const prev = db.attempts.filter((a) => a.set_id === setId && a.student_no === String(no).trim()).sort((x, y) => y.created_at.localeCompare(x.created_at))[0];
      if (!prev) throw new Error('먼저 문제지를 한 번 풀어야 해요.');
      prevOk = new Map(db.responses.filter((r) => r.attempt_id === prev.id && r.is_correct).map((r) => [r.problem_id, r.given]));
    }
    const attempt = { id: uid(), set_id: setId, student_no: String(no).trim(), student_name: db.students?.[String(no).trim()]?.name || String(name).trim(), created_at: new Date().toISOString(), only_wrong: !!onlyWrong, in_class: !!inClass };
    let carriedN = 0;
    const results = s.problem_ids.filter((pid) => {
      if (!prevOk?.has(pid)) return true;
      db.responses.push({ id: db.responses.length + 1, attempt_id: attempt.id, problem_id: pid, given: prevOk.get(pid), is_correct: true, seconds: null, carried: true });
      carriedN++;
      return false;
    }).map((pid) => {
      const p = db.problems.find((x) => x.id === pid);
      const given = String(answers[pid] ?? '');
      const is_correct = answersMatch(given, p.answer);
      const sec = times && /^[0-9]{1,6}$/.test(String(times[pid] ?? '')) ? Math.min(Number(times[pid]), 3600) : null;
      const hint_n = Math.min(Number(hints?.[pid]) || 0, 3);
      db.responses.push({ id: db.responses.length + 1, attempt_id: attempt.id, problem_id: pid, given, is_correct, seconds: sec, hint_n: hint_n || null });
      return { problem_id: pid, label: p.label || null, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, given, answer: p.answer, explanation: p.explanation, is_correct, seconds: sec, hint_n };
    });
    attempt.score = carriedN + results.filter((r) => r.is_correct).length;
    attempt.total = carriedN + results.length;
    db.attempts.push(attempt);
    for (const w of db.work || []) if (w.student_no === attempt.student_no && w.set_id === setId && !w.attempt_id) w.attempt_id = attempt.id;
    for (const x of db.liveSeen || []) if (x.set_id === setId && x.live_at === s.live_at && x.student_no === attempt.student_no) x.submitted_at = attempt.created_at;
    save(db);
    return delay({ score: attempt.score, total: attempt.total, results, only_wrong: !!onlyWrong });
  },
  async getSession() { return { demo: true }; },
  async signIn() {},
  async signOut() {},
  async isTeacher() { return true; },
  // 수업 자료(데모): 그림은 data 주소로 기기에 (저장 공간이 작음)
  async listDecks() { const db = load(); demoDeckSeed(db); return delay([...db.decks].sort((a, b) => b.created_at.localeCompare(a.created_at))); },
  async createDeck(title, setId, blobs, onProgress, exMarks = {}) {
    const db = load(); demoDeckSeed(db);
    const pages = [];
    for (let i = 0; i < blobs.length; i++) { pages.push(await blobToDataUrl(blobs[i])); onProgress?.(i + 1, blobs.length); }
    const d = { id: uid(), title, set_id: setId || null, pages, ex_marks: exMarks || {}, code: null, code_until: null, created_at: new Date().toISOString() };
    db.decks.push(d);
    try { save(db); } catch { throw new Error('데모는 기기 저장 공간이 작아서 이 PDF를 넣지 못했어요. 장 수가 적은 PDF로 해 보세요.'); }
    return delay(d);
  },
  async updateDeck(id, title, setId, exMarks = null) { const db = load(); const d = db.decks.find((x) => x.id === id); Object.assign(d, { title, set_id: setId || null }, exMarks ? { ex_marks: exMarks } : {}); save(db); return delay(); },
  async deleteDeck(d) { const db = load(); db.decks = db.decks.filter((x) => x.id !== d.id); save(db); return delay(); },
  async presentDayCode(on = null) {
    const db = load();
    let pc = db.presentCode && new Date(db.presentCode.until) > new Date() ? db.presentCode : null;
    if (on === false) pc = null;
    else if (on && !pc) { const end = new Date(); end.setHours(24, 0, 0, 0); pc = { code: String(Math.floor(Math.random() * 1e6)).padStart(6, '0'), until: end.toISOString() }; }
    db.presentCode = pc; save(db);
    return delay({ code: pc?.code || null, code_until: pc?.until || null });
  },
  async presentOpen(code) {
    const db = load(); demoDeckSeed(db);
    if (!demoCodeOk(db, code)) throw new Error('코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
    return delay({ code_until: db.presentCode.until, decks: [...db.decks, ...demoSetDecks(db)].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((d) => {
      const s = db.sets.find((x) => x.id === d.set_id);
      return { id: d.id, title: d.title, n: d.pages.length, thumb: d.pages[0] || null, subject: s ? (s.subject || '확률과 통계') : null, set_title: s?.title || null, last_shown_at: d.last_shown_at || null,
        ...(d.noslides ? { noslides: true, n_ex: (s?.example_ids || []).length, lesson: !!(db.lessons || {})[d.id] } : {}) };
    }) });
  },
  async presentDeck(code, deck) {
    const db = load();
    if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const d = demoDeckByCode(db, code, deck);
    if (!d) throw new Error('수업 자료를 찾을 수 없어요. 목록에서 다시 골라 주세요.');
    if (d.noslides) (db.setShown ||= {})[d.id] = new Date().toISOString(); else d.last_shown_at = new Date().toISOString();
    save(db);
    const s = db.sets.find((x) => x.id === d.set_id);
    const examples = (s?.example_ids || []).map((pid, i) => { const p = db.problems.find((x) => x.id === pid); return p && { id: p.id, label: p.label || `예제 ${i + 1}`, pos: i + 1, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url, answer: p.answer, explanation: p.explanation, category: p.category }; }).filter(Boolean);
    // 063: 예제 · 학생 문제 유형마다 개념 카드(처음 나오는 순서)
    const cats = [...new Set([...examples.map((e) => e.category), ...(s?.problem_ids || []).map((pid) => db.problems.find((x) => x.id === pid)?.category)].filter(Boolean))];
    const concepts = cats.map((c) => ({ category: c, body: DEMO_CONCEPTS[c] })).filter((c) => c.body);
    return delay({ id: d.id, title: d.title, pages: d.pages, ex_marks: d.ex_marks || {}, set: s ? { id: s.id, title: s.title } : null, examples, concepts, lesson: (s && (db.lessons || {})[s.id]) || null });   // 064 수업 흐름
  },
  // 065 폰 리모컨 (데모: 같은 브라우저의 칠판 탭 · 폰 탭이 기기 저장 공간으로 주고받음)
  async presentSync(code, deck, pos) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    db.remote = { ...(db.remote || {}), deck_id: deck, pos, pos_at: Date.now() }; save(db); return delay({ ok: true });
  },
  async presentBoardPoll(code) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const r = db.remote || {}; return delay({ n: r.cmd_n || 0, cmd: r.cmd || null, remote: !!r.remote_at && Date.now() - r.remote_at < 60000 });
  },
  async presentRemoteGet(code) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드가 맞지 않거나 시간이 지났어요. 선생님 화면의 코드를 확인해 주세요.');
    const r = (db.remote ||= {}); r.remote_at = Date.now(); save(db);
    return delay({ deck_id: r.deck_id || null, pos: r.pos || null, age: r.pos_at ? Math.round((Date.now() - r.pos_at) / 1000) : null, n: r.cmd_n || 0 });
  },
  async presentRemoteCmd(code, cmd) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    if (!['next', 'prev', 'blank', 'unblank'].includes(cmd)) throw new Error('알 수 없는 명령');
    const r = (db.remote ||= {}); r.cmd = cmd; r.cmd_n = (r.cmd_n || 0) + 1; r.remote_at = Date.now(); save(db); return delay({ n: r.cmd_n });
  },
  async presentLive(code, deck, on) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.');
    const d = demoDeckByCode(db, code, deck);
    if (!d?.set_id) throw new Error('이 자료에 연결된 문제지가 없어요.');
    return this.setLive(d.set_id, on);
  },
  async presentStatus(code, deck) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const d = demoDeckByCode(db, code, deck);
    const s = d && db.sets.find((x) => x.id === d.set_id);
    if (!s) return delay({ set: null });
    const total = s.problem_ids.length;
    const seen = (db.liveSeen || []).filter((x) => x.set_id === s.id && x.live_at === s.live_at);
    const res = s.live_at ? db.attempts.filter((a) => a.set_id === s.id && a.in_class && a.created_at >= s.live_at).length : 0;
    return delay({ set: { id: s.id, title: s.title }, live_on: !!s.live_on, live_at: s.live_at || null, total,
      joined: seen.length, done: seen.filter((x) => x.submitted_at || (x.answered || 0) >= total).length, submitted: seen.filter((x) => x.submitted_at).length, results: res,
      answered: seen.reduce((a, x) => a + (x.submitted_at ? total : Math.min(x.answered || 0, total)), 0),
      ...(() => { const ts = s.live_at ? (db.practiceTries || []).filter((t) => t.src_set === s.id && t.created_at >= s.live_at) : [];
        const n = (st) => new Set(ts.filter((t) => demoStage(db, s, t.problem_id) === st).map((t) => t.student_no)).size;
        return { stage2: n(2), stage3: n(3) }; })(),
      phase: demoPhase(s), end_in: demoEndIn(s), explain: demoExplaining(s) });
  },
  async presentExplain(code, deck, on) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.');
    const d = demoDeckByCode(db, code, deck);
    const s = d && db.sets.find((x) => x.id === d.set_id);
    if (!s) throw new Error('이 자료에 연결된 문제지가 없어요.');
    if (on && !s.live_on) throw new Error('수업 중일 때만 설명을 시작할 수 있어요.');
    if (on && ['solve', 'closing'].includes(demoPhase(s))) s.solve_end_at = new Date().toISOString();
    Object.assign(s, { explain_at: on ? new Date(Math.max(Date.now(), Date.parse(s.live_at || 0) + 1)).toISOString() : null, focus_pid: null, focus_reveal: false });
    save(db); return delay({ explain: on });
  },
  async presentSolve(code, deck, act) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요. 선생님 화면에서 코드를 다시 받아 주세요.');
    const d = demoDeckByCode(db, code, deck);
    if (!d?.set_id) throw new Error('이 자료에 연결된 문제지가 없어요.');
    const r = demoSolveAct(db.sets.find((x) => x.id === d.set_id), act); save(db); return delay(r);
  },
  async setSolve(setId, act) {
    const db = load(); const r = demoSolveAct(db.sets.find((x) => x.id === setId), act); save(db); return delay(r);
  },
  async presentFocus(code, deck, pid, reveal = false) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const d = demoDeckByCode(db, code, deck);
    const s = d && db.sets.find((x) => x.id === d.set_id);
    if (!s) throw new Error('이 자료에 연결된 문제지가 없어요.');
    if (pid && !s.problem_ids.includes(pid)) return delay({ focus: null });
    if (demoExplaining(s)) { s.focus_pid = pid; s.focus_reveal = !!reveal; save(db); }
    return delay({ focus: pid });
  },
  async getLiveFocus(setId) {
    const s = load().sets.find((x) => x.id === setId && x.is_open);
    if (!s) return { live_on: false, explain: false };
    const ex = demoExplaining(s);
    return { live_on: !!s.live_on, live_at: s.live_at || null, phase: demoPhase(s), end_in: demoEndIn(s), explain: ex, focus: ex ? s.focus_pid || null : null, reveal: ex && !!s.focus_reveal };
  },
  async saveFocusNote(setId, problemId, no, name, pin, data) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    db.focusNotes = (db.focusNotes || []).filter((x) => !(x.student_no === no && x.set_id === setId && x.problem_id === problemId));
    if (data) db.focusNotes.push({ student_no: no, set_id: setId, problem_id: problemId, data, updated_at: new Date().toISOString() });
    save(db); return delay({ ok: true });
  },
  async getMyFocusNotes(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    no = String(no).trim();
    return delay((load().focusNotes || []).filter((x) => x.student_no === no).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((x) => [x.set_id, x.problem_id, x.data]));
  },
  async presentReview(code, deck, cls = null) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const d = demoDeckByCode(db, code, deck);
    if (!d) throw new Error('수업 자료를 찾을 수 없어요.');
    const subj = db.sets.find((x) => x.id === d.set_id)?.subject || null;
    const setOf = new Map(db.sets.map((x) => [x.id, x]));
    const cands = db.attempts.filter((a) => a.in_class && a.student_no.length === 5 && a.set_id !== d.set_id && setOf.has(a.set_id)
      && (!subj || (setOf.get(a.set_id).subject || '확률과 통계') === subj));
    // 068: 반 = 'g:수업반id' 또는 학번 앞 3자리(그 과목 수업반에 없는 학생), 목록은 [값, 이름]
    const subjOf = (a) => setOf.get(a.set_id).subject || '확률과 통계';
    const grp = (a) => (db.groups || []).find((g) => g.subject === subjOf(a) && g.members.includes(a.student_no));
    if (!cls) {
      const rec = cands.filter((a) => Date.now() - Date.parse(a.created_at) < 120 * 864e5), m = new Map();
      for (const a of rec) { const g = grp(a); if (g) m.set('g:' + g.id, [0, g.name]); else m.set(a.student_no.slice(0, 3), [1, a.student_no.slice(0, 3) + '반']); }
      return delay({ classes: [...m].sort((x, y) => x[1][0] - y[1][0] || x[1][1].localeCompare(y[1][1], 'ko', { numeric: true })).map(([v, [, l]]) => [v, l]) });
    }
    const inCls = cls.startsWith('g:') ? ((g) => (no) => !!g?.members.includes(no))((db.groups || []).find((g) => g.id === cls.slice(2))) : (no) => no.startsWith(cls) && no.length === 5;
    const mine = cands.filter((a) => inCls(a.student_no)).sort((a, b) => b.created_at.localeCompare(a.created_at));
    if (!mine.length) return delay({ set: null, items: [] });
    const s = setOf.get(mine[0].set_id);
    const stu = new Set(db.attempts.filter((a) => a.set_id === s.id && a.in_class && inCls(a.student_no)).map((a) => a.student_no));
    const last = new Map();
    for (const a of db.attempts) if (a.set_id === s.id && stu.has(a.student_no) && (!last.has(a.student_no) || a.created_at > last.get(a.student_no).created_at)) last.set(a.student_no, a);
    const lastIds = new Map([...last.values()].map((a) => [a.id, a.student_no]));
    const fixed = (no, pid) => (db.twinTries || []).some((t) => t.student_no === no && t.problem_id === pid && (t.is_correct || t.review_ok));
    const items = s.problem_ids.map((pid, i) => {
      const p = db.problems.find((x) => x.id === pid);
      const rs = db.responses.filter((r) => lastIds.has(r.attempt_id) && r.problem_id === pid);
      const wc = new Map(); for (const r of rs) if (!r.is_correct && String(r.given || '').trim()) wc.set(r.given, (wc.get(r.given) || 0) + 1);
      return { id: p.id, label: p.label || String(i + 1), kind: p.kind, choices: p.choices, body: p.body, image_url: p.image_url || null, answer: p.answer, explanation: p.explanation || null,
        n: rs.length, ok: rs.filter((r) => r.is_correct).length, left: rs.filter((r) => !r.is_correct && !fixed(lastIds.get(r.attempt_id), pid)).length, pos: i,
        wrong: [...wc].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([given, n]) => ({ given, n })) };
    }).filter((x) => x.left > 0).sort((a, b) => b.left - a.left || a.ok / a.n - b.ok / b.n || a.pos - b.pos).slice(0, 2);
    return delay({ set: { id: s.id, title: s.title }, items });
  },
  async presentResult(code, deck) {
    const db = load(); if (!demoCodeOk(db, code)) throw new Error('코드 시간이 지났어요.');
    const d = demoDeckByCode(db, code, deck);
    const s = d && db.sets.find((x) => x.id === d.set_id);
    if (!s) throw new Error('이 자료에 연결된 문제지가 없어요.');
    const atts = new Set(db.attempts.filter((a) => a.set_id === s.id && a.in_class && s.live_at && a.created_at >= s.live_at).map((a) => a.id));
    const items = s.problem_ids.map((pid, i) => {
      const p = db.problems.find((x) => x.id === pid);
      const rs = db.responses.filter((r) => atts.has(r.attempt_id) && r.problem_id === pid && !r.carried);
      const wc = new Map();
      for (const r of rs) if (!r.is_correct && String(r.given || '').trim()) wc.set(r.given, (wc.get(r.given) || 0) + 1);
      return { id: p.id, label: p.label || String(i + 1), kind: p.kind, choices: p.choices, n: rs.length, ok: rs.filter((r) => r.is_correct).length,
        wrong: [...wc].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([given, n]) => ({ given, n })),
        body: p.body, image_url: p.image_url || null, answer: rs.length ? p.answer : null, explanation: rs.length ? p.explanation || null : null };
    });
    return delay({ title: s.title, students: atts.size, items });
  },
  // 데모: localStorage 'math-quiz-demo-role' = 'viewer'면 보기 권한 화면
  async myRole() { try { return localStorage.getItem('math-quiz-demo-role') || 'owner'; } catch { return 'owner'; } },
  async listTeachers() {
    const db = load();
    return delay([{ email: 'teacher@school.example', role: 'owner', name: null, has_account: true }, ...(db.colleagues || [])]);
  },
  async addColleague(email, name) {
    const db = load(); const e = String(email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error('이메일 주소를 확인해 주세요.');
    db.colleagues = db.colleagues || [];
    if (e === 'teacher@school.example' || db.colleagues.some((c) => c.email === e)) throw new Error('이미 들어 있는 이메일이에요.');
    db.colleagues.push({ email: e, role: 'viewer', name: String(name || '').trim().slice(0, 20) || null, has_account: false, added_at: new Date().toISOString() });
    save(db); return delay();
  },
  async removeColleague(email) { const db = load(); db.colleagues = (db.colleagues || []).filter((c) => c.email !== email); save(db); return delay(); },
  async createColleague(name, pw) {
    const n = String(name || '').replace(/\s/g, '');
    if (n.length < 1 || n.length > 10) throw new Error('이름은 1~10글자로 넣어 주세요.');
    if (n.includes('@')) throw new Error('이름에는 @를 넣을 수 없어요.');
    if (String(pw || '').length < 6) throw new Error('비밀번호는 6글자 이상으로 정해 주세요.');
    const db = load(); const e = loginEmail(n);
    db.colleagues = db.colleagues || [];
    if (db.colleagues.some((c) => c.email === e)) throw new Error(`같은 이름의 동료가 이미 있어요. '${n}2'처럼 다르게 넣어 주세요.`);
    db.colleagues.push({ email: e, role: 'viewer', name: n, has_account: true, added_at: new Date().toISOString() });
    save(db); return delay(e);
  },
  async resetColleaguePw(email, pw) { if (String(pw || '').length < 6) throw new Error('비밀번호는 6글자 이상으로 정해 주세요.'); return delay(); },
  async changeMyPassword() { return delay(); },
  async getProblems(ids) {
    const db = load(); const want = new Set(ids);
    return delay(db.problems.filter((p) => want.has(p.id)));
  },
  async listProblems() {
    const db = load();
    // 실제(055 problem_list)처럼 해설 · 힌트 · 그림은 빼고 has_img만
    return delay([...db.problems].sort((a, b) => a.category.localeCompare(b.category, 'ko') || a.created_at.localeCompare(b.created_at))
      .map(({ explanation, hints, image_url, ...p }) => ({ ...p, has_img: !!image_url })));
  },
  async saveProblem(p) {
    const db = load();
    const row = { category: p.category, kind: p.kind, body: p.body, choices: p.choices, answer: p.answer, explanation: p.explanation, image_url: p.image_url || null, label: p.label || null, difficulty: p.difficulty || 2, practice: !!p.practice, subject: p.practice ? (p.subject || null) : null, hints: p.hints?.length ? p.hints : null };
    let out;
    if (p.id) { out = Object.assign(db.problems.find((x) => x.id === p.id), row); } else { out = { id: uid(), created_at: new Date().toISOString(), ...row, ...(p.twin_of ? { twin_of: p.twin_of } : {}) }; db.problems.push(out); }
    save(db);
    return delay(out);
  },
  async insertProblems(rows) {
    const db = load();
    const now = Date.now();
    const out = rows.map((r, i) => ({ id: uid(), created_at: new Date(now + i).toISOString(), ...r }));
    db.problems.push(...out);
    save(db);
    return delay(out);
  },
  async deleteProblem(id) {
    const db = load();
    db.problems = db.problems.filter((p) => p.id !== id && p.twin_of !== id);
    db.twinTries = (db.twinTries || []).filter((t) => t.problem_id !== id && t.twin_id !== id);
    db.practiceTries = (db.practiceTries || []).filter((t) => t.problem_id !== id);
    db.sets.forEach((s) => { s.problem_ids = s.problem_ids.filter((x) => x !== id); });
    db.responses = db.responses.filter((r) => r.problem_id !== id);
    save(db);
  },
  async uploadImage(blob) { return blobToDataUrl(blob); }, // 데모: 브라우저에 저장
  async listSets() {
    const db = load();
    return delay([...db.sets].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((s) => ({ ...s, kind: kindOf(s), problem_ids: [...s.problem_ids], challenge_ids: [...(s.challenge_ids || [])], challenge_stages: Object.fromEntries((s.challenge_ids || []).map((pid) => [pid, demoStage(db, s, pid)])), example_ids: [...(s.example_ids || [])] })));
  },
  async saveSet(s) {
    const db = load();
    let row = s.id && db.sets.find((x) => x.id === s.id);
    if (!row) { row = { id: uid(), created_at: new Date().toISOString() }; db.sets.push(row); }
    Object.assign(row, { title: s.title, is_open: s.is_open, mode: s.mode || 'all', subject: s.subject || '확률과 통계', kind: s.kind || '실전 점검', problem_ids: [...s.problem_ids] });
    if (s.challenge_ids) {
      const old = Object.fromEntries((row.challenge_ids || []).map((pid) => [pid, demoStage(db, row, pid)]));
      row.challenge_ids = s.challenge_ids.filter((id) => !s.problem_ids.includes(id));
      row.challenge_stages = Object.fromEntries(row.challenge_ids.map((pid) => [pid, [2, 3].includes(s.challenge_stages?.[pid]) ? s.challenge_stages[pid] : old[pid] || demoStage(db, null, pid)]));
    }
    if (s.example_ids) row.example_ids = s.example_ids.filter((id) => !s.problem_ids.includes(id) && !(row.challenge_ids || []).includes(id));
    save(db);
    return delay(row.id);
  },
  async setSeries(id, step, unit, no) {
    const db = load(), row = db.sets.find((x) => x.id === id); if (!row) return;
    if (!step) { if (row.kind === '단원 문제집' || row.kind === '걸음 시리즈') row.kind = '실전 점검'; delete row.series_step; delete row.series_unit; delete row.series_no; }
    else { if (!String(unit || '').trim()) throw new Error('단원을 적어 주세요.'); Object.assign(row, { series_step: step, series_unit: String(unit).trim().slice(0, 40), series_no: no ?? null, kind: '단원 문제집' }); }
    save(db); return delay(null);
  },
  async setOpen(id, isOpen) { const db = load(); db.sets.find((x) => x.id === id).is_open = isOpen; save(db); },
  async deleteSet(id) {
    const db = load();
    const set = db.sets.find((s) => s.id === id);
    db.sets = db.sets.filter((s) => s.id !== id);
    let practice = 0;   // 050: 다른 문제지에 안 쓰이는 문제는 연습 문제로
    if (set) {
      const used = new Set(db.sets.flatMap((s) => [...s.problem_ids, ...(s.challenge_ids || []), ...(s.example_ids || [])]));
      for (const pid of new Set([...set.problem_ids, ...(set.challenge_ids || []), ...(set.example_ids || [])])) {
        const p = db.problems.find((x) => x.id === pid);
        if (p && !p.twin_of && !p.practice && !used.has(pid)) { p.practice = true; p.subject ||= set.subject || '확률과 통계'; practice++; }
      }
    }
    const gone = new Set(db.attempts.filter((a) => a.set_id === id).map((a) => a.id));
    db.attempts = db.attempts.filter((a) => !gone.has(a.id));
    db.responses = db.responses.filter((r) => !gone.has(r.attempt_id));
    save(db);
    return delay({ practice });
  },
  async listResponses(filter = {}) {
    const db = load();
    const att = new Map(db.attempts.map((a) => [a.id, a]));
    const prob = new Map(db.problems.map((p) => [p.id, p]));
    return delay(demoRows(db).filter((r) => (!filter.set_id || r.set_id === filter.set_id) && (!filter.student_no || r.student_no === filter.student_no)));
  },
  async setFeedback(setId, problemId, no, name, pin, understood) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    const mine = new Set(db.attempts.filter((a) => a.set_id === setId && a.student_no === no).map((a) => a.id));
    if (!db.responses.some((r) => mine.has(r.attempt_id) && r.problem_id === problemId)) throw new Error('먼저 문제를 풀고 제출해야 해요.');
    db.feedback ||= {};
    const k = no + '|' + problemId;
    if (understood == null) delete db.feedback[k]; else db.feedback[k] = { set_id: setId, understood: !!understood };
    save(db);
    return delay({ status: 'ok' });
  },
  async changePin(no, name, oldPin, newPin) {
    if ((await this.checkStudent(no, name, oldPin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    if (!/^[0-9]{4}$/.test(newPin || '')) throw new Error('새 비밀번호는 숫자 4자리입니다.');
    if (newPin === oldPin) throw new Error('지금 비밀번호와 다른 숫자를 쓰세요.');
    const why = easyPinReason(newPin, String(no).trim());
    if (why) throw new Error(why);
    const db = load(); db.students[String(no).trim()].pin = newPin; save(db);
    return delay({ status: 'ok' });
  },
  async livePing(setId, no, name, pin, { answered = 0, wrote = 0, cur = null, active = false, away = null, awayN = null, awaySecs = null, pen = null, solved = null } = {}) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    const s = db.sets.find((x) => x.id === setId);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (s.live_on) {
      db.liveSeen ||= [];
      const now = new Date().toISOString();
      let x = db.liveSeen.find((y) => y.set_id === setId && y.live_at === s.live_at && y.student_no === no);
      if (!x) { x = { set_id: setId, live_at: s.live_at, student_no: no, student_name: db.students[no]?.name || name, first_at: now, active_at: null, submitted_at: null }; db.liveSeen.push(x); }
      Object.assign(x, { seen_at: now, answered, wrote, cur, active_at: active ? now : x.active_at });
      if (away === true) x.away_since ||= now; else if (away === false) x.away_since = null;
      if (awayN != null) x.away_n = Math.max(x.away_n || 0, awayN);
      if (awaySecs != null) x.away_secs = Math.max(x.away_secs || 0, awaySecs);
      if (pen != null) x.pen = pen;
      if (solved != null) x.solved = solved;
      save(db);
    }
    return delay({ live_on: !!s.live_on, live_at: s.live_at || null, phase: demoPhase(s), end_in: demoEndIn(s) });
  },
  async saveWork(setId, problemId, no, name, pin, data) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s || !s.problem_ids.includes(problemId)) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (String(data || '').length > 300000) throw new Error('풀이가 너무 길어요. 일부를 지우고 다시 써 주세요.');
    db.work ||= [];
    const i = db.work.findIndex((w) => w.student_no === no && w.set_id === setId && w.problem_id === problemId && !w.attempt_id);
    if (!data) { if (i >= 0) db.work.splice(i, 1); }
    else if (i >= 0) Object.assign(db.work[i], { data, updated_at: new Date().toISOString() });
    else db.work.push({ student_no: no, set_id: setId, problem_id: problemId, attempt_id: null, data, updated_at: new Date().toISOString() });
    save(db);
    return delay({ status: 'ok' });
  },
  async setLive(setId, on) {
    const db = load(); const s = db.sets.find((x) => x.id === setId);
    const now = new Date().toISOString();
    if (on) Object.assign(s, { live_on: true, live_at: now, live_ended_at: null, is_open: true, solve_at: null, solve_end_at: null });
    else if (s.live_on) Object.assign(s, { live_on: false, live_ended_at: now });
    save(db);
    return delay({ live_on: !!on, live_at: s.live_at });
  },
  async liveBoard(setId, liveAt, since = null) {
    const db = load();
    return delay({
      seen: (db.liveSeen || []).filter((x) => x.set_id === setId && x.live_at === liveAt),
      work: (db.work || []).filter((w) => w.set_id === setId && w.updated_at > (since || liveAt)).sort((a, b) => a.updated_at.localeCompare(b.updated_at)),
      attempts: db.attempts.filter((a) => a.set_id === setId && a.created_at >= liveAt).map(({ id, student_no, student_name, score, total, created_at }) => ({ id, student_no, student_name, score, total, created_at })),
    });
  },
  async listWork(setId, problemId) {
    const db = load();
    return delay((db.work || []).filter((w) => w.set_id === setId && w.problem_id === problemId && w.attempt_id).map(({ student_no, attempt_id, data }) => ({ student_no, attempt_id, data })));
  },
  async listFeedback(setId) {
    const db = load();
    return delay(Object.entries(db.feedback || {}).filter(([, v]) => v.set_id === setId).map(([k, v]) => ({ student_no: k.split('|')[0], problem_id: k.split('|').slice(1).join('|'), understood: v.understood })));
  },
  // SQL dash_summary 와 같은 결과를 브라우저에서 계산
  async dashSummary(latest = false) {
    const db = load();
    let rows = demoRows(db);
    if (latest) {
      const last = new Map();
      for (const a of db.attempts) { const k = a.set_id + '|' + a.student_no; const c = last.get(k); if (!c || a.created_at > c.created_at) last.set(k, a); }
      const keep = new Set([...last.values()].map((a) => a.id));
      rows = rows.filter((r) => keep.has(r.attempt_id));
    } else rows = rows.filter((r) => !r.carried);   // 모든 응시: 옮겨 온 답은 두 번 세지 않음
    const prob = new Map(db.problems.map((p) => [p.id, p]));
    for (const c of demoChalFirsts(db)) {   // 053: 심화 처음 답 (단계 2 · 3)
      const p = prob.get(c.problem_id); if (!p) continue;
      rows.push({ set_id: c.set_id, student_no: c.student_no, student_name: db.students?.[c.student_no]?.name || '', problem_id: c.problem_id, category: p.category, difficulty: p.difficulty || 2,
        is_correct: c.is_correct, created_at: c.created_at, stage: c.stage, seconds: c.seconds, time_ok: c.seconds > 5 });
    }
    for (const f of demoPracFirsts(db)) {   // 056: 유형별 연습 처음 답 (stage 4, 문제지 없음)
      const p = prob.get(f.problem_id);
      rows.push({ set_id: null, student_no: f.student_no, student_name: db.students?.[f.student_no]?.name || '', problem_id: f.problem_id, category: p.category, difficulty: p.difficulty || 2,
        is_correct: f.is_correct, created_at: f.created_at, stage: 4, seconds: f.seconds, time_ok: f.seconds > 5 });
    }
    const g = new Map(), it = new Map();
    for (const r of rows) {
      const t = it.get(r.problem_id) || [r.problem_id, 0, 0]; if (r.is_correct) t[1]++; t[2]++; it.set(r.problem_id, t);
      const k = [r.set_id, r.student_no, r.category, r.difficulty, r.stage || 1].join('|');
      let x = g.get(k);
      if (!x) { x = [r.set_id, r.student_no, r.student_name, r.category, 0, 0, 0, 0, r.created_at, r.difficulty, r.stage || 1]; g.set(k, x); }
      if (r.created_at >= x[8]) { x[2] = r.student_name; x[8] = r.created_at; }
      if (r.is_correct) x[4]++;
      x[5]++;
      if (r.time_ok) { x[6] += r.seconds; x[7]++; }
    }
    return delay({ rows: [...g.values()], items: [...it.values()] });
  },
  // ---------- 수행평가 (데모: 큰 파일은 브라우저 저장 공간이 모자라 내용은 버리고 이름만 남김) ----------
  async listOpenTasks(no, name, pin) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    return delay((db.tasks || []).filter(demoTaskOpen).sort((a, b) => (b.opened_at || '').localeCompare(a.opened_at || '')).map((t) => {
      const s = (db.taskSubs || []).find((x) => x.task_id === t.id && x.student_no === no);
      return { id: t.id, title: t.title, subject: t.subject, guide: t.guide, kinds: t.kinds, open_until: demoTaskEnd(t),
        sub: s ? { submitted_at: s.submitted_at, complete: s.complete, body: s.body, version: s.version, files: s.task_files.map(({ kind, name, size }) => ({ kind, name, size })) } : null };
    }));
  },
  async submitTask(taskId, no, name, pin, body, files, onProgress = () => {}) {
    if ((await this.checkStudent(no, name, pin)).status !== 'ok') throw new Error('처음 화면에서 비밀번호를 먼저 정하세요.');
    const db = load(); no = String(no).trim();
    const t = (db.tasks || []).find((x) => x.id === taskId);
    if (!t || !demoTaskOpen(t)) throw new Error('지금은 제출 받는 시간이 아니에요.');
    if (files.length > 10) throw new Error('파일은 10개까지 낼 수 있어요.');
    if (!files.length && !String(body || '').trim()) throw new Error('낼 것이 없어요. 사진·파일·글·펜 중 하나는 넣어 주세요.');
    if (files.some((f) => f.blob.size > 15 * 1024 * 1024)) throw new Error('파일 하나는 15MB까지 낼 수 있어요.');
    const out = [];
    for (let i = 0; i < files.length; i++) {
      onProgress(i, files.length);
      const f = files[i];
      out.push({ id: uid(), kind: f.kind, name: f.name, mime: f.mime || f.blob.type, size: f.blob.size, uploaded: true, drive_id: null,
        data: f.blob.size < 200000 ? await blobToDataUrl(f.blob) : null });
    }
    db.taskSubs ||= [];
    let s = db.taskSubs.find((x) => x.task_id === taskId && x.student_no === no);
    if (!s) { s = { id: uid(), task_id: taskId, student_no: no, student_name: db.students[no]?.name || name, version: 0 }; db.taskSubs.push(s); }
    Object.assign(s, { body: body || '', version: s.version + 1, file_count: files.length, complete: true, submitted_at: new Date().toISOString(), synced_at: null, task_files: out });
    try { save(db); } catch { throw new Error('데모: 브라우저 저장 공간이 모자라요. 작은 파일로 해 보세요.'); }
    onProgress(files.length, files.length);
    return delay({ status: 'ok', version: s.version, complete: true });
  },
  async listTasks() {
    const db = load();
    return delay((db.tasks || []).slice().sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((t) => ({ ...t, windows: t.windows || [], sub_count: (db.taskSubs || []).filter((s) => s.task_id === t.id).length })));
  },
  async saveTask(t) {
    const db = load(); db.tasks ||= [];
    const row = { title: t.title, subject: t.subject, guide: t.guide || '', kinds: t.kinds };
    let x = t.id && db.tasks.find((y) => y.id === t.id);
    if (x) Object.assign(x, row);
    else { x = { id: uid(), ...row, is_open: false, open_until: null, opened_at: null, created_at: new Date().toISOString() }; db.tasks.push(x); }
    save(db); return delay(x);
  },
  async deleteTask(id) { const db = load(); db.tasks = (db.tasks || []).filter((t) => t.id !== id); db.taskSubs = (db.taskSubs || []).filter((s) => s.task_id !== id); save(db); },
  async setTaskOpen(id, open, minutes = null) {
    const db = load(); const t = db.tasks.find((x) => x.id === id);
    if (open) Object.assign(t, { is_open: true, opened_at: new Date().toISOString(), open_until: minutes ? new Date(Date.now() + minutes * 60e3).toISOString() : null });
    else Object.assign(t, { is_open: false, open_until: null, windows: (t.windows || []).filter((w) => new Date(w.s) > new Date()) });
    save(db); return delay({ is_open: demoTaskOpen(t), open_until: demoTaskEnd(t) });
  },
  async setTaskWindows(id, windows) {
    const db = load(); const t = db.tasks.find((x) => x.id === id);
    if (windows.some((w) => new Date(w.e) <= new Date(w.s))) throw new Error('끝 시각은 시작 시각보다 뒤여야 해요.');
    if (windows.some((w) => new Date(w.e) > Date.now() + 60 * 864e5)) throw new Error('60일 안으로 정해 주세요.');
    t.windows = windows.filter((w) => new Date(w.e) > new Date()).sort((a, b) => new Date(a.s) - new Date(b.s));
    if (t.windows.length > 30) throw new Error('예약은 30개까지 넣을 수 있어요.');
    save(db); return delay({ is_open: demoTaskOpen(t), open_until: demoTaskEnd(t), windows: t.windows });
  },
  async listTaskSubs(taskId) {
    const db = load();
    return delay((db.taskSubs || []).filter((s) => s.task_id === taskId).sort((a, b) => a.student_no.localeCompare(b.student_no))
      .map((s) => ({ ...s, task_files: s.task_files.map(({ data, ...f }) => f) })));
  },
  async deleteTaskSub(id) { const db = load(); db.taskSubs = (db.taskSubs || []).filter((s) => s.id !== id); save(db); },
  async getTaskFile(id) {
    const db = load();
    for (const s of db.taskSubs || []) for (const f of s.task_files) if (f.id === id) return delay(f.data || null);
    return delay(null);
  },
  async newSyncKey() { const db = load(); db.syncKey = true; save(db); return delay('demo0000000000000000000000000000000000000000demo'); },
  async getSyncStatus() { const db = load(); return delay({ synced_at: null, has_key: !!db.syncKey }); },
  resetDemo() { localStorage.removeItem(KEY); },
};

export const api = isDemo ? demoApi : supabaseApi;
