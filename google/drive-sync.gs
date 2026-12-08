// 수학 한 걸음 — 수행평가 제출물을 내 구글 드라이브로 옮기기 (Google Apps Script)
// 교사 화면 '수행평가' 탭 → [구글 드라이브 연결]에서 아래 세 값이 채워진 코드를 복사해 붙여 넣으세요.
// 처음 한 번 setup 을 실행하면 그다음부터 5분마다 저절로 돌아갑니다.
//
// 드라이브: '수학 한 걸음 수행평가' 폴더 / 과제 이름 / 1학년 3반 / 10301 김민준 / (사진 · 파일 · 펜 풀이 · 글.txt)
// 시트: 같은 폴더의 '제출 목록' 스프레드시트 (과제마다 시트 하나, 학생마다 한 줄)
// 옮긴 파일은 앱 서버(Supabase)에서 지워집니다. 학생이 다시 내면 그 학생 폴더의 예전 파일은 휴지통으로 갑니다.

const SUPABASE_URL = '__SUPABASE_URL__';
const ANON_KEY = '__ANON_KEY__';
const SYNC_KEY = '__SYNC_KEY__';
const ROOT_NAME = '수학 한 걸음 수행평가';
const SHEET_NAME = '제출 목록';
const TIME_LIMIT_MS = 4.5 * 60 * 1000;   // Apps Script는 한 번에 6분까지만 돌 수 있음

// 처음 한 번: 5분마다 돌도록 예약 + 바로 한 번 실행
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNow') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncNow').timeBased().everyMinutes(5).create();
  syncNow();
  Logger.log('준비 끝: 5분마다 제출물을 옮깁니다. 폴더: ' + rootFolder().getUrl());
}

// 멈추고 싶을 때
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncNow') ScriptApp.deleteTrigger(t);
  });
  Logger.log('자동 옮기기를 멈췄습니다.');
}

function syncNow() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;   // 앞의 실행이 아직 돌고 있음
  try {
    const start = Date.now();
    const failed = {};
    while (Date.now() - start < TIME_LIMIT_MS) {
      const subs = rpc('task_sync_list', { p_key: SYNC_KEY, p_limit: 20 }).subs;
      const todo = subs.filter(function (s) { return !failed[s.id + ':' + s.version]; });
      if (!todo.length) break;
      for (let i = 0; i < todo.length; i++) {
        if (Date.now() - start > TIME_LIMIT_MS) return;
        try { moveOne(todo[i]); }
        catch (e) { failed[todo[i].id + ':' + todo[i].version] = true; Logger.log('옮기기 실패 ' + todo[i].student_no + ': ' + e); }
      }
    }
  } finally { lock.releaseLock(); }
}

// 제출 하나를 드라이브로
function moveOne(s) {
  let folder = null;
  if (s.folder) { try { folder = DriveApp.getFolderById(s.folder); if (folder.isTrashed()) folder = null; } catch (e) { folder = null; } }
  if (!folder) folder = child(child(child(rootFolder(), safe(s.task)), classOf(s.student_no)), safe(s.student_no + ' ' + (s.student_name || '')));
  // 다시 낸 경우: 예전 파일은 휴지통으로
  const old = folder.getFiles();
  while (old.hasNext()) old.next().setTrashed(true);

  const moved = [];
  const n = s.files.length;
  s.files.forEach(function (f, i) {
    const r = rpc('task_sync_file', { p_key: SYNC_KEY, p_file_id: f.id });
    if (!r.data) return;
    const label = f.kind === 'pen' ? '펜 풀이' : f.kind === 'photo' ? '사진' : '';
    const name = (n > 1 ? pad2(i + 1) + ' ' : '') + (label && f.kind !== 'file' ? label + ext(f.name, r.mime) : safe(f.name));
    const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.data), r.mime, name));
    moved.push({ id: f.id, drive_id: file.getId() });
  });
  if (String(s.body || '').trim()) folder.createFile('글.txt', s.body, MimeType.PLAIN_TEXT);

  const done = rpc('task_sync_done', { p_key: SYNC_KEY, p_sub_id: s.id, p_version: s.version, p_folder: folder.getId(), p_files: moved });
  if (done.status === 'ok') writeRow(s, folder);
  // 'changed' = 옮기는 사이 학생이 다시 냄 → 다음 차례에 새것으로 다시 옮김
}

// '제출 목록' 시트: 과제마다 시트 하나, 학생마다 한 줄 (다시 내면 그 줄을 고침)
function writeRow(s, folder) {
  const ss = sheetFile();
  const title = safe(s.task).slice(0, 90);
  let sh = ss.getSheetByName(title);
  if (!sh) {
    sh = ss.insertSheet(title);
    sh.appendRow(['반', '학번', '이름', '제출 시각', '파일 수', '글 (앞부분)', '폴더', '제출 횟수']);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 8).setFontWeight('bold');
    const first = ss.getSheetByName('시트1') || ss.getSheetByName('Sheet1');
    if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
  }
  const row = [classOf(s.student_no), s.student_no, s.student_name || '', new Date(s.submitted_at), s.files.length,
    String(s.body || '').replace(/\s+/g, ' ').slice(0, 100), folder.getUrl(), s.version];
  const nos = sh.getLastRow() > 1 ? sh.getRange(2, 2, sh.getLastRow() - 1, 1).getDisplayValues().map(function (r) { return r[0]; }) : [];
  const at = nos.indexOf(String(s.student_no));
  if (at >= 0) sh.getRange(at + 2, 1, 1, 8).setValues([row]);
  else sh.appendRow(row);
  sh.getRange(2, 2, Math.max(1, sh.getLastRow() - 1), 1).setNumberFormat('@');
  sh.getRange(2, 4, Math.max(1, sh.getLastRow() - 1), 1).setNumberFormat('yyyy-mm-dd hh:mm');
  if (sh.getLastRow() > 2) sh.getRange(2, 1, sh.getLastRow() - 1, 8).sort(2);
}

// ---------- 도우미 ----------
function rpc(name, body) {
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + ANON_KEY },
    payload: JSON.stringify(body),
  });
  const text = res.getContentText();
  if (res.getResponseCode() >= 300) throw new Error(name + ' ' + res.getResponseCode() + ': ' + text.slice(0, 300));
  const out = JSON.parse(text);
  if (out && out.error) throw new Error(out.error);
  return out;
}
function rootFolder() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('rootId');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* 새로 만듦 */ } }
  const f = child(DriveApp.getRootFolder(), ROOT_NAME);
  p.setProperty('rootId', f.getId());
  return f;
}
function sheetFile() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('sheetId');
  if (id) { try { if (!DriveApp.getFileById(id).isTrashed()) return SpreadsheetApp.openById(id); } catch (e) { /* 새로 만듦 */ } }
  const ss = SpreadsheetApp.create(SHEET_NAME);
  DriveApp.getFileById(ss.getId()).moveTo(rootFolder());
  p.setProperty('sheetId', ss.getId());
  return ss;
}
function child(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
// 학번 5자리(10203) → '1학년 2반'
function classOf(no) {
  no = String(no || '');
  return /^\d{5}$/.test(no) ? no[0] + '학년 ' + Number(no.slice(1, 3)) + '반' : '기타';
}
function safe(s) { return String(s || '').replace(/[\\/:*?"<>|]/g, ' ').trim() || '이름 없음'; }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function ext(name, mime) {
  const m = String(name || '').match(/\.[A-Za-z0-9]{1,5}$/);
  if (m) return m[0];
  return { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'application/pdf': '.pdf' }[mime] || '';
}
