// 데이터 저장소: Supabase(실제 운영) 또는 데모(브라우저 localStorage)
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { answersMatch } from './grade.js';
import { makeDemoData } from './demo-data.js';
import { blobToDataUrl } from './image.js';

export const isDemo = !SUPABASE_URL || !SUPABASE_ANON_KEY;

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

const supabaseApi = {
  // 학생
  async listOpenSets() { return ok(await (await client()).rpc('get_open_sets')); },
  async getSetProblems(setId) { return ok(await (await client()).rpc('get_set_problems', { p_set_id: setId })); },
  async submitAttempt(setId, no, name, answers) {
    return ok(await (await client()).rpc('submit_attempt', {
      p_set_id: setId, p_student_no: no, p_student_name: name, p_answers: answers,
    }));
  },
  // 교사 로그인
  async getSession() { return (await (await client()).auth.getSession()).data.session; },
  async signIn(email, password) { ok(await (await client()).auth.signInWithPassword({ email, password })); },
  async signOut() { await (await client()).auth.signOut(); },
  async isTeacher() { return ok(await (await client()).rpc('is_teacher')); },
  // 문제 은행
  async listProblems() {
    return ok(await (await client()).from('problems').select('*').order('category').order('created_at'));
  },
  async saveProblem(p) {
    const c = await client();
    const row = { category: p.category, kind: p.kind, body: p.body, choices: p.choices, answer: p.answer, explanation: p.explanation, image_url: p.image_url || null };
    if (p.id) return ok(await c.from('problems').update(row).eq('id', p.id).select().single());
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
    const rows = ok(await (await client()).from('problem_sets').select('*, set_items(problem_id, position)').order('created_at', { ascending: false }));
    return rows.map((s) => ({
      id: s.id, title: s.title, is_open: s.is_open, created_at: s.created_at,
      problem_ids: (s.set_items || []).sort((a, b) => a.position - b.position).map((i) => i.problem_id),
    }));
  },
  async saveSet(s) {
    return ok(await (await client()).rpc('save_set', {
      p_id: s.id || null, p_title: s.title, p_is_open: s.is_open, p_problem_ids: s.problem_ids,
    }));
  },
  async setOpen(id, isOpen) { ok(await (await client()).from('problem_sets').update({ is_open: isOpen }).eq('id', id)); },
  async deleteSet(id) { ok(await (await client()).from('problem_sets').delete().eq('id', id)); },
  // 풀이 기록 (1000행씩 나눠 받기)
  async listResponses() {
    const c = await client();
    const all = [];
    for (let from = 0; ; from += 1000) {
      const page = ok(await c.from('response_view').select('*').order('id').range(from, from + 999));
      all.push(...page);
      if (page.length < 1000) break;
    }
    return all;
  },
};

// ===================== 데모 (localStorage) =====================
const KEY = 'math-quiz-demo-v1';
function load() {
  let db = null;
  try { db = JSON.parse(localStorage.getItem(KEY)); } catch { /* ignore */ }
  if (!db) { db = makeDemoData(); save(db); }
  return db;
}
function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const delay = (v) => new Promise((r) => setTimeout(() => r(v), 60));

