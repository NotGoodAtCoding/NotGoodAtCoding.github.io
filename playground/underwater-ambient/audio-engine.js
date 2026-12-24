// Procedural Web Audio API Ambient Jungle & Liquid DnB Engine
// Driven continuously by the 3D Underwater World's biome weights and per-species proximity telemetry.
//
// Harmonic foundation: Shared D Major / B Minor / E Dorian / F# Aeolian pitch pool
//   { D, E, F#, G, A, B, C# } so crossfading across all 4 biomes is always consonant.
//
// Biome core layers:
//   - Coral Reef:  Sunlit Dmaj9 pads, airy half-time/liquid tops, light melodic chimes
//   - Kelp Forest: Lush Em9/Bm9 pads, rolling liquid DnB breakbeat, woody percussion
//   - Open Ocean:  Expansive Bm9/Gmaj7 pads, driving Amen-style chops, wavy sub-bass
//   - Deep Ocean:  Cavernous F#m9 pads, sparse dub breaks, detuned wavy Reese bass
//
// Nearby animal motif stems:
//   reefFish -> Melodic Chimes | seaTurtle -> Warm Rhodes | eel -> Sinuous Acid Arp
//   kelpFish -> Woody Perc     | baitball  -> Shimmer Break | mantaRay -> Wavy Sub Swell
//   shark    -> Amen Chop Push | whale     -> Deep Vocal Swell | jellyfish -> Biolum Bell Arp
//   anglerfish -> Reese Growl  | squid     -> Dub Delay Chords

import { clamp, lerp } from './math3d.js';

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Pure D Major / B Minor Pentatonic registers { D, E, F#, A, B }
// Every note is effortlessly consonant across all 4 biome chord progressions!
const PENTA_MELODY  = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83]; // D4 E4 F#4 A4 B4 D5 E5 F#5 A5 B5
const PENTA_SPARKLE = [74, 76, 78, 81, 83, 86, 88, 90];         // D5 E5 F#5 A5 B5 D6 E6 F#6 (warm, non-piercing)
const PENTA_JELLY   = [66, 69, 71, 74, 76, 78, 81, 83];         // F#4 A4 B4 D5 E5 F#5 A5 B5 (warm electric jelly range)
const PENTA_EEL     = [45, 47, 50, 52, 54, 57, 59, 62];         // A2 B2 D3 E3 F#3 A3 B3 D4
const PENTA_WOOD    = [57, 59, 62, 64, 66];                     // A3 B3 D4 E4 F#4

// Curated 2-bar (16 eighth-note slot) simple pentatonic motifs (-1 = rest).
// Each motif plays steadily for 6 bars (3 repetitions) before smoothly morphing over 2 bars into the next!
const PENTA_MOTIFS = [
  // 0: Sunlit Drift — gentle rising triad and warm sigh (5 notes / 2 bars)
  { name: 'Sunlit Drift',    moods: ['reef', 'kelp'], steps: [0, -1, -1, 2,  -1, -1, 4, -1,   3, -1, -1, 2,  -1, -1, 0, -1] },
  // 1: Tide Pool Echo — floating call & response
  { name: 'Tide Pool Echo',  moods: ['reef', 'open'], steps: [4, -1, -1, 2,  -1, 3, -1, -1,   2, -1, -1, -1,  0, -1, 2, -1] },
  // 2: Kelp Sway — smooth rising arch and settle
  { name: 'Kelp Sway',       moods: ['kelp', 'reef'], steps: [2, -1, -1, 3,  -1, -1, 4, -1,   5, -1, 4, -1,  -1, -1, 2, -1] },
  // 3: Abyssal Lullaby — sparse descending meditation
  { name: 'Abyssal Lullaby', moods: ['deep', 'open'], steps: [5, -1, -1, -1,  4, -1, -1, 2,   -1, -1, 3, -1,  2, -1, 0, -1] },
  // 4: Coral Ripple — airy pentatonic bloom with generous rests
  { name: 'Coral Ripple',    moods: ['reef', 'kelp'], steps: [0, -1, 2, -1,   4, -1, -1, -1,   5, -1, -1, 4,  2, -1, -1, -1] },
  // 5: Pelagic Horizon — spacious open-water arc
  { name: 'Pelagic Horizon', moods: ['open', 'deep'], steps: [4, -1, -1, 5,  -1, -1, 7, -1,   -1, 5, -1, 4,  -1, -1, 2, -1] },
  // 6: Current Pulse — hypnotic underwater pendulum
  { name: 'Current Pulse',   moods: ['kelp', 'open'], steps: [0, -1, -1, 2,  -1, -1, 3, -1,   2, -1, -1, 4,  -1, -1, 3, -1] },
  // 7: Moonlit Glow — soft suspended deep-water refrain
  { name: 'Moonlit Glow',    moods: ['deep', 'kelp'], steps: [2, -1, -1, 4,  -1, -1, 5, -1,   4, -1, -1, 2,  -1, 0, -1, -1] },
];

// 4-chord (8-bar) progressions per biome — all diatonic to 2 sharps!
const BIOME_CHORDS = {
  reef: [
    { root: 38, pad: [62, 66, 69, 73, 76] }, // Dmaj9
    { root: 43, pad: [59, 62, 66, 69, 74] }, // Gmaj9
    { root: 47, pad: [59, 62, 66, 69, 73] }, // Bm9
    { root: 45, pad: [61, 64, 66, 69, 74] }, // A6/9
  ],
  kelp: [
    { root: 40, pad: [59, 62, 64, 66, 71] }, // Em9
    { root: 47, pad: [59, 62, 66, 69, 73] }, // Bm9
    { root: 43, pad: [59, 62, 66, 67, 74] }, // Gmaj9
    { root: 42, pad: [57, 61, 64, 66, 69] }, // F#m7
  ],
  open: [
    { root: 47, pad: [59, 62, 66, 69, 73] }, // Bm9
    { root: 43, pad: [55, 59, 62, 66, 71] }, // Gmaj7
    { root: 40, pad: [52, 55, 59, 62, 66] }, // Em9
    { root: 42, pad: [54, 57, 61, 64, 69] }, // F#m9
  ],
  deep: [
    { root: 42, pad: [54, 57, 61, 64, 71] }, // F#m11
    { root: 38, pad: [50, 57, 61, 66, 69] }, // Dmaj9 dark low voicing
    { root: 40, pad: [52, 55, 59, 62, 66] }, // Em9
    { root: 47, pad: [47, 54, 57, 62, 66] }, // Bm7 low
  ],
};

// 16-step chilled liquid jungle drum patterns (values = velocity 0..1)
const KICK_PAT = {
  reef: [0.68, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0.50, 0,  0, 0, 0, 0],
  kelp: [0.84, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0.72, 0,  0, 0, 0, 0],
  open: [0.92, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0.80, 0,  0, 0, 0.38, 0],
  deep: [0.88, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0, 0,  0.50, 0, 0, 0],
};

// Deep 808 sub-boom triggers (spacious and weighty)
const BOOM_808_PAT = [1.0, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0.78, 0,  0, 0, 0, 0];

// Tuned rolling jungle toms: 0=rest, 1=low tom, 2=mid tom, 3=high tom (spacious, unhurried)
const TOM_PAT = [0, 0, 0, 0,  0, 0, 3, 0,  0, 0, 0, 2,  0, 0, 1, 0];

// Industrial shipwreck metallic anvil/pipe clang & gritty mechanical hits (spacious cavernous pacing)
const METAL_CLANG_PAT = [0, 0, 0, 0,  0.82, 0, 0, 0,  0, 0, 0, 0,  0, 0, 0.88, 0];
const INDUSTRIAL_HIT_PAT = [0, 0, 0.45, 0,  0, 0, 0, 0.52,  0, 0, 0, 0,  0.76, 0, 0, 0.50];

const SNARE_PAT = {
  reef: [0, 0, 0, 0,  0.52, 0, 0, 0.18,  0, 0, 0, 0,  0.56, 0, 0, 0],
  kelp: [0, 0, 0, 0,  0.76, 0, 0, 0.28,  0, 0.24, 0, 0,  0.80, 0, 0, 0.22],
  open: [0, 0, 0, 0,  0.88, 0, 0, 0.34,  0, 0.30, 0, 0,  0.90, 0, 0.24, 0.32],
  deep: [0, 0, 0, 0,  0, 0, 0, 0.28,  0.84, 0, 0, 0,  0, 0, 0.26, 0.20],
};

