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

export const SEC3_CONSTANTS = {
  X_MIN: 0,
  X_MAX: 100,
  X0: 10,
};

const SAMPLE_WINDOW = 300; // 10 s at 30 Hz
const PHASE_MAX_POINTS = 900;

export function createSec3Model() {
  return {
    challenge: 'stop', // 'reach' | 'stop'
    controller: 'bangbang', // 'bangbang' | 'pid' | 'manual'
    xTarget: 82,
    aAccel: 8.0,
    aBrake: 8.0,
    manualDir: 0, // -1 brake/reverse, 0 coast, +1 gas
    x: SEC3_CONSTANTS.X0,
    v: 0,
    u: 0,
    t: 0,
    arrived: false,
    arrivalTime: null,
    arrivalSpeed: null,
    sampleAcc: 0,
    phaseAcc: 0,
    histV: new RingBuffer(SAMPLE_WINDOW),
    histU: new RingBuffer(SAMPLE_WINDOW),
    phaseTrail: new RingBuffer(PHASE_MAX_POINTS),
  };
}

export function computeSec3Theory(s) {
  const d = Math.max(0, s.xTarget - SEC3_CONSTANTS.X0);
  if (s.challenge === 'reach') {
    const tStar = Math.sqrt((2 * d) / s.aAccel);
    return { tStar, xSwitch: s.xTarget, vPeak: s.aAccel * tStar };
  }
  const tStar = Math.sqrt((2 * d * (s.aAccel + s.aBrake)) / (s.aAccel * s.aBrake));
  const xSwitch = SEC3_CONSTANTS.X0 + (d * s.aBrake) / (s.aAccel + s.aBrake);
  const vPeak = Math.sqrt((2 * d * s.aAccel * s.aBrake) / (s.aAccel + s.aBrake));
  return { tStar, xSwitch, vPeak };
}

export function resetSec3Model(s) {
  s.x = SEC3_CONSTANTS.X0;
  s.v = 0;
  s.u = 0;
  s.t = 0;
  s.arrived = false;
  s.arrivalTime = null;
  s.arrivalSpeed = null;
  s.sampleAcc = 0;
  s.phaseAcc = 0;
  s.histV.clear();
  s.histU.clear();
  s.phaseTrail.clear();
  s.histV.push(0);
  s.histU.push(0);
  s.phaseTrail.push({ x: s.x, v: s.v });
}

export function stepSec3Model(s, dt) {
  if (s.arrived) return;

  const dx = s.xTarget - s.x;

  if (s.controller === 'manual') {
    if (s.manualDir > 0) s.u = s.aAccel;
    else if (s.manualDir < 0) s.u = -s.aBrake;
    else s.u = 0;
  } else if (s.challenge === 'reach') {
    if (s.controller === 'bangbang') {
      s.u = dx >= 0 ? s.aAccel : -s.aBrake;
    } else {
      // PD controller approaches target smoothly (slower than full-gas optimal)
      s.u = clamp(1.6 * dx - 2.6 * s.v, -s.aBrake, s.aAccel);
    }
  } else {
    // Challenge 2: arrive at xTarget with v = 0
    if (s.controller === 'bangbang') {
      if (Math.abs(dx) < 0.08 && Math.abs(s.v) < 0.25) {
        s.x = s.xTarget;
        s.v = 0;
        s.u = 0;
        s.arrived = true;
        s.arrivalTime = s.t;
        s.arrivalSpeed = 0;
        s.histV.push(0);
        s.histU.push(0);
        s.phaseTrail.push({ x: s.x, v: s.v });
        return;
      }
      const dStop = s.v >= 0 ? (s.v * s.v) / (2 * s.aBrake) : -(s.v * s.v) / (2 * s.aAccel);
      const sw = dx - dStop;
      if (sw > 0.02) {
        s.u = s.aAccel;
      } else if (sw < -0.02) {
        s.u = -s.aBrake;
      } else {
        // Inside thin switching band: hold braking toward target without chattering
        s.u = s.v >= 0 ? -s.aBrake : s.aAccel;
      }
    } else {
      // Smooth critically-damped PD comparison
      if (Math.abs(dx) < 0.10 && Math.abs(s.v) < 0.20) {
        s.x = s.xTarget;
        s.v = 0;
        s.u = 0;
        s.arrived = true;
        s.arrivalTime = s.t;
        s.arrivalSpeed = 0;
        s.histV.push(0);
        s.histU.push(0);
        s.phaseTrail.push({ x: s.x, v: s.v });
        return;
      }
      s.u = clamp(1.6 * dx - 2.6 * s.v, -s.aBrake, s.aAccel);
    }
  }

  const prevX = s.x;
  s.v += s.u * dt;
  s.x += s.v * dt;
  s.t += dt;

  // Check arrival for Challenge 1 (crossing xTarget)
  if (s.challenge === 'reach' && prevX < s.xTarget && s.x >= s.xTarget) {
    s.arrivalTime = s.t;
    s.arrivalSpeed = s.v;
    s.arrived = true;
  }

  // Keep car inside road bounds
  if (s.x <= SEC3_CONSTANTS.X_MIN) {
    s.x = SEC3_CONSTANTS.X_MIN;
    if (s.v < 0) s.v = 0;
  } else if (s.x >= SEC3_CONSTANTS.X_MAX) {
    s.x = SEC3_CONSTANTS.X_MAX;
    if (s.v > 0) s.v = 0;
    if (!s.arrived && s.challenge === 'reach') {
      s.arrived = true;
      s.arrivalTime = s.t;
      s.arrivalSpeed = s.v;
    }
  }

  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    s.histV.push(s.v);
    s.histU.push(s.u);
  }

  s.phaseAcc += dt;
  if (s.phaseAcc >= 1 / 60) {
    s.phaseAcc -= 1 / 60;
    s.phaseTrail.push({ x: s.x, v: s.v });
  }
}

