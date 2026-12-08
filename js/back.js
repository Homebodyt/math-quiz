// 휴대폰 뒤로 버튼(안드로이드 아래 메뉴 · 화면 가장자리 밀기) 처리 (2026-12 사용자 요청)
// 그냥 두면 뒤로 버튼 한 번에 앱이 꺼짐 → 앞 화면으로 가게 하고, 맨 처음 화면에서는 '종료할까요?'를 물어봄.
//
// 방법 1 (크롬 · 삼성 인터넷 새 버전): CloseWatcher — 뒤로 버튼을 방문 기록 대신 이 '감시자'가 받음.
//   감시자 하나를 늘 켜 두고, 뒤로 버튼이 오면(close) 할 일을 한 뒤 새 감시자를 다시 켬.
//   (뒤로 버튼으로 하나가 닫힌 뒤 새로 하나 만드는 것은 화면을 누르지 않아도 됨)
//   종료 안내가 떠 있는 동안은 감시자를 끔 → 다음 뒤로 버튼은 그대로 앱 종료.
// 방법 2 (CloseWatcher가 없는 브라우저): 방문 기록에 칸(guard)을 깔아 두고 popstate를 받음.
//   크롬 규칙: 화면을 누르지 않고 만든 칸 · 한 번 누를 때 둘째 칸부터는 뒤로 버튼이 건너뜀
//   → 누를 때(click · keydown)마다 칸 하나씩, GUARDS개까지.
//   (방법 2만 썼을 때 사용자 폰에서 '종료할까요?'가 떴다 안 떴다 해서 방법 1을 먼저 씀)
// 홈 화면에 설치한 앱은 스스로 꺼질 수 없음(브라우저가 막음, [종료] 버튼을 눌러도 뒤로 버튼을 또 눌러야 꺼졌음)
//   → 종료 안내는 '뒤로 버튼을 한 번 더 누르면 종료돼요' + [계속 쓰기].
// onBack(): 앞 화면으로 갔으면 true, 이미 맨 처음 화면이면 false
const GUARDS = 3;
const depth = () => history.state?.mqGuard || 0;
export function setupBack(onBack) {
  let watcher = null, asking = false, leaving = false, dlgClosedAt = 0;
  const useWatcher = typeof window.CloseWatcher === 'function';

  // 화면을 누르지 않고 연 창은 감시자와 한 묶음이라 뒤로 버튼에 같이 닫힘 → 그때는 창만 닫은 것으로 봄
  document.addEventListener('close', (e) => { if (e.target.tagName === 'DIALOG') dlgClosedAt = Date.now(); }, true);

  // 열린 창(확인 창 · 고르기 창 등)이 있으면 그 창만 닫음. 닫았으면 true
  function closeOpenDialog() {
    const dlg = [...document.querySelectorAll('dialog[open]')].pop();
    if (!dlg) return false;
    // Esc 키와 같게 'cancel'을 먼저 보냄 (창마다 취소할 때 할 일이 있음), 그래도 안 닫히면 닫음
    const ev = new Event('cancel', { cancelable: true });
    dlg.dispatchEvent(ev);
    if (!ev.defaultPrevented && dlg.open) dlg.close();
    return true;
  }
  function handleBack() {
    if (asking) { hideExit(); return; }
    if (closeOpenDialog()) return;
    if (Date.now() - dlgClosedAt < 150) return;
    let moved = false;
    try { moved = onBack(); } catch { moved = false; }
    if (!moved) showExit();
  }

  // ── 종료 안내 (dialog가 아닌 그냥 칸: 모달 dialog는 그 자체가 뒤로 버튼을 받아서 앱이 안 꺼짐)
  let box = null;
  function showExit() {
    if (!box) {
      box = document.createElement('div');
      box.className = 'exit-box';
      box.innerHTML = '<div class="exit-card" role="alertdialog" aria-label="앱 종료"><p class="exit-q">앱을 종료할까요?</p>'
        + '<p class="exit-hint">뒤로 버튼을 <b>한 번 더</b> 누르면 종료돼요</p>'
        + '<div class="exit-btns"><button type="button" class="primary" data-exit="0">계속 쓰기</button></div></div>';
      document.body.appendChild(box);
      box.addEventListener('click', (e) => { if (e.target === box || e.target.closest('[data-exit]')) hideExit(); });
    }
    asking = true;
    box.hidden = false;
    if (useWatcher) { if (watcher) { watcher.destroy(); watcher = null; } }   // 다음 뒤로 버튼 = 종료
    else {
      const d = depth();   // 깔아 둔 칸을 모두 빼서 다음 뒤로 버튼 = 종료
      if (d) { leaving = true; history.go(-d); setTimeout(() => { leaving = false; }, 400); }
    }
  }
  function hideExit() {
    asking = false;
    if (box) box.hidden = true;
    if (useWatcher) watch();
  }

  // ── 방법 1
  function watch() {
    if (watcher) return;
    try {
      watcher = new window.CloseWatcher();
      watcher.onclose = () => { watcher = null; handleBack(); if (!asking) watch(); };
    } catch { watcher = null; }
  }
  if (useWatcher) { watch(); return; }
  // ── 방법 2
  const arm = () => { const d = depth(); if (d < GUARDS) history.pushState({ mqGuard: d + 1 }, ''); };
  for (const t of ['click', 'keydown']) document.addEventListener(t, () => { if (!leaving && !asking) arm(); }, true);
  window.addEventListener('popstate', () => { if (!leaving) handleBack(); });
}
