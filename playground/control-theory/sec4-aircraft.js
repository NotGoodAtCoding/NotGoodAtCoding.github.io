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

export const SEC4_CONSTANTS = {
  G: 9.81,
  T_MAX: 8.0,
  K_L: 0.019,
  C_L0: 0.20,
  C_LA: 3.5,
  ALPHA_STALL: 0.314, // ~18 deg
  C_D0: 0.06,
  K_IND: 0.12,
  K_FLAP: 2.4,
  K_STAB: 6.0,
  C_OMEGA: 5.0,
  ALPHA_TRIM: 0.035,
  V_CRUISE: 40.0,
  Y_MIN: 4.0,
  Y_MAX: 120.0,
};

const SAMPLE_WINDOW = 360; // 12 s at 30 Hz
const TRAIL_MAX = 220;

export function createSec4Model() {
  return {
    mode: 'cascade', // 'cascade' | 'naive' | 'manual'
    yTarget: 75.0,
    vTarget: 40.0,
    manualThrottle: 0.28,
    manualFlap: 0.0,
    showVectors: true,
    y: 45.0,
    vx: 40.0,
    vy: 0.0,
    theta: 0.035,
    omega: 0.0,
    uThrottle: 0.28,
    uFlap: 0.0,
    intV: 0.0,
    intY: 0.0,
    vyCmd: 0.0,
    thetaCmd: 0.035,
    alpha: 0.035,
    gamma: 0.0,
    v: 40.0,
    lift: 9.81,
    drag: 2.2,
    thrust: 2.24,
    stalled: false,
    gustTimer: 0.0,
    gustAccel: 0.0,
    worldX: 0.0,
    t: 0,
    sampleAcc: 0,
    trailAcc: 0,
    trail: new RingBuffer(TRAIL_MAX), // { wx, y }
    histY: new RingBuffer(SAMPLE_WINDOW),
    histV: new RingBuffer(SAMPLE_WINDOW),
  };
}

export function resetSec4Model(s) {
  s.y = 45.0;
  s.vx = 40.0;
  s.vy = 0.0;
  s.theta = 0.035;
  s.omega = 0.0;
  s.uThrottle = s.mode === 'manual' ? s.manualThrottle : 0.28;
  s.uFlap = s.mode === 'manual' ? s.manualFlap : 0.0;
  s.intV = 0.0;
  s.intY = 0.0;
  s.vyCmd = 0.0;
  s.thetaCmd = 0.035;
  s.alpha = 0.035;
  s.gamma = 0.0;
  s.v = 40.0;
  s.lift = SEC4_CONSTANTS.G;
  s.drag = 2.2;
  s.thrust = s.uThrottle * SEC4_CONSTANTS.T_MAX;
  s.stalled = false;
  s.gustTimer = 0.0;
  s.gustAccel = 0.0;
  s.worldX = 0.0;
  s.t = 0;
  s.sampleAcc = 0;
  s.trailAcc = 0;
  s.trail.clear();
  s.histY.clear();
  s.histV.clear();
  s.trail.push({ wx: s.worldX, y: s.y });
  s.histY.push(s.y);
  s.histV.push(s.v);
}

function computeLiftCoeff(alpha) {
  const { C_L0, C_LA, ALPHA_STALL } = SEC4_CONSTANTS;
  if (Math.abs(alpha) <= ALPHA_STALL) {
    return { cl: C_L0 + C_LA * alpha, stalled: false };
  }
  const sign = alpha >= 0 ? 1 : -1;
  const excess = Math.abs(alpha) - ALPHA_STALL;
  const clPeak = C_L0 + C_LA * sign * ALPHA_STALL;
  const cl = clPeak * Math.exp(-3.2 * excess) + sign * 0.25 * (1 - Math.exp(-3.2 * excess));
  return { cl, stalled: true };
}

