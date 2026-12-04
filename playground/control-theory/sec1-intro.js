import {
  COLORS,
  FONT_MONO,
  RingBuffer,
  attachCanvasDrag,
  bindSegGroup,
  clamp,
  createSimLoop,
  drawArrow,
  drawPanel,
  drawStripChart,
  roundRect,
} from './sim-utils.js';

const K_DRAIN = 0.45;
const A_PIPE = 0.85;
const LEAK_RATE = 0.30;
const H_MAX = 1.35;
const SAMPLE_WINDOW = 360; // 12 s at 30 Hz

export function createSec1Model() {
  return {
    mode: 'open', // 'open' | 'direct' | 'indirect'
    manualU: 0.32,
    gain: 1.6,
    target: 0.70,
    leakOn: false,
    h1: 0.25,
    h2: 0.25,
    u: 0.32,
    err: 0.45,
    t: 0,
    sampleAcc: 0,
    histY: new RingBuffer(SAMPLE_WINDOW),
    histTarget: new RingBuffer(SAMPLE_WINDOW),
    histH1: new RingBuffer(SAMPLE_WINDOW),
  };
}

export function resetSec1Model(s) {
  s.h1 = 0.25;
  s.h2 = 0.25;
  s.u = s.mode === 'open' ? s.manualU : 0;
  s.err = s.target - s.h2;
  s.t = 0;
  s.sampleAcc = 0;
  s.histY.clear();
  s.histTarget.clear();
  s.histH1.clear();
  s.histY.push(s.h2);
  s.histTarget.push(s.target);
  s.histH1.push(s.h1);
}

export function stepSec1Model(s, dt) {
  const d = s.leakOn ? LEAK_RATE : 0;

  if (s.mode === 'open') {
    s.u = clamp(s.manualU, 0, 1.4);
    s.err = s.target - s.h2;
    const dh = s.u - K_DRAIN * s.h2 - d;
    s.h2 = clamp(s.h2 + dh * dt, 0, H_MAX);
    s.h1 = s.h2;
  } else if (s.mode === 'direct') {
    s.err = s.target - s.h2;
    s.u = clamp(s.gain * s.err, 0, 1.4);
    const dh = s.u - K_DRAIN * s.h2 - d;
    s.h2 = clamp(s.h2 + dh * dt, 0, H_MAX);
    s.h1 = s.h2;
  } else {
    // Indirect: controller sees h2, acts on upper tank h1, which drains into h2
    s.err = s.target - s.h2;
    s.u = clamp(s.gain * s.err, 0, 1.6);
    const dh1 = s.u - A_PIPE * s.h1;
    const dh2 = A_PIPE * s.h1 - K_DRAIN * s.h2 - d;
    s.h1 = clamp(s.h1 + dh1 * dt, 0, H_MAX);
    s.h2 = clamp(s.h2 + dh2 * dt, 0, H_MAX);
  }

  s.t += dt;
  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    s.histY.push(s.h2);
    s.histTarget.push(s.target);
    s.histH1.push(s.h1);
  }
}

