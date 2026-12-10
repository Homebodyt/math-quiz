// 전자칠판 필기 (049, 2026-12 사용자 요청: 발표 화면 위에 터치 · 펜 · 마우스(누른 채 끌기)로 바로 쓰기)
// 화면(host) 위에 투명한 캔버스를 겹침. 필기를 켠 동안만 눌림(끄면 아래 화면이 눌림).
// 좌표는 host 폭을 1000으로 본 정수 → 창 크기가 바뀌어도 같은 자리. 장마다 따로(key), 저장은 부르는 쪽이(store)
export const INK_COLORS = ['#1b1b1b', '#1d4ed8', '#c62828', '#f5c518'];   // 검정 · 파랑 · 빨강 · 형광펜
const HL = 3;                     // 형광펜 색 번호
export const WIDTHS = [2, 3.2, 5, 7.5, 11];   // 펜 굵기 5단계 (1000 기준, 2026-12 사용자 요청)
export const HL_WIDTHS = [12, 18, 24, 32, 42]; // 형광펜 굵기 (같은 단계)
const ERASE_R = 16;               // 지우개 반경 (1000 기준)
const STEP = 4;                   // 점 사이가 이보다 멀면 사이 점을 채움(지우개가 부분만 지우도록)

let savedW = 1;
try { const v = Number(localStorage.getItem('math-quiz-ink-width')); if (v >= 0 && v < WIDTHS.length && localStorage.getItem('math-quiz-ink-width') != null) savedW = v; } catch {}
export const inkTool = { color: 0, width: savedW, eraser: false };
export function setInkWidth(i) { inkTool.width = i; try { localStorage.setItem('math-quiz-ink-width', String(i)); } catch {} }

export class Ink {
  constructor(host, onChange) {
    this.host = host; this.onChange = onChange;
    this.c = document.createElement('canvas'); this.c.className = 'pv-ink';
    host.appendChild(this.c);
    this.ctx = this.c.getContext('2d');
    this.strokes = []; this.ops = []; this.key = null; this.on = false;
    this.active = null; this.raf = 0; this.W = 1;
    const on = (t, f) => this.c.addEventListener(t, f, { passive: false });
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e));
    on('pointercancel', (e) => this.up(e));
    on('contextmenu', (e) => e.preventDefault());
    on('touchstart', (e) => { if (this.on && e.cancelable) e.preventDefault(); });
    on('click', (e) => e.stopPropagation());   // 쓰는 동안 아래 화면(다음 장)이 눌리지 않게
    new ResizeObserver(() => this.layout()).observe(host);
    this.setOn(false);
  }
  // 장 바꾸기: list는 store에 있는 그 장의 획 배열(그대로 고쳐 씀)
  bind(key, list) { this.end(); this.key = key; this.strokes = list; this.ops = []; this.layout(); }
  setOn(on) { this.on = on; this.c.classList.toggle('on', on); if (!on) this.end(); }
  layout() {
    const h = this.host;
    this.c.style.height = '0px';   // 캔버스 자신이 칸 높이를 늘리지 않게 재기 전에 접음
    const W = Math.max(1, h.clientWidth), H = Math.max(h.clientHeight, h.scrollHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = W;
    this.c.style.width = W + 'px'; this.c.style.height = H + 'px';
    this.c.width = Math.round(W * dpr); this.c.height = Math.round(H * dpr);
    this.ctx.setTransform(dpr * W / 1000, 0, 0, dpr * W / 1000, 0, 0);
    this.redraw();
  }
  pt(e) { const r = this.c.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) / this.W) * 1000), Math.round(((e.clientY - r.top) / this.W) * 1000)]; }
  down(e) {
    if (!this.on || this.active != null || this.key == null) return;
    e.preventDefault();
    try { this.c.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    this.active = e.pointerId;
    if (inkTool.eraser) { this.ops.push({ before: this.copy() }); this.erase(this.pt(e)); this.cur = null; }
    else {
      const [x, y] = this.pt(e);
      this.cur = { c: inkTool.color, w: inkTool.color === HL ? HL_WIDTHS[inkTool.width] : WIDTHS[inkTool.width], p: [x, y] };
      this.strokes.push(this.cur); this.ops.push({ add: this.cur });
    }
    this.paint();
  }
  move(e) {
    if (e.pointerId !== this.active) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents?.() || [e];
    for (const ev of evs.length ? evs : [e]) {
      const q = this.pt(ev);
      if (inkTool.eraser) { this.erase(q); continue; }
      const p = this.cur.p, lx = p[p.length - 2], ly = p[p.length - 1];
      const d = Math.hypot(q[0] - lx, q[1] - ly);
      if (d < 1) continue;
      for (let k = 1; k < d / STEP; k++) p.push(Math.round(lx + ((q[0] - lx) * k * STEP) / d), Math.round(ly + ((q[1] - ly) * k * STEP) / d));
      p.push(q[0], q[1]);
    }
    this.paint();
  }
  up(e) { if (e.pointerId !== this.active) return; this.end(); }
  end() {
    if (this.active == null) return;
    this.active = null; this.cur = null;
    const last = this.ops[this.ops.length - 1];
    if (last?.before && JSON.stringify(last.before) === JSON.stringify(this.strokes)) this.ops.pop();   // 아무것도 안 지움
    this.onChange?.();
  }
  copy() { return this.strokes.map((s) => ({ ...s, p: [...s.p] })); }
  replace(xs) { this.strokes.splice(0, this.strokes.length, ...xs); }
  // 지우개: 원 안의 점만 빼고 남은 조각으로 나눔
  erase([x, y]) {
    const out = [];
    for (const s of this.strokes) {
      let cur = [], hit = false;
      const pieces = [];
      for (let i = 0; i < s.p.length; i += 2) {
        if (Math.hypot(s.p[i] - x, s.p[i + 1] - y) <= ERASE_R + s.w / 2) { hit = true; if (cur.length) pieces.push(cur); cur = []; }
        else cur.push(s.p[i], s.p[i + 1]);
      }
      if (cur.length) pieces.push(cur);
      if (!hit) out.push(s); else for (const p of pieces) out.push({ ...s, p });
    }
    if (out.length !== this.strokes.length || out.some((s, i) => s !== this.strokes[i])) this.replace(out);
  }
  undo() { const op = this.ops.pop(); if (!op) return false; if (op.add) { const i = this.strokes.indexOf(op.add); if (i >= 0) this.strokes.splice(i, 1); } else this.replace(op.before); this.redraw(); this.onChange?.(); return true; }
  clear() { if (!this.strokes.length) return; this.ops.push({ before: this.copy() }); this.replace([]); this.redraw(); this.onChange?.(); }
  paint() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.redraw(); }); }
  redraw() {
    const g = this.ctx;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.c.width, this.c.height); g.restore();
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const s of this.strokes) {
      g.globalAlpha = s.c === HL ? 0.38 : 1;
      g.strokeStyle = g.fillStyle = INK_COLORS[s.c] || INK_COLORS[0];
      g.lineWidth = s.w;
      const p = s.p;
      if (p.length <= 2) { g.beginPath(); g.arc(p[0], p[1], s.w / 2, 0, Math.PI * 2); g.fill(); continue; }
      g.beginPath(); g.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      g.lineTo(p[p.length - 2], p[p.length - 1]);
      g.stroke();
    }
    g.globalAlpha = 1;
  }
}
