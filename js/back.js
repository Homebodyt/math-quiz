// 휴대폰 뒤로 버튼(안드로이드 아래 메뉴 · 화면 가장자리 밀기) 처리 (2026-12 사용자 요청)
// 그냥 두면 뒤로 버튼 한 번에 앱이 꺼짐 → 앞 화면으로 가게 하고, 맨 처음 화면에서는 '종료할까요?'를 물어봄.
// 방법: 방문 기록(history)에 칸 하나(guard)를 더 깔아 둠. 뒤로 버튼을 누르면 그 칸이 빠지면서 popstate가 오고,
//      그때 할 일(창 닫기 · 앞 화면)을 한 뒤 칸을 다시 깔아 둠. 종료를 고르면 칸을 다시 깔지 않고 한 번 더 뒤로 감.
// onBack(): 앞 화면으로 갔으면 true, 이미 맨 처음 화면이면 false
export function setupBack(onBack) {
  const arm = () => { if (!history.state?.mqGuard) history.pushState({ mqGuard: 1 }, ''); };
  let leaving = false;
  arm();
  window.addEventListener('popstate', () => {
    if (leaving) return;
    // 열린 창(확인 창 · 고르기 창 등)이 있으면 그 창만 닫음
    const dlg = [...document.querySelectorAll('dialog[open]')].pop();
    if (dlg) {
      // Esc 키와 같게 'cancel'을 먼저 보냄 (창마다 취소할 때 할 일이 있음), 그래도 안 닫히면 닫음
      const ev = new Event('cancel', { cancelable: true });
      dlg.dispatchEvent(ev);
      if (!ev.defaultPrevented && dlg.open) dlg.close();
      arm(); return;
    }
    let moved = false;
    try { moved = onBack(); } catch { moved = false; }
    if (moved) { arm(); return; }
    if (!confirm('앱을 종료할까요?')) { arm(); return; }
    leaving = true;
    try { window.close(); } catch { /* 무시 */ }
    history.back();
    // 아직 꺼지지 않았으면(브라우저에 따라 막힘) 한 번 더 누르면 꺼진다고 알려 줌. 칸을 다시 깔지 않으므로 다음 뒤로 버튼은 그대로 종료
    setTimeout(() => {
      leaving = false;
      if (document.visibilityState === 'visible') toast('뒤로 버튼을 한 번 더 누르면 종료돼요');
    }, 500);
  });
  // 화면을 누를 때 칸이 빠져 있으면 다시 깔아 둠 (종료를 안 하고 계속 쓰는 경우)
  document.addEventListener('pointerdown', arm, true);
}
function toast(msg) {
  const el = document.createElement('div');
  el.textContent = msg;
  el.style.cssText = 'position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;'
    + 'background:#3a2f25;color:#fff;padding:10px 18px;border-radius:999px;font-size:.9rem;box-shadow:0 8px 20px -8px rgba(0,0,0,.5);white-space:nowrap;';
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}