export function initSection3(rootEl) {
  const s = createSec3Model();
  resetSec3Model(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 3 · Time-Optimal Car &amp; Bang-Bang Control</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Challenge type">
          <button type="button" class="seg-btn" data-challenge="reach" data-value="reach" aria-pressed="false">1. Fastest Pass (any v)</button>
          <button type="button" class="seg-btn" data-challenge="stop" data-value="stop" aria-pressed="true">2. Fastest Stop (v = 0)</button>
        </div>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="sim-canvas-wrap tall">
      <canvas aria-label="Interactive 2D car optimal and bang-bang control simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Controller:</span>
        <div class="seg-group" role="group" aria-label="Controller type">
          <button type="button" class="seg-btn" data-ctrl="bangbang" data-value="bangbang" aria-pressed="true">Optimal Bang-Bang</button>
          <button type="button" class="seg-btn" data-ctrl="pid" data-value="pid" aria-pressed="false">PID Comparison</button>
          <button type="button" class="seg-btn" data-ctrl="manual" data-value="manual" aria-pressed="false">Manual</button>
        </div>
        <button type="button" class="sim-btn warn-btn" data-role="brake" hidden>&larr; Brake (A)</button>
        <button type="button" class="sim-btn" data-role="gas" hidden>Gas (D) &rarr;</button>
        <span class="ctrl-hint" data-role="hint">Drag target flag on road</span>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Position x*</span><span class="ctrl-val" data-val="target">82 m</span></span>
        <input type="range" data-slider="target" min="35" max="92" step="1" value="82">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Max Acceleration</span><span class="ctrl-val" data-val="accel">8.0 m/s²</span></span>
        <input type="range" data-slider="accel" min="3" max="14" step="0.5" value="8.0">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Max Braking</span><span class="ctrl-val" data-val="brake">8.0 m/s²</span></span>
        <input type="range" data-slider="brake" min="3" max="14" step="0.5" value="8.0">
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Select <strong>1. Fastest Pass</strong>: with no final velocity constraint, optimal control simply floors the gas (<code>u = +a_max</code>) and blasts through the flag.</li>
        <li>Switch to <strong>2. Fastest Stop (v = 0)</strong>: watch the red <strong>stopping-distance bar</strong> grow as speed rises. The instant it touches the flag, Optimal Bang-Bang flips from 100% gas to 100% brake, riding the switching parabola right to <code>(x*, 0)</code>.</li>
        <li>Compare <strong>PID Comparison</strong> vs <strong>Optimal Bang-Bang</strong>: PID tapers throttle early and takes noticeably longer than theoretical <code>T*</code>. Then try <strong>Manual</strong> (<code>A</code> / <code>D</code> or buttons) to see how hard it is to beat the switching curve!</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const challengeBtns = [...rootEl.querySelectorAll('[data-challenge]')];
  const ctrlBtns = [...rootEl.querySelectorAll('[data-ctrl]')];
  const brakeBtn = rootEl.querySelector('[data-role="brake"]');
  const gasBtn = rootEl.querySelector('[data-role="gas"]');
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const hintEl = rootEl.querySelector('[data-role="hint"]');

  const sliders = {
    target: rootEl.querySelector('[data-slider="target"]'),
    accel: rootEl.querySelector('[data-slider="accel"]'),
    brake: rootEl.querySelector('[data-slider="brake"]'),
  };
  const vals = {
    target: rootEl.querySelector('[data-val="target"]'),
    accel: rootEl.querySelector('[data-val="accel"]'),
    brake: rootEl.querySelector('[data-val="brake"]'),
  };

  const roadBounds = { rx: 0, rw: 1, bottomY: 1 };
  let draggingFlag = false;

  function syncUI() {
    sliders.target.value = String(s.xTarget);
    vals.target.textContent = `${s.xTarget.toFixed(0)} m`;
    sliders.accel.value = s.aAccel.toFixed(1);
    vals.accel.textContent = `${s.aAccel.toFixed(1)} m/s²`;
    sliders.brake.value = s.aBrake.toFixed(1);
    vals.brake.textContent = `${s.aBrake.toFixed(1)} m/s²`;

    const isManual = s.controller === 'manual';
    brakeBtn.hidden = !isManual;
    gasBtn.hidden = !isManual;
    hintEl.textContent = isManual
      ? 'Hold A/D or Arrow keys to drive'
      : 'Drag target flag on road';
  }

  const loop = createSimLoop({
    canvas,
    fixedDt: 1 / 120,
    step: (dt) => stepSec3Model(s, dt),
    render: (ctx, w, h) => renderSection3(ctx, w, h, s, roadBounds),
  });

  function restartRun() {
    s.manualDir = 0;
    brakeBtn.setAttribute('aria-pressed', 'false');
    gasBtn.setAttribute('aria-pressed', 'false');
    resetSec3Model(s);
    loop.resetAccumulator();
  }

  bindSegGroup(challengeBtns, (ch) => {
    s.challenge = ch;
    restartRun();
  });

  bindSegGroup(ctrlBtns, (ctrl) => {
    s.controller = ctrl;
    syncUI();
    restartRun();
  });

  sliders.target.addEventListener('input', () => {
    s.xTarget = parseFloat(sliders.target.value);
    syncUI();
    restartRun();
  });
  sliders.accel.addEventListener('input', () => {
    s.aAccel = parseFloat(sliders.accel.value);
    syncUI();
    restartRun();
  });
  sliders.brake.addEventListener('input', () => {
    s.aBrake = parseFloat(sliders.brake.value);
    syncUI();
    restartRun();
  });

  resetBtn.addEventListener('click', restartRun);

  function setManualDir(dir) {
    s.manualDir = dir;
    brakeBtn.setAttribute('aria-pressed', String(dir < 0));
    gasBtn.setAttribute('aria-pressed', String(dir > 0));
  }

  brakeBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setManualDir(-1);
  });
  gasBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    setManualDir(1);
  });
  window.addEventListener('pointerup', () => {
    if (s.manualDir !== 0) setManualDir(0);
  });

  const keys = { left: false, right: false };
  function updateKeysDir() {
    if (s.controller !== 'manual') return;
    if (keys.right && !keys.left) setManualDir(1);
    else if (keys.left && !keys.right) setManualDir(-1);
    else setManualDir(0);
  }

  window.addEventListener('keydown', (e) => {
    if (s.controller !== 'manual') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      keys.right = true;
      updateKeysDir();
    } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      keys.left = true;
      updateKeysDir();
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      keys.right = false;
      updateKeysDir();
    } else if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      keys.left = false;
      updateKeysDir();
    }
  });

  attachCanvasDrag(canvas, {
    onStart: (pos) => {
      if (pos.y <= roadBounds.bottomY) {
        draggingFlag = true;
        updateFlag(pos.x);
        return true;
      }
      return false;
    },
    onMove: (pos) => {
      if (draggingFlag) updateFlag(pos.x);
    },
    onEnd: () => {
      draggingFlag = false;
    },
  });

  function updateFlag(px) {
    const frac = (px - roadBounds.rx) / Math.max(1, roadBounds.rw);
    s.xTarget = Math.round(clamp(frac * SEC3_CONSTANTS.X_MAX, 35, 92));
    syncUI();
    restartRun();
  }

  syncUI();
}

