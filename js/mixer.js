/* ============================================================
   ENP STUDIO · mixer.js — MIRA VOCAL AI 믹스 창
   원형 3초 분석 다이얼 · 6밴드 EQ 그래프 · DE-ESS/COMP/SAT-OUT ·
   스타일 프리셋 · 노브 6개 · IN/OUT 미터
   ============================================================ */
(function (global) {
  'use strict';
  const D = global.ENP_DSP, A = global.ENP_Audio;
  const clamp = D.clamp;
  const SVGNS = 'http://www.w3.org/2000/svg';

  const PRESETS = {
    pop: { label: '팝', knobs: { eq: 100, tone: 9, detail: 114, warmth: 95, sat: 14, punch: 2 }, bands: { low: 0.5, mud: -2.5, mid: 1.2, pres: 3.2, air: 4.2, hpf: 95 }, deess: 36 },
    rnb: { label: 'R&B', knobs: { eq: 100, tone: 0, detail: 100, warmth: 100, sat: 20, punch: 0 }, bands: { low: 2.0, mud: -3.5, mid: 0.5, pres: 1.5, air: 2.5, hpf: 85 }, deess: 28 },
    hiphop: { label: '힙합', knobs: { eq: 100, tone: 5, detail: 110, warmth: 104, sat: 36, punch: 5 }, bands: { low: 3.2, mud: -2.0, mid: 1.8, pres: 2.6, air: 1.2, hpf: 80 }, deess: 24 },
    ballad: { label: '발라드', knobs: { eq: 100, tone: -2, detail: 108, warmth: 102, sat: 10, punch: -2 }, bands: { low: 1.0, mud: -2.6, mid: 0.6, pres: 2.0, air: 3.6, hpf: 80 }, deess: 20 },
    rock: { label: '락', knobs: { eq: 100, tone: 7, detail: 114, warmth: 98, sat: 46, punch: 5 }, bands: { low: 1.2, mud: -3.0, mid: 3.2, pres: 4.2, air: 2.0, hpf: 90 }, deess: 32 }
  };
  const PRESET_ORDER = ['pop', 'rnb', 'hiphop', 'ballad', 'rock'];
  const PRESET_DESC = {
    pop: '<b>팝</b> — 밝고 또렷하게. AIR·PRES를 올리고 가벼운 컴프로 발음을 살려요.',
    rnb: '<b>R&B</b> — 따뜻하고 매끈하게. LOW를 살짝 올리고 MUD를 덜어내 부드러운 질감을 만들어요.',
    hiphop: '<b>힙합</b> — 두껍고 단단하게. LOW·MID를 키우고 새츄레이션과 펀치로 힘을 줘요.',
    ballad: '<b>발라드</b> — 부드럽고 공기감 있게. 컴프는 약하게, AIR 디테일과 자연스러운 톤.',
    rock: '<b>락</b> — 거칠고 존재감 있게. MID·PRES를 밀고 새츄레이션으로 드라이브를 걸어요.'
  };

  /* ---------- knob ---------- */
  function polar(cx, cy, r, deg) {
    const a = (deg - 90) * Math.PI / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  function arcPath(cx, cy, r, a0, a1) {
    const [x0, y0] = polar(cx, cy, r, a0), [x1, y1] = polar(cx, cy, r, a1);
    const large = (a1 - a0) > 180 ? 1 : 0;
    return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  function createKnob(opts) {
    const el = document.createElement('div');
    el.className = 'knob';
    el.tabIndex = 0;
    el.setAttribute('role', 'slider');
    el.setAttribute('aria-label', opts.label);
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    const track = document.createElementNS(SVGNS, 'path');
    track.setAttribute('d', arcPath(32, 32, 25, 135, 405));
    track.setAttribute('fill', 'none'); track.setAttribute('stroke', '#3a2416'); track.setAttribute('stroke-width', '5'); track.setAttribute('stroke-linecap', 'round');
    const valArc = document.createElementNS(SVGNS, 'path');
    valArc.setAttribute('fill', 'none'); valArc.setAttribute('stroke', '#ff8a4c'); valArc.setAttribute('stroke-width', '5');
    valArc.setAttribute('stroke-linecap', 'round'); valArc.setAttribute('filter', 'url(#knGlow_' + (opts.uid) + ')');
    const defs = document.createElementNS(SVGNS, 'defs');
    defs.innerHTML = `<linearGradient id="knGrad_${opts.uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb15c"/><stop offset="1" stop-color="#ff5a3c"/></linearGradient>` +
      `<filter id="knGlow_${opts.uid}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
    const inner = document.createElementNS(SVGNS, 'circle');
    inner.setAttribute('cx', 32); inner.setAttribute('cy', 32); inner.setAttribute('r', 17);
    inner.setAttribute('fill', '#1a100b'); inner.setAttribute('stroke', 'rgba(255,150,100,0.28)'); inner.setAttribute('stroke-width', '1');
    const ptr = document.createElementNS(SVGNS, 'line');
    ptr.setAttribute('stroke', '#ffeadb'); ptr.setAttribute('stroke-width', '2.6'); ptr.setAttribute('stroke-linecap', 'round');
    svg.appendChild(defs); svg.appendChild(track); svg.appendChild(valArc); svg.appendChild(inner); svg.appendChild(ptr);
    const valEl = document.createElement('div'); valEl.className = 'knob-val';
    const labEl = document.createElement('div'); labEl.className = 'knob-label'; labEl.textContent = opts.label;
    el.appendChild(svg); el.appendChild(valEl); el.appendChild(labEl);

    let value = opts.value;
    let drag = null;
    function render() {
      const f = clamp((value - opts.min) / (opts.max - opts.min), 0, 1);
      const ang = 135 + f * 270;
      valArc.setAttribute('d', arcPath(32, 32, 25, 135, Math.max(135.01, ang)));
      valArc.setAttribute('stroke', `url(#knGrad_${opts.uid})`);
      const [px0, py0] = polar(32, 32, 8, ang), [px1, py1] = polar(32, 32, 21, ang);
      ptr.setAttribute('x1', px0); ptr.setAttribute('y1', py0); ptr.setAttribute('x2', px1); ptr.setAttribute('y2', py1);
      valEl.textContent = opts.format(value);
      el.setAttribute('aria-valuetext', opts.format(value));
    }
    function set(v, silent) {
      value = clamp(v, opts.min, opts.max);
      if (opts.round) value = Math.round(value / opts.round) * opts.round;
      render();
      if (!silent && opts.onInput) opts.onInput(value);
    }
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      drag = { y: e.clientY, v: value };
      el.classList.add('dragging');
      try { el.setPointerCapture(e.pointerId); } catch (err) {}
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const span = opts.max - opts.min;
      const dy = drag.y - e.clientY;
      let v = drag.v + dy * span / (opts.dragPx || 150);
      if (opts.round) v = Math.round(v / opts.round) * opts.round;
      set(v);
    });
    const end = (e) => {
      if (!drag) return;
      drag = null; el.classList.remove('dragging');
      try { el.releasePointerCapture(e.pointerId); } catch (err) {}
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => { if (opts.def != null) set(opts.def); });
    el.addEventListener('keydown', (e) => {
      const stepV = opts.round || (opts.max - opts.min) / 100;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(value + stepV); e.preventDefault(); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(value - stepV); e.preventDefault(); }
    });
    render();
    return { el, set, get: () => value, render };
  }

  let knobUid = 0;

  /* ---------- mixer ---------- */
  class MixerView {
    constructor(app) {
      this.app = app;
      this.view = document.getElementById('mixerView');
      this.dialCanvas = document.getElementById('dialCanvas');
      this.eqCanvas = document.getElementById('eqCanvas');
      this.dialPct = document.getElementById('dialPct');
      this.dialSub = document.getElementById('dialSub');
      this.dialBtn = document.getElementById('dialBtn');
      this.meterIn = document.getElementById('meterIn');
      this.meterOut = document.getElementById('meterOut');
      this.meterInDb = document.getElementById('meterInDb');
      this.meterOutDb = document.getElementById('meterOutDb');
      this.descEl = document.getElementById('mixDesc');
      this.analyzing = false;
      this.analysis = null;
      this.analysisStart = 0;
      this._raf = 0;
      this._eqDirty = true;
      this.dragBand = null;
      this._oac = null;

      this._buildMeters();
      this._buildChips();
      this._buildPresets();
      this._buildKnobs();
      this._bind();
      const ro = new ResizeObserver(() => { this._fit(); this._eqDirty = true; });
      ro.observe(this.view);
    }
    get params() { return this.app.state.mix; }

    _buildMeters() {
      for (const el of [this.meterIn, this.meterOut]) {
        el.innerHTML = '';
        for (let i = 0; i < 16; i++) el.appendChild(document.createElement('i'));
      }
    }
    _buildChips() {
      const box = document.getElementById('bandChips');
      box.innerHTML = '';
      this.chips = {};
      for (const b of this.params.bands) {
        const ch = document.createElement('button');
        ch.className = 'chip' + (b.on ? '' : ' off');
        ch.type = 'button';
        ch.innerHTML = '<i></i>' + b.name;
        ch.addEventListener('click', () => {
          b.on = !b.on; ch.classList.toggle('off', !b.on);
          this.params.preset = null; this._syncPresets();
          this.app.applyMix(); this._eqDirty = true;
          this.app.toast(b.name + ' 밴드 ' + (b.on ? '켬' : '끔'));
        });
        box.appendChild(ch);
        this.chips[b.id] = ch;
      }
    }
    _buildPresets() {
      const box = document.getElementById('presets');
      box.innerHTML = '';
      this.presetBtns = {};
      for (const key of PRESET_ORDER) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'preset-btn'; b.textContent = PRESETS[key].label;
        b.dataset.preset = key;
        b.addEventListener('click', () => this.applyPreset(key));
        box.appendChild(b);
        this.presetBtns[key] = b;
      }
    }
    _buildKnobs() {
      const box = document.getElementById('miraKnobs');
      box.innerHTML = '';
      const p = this.params;
      this.knobs = {};
      const defs = [
        { key: 'eq', label: 'EQ', min: 0, max: 200, def: 100, format: v => Math.round(v) + ' %' },
        { key: 'tone', label: '톤', min: -100, max: 100, def: 0, format: v => (Math.abs(v) < 0.005 ? '0.00' : (v > 0 ? '+' : '') + v.toFixed(2)) },
        { key: 'detail', label: '디테일', min: 0, max: 200, def: 100, format: v => Math.round(v) + ' %' },
        { key: 'warmth', label: '따뜻함', min: 0, max: 200, def: 100, format: v => Math.round(v) + ' %' },
        { key: 'sat', label: '새츄레이션', min: 0, max: 100, def: 20, format: v => v.toFixed(1) + ' %' },
        { key: 'punch', label: '펀치', min: -12, max: 12, def: 0, round: 0.1, format: v => (v > 0 ? '+' : '') + v.toFixed(2) + ' dB' }
      ];
      for (const d of defs) {
        const k = createKnob({
          uid: ++knobUid, label: d.label, min: d.min, max: d.max, value: p.knobs[d.key], def: d.def,
          format: d.format, round: d.round,
          onInput: (v) => {
            p.knobs[d.key] = v; p.preset = null; this._syncPresets();
            if (d.key === 'sat') this.knobs.satMod.set(v, true);
            if (d.key === 'punch') this.knobs.compMod.set(v, true);
            this.app.applyMix(); this._eqDirty = true;
          }
        });
        box.appendChild(k.el);
        this.knobs[d.key] = k;
      }
      // module knobs
      const modDefs = [
        { slot: 'knobDeess', key: 'deessMod', label: 'DE-ESS', min: 0, max: 100, def: 28, format: v => Math.round(v) + ' %',
          get: () => p.deess, set: (v) => { p.deess = v; } },
        { slot: 'knobComp', key: 'compMod', label: 'COMP', min: -12, max: 12, def: 0, round: 0.1, format: v => (v > 0 ? '+' : '') + v.toFixed(2) + ' dB',
          get: () => p.knobs.punch, set: (v) => { p.knobs.punch = v; this.knobs.punch.set(v, true); } },
        { slot: 'knobSatMod', key: 'satMod', label: 'SAT', min: 0, max: 100, def: 20, format: v => v.toFixed(1) + ' %',
          get: () => p.knobs.sat, set: (v) => { p.knobs.sat = v; this.knobs.sat.set(v, true); } }
      ];
      for (const md of modDefs) {
        const k = createKnob({
          uid: ++knobUid, label: md.label, min: md.min, max: md.max, value: md.get(), def: md.def,
          format: md.format, round: md.round,
          onInput: (v) => { md.set(v); p.preset = null; this._syncPresets(); this.app.applyMix(); this._eqDirty = true; }
        });
        document.getElementById(md.slot).appendChild(k.el);
        this.knobs[md.key] = k;
      }
      // toggles
      this.toggles = {
        deess: document.getElementById('deessToggle'),
        comp: document.getElementById('compToggle'),
        sat: document.getElementById('satToggle')
      };
      this.toggles.deess.addEventListener('click', () => { p.deessOn = !p.deessOn; this._syncToggles(); this.app.applyMix(); });
      this.toggles.comp.addEventListener('click', () => { p.compOn = !p.compOn; this._syncToggles(); this.app.applyMix(); });
      this.toggles.sat.addEventListener('click', () => { p.satOn = !p.satOn; this._syncToggles(); this.app.applyMix(); });
      this._syncToggles();
      this._syncPresets();
    }
    _syncToggles() {
      const p = this.params;
      this.toggles.deess.classList.toggle('on', p.deessOn);
      this.toggles.comp.classList.toggle('on', p.compOn);
      this.toggles.sat.classList.toggle('on', p.satOn);
    }
    _syncPresets() {
      for (const k of PRESET_ORDER) this.presetBtns[k].classList.toggle('on', this.params.preset === k);
    }
    _syncAll() {
      const p = this.params;
      for (const k of ['eq', 'tone', 'detail', 'warmth', 'sat', 'punch']) this.knobs[k].set(p.knobs[k], true);
      this.knobs.deessMod.set(p.deess, true);
      this.knobs.compMod.set(p.knobs.punch, true);
      this.knobs.satMod.set(p.knobs.sat, true);
      for (const b of p.bands) if (this.chips[b.id]) this.chips[b.id].classList.toggle('off', !b.on);
      this._syncToggles();
      this._syncPresets();
      this._eqDirty = true;
    }

    _bind() {
      this.dialBtn.addEventListener('click', () => this.runAnalysis());
      document.getElementById('mixerCloseBtn').addEventListener('click', () => this.close());
      document.getElementById('resetMixBtn').addEventListener('click', () => this.reset());
      const c = this.eqCanvas;
      c.addEventListener('pointerdown', (e) => this._eqDown(e));
      c.addEventListener('pointermove', (e) => this._eqMove(e));
      const up = (e) => { if (this.dragBand) { this.dragBand = null; this._eqDirty = true; try { c.releasePointerCapture(e.pointerId); } catch (err) {} } };
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', up);
    }

    applyPreset(key) {
      const pr = PRESETS[key]; if (!pr) return;
      const p = this.params;
      p.preset = key;
      Object.assign(p.knobs, pr.knobs);
      for (const b of p.bands) {
        if (b.id === 'hpf') { b.freq = pr.bands.hpf; b.on = true; }
        else if (pr.bands[b.id] != null) { b.gain = pr.bands[b.id]; b.on = true; }
      }
      p.deess = pr.deess;
      this._syncAll();
      this.descEl.innerHTML = PRESET_DESC[key] || '';
      this.app.applyMix();
      this.app.toast('스타일 프리셋 · ' + pr.label + ' 적용');
    }
    reset() {
      const p = this.params, d = A.defaultMixParams();
      p.preset = d.preset; p.deessOn = d.deessOn; p.deess = d.deess; p.compOn = d.compOn; p.satOn = d.satOn;
      Object.assign(p.knobs, d.knobs);
      d.bands.forEach((db, i) => { const b = p.bands[i]; b.on = db.on; b.freq = db.freq; b.gain = db.gain; b.q = db.q; });
      this.analyzing = false; this.analysis = null;
      this.dialPct.textContent = 'ANALYZE'; this.dialSub.textContent = '3초 분석';
      this.descEl.innerHTML = '초기화했어요 — R&amp;B 기본 세팅으로 돌아왔어요. 다이얼을 눌러 3초 분석을 다시 시작할 수 있어요.';
      this._syncAll();
      this.app.applyMix();
      this.app.toast('보컬 믹스 초기화 (R&B 기본값)');
    }

    open() {
      this.view.hidden = false;
      this.app.ensureAudio();
      this._fit();
      this._syncAll();
      this.startLoop();
      this.redrawDial();
      this.drawEq();
    }
    close() { this.view.hidden = true; cancelAnimationFrame(this._raf); this._raf = 0; }
    _fit() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      for (const c of [this.dialCanvas, this.eqCanvas]) {
        const r = c.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
        c._dpr = dpr; c._w = r.width; c._h = r.height;
      }
    }

    /* ---------- 3초 분석 다이얼 ---------- */
    runAnalysis() {
      const st = this.app.state;
      if (this.analyzing) return;
      if (!st.vocalBuffer || !st.vocalBase) {
        this.app.toast('먼저 보컬 트랙을 불러와 주세요 (데모 곡 또는 보컬 올리기)', true);
        return;
      }
      this.app.ensureAudio();
      const buf = this.app.engine.buffers.vocal || st.vocalBuffer;
      const start = D.findLoudestStart(buf, 3);
      this.analysis = D.analyzeVocalMix(buf, start, 3);
      this.analysisStart = performance.now();
      this.analyzing = true;
      this.dialPct.textContent = '0%';
      this.dialSub.textContent = '소리 분석 중..';
      this.dialBtn.disabled = true;
      this.descEl.innerHTML = '<b>소리 분석 중..</b> 3초 동안 보컬의 스펙트럼을 읽어 6밴드 EQ · 컴프 · 새츄레이션을 계산하고 있어요.';
      this.app.toast('보컬 소리 3초 분석 시작');
    }
    finishAnalysis() {
      this.analyzing = false;
      this.dialBtn.disabled = false;
      const a = this.analysis;
      const cfg = this._deriveSettings(a);
      const p = this.params;
      Object.assign(p.knobs, cfg.knobs);
      for (const b of p.bands) {
        if (b.id === 'hpf') { b.freq = cfg.hpf; b.on = true; }
        else { b.gain = cfg.bands[b.id]; b.on = true; }
      }
      p.deess = cfg.deess; p.deessOn = true; p.compOn = true; p.satOn = true;
      p.preset = null;
      this.dialPct.textContent = '완료';
      this.dialSub.textContent = '분석 완료 · 다시 분석';
      this._syncAll();
      this.app.applyMix();
      this.descEl.innerHTML = `<b>분석 완료!</b> ${cfg.summary}`;
      this.app.toast('3초 분석 완료 — EQ · 컴프 · 새츄레이션 세팅을 맞췄어요');
      setTimeout(() => {
        if (!this.analyzing && this.analysis) { this.dialPct.textContent = '다시 분석'; this.dialSub.textContent = '3초 소리 분석'; }
      }, 2200);
    }
    _deriveSettings(a) {
      const b = a.bands;
      // 밴드별 상대 에너지 (가장 센 밴드 기준) — 보컬의 평형 기준 곡선과 비교
      const top = Math.max(b.low, b.mud, b.mid, b.pres);
      const rel = { low: b.low - top, mud: b.mud - top, mid: b.mid - top, pres: b.pres - top, air: b.air - top };
      const ref = { low: -4, mud: 0, mid: -5, pres: -12, air: -22 };
      const d = {};
      for (const k of ['low', 'mud', 'mid', 'pres', 'air']) d[k] = ref[k] - rel[k]; // +면 부족(올림) / -면 과다(덜어냄)
      const lowG = clamp(d.low * 0.40, -5, 4.5);
      const mudG = clamp(d.mud * 0.45, -5, 4);
      const midG = clamp(d.mid * 0.40, -4.5, 4.5);
      const presG = clamp(d.pres * 0.40, -4.5, 4.5);
      const airG = clamp(d.air * 0.35, -4, 5);
      const hpf = (b.rumble - b.low > -6) ? 110 : 85;
      const sibRel = b.sib - Math.max(b.mid, b.pres); // 6~9k 치찰음이 MID 대비 얼마나 큰지
      const deess = clamp(26 + (sibRel + 22) * 1.6, 15, 75);
      const crest = clamp(a.crest, 4, 24);
      const punch = clamp((crest - 11.5) * 1.1, -5, 6);
      const sat = clamp(12 + (15 - crest) * 3, 8, 42);
      const tone = clamp(((d.pres + d.air) / 2) * 0.65, -20, 20);
      const detail = clamp(100 + (d.pres + d.air) * 0.9, 86, 132);
      const warmth = clamp(100 + d.low * 0.55, 86, 124);
      const sgn = (v, n) => (v >= 0 ? '+' : '') + v.toFixed(n == null ? 1 : n);
      const summary = `LOW ${sgn(lowG)} · MUD ${sgn(mudG)} · MID ${sgn(midG)} · PRES ${sgn(presG)} · AIR ${sgn(airG)} dB · HPF ${hpf}Hz · 디에서 ${Math.round(deess)}% · 컴프 ${sgn(punch)} dB · 새츄 ${sat.toFixed(0)}%. ` +
        `(크레스트 ${crest.toFixed(1)} dB · 다이내믹 ${crest > 12.5 ? '큼 → 컴프로 펀치' : '작음 → 가볍게'} · 톤 ${sgn(tone)} )`;
      return { knobs: { eq: 100, tone, detail, warmth, sat, punch }, bands: { low: lowG, mud: mudG, mid: midG, pres: presG, air: airG }, hpf, deess, summary };
    }

    startLoop() {
      if (this._raf) return;
      const tick = () => {
        if (this.view.hidden) { this._raf = 0; return; }
        this._tick();
        this._raf = requestAnimationFrame(tick);
      };
      this._raf = requestAnimationFrame(tick);
    }
    _tick() {
      // analysis progress
      if (this.analyzing) {
        const p = clamp((performance.now() - this.analysisStart) / 3000, 0, 1);
        this.dialPct.textContent = Math.round(p * 100) + '%';
        this.redrawDial();
        // analyze 중 미터 애니메이션
        if (p >= 1) this.finishAnalysis();
      } else {
        this.redrawDial();
      }
      this._updateMeters();
      if (this._eqDirty) { this._eqDirty = false; this.drawEq(); }
    }

    _updateMeters() {
      const st = this.app.state;
      let inDb = -120, outDb = -120;
      const eng = this.app.engine;
      if (this.analyzing && this.analysis) {
        const p = clamp((performance.now() - this.analysisStart) / 3000, 0, 1);
        const env = this.analysis.wave;
        const idx = Math.floor((p * 0.999) * env.length);
        const v = env[Math.min(env.length - 1, idx)] || 0;
        inDb = 20 * Math.log10(v + 1e-4) - 2;
        outDb = 20 * Math.log10(v * 1.05 + 1e-4) - 1;
      } else if (eng.ctx && eng.analysers && eng.analysers.vocalIn) {
        const lv = eng.levels();
        inDb = lv.vocalIn; outDb = lv.vocalOut;
      }
      this._setMeter(this.meterIn, this.meterInDb, inDb);
      this._setMeter(this.meterOut, this.meterOutDb, outDb);
    }
    _setMeter(el, lbl, db) {
      const n = db <= -62 ? 0 : Math.round(clamp((db + 60) / 60, 0, 1) * 16);
      for (let i = 0; i < 16; i++) el.children[i].classList.toggle('on', i < n);
      lbl.textContent = db <= -62 ? '-∞' : (db > 0 ? '+' : '') + db.toFixed(1);
    }

    redrawDial() {
      const c = this.dialCanvas, ctx = c.getContext('2d');
      const w = c._w || c.clientWidth, h = c._h || c.clientHeight, dpr = c._dpr || 1;
      if (w < 10) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 6;
      const p = this.analyzing ? clamp((performance.now() - this.analysisStart) / 3000, 0, 1) : (this.analysis ? 1 : 0);
      const t = performance.now() / 1000;

      // outer ring
      ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,150,110,0.14)';
      ctx.beginPath(); ctx.arc(cx, cy, R, (135 - 90) * Math.PI / 180, (405 - 90) * Math.PI / 180); ctx.stroke();
      if (p > 0.001) {
        const g = ctx.createLinearGradient(cx - R, cy + R, cx + R, cy - R);
        g.addColorStop(0, '#ff4d6d'); g.addColorStop(0.55, '#ff7a4a'); g.addColorStop(1, '#ffb44c');
        ctx.strokeStyle = g;
        ctx.shadowColor = 'rgba(255,100,70,0.75)'; ctx.shadowBlur = 14;
        // 270° arc from bottom-left clockwise
        ctx.beginPath();
        ctx.arc(cx, cy, R, (135 - 90) * Math.PI / 180, (135 + 270 * p - 90) * Math.PI / 180, false);
        ctx.stroke();
        ctx.shadowBlur = 0;
      }
      // tick marks around outer
      ctx.lineWidth = 1;
      for (let i = 0; i <= 36; i++) {
        const ang = (135 + i / 36 * 270) * Math.PI / 180;
        const r0 = R + 5, r1 = R + (i % 6 === 0 ? 10 : 7.5);
        ctx.strokeStyle = 'rgba(255,160,120,0.28)';
        ctx.beginPath(); ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1); ctx.stroke();
      }
      // inner disc
      const ri = R - 16;
      const rg = ctx.createRadialGradient(cx, cy - ri * 0.3, 4, cx, cy, ri);
      rg.addColorStop(0, '#2a1a12'); rg.addColorStop(0.65, '#170f0a'); rg.addColorStop(1, '#0e0906');
      ctx.fillStyle = rg;
      ctx.beginPath(); ctx.arc(cx, cy, ri, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,170,130,0.3)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, ri, 0, Math.PI * 2); ctx.stroke();

      // waveform inside
      const wave = this.analysis && this.analysis.wave;
      const halfW = ri * 0.74;
      const cyw = cy - ri * 0.2;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, ri - 2, 0, Math.PI * 2); ctx.clip();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      const N = 120;
      let ampMax = 0.0001;
      if (wave) for (let i = 0; i < wave.length; i++) if (wave[i] > ampMax) ampMax = wave[i];
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        let v;
        if (wave) {
          const scroll = this.analyzing ? t * 1.6 : 0;
          let fi = (u + scroll) % 1; if (fi < 0) fi += 1;
          const at = fi * (wave.length - 1);
          const i0 = Math.floor(at), i1 = Math.min(wave.length - 1, i0 + 1), fr = at - i0;
          v = wave[i0] * (1 - fr) + wave[i1] * fr;
          v = v / ampMax;
        } else {
          v = 0.035 * Math.sin(u * 26 + t * 2.2) + 0.02 * Math.sin(u * 71 + t * 3.1);
        }
        const wob = this.analyzing ? (0.55 + 0.45 * Math.sin(u * 18 + t * 9)) : 1;
        const env = Math.sin(Math.PI * u);
        const y = cyw - (v * wob) * env * ri * 0.32 * (wave ? 1 : 1);
        const x = cx - halfW + u * halfW * 2;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      const lg = ctx.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
      lg.addColorStop(0, 'rgba(255,90,110,0.85)'); lg.addColorStop(0.5, '#ff8a6a'); lg.addColorStop(1, 'rgba(255,140,90,0.85)');
      ctx.strokeStyle = lg; ctx.lineWidth = 2.2;
      ctx.shadowColor = 'rgba(255,110,80,0.8)'; ctx.shadowBlur = this.analyzing ? 12 : 6;
      ctx.stroke();
      ctx.restore();
    }

    /* ---------- EQ graph ---------- */
    _eqCtx() {
      if (!this._oac) {
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        this._oac = new OAC(1, 1, 44100);
      }
      return this._oac;
    }
    eqGeom() {
      const c = this.eqCanvas;
      const w = c._w || 500, h = c._h || 170;
      return { L: 8, R: w - 8, T: 12, B: h - 10, w, h, fmin: 30, fmax: 16000, dbMin: -15, dbMax: 15 };
    }
    fx(f, g) { return g.L + (Math.log(f / g.fmin) / Math.log(g.fmax / g.fmin)) * (g.R - g.L); }
    fy(db, g) { return g.T + (1 - (clamp(db, g.dbMin, g.dbMax) - g.dbMin) / (g.dbMax - g.dbMin)) * (g.B - g.T); }
    fxInv(x, g) { return g.fmin * Math.pow(g.fmax / g.fmin, clamp((x - g.L) / (g.R - g.L), 0, 1)); }
    fyInv(y, g) { return g.dbMin + (1 - clamp((y - g.T) / (g.B - g.T), 0, 1)) * (g.dbMax - g.dbMin); }
    bandPoint(b) { const g = this.eqGeom(); return { x: this.fx(b.freq, g), y: this.fy(b.gain, g) }; }

    _eqDown(e) {
      const c = this.eqCanvas, r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const g = this.eqGeom();
      let best = null, bd = 26;
      for (const b of this.params.bands) {
        let px, py;
        if (b.id === 'hpf') { px = this.fx(b.freq, g); py = g.B - 6; }
        else { const pt = this.bandPoint(b); px = pt.x; py = pt.y; }
        const d = Math.hypot(px - x, py - y);
        if (d < bd) { bd = d; best = b; }
      }
      if (!best) return;
      this.dragBand = best;
      try { c.setPointerCapture(e.pointerId); } catch (err) {}
      this._eqMove(e);
    }
    _eqMove(e) {
      const b = this.dragBand; if (!b) return;
      e.preventDefault();
      const c = this.eqCanvas, r = c.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const g = this.eqGeom();
      b.freq = Math.round(clamp(this.fxInv(x, g), b.fmin, b.fmax));
      if (b.id !== 'hpf' && b.range) b.gain = Math.round(clamp(this.fyInv(y, g), -b.range, b.range) * 10) / 10;
      this.params.preset = null; this._syncPresets();
      this.app.applyMix();
      this._eqDirty = true;
    }
    drawEq() {
      const c = this.eqCanvas, ctx = c.getContext('2d');
      const w = c._w || c.clientWidth, h = c._h || c.clientHeight, dpr = c._dpr || 1;
      if (w < 10) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const g = this.eqGeom();
      // bg
      ctx.fillStyle = '#100b08'; ctx.fillRect(0, 0, w, h);
      // horizontal dB grid
      ctx.font = '700 8px -apple-system, "Apple SD Gothic Neo", sans-serif';
      ctx.textBaseline = 'middle';
      for (const db of [-12, -6, 0, 6, 12]) {
        const y = Math.round(this.fy(db, g)) + 0.5;
        ctx.strokeStyle = db === 0 ? 'rgba(255,170,120,0.3)' : 'rgba(255,150,110,0.1)';
        ctx.beginPath(); ctx.moveTo(g.L, y); ctx.lineTo(g.R, y); ctx.stroke();
        ctx.fillStyle = 'rgba(200,150,120,0.55)'; ctx.textAlign = 'left';
        ctx.fillText((db > 0 ? '+' : '') + db, g.L + 2, y - 6);
      }
      // vertical freq grid
      for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
        const x = Math.round(this.fx(f, g)) + 0.5;
        ctx.strokeStyle = 'rgba(255,150,110,0.085)';
        ctx.beginPath(); ctx.moveTo(x, g.T); ctx.lineTo(x, g.B); ctx.stroke();
        ctx.fillStyle = 'rgba(200,150,120,0.5)'; ctx.textAlign = 'center';
        ctx.fillText(f >= 1000 ? (f / 1000) + 'k' : String(f), x, g.B + 3);
      }
      // response curve via real BiquadFilter frequency responses
      const p = this.params;
      const eff = A.effectiveParams(p);
      const oac = this._eqCtx();
      const filters = [];
      for (const b of p.bands) {
        const f = oac.createBiquadFilter();
        if (b.id === 'hpf') { f.type = 'highpass'; f.frequency.value = eff.bandVal.hpf; f.Q.value = b.q; }
        else { f.type = b.kind; f.frequency.value = b.freq; f.gain.value = eff.bandVal[b.id]; f.Q.value = b.q; }
        filters.push(f);
      }
      // tone shelves
      const tl = oac.createBiquadFilter(); tl.type = 'lowshelf'; tl.frequency.value = 190; tl.gain.value = eff.toneLow;
      const th = oac.createBiquadFilter(); th.type = 'highshelf'; th.frequency.value = 3200; th.gain.value = eff.toneHigh;
      filters.push(tl, th);
      const NP = 150;
      const freqs = new Float32Array(NP);
      for (let i = 0; i < NP; i++) freqs[i] = g.fmin * Math.pow(g.fmax / g.fmin, i / (NP - 1));
      const total = new Float32Array(NP);
      const mag = new Float32Array(NP), ph = new Float32Array(NP);
      for (const f of filters) {
        f.getFrequencyResponse(freqs, mag, ph);
        for (let i = 0; i < NP; i++) total[i] += 20 * Math.log10(Math.max(1e-6, mag[i]));
      }
      // zero line is mid; draw curve
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < NP; i++) {
        const x = this.fx(freqs[i], g), y = this.fy(total[i], g);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = '#ff9a5c'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round';
      ctx.shadowColor = 'rgba(255,120,70,0.7)'; ctx.shadowBlur = 8;
      ctx.stroke();
      ctx.restore();
      // fill under curve to 0dB line
      ctx.beginPath();
      const y0 = this.fy(0, g);
      ctx.moveTo(this.fx(freqs[0], g), y0);
      for (let i = 0; i < NP; i++) ctx.lineTo(this.fx(freqs[i], g), this.fy(total[i], g));
      ctx.lineTo(this.fx(freqs[NP - 1], g), y0);
      ctx.closePath();
      const fg = ctx.createLinearGradient(0, g.T, 0, g.B);
      fg.addColorStop(0, 'rgba(255,140,80,0.16)'); fg.addColorStop(0.5, 'rgba(255,140,80,0.03)'); fg.addColorStop(1, 'rgba(255,140,80,0.10)');
      ctx.fillStyle = fg; ctx.fill();

      // points
      for (const b of this.params.bands) {
        if (b.id === 'hpf') {
          const x = this.fx(b.freq, g), y = g.B - 6;
          ctx.save();
          ctx.fillStyle = b.on ? '#ff9a5c' : '#6b4a3a';
          ctx.strokeStyle = b.on ? '#ffd9c2' : '#8a6a58'; ctx.lineWidth = 1.4;
          ctx.beginPath(); ctx.rect(x - 5, y - 5, 10, 10); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(255,190,150,0.8)'; ctx.font = '800 8px -apple-system, sans-serif'; ctx.textAlign = 'center';
          ctx.fillText('HPF ' + Math.round(b.freq), Math.min(g.R - 26, Math.max(g.L + 26, x)), y - 11);
          ctx.restore();
          continue;
        }
        const pt = this.bandPoint(b);
        const active = this.dragBand === b;
        ctx.save();
        if (active) { ctx.shadowColor = 'rgba(255,140,80,0.95)'; ctx.shadowBlur = 12; }
        ctx.beginPath(); ctx.arc(pt.x, pt.y, active ? 7 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = b.on ? '#ff8a4c' : '#3a2a20'; ctx.fill();
        ctx.lineWidth = 1.6; ctx.strokeStyle = b.on ? '#ffe4d2' : '#7a5e4c'; ctx.stroke();
        ctx.restore();
        ctx.fillStyle = b.on ? 'rgba(255,210,180,0.85)' : 'rgba(170,130,110,0.5)';
        ctx.font = '800 8px -apple-system, "Apple SD Gothic Neo", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(b.name, pt.x, Math.max(g.T + 4, pt.y - 10));
      }
    }
  }

  global.ENP_Mixer = MixerView;
  global.ENP_MIX_PRESETS = PRESETS;
})(window);