const HAT_PAT = {
  reef: [0.30, 0, 0.40, 0,  0.26, 0, 0.42, 0,  0.30, 0, 0.40, 0,  0.26, 0, 0.42, 0.18],
  kelp: [0.42, 0, 0.52, 0.18,  0.38, 0, 0.54, 0.22,  0.42, 0, 0.52, 0.18,  0.38, 0, 0.56, 0.24],
  open: [0.50, 0.20, 0.60, 0.22,  0.44, 0.20, 0.62, 0.26,  0.50, 0.20, 0.60, 0.24,  0.46, 0.22, 0.64, 0.28],
  deep: [0.32, 0, 0.42, 0,  0.26, 0, 0.38, 0.16,  0.32, 0, 0.42, 0,  0.26, 0, 0.36, 0.18],
};

// Kelp woody conga/kalimba syncopation (calm organic pocket)
const KELP_PERC_STEPS = [0, 0, 0.65, 0,  0, 0, 0.72, 0,  0, 0, 0, 0.68,  0, 0, 0.74, 0];

// Volcanic Tunnel patterns & registers
const PENTA_ANEMONE = [50, 52, 54, 57, 59, 62, 64, 66]; // D3 E3 F#3 A3 B3 D4 E4 F#4 (warm gooey range)
// Choppy percussive crustaceans: snapping lobster claws & scuttling crab pincers
const LOBSTER_CHOP_PAT = [0, 0.70, 0, 0.56,  0, 0, 0.78, 0,  0, 0.66, 0, 0.60,  0, 0.74, 0, 0.50];
const CRAB_CHOP_PAT    = [0, 0, 0.64, 0,  0.50, 0, 0, 0.76,  0.58, 0, 0.68, 0,  0, 0.54, 0.80, 0];
// Crunchy sea urchin breakcore retrigger subdivisions per 16th step (0=none, 2/3/4=rapid drill-n-bass slices!)
const URCHIN_BREAKCORE_PAT = [0, 0, 2, 0,  0, 0, 2, 3,  0, 0, 2, 0,  0, 3, 2, 4];

function createSoftSaturationCurve(amount = 14) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function createCrunchCurve(levels = 10) {
  // Staircase bit-crush + crisp clip curve for crunchy sea urchin breakcore texture
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    const driven = clamp(x * 1.65, -1, 1);
    curve[i] = Math.round(driven * levels) / levels;
  }
  return curve;
}

function createNoiseBuffer(ctx, seconds = 2.0) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    ch[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function createLushReverbIR(ctx, duration = 3.2, decay = 2.6) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * duration);
  const buf = ctx.createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) {
    const data = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      // Smooth early fade-in so reverb blooms softly without a harsh click
      const env = Math.min(1, i / (rate * 0.018)) * Math.pow(1 - t, decay);
      const white = Math.random() * 2 - 1;
      // Gentle one-pole lowpass darkens the reverb tail like warm underwater acoustics
      lp = lp + (white - lp) * (0.28 - 0.16 * t);
      data[i] = lp * env;
    }
  }
  return buf;
}

export class UnderwaterAudioEngine {
  constructor() {
    this.ctx = null;
    this.running = false;
    this.muted = false;
    this.bpm = 138;
    this.masterVolume = 0.78;

    this.stepIndex = 0;
    this.nextNoteTime = 0;
    this.schedulerId = null;

    // Structured pentatonic motif engine: holds a simple 2-bar motif for 6 bars,
    // then smoothly equal-power crossfades over 2 bars into the next biome-appropriate motif.
    this.motifState = {
      currentIdx: 0,
      nextIdx: 1,
      cycleBar: 0, // 0..5 = stable motif hold, 6..7 = smooth 2-bar transition
      holdBars: 6,
      transitionBars: 2,
    };

    this.telemetry = {
      biomeWeights: { reef: 1, kelp: 0, open: 0, deep: 0 },
      dominantBiome: { id: 'reef' },
      depthMeters: 20,
      nearbySpecies: {},
    };

    // Per-species trigger timestamps (seconds, performance.now()/1000) for HUD pulse feedback
    this.motifPulses = {};
    this.analyser = null;
    this.freqBins = null;

    // Continuous drone / bass / pad voices
    this.padVoices = [];
    this.etherealVoices = [];
    this.etherealGain = null;
    this.etherealFilter = null;
    this.reese = null;
    this.sub = null;
    this.whaleVoice = null;
    this.hullDrone = null;
    this.lastChordIdx = -1;
  }