export function stepSec4Model(s, dt) {
  const C = SEC4_CONSTANTS;

  s.v = Math.hypot(s.vx, s.vy);
  s.gamma = Math.atan2(s.vy, Math.max(s.vx, 1.0));
  s.alpha = s.theta - s.gamma;

  if (s.mode === 'cascade') {
    const errY = s.yTarget - s.y;
    s.intY = clamp(s.intY + errY * dt, -30, 30);
    s.vyCmd = clamp(0.32 * errY + 0.03 * s.intY, -8.0, 8.0);

    // Trim AoA needed at current airspeed to support weight
    const dyn = Math.max(C.K_L * s.v * s.v, 1.0);
    const alphaNeeded = clamp((C.G / dyn - C.C_L0) / C.C_LA, -0.08, 0.22);
    const gammaCmd = Math.atan2(s.vyCmd, Math.max(s.v, 15.0));
    const rawThetaCmd = gammaCmd + alphaNeeded + 0.035 * (s.vyCmd - s.vy);

    // Stall-safe AoA envelope protection relative to flight path angle gamma
    s.thetaCmd = clamp(rawThetaCmd, s.gamma - 0.18, s.gamma + 0.20);
    s.thetaCmd = clamp(s.thetaCmd, -0.45, 0.55);

    s.uFlap = clamp(4.8 * (s.thetaCmd - s.theta) - 1.2 * s.omega, -1.0, 1.0);

    const errV = s.vTarget - s.v;
    const rawT = 0.28 + 0.08 * errV + 0.025 * s.intV + 0.055 * s.vyCmd;
    if (!((rawT >= 1 && errV > 0) || (rawT <= 0 && errV < 0))) {
      s.intV = clamp(s.intV + errV * dt, -25, 25);
    }
    s.uThrottle = clamp(0.28 + 0.08 * errV + 0.025 * s.intV + 0.055 * s.vyCmd, 0.0, 1.0);
  } else if (s.mode === 'naive') {
    s.uThrottle = 0.28;
    s.vyCmd = 0;
    s.thetaCmd = s.theta;
    s.uFlap = clamp(0.045 * (s.yTarget - s.y), -1.0, 1.0);
  } else {
    s.uThrottle = clamp(s.manualThrottle, 0.0, 1.0);
    s.uFlap = clamp(s.manualFlap, -1.0, 1.0);
    s.vyCmd = 0;
    s.thetaCmd = s.theta;
  }

  const { cl, stalled } = computeLiftCoeff(s.alpha);
  s.stalled = stalled;

  const dynQ = C.K_L * s.v * s.v;
  s.lift = dynQ * cl;
  s.drag = dynQ * (C.C_D0 + C.K_IND * cl * cl);
  s.thrust = s.uThrottle * C.T_MAX;

  let gust = 0;
  if (s.gustTimer > 0) {
    gust = s.gustAccel;
    s.gustTimer = Math.max(0, s.gustTimer - dt);
    if (s.gustTimer === 0) s.gustAccel = 0;
  }

  const ax = s.thrust * Math.cos(s.theta) - s.lift * Math.sin(s.gamma) - s.drag * Math.cos(s.gamma);
  const ay = s.thrust * Math.sin(s.theta) + s.lift * Math.cos(s.gamma) - s.drag * Math.sin(s.gamma) - C.G + gust;

  const alphaScale = clamp(s.v / C.V_CRUISE, 0.35, 1.5);
  const dOmega = (C.K_FLAP * s.uFlap - C.C_OMEGA * s.omega - C.K_STAB * (s.alpha - C.ALPHA_TRIM)) * alphaScale;

  s.vx = Math.max(8.0, s.vx + ax * dt);
  s.vy += ay * dt;
  s.omega += dOmega * dt;
  s.theta = clamp(s.theta + s.omega * dt, -0.65, 0.70);

  s.y += s.vy * dt;
  s.worldX += s.vx * dt;

  if (s.y <= C.Y_MIN) {
    s.y = C.Y_MIN;
    if (s.vy < 0) s.vy = 0;
  } else if (s.y >= C.Y_MAX) {
    s.y = C.Y_MAX;
    if (s.vy > 0) s.vy = 0;
  }

  s.t += dt;
  s.sampleAcc += dt;
  if (s.sampleAcc >= 1 / 30) {
    s.sampleAcc -= 1 / 30;
    s.histY.push(s.y);
    s.histV.push(s.v);
  }

  s.trailAcc += dt;
  if (s.trailAcc >= 1 / 18) {
    s.trailAcc -= 1 / 18;
    s.trail.push({ wx: s.worldX, y: s.y });
  }
}

