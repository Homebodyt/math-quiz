// 휴대폰 뒤로 버튼(안드로이드 아래 메뉴 · 화면 가장자리 밀기) 처리 (2026-12 사용자 요청)
// 그냥 두면 뒤로 버튼 한 번에 앱이 꺼짐 → 앞 화면으로 가게 하고, 맨 처음 화면에서는 '종료할까요?'를 물어봄.
// 방법: 방문 기록(history)에 칸(guard)을 몇 개 깔아 둠. 뒤로 버튼을 누르면 칸이 하나 빠지면서 popstate가 오고,
//      그때 할 일(창 닫기 · 앞 화면)을 함.
// 주의(크롬 규칙): 화면을 누르지 않은 상태에서 만든 칸은 뒤로 버튼이 건너뜀 → 앱이 바로 꺼짐.
//      그래서 칸은 학생이 화면을 누를 때(click · touchend · keydown)만 만들고, 한 번에 여러 개(GUARDS) 깔아 둠
//      → 화면을 안 누르고 뒤로 버튼을 여러 번 눌러도 칸이 남아 있음.
// onBack(): 앞 화면으로 갔으면 true, 이미 맨 처음 화면이면 false
const GUARDS = 3;
const depth = () => history.state?.mqGuard || 0;
export function setupBack(onBack) {
  const arm = () => { for (let d = depth(); d < GUARDS; d++) history.pushState({ mqGuard: d + 1 }, ''); };
  let leaving = false;
  for (const t of ['click', 'touchend', 'keydown']) document.addEventListener(t, () => { if (!leaving) arm(); }, true);
  window.addEventListener('popstate', () => {
    if (leaving) return;
    // 열린 창(확인 창 · 고르기 창 등)이 있으면 그 창만 닫음
    const dlg = [...document.querySelectorAll('dialog[open]')].filter((d) => d.id !== 'dlg-exit').pop();
    if (dlg) {
      // Esc 키와 같게 'cancel'을 먼저 보냄 (창마다 취소할 때 할 일이 있음), 그래도 안 닫히면 닫음
      const ev = new Event('cancel', { cancelable: true });
      dlg.dispatchEvent(ev);
      if (!ev.defaultPrevented && dlg.open) dlg.close();
      return;
    }
    let moved = false;
    try { moved = onBack(); } catch { moved = false; }
    if (!moved) askExit();
  });
  // '앱을 종료할까요?' 창 (브라우저 기본 확인 창은 뒤로 버튼 중에 막히는 폰이 있어 직접 만듦)
  function askExit() {
    let dlg = document.getElementById('dlg-exit');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'dlg-exit';
      dlg.className = 'exit-dlg';
      dlg.innerHTML = '<p class="exit-q">앱을 종료할까요?</p><div class="exit-btns"><button type="button" class="soft" data-exit="0">계속 쓰기</button><button type="button" class="primary" data-exit="1">종료</button></div>';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-exit]');
        if (!b) return;
        dlg.close();
        if (b.dataset.exit === '1') exitApp();
      });
    }
    if (!dlg.open) dlg.showModal();
  }
  function exitApp() {
    leaving = true;
    try { window.close(); } catch { /* 무시 */ }
    // 깔아 둔 칸을 모두 빼고(맨 처음 칸으로), 한 번 더 뒤로 → 앱 밖으로 (브라우저 탭이면 앞 사이트로)
    const d = depth();
    if (d) history.go(-d);
    setTimeout(() => {
      history.back();
      // 아직 그대로면(설치한 앱은 스스로 못 끔) 다음 뒤로 버튼은 칸이 없으므로 바로 종료됨
      setTimeout(() => {
        leaving = false;
        if (document.visibilityState === 'visible') toast('뒤로 버튼을 한 번 더 누르면 종료돼요');
      }, 400);
    }, d ? 250 : 0);
  }
}
function toast(msg) {
  const el = document.createElement('div');
  el.textContent = msg;
  el.style.cssText = 'position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;'
    + 'background:#3a2f25;color:#fff;padding:10px 18px;border-radius:999px;font-size:.9rem;box-shadow:0 8px 20px -8px rgba(0,0,0,.5);white-space:nowrap;';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}
