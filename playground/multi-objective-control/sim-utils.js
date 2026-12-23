// Shared helpers, Canvas 2D primitives, linear algebra / Riccati solver,
// 3D perspective projection, and multi-objective charts for Control Theory II.

export {
  COLORS,
  FONT_MONO,
  FONT_SANS,
  RingBuffer,
  attachCanvasDrag,
  bindSegGroup,
  clamp,
  createSimLoop,
  drawArrow,
  drawPanel,
  drawStripChart,
  lerp,
  roundRect,
  setupCanvas,
} from '../control-theory/sim-utils.js';

import { COLORS, FONT_MONO, clamp, drawPanel } from '../control-theory/sim-utils.js';

// ---- Dense small-matrix linear algebra (row-major 2D arrays) ----

export function matZeros(r, c) {
  const out = new Array(r);
  for (let i = 0; i < r; i++) out[i] = new Float64Array(c);
  return out;
}

export function matEye(n) {
  const out = matZeros(n, n);
  for (let i = 0; i < n; i++) out[i][i] = 1;
  return out;
}

export function matDiag(vals) {
  const n = vals.length;
  const out = matZeros(n, n);
  for (let i = 0; i < n; i++) out[i][i] = vals[i];
  return out;
}

export function matT(A) {
  const r = A.length;
  const c = A[0].length;
  const out = matZeros(c, r);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) out[j][i] = A[i][j];
  }
  return out;
}

export function matMul(A, B) {
  const r = A.length;
  const k = A[0].length;
  const c = B[0].length;
  const out = matZeros(r, c);
  for (let i = 0; i < r; i++) {
    const ai = A[i];
    const oi = out[i];
    for (let m = 0; m < k; m++) {
      const aim = ai[m];
      if (aim === 0) continue;
      const bm = B[m];
      for (let j = 0; j < c; j++) oi[j] += aim * bm[j];
    }
  }
  return out;
}

export function matAdd(A, B) {
  const r = A.length;
  const c = A[0].length;
  const out = matZeros(r, c);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) out[i][j] = A[i][j] + B[i][j];
  }
  return out;
}

export function matSub(A, B) {
  const r = A.length;
  const c = A[0].length;
  const out = matZeros(r, c);
  for (let i = 0; i < r; i++) {
    for (let j = 0; j < c; j++) out[i][j] = A[i][j] - B[i][j];
  }
  return out;
}

export function matInv(M) {
  const n = M.length;
  const aug = new Array(n);
  for (let i = 0; i < n; i++) {
    aug[i] = new Float64Array(2 * n);
    for (let j = 0; j < n; j++) aug[i][j] = M[i][j];
    aug[i][n + i] = 1;
  }

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(aug[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }
    const diag = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) aug[r][j] -= f * aug[col][j];
    }
  }

  const inv = matZeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) inv[i][j] = aug[i][n + j];
  }
  return inv;
}

/**
 * Solves the Discrete-Time Algebraic Riccati Equation (DARE):
 *   P = A^T P A - A^T P B (R + B^T P B)^{-1} B^T P A + Q
 * and returns { K, P } where K = (R + B^T P B)^{-1} B^T P A.
 */
export function solveDARE(A, B, Q, R, maxIter = 250, tol = 1e-7) {
  const AT = matT(A);
  const BT = matT(B);
  let P = Q.map((row) => Float64Array.from(row));

  for (let iter = 0; iter < maxIter; iter++) {
    const PA = matMul(P, A);
    const PB = matMul(P, B);
    const BtPB = matMul(BT, PB);
    const S = matAdd(R, BtPB);
    const Sinv = matInv(S);
    if (!Sinv) break;

    const BtPA = matMul(BT, PA);
    const K = matMul(Sinv, BtPA);
    const AtPA = matMul(AT, PA);
    const AtPBK = matMul(matMul(AT, PB), K);
    const Pnext = matAdd(matSub(AtPA, AtPBK), Q);

    // Symmetrize for numerical hygiene
    let maxDiff = 0;
    const n = P.length;
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        const sym = 0.5 * (Pnext[i][j] + Pnext[j][i]);
        Pnext[i][j] = sym;
        Pnext[j][i] = sym;
        const d = Math.abs(sym - P[i][j]);
        if (d > maxDiff) maxDiff = d;
      }
    }
    P = Pnext;
    if (maxDiff < tol) {
      return { K, P, iterations: iter + 1 };
    }
  }

  const S = matAdd(R, matMul(BT, matMul(P, B)));
  const Sinv = matInv(S) || matEye(R.length);
  const K = matMul(Sinv, matMul(BT, matMul(P, A)));
  return { K, P, iterations: maxIter };
}