export function initSection4(rootEl) {
  const s = createSec4Model();
  resetSec4Model(s);

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 4 · 2D Aircraft Indirect &amp; Cascaded Flight Control</h3>
      <div class="sim-header-actions">
        <div class="seg-group" role="group" aria-label="Flight controller">
          <button type="button" class="seg-btn" data-mode="cascade" data-value="cascade" aria-pressed="true">Cascaded Autopilot</button>
          <button type="button" class="seg-btn" data-mode="naive" data-value="naive" aria-pressed="false">Naive Flap-Only</button>
          <button type="button" class="seg-btn" data-mode="manual" data-value="manual" aria-pressed="false">Manual Flight</button>
        </div>
        <button type="button" class="sim-btn warn-btn" data-role="gust">Downdraft Gust</button>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="sim-canvas-wrap tall">
      <canvas aria-label="Interactive 2D aircraft indirect control simulation"></canvas>
    </div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <label class="ctrl-check">
          <input type="checkbox" data-role="vectors" checked>
          <span>Show Force Vectors (Lift / Weight / Thrust / Drag)</span>
        </label>
        <span class="ctrl-hint" data-role="hint">Drag target altitude line in sky</span>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Altitude y*</span><span class="ctrl-val" data-val="yTarget">75 m</span></span>
        <input type="range" data-slider="yTarget" min="15" max="105" step="1" value="75">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Target Airspeed v*</span><span class="ctrl-val" data-val="vTarget">40 m/s</span></span>
        <input type="range" data-slider="vTarget" min="26" max="55" step="1" value="40">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Manual Throttle</span><span class="ctrl-val" data-val="throttle">28%</span></span>
        <input type="range" data-slider="throttle" min="0" max="100" step="1" value="28" disabled>
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Manual Flaps (Pitch)</span><span class="ctrl-val" data-val="flap">0.00</span></span>
        <input type="range" data-slider="flap" min="-1" max="1" step="0.02" value="0" disabled>
      </label>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Watch <strong>Cascaded Autopilot</strong> climb from <code>45 m</code> to <code>75 m</code>: you cannot push the plane straight up. Flaps tilt pitch <code>θ</code>, raising angle of attack <code>α</code> to build lift <code>L</code>, while throttle automatically surges to keep airspeed near <code>40 m/s</code>.</li>
        <li>Switch to <strong>Naive Flap-Only</strong> and hit <strong>Reset</strong>: keeping throttle fixed while pulling flaps up bleeds airspeed; because <code>L ∝ v²</code>, lift collapses and the plane stalls or porpoises wildly!</li>
        <li>Try <strong>Manual Flight</strong> (<code>W/S</code> flaps, <code>E/Q</code> throttle, or sliders) and fly level at <code>75 m</code> — notice how pulling up slows the plane down, forcing you to balance both inputs together.</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const modeBtns = [...rootEl.querySelectorAll('[data-mode]')];
  const gustBtn = rootEl.querySelector('[data-role="gust"]');
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const vectorsChk = rootEl.querySelector('[data-role="vectors"]');
  const hintEl = rootEl.querySelector('[data-role="hint"]');

  const sliders = {
    yTarget: rootEl.querySelector('[data-slider="yTarget"]'),
    vTarget: rootEl.querySelector('[data-slider="vTarget"]'),
    throttle: rootEl.querySelector('[data-slider="throttle"]'),
    flap: rootEl.querySelector('[data-slider="flap"]'),
  };
  const vals = {
    yTarget: rootEl.querySelector('[data-val="yTarget"]'),
    vTarget: rootEl.querySelector('[data-val="vTarget"]'),
    throttle: rootEl.querySelector('[data-val="throttle"]'),
    flap: rootEl.querySelector('[data-val="flap"]'),
  };

  const skyBounds = { skyY: 0, skyH: 1, skyBottom: 1 };
  let draggingTarget = false;

  function syncUI() {
    sliders.yTarget.value = String(Math.round(s.yTarget));
    vals.yTarget.textContent = `${s.yTarget.toFixed(0)} m`;
    sliders.vTarget.value = String(Math.round(s.vTarget));
    vals.vTarget.textContent = `${s.vTarget.toFixed(0)} m/s`;
    sliders.throttle.value = String(Math.round(s.manualThrottle * 100));
    vals.throttle.textContent = `${Math.round(s.manualThrottle * 100)}%`;
    sliders.flap.value = s.manualFlap.toFixed(2);
    vals.flap.textContent = s.manualFlap.toFixed(2);

    const isManual = s.mode === 'manual';
    const isNaive = s.mode === 'naive';
    sliders.throttle.disabled = !isManual;
    sliders.flap.disabled = !isManual;
    sliders.vTarget.disabled = isManual || isNaive;
    sliders.yTarget.disabled = isManual;

    hintEl.textContent = isManual
      ? 'Keys: W/S flaps, E/Q throttle (or use sliders)'
      : 'Drag target altitude line in sky';
  }

  const loop = createSimLoop({
    canvas,
    fixedDt: 1 / 120,
    step: (dt) => stepSec4Model(s, dt),
    render: (ctx, w, h) => renderSection4(ctx, w, h, s, skyBounds),
  });

  bindSegGroup(modeBtns, (mode) => {
    s.mode = mode;
    syncUI();
    loop.drawNow();
  });

  sliders.yTarget.addEventListener('input', () => {
    s.yTarget = parseFloat(sliders.yTarget.value);
    syncUI();
  });
  sliders.vTarget.addEventListener('input', () => {
    s.vTarget = parseFloat(sliders.vTarget.value);
    syncUI();
  });
  sliders.throttle.addEventListener('input', () => {
    s.manualThrottle = parseFloat(sliders.throttle.value) / 100;
    syncUI();
  });
  sliders.flap.addEventListener('input', () => {
    s.manualFlap = parseFloat(sliders.flap.value);
    syncUI();
  });

  vectorsChk.addEventListener('change', () => {
    s.showVectors = vectorsChk.checked;
    loop.drawNow();
  });

  gustBtn.addEventListener('click', () => {
    s.gustTimer = 0.65;
    s.gustAccel = -6.5;
  });

  resetBtn.addEventListener('click', () => {
    resetSec4Model(s);
    loop.resetAccumulator();
  });

  window.addEventListener('keydown', (e) => {
    if (s.mode !== 'manual') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (e.code === 'KeyW') {
      e.preventDefault();
      s.manualFlap = clamp(s.manualFlap + 0.12, -1, 1);
      syncUI();
    } else if (e.code === 'KeyS') {
      e.preventDefault();
      s.manualFlap = clamp(s.manualFlap - 0.12, -1, 1);
      syncUI();
    } else if (e.code === 'KeyE') {
      e.preventDefault();
      s.manualThrottle = clamp(s.manualThrottle + 0.06, 0, 1);
      syncUI();
    } else if (e.code === 'KeyQ') {
      e.preventDefault();
      s.manualThrottle = clamp(s.manualThrottle - 0.06, 0, 1);
      syncUI();
    }
  });

  attachCanvasDrag(canvas, {
    onStart: (pos) => {
      if (s.mode !== 'manual' && pos.y <= skyBounds.skyBottom) {
        draggingTarget = true;
        updateTargetY(pos.y);
        return true;
      }
      return false;
    },
    onMove: (pos) => {
      if (draggingTarget) updateTargetY(pos.y);
    },
    onEnd: () => {
      draggingTarget = false;
    },
  });

  function updateTargetY(py) {
    const frac = 1 - (py - skyBounds.skyY) / Math.max(1, skyBounds.skyH);
    s.yTarget = Math.round(clamp(frac * SEC4_CONSTANTS.Y_MAX, 15, 105));
    syncUI();
  }

  syncUI();
}