function renderSection3(ctx, w, h, s, roadBounds) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const pad = 12;
  const gap = 12;
  const topH = Math.round((h - pad * 2 - gap) * 0.40);
  const botY = pad + topH + gap;
  const botH = h - pad - botY;
  const leftW = Math.round((w - pad * 2 - gap) * 0.50);
  const rightW = w - pad * 2 - gap - leftW;

  roadBounds.bottomY = pad + topH;
  drawRoadScene(ctx, { x: pad, y: pad, w: w - pad * 2, h: topH }, s, roadBounds);

  drawPhasePlane(ctx, { x: pad, y: botY, w: leftW, h: botH }, s);

  const maxAccel = Math.max(s.aAccel, s.aBrake, 10);
  drawStripChart(
    ctx,
    { x: pad + leftW + gap, y: botY, w: rightW, h: botH },
    {
      title: 'VELOCITY v(t) & ACCELERATION u(t)',
      min: -maxAccel - 2,
      max: 42,
      yTicks: 5,
      windowSamples: SAMPLE_WINDOW,
      refLines: [{ value: 0, color: COLORS.axis, width: 1 }],
      traces: [
        { buffer: s.histV, color: COLORS.primary, width: 2.2, label: 'v (m/s)' },
        { buffer: s.histU, color: COLORS.warn, width: 1.8, label: 'u (m/s²)' },
      ],
    }
  );
}

