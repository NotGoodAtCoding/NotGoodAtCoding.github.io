// Shared helpers, Canvas 2D primitives, ring buffers, and simulation loop

export const COLORS = {
  bg: '#0b0e14',
  panel: '#121722',
  panelBorder: '#242c3d',
  grid: 'rgba(148, 163, 184, 0.12)',
  axis: 'rgba(148, 163, 184, 0.35)',
  text: '#e2e8f0',
  muted: '#94a3b8',
  target: '#f59e0b',
  primary: '#38bdf8',
  accent: '#60a5fa',
  good: '#34d399',
  warn: '#fbbf24',
  danger: '#f87171',
  purple: '#a78bfa',
};

export const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
export const FONT_SANS = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.data = new Array(capacity);
    this.head = 0;
    this.count = 0;
  }

  push(value) {
    this.data[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) this.count += 1;
  }

  clear() {
    this.head = 0;
    this.count = 0;
  }

  get length() {
    return this.count;
  }

  get(index) {
    if (index < 0 || index >= this.count) return undefined;
    const start = (this.head - this.count + this.capacity) % this.capacity;
    return this.data[(start + index) % this.capacity];
  }

  latest() {
    if (this.count === 0) return undefined;
    return this.data[(this.head - 1 + this.capacity) % this.capacity];
  }
}

export function setupCanvas(canvas, onResize) {
  const ctx = canvas.getContext('2d');
  const state = { width: 800, height: 450, dpr: 1 };

  function updateSize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    state.width = width;
    state.height = height;
    state.dpr = dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (onResize) onResize(state);
  }

  updateSize();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(updateSize);
    ro.observe(canvas);
  } else {
    window.addEventListener('resize', updateSize);
  }

  return () => ({ ctx, width: state.width, height: state.height, dpr: state.dpr });
}

export function createSimLoop({ canvas, step, render, fixedDt = 1 / 120, maxFrameDt = 0.05 }) {
  let getCanvasInfo = null;
  let visible = true;
  let rafId = 0;
  let lastTime = 0;
  let acc = 0;

  function drawNow() {
    if (!getCanvasInfo) return;
    const info = getCanvasInfo();
    render(info.ctx, info.width, info.height);
  }

  getCanvasInfo = setupCanvas(canvas, drawNow);

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        const nextVisible = entry ? entry.isIntersecting : true;
        if (nextVisible && !visible) {
          visible = true;
          lastTime = 0;
          schedule();
        } else if (!nextVisible) {
          visible = false;
        }
      },
      { threshold: 0.02 }
    );
    io.observe(canvas);
  }

  function frame(now) {
    rafId = 0;
    if (!visible) return;

    if (lastTime === 0) {
      lastTime = now;
    } else {
      const frameDt = Math.min(maxFrameDt, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      acc += frameDt;
      while (acc >= fixedDt) {
        step(fixedDt);
        acc -= fixedDt;
      }
    }

    drawNow();
    schedule();
  }

  function schedule() {
    if (!rafId && visible) {
      rafId = requestAnimationFrame(frame);
    }
  }

  drawNow();
  schedule();

  return {
    resetAccumulator() {
      acc = 0;
      lastTime = 0;
      drawNow();
    },
    drawNow,
  };
}

export function attachCanvasDrag(canvas, { onStart, onMove, onEnd }) {
  let activePointerId = null;

  function toLocal(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pos = toLocal(e);
    if (onStart && onStart(pos, e) === false) return;
    activePointerId = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {
      // Ignore if pointer capture is unavailable
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (activePointerId !== e.pointerId) return;
    if (onMove) onMove(toLocal(e), e);
  });

  function finish(e) {
    if (activePointerId !== e.pointerId) return;
    activePointerId = null;
    if (onEnd) onEnd(toLocal(e), e);
  }

  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
}

