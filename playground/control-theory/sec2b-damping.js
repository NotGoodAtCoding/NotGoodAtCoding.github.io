import {
  COLORS,
  FONT_MONO,
  clamp,
  createSimLoop,
  drawPanel,
  roundRect,
} from './sim-utils.js';

export const DAMPING_PRESETS = {
  undamped: { zeta: 0.0, wn: 3.0 },
  underdamped: { zeta: 0.25, wn: 3.0 },
  fast: { zeta: 0.71, wn: 3.0 },
  critical: { zeta: 1.0, wn: 3.0 },
  overdamped: { zeta: 2.2, wn: 3.0 },
};

const REF_REGIMES = [
  { zeta: 0.25, label: 'ζ=0.25', color: 'rgba(56, 189, 248, 0.55)' },
  { zeta: 1.0, label: 'ζ=1.0', color: 'rgba(52, 211, 153, 0.62)' },
  { zeta: 2.2, label: 'ζ=2.2', color: 'rgba(167, 139, 250, 0.58)' },
];

const SIM_DURATION = 8.0;
const PAUSE_DURATION = 1.4;

export function computePoles(zeta, wn) {
  if (zeta <= 1e-4) {
    return {
      type: 'undamped',
      s1: { re: 0, im: wn },
      s2: { re: 0, im: -wn },
    };
  }
  if (zeta < 1 - 1e-3) {
    const wd = wn * Math.sqrt(1 - zeta * zeta);
    const re = -zeta * wn;
    return {
      type: 'underdamped',
      s1: { re, im: wd },
      s2: { re, im: -wd },
    };
  }
  if (Math.abs(zeta - 1) <= 1e-3) {
    return {
      type: 'critical',
      s1: { re: -wn, im: 0 },
      s2: { re: -wn, im: 0 },
    };
  }
  const disc = Math.sqrt(zeta * zeta - 1);
  return {
    type: 'overdamped',
    s1: { re: -wn * (zeta - disc), im: 0 },
    s2: { re: -wn * (zeta + disc), im: 0 },
  };
}

export function evalStepResponse(t, zeta, wn) {
  if (t <= 0) return 0;
  if (zeta <= 1e-4) {
    return 1 - Math.cos(wn * t);
  }
  if (zeta < 1 - 1e-3) {
    const root = Math.sqrt(1 - zeta * zeta);
    const wd = wn * root;
    const env = Math.exp(-zeta * wn * t);
    return 1 - env * (Math.cos(wd * t) + (zeta / root) * Math.sin(wd * t));
  }
  if (Math.abs(zeta - 1) <= 1e-3) {
    return 1 - (1 + wn * t) * Math.exp(-wn * t);
  }
  const disc = Math.sqrt(zeta * zeta - 1);
  const s1 = -wn * (zeta - disc);
  const s2 = -wn * (zeta + disc);
  return 1 + (s2 * Math.exp(s1 * t) - s1 * Math.exp(s2 * t)) / (s1 - s2);
}

export function computeSecondOrderMetrics(zeta, wn) {
  const kp = wn * wn;
  const kd = 2 * zeta * wn;
  let regime = 'Critically Damped';
  let regimeClass = 'regime-critical';
  let wd = 0;
  let overshootPct = 0;
  let peakTime = Infinity;

  if (zeta <= 1e-4) {
    regime = 'Undamped';
    regimeClass = 'regime-undamped';
    wd = wn;
    overshootPct = 100.0;
    peakTime = Math.PI / wn;
  } else if (zeta < 1 - 1e-3) {
    regime = 'Underdamped';
    regimeClass = 'regime-under';
    wd = wn * Math.sqrt(1 - zeta * zeta);
    overshootPct = Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta)) * 100;
    peakTime = Math.PI / wd;
  } else if (zeta > 1 + 1e-3) {
    regime = 'Overdamped';
    regimeClass = 'regime-over';
  }

  let settlingTime = Infinity;
  if (zeta > 1e-4) {
    const dtScan = 0.01;
    const maxScan = 30.0;
    let lastOutside = 0;
    for (let t = 0; t <= maxScan; t += dtScan) {
      const y = evalStepResponse(t, zeta, wn);
      if (Math.abs(y - 1) > 0.02) {
        lastOutside = t;
      }
    }
    settlingTime = lastOutside >= maxScan - dtScan ? Infinity : lastOutside + dtScan;
  }

  return {
    regime,
    regimeClass,
    kp,
    kd,
    wd,
    overshootPct,
    peakTime,
    settlingTime,
  };
}