const demoApi = {
  async listOpenSets() {
    const db = load();
    return delay(db.sets.filter((s) => s.is_open).map((s) => ({ id: s.id, title: s.title, problem_count: s.problem_ids.length })));
  },
  async getSetProblems(setId) {
    const db = load();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    return delay(s.problem_ids.map((pid, i) => {
      const p = db.problems.find((x) => x.id === pid);
      return { id: p.id, position: i + 1, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null };
    }));
  },
  async submitAttempt(setId, no, name, answers) {
    const db = load();
    const s = db.sets.find((x) => x.id === setId && x.is_open);
    if (!s) throw new Error('지금은 풀 수 없는 문제지입니다.');
    if (!String(no).trim() || !String(name).trim()) throw new Error('학번과 이름을 입력하세요.');
    const attempt = { id: uid(), set_id: setId, student_no: String(no).trim(), student_name: String(name).trim(), created_at: new Date().toISOString() };
    const results = s.problem_ids.map((pid) => {
      const p = db.problems.find((x) => x.id === pid);
      const given = String(answers[pid] ?? '');
      const is_correct = answersMatch(given, p.answer);
      db.responses.push({ id: db.responses.length + 1, attempt_id: attempt.id, problem_id: pid, given, is_correct });
      return { problem_id: pid, category: p.category, kind: p.kind, body: p.body, choices: p.choices, image_url: p.image_url || null, given, answer: p.answer, explanation: p.explanation, is_correct };
    });
    attempt.score = results.filter((r) => r.is_correct).length;
    attempt.total = results.length;
    db.attempts.push(attempt);
    save(db);
    return delay({ score: attempt.score, total: attempt.total, results });
  },
  async getSession() { return { demo: true }; },
  async signIn() {},
  async signOut() {},
  async isTeacher() { return true; },
  async listProblems() {
    const db = load();
    return delay([...db.problems].sort((a, b) => a.category.localeCompare(b.category, 'ko') || a.created_at.localeCompare(b.created_at)));
  },
  async saveProblem(p) {
    const db = load();
    const row = { category: p.category, kind: p.kind, body: p.body, choices: p.choices, answer: p.answer, explanation: p.explanation, image_url: p.image_url || null };
    let out;
    if (p.id) { out = Object.assign(db.problems.find((x) => x.id === p.id), row); } else { out = { id: uid(), created_at: new Date().toISOString(), ...row }; db.problems.push(out); }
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
    db.problems = db.problems.filter((p) => p.id !== id);
    db.sets.forEach((s) => { s.problem_ids = s.problem_ids.filter((x) => x !== id); });
    db.responses = db.responses.filter((r) => r.problem_id !== id);
    save(db);
  },
  async uploadImage(blob) { return blobToDataUrl(blob); }, // 데모: 브라우저에 저장
  async listSets() {
    const db = load();
    return delay([...db.sets].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((s) => ({ ...s, problem_ids: [...s.problem_ids] })));
  },
  async saveSet(s) {
    const db = load();
    let row = s.id && db.sets.find((x) => x.id === s.id);
    if (!row) { row = { id: uid(), created_at: new Date().toISOString() }; db.sets.push(row); }
    Object.assign(row, { title: s.title, is_open: s.is_open, problem_ids: [...s.problem_ids] });
    save(db);
    return delay(row.id);
  },
  async setOpen(id, isOpen) { const db = load(); db.sets.find((x) => x.id === id).is_open = isOpen; save(db); },
  async deleteSet(id) {
    const db = load();
    db.sets = db.sets.filter((s) => s.id !== id);
    const gone = new Set(db.attempts.filter((a) => a.set_id === id).map((a) => a.id));
    db.attempts = db.attempts.filter((a) => !gone.has(a.id));
    db.responses = db.responses.filter((r) => !gone.has(r.attempt_id));
    save(db);
  },
  async listResponses() {
    const db = load();
    const att = new Map(db.attempts.map((a) => [a.id, a]));
    const prob = new Map(db.problems.map((p) => [p.id, p]));
    return delay(db.responses.filter((r) => att.has(r.attempt_id) && prob.has(r.problem_id)).map((r) => {
      const a = att.get(r.attempt_id);
      return { id: r.id, attempt_id: a.id, set_id: a.set_id, student_no: a.student_no, student_name: a.student_name, created_at: a.created_at, problem_id: r.problem_id, category: prob.get(r.problem_id).category, given: r.given, is_correct: r.is_correct };
    }));
  },
  resetDemo() { localStorage.removeItem(KEY); },
};

export const api = isDemo ? demoApi : supabaseApi;