function renderSection4(ctx, w, h, s, skyBounds) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const pad = 12;
  const gap = 12;
  const topH = Math.round((h - pad * 2 - gap) * 0.57);
  const botY = pad + topH + gap;
  const botH = h - pad - botY;
  const leftW = Math.round((w - pad * 2 - gap) * 0.48);
  const rightW = w - pad * 2 - gap - leftW;

  skyBounds.skyBottom = pad + topH;
  drawSkyScene(ctx, { x: pad, y: pad, w: w - pad * 2, h: topH }, s, skyBounds);
  drawCascadeDiagram(ctx, { x: pad, y: botY, w: leftW, h: botH }, s);
  drawFlightCharts(ctx, { x: pad + leftW + gap, y: botY, w: rightW, h: botH }, s);
}

function drawSkyScene(ctx, rect, s, skyBounds) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, '2D FLIGHT CORRIDOR (INDIRECT LIFT CONTROL)');

  const padL = 42;
  const padR = 14;
  const padT = 28;
  const padB = 22;
  const sx = rect.x + padL;
  const sy = rect.y + padT;
  const sw = rect.w - padL - padR;
  const sh = rect.h - padT - padB;

  skyBounds.skyY = sy;
  skyBounds.skyH = sh;

  const mapY = (alt) => sy + sh - (clamp(alt, 0, SEC4_CONSTANTS.Y_MAX) / SEC4_CONSTANTS.Y_MAX) * sh;
  const planeScreenX = sx + sw * 0.34;
  const pxPerMeterX = 3.0;

  ctx.save();
  // Sky & ground clip
  ctx.beginPath();
  ctx.rect(sx, sy, sw, sh);
  ctx.clip();

  // Subtle sky gradient
  const grad = ctx.createLinearGradient(0, sy, 0, sy + sh);
  grad.addColorStop(0, '#0a1220');
  grad.addColorStop(1, '#131d2e');
  ctx.fillStyle = grad;
  ctx.fillRect(sx, sy, sw, sh);

  // Altitude gridlines
  ctx.font = `10px ${FONT_MONO}`;
  for (let alt = 20; alt <= 100; alt += 20) {
    const gy = mapY(alt);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx, gy);
    ctx.lineTo(sx + sw, gy);
    ctx.stroke();
  }

  // Scrolling clouds for airspeed cue
  ctx.fillStyle = 'rgba(148, 163, 184, 0.10)';
  const cloudPeriod = 180;
  for (let i = -1; i < 6; i++) {
    const wx = Math.floor(s.worldX / cloudPeriod) * cloudPeriod + i * cloudPeriod;
    const cx = planeScreenX + (wx - s.worldX) * pxPerMeterX;
    const cy = mapY(65 + ((Math.abs(wx * 7) % 35) - 10));
    roundRect(ctx, cx, cy, 56, 14, 7);
    ctx.fill();
  }

  // Scrolling ground & runway ticks
  const groundY = mapY(SEC4_CONSTANTS.Y_MIN);
  ctx.fillStyle = '#18241d';
  ctx.fillRect(sx, groundY, sw, sy + sh - groundY);
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(sx, groundY);
  ctx.lineTo(sx + sw, groundY);
  ctx.stroke();

  const tickStep = 50;
  const firstTick = Math.floor((s.worldX - 150) / tickStep) * tickStep;
  for (let gx = firstTick; gx < s.worldX + 260; gx += tickStep) {
    const tx = planeScreenX + (gx - s.worldX) * pxPerMeterX;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.beginPath();
    ctx.moveTo(tx, groundY);
    ctx.lineTo(tx, groundY + 6);
    ctx.stroke();
  }

  // Target altitude line
  if (s.mode !== 'manual') {
    const ty = mapY(s.yTarget);
    ctx.strokeStyle = COLORS.target;
    ctx.lineWidth = 1.8;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(sx, ty);
    ctx.lineTo(sx + sw, ty);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = COLORS.target;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`y*=${s.yTarget.toFixed(0)}m`, sx + sw - 6, ty - 3);
  }

  // Flight path trail
  if (s.trail.length >= 2) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < s.trail.length; i++) {
      const pt = s.trail.get(i);
      const tx = planeScreenX + (pt.wx - s.worldX) * pxPerMeterX;
      const ty = mapY(pt.y);
      if (i === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.stroke();
  }

  const py = mapY(s.y);

  // Force vectors (centered at aircraft)
  if (s.showVectors) {
    const forceScale = 3.2; // px per m/s^2
    // Gravity (down)
    drawArrow(ctx, planeScreenX, py, planeScreenX, py + SEC4_CONSTANTS.G * forceScale, COLORS.danger, 2, 6);
    // Lift (perpendicular to flight path gamma)
    const lx = -Math.sin(s.gamma) * s.lift * forceScale;
    const ly = -Math.cos(s.gamma) * s.lift * forceScale;
    drawArrow(ctx, planeScreenX, py, planeScreenX + lx, py + ly, COLORS.good, 2.2, 6);
    // Thrust (along nose theta)
    const thx = Math.cos(s.theta) * s.thrust * forceScale;
    const thy = -Math.sin(s.theta) * s.thrust * forceScale;
    drawArrow(ctx, planeScreenX, py, planeScreenX + thx, py + thy, COLORS.warn, 2, 6);
    // Drag (opposite velocity gamma)
    const dx = -Math.cos(s.gamma) * s.drag * forceScale;
    const dy = Math.sin(s.gamma) * s.drag * forceScale;
    drawArrow(ctx, planeScreenX, py, planeScreenX + dx, py + dy, COLORS.purple, 1.8, 5);
  }

  // Aircraft body rotated by -theta (canvas y points down)
  ctx.save();
  ctx.translate(planeScreenX, py);
  ctx.rotate(-s.theta);

  // Exhaust flame
  if (s.uThrottle > 0.05) {
    const flame = 8 + s.uThrottle * 22;
    ctx.fillStyle = 'rgba(251, 191, 36, 0.85)';
    ctx.beginPath();
    ctx.moveTo(-18, -3);
    ctx.lineTo(-18 - flame, 0);
    ctx.lineTo(-18, 3);
    ctx.closePath();
    ctx.fill();
  }

  // Fuselage
  ctx.fillStyle = '#e2e8f0';
  ctx.strokeStyle = s.stalled ? COLORS.danger : COLORS.primary;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(24, 0);
  ctx.lineTo(10, -5);
  ctx.lineTo(-18, -4);
  ctx.lineTo(-22, -12);
  ctx.lineTo(-16, -12);
  ctx.lineTo(-10, -4);
  ctx.lineTo(-18, 4);
  ctx.lineTo(12, 4);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Wing + deflecting trailing-edge flap
  ctx.fillStyle = COLORS.accent;
  ctx.fillRect(-6, -1, 14, 3);
  ctx.save();
  ctx.translate(-6, 0.5);
  ctx.rotate(s.uFlap * 0.55);
  ctx.fillStyle = COLORS.warn;
  ctx.fillRect(-8, -1.5, 8, 3);
  ctx.restore();

  ctx.restore();

  // Downdraft indicator
  if (s.gustTimer > 0) {
    ctx.fillStyle = COLORS.danger;
    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText('↓ DOWNDRAFT GUST ↓', planeScreenX, sy + 18);
  }

  // Stall badge
  if (s.stalled) {
    ctx.fillStyle = 'rgba(220, 38, 38, 0.9)';
    roundRect(ctx, sx + 10, sy + 8, 128, 22, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 11px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STALL! α > 18°', sx + 74, sy + 19);
  }

  ctx.restore();

  // Altitude ticks outside clip on left
  ctx.save();
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.muted;
  for (let alt = 20; alt <= 100; alt += 20) {
    ctx.fillText(`${alt}m`, sx - 5, mapY(alt));
  }
  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(sx, sy, sw, sh);

  // Telemetry HUD top-right of panel
  const deg = (r) => (r * 180) / Math.PI;
  const lwRatio = s.lift / SEC4_CONSTANTS.G;
  ctx.fillStyle = COLORS.text;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `y=${s.y.toFixed(1)}m  v=${s.v.toFixed(1)}m/s  θ=${deg(s.theta).toFixed(1)}°  α=${deg(s.alpha).toFixed(1)}°  L/W=${lwRatio.toFixed(2)}`,
    rect.x + rect.w - 12,
    rect.y + 8
  );

  // Vector legend bottom
  if (s.showVectors) {
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const legY = rect.y + rect.h - 6;
    ctx.fillStyle = COLORS.good;
    ctx.fillText('↑ Lift', sx, legY);
    ctx.fillStyle = COLORS.danger;
    ctx.fillText('↓ Weight', sx + 54, legY);
    ctx.fillStyle = COLORS.warn;
    ctx.fillText('→ Thrust', sx + 122, legY);
    ctx.fillStyle = COLORS.purple;
    ctx.fillText('← Drag', sx + 190, legY);
  }

  ctx.restore();
}