export function initSection2b(rootEl) {
  const s = {
    zeta: DAMPING_PRESETS.underdamped.zeta,
    wn: DAMPING_PRESETS.underdamped.wn,
    showRefs: true,
    t: 0,
    pauseTimer: 0,
  };

  rootEl.innerHTML = `
    <div class="sim-header">
      <h3 class="sim-title">Lab 2B · Second-Order Damping &amp; s-Plane Pole Explorer</h3>
      <div class="sim-header-actions">
        <button type="button" class="sim-btn" data-role="replay">Replay Step</button>
        <button type="button" class="sim-btn reset-btn" data-role="reset">Reset</button>
      </div>
    </div>
    <div class="sim-canvas-wrap">
      <canvas aria-label="Interactive damping regime and s-plane pole visualization"></canvas>
    </div>
    <div class="metrics-bar" data-role="metrics"></div>
    <div class="sim-controls">
      <div class="ctrl-row">
        <span class="ctrl-row-label">Regimes:</span>
        <button type="button" class="sim-btn" data-preset="undamped">Undamped (&zeta;=0)</button>
        <button type="button" class="sim-btn" data-preset="underdamped">Underdamped (&zeta;=0.25)</button>
        <button type="button" class="sim-btn" data-preset="fast">Fast (&zeta;=0.71)</button>
        <button type="button" class="sim-btn" data-preset="critical">Critical (&zeta;=1.0)</button>
        <button type="button" class="sim-btn" data-preset="overdamped">Overdamped (&zeta;=2.2)</button>
      </div>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Damping Ratio &zeta;</span><span class="ctrl-val" data-val="zeta">0.25</span></span>
        <input type="range" data-slider="zeta" min="0" max="3.0" step="0.05" value="0.25">
      </label>
      <label class="ctrl-group">
        <span class="ctrl-label"><span>Natural Frequency &omega;<sub>n</sub></span><span class="ctrl-val" data-val="wn">3.0 rad/s</span></span>
        <input type="range" data-slider="wn" min="1.0" max="6.0" step="0.1" value="3.0">
      </label>
      <div class="ctrl-row">
        <label class="ctrl-check">
          <input type="checkbox" data-role="refs" checked>
          <span>Overlay Reference Regimes (&zeta; = 0.25, 1.0, 2.2)</span>
        </label>
      </div>
    </div>
    <div class="try-box">
      <strong>Try this:</strong>
      <ul>
        <li>Sweep <strong>&zeta;</strong> slowly from <code>0.0</code> to <code>3.0</code> while watching the <strong>s-Plane Pole Map</strong>: for <code>0 &lt; &zeta; &lt; 1</code>, the conjugate poles trace a dashed circle of radius <code>&omega;<sub>n</sub></code>; at <code>&zeta; = 1</code> they collide into a double real pole; for <code>&zeta; &gt; 1</code> one pole rushes left while the dominant slow pole creeps toward the origin, making the response sluggish.</li>
        <li>Click <strong>Critical (&zeta;=1.0)</strong> vs <strong>Overdamped (&zeta;=2.2)</strong> with reference curves enabled: notice both have <code>0%</code> overshoot, yet Critical reaches the <code>&plusmn;2%</code> band much faster.</li>
        <li>Click <strong>Fast (&zeta;=0.71)</strong>: allowing a tiny <code>~4.3%</code> overshoot actually beats Critical's <code>2%</code> settling time!</li>
      </ul>
    </div>
  `;

  const canvas = rootEl.querySelector('canvas');
  const metricsEl = rootEl.querySelector('[data-role="metrics"]');
  const replayBtn = rootEl.querySelector('[data-role="replay"]');
  const resetBtn = rootEl.querySelector('[data-role="reset"]');
  const refsChk = rootEl.querySelector('[data-role="refs"]');
  const presetBtns = [...rootEl.querySelectorAll('[data-preset]')];
  const zetaSlider = rootEl.querySelector('[data-slider="zeta"]');
  const wnSlider = rootEl.querySelector('[data-slider="wn"]');
  const zetaVal = rootEl.querySelector('[data-val="zeta"]');
  const wnVal = rootEl.querySelector('[data-val="wn"]');

  function syncUI() {
    zetaSlider.value = s.zeta.toFixed(2);
    wnSlider.value = s.wn.toFixed(1);
    zetaVal.textContent = s.zeta.toFixed(2);
    wnVal.textContent = `${s.wn.toFixed(1)} rad/s`;

    const m = computeSecondOrderMetrics(s.zeta, s.wn);
    const tsText = Number.isFinite(m.settlingTime) ? `${m.settlingTime.toFixed(2)}s` : '∞ (oscillates)';
    const mpText = s.zeta <= 1e-4 ? '100.0%' : `${m.overshootPct.toFixed(1)}%`;

    metricsEl.innerHTML = `
      <span class="metric-pill ${m.regimeClass}">Regime: <strong>${m.regime}</strong></span>
      <span class="metric-pill">&zeta; = <strong>${s.zeta.toFixed(2)}</strong></span>
      <span class="metric-pill">&omega;<sub>n</sub> = <strong>${s.wn.toFixed(1)}</strong></span>
      <span class="metric-pill">K<sub>p</sub>=&omega;<sub>n</sub>² = <strong>${m.kp.toFixed(1)}</strong></span>
      <span class="metric-pill">K<sub>d</sub>=2&zeta;&omega;<sub>n</sub> = <strong>${m.kd.toFixed(2)}</strong></span>
      <span class="metric-pill">Overshoot M<sub>p</sub> = <strong>${mpText}</strong></span>
      <span class="metric-pill">2% Settling T<sub>s</sub> = <strong>${tsText}</strong></span>
    `;
  }

  function replay() {
    s.t = 0;
    s.pauseTimer = 0;
    loop.resetAccumulator();
  }

  const loop = createSimLoop({
    canvas,
    fixedDt: 1 / 60,
    step: (dt) => {
      if (s.t < SIM_DURATION) {
        s.t = Math.min(SIM_DURATION, s.t + dt);
      } else {
        s.pauseTimer += dt;
        if (s.pauseTimer >= PAUSE_DURATION) {
          s.t = 0;
          s.pauseTimer = 0;
        }
      }
    },
    render: (ctx, w, h) => renderSection2b(ctx, w, h, s),
  });

  for (const btn of presetBtns) {
    btn.addEventListener('click', () => {
      const p = DAMPING_PRESETS[btn.dataset.preset];
      if (!p) return;
      s.zeta = p.zeta;
      s.wn = p.wn;
      syncUI();
      replay();
    });
  }

  zetaSlider.addEventListener('input', () => {
    s.zeta = parseFloat(zetaSlider.value);
    syncUI();
    loop.drawNow();
  });

  wnSlider.addEventListener('input', () => {
    s.wn = parseFloat(wnSlider.value);
    syncUI();
    loop.drawNow();
  });

  refsChk.addEventListener('change', () => {
    s.showRefs = refsChk.checked;
    loop.drawNow();
  });

  replayBtn.addEventListener('click', replay);
  resetBtn.addEventListener('click', () => {
    s.zeta = DAMPING_PRESETS.underdamped.zeta;
    s.wn = DAMPING_PRESETS.underdamped.wn;
    s.showRefs = true;
    refsChk.checked = true;
    syncUI();
    replay();
  });

  syncUI();
}