// ---- 3D Perspective Camera & Projection Helpers ----

export function createOrbitCamera({
  target = [0, 0, 0],
  distance = 900,
  yaw = -0.78,
  pitch = 0.42,
  fov = 0.78,
} = {}) {
  return { target: [...target], distance, yaw, pitch, fov };
}

export function getCameraBasis(cam) {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);

  // World coordinates: X = East, Y = North, Z = Up
  const eye = [
    cam.target[0] + cam.distance * cp * cy,
    cam.target[1] + cam.distance * cp * sy,
    cam.target[2] + cam.distance * sp,
  ];

  // Forward points from eye toward target
  const fx = cam.target[0] - eye[0];
  const fy = cam.target[1] - eye[1];
  const fz = cam.target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const fwd = [fx / fl, fy / fl, fz / fl];

  // Right = normalize(fwd x worldUp(0,0,1))
  const rx = fwd[1];
  const ry = -fwd[0];
  const rl = Math.hypot(rx, ry) || 1;
  const right = [rx / rl, ry / rl, 0];

  // Up = right x fwd
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];

  return { eye, fwd, right, up };
}

export function projectPoint3D(pt, basis, cam, rect) {
  const dx = pt[0] - basis.eye[0];
  const dy = pt[1] - basis.eye[1];
  const dz = pt[2] - basis.eye[2];

  const depth = dx * basis.fwd[0] + dy * basis.fwd[1] + dz * basis.fwd[2];
  if (depth <= 1.0) return null;

  const rx = dx * basis.right[0] + dy * basis.right[1] + dz * basis.right[2];
  const uy = dx * basis.up[0] + dy * basis.up[1] + dz * basis.up[2];

  const focal = (Math.min(rect.w, rect.h) * 0.5) / Math.tan(cam.fov * 0.5);
  const scale = focal / depth;
  return {
    x: rect.x + rect.w * 0.5 + rx * scale,
    y: rect.y + rect.h * 0.52 - uy * scale,
    depth,
    scale,
  };
}

// ---- Multi-Objective Visualization Helpers ----

/**
 * Draws a Parallel Coordinates plot for N-dimensional output spaces.
 * axes: [{ key, label, unit, min, max, boundMax?, invert? }]
 * lines: [{ id, label, color, values: { [key]: num }, feasible, active, width }]
 */
