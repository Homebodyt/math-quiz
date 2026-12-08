// 펜 풀이 칸 (수업 모드) — 아이패드(애플펜슬) · 갤럭시탭(S펜) · 손가락 · 마우스
// 저장 모양(글자): {"v":1,"h":높이,"s":[[색, x0, y0, dx1, dy1, dx2, dy2, …], …]}
//   좌표는 가로 1000칸 기준 정수(화면 크기와 상관없이 같은 그림), 두 번째 점부터는 앞 점과의 차이 → 작게 저장
//   한 문항 풀이가 보통 2~6KB
export const PAD_W = 1000;
export const PAD_COLORS = ['#1b1b1b', '#1d4ed8', '#c62828'];
const LINE = 3.2;          // 펜 굵기 (1000칸 기준)
const ERASE_R = 16;        // 지우개 반경 (문지른 부분만 지움)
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
      this.redraw();   // 지우개 동그라미 지우기
      if (a.removed) { this.undoStack.push(a.before); this.redoStack = []; this.onChange(); }
      return;
    }
    this.snapshot();
    this.strokes = [...this.strokes, a.stroke];
    this.redraw();
    this.onChange();
  }
  // 지우개: 문지른 부분만 지움 — 닿은 획은 지우개 원 밖에 남은 조각들로 나눔
  eraseAt([x, y]) {
    const a = this.active;
    // 빨리 문질러도 사이가 비지 않게 앞 위치와 사이를 촘촘히
    const spots = [];
    if (a.last) {
      const [lx, ly] = a.last, d = Math.hypot(x - lx, y - ly), n = Math.ceil(d / (ERASE_R / 2));
      for (let i = 1; i <= n; i++) spots.push([lx + ((x - lx) * i) / n, ly + ((y - ly) * i) / n]);
    } else spots.push([x, y]);
    a.last = [x, y];
    const R = ERASE_R, r2 = R * R;
    const near = (px, py) => spots.some(([sx, sy]) => (px - sx) ** 2 + (py - sy) ** 2 <= r2);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [sx, sy] of spots) { minX = Math.min(minX, sx - R); maxX = Math.max(maxX, sx + R); minY = Math.min(minY, sy - R); maxY = Math.max(maxY, sy + R); }
    let changed = false;
    const out = [];
    for (const st of this.strokes) {
      const pts = st.pts;
      // 빠른 거르기: 획 둘레 상자가 지우개 범위와 안 겹치면 그대로
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (let i = 0; i < pts.length; i += 2) { bx0 = Math.min(bx0, pts[i]); bx1 = Math.max(bx1, pts[i]); by0 = Math.min(by0, pts[i + 1]); by1 = Math.max(by1, pts[i + 1]); }
      if (bx1 + LINE < minX || bx0 - LINE > maxX || by1 + LINE < minY || by0 - LINE > maxY) { out.push(st); continue; }
      // 점 사이를 3칸 간격으로 채운 뒤, 지우개 안의 점을 빼고 남은 조각으로 나눔
      const dense = [pts[0], pts[1]];
      for (let i = 2; i < pts.length; i += 2) {
        const x0 = pts[i - 2], y0 = pts[i - 1], x1 = pts[i], y1 = pts[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3));
        for (let j = 1; j <= n; j++) dense.push(Math.round(x0 + ((x1 - x0) * j) / n), Math.round(y0 + ((y1 - y0) * j) / n));
      }
      let hit = false, run = [];
      const pieces = [];
      for (let i = 0; i < dense.length; i += 2) {
        if (near(dense[i], dense[i + 1])) { hit = true; if (run.length >= 4) pieces.push(run); run = []; }
        else run.push(dense[i], dense[i + 1]);
      }
      if (!hit) { out.push(st); continue; }
      if (run.length >= 4) pieces.push(run);
      changed = true;
      for (const pc of pieces) {   // 다시 줄이기 (너무 가까운 점 빼기)
        const q = [pc[0], pc[1]];
        for (let i = 2; i < pc.length; i += 2) {
          const last = i === pc.length - 2;
          if (!last && Math.hypot(pc[i] - q[q.length - 2], pc[i + 1] - q[q.length - 1]) < 2.5) continue;
          q.push(pc[i], pc[i + 1]);
        }
        out.push({ c: st.c, pts: q });
      }
    }
    if (changed) { this.strokes = out; a.removed = true; }
    this.redraw();
    // 지우개 위치 표시 (동그라미)
    const k = this.k, ctx = this.ctx;
    ctx.save(); ctx.strokeStyle = 'rgba(120,100,80,.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(x * k, y * k, R * k, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
}