function drawCascadeDiagram(ctx, rect, s) {
  const title =
    s.mode === 'cascade'
      ? 'CASCADED LOOPS: OUTER ALT → PITCH → LIFT'
      : s.mode === 'naive'
        ? 'NAIVE SINGLE LOOP (UNCOUPLED SPEED)'
        : 'MANUAL INPUTS → COUPLED AERODYNAMICS';
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, title);

  const x0 = rect.x + 12;
  const w = rect.w - 24;
  const topY = rect.y + rect.h * 0.36;
  const botY = rect.y + rect.h * 0.75;

  const col1 = x0 + w * 0.14;
  const col2 = x0 + w * 0.48;
  const col3 = x0 + w * 0.83;
  const bw = Math.min(92, w * 0.28);
  const bh = 34;

  ctx.save();
  // Top chain: y* -> Alt/Pitch loop -> Flaps -> theta/alpha -> Lift -> y
  drawMiniBox(ctx, col1 - bw / 2, topY - bh / 2, bw, bh, 'Alt → Pitch', `θ*=${((s.thetaCmd * 180) / Math.PI).toFixed(1)}°`, s.mode === 'manual' ? COLORS.muted : COLORS.accent);
  drawMiniBox(ctx, col2 - bw / 2, topY - bh / 2, bw, bh, 'Flaps → θ', `u_f=${s.uFlap.toFixed(2)}`, COLORS.warn);
  drawMiniBox(ctx, col3 - bw / 2, topY - bh / 2, bw, bh, 'Lift L(v,α)', `y=${s.y.toFixed(1)}m`, COLORS.primary);

  drawArrow(ctx, col1 + bw / 2, topY, col2 - bw / 2, topY, COLORS.accent, 1.8, 5);
  drawArrow(ctx, col2 + bw / 2, topY, col3 - bw / 2, topY, COLORS.warn, 1.8, 5);

  // Bottom chain: Airspeed loop -> Throttle -> Thrust -> Speed v -> feeds Lift!
  drawMiniBox(ctx, col1 - bw / 2, botY - bh / 2, bw, bh, 'Speed Loop', `v*=${s.vTarget.toFixed(0)}m/s`, s.mode === 'cascade' ? COLORS.good : COLORS.muted);
  drawMiniBox(ctx, col2 - bw / 2, botY - bh / 2, bw, bh, 'Throttle', `u_T=${Math.round(s.uThrottle * 100)}%`, COLORS.warn);
  drawMiniBox(ctx, col3 - bw / 2, botY - bh / 2, bw, bh, 'Airspeed v', `v=${s.v.toFixed(1)}m/s`, COLORS.good);

  drawArrow(ctx, col1 + bw / 2, botY, col2 - bw / 2, botY, s.mode === 'cascade' ? COLORS.good : COLORS.muted, 1.8, 5);
  drawArrow(ctx, col2 + bw / 2, botY, col3 - bw / 2, botY, COLORS.warn, 1.8, 5);

  // Coupling arrow: Airspeed v feeds Lift L(v, alpha)
  drawArrow(ctx, col3, botY - bh / 2, col3, topY + bh / 2, COLORS.good, 1.8, 5);
  ctx.fillStyle = COLORS.good;
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('v²', col3 + 5, (topY + botY) * 0.5);

  ctx.restore();
}