export function drawArrow(ctx, x1, y1, x2, y2, color, lineWidth = 2, headLen = 7) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return;
  const ux = dx / len;
  const uy = dy / len;
  const actualHead = Math.min(headLen, len * 0.45);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - ux * actualHead * 0.65, y2 - uy * actualHead * 0.65);
  ctx.stroke();

  const px = -uy;
  const py = ux;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * actualHead + px * actualHead * 0.45, y2 - uy * actualHead + py * actualHead * 0.45);
  ctx.lineTo(x2 - ux * actualHead - px * actualHead * 0.45, y2 - uy * actualHead - py * actualHead * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawPanel(ctx, x, y, w, h, title) {
  ctx.save();
  ctx.fillStyle = COLORS.panel;
  ctx.strokeStyle = COLORS.panelBorder;
  ctx.lineWidth = 1;
  roundRect(ctx, x, y, w, h, 6);
  ctx.fill();
  ctx.stroke();

  if (title) {
    ctx.fillStyle = COLORS.muted;
    ctx.font = `600 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(title, x + 10, y + 8);
  }
  ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawStripChart(ctx, rect, opts) {
  const {
    title = '',
    min = 0,
    max = 1,
    traces = [],
    refLines = [],
    yTicks = 3,
    unit = '',
    windowSamples = 300,
  } = opts;

  const { x, y, w, h } = rect;
  drawPanel(ctx, x, y, w, h, title);

  const padL = 42;
  const padR = 12;
  const padT = title ? 26 : 12;
  const padB = 14;
  const plotW = Math.max(20, w - padL - padR);
  const plotH = Math.max(20, h - padT - padB);
  const px = x + padL;
  const py = y + padT;
  const span = Math.max(1e-6, max - min);

  const mapY = (v) => py + plotH - clamp((v - min) / span, -0.05, 1.05) * plotH;

  ctx.save();
  // Horizontal grid + labels
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < yTicks; i++) {
    const frac = yTicks === 1 ? 0.5 : i / (yTicks - 1);
    const val = min + frac * span;
    const gy = py + plotH - frac * plotH;
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, gy);
    ctx.lineTo(px + plotW, gy);
    ctx.stroke();

    ctx.fillStyle = COLORS.muted;
    const label = Math.abs(val) >= 10 ? val.toFixed(0) : val.toFixed(1);
    ctx.fillText(unit ? `${label}${unit}` : label, px - 5, gy);
  }

  // Plot border
  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(px, py, plotW, plotH);

  // Clip plot region
  ctx.beginPath();
  ctx.rect(px, py, plotW, plotH);
  ctx.clip();

  // Reference lines
  for (const ref of refLines) {
    const ry = mapY(ref.value);
    ctx.save();
    ctx.strokeStyle = ref.color || COLORS.target;
    ctx.lineWidth = ref.width || 1.25;
    if (ref.dash) ctx.setLineDash(ref.dash);
    ctx.beginPath();
    ctx.moveTo(px, ry);
    ctx.lineTo(px + plotW, ry);
    ctx.stroke();
    ctx.restore();
  }

  // Traces
  for (const trace of traces) {
    const buf = trace.buffer;
    if (!buf || buf.length < 2) continue;
    const n = buf.length;
    const totalSlots = Math.max(windowSamples, n);
    ctx.save();
    ctx.strokeStyle = trace.color || COLORS.primary;
    ctx.lineWidth = trace.width || 1.8;
    if (trace.dash) ctx.setLineDash(trace.dash);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const tx = px + ((totalSlots - n + i) / (totalSlots - 1)) * plotW;
      const ty = mapY(buf.get(i));
      if (i === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // Legend top-right
  const legendItems = traces.filter((t) => t.label);
  if (legendItems.length > 0) {
    ctx.save();
    ctx.font = `10px ${FONT_MONO}`;
    ctx.textBaseline = 'top';
    let lx = x + w - 10;
    const ly = y + 8;
    for (let i = legendItems.length - 1; i >= 0; i--) {
      const item = legendItems[i];
      const tw = ctx.measureText(item.label).width;
      lx -= tw;
      ctx.fillStyle = COLORS.text;
      ctx.textAlign = 'left';
      ctx.fillText(item.label, lx, ly);
      lx -= 14;
      ctx.strokeStyle = item.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx, ly + 5);
      ctx.lineTo(lx + 10, ly + 5);
      ctx.stroke();
      lx -= 10;
    }
    ctx.restore();
  }
}

export function bindSegGroup(buttons, onSelect) {
  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      const val = btn.dataset.value;
      for (const b of buttons) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      }
      onSelect(val, btn);
    });
  }
}