function drawRoadScene(ctx, rect, s, roadBounds) {
  const theory = computeSec3Theory(s);
  const label =
    s.challenge === 'reach'
      ? 'ROAD TRACK (GOAL: PASS FLAG AS FAST AS POSSIBLE)'
      : 'ROAD TRACK (GOAL: STOP AT FLAG WITH v = 0)';
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, label);

  const padX = 28;
  const rx = rect.x + padX;
  const rw = rect.w - padX * 2;
  roadBounds.rx = rx;
  roadBounds.rw = rw;

  const roadY = rect.y + rect.h * 0.64;
  const mapX = (xm) => rx + (clamp(xm, 0, SEC3_CONSTANTS.X_MAX) / SEC3_CONSTANTS.X_MAX) * rw;

  ctx.save();
  // Road surface & distance ticks
  ctx.fillStyle = '#18202c';
  ctx.fillRect(rx, roadY - 12, rw, 24);
  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rx, roadY - 12);
  ctx.lineTo(rx + rw, roadY - 12);
  ctx.moveTo(rx, roadY + 12);
  ctx.lineTo(rx + rw, roadY + 12);
  ctx.stroke();

  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let m = 0; m <= 100; m += 20) {
    const tx = mapX(m);
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(tx, roadY - 12);
    ctx.lineTo(tx, roadY + 16);
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.fillText(`${m}m`, tx, roadY + 18);
  }

  // Optimal switch point x* for Challenge 2
  if (s.challenge === 'stop') {
    const sx = mapX(theory.xSwitch);
    ctx.strokeStyle = 'rgba(167, 139, 250, 0.7)';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, roadY - 34);
    ctx.lineTo(sx, roadY + 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = COLORS.purple;
    ctx.textBaseline = 'bottom';
    ctx.fillText('switch x*', sx, roadY - 36);
  }

  // Target flag
  const fx = mapX(s.xTarget);
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(fx, roadY - 40);
  ctx.lineTo(fx, roadY + 12);
  ctx.stroke();
  ctx.fillStyle = COLORS.target;
  ctx.beginPath();
  ctx.moveTo(fx, roadY - 40);
  ctx.lineTo(fx + 16, roadY - 34);
  ctx.lineTo(fx, roadY - 28);
  ctx.closePath();
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`x*=${s.xTarget}m`, fx, roadY - 42);

  // Live stopping-distance bar ahead of car
  const carX = mapX(s.x);
  if (s.challenge === 'stop' && Math.abs(s.v) > 0.2) {
    const dStop = s.v >= 0 ? (s.v * s.v) / (2 * s.aBrake) : -(s.v * s.v) / (2 * s.aAccel);
    const stopX = mapX(s.x + dStop);
    const braking = s.u < -0.1;
    ctx.strokeStyle = braking ? COLORS.danger : 'rgba(56, 189, 248, 0.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(carX, roadY - 18);
    ctx.lineTo(stopX, roadY - 18);
    ctx.stroke();

    ctx.fillStyle = braking ? COLORS.danger : COLORS.primary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      `d_stop=${Math.abs(dStop).toFixed(1)}m`,
      (carX + stopX) * 0.5,
      roadY - 22
    );
  }

  // Car body
  const carW = 28;
  const carH = 14;
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = COLORS.primary;
  ctx.lineWidth = 2;
  roundRect(ctx, carX - carW / 2, roadY - carH / 2, carW, carH, 4);
  ctx.fill();
  ctx.stroke();

  // Brake lights or gas streak
  if (s.u < -0.5) {
    ctx.fillStyle = COLORS.danger;
    ctx.fillRect(carX - carW / 2 - 3, roadY - 5, 4, 10);
  } else if (s.u > 0.5) {
    ctx.fillStyle = COLORS.warn;
    ctx.fillRect(carX - carW / 2 - 9, roadY - 2, 8, 4);
  }

  // Acceleration arrow above car
  if (Math.abs(s.u) > 0.2) {
    drawArrow(
      ctx,
      carX,
      roadY - 28,
      carX + clamp(s.u * 2.5, -35, 35),
      roadY - 28,
      s.u > 0 ? COLORS.good : COLORS.danger,
      2,
      6
    );
  }

  // Telemetry & timer header
  const timeText = s.arrivalTime !== null ? `${s.arrivalTime.toFixed(2)}s (done)` : `${s.t.toFixed(2)}s`;
  const speedBadge =
    s.challenge === 'reach' && s.arrivalSpeed !== null
      ? `  v_pass=${s.arrivalSpeed.toFixed(1)}m/s`
      : '';
  ctx.fillStyle = COLORS.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `t=${timeText}  T*=${theory.tStar.toFixed(2)}s  x=${s.x.toFixed(1)}m  v=${s.v.toFixed(1)}m/s${speedBadge}`,
    rect.x + rect.w - 12,
    rect.y + 8
  );

  ctx.restore();
}