function drawMiniBox(ctx, x, y, w, h, title, sub, color) {
  ctx.save();
  ctx.fillStyle = '#161e2e';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  roundRect(ctx, x, y, w, h, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLORS.text;
  ctx.font = `600 9.5px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x + w / 2, y + h * 0.34);

  ctx.fillStyle = color;
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.fillText(sub, x + w / 2, y + h * 0.70);
  ctx.restore();
}

function drawFlightCharts(ctx, rect, s) {
  const halfH = Math.round((rect.h - 8) * 0.5);
  drawStripChart(
    ctx,
    { x: rect.x, y: rect.y, w: rect.w, h: halfH },
    {
      title: 'ALTITUDE y(t) VS y*',
      min: 0,
      max: SEC4_CONSTANTS.Y_MAX,
      yTicks: 3,
      unit: 'm',
      windowSamples: SAMPLE_WINDOW,
      refLines: s.mode !== 'manual' ? [{ value: s.yTarget, color: COLORS.target, dash: [5, 4], width: 1.4 }] : [],
      traces: [{ buffer: s.histY, color: COLORS.primary, width: 2, label: 'y (alt)' }],
    }
  );

  drawStripChart(
    ctx,
    { x: rect.x, y: rect.y + halfH + 8, w: rect.w, h: rect.h - halfH - 8 },
    {
      title: 'AIRSPEED v(t) VS v*',
      min: 10,
      max: 65,
      yTicks: 3,
      windowSamples: SAMPLE_WINDOW,
      refLines: s.mode === 'cascade' ? [{ value: s.vTarget, color: COLORS.target, dash: [5, 4], width: 1.4 }] : [],
      traces: [{ buffer: s.histV, color: COLORS.good, width: 2, label: 'v (m/s)' }],
    }
  );
}
