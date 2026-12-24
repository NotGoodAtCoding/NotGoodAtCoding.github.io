import { UnderwaterAudioEngine } from './audio-engine.js';
import { clamp, mat4LookAt, mat4Mul, mat4Perspective, v3Add } from './math3d.js';
import { PS2UnderwaterRenderer } from './renderer.js';
import { BIOMES, SPECIES_META, UnderwaterWorld } from './world.js';

function initApp() {
  const canvas = document.getElementById('ocean-canvas');
  const errorBox = document.getElementById('webgl-error');
  const hudLayer = document.getElementById('hud-layer');

  let renderer;
  let world;
  try {
    renderer = new PS2UnderwaterRenderer(canvas);
    world = new UnderwaterWorld(renderer);
  } catch (err) {
    errorBox.hidden = false;
    errorBox.textContent = err instanceof Error ? err.message : String(err);
    return;
  }

  const audio = new UnderwaterAudioEngine();

  // Expose runtime hooks for debugging/inspection
  window.__UNDERWATER_WORLD__ = world;
  window.__UNDERWATER_AUDIO__ = audio;

  // HUD elements
  const biomeNameEl = document.getElementById('biome-name');
  const depthEl = document.getElementById('depth-readout');
  const musicHintEl = document.getElementById('music-hint');
  const faunaListEl = document.getElementById('fauna-list');
  const audioStatusEl = document.getElementById('audio-status');
  const audioBanner = document.getElementById('audio-start-banner');
  const audioBtn = document.getElementById('btn-audio');
  const volSlider = document.getElementById('vol-slider');
  const specCanvas = document.getElementById('audio-spec');
  const specCtx = specCanvas ? specCanvas.getContext('2d') : null;
  const scrubberTrack = document.getElementById('scrubber-track');
  const scrubberThumb = document.getElementById('scrubber-thumb');
  const pauseBtn = document.getElementById('btn-pause');
  const recenterBtn = document.getElementById('btn-recenter');
  const hudToggleBtn = document.getElementById('btn-hud-toggle');

  const biomeBtns = [...document.querySelectorAll('[data-biome]')];
  const speedBtns = [...document.querySelectorAll('[data-speed]')];
  const retroBtns = [...document.querySelectorAll('[data-retro]')];
  const bpmBtns = [...document.querySelectorAll('[data-bpm]')];
  const mixFills = {
    reef: document.querySelector('[data-mix="reef"]'),
    kelp: document.querySelector('[data-mix="kelp"]'),
    open: document.querySelector('[data-mix="open"]'),
    deep: document.querySelector('[data-mix="deep"]'),
  };

  function syncAudioUi() {
    const active = audio.running && !audio.muted;
    audioBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    audioBtn.textContent = active ? 'Audio: On' : audio.running ? 'Audio: Muted' : 'Audio: Off';
    audioStatusEl.textContent = active ? `LIVE · ${audio.bpm} BPM` : audio.running ? 'MUTED' : 'AUDIO STANDBY';
    audioStatusEl.style.color = active ? 'var(--hud-accent)' : '';
    if (audio.running) {
      audioBanner.hidden = true;
    }
  }

  async function toggleAudio() {
    try {
      if (!audio.running) {
        await audio.start();
        audio.setMuted(false);
        audio.updateTelemetry(world.telemetry);
      } else {
        audio.setMuted(!audio.muted);
      }
      syncAudioUi();
    } catch (err) {
      audioStatusEl.textContent = 'AUDIO ERROR';
      console.error('Failed to start audio:', err);
    }
  }

  audioBtn.addEventListener('click', toggleAudio);
  audioBanner.addEventListener('click', async () => {
    if (!audio.running) {
      await toggleAudio();
    } else if (audio.muted) {
      audio.setMuted(false);
      syncAudioUi();
    }
  });

  volSlider.addEventListener('input', () => {
    audio.setVolume(parseFloat(volSlider.value));
    if (audio.muted && parseFloat(volSlider.value) > 0) {
      audio.setMuted(false);
      syncAudioUi();
    }
  });

  for (const btn of bpmBtns) {
    btn.addEventListener('click', () => {
      audio.setBpm(parseInt(btn.dataset.bpm, 10));
      for (const b of bpmBtns) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      syncAudioUi();
    });
  }

  function jumpTo(target) {
    world.jumpToBiome(target);
    world.update(0, elapsed);
    audio.updateTelemetry(world.telemetry);
    refreshHud(true);
  }

  // Biome quick-jump buttons
  for (const btn of biomeBtns) {
    btn.addEventListener('click', () => jumpTo(btn.dataset.biome));
  }

  // Speed selector
  for (const btn of speedBtns) {
    btn.addEventListener('click', () => {
      world.speedMultiplier = parseFloat(btn.dataset.speed);
      for (const b of speedBtns) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
  }

  // PS2 Retro filter mode
  for (const btn of retroBtns) {
    btn.addEventListener('click', () => {
      renderer.setRetroMode(btn.dataset.retro);
      for (const b of retroBtns) b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
  }

  pauseBtn.addEventListener('click', () => {
    world.paused = !world.paused;
    pauseBtn.setAttribute('aria-pressed', world.paused ? 'true' : 'false');
    pauseBtn.textContent = world.paused ? 'Resume' : 'Pause';
  });

  recenterBtn.addEventListener('click', () => {
    world.lookYawOffset = 0;
    world.lookPitchOffset = -0.05;
  });

  let hudHidden = false;
  function toggleHud() {
    hudHidden = !hudHidden;
    hudLayer.classList.toggle('hud-hidden', hudHidden);
    hudToggleBtn.textContent = hudHidden ? 'Show HUD (H)' : 'Hide HUD (H)';
  }
  hudToggleBtn.addEventListener('click', toggleHud);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'h' || e.key === 'H') toggleHud();
    else if (e.key === 'm' || e.key === 'M') toggleAudio();
    else if (e.key === ' ') {
      e.preventDefault();
      pauseBtn.click();
    } else if (e.key === '1') jumpTo('reef');
    else if (e.key === '2') jumpTo('kelp');
    else if (e.key === '3') jumpTo('open');
    else if (e.key === '4') jumpTo('deep');
    else if (e.key === '5') jumpTo('wreck');
    else if (e.key === '6') jumpTo('tunnel');
  });

  // Scrubber drag to scrub anywhere along the 4-biome loop
  let scrubbing = false;
  function scrubFromEvent(e) {
    const rect = scrubberTrack.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 0.999);
    world.setPathU(frac);
    world.update(0, elapsed);
    audio.updateTelemetry(world.telemetry);
    refreshHud(true);
  }
  scrubberTrack.addEventListener('pointerdown', (e) => {
    scrubbing = true;
    scrubberTrack.setPointerCapture(e.pointerId);
    scrubFromEvent(e);
  });
  scrubberTrack.addEventListener('pointermove', (e) => {
    if (scrubbing) scrubFromEvent(e);
  });
  scrubberTrack.addEventListener('pointerup', () => {
    scrubbing = false;
  });
  scrubberTrack.addEventListener('pointercancel', () => {
    scrubbing = false;
  });

  // Free look-around by dragging anywhere on the ocean canvas
  let draggingLook = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    draggingLook = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!draggingLook) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    world.lookYawOffset = clamp(world.lookYawOffset - dx * 0.0045, -1.65, 1.65);
    world.lookPitchOffset = clamp(world.lookPitchOffset - dy * 0.0038, -0.68, 0.62);
  });
  canvas.addEventListener('pointerup', () => {
    draggingLook = false;
  });
  canvas.addEventListener('pointercancel', () => {
    draggingLook = false;
  });

  window.addEventListener('resize', () => renderer.resize());

  function drawSpectrum(accentColor) {
    if (!specCtx) return;
    const w = specCanvas.width;
    const h = specCanvas.height;
    specCtx.clearRect(0, 0, w, h);

    const bins = audio.getSpectrum();
    const bars = 24;
    const barW = (w - 8) / bars;

    for (let i = 0; i < bars; i++) {
      let amp = 0.08;
      if (bins && !audio.muted) {
        amp = Math.max(0.08, (bins[Math.min(bins.length - 1, i)] || 0) / 255);
      } else {
        // Gentle idle ocean ripple when audio is on standby
        amp = 0.10 + 0.08 * Math.sin(elapsed * 2.2 + i * 0.42);
      }
      const bh = Math.max(2, amp * (h - 6));
      specCtx.fillStyle = bins && !audio.muted ? accentColor : 'rgba(142, 178, 194, 0.35)';
      specCtx.fillRect(4 + i * barW + 1, h - 3 - bh, Math.max(2, barW - 2.5), bh);
    }
  }

  // Throttled HUD refresh (~10 Hz) so DOM stays super lightweight
  let hudTimer = 0;
  function refreshHud(force = false) {
    if (!force && hudTimer < 0.1) return;
    hudTimer = 0;

    const tel = world.telemetry;
    const dom = tel.dominantBiome;
    const tunnelActive = (tel.tunnelProx || 0) >= 0.35;
    const wreckActive = !tunnelActive && (tel.nearbySpecies.shipwreck || 0) >= 0.42;
    const accentColor = tunnelActive ? '#fb7185' : wreckActive ? '#f97316' : dom.accentColor;

    document.documentElement.style.setProperty('--hud-accent', accentColor);
    biomeNameEl.textContent = tunnelActive ? 'Volcanic Tunnel' : wreckActive ? 'Steel Shipwreck' : dom.name;
    depthEl.textContent = `${tel.depthMeters} m`;
    musicHintEl.textContent = tunnelActive
      ? 'Gooey anemone squelch, choppy crustacean perc & urchin breakcore'
      : wreckActive
        ? 'Industrial steel hull resonance, metallic clangs & naval sonar'
        : dom.musicHint;
    scrubberThumb.style.left = `${(tel.pathU * 100).toFixed(2)}%`;

    for (const btn of biomeBtns) {
      const pressed = tunnelActive
        ? btn.dataset.biome === 'tunnel'
        : wreckActive
          ? btn.dataset.biome === 'wreck'
          : btn.dataset.biome === dom.id;
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    }
    for (const b of BIOMES) {
      const fill = mixFills[b.id];
      if (fill) {
        fill.style.width = `${Math.round(tel.biomeWeights[b.id] * 100)}%`;
        fill.style.background = b.accentColor;
      }
    }

    const pulses = audio.getActivePulses();
    const active = Object.entries(tel.nearbySpecies)
      .filter(([, score]) => score >= 0.04)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    if (active.length === 0) {
      faunaListEl.innerHTML = `<div class="fauna-empty">Scanning open water column...</div>`;
    } else {
      faunaListEl.innerHTML = active
        .map(([key, score]) => {
          const meta = SPECIES_META[key];
          const pct = Math.round(score * 100);
          const pulsing = audio.running && !audio.muted && (pulses[key] || 0) > 0.15;
          return `
            <div class="fauna-row${pulsing ? ' is-pulsing' : ''}">
              <div class="fauna-row-top">
                <span class="fauna-name">${meta.label}</span>
                <span class="fauna-motif">${meta.motif}</span>
                <span class="fauna-pct">${pct}%</span>
              </div>
              <div class="fauna-bar">
                <div class="fauna-bar-fill" style="width:${pct}%;background:${meta.color}"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  // Main render loop
  const projMat = new Float32Array(16);
  const viewMat = new Float32Array(16);
  const viewProjMat = new Float32Array(16);
  let lastNow = performance.now();
  let elapsed = 0;

  function frame(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    elapsed += dt;
    hudTimer += dt;

    world.update(dt, elapsed);
    try {
      audio.updateTelemetry(world.telemetry);
    } catch (err) {
      console.error('Audio telemetry update error:', err);
    }

    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    mat4Perspective((64 * Math.PI) / 180, aspect, 0.6, 235, projMat);
    const lookTarget = v3Add(world.camPos, world.camForward);
    mat4LookAt(world.camPos, lookTarget, [0, 1, 0], viewMat);
    mat4Mul(projMat, viewMat, viewProjMat);

    renderer.renderFrame({
      viewProj: viewProjMat,
      camPos: world.camPos,
      camPitch: world.camPitch,
      time: elapsed,
      env: world.env,
      drawables: world.drawables,
      godRays: world.godRays,
    });

    const specColor = (world.telemetry.tunnelProx || 0) >= 0.35
      ? '#fb7185'
      : (world.telemetry.nearbySpecies.shipwreck || 0) >= 0.42
        ? '#f97316'
        : world.telemetry.dominantBiome.accentColor;
    drawSpectrum(specColor);
    refreshHud(false);
    requestAnimationFrame(frame);
  }

  syncAudioUi();
  refreshHud(true);
  requestAnimationFrame(frame);
}

initApp();
