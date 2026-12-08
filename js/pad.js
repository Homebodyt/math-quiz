// 펜 풀이 칸 (수업 모드) — 아이패드(애플펜슬) · 갤럭시탭(S펜) · 손가락 · 마우스
// 저장 모양(글자): {"v":1,"h":높이,"s":[[색, x0, y0, dx1, dy1, dx2, dy2, …], …]}
//   좌표는 가로 1000칸 기준 정수(화면 크기와 상관없이 같은 그림), 두 번째 점부터는 앞 점과의 차이 → 작게 저장
//   한 문항 풀이가 보통 2~6KB
export const PAD_W = 1000;
export const PAD_COLORS = ['#1b1b1b', '#1d4ed8', '#c62828'];
const LINE = 3.2;          // 펜 굵기 (1000칸 기준)
const ERASE_R = 14;        // 지우개 반경
const GROW = 600;          // [칸 늘리기] 한 번에 늘어나는 높이
const MAX_H = 4200;
const MIN_STEP = 1.6;      // 이보다 가까운 점은 버림 (데이터 줄이기)

// 바탕(학생이 고름, 기기에 기억): 화면에만 보이고 풀이 그림에는 저장 안 됨
export const PAD_BGS = [['plain', '민무늬'], ['line', '줄'], ['grid', '모눈']];
const BG_KEY = 'math-quiz-pad-bg';
export function padBg() { const v = localStorage.getItem(BG_KEY); return PAD_BGS.some(([k]) => k === v) ? v : 'line'; }
export function nextPadBg() {
  const i = PAD_BGS.findIndex(([k]) => k === padBg());
  const v = PAD_BGS[(i + 1) % PAD_BGS.length][0];
  localStorage.setItem(BG_KEY, v);
  return v;
}
export const padBgName = (v = padBg()) => (PAD_BGS.find(([k]) => k === v) || PAD_BGS[1])[1];
const BG_LINE = '#e9edf2';