export function initSection1(rootEl) {
  const s = createSec1Model();
  resetSec1Model(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 1 · Tank System &amp; Feedback Architecture</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Control architecture">
          <button type="button" class="seg-btn" data-mode="open" data-value="open" aria-pressed="true">Open-Loop</button>
          <button type="button" class="seg-btn" data-mode="direct" data-value="direct" aria-pressed="false">Direct Feedback</button>
          <button type="button" class="seg-btn" data-mode="indirect" data-value="indirect" aria-pressed="false">Indirect Feedback</button>
        </div>
        <button type="button" class="sim-btn warn-btn" data-role="leak" aria-pressed="false">Leak Disturbance</button>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="sim-canvas-wrap">
      <canvas aria-label="Interactive tank feedback simulation"></canvas>
    </div>
    <div class="sim-controls">
      <label class="ctrl-group">
        <span class="ctrl-label">
          <span data-role="primary-label">Manual Input u</span>
          <span class="ctrl-val" data-role="primary-val">0.32</span>
        </span>
        <input type="range" data-role="primary-slider" min="0" max="1.0" step="0.01" value="0.32">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label">
          <span>Target Level r (or drag line)</span>
          <span class="ctrl-val" data-role="target-val">0.70 m</span>
        </span>
        <input type="range" data-role="target-slider" min="0.15" max="1.15" step="0.01" value="0.70">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>In <strong>Open-Loop</strong>, tune <code>u</code> to reach <code>0.70 m</code> (steady state is <code>u / 0.45 ≈ 0.315</code>), then click <strong>Leak Disturbance</strong> — without feedback, the level collapses.</li>
        <li>Switch to <strong>Direct Feedback</strong> and toggle the leak again: the controller senses the drop and automatically increases inflow <code>u</code>.</li>
        <li>Switch to <strong>Indirect Feedback</strong> and raise Gain <code>K</code> toward <code>4.0</code>: because water must travel through the upper tank first, delayed feedback creates overshoot and oscillation.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const modeBtns = [...rootEl.querySelectorAll('[data-mode]')];
  const leakBtn = rootEl.querySelector('[data-role="leak"]');
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const primaryLabel = rootEl.querySelector('[data-role="primary-label"]');
  const primaryVal = rootEl.querySelector('[data-role="primary-val"]');
  const primarySlider = rootEl.querySelector('[data-role="primary-slider"]');
  const targetVal = rootEl.querySelector('[data-role="target-val"]');
  const targetSlider = rootEl.querySelector('[data-role="target-slider"]');

  let dragBounds = { tankY: 0, tankH: 1, inRightPane: false };
  let draggingTarget = false;

  function syncPrimarySlider() {
    if (s.mode === 'open') {
      primaryLabel.textContent = 'Manual Input u';
      primarySlider.min = '0';
      primarySlider.max = '1.0';
      primarySlider.step = '0.01';
      primarySlider.value = String(s.manualU);
      primaryVal.textContent = s.manualU.toFixed(2);
    } else {
      primaryLabel.textContent = 'Feedback Gain K';
      primarySlider.min = '0.3';
      primarySlider.max = '5.0';
      primarySlider.step = '0.05';
      primarySlider.value = String(s.gain);
      primaryVal.textContent = s.gain.toFixed(2);
    }
  }

  function syncTargetUI() {
    targetSlider.value = s.target.toFixed(2);
    targetVal.textContent = `${s.target.toFixed(2)} m`;
  }

  const loop = createSimLoop({
    canvas,
    fixedDt: 1 / 60,
    step: (dt) => stepSec1Model(s, dt),
    render: (ctx, w, h) => renderSection1(ctx, w, h, s, dragBounds),
  });

  bindSegGroup(modeBtns, (mode) => {
    s.mode = mode;
    syncPrimarySlider();
    loop.drawNow();
  });

  primarySlider.addEventListener('input', () => {
    const val = parseFloat(primarySlider.value);
    if (s.mode === 'open') {
      s.manualU = val;
      primaryVal.textContent = val.toFixed(2);
    } else {
      s.gain = val;
      primaryVal.textContent = val.toFixed(2);
    }
  });

  targetSlider.addEventListener('input', () => {
    s.target = parseFloat(targetSlider.value);
    syncTargetUI();
    loop.drawNow();
  });

  leakBtn.addEventListener('click', () => {
    s.leakOn = !s.leakOn;
    leakBtn.setAttribute('aria-pressed', String(s.leakOn));
  });

  resetBtn.addEventListener('click', () => {
    s.leakOn = false;
    leakBtn.setAttribute('aria-pressed', 'false');
    s.target = 0.70;
    if (s.mode === 'open') s.manualU = 0.32;
    else s.gain = 1.6;
    syncPrimarySlider();
    syncTargetUI();
    resetSec1Model(s);
    loop.resetAccumulator();
  });

  attachCanvasDrag(canvas, {
    onStart: (pos) => {
      if (pos.x >= dragBounds.paneX) {
        draggingTarget = true;
        updateTargetFromY(pos.y);
        return true;
      }
      return false;
    },
    onMove: (pos) => {
      if (draggingTarget) updateTargetFromY(pos.y);
    },
    onEnd: () => {
      draggingTarget = false;
    },
  });

  function updateTargetFromY(py) {
    const frac = 1 - (py - dragBounds.tankY) / Math.max(1, dragBounds.tankH);
    s.target = clamp(frac * H_MAX, 0.15, 1.15);
    syncTargetUI();
  }

  syncPrimarySlider();
  syncTargetUI();
}

function renderSection1(ctx, w, h, s, dragBounds) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const pad = 12;
  const gap = 12;
  const leftW = Math.round((w - pad * 2 - gap) * 0.54);
  const rightW = w - pad * 2 - gap - leftW;
  const rightX = pad + leftW + gap;

  const diagH = Math.round((h - pad * 2 - gap) * 0.54);
  const chartY = pad + diagH + gap;
  const chartH = h - pad - chartY;

  // 1. Block Diagram (top-left)
  drawBlockDiagram(ctx, { x: pad, y: pad, w: leftW, h: diagH }, s);

  // 2. Strip Chart (bottom-left)
  const traces = [{ buffer: s.histY, color: COLORS.primary, width: 2, label: s.mode === 'indirect' ? 'h₂ (out)' : 'y (level)' }];
  if (s.mode === 'indirect') {
    traces.push({ buffer: s.histH1, color: COLORS.purple, width: 1.5, dash: [4, 3], label: 'h₁ (upper)' });
  }
  drawStripChart(
    ctx,
    { x: pad, y: chartY, w: leftW, h: chartH },
    {
      title: 'OUTPUT y(t) VS TARGET r(t)',
      min: 0,
      max: H_MAX,
      yTicks: 4,
      unit: 'm',
      windowSamples: SAMPLE_WINDOW,
      refLines: [{ value: s.target, color: COLORS.target, dash: [5, 4], width: 1.5 }],
      traces,
    }
  );

  // 3. Tank Physical View (right pane)
  drawTankScene(ctx, { x: rightX, y: pad, w: rightW, h: h - pad * 2 }, s, dragBounds);
}