export function drawParallelCoordinates(ctx, rect, axes, lines, opts = {}) {
  const { title = '4D Output Space · Parallel Coordinates' } = opts;
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, title);

  const padL = 28;
  const padR = 28;
  const padT = 36;
  const padB = 34;
  const plotX = rect.x + padL;
  const plotY = rect.y + padT;
  const plotW = Math.max(40, rect.w - padL - padR);
  const plotH = Math.max(40, rect.h - padT - padB);

  const nAxes = axes.length;
  const axisX = (i) => (nAxes === 1 ? plotX + plotW * 0.5 : plotX + (i / (nAxes - 1)) * plotW);
  const mapVal = (axis, v) => {
    const t = clamp((v - axis.min) / Math.max(1e-6, axis.max - axis.min), 0, 1);
    // Lower is better at bottom? Actually top = high value, bottom = low value (ideal down)
    return plotY + plotH - t * plotH;
  };

  ctx.save();

  // Draw vertical axes and bound-violation zones
  for (let i = 0; i < nAxes; i++) {
    const ax = axes[i];
    const x = axisX(i);

    // Shaded forbidden region above boundMax
    if (ax.boundMax !== undefined && ax.boundMax < ax.max) {
      const by = mapVal(ax, ax.boundMax);
      ctx.fillStyle = 'rgba(248, 113, 113, 0.16)';
      ctx.fillRect(x - 12, plotY, 24, Math.max(0, by - plotY));
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x - 14, by);
      ctx.lineTo(x + 14, by);
      ctx.stroke();

      ctx.fillStyle = COLORS.danger;
      ctx.font = `600 9px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const bStr = ax.format ? ax.format(ax.boundMax) : ax.boundMax.toFixed(1);
      ctx.fillText(`≤${bStr}`, x, Math.max(plotY + 10, by - 2));
    }

    // Axis line
    ctx.strokeStyle = COLORS.axis;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(x, plotY);
    ctx.lineTo(x, plotY + plotH);
    ctx.stroke();

    // Min/max tick labels
    ctx.fillStyle = COLORS.muted;
    ctx.font = `9px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const maxStr = ax.format ? ax.format(ax.max) : ax.max.toFixed(0);
    ctx.fillText(maxStr, x, plotY - 3);

    ctx.textBaseline = 'top';
    const minStr = ax.format ? ax.format(ax.min) : ax.min.toFixed(0);
    ctx.fillText(minStr, x, plotY + plotH + 3);

    // Axis title
    ctx.fillStyle = COLORS.text;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.fillText(ax.label, x, plotY + plotH + 15);
  }

  // Draw inactive / infeasible lines first, then active line on top
  const sorted = [...lines].sort((a, b) => (a.active ? 1 : 0) - (b.active ? 1 : 0));

  for (const line of sorted) {
    ctx.save();
    ctx.strokeStyle = line.feasible ? line.color : COLORS.danger;
    ctx.globalAlpha = line.active ? 1.0 : line.feasible ? 0.45 : 0.35;
    ctx.lineWidth = line.active ? 2.8 : 1.5;
    if (!line.feasible) ctx.setLineDash([4, 4]);

    ctx.beginPath();
    for (let i = 0; i < nAxes; i++) {
      const ax = axes[i];
      const px = axisX(i);
      const py = mapVal(ax, line.values[ax.key]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Nodes on axes for active polyline
    if (line.active) {
      ctx.setLineDash([]);
      for (let i = 0; i < nAxes; i++) {
        const ax = axes[i];
        const px = axisX(i);
        const py = mapVal(ax, line.values[ax.key]);
        ctx.fillStyle = line.feasible ? line.color : COLORS.danger;
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = COLORS.bg;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Subtle "lower is better" hint top right
  ctx.fillStyle = COLORS.muted;
  ctx.font = `9px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText('↓ lower = better', rect.x + rect.w - 10, rect.y + 9);

  ctx.restore();
}

/**
 * Draws a 4+ axis spider / radar chart for normalized multi-output metrics.
 * axes: [{ label, value (0..1, higher=better), rawText }]
 */
export function drawRadarChart(ctx, rect, axes, opts = {}) {
  const {
    title = 'Output Performance Profile',
    color = COLORS.primary,
    ghostValues = null,
    ghostColor = 'rgba(245, 158, 11, 0.55)',
  } = opts;
  drawPanel(ctx, rect.x, rect.y, rect.w, rect.h, title);

  const cx = rect.x + rect.w * 0.5;
  const cy = rect.y + rect.h * 0.55;
  const radius = Math.max(24, Math.min(rect.w * 0.34, rect.h * 0.34));
  const n = axes.length;

  ctx.save();
  // Concentric rings
  for (let ring = 1; ring <= 4; ring++) {
    const r = (radius * ring) / 4;
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / n;
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }

  // Spokes & labels
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / n;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    ctx.strokeStyle = COLORS.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + ux * radius, cy + uy * radius);
    ctx.stroke();

    const lx = cx + ux * (radius + 14);
    const ly = cy + uy * (radius + 14);
    ctx.fillStyle = COLORS.text;
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = Math.abs(ux) < 0.2 ? 'center' : ux > 0 ? 'left' : 'right';
    ctx.textBaseline = Math.abs(uy) < 0.2 ? 'middle' : uy > 0 ? 'top' : 'bottom';
    ctx.fillText(axes[i].label, lx, ly);

    if (axes[i].rawText) {
      ctx.fillStyle = COLORS.muted;
      ctx.font = `9px ${FONT_MONO}`;
      const dy = uy > 0.2 ? 11 : uy < -0.2 ? -11 : 11;
      ctx.fillText(axes[i].rawText, lx, ly + dy);
    }
  }

  // Optional ghost polygon (e.g. balanced reference)
  if (ghostValues && ghostValues.length === n) {
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / n;
      const r = radius * clamp(ghostValues[i], 0.05, 1.0);
      const px = cx + Math.cos(ang) * r;
      const py = cy + Math.sin(ang) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Active polygon
  ctx.fillStyle = color.startsWith('#') ? `${color}33` : 'rgba(56, 189, 248, 0.22)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / n;
    const r = radius * clamp(axes[i].value, 0.05, 1.0);
    const px = cx + Math.cos(ang) * r;
    const py = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Vertices
  for (let i = 0; i < n; i++) {
    const ang = -Math.PI * 0.5 + (i * Math.PI * 2) / n;
    const r = radius * clamp(axes[i].value, 0.05, 1.0);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