function drawPhasePlane(ctx, rect, s) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, 'PHASE PLANE (x, v) & SWITCHING CURVE');

  const padL = 42;
  const padR = 14;
  const padT = 28;
  const padB = 22;
  const px = rect.x + padL;
  const py = rect.y + padT;
  const pw = Math.max(20, rect.w - padL - padR);
  const ph = Math.max(20, rect.h - padT - padB);

  const vMin = -12;
  const vMax = 40;
  const mapX = (xm) => px + (clamp(xm, 0, SEC3_CONSTANTS.X_MAX) / SEC3_CONSTANTS.X_MAX) * pw;
  const mapY = (vm) => py + ph - ((clamp(vm, vMin, vMax) - vMin) / (vMax - vMin)) * ph;

  ctx.save();
  // Grid
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  ctx.font = `10px ${FONT_MONO}`;
  for (const vt of [0, 15, 30]) {
    const gy = mapY(vt);
    ctx.beginPath();
    ctx.moveTo(px, gy);
    ctx.lineTo(px + pw, gy);
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${vt}`, px - 5, gy);
  }
  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(px, py, pw, ph);

  // Zero-velocity axis & target line
  const yZero = mapY(0);
  ctx.strokeStyle = COLORS.axis;
  ctx.beginPath();
  ctx.moveTo(px, yZero);
  ctx.lineTo(px + pw, yZero);
  ctx.stroke();

  const xT = mapX(s.xTarget);
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(xT, py);
  ctx.lineTo(xT, py + ph);
  ctx.stroke();
  ctx.setLineDash([]);

  // Clip plot region
  ctx.beginPath();
  ctx.rect(px, py, pw, ph);
  ctx.clip();

  // Switching parabola for Challenge 2
  if (s.challenge === 'stop') {
    ctx.strokeStyle = COLORS.purple;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    for (let xm = 0; xm <= SEC3_CONSTANTS.X_MAX; xm += 1) {
      const vm =
        xm <= s.xTarget
          ? Math.sqrt(2 * s.aBrake * (s.xTarget - xm))
          : -Math.sqrt(2 * s.aAccel * (xm - s.xTarget));
      const cx = mapX(xm);
      const cy = mapY(vm);
      if (xm === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Live phase trajectory
  if (s.phaseTrail.length >= 2) {
    ctx.strokeStyle = COLORS.primary;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < s.phaseTrail.length; i++) {
      const pt = s.phaseTrail.get(i);
      const cx = mapX(pt.x);
      const cy = mapY(pt.v);
      if (i === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Current state dot
  ctx.fillStyle = COLORS.good;
  ctx.beginPath();
  ctx.arc(mapX(s.x), mapY(s.v), 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Bottom axis label
  ctx.save();
  ctx.fillStyle = COLORS.muted;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('position x (0 → 100 m)', px + pw * 0.5, py + ph + 5);
  ctx.restore();
}