  async start() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) throw new Error('Web Audio API is not supported in this browser.');
      this.ctx = new AudioCtx();
      this._buildGraph();
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    if (!this.running) {
      this.running = true;
      this.nextNoteTime = this.ctx.currentTime + 0.06;
      this._startScheduler();
    }
    this._applyMasterGain();
  }

  stop() {
    this.running = false;
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend();
    }
  }

  setMuted(muted) {
    this.muted = muted;
    this._applyMasterGain();
  }

  setVolume(vol) {
    this.masterVolume = clamp(vol, 0, 1);
    this._applyMasterGain();
  }

  setBpm(bpm) {
    this.bpm = clamp(bpm, 110, 168);
  }

  _applyMasterGain() {
    if (!this.masterGain || !this.ctx) return;
    const target = this.muted ? 0.0 : this.masterVolume * 0.85;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
  }

  _buildGraph() {
    const ctx = this.ctx;
    this.noiseBuf = createNoiseBuffer(ctx, 2.5);
    this.crunchCurve = createCrunchCurve(10);

    // Master chain: Mix -> Underwater Tone Filter -> Warm Saturator -> Glue Compressor -> Master Gain -> Analyser -> Out
    this.mixBus = ctx.createGain();
    this.mixBus.gain.value = 0.9;

    this.depthToneFilter = ctx.createBiquadFilter();
    this.depthToneFilter.type = 'lowpass';
    this.depthToneFilter.frequency.value = 14500;
    this.depthToneFilter.Q.value = 0.55;

    this.saturator = ctx.createWaveShaper();
    this.saturator.curve = createSoftSaturationCurve(10);
    this.saturator.oversample = '2x';

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 16;
    this.compressor.ratio.value = 3.6;
    this.compressor.attack.value = 0.008;
    this.compressor.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.0;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 64;
    this.analyser.smoothingTimeConstant = 0.78;
    this.freqBins = new Uint8Array(this.analyser.frequencyBinCount);

    this.mixBus.connect(this.depthToneFilter);
    this.depthToneFilter.connect(this.saturator);
    this.saturator.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Lush Stereo Convolution Reverb Bus
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.65;
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = createLushReverbIR(ctx, 3.2, 2.5);
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.44;
    this.reverbSend.connect(this.convolver);
    this.convolver.connect(this.reverbReturn);
    this.reverbReturn.connect(this.mixBus);

    // Stereo Ping-Pong Dub Tape Delay (dotted-8th synced)
    this.delaySend = ctx.createGain();
    this.delaySend.gain.value = 0.55;
    this.delayL = ctx.createDelay(1.2);
    this.delayR = ctx.createDelay(1.2);
    const stepSec = 60 / this.bpm / 4;
    this.delayL.delayTime.value = stepSec * 3;
    this.delayR.delayTime.value = stepSec * 4;

    this.delayFilter = ctx.createBiquadFilter();
    this.delayFilter.type = 'bandpass';
    this.delayFilter.frequency.value = 1350;
    this.delayFilter.Q.value = 0.75;

    this.delayFeedback = ctx.createGain();
    this.delayFeedback.gain.value = 0.44;

    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.68;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.68;

    this.delayReturn = ctx.createGain();
    this.delayReturn.gain.value = 0.36;

    this.delaySend.connect(this.delayFilter);
    this.delayFilter.connect(this.delayL);
    this.delayL.connect(panL);
    panL.connect(this.delayReturn);
    this.delayL.connect(this.delayR);
    this.delayR.connect(panR);
    panR.connect(this.delayReturn);
    this.delayR.connect(this.delayFeedback);
    this.delayFeedback.connect(this.delayFilter);
    this.delayReturn.connect(this.mixBus);

    // Build continuous ambient synth layers (Atmospheric Pad, Ethereal Shimmer Pad, Wavy Sub-Bass, Wavy Reese Bass, Whale Drone, Industrial Hull Drone)
    this._initPadSynth();
    this._initEtherealPad();
    this._initWavyBassSynths();
    this._initWhaleDrone();
    this._initHullDrone();
  }

  _initPadSynth() {
    const ctx = this.ctx;
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 1400;
    this.padFilter.Q.value = 0.9;

    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.16;

    // Gentle underwater chorus LFO modulating pad filter cutoff
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.17;
    lfoGain.gain.value = 340;
    lfo.connect(lfoGain);
    lfoGain.connect(this.padFilter.frequency);
    lfo.start();

    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.mixBus);
    this.padGain.connect(this.reverbSend);

    // 5 lush stereo voices for 9th/11th jungle pads
    const initChord = BIOME_CHORDS.reef[0].pad;
    for (let i = 0; i < 5; i++) {
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'triangle';
      const hz = midiToHz(initChord[i]);
      oscA.frequency.value = hz;
      oscB.frequency.value = hz;
      oscA.detune.value = -7 + i * 2.1;
      oscB.detune.value = 7 - i * 1.9;

      const vGain = ctx.createGain();
      vGain.gain.value = 0.12;
      const pan = ctx.createStereoPanner();
      pan.pan.value = lerp(-0.55, 0.55, i / 4);

      oscA.connect(vGain);
      oscB.connect(vGain);
      vGain.connect(pan);
      pan.connect(this.padFilter);
      oscA.start();
      oscB.start();
      this.padVoices.push({ oscA, oscB, pan });
    }
  }

  _initEtherealPad() {
    const ctx = this.ctx;
    // Heavenly upper-octave glass/choir shimmer pad washed heavily into the 3.2s stereo reverb
    this.etherealFilter = ctx.createBiquadFilter();
    this.etherealFilter.type = 'bandpass';
    this.etherealFilter.frequency.value = 2600;
    this.etherealFilter.Q.value = 0.65;

    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.frequency.value = 0.09;
    const shimmerDepth = ctx.createGain();
    shimmerDepth.gain.value = 720;
    shimmerLfo.connect(shimmerDepth);
    shimmerDepth.connect(this.etherealFilter.frequency);
    shimmerLfo.start();

    this.etherealGain = ctx.createGain();
    this.etherealGain.gain.value = 0.075;

    this.etherealFilter.connect(this.etherealGain);
    this.etherealGain.connect(this.reverbSend);
    const dryTap = ctx.createGain();
    dryTap.gain.value = 0.35;
    this.etherealGain.connect(dryTap);
    dryTap.connect(this.mixBus);

    // 4 airy upper-register detuned sine/triangle voices (+12 semitones above pad)
    const initChord = BIOME_CHORDS.reef[0].pad;
    for (let i = 0; i < 4; i++) {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.value = midiToHz(initChord[i + 1] + 12);
      osc.detune.value = (i - 1.5) * 6.5;

      const vGain = ctx.createGain();
      vGain.gain.value = 0.16;
      const pan = ctx.createStereoPanner();
      pan.pan.value = lerp(-0.78, 0.78, i / 3);

      osc.connect(vGain);
      vGain.connect(pan);
      pan.connect(this.etherealFilter);
      osc.start();
      this.etherealVoices.push({ osc, pan });
    }
  }

  _initWavyBassSynths() {
    const ctx = this.ctx;

    // 1. Open Ocean Wavy Liquid Sub-Bass (pure sine + warm 2nd harmonic triangle + slow aquatic wave LFO)
    const subOsc1 = ctx.createOscillator();
    const subOsc2 = ctx.createOscillator();
    subOsc1.type = 'sine';
    subOsc2.type = 'triangle';
    subOsc1.frequency.value = midiToHz(38);
    subOsc2.frequency.value = midiToHz(38);

    const subHarmGain = ctx.createGain();
    subHarmGain.gain.value = 0.24;

    const subFilter = ctx.createBiquadFilter();
    subFilter.type = 'lowpass';
    subFilter.frequency.value = 155;
    subFilter.Q.value = 0.95;

    // Wavy aquatic swell LFO on sub filter + subtle gain modulation
    const subWaveLfo = ctx.createOscillator();
    subWaveLfo.type = 'sine';
    subWaveLfo.frequency.value = 0.42;
    const subWaveDepth = ctx.createGain();
    subWaveDepth.gain.value = 55;
    subWaveLfo.connect(subWaveDepth);
    subWaveDepth.connect(subFilter.frequency);
    subWaveLfo.start();

    const subGain = ctx.createGain();
    subGain.gain.value = 0.06;

    subOsc1.connect(subFilter);
    subOsc2.connect(subHarmGain);
    subHarmGain.connect(subFilter);
    subFilter.connect(subGain);
    subGain.connect(this.mixBus);
    subOsc1.start();
    subOsc2.start();

    this.sub = { osc1: subOsc1, osc2: subOsc2, filter: subFilter, gainNode: subGain, waveLfo: subWaveLfo, waveDepth: subWaveDepth };

    // 2. Deep Ocean Wavy Detuned Reese Bass (warm, smooth twin-saw Reese sitting gently under the breakbeat)
    const reeseOsc1 = ctx.createOscillator();
    const reeseOsc2 = ctx.createOscillator();
    reeseOsc1.type = 'sawtooth';
    reeseOsc2.type = 'sawtooth';
    reeseOsc1.frequency.value = midiToHz(42);
    reeseOsc2.frequency.value = midiToHz(42);
    reeseOsc1.detune.value = -13;
    reeseOsc2.detune.value = 13;

    const reeseFilter = ctx.createBiquadFilter();
    reeseFilter.type = 'lowpass';
    reeseFilter.frequency.value = 210;
    reeseFilter.Q.value = 1.45;

    const reeseLfo = ctx.createOscillator();
    reeseLfo.type = 'sine';
    reeseLfo.frequency.value = 0.30;
    const reeseLfoGain = ctx.createGain();
    reeseLfoGain.gain.value = 82;
    reeseLfo.connect(reeseLfoGain);
    reeseLfoGain.connect(reeseFilter.frequency);
    reeseLfo.start();

    const reeseGain = ctx.createGain();
    reeseGain.gain.value = 0.0;

    reeseOsc1.connect(reeseFilter);
    reeseOsc2.connect(reeseFilter);
    reeseFilter.connect(reeseGain);
    reeseGain.connect(this.mixBus);
    // Subtle reverb send gives deep oceanic cavern width without mud
    const reeseRev = ctx.createGain();
    reeseRev.gain.value = 0.10;
    reeseGain.connect(reeseRev);
    reeseRev.connect(this.reverbSend);

    reeseOsc1.start();
    reeseOsc2.start();

    this.reese = { osc1: reeseOsc1, osc2: reeseOsc2, filter: reeseFilter, gainNode: reeseGain, lfo: reeseLfo, lfoGain: reeseLfoGain };
  }

  _initWhaleDrone() {
    const ctx = this.ctx;
    // Ethereal pelagic whale harmonic swell (triangle through sweeping resonant formant bandpass)
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = midiToHz(50); // D3

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 4.2;

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoPitch = ctx.createGain();
    lfoPitch.gain.value = 14;
    lfo.connect(lfoPitch);
    lfoPitch.connect(osc.frequency);
    const lfoFormant = ctx.createGain();
    lfoFormant.gain.value = 160;
    lfo.connect(lfoFormant);
    lfoFormant.connect(bp.frequency);
    lfo.start();

    const gain = ctx.createGain();
    gain.gain.value = 0.0;

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.reverbSend);
    gain.connect(this.mixBus);
    osc.start();

    this.whaleVoice = { osc, bp, gainNode: gain };
  }

  _initHullDrone() {
    const ctx = this.ctx;
    // Groaning pressurized steel shipwreck hull resonance (detuned metallic saw/square through sweeping high-Q bandpass)
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    osc1.frequency.value = midiToHz(42); // F#2
    osc2.frequency.value = midiToHz(42) * 1.498; // metallic fifth / tritone tension harmonic
    osc2.detune.value = -11;

    const shaper = ctx.createWaveShaper();
    shaper.curve = createSoftSaturationCurve(22);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 260;
    bp.Q.value = 4.6;

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.14;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 105;
    lfo.connect(lfoDepth);
    lfoDepth.connect(bp.frequency);
    lfo.start();

    const gain = ctx.createGain();
    gain.gain.value = 0.0;

    osc1.connect(shaper);
    osc2.connect(shaper);
    shaper.connect(bp);
    bp.connect(gain);
    gain.connect(this.mixBus);
    gain.connect(this.reverbSend);

    osc1.start();
    osc2.start();
    this.hullDrone = { osc1, osc2, bp, gainNode: gain };
  }

  /**
   * Called every animation frame with the 3D scene's live telemetry snapshot.
   * Smoothly morphs continuous pads, wavy sub-bass, Reese bass, whale swells, and shipwreck hull resonance.
   */
  updateTelemetry(telemetry) {
    this.telemetry = telemetry;
    if (!this.ctx || !this.running) return;

    const now = this.ctx.currentTime;
    const bw = telemetry.biomeWeights;
    const sp = telemetry.nearbySpecies || {};
    const wreckProx = sp.shipwreck || 0;

    // Sync dub delay to current BPM
    const stepSec = 60 / this.bpm / 4;
    this.delayL.delayTime.setTargetAtTime(stepSec * 3, now, 0.08);
    this.delayR.delayTime.setTargetAtTime(stepSec * 4, now, 0.08);

    // Master depth warmth: brighter & sunnier in Reef, warm in Deep Ocean while keeping Amen tops crisp
    const masterCutoff = lerp(15500, 8400, bw.deep * 0.85 + bw.open * 0.25);
    this.depthToneFilter.frequency.setTargetAtTime(masterCutoff, now, 0.25);

    // Reverb send swells in cavernous Deep Ocean, Open Ocean, and inside the hollow shipwreck
    const revWet = lerp(0.35, 0.56, clamp(bw.deep * 0.85 + bw.open * 0.45 + wreckProx * 0.25, 0, 1));
    this.reverbReturn.gain.setTargetAtTime(revWet, now, 0.25);

    // Pad filter brightness & gentle level (sits smoothly behind the breakbeat)
    const padCut = 2100 * bw.reef + 1420 * bw.kelp + 1020 * bw.open + 760 * bw.deep;
    this.padFilter.frequency.setTargetAtTime(padCut, now, 0.25);
    this.padGain.gain.setTargetAtTime(0.11 + 0.03 * bw.reef + 0.02 * bw.open, now, 0.2);

    // Ethereal shimmer choir pad: soft upper-octave wash blooming in Reef, Kelp & near Nautiluses/Dolphins
    const nautProx = sp.nautilus || 0;
    const dolphProx = sp.dolphin || 0;
    const ethLevel = 0.062 * bw.reef + 0.054 * bw.kelp + 0.048 * bw.open + 0.040 * bw.deep + nautProx * 0.055 + dolphProx * 0.028;
    this.etherealGain.gain.setTargetAtTime(clamp(ethLevel, 0.02, 0.135), now, 0.30);
    const ethCut = 3100 * bw.reef + 2450 * bw.kelp + 2050 * bw.open + 1680 * bw.deep + nautProx * 700;
    this.etherealFilter.frequency.setTargetAtTime(ethCut, now, 0.35);
    if (nautProx > 0.28) this._markPulse('nautilus');

    // Wavy Sub-Bass prominence: warm and balanced (prominent in Open Ocean without muddying Deep Ocean)
    const mantaBoost = (sp.mantaRay || 0) * 0.10;
    const subLevel = 0.055 * bw.reef + 0.125 * bw.kelp + 0.22 * bw.open + 0.135 * bw.deep + mantaBoost;
    this.sub.gainNode.gain.setTargetAtTime(clamp(subLevel, 0.04, 0.29), now, 0.18);
    this.sub.waveLfo.frequency.setTargetAtTime(0.36 + 0.36 * bw.open + 0.20 * (sp.mantaRay || 0), now, 0.25);
    this.sub.waveDepth.gain.setTargetAtTime(40 + 82 * bw.open + 55 * (sp.mantaRay || 0), now, 0.25);

    // Deep Ocean & Shipwreck Wavy Reese Bass: subtle atmospheric growl (well-tamed so it never overpowers)
    const anglerBoost = (sp.anglerfish || 0) * 0.055;
    const reeseLevel = 0.0 * bw.reef + 0.015 * bw.kelp + 0.055 * bw.open + 0.095 * bw.deep + anglerBoost + wreckProx * 0.06;
    this.reese.gainNode.gain.setTargetAtTime(clamp(reeseLevel, 0, 0.155), now, 0.20);
    const reeseCut = 165 + 110 * bw.deep + 135 * (sp.anglerfish || 0) + 65 * bw.open + wreckProx * 150;
    this.reese.filter.frequency.setTargetAtTime(reeseCut, now, 0.22);
    this.reese.lfo.frequency.setTargetAtTime(0.26 + 0.22 * (sp.anglerfish || 0) + wreckProx * 0.28, now, 0.25);

    // Pressurized industrial steel hull drone swells gently near the shipwreck
    this.hullDrone.gainNode.gain.setTargetAtTime(wreckProx * 0.09, now, 0.28);
    this.hullDrone.bp.frequency.setTargetAtTime(220 + wreckProx * 200, now, 0.30);

    // Whale harmonic swell when whales swim nearby in Open Ocean
    const whaleProx = sp.whale || 0;
    this.whaleVoice.gainNode.gain.setTargetAtTime(whaleProx * 0.11, now, 0.35);
    if (whaleProx > 0.25) {
      this._markPulse('whale');
    }
    if ((sp.mantaRay || 0) > 0.35) {
      this._markPulse('mantaRay');
    }
    if ((sp.anglerfish || 0) > 0.35) {
      this._markPulse('anglerfish');
    }
  }

  _markPulse(species) {
    this.motifPulses[species] = performance.now() / 1000;
  }

  getActivePulses() {
    const now = performance.now() / 1000;
    const out = {};
    for (const [k, t] of Object.entries(this.motifPulses)) {
      const age = now - t;
      if (age < 0.45) out[k] = 1 - age / 0.45;
    }
    return out;
  }

  getSpectrum() {
    if (!this.analyser || !this.running) return null;
    this.analyser.getByteFrequencyData(this.freqBins);
    return this.freqBins;
  }

  _startScheduler() {
    if (this.schedulerId !== null) clearInterval(this.schedulerId);
    const lookaheadMs = 25;
    const scheduleAheadSec = 0.12;
    this.schedulerId = setInterval(() => {
      if (!this.running || !this.ctx) return;
      while (this.nextNoteTime < this.ctx.currentTime + scheduleAheadSec) {
        this._scheduleStep(this.stepIndex, this.nextNoteTime);
        const stepSec = 60 / this.bpm / 4;
        // Subtle liquid jungle swing on off-16ths
        const swing = this.stepIndex % 2 === 0 ? 1.04 : 0.96;
        this.nextNoteTime += stepSec * swing;
        this.stepIndex = (this.stepIndex + 1) % 128; // 8-bar loop
      }
    }, lookaheadMs);
  }

  _currentChord() {
    const domId = this.telemetry.dominantBiome?.id || 'reef';
    const prog = BIOME_CHORDS[domId] || BIOME_CHORDS.reef;
    const chordIdx = Math.floor(this.stepIndex / 32) % prog.length;
    return { chord: prog[chordIdx], chordIdx, domId };
  }

  _pickNextMotif(domId, excludeIdx) {
    // Prefer motifs tagged for the current biome mood, falling back to any other motif
    const preferred = [];
    for (let i = 0; i < PENTA_MOTIFS.length; i++) {
      if (i !== excludeIdx && PENTA_MOTIFS[i].moods.includes(domId)) preferred.push(i);
    }
    const pool = preferred.length > 0 ? preferred : PENTA_MOTIFS.map((_, i) => i).filter((i) => i !== excludeIdx);
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /**
   * Samples the active pentatonic motif at a 2-bar eighth-note slot (0..15).
   * During hold bars (0..5), plays the current motif cleanly; during transition bars (6..7),
   * smoothly crossfades velocity out of the old motif and into the incoming motif.
   * Returns { degree, weight } or null on a rest.
   */
  _sampleMotif(slot16, step16) {
    const ms = this.motifState;
    const currDeg = PENTA_MOTIFS[ms.currentIdx].steps[slot16];
    if (ms.cycleBar < ms.holdBars) {
      return currDeg >= 0 ? { degree: currDeg, weight: 1.0 } : null;
    }
    // Smooth 2-bar equal-power crossfade (0 -> 1 across bars 6 & 7)
    const transPos = (ms.cycleBar - ms.holdBars + step16 / 16) / ms.transitionBars;
    const morph = clamp(transPos, 0, 1);
    const wCurr = Math.cos(morph * Math.PI * 0.5);
    const wNext = Math.sin(morph * Math.PI * 0.5);
    const nextDeg = PENTA_MOTIFS[ms.nextIdx].steps[slot16];

    if (currDeg >= 0 && nextDeg >= 0) {
      return wNext >= wCurr ? { degree: nextDeg, weight: Math.max(0.55, wNext) } : { degree: currDeg, weight: Math.max(0.55, wCurr) };
    }
    if (nextDeg >= 0 && wNext > 0.22) {
      return { degree: nextDeg, weight: wNext };
    }
    if (currDeg >= 0 && wCurr > 0.22) {
      return { degree: currDeg, weight: wCurr };
    }
    return null;
  }

  _scheduleStep(step, t) {
    const bw = this.telemetry.biomeWeights;
    const sp = this.telemetry.nearbySpecies || {};
    const step16 = step % 16;
    const bar = Math.floor(step / 16) % 8;
    const { chord, chordIdx, domId } = this._currentChord();

    // Advance the pentatonic motif lifecycle once per bar
    if (step16 === 0 && step > 0) {
      const ms = this.motifState;
      const totalCycle = ms.holdBars + ms.transitionBars;
      ms.cycleBar = (ms.cycleBar + 1) % totalCycle;
      if (ms.cycleBar === ms.holdBars) {
        // Choose the next motif just before the 2-bar crossfade begins
        ms.nextIdx = this._pickNextMotif(domId, ms.currentIdx);
      } else if (ms.cycleBar === 0) {
        // Transition complete — lock into the new motif for 6 full bars!
        ms.currentIdx = ms.nextIdx;
      }
    }

    // Smoothly glide continuous pad & wavy bass pitches on chord boundaries (every 2 bars)
    if (step % 32 === 0 || chordIdx !== this.lastChordIdx) {
      this.lastChordIdx = chordIdx;
      this._glideHarmony(chord, t);
    }

    // Subtle wavy bass octave / fifth movement inside Open & Deep Ocean (unhurried)
    if ((bw.open + bw.deep) > 0.25 && (step16 === 0 || step16 === 10)) {
      const semitone = step16 === 0 ? 0 : 7;
      const bassHz = midiToHz(chord.root + semitone);
      this.sub.osc1.frequency.setTargetAtTime(bassHz, t, 0.11);
      this.sub.osc2.frequency.setTargetAtTime(bassHz, t, 0.11);
      this.reese.osc1.frequency.setTargetAtTime(bassHz, t, 0.14);
      this.reese.osc2.frequency.setTargetAtTime(bassHz, t, 0.14);
    }

    // ---- 1. BLENDED JUNGLE / LIQUID DNB BREAKBEAT ----
    const sharkPush = (sp.shark || 0) * 0.28;
    const baitPush = (sp.baitball || 0) * 0.28;

    const kickVel =
      KICK_PAT.reef[step16] * bw.reef +
      KICK_PAT.kelp[step16] * bw.kelp +
      KICK_PAT.open[step16] * bw.open +
      KICK_PAT.deep[step16] * bw.deep;

    let snareVel =
      SNARE_PAT.reef[step16] * bw.reef +
      SNARE_PAT.kelp[step16] * bw.kelp +
      SNARE_PAT.open[step16] * bw.open +
      SNARE_PAT.deep[step16] * bw.deep;

    if (sharkPush > 0.08 && (step16 === 7 || step16 === 14)) {
      snareVel = Math.max(snareVel, sharkPush * 1.05);
      if (step16 === 14) this._markPulse('shark');
    }
    const isFillBar = bar === 7;
    if (isFillBar && (step16 === 12 || step16 === 14) && (bw.kelp + bw.open > 0.35 || sharkPush > 0.1)) {
      snareVel = Math.max(snareVel, 0.62);
    }

    let hatVel =
      HAT_PAT.reef[step16] * bw.reef +
      HAT_PAT.kelp[step16] * bw.kelp +
      HAT_PAT.open[step16] * bw.open +
      HAT_PAT.deep[step16] * bw.deep;

    if (baitPush > 0.08 && step16 % 2 === 0) {
      hatVel = Math.max(hatVel, 0.22 + baitPush * 0.75);
      if (step16 % 4 === 2) this._markPulse('baitball');
    }

    if (kickVel > 0.08) this._trigKick(t, kickVel);
    if (snareVel > 0.08) this._trigSnare(t, snareVel, bw.deep > 0.45);
    if (hatVel > 0.08) this._trigHat(t, hatVel, baitPush > 0.12);

    // ---- 1B. DEEP 808 SUB-BOOM (Warm sub punctuation without overpowering the Deep or drums) ----
    const dolphinProx = sp.dolphin || 0;
    const boomStep = BOOM_808_PAT[step16];
    const boomWeight = 0.14 * bw.reef + 0.34 * bw.kelp + 0.68 * bw.open + 0.52 * bw.deep + dolphinProx * 0.30;
    if (boomStep > 0 && boomWeight > 0.22 && (step16 === 0 || bar % 2 === 1)) {
      const rootMidi = chord.root - (chord.root > 43 ? 12 : 0); // deep 808 sweet spot (33..43 MIDI -> 55..98Hz)
      const tailDur = lerp(0.38, 0.72, bw.open * 0.75 + bw.deep * 0.85);
      this._trigDeep808(t, midiToHz(rootMidi), clamp(boomStep * boomWeight * 0.22, 0.04, 0.25), tailDur);
      if (dolphinProx > 0.18 && step16 === 0) this._markPulse('dolphin');
    }

    // ---- 1C. TUNED ROLLING JUNGLE TOMS (Octopuses + Kelp Forest + Phrase Ends!) ----
    const octoProx = sp.octopus || 0;
    const tomSlot = TOM_PAT[step16];
    const tomDrive = clamp(octoProx * 0.9 + bw.kelp * 0.35 + (isFillBar ? 0.5 : 0), 0, 1);
    if (tomSlot > 0 && tomDrive > 0.20 && (bar % 2 === 1 || octoProx > 0.45)) {
      const tomOffset = tomSlot === 1 ? 12 : tomSlot === 2 ? 19 : 24;
      const tomHz = midiToHz(chord.root + tomOffset);
      this._trigJungleTom(t, tomHz, tomDrive * 0.155, (tomSlot - 2) * 0.42);
      if (octoProx > 0.12) this._markPulse('octopus');
    }

    // ---- 2. UNIFIED PENTATONIC MOTIF ANIMAL STEMS (8th-note phrasing, zero frantic scatter!) ----
    const isEighth = step16 % 2 === 0;
    if (isEighth) {
      // 16 eighth-note slots across each 2-bar motif phrase
      const motifSlot = ((bar % 2) * 8) + (step16 >> 1);
      const leadHit = this._sampleMotif(motifSlot, step16);

      // Reef Fish -> Warm, sunlit melodic pentatonic chimes following the active motif cleanly
      const reefProx = sp.reefFish || 0;
      if ((reefProx > 0.08 || bw.reef > 0.55) && leadHit) {
        const intensity = clamp(reefProx * 0.82 + bw.reef * 0.26, 0, 1);
        const note = PENTA_MELODY[leadHit.degree % PENTA_MELODY.length];
        this._trigChime(t, midiToHz(note), intensity * leadHit.weight * 0.14);
        this._markPulse('reefFish');
      }

      // Seahorses & Neon Lanternfish -> Soft upper-register crystal accents on spacious motif peaks only
      const seahorseProx = sp.seahorse || 0;
      const lanternProx = sp.lanternfish || 0;
      const twinkleDrive = clamp(seahorseProx * 0.85 + lanternProx * 0.88 + bw.reef * 0.22 + bw.deep * 0.16, 0, 1);
      if (leadHit && twinkleDrive > 0.20 && (motifSlot % 4 === 0 || motifSlot === 6 || motifSlot === 14)) {
        const note = PENTA_SPARKLE[leadHit.degree % PENTA_SPARKLE.length];
        this._trigTwinkleSynth(t, midiToHz(note), twinkleDrive * leadHit.weight * 0.08);
        if (seahorseProx > 0.12) this._markPulse('seahorse');
        if (lanternProx > 0.12) this._markPulse('lanternfish');
      }

      // Bioluminescent Jellyfish -> Soft, warm electric-jelly wobble echoing the active pentatonic motif!
      const jellyProx = sp.jellyfish || 0;
      const jellySlot = (motifSlot + 14) % 16; // gentle 1-beat floating echo behind the lead motif
      const jellyHit = this._sampleMotif(jellySlot, step16);
      if (jellyProx > 0.10 && jellyHit) {
        const note = PENTA_JELLY[jellyHit.degree % PENTA_JELLY.length];
        this._trigBiolumBell(t, midiToHz(note), jellyProx * jellyHit.weight * 0.145);
        this._markPulse('jellyfish');
      }

      // Eels -> Sinuous liquid bass-arp gliding calmly along the pentatonic motif (quarter/dotted feel)
      const eelProx = sp.eel || 0;
      if (eelProx > 0.10 && leadHit && (motifSlot % 2 === 0 || leadHit.degree >= 4)) {
        const note = PENTA_EEL[leadHit.degree % PENTA_EEL.length] + (bw.reef > 0.55 ? 12 : 0);
        this._trigEelArp(t, midiToHz(note), eelProx * leadHit.weight * 0.12, bw.deep > 0.45);
        this._markPulse('eel');
      }
    }

    // Sea Turtle -> Warm, soulful FM Rhodes electric piano chord stabs (spacious every 2 bars)
    const turtleProx = sp.seaTurtle || 0;
    if (turtleProx > 0.10 && (step16 === 0 || step16 === 10) && bar % 2 === 0) {
      this._trigRhodesChord(t, chord.pad, turtleProx * 0.12);
      this._markPulse('seaTurtle');
    }

    // Kelp Bass -> Organic woody conga / kalimba liquid percussion locked to pentatonic tones
    const kelpProx = sp.kelpFish || 0;
    const kpVel = KELP_PERC_STEPS[step16];
    if (kelpProx > 0.10 && kpVel > 0) {
      const pitch = midiToHz(PENTA_WOOD[(Math.floor(step16 / 4) + bar) % PENTA_WOOD.length]);
      this._trigWoodyPerc(t, pitch, kelpProx * kpVel * 0.15);
      this._markPulse('kelpFish');
    }

    // Deep Squid -> Atmospheric dub-chord stabs echoing into stereo ping-pong tape delay!
    const squidProx = sp.squid || 0;
    if (squidProx > 0.12 && step16 === 6 && bar % 2 === 1) {
      this._trigDubStab(t, chord.pad.slice(0, 3), squidProx * 0.135);
      this._markPulse('squid');
    }

    // ---- 3. STEEL SHIPWRECK INDUSTRIAL TECHSTEP / METALLIC LAYER ----
    const wreckProx = sp.shipwreck || 0;
    if (wreckProx > 0.08) {
      // Metallic steel pipe / anvil clangs echoing through dub delay & cavern reverb
      const clangVel = METAL_CLANG_PAT[step16];
      if (clangVel > 0 && (bar % 2 === 0 || step16 === 14)) {
        const clangHz = midiToHz(chord.root + (step16 === 4 ? 24 : 31));
        this._trigMetalClang(t, clangHz, wreckProx * clangVel * 0.14);
        this._markPulse('shipwreck');
      }

      // Crunchy industrial piston / mechanical rim-clanks locking into the break
      const indVel = INDUSTRIAL_HIT_PAT[step16];
      if (indVel > 0) {
        this._trigIndustrialHit(t, wreckProx * indVel * 0.15);
        if (step16 === 12) this._markPulse('shipwreck');
      }

      // Haunting naval sonar ping every 2 bars when close to the sunken hull
      if (wreckProx > 0.28 && step16 === 0 && bar % 2 === 0) {
        const sonarMidi = chordIdx % 2 === 0 ? 78 : 83; // F#5 / B5 — consonant with pentatonic key!
        this._trigSonarPing(t, midiToHz(sonarMidi), wreckProx * 0.10);
        this._markPulse('shipwreck');
      }
    }

    // ---- 4. VOLCANIC TUNNEL: GOOEY ANEMONES, CHOPPY CRUSTACEANS & CRUNCHY URCHIN BREAKCORE ----
    const anemProx = sp.volcanicAnemone || 0;
    const lobsterProx = sp.lobster || 0;
    const crabProx = sp.crab || 0;
    const urchinProx = sp.seaUrchin || 0;

    // 4A. Soft Gooey Volcanic Anemones -> Warm, squishy resonant vowel-squelch locked to active pentatonic motif
    if (anemProx > 0.10 && isEighth) {
      const motifSlot = ((bar % 2) * 8) + (step16 >> 1);
      const anemHit = this._sampleMotif(motifSlot, step16);
      if (anemHit && (motifSlot % 2 === 0 || anemHit.degree <= 2)) {
        const note = PENTA_ANEMONE[anemHit.degree % PENTA_ANEMONE.length];
        this._trigGooeyAnemone(t, midiToHz(note), anemProx * anemHit.weight * 0.145);
        this._markPulse('volcanicAnemone');
      }
    }

    // 4B. Choppy Percussive Lobsters & Crabs -> Crisp syncopated claw snaps & shell clacks
    if (lobsterProx > 0.10) {
      const lVel = LOBSTER_CHOP_PAT[step16];
      if (lVel > 0) {
        this._trigCrustaceanChop(t, lobsterProx * lVel * 0.16, false, step16);
        if (step16 % 4 === 1 || step16 === 6 || step16 === 13) this._markPulse('lobster');
      }
    }
    if (crabProx > 0.10) {
      const cVel = CRAB_CHOP_PAT[step16];
      if (cVel > 0) {
        this._trigCrustaceanChop(t, crabProx * cVel * 0.15, true, step16);
        if (step16 % 4 === 2 || step16 === 7 || step16 === 14) this._markPulse('crab');
      }
    }

    // 4C. Crunchy Sea Urchins -> Morphs the backing Amen groove into glitchy bit-crushed Breakcore!
    if (urchinProx > 0.12) {
      const stepSec = 60 / this.bpm / 4;
      const burstCount = URCHIN_BREAKCORE_PAT[step16];
      // Intensify breakcore chopping smoothly as urchin proximity rises
      if (burstCount > 0 && (urchinProx > 0.35 || step16 >= 12 || step16 === 7)) {
        const slices = urchinProx > 0.58 ? burstCount : Math.min(2, burstCount);
        const subStep = stepSec / slices;
        for (let k = 0; k < slices; k++) {
          const isPitchSweep = slices >= 3;
          const pitchMul = isPitchSweep ? 0.85 + k * 0.34 : (k % 2 === 0 ? 1.0 : 1.38);
          const pan = (k % 2 === 0 ? -1 : 1) * (0.45 + 0.35 * urchinProx);
          this._trigBreakcoreSlice(
            t + k * subStep,
            urchinProx * (0.145 + (k === 0 ? 0.045 : 0)),
            pitchMul,
            subStep * 0.92,
            pan
          );
        }
        this._markPulse('seaUrchin');
      }
      // Extra choppy crunchy breakcore double-kicks on syncopated steps
      if (urchinProx > 0.32 && (step16 === 2 || step16 === 9 || (bar % 2 === 1 && step16 === 11))) {
        this._trigBreakcoreKick(t, urchinProx * 0.24);
        if (step16 === 9) this._markPulse('seaUrchin');
      }
    }
  }

  _glideHarmony(chord, t) {
    for (let i = 0; i < this.padVoices.length; i++) {
      const midi = chord.pad[i % chord.pad.length];
      const hz = midiToHz(midi);
      this.padVoices[i].oscA.frequency.setTargetAtTime(hz, t, 0.35);
      this.padVoices[i].oscB.frequency.setTargetAtTime(hz, t, 0.35);
    }
    for (let i = 0; i < this.etherealVoices.length; i++) {
      const midi = chord.pad[(i + 1) % chord.pad.length] + 12;
      this.etherealVoices[i].osc.frequency.setTargetAtTime(midiToHz(midi), t, 0.55);
    }
    const bassHz = midiToHz(chord.root);
    this.sub.osc1.frequency.setTargetAtTime(bassHz, t, 0.14);
    this.sub.osc2.frequency.setTargetAtTime(bassHz, t, 0.14);
    this.reese.osc1.frequency.setTargetAtTime(bassHz, t, 0.16);
    this.reese.osc2.frequency.setTargetAtTime(bassHz, t, 0.16);
    if (this.hullDrone) {
      this.hullDrone.osc1.frequency.setTargetAtTime(bassHz, t, 0.25);
      this.hullDrone.osc2.frequency.setTargetAtTime(bassHz * 1.498, t, 0.25);
    }
  }

  // ---- SYNTHESIZED DRUM VOICES ----

  _trigKick(t, vel) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.08);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.50 * vel, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);

    osc.connect(gain);
    gain.connect(this.mixBus);
    osc.start(t);
    osc.stop(t + 0.21);
  }

  _trigSnare(t, vel, dubEcho = false) {
    const ctx = this.ctx;
    const isGhost = vel < 0.5;
    const dur = isGhost ? 0.085 : 0.165;

    // Crisp filtered noise snare wire (forward in the mix so the Amen break drives cleanly)
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isGhost ? 2950 : 2250;
    bp.Q.value = isGhost ? 1.35 : 0.82;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(0.37 * vel, t + 0.003);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.mixBus);

    // Subtle dub echo send on main snares (especially in Deep Ocean!)
    if (!isGhost && (dubEcho || Math.random() < 0.22)) {
      const send = ctx.createGain();
      send.gain.value = dubEcho ? 0.38 : 0.16;
      nGain.connect(send);
      send.connect(this.delaySend);
      send.connect(this.reverbSend);
    }

    // Tuned snare body crack
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(228, t);
    body.frequency.exponentialRampToValueAtTime(148, t + 0.05);
    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.23 * vel, t);
    bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

    body.connect(bGain);
    bGain.connect(this.mixBus);

    noise.start(t, Math.random() * 1.5, dur + 0.02);
    body.start(t);
    body.stop(t + 0.09);
  }

  _trigHat(t, vel, rideShimmer = false) {
    const ctx = this.ctx;
    const dur = rideShimmer ? 0.115 : 0.05;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = rideShimmer ? 6000 : 8000;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.155 * vel, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.45;

    noise.connect(hp);
    hp.connect(gain);
    gain.connect(pan);
    pan.connect(this.mixBus);
    noise.start(t, Math.random() * 1.8, dur + 0.02);
  }

  // ---- ANIMAL MOTIF SYNTH VOICES ----

  _trigChime(t, hz, vel) {
    // Sunlit Reef Fish: warm soft-attack FM chime/marimba into stereo delay + reverb
    const ctx = this.ctx;
    const carrier = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    const env = ctx.createGain();
    const pan = ctx.createStereoPanner();

    carrier.type = 'sine';
    carrier.frequency.value = hz;
    mod.type = 'sine';
    mod.frequency.value = hz * 2.0; // warm octave tine harmonic
    modGain.gain.setValueAtTime(hz * 0.45, t);
    modGain.gain.exponentialRampToValueAtTime(0.01, t + 0.16);

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2800, t);
    lp.frequency.exponentialRampToValueAtTime(1100, t + 0.55);
    lp.Q.value = 0.7;

    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.016);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.68);

    pan.pan.value = (Math.random() - 0.5) * 0.7;

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(lp);
    lp.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);
    pan.connect(this.reverbSend);

    carrier.start(t);
    mod.start(t);
    carrier.stop(t + 0.72);
    mod.stop(t + 0.72);
  }

  _trigRhodesChord(t, midiNotes, vel) {
    // Sea Turtle: warm electric Rhodes piano chord stab
    const ctx = this.ctx;
    const chordGain = ctx.createGain();
    chordGain.gain.setValueAtTime(0.0001, t);
    chordGain.gain.linearRampToValueAtTime(vel, t + 0.015);
    chordGain.gain.exponentialRampToValueAtTime(0.0001, t + 1.45);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(720, t + 0.9);

    chordGain.connect(lp);
    lp.connect(this.mixBus);
    lp.connect(this.reverbSend);

    for (let i = 0; i < Math.min(4, midiNotes.length); i++) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = midiToHz(midiNotes[i]);
      const g = ctx.createGain();
      g.gain.value = 0.25;
      osc.connect(g);
      g.connect(chordGain);
      osc.start(t + i * 0.014); // soft jazz strum!
      osc.stop(t + 1.5);
    }
  }

  _trigEelArp(t, hz, vel, darkMode = false) {
    // Eels: sinuous slithering resonant filter pluck with subtle pitch glide
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(hz * 0.96, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.045);

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(darkMode ? hz * 2.2 : hz * 3.4, t);
    filt.frequency.exponentialRampToValueAtTime(hz * 1.2, t + 0.18);
    filt.Q.value = 4.2;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.sin(t * 2.1) * 0.55;

    osc.connect(filt);
    filt.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);

    osc.start(t);
    osc.stop(t + 0.25);
  }

  _trigWoodyPerc(t, hz, vel) {
    // Kelp Bass: hollow woody conga/kalimba percussive knock
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz * 1.28, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.032);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.65;

    osc.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);

    osc.start(t);
    osc.stop(t + 0.16);
  }

  _trigBiolumBell(t, hz, vel) {
    // Deep Ocean Jellyfish: soft, warm electric-jelly synth with blooming attack,
    // gentle Rhodes-like electric FM sheen, lowpass underwater warmth, and gelatinous wobble LFO!
    const ctx = this.ctx;
    const dur = 1.45;

    // Warm electric carrier + soft 2x tine FM modulator (smooth decay, zero harsh click)
    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.value = hz;

    const fmMod = ctx.createOscillator();
    fmMod.type = 'sine';
    fmMod.frequency.value = hz * 2.0;
    const fmGain = ctx.createGain();
    fmGain.gain.setValueAtTime(hz * 0.28, t);
    fmGain.gain.exponentialRampToValueAtTime(0.01, t + 0.26);

    // Subtle slightly detuned triangle body for lush electric-organ warmth
    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.value = hz;
    body.detune.value = -6;
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.28;

    // Jelly wobble LFO: gentle 5.1 Hz electric vibrato + soft amplitude pulse
    const wobbleLfo = ctx.createOscillator();
    wobbleLfo.type = 'sine';
    wobbleLfo.frequency.value = 5.1;

    const vibDepth = ctx.createGain();
    vibDepth.gain.value = 8.5; // +-8.5 cents soft liquid shimmer
    wobbleLfo.connect(vibDepth);
    vibDepth.connect(carrier.detune);
    vibDepth.connect(body.detune);

    const tremGain = ctx.createGain();
    tremGain.gain.value = 0.84;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.16; // soft gelatinous pulse
    wobbleLfo.connect(tremDepth);
    tremDepth.connect(tremGain.gain);

    // Silky underwater lowpass filter rolling off any sharpness
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1480, t);
    lp.frequency.exponentialRampToValueAtTime(580, t + dur * 0.85);
    lp.Q.value = 1.65;

    // Soft blooming envelope (48 ms attack, zero sharp transient)
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.048);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.sin(t * 1.1) * 0.65;

    fmMod.connect(fmGain);
    fmGain.connect(carrier.frequency);
    carrier.connect(lp);
    body.connect(bodyGain);
    bodyGain.connect(lp);
    lp.connect(tremGain);
    tremGain.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.reverbSend);
    pan.connect(this.delaySend);

    carrier.start(t);
    fmMod.start(t);
    body.start(t);
    wobbleLfo.start(t);
    carrier.stop(t + dur + 0.06);
    fmMod.stop(t + dur + 0.06);
    body.stop(t + dur + 0.06);
    wobbleLfo.stop(t + dur + 0.06);
  }

  _trigDubStab(t, midiNotes, vel) {
    // Deep Squid: dark minor dub chord stab fed heavily into stereo ping-pong tape delay
    const ctx = this.ctx;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(1650, t);
    filt.frequency.exponentialRampToValueAtTime(320, t + 0.24);
    filt.Q.value = 2.8;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);

    filt.connect(env);
    env.connect(this.mixBus);
    env.connect(this.delaySend);
    env.connect(this.reverbSend);

    for (const midi of midiNotes) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = midiToHz(midi);
      const g = ctx.createGain();
      g.gain.value = 0.28;
      osc.connect(g);
      g.connect(filt);
      osc.start(t);
      osc.stop(t + 0.30);
    }
  }

  _trigDeep808(t, rootHz, vel, tailDur = 0.65) {
    // Classic warm deep 808 sub-boom: punchy pitch drop into long resonant tuned sub tail
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const startHz = Math.max(82, rootHz * 2.15);
    osc.frequency.setValueAtTime(startHz, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(32, rootHz), t + 0.055);

    // Subtle warm harmonic overtone for clarity on laptop speakers & headphones
    const harm = ctx.createOscillator();
    harm.type = 'triangle';
    harm.frequency.setValueAtTime(startHz * 1.5, t);
    harm.frequency.exponentialRampToValueAtTime(Math.max(64, rootHz * 2), t + 0.055);
    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(0.16 * vel, t);
    hGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 185;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + tailDur);

    osc.connect(lp);
    harm.connect(hGain);
    hGain.connect(lp);
    lp.connect(env);
    env.connect(this.mixBus);

    osc.start(t);
    harm.start(t);
    osc.stop(t + tailDur + 0.04);
    harm.stop(t + 0.22);
  }

  _trigJungleTom(t, hz, vel, panVal = 0) {
    // Tuned rolling jungle / tribal tom with membrane pitch bend & warm punch
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(hz * 1.52, t);
    osc.frequency.exponentialRampToValueAtTime(hz, t + 0.055);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(hz * 4.5, t);
    lp.frequency.exponentialRampToValueAtTime(hz * 1.8, t + 0.16);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -0.75, 0.75);

    osc.connect(lp);
    lp.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.reverbSend);

    osc.start(t);
    osc.stop(t + 0.27);
  }

  _trigTwinkleSynth(t, hz, vel) {
    // Soft liquid crystal twinkle synth with warm lowpass bloom through stereo delay & reverb
    const ctx = this.ctx;
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sine';
    oscB.type = 'triangle';
    oscA.frequency.value = hz;
    oscB.frequency.value = hz * 2.002; // gentle detuned shimmer octave

    const gB = ctx.createGain();
    gB.gain.value = 0.16;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(1400, t + 0.72);
    lp.Q.value = 0.75;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.024);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.78;

    oscA.connect(lp);
    oscB.connect(gB);
    gB.connect(lp);
    lp.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);
    pan.connect(this.reverbSend);

    oscA.start(t);
    oscB.start(t);
    oscA.stop(t + 0.90);
    oscB.stop(t + 0.90);
  }

  _trigMetalClang(t, baseHz, vel) {
    // Industrial steel pipe / hull anvil strike: 4 inharmonic metallic partials into resonant filter & dub reverb
    const ctx = this.ctx;
    const ratios = [1.0, 1.414, 2.756, 3.918];

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(clamp(baseHz * 2.6, 800, 3200), t);
    bp.frequency.exponentialRampToValueAtTime(clamp(baseHz * 1.3, 450, 1800), t + 0.42);
    bp.Q.value = 3.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.56);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.78;

    bp.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);
    pan.connect(this.reverbSend);

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'square' : 'sawtooth';
      osc.frequency.value = baseHz * ratios[i];
      const g = ctx.createGain();
      g.gain.value = 0.34 / (i + 1);
      osc.connect(g);
      g.connect(bp);
      osc.start(t);
      osc.stop(t + 0.60);
    }
  }

  _trigIndustrialHit(t, vel) {
    // Crunchy mechanical piston / metallic rim-clank layering techstep grit into the break
    const ctx = this.ctx;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1650 + Math.random() * 900;
    bp.Q.value = 6.2;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(vel, t + 0.002);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

    const pan = ctx.createStereoPanner();
    pan.pan.value = (Math.random() - 0.5) * 0.6;

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);

    noise.start(t, Math.random() * 1.6, 0.09);
  }

  _trigSonarPing(t, hz, vel) {
    // Haunting underwater naval sonar ping echoing across stereo dub tape delay & cavern reverb
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = hz;

    const over = ctx.createOscillator();
    over.type = 'sine';
    over.frequency.value = hz * 2.002;
    const oGain = ctx.createGain();
    oGain.gain.value = 0.14;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);

    osc.connect(env);
    over.connect(oGain);
    oGain.connect(env);
    env.connect(this.mixBus);
    env.connect(this.delaySend);
    env.connect(this.reverbSend);

    osc.start(t);
    over.start(t);
    osc.stop(t + 1.4);
    over.stop(t + 1.4);
  }

  // ---- VOLCANIC TUNNEL SYNTH & BREAKCORE VOICES ----

  _trigGooeyAnemone(t, hz, vel) {
    // Soft, squishy, liquid-gooey volcanic anemone pad-squelch:
    // Detuned sine + triangle through a warm vocal-opening resonant lowpass ("mwah-oooh") & slow elastic wobble!
    const ctx = this.ctx;
    const dur = 1.25;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'triangle';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(hz * 0.96, t);
    oscA.frequency.exponentialRampToValueAtTime(hz, t + 0.12); // soft elastic gooey glide-in!
    oscB.frequency.setValueAtTime(hz * 0.96, t);
    oscB.frequency.exponentialRampToValueAtTime(hz * 1.005, t + 0.12);

    // Slow elastic goo wobble LFO on pitch & filter
    const wobble = ctx.createOscillator();
    wobble.type = 'sine';
    wobble.frequency.value = 3.6;
    const pitchWobble = ctx.createGain();
    pitchWobble.gain.value = 16; // +-16 cents squishy pitch wobble
    wobble.connect(pitchWobble);
    pitchWobble.connect(oscA.detune);
    pitchWobble.connect(oscB.detune);

    // Squishy upward-then-downward resonant lowpass filter envelope
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 5.0;
    lp.frequency.setValueAtTime(220, t);
    lp.frequency.exponentialRampToValueAtTime(1020, t + 0.19);
    lp.frequency.exponentialRampToValueAtTime(260, t + dur * 0.92);

    const gB = ctx.createGain();
    gB.gain.value = 0.65;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.068); // plush soft attack
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.sin(t * 0.95) * 0.58;

    oscA.connect(lp);
    oscB.connect(gB);
    gB.connect(lp);
    lp.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.reverbSend);
    pan.connect(this.delaySend);

    oscA.start(t);
    oscB.start(t);
    wobble.start(t);
    oscA.stop(t + dur + 0.06);
    oscB.stop(t + dur + 0.06);
    wobble.stop(t + dur + 0.06);
  }

  _trigCrustaceanChop(t, vel, isCrab = false, step16 = 0) {
    // Choppy percussive lobster claws & crab pincers: tight woody-chitinous shell click + snappy pitch drop
    const ctx = this.ctx;
    const dur = isCrab ? 0.042 : 0.062;

    // 1. Hollow chitin shell knock
    const body = ctx.createOscillator();
    body.type = 'triangle';
    const baseHz = isCrab ? 680 + (step16 % 3) * 110 : 340 + (step16 % 4) * 55;
    body.frequency.setValueAtTime(baseHz * 1.45, t);
    body.frequency.exponentialRampToValueAtTime(baseHz * 0.72, t + 0.022);

    const bGain = ctx.createGain();
    bGain.gain.setValueAtTime(0.0001, t);
    bGain.gain.linearRampToValueAtTime(vel * 0.85, t + 0.002);
    bGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    // 2. Crisp claw-snap filtered noise transient
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isCrab ? 3100 : 1850;
    bp.Q.value = 5.6;

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.0001, t);
    nGain.gain.linearRampToValueAtTime(vel * 0.95, t + 0.0015);
    nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

    const pan = ctx.createStereoPanner();
    pan.pan.value = ((step16 % 2 === 0 ? -1 : 1) * (isCrab ? 0.65 : 0.45));

    body.connect(bGain);
    bGain.connect(pan);
    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(pan);
    pan.connect(this.mixBus);
    pan.connect(this.delaySend);

    body.start(t);
    body.stop(t + dur + 0.015);
    noise.start(t, Math.random() * 1.5, 0.04);
  }

  _trigBreakcoreSlice(t, vel, pitchMul = 1.0, sliceDur = 0.055, panVal = 0) {
    // Crunchy sea urchin breakcore micro-slice: rapid chopped Amen snare/rim through staircase bit-crunch!
    const ctx = this.ctx;
    const dur = clamp(sliceDur, 0.024, 0.095);

    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuf;

    // Tuned metallic-snare body pitch-shifted for classic drill-n-bass / breakcore retriggers
    const body = ctx.createOscillator();
    body.type = 'sawtooth';
    body.frequency.setValueAtTime(240 * pitchMul, t);
    body.frequency.exponentialRampToValueAtTime(145 * pitchMul, t + dur * 0.7);
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.42;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = clamp(1850 * pitchMul, 750, 5200);
    bp.Q.value = 1.65;

    // Staircase bit-crunch shaper + warm 6.2kHz cap so crunch stays musical & never piercing
    const crunch = ctx.createWaveShaper();
    crunch.curve = this.crunchCurve;

    const lpCap = ctx.createBiquadFilter();
    lpCap.type = 'lowpass';
    lpCap.frequency.value = 6200;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const pan = ctx.createStereoPanner();
    pan.pan.value = clamp(panVal, -0.85, 0.85);

    noise.connect(bp);
    body.connect(bodyGain);
    bodyGain.connect(bp);
    bp.connect(crunch);
    crunch.connect(lpCap);
    lpCap.connect(env);
    env.connect(pan);
    pan.connect(this.mixBus);

    noise.start(t, Math.random() * 1.4, dur + 0.015);
    body.start(t);
    body.stop(t + dur + 0.015);
  }

  _trigBreakcoreKick(t, vel) {
    // Tight bit-crunched syncopated breakcore micro-kick
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(175, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.055);

    const crunch = ctx.createWaveShaper();
    crunch.curve = this.crunchCurve;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 920;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vel, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);

    osc.connect(crunch);
    crunch.connect(lp);
    lp.connect(env);
    env.connect(this.mixBus);

    osc.start(t);
    osc.stop(t + 0.12);
  }
}