function renderSection2b(ctx, w, h, s) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  const pad = 10;
  const gap = 10;
  const raceW = Math.max(115, Math.round((w - pad * 2 - gap * 2) * 0.19));
  const poleW = Math.max(185, Math.round((w - pad * 2 - gap * 2) * 0.32));
  const stepW = w - pad * 2 - gap * 2 - raceW - poleW;

  drawRaceTrack(ctx, { x: pad, y: pad, w: raceW, h: h - pad * 2 }, s);
  drawStepPlot(ctx, { x: pad + raceW + gap, y: pad, w: stepW, h: h - pad * 2 }, s);
  drawPoleMap(ctx, { x: pad + raceW + gap + stepW + gap, y: pad, w: poleW, h: h - pad * 2 }, s);
}

function drawRaceTrack(ctx, rect, s) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, 'LIVE STEP RACE');

  const top = rect.y + 34;
  const bot = rect.y + rect.h - 26;
  const trackH = Math.max(40, bot - top);
  const yMin = -0.1;
  const yMax = 2.05;
  const mapY = (val) => bot - ((clamp(val, yMin, yMax) - yMin) / (yMax - yMin)) * trackH;

  ctx.save();
  // 2% band around 1.0
  const yBandTop = mapY(1.02);
  const yBandBot = mapY(0.98);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.14)';
  ctx.fillRect(rect.x + 12, yBandTop, rect.w - 24, yBandBot - yBandTop);

  // Reference lines (0, 1, 2)
  ctx.font = `10px ${FONT_MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const tick of [0, 1, 2]) {
    const ty = mapY(tick);
    ctx.strokeStyle = tick === 1 ? COLORS.target : COLORS.grid;
    ctx.lineWidth = tick === 1 ? 1.5 : 1;
    if (tick === 1) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(rect.x + 12, ty);
    ctx.lineTo(rect.x + rect.w - 12, ty);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = tick === 1 ? COLORS.target : COLORS.muted;
    ctx.fillText(tick === 1 ? 'r=1' : `${tick}`, rect.x + 14, ty - 7);
  }

  // Reference regime dots
  if (s.showRefs) {
    const laneStep = (rect.w - 44) / 4;
    REF_REGIMES.forEach((ref, idx) => {
      const yVal = evalStepResponse(s.t, ref.zeta, s.wn);
      const cx = rect.x + 28 + idx * laneStep;
      const cy = mapY(yVal);
      ctx.fillStyle = ref.color;
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Active mass indicator
  const activeY = evalStepResponse(s.t, s.zeta, s.wn);
  const ax = rect.x + rect.w * 0.72;
  const ay = mapY(activeY);
  const ay0 = mapY(0);

  // Spring/stem visual from 0
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(ax, ay0);
  ctx.lineTo(ax, ay);
  ctx.stroke();

  ctx.fillStyle = COLORS.warn;
  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 1.5;
  roundRect(ctx, ax - 12, ay - 8, 24, 16, 4);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLORS.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`y=${activeY.toFixed(2)}  t=${s.t.toFixed(1)}s`, rect.x + rect.w * 0.5, rect.y + rect.h - 6);
  ctx.restore();
}

function drawStepPlot(ctx, rect, s) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, 'STEP RESPONSE y(t)');

  const padL = 38;
  const padR = 14;
  const padT = 30;
  const padB = 26;
  const px = rect.x + padL;
  const py = rect.y + padT;
  const pw = Math.max(30, rect.w - padL - padR);
  const ph = Math.max(30, rect.h - padT - padB);

  const yMin = -0.1;
  const yMax = 2.05;
  const mapX = (t) => px + (t / SIM_DURATION) * pw;
  const mapY = (y) => py + ph - ((clamp(y, yMin, yMax) - yMin) / (yMax - yMin)) * ph;

  ctx.save();
  // Grid & y-ticks
  ctx.font = `10px ${FONT_MONO}`;
  for (const yt of [0, 0.5, 1.0, 1.5, 2.0]) {
    const gy = mapY(yt);
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, gy);
    ctx.lineTo(px + pw, gy);
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(yt.toFixed(1), px - 5, gy);
  }

  for (let tt = 0; tt <= SIM_DURATION; tt += 2) {
    const gx = mapX(tt);
    ctx.strokeStyle = COLORS.grid;
    ctx.beginPath();
    ctx.moveTo(gx, py);
    ctx.lineTo(gx, py + ph);
    ctx.stroke();
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${tt}s`, gx, py + ph + 5);
  }

  ctx.strokeStyle = COLORS.axis;
  ctx.strokeRect(px, py, pw, ph);

  ctx.beginPath();
  ctx.rect(px, py, pw, ph);
  ctx.clip();

  // ±2% settling band
  const bTop = mapY(1.02);
  const bBot = mapY(0.98);
  ctx.fillStyle = 'rgba(52, 211, 153, 0.14)';
  ctx.fillRect(px, bTop, pw, bBot - bTop);

  // Target y = 1.0
  const rY = mapY(1.0);
  ctx.strokeStyle = COLORS.target;
  ctx.lineWidth = 1.3;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(px, rY);
  ctx.lineTo(px + pw, rY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Ghost reference curves
  if (s.showRefs) {
    for (const ref of REF_REGIMES) {
      ctx.strokeStyle = ref.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i <= 160; i++) {
        const t = (i / 160) * SIM_DURATION;
        const cx = mapX(t);
        const cy = mapY(evalStepResponse(t, ref.zeta, s.wn));
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  }

  // Active curve (full faint preview + solid up to s.t)
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i <= 200; i++) {
    const t = (i / 200) * SIM_DURATION;
    const cx = mapX(t);
    const cy = mapY(evalStepResponse(t, s.zeta, s.wn));
    if (i === 0) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  }
  ctx.stroke();

  ctx.strokeStyle = COLORS.warn;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  const stepsNow = Math.max(2, Math.round((s.t / SIM_DURATION) * 200));
  for (let i = 0; i <= stepsNow; i++) {
    const t = (i / stepsNow) * s.t;
    const cx = mapX(t);
    const cy = mapY(evalStepResponse(t, s.zeta, s.wn));
    if (i === 0) ctx.moveTo(cx, cy);
    else ctx.lineTo(cx, cy);
  }
  ctx.stroke();

  // Playback cursor dot
  const curY = evalStepResponse(s.t, s.zeta, s.wn);
  ctx.fillStyle = COLORS.warn;
  ctx.beginPath();
  ctx.arc(mapX(s.t), mapY(curY), 4.2, 0, Math.PI * 2);
  ctx.fill();

  // Overshoot peak annotation for underdamped
  const metrics = computeSecondOrderMetrics(s.zeta, s.wn);
  if (s.zeta > 0.02 && s.zeta < 0.99 && metrics.peakTime <= SIM_DURATION) {
    const yPeak = evalStepResponse(metrics.peakTime, s.zeta, s.wn);
    const pxPeak = mapX(metrics.peakTime);
    const pyPeak = mapY(yPeak);
    ctx.strokeStyle = COLORS.danger;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(pxPeak, rY);
    ctx.lineTo(pxPeak, pyPeak);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = COLORS.danger;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`Mp +${metrics.overshootPct.toFixed(1)}%`, Math.min(px + pw - 74, pxPeak + 4), pyPeak - 3);
  }

  ctx.restore();

  // Reference legend inside top-right
  if (s.showRefs) {
    ctx.save();
    ctx.font = `9.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    let lx = rect.x + rect.w - 14;
    const ly = rect.y + 9;
    const items = [
      { label: 'Active', color: COLORS.warn },
      ...REF_REGIMES,
    ];
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      ctx.fillStyle = it.color;
      ctx.fillText(it.label, lx, ly);
      lx -= ctx.measureText(it.label).width + 10;
    }
    ctx.restore();
  }
}

function drawPoleMap(ctx, rect, s) {
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, 'COMPLEX s-PLANE POLES');

  const pad = 16;
  const px = rect.x + pad;
  const py = rect.y + 30;
  const pw = rect.w - pad * 2;
  const ph = rect.h - 68;

  const reMin = -12;
  const reMax = 2;
  const imMax = 7;
  const scale = Math.min(pw / (reMax - reMin), ph / (2 * imMax));
  const originX = px + pw - reMax * scale;
  const originY = py + ph * 0.5;

  const mapRe = (re) => originX + re * scale;
  const mapIm = (im) => originY - im * scale;

  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, pw, ph);
  ctx.clip();

  // Shade unstable Right Half-Plane (Re > 0)
  ctx.fillStyle = 'rgba(248, 113, 113, 0.10)';
  ctx.fillRect(originX, py, px + pw - originX, ph);

  // Axes
  ctx.strokeStyle = COLORS.axis;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(px, originY);
  ctx.lineTo(px + pw, originY);
  ctx.moveTo(originX, py);
  ctx.lineTo(originX, py + ph);
  ctx.stroke();

  // Constant omega_n semicircle in LHP
  const radiusPx = s.wn * scale;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.arc(originX, originY, radiusPx, Math.PI * 0.5, Math.PI * 1.5);
  ctx.stroke();
  ctx.setLineDash([]);

  // Axis labels
  ctx.font = `9.5px ${FONT_MONO}`;
  ctx.fillStyle = COLORS.muted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('Im(s)', originX - 5, py + 4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText('Re(s)', px + 4, originY - 3);
  ctx.fillStyle = 'rgba(248, 113, 113, 0.8)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('Re>0', px + pw - 4, py + 4);

  // Draw poles s1 and s2
  const poles = computePoles(s.zeta, s.wn);
  const poleColor =
    poles.type === 'undamped'
      ? COLORS.danger
      : poles.type === 'underdamped'
        ? COLORS.primary
        : poles.type === 'critical'
          ? COLORS.good
          : COLORS.purple;

  for (const p of [poles.s1, poles.s2]) {
    const cx = clamp(mapRe(p.re), px + 6, px + pw - 6);
    const cy = clamp(mapIm(p.im), py + 6, py + ph - 6);
    drawCross(ctx, cx, cy, 5.5, poleColor);
  }

  ctx.restore();

  ctx.save();
  ctx.strokeStyle = COLORS.panelBorder;
  ctx.strokeRect(px, py, pw, ph);

  // Pole coordinates footer
  ctx.font = `10px ${FONT_MONO}`;
  ctx.fillStyle = COLORS.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  let poleText = '';
  if (poles.type === 'undamped') {
    poleText = `s = ±j${s.wn.toFixed(1)}`;
  } else if (poles.type === 'underdamped') {
    poleText = `s = ${poles.s1.re.toFixed(2)} ± j${poles.s1.im.toFixed(2)}`;
  } else if (poles.type === 'critical') {
    poleText = `s₁ = s₂ = ${poles.s1.re.toFixed(2)} (double)`;
  } else {
    poleText = `s₁=${poles.s1.re.toFixed(2)}, s₂=${poles.s2.re.toFixed(2)}`;
  }
  ctx.fillText(poleText, rect.x + rect.w * 0.5, rect.y + rect.h - 10);
  ctx.restore();
}

function drawCross(ctx, x, y, r, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - r, y - r);
  ctx.lineTo(x + r, y + r);
  ctx.moveTo(x - r, y + r);
  ctx.lineTo(x + r, y - r);
  ctx.stroke();
  ctx.restore();
}