// ---------- 저장 모양 ↔ 획 ----------
export function parseWork(str) {
  try {
    const d = typeof str === 'string' ? JSON.parse(str) : str;
    if (!d || !Array.isArray(d.s)) return { h: 0, strokes: [] };
    const strokes = d.s.filter((a) => Array.isArray(a) && a.length >= 3).map((a) => {
      const pts = [a[1], a[2]];
      for (let i = 3; i + 1 < a.length; i += 2) pts.push(pts[pts.length - 2] + a[i], pts[pts.length - 1] + a[i + 1]);
      return { c: a[0] | 0, pts };
    });
    return { h: Number(d.h) || 0, strokes };
  } catch { return { h: 0, strokes: [] }; }
}
export function serializeWork(h, strokes) {
  if (!strokes.length) return '';
  const s = strokes.map(({ c, pts }) => {
    const a = [c, pts[0], pts[1]];
    for (let i = 2; i < pts.length; i += 2) a.push(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
    return a;
  });
  return JSON.stringify({ v: 1, h: Math.round(h), s });
}
export const workIsEmpty = (str) => !str || parseWork(str).strokes.length === 0;
function contentBottom(strokes) {
  let m = 0;
  for (const { pts } of strokes) for (let i = 1; i < pts.length; i += 2) if (pts[i] > m) m = pts[i];
  return m;
}

// 획 그리기 (점 사이는 부드러운 곡선)
function drawStroke(ctx, { c, pts }, k) {
  ctx.strokeStyle = ctx.fillStyle = PAD_COLORS[c] || PAD_COLORS[0];
  ctx.lineWidth = LINE * k;
  if (pts.length <= 2) { ctx.beginPath(); ctx.arc(pts[0] * k, pts[1] * k, (LINE * k) / 1.6, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.beginPath();
  ctx.moveTo(pts[0] * k, pts[1] * k);
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
    ctx.quadraticCurveTo(pts[i] * k, pts[i + 1] * k, mx * k, my * k);
  }
  ctx.lineTo(pts[pts.length - 2] * k, pts[pts.length - 1] * k);
  ctx.stroke();
}
function drawAll(ctx, strokes, k) {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const s of strokes) drawStroke(ctx, s, k);
}

// 작은 그림(교사 화면 · 결과 화면): 가로 cssW px, 쓴 부분까지만(최대 maxH px)
export function drawWorkThumb(canvas, str, cssW, maxH = Infinity) {
  const { strokes } = parseWork(str);
  const k = cssW / PAD_W;
  const cssH = Math.max(60, Math.min(maxH, (contentBottom(strokes) + 30) * k));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  drawAll(ctx, strokes, k);
  return strokes.length;
}

// ---------- 쓰는 칸 ----------
// wrap: 세로로 스크롤되는 상자(안에 canvas 하나). onChange(): 획이 바뀔 때마다
export class Pad {
  constructor(wrap, canvas, onChange) {
    this.wrap = wrap; this.canvas = canvas; this.onChange = onChange;
    this.ctx = canvas.getContext('2d');
    this.strokes = []; this.h = 0; this.undoStack = []; this.redoStack = [];
    this.tool = 'pen'; this.color = 0;
    // 펜을 한 번이라도 쓰면 그 뒤로 손가락은 그리지 않고 칸을 움직임(손바닥이 닿아도 안 그려짐)
    this.penSeen = localStorage.getItem('math-quiz-pen') === '1';
    this.active = null;
    canvas.style.touchAction = 'none';
    const on = (t, f) => canvas.addEventListener(t, f, { passive: false });
    on('pointerdown', (e) => this.down(e));
    on('pointermove', (e) => this.move(e));
    on('pointerup', (e) => this.up(e));
    on('pointercancel', (e) => this.up(e));
    on('contextmenu', (e) => e.preventDefault());
    on('touchstart', (e) => { if (e.cancelable) e.preventDefault(); });   // 아이패드: 확대 · 돋보기 · 글자 선택 막기
    new ResizeObserver(() => this.layout()).observe(wrap);
  }
  load(str) {
    const { h, strokes } = parseWork(str);
    this.strokes = strokes; this.h = h; this.undoStack = []; this.redoStack = [];
    this.wrap.scrollTop = 0;
    this.layout();
  }
  data() { return serializeWork(this.h, this.strokes); }
  isEmpty() { return this.strokes.length === 0; }
  setTool(t) { this.tool = t; }
  setColor(c) { this.color = c; this.tool = 'pen'; }
  get k() { return this.wrap.clientWidth / PAD_W; }
  layout() {
    const cssW = this.wrap.clientWidth;
    if (!cssW) return;
    const k = cssW / PAD_W;
    this.h = Math.min(MAX_H, Math.max(this.h, Math.ceil(this.wrap.clientHeight / k), contentBottom(this.strokes) + 40));
    const cssH = this.h * k;
    // 아이패드는 캔버스가 너무 크면 안 그려짐 → 점 개수 제한
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12e6 / (cssW * cssH)));
    this.dpr = dpr;
    this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
    this.canvas.style.width = cssW + 'px'; this.canvas.style.height = cssH + 'px';
    this.applyBg();
    this.redraw();
  }
  applyBg() {
    const st = this.canvas.style, k = this.k, bg = padBg();
    if (!k) return;
    if (bg === 'plain') { st.backgroundImage = 'none'; return; }
    const down = `linear-gradient(to bottom, transparent calc(100% - 1px), ${BG_LINE} calc(100% - 1px))`;
    if (bg === 'line') { st.backgroundImage = down; st.backgroundSize = `100% ${Math.round(48 * k)}px`; return; }
    const g = Math.max(12, Math.round(32 * k));   // 모눈 한 칸
    st.backgroundImage = `${down}, linear-gradient(to right, transparent calc(100% - 1px), ${BG_LINE} calc(100% - 1px))`;
    st.backgroundSize = `${g}px ${g}px`;
  }
  redraw() {
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    drawAll(ctx, this.strokes, this.k);
  }
  grow() {
    if (this.h >= MAX_H) return false;
    this.h = Math.min(MAX_H, this.h + GROW);
    this.layout();
    this.wrap.scrollTo({ top: this.wrap.scrollHeight, behavior: 'smooth' });
    return true;
  }
  snapshot() { this.undoStack.push(this.strokes.slice()); if (this.undoStack.length > 80) this.undoStack.shift(); this.redoStack = []; }
  undo() { if (!this.undoStack.length) return; this.redoStack.push(this.strokes); this.strokes = this.undoStack.pop(); this.redraw(); this.onChange(); }
  redo() { if (!this.redoStack.length) return; this.undoStack.push(this.strokes); this.strokes = this.redoStack.pop(); this.redraw(); this.onChange(); }
  clear() { if (!this.strokes.length) return; this.snapshot(); this.strokes = []; this.redraw(); this.onChange(); }
  pos(e) {
    const r = this.canvas.getBoundingClientRect(), k = this.k;
    return [Math.round((e.clientX - r.left) / k), Math.round((e.clientY - r.top) / k)];
  }
  down(e) {
    if (e.cancelable) e.preventDefault();
    if (this.active) return;
    if (e.pointerType === 'pen' && !this.penSeen) { this.penSeen = true; localStorage.setItem('math-quiz-pen', '1'); }
    // 손 도구, 또는 펜을 쓰는 기기에서 손가락 → 칸 움직이기
    const scroll = this.tool === 'hand' || (e.pointerType === 'touch' && this.penSeen);
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    if (scroll) { this.active = { id: e.pointerId, scroll: true, y: e.clientY }; return; }
    const erase = this.tool === 'eraser' || (e.buttons & 32) === 32;   // 펜 뒤쪽 지우개 버튼
    this.active = { id: e.pointerId, erase, removed: false, before: this.strokes.slice() };
    if (erase) { this.eraseAt(this.pos(e)); return; }
    const [x, y] = this.pos(e);
    this.active.stroke = { c: this.color, pts: [x, y] };
    this.ctx.lineCap = 'round'; this.ctx.lineJoin = 'round';
    drawStroke(this.ctx, this.active.stroke, this.k);
  }
  move(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    if (e.cancelable) e.preventDefault();
    if (a.scroll) { this.wrap.scrollTop -= e.clientY - a.y; a.y = e.clientY; return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const p = this.pos(ev);
      if (a.erase) { this.eraseAt(p); continue; }
      const pts = a.stroke.pts, lx = pts[pts.length - 2], ly = pts[pts.length - 1];
      if (Math.hypot(p[0] - lx, p[1] - ly) < MIN_STEP) continue;
      pts.push(p[0], p[1]);
      const k = this.k, ctx = this.ctx;
      ctx.strokeStyle = PAD_COLORS[a.stroke.c]; ctx.lineWidth = LINE * k;
      ctx.beginPath(); ctx.moveTo(lx * k, ly * k); ctx.lineTo(p[0] * k, p[1] * k); ctx.stroke();
    }
    // 아래 끝 가까이 쓰면 칸이 저절로 늘어남
    if (!a.erase && a.stroke) {
      const y = a.stroke.pts[a.stroke.pts.length - 1];
      if (y > this.h - 60 && this.h < MAX_H) { this.h = Math.min(MAX_H, this.h + GROW); this.layout(); drawStroke(this.ctx, a.stroke, this.k); }
    }
  }
  up(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    this.active = null;
    if (a.scroll) return;
    if (a.erase) {
      if (a.removed) { this.undoStack.push(a.before); this.redoStack = []; this.onChange(); }
      return;
    }
    this.snapshot();
    this.strokes = [...this.strokes, a.stroke];
    this.redraw();
    this.onChange();
  }
  eraseAt([x, y]) {
    const r2 = ERASE_R * ERASE_R;
    const hit = (pts) => {
      for (let i = 0; i < pts.length; i += 2) {
        const ax = pts[i], ay = pts[i + 1];
        const bx = pts[i + 2] ?? ax, by = pts[i + 3] ?? ay;
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
        const qx = ax + t * dx - x, qy = ay + t * dy - y;
        if (qx * qx + qy * qy <= r2) return true;
      }
      return false;
    };
    const left = this.strokes.filter((s) => !hit(s.pts));
    if (left.length !== this.strokes.length) { this.strokes = left; this.active.removed = true; this.redraw(); }
  }
}
