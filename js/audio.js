/* ============================================================
   ENP STUDIO · audio.js
   Web Audio 엔진 — 멀티트랙 재생 · 보컬 체인(EQ/디에서/컴프/새츄) ·
   리버브/딜레이 센드 · 실시간 미터 · 오프라인 WAV 렌더
   ============================================================ */
(function (global) {
  'use strict';
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- mixer param model ---------- */
  function defaultMixParams() {
    return {
      preset: 'rnb',
      bands: [
        { id: 'hpf', name: 'HPF', kind: 'highpass', freq: 85, gain: 0, q: 0.707, on: true, fmin: 55, fmax: 220 },
        { id: 'low', name: 'LOW', kind: 'lowshelf', freq: 110, gain: 2.0, q: 0.7, on: true, fmin: 70, fmax: 220, range: 9 },
        { id: 'mud', name: 'MUD', kind: 'peaking', freq: 330, gain: -3.5, q: 1.1, on: true, fmin: 200, fmax: 600, range: 9 },
        { id: 'mid', name: 'MID', kind: 'peaking', freq: 1200, gain: 0.5, q: 1.0, on: true, fmin: 700, fmax: 2400, range: 9 },
        { id: 'pres', name: 'PRES', kind: 'peaking', freq: 3800, gain: 1.5, q: 1.1, on: true, fmin: 2400, fmax: 6000, range: 9 },
        { id: 'air', name: 'AIR', kind: 'highshelf', freq: 9500, gain: 2.5, q: 0.7, on: true, fmin: 6000, fmax: 13000, range: 9 }
      ],
      deessOn: true, deess: 28,
      compOn: true, satOn: true,
      knobs: { eq: 100, tone: 0, detail: 100, warmth: 100, sat: 20, punch: 0 }
    };
  }

  // 밴드/노브 → 실제 노드 값
  function effectiveParams(p) {
    const k = p.knobs;
    const eqAmt = k.eq / 100;
    const warmDb = (k.warmth - 100) * 0.05;
    const detailDb = (k.detail - 100) * 0.04;
    const toneDb = k.tone * 0.05;
    const byId = {};
    for (const b of p.bands) byId[b.id] = b;
    const bandVal = {};
    for (const b of p.bands) {
      if (b.id === 'hpf') { bandVal.hpf = b.on ? b.freq : 15; continue; }
      let g = b.on ? b.gain * eqAmt : 0;
      if (b.on) {
        if (b.id === 'low') g += warmDb;
        if (b.id === 'mud') g -= warmDb * 0.35;
        if (b.id === 'pres') g += detailDb;
        if (b.id === 'air') g += detailDb * 1.25;
      }
      bandVal[b.id] = clamp(g, -18, 18);
    }
    return {
      bandVal, byId,
      toneLow: -toneDb, toneHigh: toneDb * 1.15,
      deess: p.deessOn ? clamp(p.deess, 0, 100) / 100 : 0,
      compOn: p.compOn,
      thr: clamp(-20 - k.punch * 1.4, -48, -3),
      ratio: clamp(2.5 + k.punch * 0.3, 1.5, 10),
      makeupDb: k.punch * 0.6 + (p.compOn ? 1.0 : 0),
      sat: p.satOn ? clamp(k.sat, 0, 100) / 100 : 0
    };
  }

  function satCurve(drive) {
    const n = 4097, c = new Float32Array(n);
    const norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(drive * x) / norm;
    }
    return c;
  }

  /* ---------- vocal chain ---------- */
  function createVocalChain(ctx) {
    const G = () => ctx.createGain();
    const F = (type, freq, q, gain) => {
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      if (q != null) f.Q.value = q; if (gain != null) f.gain.value = gain; return f;
    };
    const input = G();
    const hpf = F('highpass', 85, 0.707, 0);
    const low = F('lowshelf', 110, 0.7, 0);
    const mud = F('peaking', 330, 1.1, 0);
    const mid = F('peaking', 1200, 1.0, 0);
    const pres = F('peaking', 3800, 1.1, 0);
    const air = F('highshelf', 9500, 0.7, 0);
    const toneLow = F('lowshelf', 190, 0.7, 0);
    const toneHigh = F('highshelf', 3200, 0.7, 0);
    input.connect(hpf); hpf.connect(low); low.connect(mud); mud.connect(mid);
    mid.connect(pres); pres.connect(air); air.connect(toneLow); toneLow.connect(toneHigh);

    // de-ess: 저역(클린) + 고역(컴프) 분리 합성
    const deDry = G(); deDry.gain.value = 0;
    const deLowLP = F('lowpass', 5200, 0.707, 0);
    const deLowG = G(); deLowG.gain.value = 0;
    const deHighHP = F('highpass', 5200, 0.707, 0);
    const deHighComp = ctx.createDynamicsCompressor();
    deHighComp.threshold.value = -30; deHighComp.knee.value = 3; deHighComp.ratio.value = 12;
    deHighComp.attack.value = 0.0008; deHighComp.release.value = 0.05;
    const deHighG = G(); deHighG.gain.value = 0;
    const deSum = G();
    toneHigh.connect(deDry); deDry.connect(deSum);
    toneHigh.connect(deLowLP); deLowLP.connect(deLowG); deLowG.connect(deSum);
    toneHigh.connect(deHighHP); deHighHP.connect(deHighComp); deHighComp.connect(deHighG); deHighG.connect(deSum);

    // saturation (parallel)
    const satDry = G(); satDry.gain.value = 1;
    const satPre = G(); satPre.gain.value = 1;
    const shaper = ctx.createWaveShaper();
    shaper.curve = satCurve(1); shaper.oversample = '4x';
    const satPost = G(); satPost.gain.value = 0;
    const satSum = G();
    deSum.connect(satDry); satDry.connect(satSum);
    deSum.connect(satPre); satPre.connect(shaper); shaper.connect(satPost); satPost.connect(satSum);

    // compressor → makeup → output
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 8; comp.ratio.value = 2.5;
    comp.attack.value = 0.006; comp.release.value = 0.16;
    const makeup = G(); makeup.gain.value = 1;
    const output = G();
    satSum.connect(comp); comp.connect(makeup); makeup.connect(output);

    let lastSat = -1;
    const set = (param, v) => { param.setTargetAtTime(v, ctx.currentTime, 0.015); };

    function setParams(p) {
      if (!p) return;
      const e = effectiveParams(p);
      const b = e.byId;
      // HPF
      hpf.frequency.setTargetAtTime(e.bandVal.hpf, ctx.currentTime, 0.015);
      low.frequency.setTargetAtTime(b.low.freq, ctx.currentTime, 0.015);
      mud.frequency.setTargetAtTime(b.mud.freq, ctx.currentTime, 0.015);
      mid.frequency.setTargetAtTime(b.mid.freq, ctx.currentTime, 0.015);
      pres.frequency.setTargetAtTime(b.pres.freq, ctx.currentTime, 0.015);
      air.frequency.setTargetAtTime(b.air.freq, ctx.currentTime, 0.015);
      set(low.gain, e.bandVal.low); set(mud.gain, e.bandVal.mud); set(mid.gain, e.bandVal.mid);
      set(pres.gain, e.bandVal.pres); set(air.gain, e.bandVal.air);
      set(toneLow.gain, e.toneLow); set(toneHigh.gain, e.toneHigh);
      // deess
      if (e.deess > 0.005) {
        set(deDry.gain, 0); set(deLowG.gain, 1); set(deHighG.gain, 1 + e.deess * 0.25);
        deHighComp.threshold.setTargetAtTime(-14 - e.deess * 26, ctx.currentTime, 0.02);
        deHighComp.ratio.setTargetAtTime(4 + e.deess * 12, ctx.currentTime, 0.02);
      } else {
        set(deDry.gain, 1); set(deLowG.gain, 0); set(deHighG.gain, 0);
      }
      // saturation
      if (e.sat > 0.005) {
        const drive = 1 + e.sat * 8;
        if (Math.abs(drive - lastSat) > 0.05) { shaper.curve = satCurve(drive); lastSat = drive; }
        set(satDry.gain, 1 - e.sat * 0.55); set(satPost.gain, 0.72 * e.sat + 0.12 * e.sat);
      } else {
        set(satDry.gain, 1); set(satPost.gain, 0);
      }
      // comp
      if (e.compOn) {
        comp.threshold.setTargetAtTime(e.thr, ctx.currentTime, 0.02);
        comp.ratio.setTargetAtTime(e.ratio, ctx.currentTime, 0.02);
      } else {
        comp.threshold.setTargetAtTime(0, ctx.currentTime, 0.02);
        comp.ratio.setTargetAtTime(1, ctx.currentTime, 0.02);
      }
      set(makeup.gain, Math.pow(10, e.makeupDb / 20));
    }
    return { input, output, nodes: { hpf, low, mud, mid, pres, air, toneLow, toneHigh, deDry, deLowLP, deLowG, deHighHP, deHighComp, deHighG, deSum, satDry, satPre, shaper, satPost, satSum, comp, makeup }, setParams };
  }

  /* ---------- IR ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function makeIR(ctx, o) {
    o = o || {};
    const sr = ctx.sampleRate, sec = o.seconds || 2.2, decay = o.decay || 2.6;
    const len = Math.max(256, Math.floor(sr * sec));
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const rnd = mulberry32(9917 + ch * 733);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const n = rnd() * 2 - 1;
        const a = 0.42 - 0.36 * t;
        lp += a * (n - lp);
        const env = Math.pow(1 - t, decay) * (1 - Math.exp(-i / (sr * 0.004))) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
        d[i] = lp * env;
      }
    }
    return buf;
  }

  /* ---------- mix graph (online & offline 공용) ---------- */
  function buildMixGraph(ctx, opts) {
    const cfg = opts.cfg;
    const buffers = opts.buffers || {};
    const master = ctx.createGain(); master.gain.value = 0.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3.5; limiter.knee.value = 4; limiter.ratio.value = 12;
    limiter.attack.value = 0.002; limiter.release.value = 0.12;
    master.connect(limiter); limiter.connect(opts.dest || ctx.destination);

    // reverb bus
    const reverbIn = ctx.createGain();
    const convolver = ctx.createConvolver(); convolver.normalize = true;
    let irKey = (cfg.ir.seconds).toFixed(2) + ':' + (cfg.ir.decay).toFixed(2) + ':' + ctx.sampleRate;
    convolver.buffer = makeIR(ctx, cfg.ir);
    const revReturn = ctx.createGain(); revReturn.gain.value = 0;
    reverbIn.connect(convolver); convolver.connect(revReturn); revReturn.connect(master);

    // delay bus
    const delayIn = ctx.createGain();
    const delay = ctx.createDelay(2.0); delay.delayTime.value = cfg.tracks.fx2.timeSec;
    const fb = ctx.createGain(); fb.gain.value = cfg.tracks.fx2.fb;
    const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 4600;
    const dlyReturn = ctx.createGain(); dlyReturn.gain.value = 0;
    delayIn.connect(delay); delay.connect(damp); damp.connect(dlyReturn); dlyReturn.connect(master);
    damp.connect(fb); fb.connect(delay);

    const g = { master, limiter, reverbIn, convolver, revReturn, delayIn, delay, fb, damp, dlyReturn, tracks: {}, vocalChain: null };

    for (const id of ['mr', 'vocal', 'harmony']) {
      if (!buffers[id]) continue;
      const input = ctx.createGain();
      let tail = input, chain = null;
      if (id === 'vocal') {
        chain = createVocalChain(ctx);
        input.connect(chain.input);
        tail = chain.output;
        g.vocalChain = chain;
      }
      const fader = ctx.createGain(); fader.gain.value = 0;
      const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      tail.connect(fader);
      let postPan = fader;
      if (panner) { fader.connect(panner); postPan = panner; }
      postPan.connect(master);
      const sendRev = ctx.createGain(); sendRev.gain.value = 0;
      const sendDly = ctx.createGain(); sendDly.gain.value = 0;
      postPan.connect(sendRev); postPan.connect(sendDly);
      sendRev.connect(reverbIn); sendDly.connect(delayIn);
      g.tracks[id] = { input, fader, panner, sendRev, sendDly, chain };
    }

    g.applyState = function (cfg2, immediate) {
      const T = cfg2.tracks;
      const tc = immediate ? 0.0001 : 0.02;
      const now = ctx.currentTime;
      const contentSolo = ['mr', 'vocal', 'harmony'].some(id => T[id] && T[id].solo && buffers[id]);
      const fxSolo = T.fx1.solo || T.fx2.solo;
      for (const id of ['mr', 'vocal', 'harmony']) {
        const tr = g.tracks[id], t = T[id];
        if (!tr || !t) continue;
        const audible = !t.mute && (!contentSolo || t.solo);
        tr.fader.gain.setTargetAtTime(audible ? t.vol : 0, now, tc);
        if (tr.panner) tr.panner.pan.setTargetAtTime(clamp(t.pan || 0, -1, 1), now, tc);
        tr.sendRev.gain.setTargetAtTime(clamp(t.sendRev || 0, 0, 1), now, tc);
        tr.sendDly.gain.setTargetAtTime(clamp(t.sendDly || 0, 0, 1), now, tc);
      }
      g.revReturn.gain.setTargetAtTime((!T.fx1.mute && (!fxSolo || T.fx1.solo)) ? T.fx1.vol : 0, now, tc);
      g.dlyReturn.gain.setTargetAtTime((!T.fx2.mute && (!fxSolo || T.fx2.solo)) ? T.fx2.vol : 0, now, tc);
      g.delay.delayTime.setTargetAtTime(clamp(T.fx2.timeSec, 0.05, 1.8), now, tc);
      g.fb.gain.setTargetAtTime(clamp(T.fx2.fb, 0, 0.82), now, tc);
      const key2 = (cfg2.ir.seconds).toFixed(2) + ':' + (cfg2.ir.decay).toFixed(2) + ':' + ctx.sampleRate;
      if (key2 !== irKey) { g.convolver.buffer = makeIR(ctx, cfg2.ir); irKey = key2; }
      if (g.vocalChain) g.vocalChain.setParams(cfg2.vocalParams);
    };
    return g;
  }

  function defaultCfg() {
    return {
      bpm: 100,
      ir: { seconds: 2.2, decay: 2.6 },
      vocalParams: defaultMixParams(),
      tracks: {
        mr: { mute: false, solo: false, vol: 0.8, pan: 0, sendRev: 0.08, sendDly: 0.04 },
        vocal: { mute: false, solo: false, vol: 1.0, pan: 0, sendRev: 0.22, sendDly: 0.14 },
        harmony: { mute: false, solo: false, vol: 0.62, pan: 0.18, sendRev: 0.34, sendDly: 0.18 },
        fx1: { mute: false, solo: false, vol: 0.85 },
        fx2: { mute: false, solo: false, vol: 0.8, timeSec: 0.42, fb: 0.32 }
      }
    };
  }

  /* ---------- helpers ---------- */
  function anaDb(analyser, buf) {
    if (!analyser) return -120;
    const a = buf || new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(a);
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * a[i];
    const rms = Math.sqrt(s / a.length);
    return 20 * Math.log10(rms + 1e-7);
  }

  /* ---------- Engine (online) ---------- */
  class Engine {
    constructor() {
      this.ctx = null;
      this.graph = null;
      this.cfg = defaultCfg();
      this.buffers = { mr: null, vocal: null, harmony: null };
      this.sources = [];
      this.playing = false;
      this.offset = 0;
      this.startCtxTime = 0;
      this.duration = 0;
      this.analysers = {};
      this._anaBuf = null;
      this.onEnd = null;
    }
    ensureCtx() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AC({ latencyHint: 'interactive' });
        this._rebuild();
      }
      if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
      return this.ctx;
    }
    _rebuild() {
      if (!this.ctx) return;
      const wasPlaying = this.playing;
      const pos = wasPlaying ? this.position() : this.offset;
      this._stopSources();
      this.playing = false;
      this.graph = buildMixGraph(this.ctx, { buffers: this.buffers, cfg: this.cfg, dest: this.ctx.destination });
      this.graph.applyState(this.cfg, true);
      this._hookAnalysers();
      if (wasPlaying) this.play(pos);
    }
    _hookAnalysers() {
      const ctx = this.ctx, g = this.graph;
      this.analysers = {};
      for (const id of ['mr', 'vocal', 'harmony']) {
        if (!g.tracks[id]) continue;
        const a = ctx.createAnalyser(); a.fftSize = 1024; a.smoothingTimeConstant = 0.5;
        g.tracks[id].fader.connect(a);
        this.analysers[id] = a;
      }
      if (g.tracks.fx1) { const a = ctx.createAnalyser(); a.fftSize = 1024; g.revReturn.connect(a); this.analysers.fx1 = a; }
      if (g.tracks.fx2) { const a = ctx.createAnalyser(); a.fftSize = 1024; g.dlyReturn.connect(a); this.analysers.fx2 = a; }
      if (g.vocalChain) {
        const pin = ctx.createAnalyser(); pin.fftSize = 1024; g.vocalChain.input.connect(pin); this.analysers.vocalIn = pin;
        const pout = ctx.createAnalyser(); pout.fftSize = 1024; g.vocalChain.output.connect(pout); this.analysers.vocalOut = pout;
      }
      this._anaBuf = new Float32Array(1024);
    }
    setBuffers(bufs) {
      this.buffers = Object.assign({ mr: null, vocal: null, harmony: null }, bufs);
      if (this.ctx) this._rebuild();
    }
    setBuffer(id, buffer) {
      this.buffers[id] = buffer || null;
      if (this.ctx) this._rebuild();
    }
    setCfg(cfg) { this.cfg = cfg; if (this.graph) this.graph.applyState(this.cfg); }
    applyCfg(immediate) { if (this.graph) this.graph.applyState(this.cfg, immediate); }

    _stopSources() {
      for (const s of this.sources) { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} }
      this.sources = [];
    }
    _startSources(fromSec) {
      const ctx = this.ctx, g = this.graph;
      const when = ctx.currentTime + 0.045;
      for (const id of ['mr', 'vocal', 'harmony']) {
        const buf = this.buffers[id], tr = g.tracks[id];
        if (!buf || !tr) continue;
        if (fromSec >= buf.duration - 0.005) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(tr.input);
        src.start(when, Math.max(0, fromSec));
        this.sources.push(src);
      }
      this.startCtxTime = when - fromSec;
      this.playing = true;
    }
    play(fromSec) {
      const ctx = this.ensureCtx();
      if (fromSec == null) fromSec = this.offset;
      if (fromSec >= this.duration - 0.01) fromSec = 0;
      this._stopSources();
      this.offset = fromSec;
      this._startSources(fromSec);
      return ctx;
    }
    pause() {
      if (!this.playing) return;
      this.offset = this.position();
      this._stopSources();
      this.playing = false;
    }
    stop() {
      this._stopSources();
      this.playing = false;
      this.offset = 0;
    }
    seek(t) {
      t = clamp(t, 0, this.duration);
      this.offset = t;
      if (this.playing && this.ctx) { this._stopSources(); this._startSources(t); }
    }
    position() {
      if (!this.playing || !this.ctx) return this.offset;
      return clamp(this.ctx.currentTime - this.startCtxTime, 0, this.duration);
    }
    levels() {
      const out = {};
      for (const k in this.analysers) out[k] = anaDb(this.analysers[k], this._anaBuf);
      return out;
    }
    async exportWav(duration) {
      if (!this.ctx) this.ensureCtx();
      const sr = (this.buffers.vocal || this.buffers.mr || { sampleRate: this.ctx.sampleRate }).sampleRate;
      const dur = Math.max(0.1, duration || this.duration || 1);
      const len = Math.ceil(dur * sr);
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const octx = new OAC(2, len, sr);
      const g = buildMixGraph(octx, { buffers: this.buffers, cfg: this.cfg, dest: octx.destination });
      g.applyState(this.cfg, true);
      for (const id of ['mr', 'vocal', 'harmony']) {
        const buf = this.buffers[id], tr = g.tracks[id];
        if (!buf || !tr) continue;
        const src = octx.createBufferSource(); src.buffer = buf; src.connect(tr.input); src.start(0);
      }
      const rendered = await octx.startRendering();
      const L = rendered.getChannelData(0), R = rendered.getChannelData(1);
      return global.ENP_DSP.encodeWav([L, R], sr);
    }
  }

  global.ENP_Audio = { Engine, defaultCfg, defaultMixParams, effectiveParams, createVocalChain, buildMixGraph, makeIR, satCurve, anaDb };
})(window);