function drawBlockDiagram(ctx, rect, s) {
  const title =
    s.mode === 'open'
      ? 'OPEN-LOOP MODEL: u → f(x,u) → y'
      : s.mode === 'direct'
        ? 'DIRECT FEEDBACK: e = r − y'
        : 'INDIRECT FEEDBACK: u → h₁ → h₂ (LAGGED)';
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, title);

  const innerX = rect.x + 12;
  const innerW = rect.w - 24;
  const cy = rect.y + rect.h * 0.44;
  const isOpen = s.mode === 'open';
  const isIndirect = s.mode === 'indirect';

  const rX = innerX + 20;
  const sumX = innerX + innerW * 0.19;
  const ctrlX = innerX + innerW * 0.41;
  const plantX = isIndirect ? innerX + innerW * 0.68 : innerX + innerW * 0.72;
  const outX = innerX + innerW - 14;

  const boxW = Math.min(76, innerW * 0.19);
  const boxH = 38;

  // Signal pulse phase
  const pulse = (s.t * 1.4) % 1;

  ctx.save();
  ctx.font = `10px ${FONT_MONO}`;

  // Target r -> Sum (dimmed in open loop)
  ctx.globalAlpha = isOpen ? 0.35 : 1;
  ctx.fillStyle = COLORS.target;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`r=${s.target.toFixed(2)}`, rX + 4, cy - 8);
  drawArrow(ctx, rX - 10, cy, sumX - 13, cy, COLORS.target, 1.8, 6);

  // Summing junction
  ctx.beginPath();
  ctx.arc(sumX, cy, 12, 0, Math.PI * 2);
  ctx.fillStyle = '#182030';
  ctx.fill();
  ctx.strokeStyle = isOpen ? COLORS.muted : COLORS.good;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = COLORS.text;
  ctx.textBaseline = 'middle';
  ctx.fillText('Σ', sumX, cy + 0.5);
  ctx.globalAlpha = 1;

  // Sum -> Controller
  if (isOpen) {
    ctx.strokeStyle = 'rgba(148,163,184,0.28)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(sumX + 12, cy);
    ctx.lineTo(ctrlX - boxW / 2, cy);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    drawArrow(ctx, sumX + 12, cy, ctrlX - boxW / 2, cy, COLORS.good, 1.8, 6);
    ctx.fillStyle = COLORS.good;
    ctx.textBaseline = 'bottom';
    ctx.fillText(`e=${s.err.toFixed(2)}`, (sumX + ctrlX - boxW / 2) * 0.52, cy - 6);
  }

  // Controller box
  drawNodeBox(
    ctx,
    ctrlX - boxW / 2,
    cy - boxH / 2,
    boxW,
    boxH,
    isOpen ? 'Manual' : `Gain K=${s.gain.toFixed(1)}`,
    isOpen ? 'fixed u' : 'u = K·e',
    isOpen ? COLORS.muted : COLORS.accent
  );

  // Controller -> Plant
  drawArrow(ctx, ctrlX + boxW / 2, cy, plantX - boxW / 2, cy, COLORS.warn, 2.0, 6);
  ctx.fillStyle = COLORS.warn;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`u=${s.u.toFixed(2)}`, (ctrlX + plantX) * 0.5, cy - 6);

  // Plant box (1 or 2 stages)
  if (isIndirect) {
    const subW = boxW * 0.68;
    const leftBoxX = plantX - subW - 8;
    const rightBoxX = plantX + 8;
    drawNodeBox(ctx, leftBoxX, cy - boxH / 2, subW, boxH, 'Tank 1', `h₁=${s.h1.toFixed(2)}`, COLORS.purple);
    drawArrow(ctx, leftBoxX + subW, cy, rightBoxX, cy, COLORS.purple, 1.8, 5);
    drawNodeBox(ctx, rightBoxX, cy - boxH / 2, subW, boxH, 'Tank 2', `h₂=${s.h2.toFixed(2)}`, COLORS.primary);
    drawArrow(ctx, rightBoxX + subW, cy, outX, cy, COLORS.primary, 2.0, 6);
  } else {
    drawNodeBox(ctx, plantX - boxW / 2, cy - boxH / 2, boxW, boxH, 'Plant f', `y=${s.h2.toFixed(2)}`, COLORS.primary);
    drawArrow(ctx, plantX + boxW / 2, cy, outX, cy, COLORS.primary, 2.0, 6);
  }

  // Disturbance arrow into Plant
  if (s.leakOn) {
    drawArrow(ctx, plantX, cy - boxH / 2 - 24, plantX, cy - boxH / 2 - 1, COLORS.danger, 1.8, 6);
    ctx.fillStyle = COLORS.danger;
    ctx.textBaseline = 'bottom';
    ctx.fillText('leak -0.30', plantX, cy - boxH / 2 - 25);
  }

  // Feedback path along bottom
  const fbY = rect.y + rect.h - 24;
  const tapX = outX - 18;
  ctx.strokeStyle = isOpen ? 'rgba(148,163,184,0.28)' : COLORS.good;
  ctx.lineWidth = isOpen ? 1.3 : 2.0;
  if (isOpen) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(tapX, cy);
  ctx.lineTo(tapX, fbY);
  ctx.lineTo(sumX, fbY);
  ctx.lineTo(sumX, cy + 12);
  ctx.stroke();
  ctx.setLineDash([]);

  if (!isOpen) {
    drawArrow(ctx, sumX, fbY, sumX, cy + 12, COLORS.good, 2.0, 6);
    // Animated feedback pulse dot
    const dotX = tapX - (tapX - sumX) * pulse;
    ctx.fillStyle = COLORS.good;
    ctx.beginPath();
    ctx.arc(dotX, fbY, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = isOpen ? COLORS.muted : COLORS.good;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    isOpen ? 'NO FEEDBACK (open loop)' : 'SENSOR FEEDBACK (-y)',
    (tapX + sumX) * 0.5,
    fbY - 4
  );

  // Output label
  ctx.fillStyle = COLORS.primary;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`y=${s.h2.toFixed(2)}m`, outX, cy - 8);

  ctx.restore();
}

function drawNodeBox(ctx, x, y, w, h, title, sub, color) {
  ctx.save();
  ctx.fillStyle = '#161e2e';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 5);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLORS.text;
  ctx.font = `600 10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x + w / 2, y + h * 0.36);

  ctx.fillStyle = color;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillText(sub, x + w / 2, y + h * 0.70);
  ctx.restore();
}

function drawTankScene(ctx, rect, s, dragBounds) {
  const title = s.mode === 'indirect' ? 'TWO-TANK PLANT (DRAG TARGET)' : 'SINGLE-TANK PLANT (DRAG TARGET)';
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, title);

  dragBounds.paneX = rect.x;
  const innerPadT = 46;
  const innerPadB = 26;

  if (s.mode !== 'indirect') {
    const tankW = Math.min(130, rect.w * 0.44);
    const tankH = rect.h - innerPadT - innerPadB;
    const tankX = rect.x + (rect.w - tankW) * 0.5;
    const tankY = rect.y + innerPadT;

    dragBounds.tankY = tankY;
    dragBounds.tankH = tankH;

    drawSingleTank(ctx, tankX, tankY, tankW, tankH, s.h2, s.u, s.leakOn, s.target, 'Output Tank y');
  } else {
    const tankW = Math.min(110, rect.w * 0.38);
    const gapY = 26;
    const availH = rect.h - innerPadT - innerPadB - gapY;
    const topH = Math.round(availH * 0.44);
    const botH = availH - topH;
    const tankX = rect.x + (rect.w - tankW) * 0.5;
    const topY = rect.y + innerPadT;
    const botY = topY + topH + gapY;

    dragBounds.tankY = botY;
    dragBounds.tankH = botH;

    drawSingleTank(ctx, tankX, topY, tankW, topH, s.h1, s.u, false, null, 'Upper h₁', COLORS.purple);

    // Connecting pipe
    const pipeX = tankX + tankW * 0.5;
    ctx.save();
    ctx.strokeStyle = COLORS.purple;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(pipeX, topY + topH);
    ctx.lineTo(pipeX, botY);
    ctx.stroke();
    ctx.restore();

    drawSingleTank(ctx, tankX, botY, tankW, botH, s.h2, A_PIPE * s.h1, s.leakOn, s.target, 'Lower h₂');
  }
}

function drawSingleTank(ctx, x, y, w, h, level, inflow, leakOn, target, label, waterColor = COLORS.primary) {
  ctx.save();
  // Inflow stream from top
  if (inflow > 0.01) {
    const streamW = clamp(inflow * 7, 1.5, 9);
    ctx.fillStyle = 'rgba(251, 191, 36, 0.8)';
    ctx.fillRect(x + w * 0.5 - streamW * 0.5, y - 18, streamW, 18 + h * (1 - clamp(level / H_MAX, 0, 1)));
  }

  // Tank walls
  ctx.fillStyle = '#090d14';
  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 2;
  ctx.fillRect(x, y, w, h);

  // Water fill
  const fillFrac = clamp(level / H_MAX, 0, 1);
  const fillH = fillFrac * h;
  if (fillH > 0.5) {
    ctx.fillStyle = waterColor === COLORS.purple ? 'rgba(167, 139, 250, 0.45)' : 'rgba(56, 189, 248, 0.45)';
    ctx.fillRect(x + 1, y + h - fillH, w - 2, fillH - 1);
    ctx.strokeStyle = waterColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 1, y + h - fillH);
    ctx.lineTo(x + w - 1, y + h - fillH);
    ctx.stroke();
  }

  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  // Normal drain spout on right
  ctx.strokeStyle = COLORS.muted;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + w, y + h - 10);
  ctx.lineTo(x + w + 16, y + h - 10);
  ctx.stroke();

  // Leak disturbance spout on left
  if (leakOn) {
    ctx.strokeStyle = COLORS.danger;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, y + h - 14);
    ctx.lineTo(x - 20, y + h - 14);
    ctx.lineTo(x - 26, y + h - 4);
    ctx.stroke();
    ctx.fillStyle = COLORS.danger;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('LEAK', x - 24, y + h - 18);
  }

  // Target line
  if (target !== null) {
    const ty = y + h - clamp(target / H_MAX, 0, 1) * h;
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(x - 18, ty);
    ctx.lineTo(x + w + 18, ty);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = COLORS.target;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`r=${target.toFixed(2)}`, x + w + 22, ty);
  }

  // Label & current readout
  ctx.fillStyle = COLORS.text;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`${label}: ${level.toFixed(2)} m`, x + w / 2, y + h + 6);

  ctx.restore();
}
