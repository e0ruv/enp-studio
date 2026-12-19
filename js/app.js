/* ============================================================
   ENP STUDIO · app.js — 메인 글루
   트랜스포트 · 멀티트랙 타임라인 · 피치/AI튠 · 화음 · 믹스 · 내보내기
   ============================================================ */
(function () {
  'use strict';
  const D = window.ENP_DSP, A = window.ENP_Audio;
  const $ = (id) => document.getElementById(id);
  const clamp = D.clamp;

  /* ---------------------------------------------------------- state */
  const state = {
    bpm: 100,
    key: { root: 10, mode: 'major' },
    keyAuto: true,
    keySource: 'mr',
    duration: 0,
    mrBuffer: null, vocalBase: null, vocalBuffer: null, harmonyBuffer: null,
    vocal: { detected: false, f0: null, conf: null, midi: null, hop: 0, sr: 44100, hopSec: 0.01, notes: [], targets: null, curF0: null, edited: false },
    peaks: {},
    mix: A.defaultMixParams(),
    cfg: A.defaultCfg(),
    history: [],
    names: { mr: '', vocal: '' },
    loading: false,
    lastExport: null,
  };
  state.cfg.vocalParams = state.mix;
  state.cfg.tracks.fx1.timeSec = 0.42; // (not used)
  const engine = new A.Engine();
  engine.cfg = state.cfg;

  let pitch = null, mixer = null;

  /* ---------------------------------------------------------- helpers */
  function fmtTime(t) {
    t = Math.max(0, t || 0);
    const m = Math.floor(t / 60), s = Math.floor(t % 60), c = Math.floor((t * 100) % 100);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0');
  }
  function fmtDur(t) { return (Math.round(t * 10) / 10).toFixed(1) + '초'; }
  const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

  let toastTimer = 0;
  function toast(msg, isErr) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.toggle('err', !!isErr);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isErr ? 3800 : 3000);
  }
  function setBusy(on, text) {
    $('busy').hidden = !on;
    if (text) $('busyText').textContent = text;
  }
  function ensureAudio() {
    engine.duration = state.duration;
    return engine.ensureCtx();
  }
  function decodeAudio(arrayBuffer) {
    const ctx = ensureAudio();
    return new Promise((res, rej) => {
      let done = false;
      const ok = (b) => { if (!done) { done = true; res(b); } };
      const bad = (e) => { if (!done) { done = true; rej(e || new Error('decode 실패')); } };
      try {
        const p = ctx.decodeAudioData(arrayBuffer, ok, bad);
        if (p && p.then) p.then(ok, bad);
      } catch (e) { bad(e); }
    });
  }
  function getChannels(buffer) {
    const out = [];
    for (let c = 0; c < buffer.numberOfChannels; c++) out.push(buffer.getChannelData(c));
    return out;
  }
  function channelsToBuffer(channels, sr) {
    const len = channels[0].length;
    let buf;
    try {
      buf = new AudioBuffer({ length: len, numberOfChannels: channels.length, sampleRate: sr });
    } catch (e) {
      buf = engine.ctx.createBuffer(channels.length, len, sr);
    }
    for (let c = 0; c < channels.length; c++) buf.copyToChannel(channels[c], c);
    return buf;
  }
  function monoMix(buffer) {
    const ch0 = buffer.getChannelData(0);
    if (buffer.numberOfChannels === 1) return ch0;
    const ch1 = buffer.getChannelData(1);
    const out = new Float32Array(ch0.length);
    for (let i = 0; i < ch0.length; i++) out[i] = 0.5 * (ch0[i] + ch1[i]);
    return out;
  }
  function median(arr) { return D.median(arr); }

  /* ---------------------------------------------------------- key select */
  function fillKeySelect() {
    const sel = $('keySelect');
    sel.innerHTML = '';
    for (let r = 0; r < 12; r++) {
      const o = document.createElement('option');
      o.value = String(r);
      o.textContent = `${D.SHARP[r]} Major / ${D.SHARP[(r + 9) % 12]} Minor`;
      sel.appendChild(o);
    }
    sel.value = String(state.key.root);
  }
  function keyLabel() { return D.keyLabel(state.key.root, 'major'); }
  function keySourceText() { return state.keySource === 'mr' ? '반주 + 보컬에서' : '보컬에서'; }

  /* ---------------------------------------------------------- tracks UI */
  const TRACK_DEFS = [
    { id: 'mr', name: 'MR', kind: '반주 · 트랙 1', color: '#4f8dff' },
    { id: 'vocal', name: '메인 보컬', kind: 'Vocal · 트랙 2', color: '#ff4d6d' },
    { id: 'harmony', name: '화음 위 (+3도)', kind: 'Harmony · AI', color: '#2fe0a0', optional: true },
    { id: 'fx1', name: 'FX1-Reverb', kind: '리버브 리턴', color: '#8f7dff' },
    { id: 'fx2', name: 'FX2-Delay', kind: '딜레이 리턴', color: '#ffb454' }
  ];
  const TRACK_SLIDERS = {
    mr: ['vol', 'pan', 'rev', 'dly'], vocal: ['vol', 'pan', 'rev', 'dly'], harmony: ['vol', 'pan', 'rev', 'dly'],
    fx1: ['vol', 'decay'], fx2: ['vol', 'time', 'fb']
  };
  const SLIDER_DEFS = {
    vol: { label: 'VOL', min: 0, max: 1.2, step: 0.01, get: (t) => t.vol, set: (t, v) => { t.vol = v; }, fmt: (v) => Math.round(v * 100) + '' },
    pan: { label: 'PAN', min: -1, max: 1, step: 0.05, get: (t) => t.pan || 0, set: (t, v) => { t.pan = v; }, fmt: (v) => v === 0 ? 'C' : (v < 0 ? 'L' + Math.round(-v * 100) : 'R' + Math.round(v * 100)) },
    rev: { label: 'REV', min: 0, max: 1, step: 0.01, get: (t) => t.sendRev || 0, set: (t, v) => { t.sendRev = v; }, fmt: (v) => Math.round(v * 100) + '' },
    dly: { label: 'DLY', min: 0, max: 1, step: 0.01, get: (t) => t.sendDly || 0, set: (t, v) => { t.sendDly = v; }, fmt: (v) => Math.round(v * 100) + '' },
    decay: { label: 'LEN', min: 0.6, max: 4, step: 0.1, get: () => state.cfg.ir.seconds, set: (t, v) => { state.cfg.ir.seconds = v; }, fmt: (v) => v.toFixed(1) + 's' },
    time: { label: 'TIME', min: 150, max: 700, step: 10, get: (t) => Math.round((t.timeSec || 0.42) * 1000), set: (t, v) => { t.timeSec = v / 1000; }, fmt: (v) => Math.round(v) + 'ms' },
    fb: { label: 'FDBK', min: 0, max: 0.7, step: 0.01, get: (t) => t.fb || 0, set: (t, v) => { t.fb = v; }, fmt: (v) => Math.round(v * 100) + '%' }
  };
  const laneCanvas = {}, meterEls = {}, trackRow = {}, laneTagEl = {};

  function buildTracks() {
    const wrap = $('tracks');
    wrap.innerHTML = '';
    for (const def of TRACK_DEFS) {
      const row = document.createElement('div');
      row.className = 'track';
      row.dataset.id = def.id;
      row.style.setProperty('--c', def.color);
      if (def.optional) row.hidden = true;
      row.innerHTML =
        `<div class="strip"><span class="colorbar"></span>` +
        `<div class="t-head"><span class="t-name">${def.name} <span class="t-kind">${def.kind}</span></span>` +
        `<div class="t-btns"><button class="ms-btn" data-act="mute" title="Mute">M</button><button class="ms-btn" data-act="solo" title="Solo">S</button></div></div>` +
        `<div class="t-sliders"></div><div class="t-meter"><i></i></div></div>` +
        `<div class="lane"><canvas></canvas><span class="lane-tag"></span></div>`;
      wrap.appendChild(row);
      trackRow[def.id] = row;
      laneCanvas[def.id] = row.querySelector('canvas');
      meterEls[def.id] = row.querySelector('.t-meter i');
      laneTagEl[def.id] = row.querySelector('.lane-tag');

      const tcfg = state.cfg.tracks[def.id];
      row.querySelectorAll('.ms-btn').forEach(btn => {
        const act = btn.dataset.act;
        btn.addEventListener('click', () => {
          const cur = act === 'mute' ? tcfg.mute : tcfg.solo;
          if (act === 'mute') tcfg.mute = !cur; else tcfg.solo = !cur;
          btn.classList.toggle('on', !cur);
          ensureAudio(); engine.applyCfg();
          updateMixTag();
        });
      });
      const slBox = row.querySelector('.t-sliders');
      for (const sid of TRACK_SLIDERS[def.id]) {
        const sd = SLIDER_DEFS[sid];
        const el = document.createElement('label');
        el.className = 'sl';
        const val = sd.get(tcfg);
        el.innerHTML = `<span>${sd.label}</span><input type="range" min="${sd.min}" max="${sd.max}" step="${sd.step}" value="${val}"><b>${sd.fmt(val)}</b>`;
        const inp = el.querySelector('input'), b = el.querySelector('b');
        inp.addEventListener('input', () => {
          const v = parseFloat(inp.value);
          sd.set(tcfg, v);
          b.textContent = sd.fmt(v);
          ensureAudio(); engine.applyCfg();
          updateLaneTags();
        });
        slBox.appendChild(el);
      }
      // lane click = seek
      row.querySelector('.lane').addEventListener('click', (e) => {
        if (!state.duration) return;
        const r = row.querySelector('.lane').getBoundingClientRect();
        seek(clamp((e.clientX - r.left) / r.width, 0, 1) * state.duration);
      });
    }
  }
  function updateMixTag() { updateLaneTags(); }

  /* ---------------------------------------------------------- drawing: ruler & lanes */
  function drawRuler() {
    const c = $('rulerCanvas');
    const rect = c.getBoundingClientRect();
    if (rect.width < 5) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    c.width = Math.round(rect.width * dpr); c.height = Math.round(rect.height * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width, H = rect.height;
    ctx.clearRect(0, 0, W, H);
    const dur = state.duration || 12;
    const beat = 60 / (state.bpm || 100);
    const pxPerBeat = W * beat / dur;
    ctx.textBaseline = 'middle';
    if (pxPerBeat > 3.5) {
      for (let t = 0, bi = 0; t <= dur + 1e-6; t += beat, bi++) {
        const x = Math.round(t / dur * W) + 0.5;
        const isBar = bi % 4 === 0;
        ctx.strokeStyle = isBar ? 'rgba(110,210,235,0.55)' : 'rgba(90,170,195,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, isBar ? 8 : 15); ctx.lineTo(x, H); ctx.stroke();
        if (isBar) {
          ctx.fillStyle = 'rgba(150,210,225,0.72)';
          ctx.font = '700 9px -apple-system, "Apple SD Gothic Neo", sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(fmtTime(t).slice(0, 5), x + 3, 7);
        }
      }
    }
  }

  function drawLane(id) {
    const c = laneCanvas[id];
    if (!c || !trackRow[id] || trackRow[id].hidden) return;
    const rect = c.getBoundingClientRect();
    if (rect.width < 5 || rect.height < 3) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    c.width = Math.round(rect.width * dpr); c.height = Math.round(rect.height * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = rect.width, H = rect.height;
    ctx.clearRect(0, 0, W, H);
    const def = TRACK_DEFS.find(d => d.id === id);
    const dur = state.duration || 12;
    // 배경
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (id === 'mr') { grad.addColorStop(0, '#12243a'); grad.addColorStop(1, '#0c1826'); }
    else if (id === 'vocal') { grad.addColorStop(0, '#2a1119'); grad.addColorStop(1, '#170c12'); }
    else if (id === 'harmony') { grad.addColorStop(0, '#0e2a22'); grad.addColorStop(1, '#0a1a16'); }
    else if (id === 'fx1') { grad.addColorStop(0, '#15132a'); grad.addColorStop(1, '#0d0d18'); }
    else { grad.addColorStop(0, '#241a10'); grad.addColorStop(1, '#15100b'); }
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    // 비트 그리드
    const beat = 60 / (state.bpm || 100);
    const pxPerBeat = W * beat / dur;
    if (pxPerBeat > 5) {
      for (let t = 0, bi = 0; t <= dur + 1e-6; t += beat, bi++) {
        const x = Math.round(t / dur * W) + 0.5;
        const isBar = bi % 4 === 0;
        ctx.strokeStyle = isBar ? 'rgba(140,200,220,0.13)' : 'rgba(140,200,220,0.055)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
    }
    const buf = id === 'mr' ? state.mrBuffer : id === 'vocal' ? state.vocalBuffer : id === 'harmony' ? state.harmonyBuffer : null;
    const peaks = state.peaks[id];
    if (buf && peaks && peaks.length) {
      const n = peaks.length;
      const mid = H / 2, half = H / 2 - 2.5;
      ctx.fillStyle = id === 'mr' ? 'rgba(120,170,255,0.95)' : id === 'vocal' ? 'rgba(255,116,142,0.95)' : 'rgba(72,235,178,0.95)';
      for (let x = 0; x < W; x++) {
        const b0 = Math.floor(x / W * n), b1 = Math.max(b0 + 1, Math.floor((x + 1) / W * n));
        let pk = 0;
        for (let k = b0; k < b1 && k < n; k++) if (peaks[k] > pk) pk = peaks[k];
        const amp = Math.pow(pk, 0.85) * half;
        if (amp > 0.3) ctx.fillRect(x, mid - amp, 1, amp * 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(0, Math.round(mid) + 0.5, W, 1);
    } else if (id === 'fx1' || id === 'fx2') {
      // FX 리턴 장식 패턴
      const col = id === 'fx1' ? 'rgba(150,130,255,0.34)' : 'rgba(255,180,84,0.32)';
      ctx.fillStyle = col;
      const bars = Math.floor(W / 4);
      for (let i = 0; i < bars; i++) {
        const u = i / bars;
        const env = Math.exp(-((u * 3.0) % 1) * 2.6);
        const h = (0.12 + 0.88 * env * (0.6 + 0.4 * Math.abs(Math.sin(i * 0.55)))) * (H / 2 - 5);
        ctx.fillRect(i * 4 + 1, H / 2 - h, 2, h * 2);
      }
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(0, Math.round(H / 2) + 0.5, W, 1);
    }
    if (buf && id === 'vocal') { /* playhead handled separately */ }
  }

  function drawAllLanes() {
    for (const def of TRACK_DEFS) drawLane(def.id);
    drawRuler();
  }

  function updateLaneTags() {
    const t = state.cfg.tracks;
    laneTagEl.mr.textContent = state.mrBuffer
      ? `MR · ${fmtDur(state.mrBuffer.duration)} · ${state.names.mr || '업로드'} · 리버브 센드 ${Math.round(t.mr.sendRev * 100)}%`
      : 'MR · 비어 있음 — MR 올리기 또는 데모 곡';
    const v = state.vocal;
    laneTagEl.vocal.textContent = state.vocalBase
      ? `메인 보컬 · ${fmtDur(state.vocalBase.duration)} · ${v.detected ? '음 ' + v.notes.length + '개 분석' : state.names.vocal || '업로드'}${v.edited ? ' · AI 튠 적용' : ''}`
      : '메인 보컬 · 비어 있음 — 보컬 올리기 / 마이크 녹음 / 데모 곡';
    laneTagEl.harmony.textContent = state.harmonyBuffer
      ? `화음 위 (+3도) · ${fmtDur(state.harmonyBuffer.duration)} · 키 ${D.keyShort(state.key.root, state.key.mode)} 기준`
      : '화음 위 (+3도) · "+ AI 화음(위 3도)" 를 누르면 여기에 생겨요';
    laneTagEl.fx1.textContent = `FX1-Reverb · 리버브 리턴 (길이 ${state.cfg.ir.seconds.toFixed(1)}s · 보컬/화음의 REV 센드가 여기로)`;
    laneTagEl.fx2.textContent = `FX2-Delay · 딜레이 리턴 (${Math.round(t.fx2.timeSec * 1000)}ms · 피드백 ${Math.round(t.fx2.fb * 100)}% · DLY 센드가 여기로)`;
  }

  /* ---------------------------------------------------------- playhead / transport */
  let playUI = false;
  function setPlayingUI(on) {
    if (playUI === on) return;
    playUI = on;
    $('playBtn').classList.toggle('playing', on);
  }
  function updatePlayheadDom() {
    const ph = $('playhead');
    const row = trackRow.mr;
    if (!row || !state.duration) { ph.style.height = '0px'; return; }
    const studio = $('studio'), sr = studio.getBoundingClientRect();
    const lane = row.querySelector('.lane').getBoundingClientRect();
    const ruler = document.querySelector('.ruler-lane').getBoundingClientRect();
    const tracksEl = $('tracks').getBoundingClientRect();
    const pos = engine.position();
    const x = lane.left - sr.left + studio.scrollLeft + clamp(pos / state.duration, 0, 1) * lane.width;
    const top = ruler.bottom - sr.top + studio.scrollTop - 4;
    const h = Math.max(0, tracksEl.bottom - ruler.bottom + 4);
    ph.style.left = x + 'px';
    ph.style.top = top + 'px';
    ph.style.height = h + 'px';
    ph.style.opacity = (engine.playing || pos > 0.001) ? '1' : '0.55';
  }

  function togglePlay() {
    ensureAudio();
    if (!state.duration) { toast('먼저 데모 곡을 불러오거나 MR · 보컬을 올려 주세요'); return; }
    engine.duration = state.duration;
    if (engine.playing) engine.pause(); else engine.play();
    setPlayingUI(engine.playing);
  }
  function stopAll() {
    if (!engine.ctx) return;
    engine.stop(); setPlayingUI(false);
  }
  function seek(t) {
    if (!state.duration) return;
    engine.duration = state.duration;
    engine.seek(clamp(t, 0, state.duration));
  }

  /* ---------------------------------------------------------- main tick */
  let lastLevels = {};
  function tick() {
    requestAnimationFrame(tick);
    if (engine.playing) {
      const pos = engine.position();
      if (state.duration && pos >= state.duration - 0.012) {
        engine.stop(); setPlayingUI(false);
      }
    }
    $('timecode').textContent = fmtTime(engine.ctx ? engine.position() : 0);
    if (engine.ctx) {
      const lv = engine.levels();
      lastLevels = lv;
      for (const id of ['mr', 'vocal', 'harmony', 'fx1', 'fx2']) {
        const el = meterEls[id]; if (!el) continue;
        const db = lv[id];
        const p = (!engine.playing && !engine.ctx) || db <= -62 ? 0 : clamp((db + 60) / 60, 0, 1);
        el.style.width = (engine.playing ? p * 100 : 0).toFixed(1) + '%';
      }
    }
    updatePlayheadDom();
  }

  /* ---------------------------------------------------------- vocal analysis / corrections */
  function analyzeVocal(buffer) {
    const mono = monoMix(buffer);
    const sr = buffer.sampleRate;
    const hop = Math.round(sr * 0.01);
    const tr = D.yinTrack(mono, sr, { hop });
    tr.hopSec = hop / sr;
    return tr;
  }

  function refreshPitchUI() {
    const v = state.vocal;
    if (!v.detected) { pitch.badge.hidden = true; }
    else {
      pitch.badge.hidden = false;
      const tuned = v.notes.some(n => n.tuned) || state.history.length > 0 && v.edited;
      if (v.edited) { pitch.badge.textContent = '튠 후'; pitch.badge.className = 'badge blue'; }
      else { pitch.badge.textContent = '튠 전'; pitch.badge.className = 'badge red'; }
      const red = v.notes.filter(n => n.kind === 'red').length;
      const yel = v.notes.filter(n => n.kind === 'yellow').length;
      const blue = v.notes.filter(n => n.kind === 'blue').length;
      pitch.infoEl.textContent = `음 ${v.notes.length}개 · 파랑 ${blue} · 빨강 ${red} · 노랑 ${yel}`;
      pitch.keyInfoEl.textContent = `키: ${keyLabel()} · BPM ${state.bpm} · ${v.notes.length}개 음`;
      $('sessionInfo').textContent = `메인 보컬: 음 ${v.notes.length}개 · 키에 맞는 음 ${blue} · 키에서 벗어난 음 ${red} · 예외/고정 ${yel}`;
    }
    if (!pitch.view.hidden) pitch.draw();
    updateLaneTags();
  }

  function applyVocalBuffers() {
    engine.setBuffers({ mr: state.mrBuffer, vocal: state.vocalBuffer, harmony: state.harmonyBuffer });
    state.peaks.vocal = state.vocalBuffer ? D.computePeaks(state.vocalBuffer, 1600) : null;
    if (state.vocalBuffer) drawLane('vocal');
  }

  function renderCorrected() {
    const v = state.vocal;
    const base = state.vocalBase;
    if (!base) { state.vocalBuffer = null; return; }
    let any = false;
    if (v.targets) { for (let i = 0; i < v.targets.length; i++) if (Number.isFinite(v.targets[i])) { any = true; break; } }
    if (!any) {
      state.vocalBuffer = base;
      v.curF0 = v.f0; v.edited = false;
    } else {
      const res = D.applyPitchCurve(getChannels(base), base.sampleRate, v.f0, v.midi, v.targets, v.hop);
      state.vocalBuffer = channelsToBuffer(res.channels, base.sampleRate);
      v.curF0 = res.f0; v.edited = true;
    }
    applyVocalBuffers();
    refreshPitchUI();
  }

  function pushHistory() {
    const v = state.vocal;
    state.history.push({
      targets: v.targets ? new Float32Array(v.targets) : null,
      notes: v.notes.map(n => Object.assign({}, n)),
      edited: v.edited
    });
    if (state.history.length > 40) state.history.shift();
  }
  function undo() {
    if (!state.history.length) { toast('되돌릴 작업이 없어요'); return false; }
    const snap = state.history.pop();
    const v = state.vocal;
    v.targets = snap.targets;
    v.notes = snap.notes;
    renderCorrected();
    toast('되돌렸어요' + (state.history.length ? ` (남은 되돌리기 ${state.history.length}단계)` : ' — 처음 상태예요'));
    return true;
  }

  function runAiTune(opts) {
    const v = state.vocal;
    if (!v.detected) { toast('먼저 보컬을 불러와 주세요', true); return null; }
    pushHistory();
    const res = D.computeTuneTargets({ f0: v.f0, conf: v.conf, midi: v.midi, hop: v.hop, sr: v.sr }, v.notes, v.targets, opts);
    v.targets = res.targets;
    v.notes = res.notes;
    if (state.key.root !== opts.root || state.key.mode !== opts.mode) {
      state.key.root = opts.root; state.key.mode = opts.mode; state.keyAuto = false;
      $('keySelect').value = String(opts.root);
    }
    renderCorrected();
    return res.stats;
  }

  function applyDrawnStroke(points) {
    const v = state.vocal;
    if (!v.detected || !points.length) return;
    pushHistory();
    const hopSec = v.hopSec, nf = v.midi.length;
    const t0 = points[0].t, t1 = points[points.length - 1].t;
    const ta = Math.min(t0, t1), tb = Math.max(t0, t1);
    const k0 = Math.max(0, Math.floor(ta / hopSec)), k1 = Math.min(nf - 1, Math.floor(tb / hopSec));
    if (k1 <= k0) { state.history.pop(); pitch.draw(); return; }
    const targets = v.targets ? new Float32Array(v.targets) : new Float32Array(nf).fill(NaN);
    // stroke → time-sorted linear interpolation
    const pts = points.slice().sort((a, b) => a.t - b.t);
    let j = 0, count = 0;
    const drawn = [];
    for (let k = k0; k <= k1; k++) {
      const t = (k + 0.5) * hopSec;
      while (j < pts.length - 2 && pts[j + 1].t < t) j++;
      const a = pts[j], b = pts[Math.min(pts.length - 1, j + 1)];
      let m;
      if (b.t > a.t && t >= a.t && t <= b.t) m = a.midi + (b.midi - a.midi) * ((t - a.t) / (b.t - a.t));
      else m = (t < pts[0].t) ? pts[0].midi : pts[pts.length - 1].midi;
      if (!Number.isFinite(v.midi[k])) continue;
      targets[k] = clamp(m, 36, 96);
      drawn.push(targets[k]);
      count++;
    }
    if (!count) { state.history.pop(); pitch.draw(); toast('그린 위치에 보컬이 없어요 — 파형이 있는 곳에 그려 주세요'); return; }
    v.targets = targets;
    const span = k1 - k0 + 1;
    let marked = 0;
    for (const n of v.notes) {
      const ov = Math.min(n.f1, k1 + 1) - Math.max(n.f0, k0);
      if (ov > span * 0.35 && ov > 3) { n.locked = true; n.manual = true; marked++; }
    }
    const med = median(drawn);
    if (!marked) {
      v.notes.push({
        id: (Math.max(0, ...v.notes.map(n => n.id || 0)) + 1),
        f0: k0, f1: k1 + 1, t0: k0 * hopSec, t1: (k1 + 1) * hopSec,
        midi: Math.round(med), medMidi: med, cents: 0, inKey: true,
        locked: true, manual: true, kind: 'yellow', tuned: true
      });
      v.notes.sort((a, b) => a.t0 - b.t0);
    }
    D.refreshNoteKinds(v.notes, v, v.targets, state.key.root, state.key.mode);
    renderCorrected();
    toast('그린 곡선을 적용했어요 — 노란 박스(직접 고정)로 표시했어요' + (marked ? ' · 기존 박스에 반영' : ''));
  }

  function resetNote(note) {
    const v = state.vocal;
    if (!v.detected || !note) return;
    pushHistory();
    if (v.targets) for (let k = note.f0; k < note.f1; k++) v.targets[k] = NaN;
    if (note.manual || note.userLocked) { note.locked = !!note.short; note.manual = false; note.userLocked = false; }
    if (note.short) note.locked = true;
    D.refreshNoteKinds(v.notes, v, v.targets, state.key.root, state.key.mode);
    renderCorrected();
    toast(`'${D.noteName(Number.isFinite(note.midiEff) ? note.midiEff : note.midi)}' 음을 원래대로 돌렸어요`);
  }

  /* ---------------------------------------------------------- AI harmony */
  async function makeHarmony() {
    const v = state.vocal;
    if (!v.detected || !state.vocalBuffer) { toast('먼저 보컬을 불러와 주세요 (데모 곡 추천)', true); return; }
    if (state.loading) return;
    state.loading = true;
    ensureAudio();
    setBusy(true, 'AI 화음(위 3도) 만드는 중…');
    await nextFrame();
    try {
      const sr = state.vocalBuffer.sampleRate;
      const nf = v.f0.length;
      const eff = new Float32Array(nf);
      for (let i = 0; i < nf; i++) eff[i] = (v.targets && Number.isFinite(v.targets[i])) ? v.targets[i] : v.midi[i];
      const curF0 = v.curF0 || v.f0;
      const res = D.harmonize(getChannels(state.vocalBuffer), curF0, eff, state.key.root, state.key.mode, v.hop, sr);
      state.harmonyBuffer = channelsToBuffer(res.channels, sr);
      state.peaks.harmony = D.computePeaks(state.harmonyBuffer, 1600);
      state.duration = Math.max(state.duration, state.harmonyBuffer.duration);
      engine.duration = state.duration;
      applyVocalBuffers();
      trackRow.harmony.hidden = false;
      requestAnimationFrame(() => {
        drawLane('harmony'); drawRuler(); updateLaneTags();
        trackRow.harmony.classList.remove('highlight');
        void trackRow.harmony.offsetWidth;
        trackRow.harmony.classList.add('highlight');
        trackRow.harmony.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      toast('화음 위 (+3도) 트랙 생성 완료 — 키 ' + D.keyShort(state.key.root, state.key.mode) + ' 스케일 기준 위 3도(3~4반음)로 메인 보컬을 따라 불러요');
    } catch (err) {
      console.error(err);
      toast('화음 생성 실패: ' + err.message, true);
    } finally {
      state.loading = false;
      setBusy(false);
    }
  }

  /* ---------------------------------------------------------- load buffers */
  async function loadBuffers(opts) {
    // opts: { vocal?: AudioBuffer, mr?: AudioBuffer, names?:{mr,vocal}, bpm?:number, fromDemo?:boolean }
    ensureAudio();
    if (engine.playing || engine.offset > 0) { engine.stop(); setPlayingUI(false); }
    if (opts.mr) { state.mrBuffer = opts.mr; state.names.mr = (opts.names && opts.names.mr) || 'mr'; }
    if (opts.vocal) { state.vocalBase = opts.vocal; state.names.vocal = (opts.names && opts.names.vocal) || 'vocal'; }
    if (opts.bpm) { state.bpm = opts.bpm; $('bpmInput').value = String(opts.bpm); }

    const v = state.vocal;
    if (opts.vocal) {
      setBusy(true, '보컬 음정 분석 중…');
      await nextFrame();
      const tr = analyzeVocal(opts.vocal);
      v.f0 = tr.f0; v.conf = tr.conf; v.midi = tr.midi; v.hop = tr.hop; v.sr = tr.sr; v.hopSec = tr.hopSec;
      v.targets = null; v.curF0 = tr.f0; v.edited = false; v.detected = true;
      state.history = [];
      state.peaks.vocalBase = D.computePeaks(opts.vocal, 1600);
    }
    // 키 감지 (반주 + 보컬)
    if (v.detected) {
      const k = D.detectKey(state.mrBuffer, v.midi, v.conf, v.hopSec);
      if (state.keyAuto || opts.vocal) {
        // 새 곡을 불러오면 자동 감지 키로 리셋
        state.key.root = k.root; state.key.mode = k.mode; state.keyAuto = true;
      }
      state.keySource = k.source;
      $('keySelect').value = String(state.key.root);
      v.notes = D.buildNotes(tr_of(v), state.key.root, state.key.mode);
    }
    state.duration = Math.max(
      state.mrBuffer ? state.mrBuffer.duration : 0,
      state.vocalBase ? state.vocalBase.duration : 0,
      state.harmonyBuffer ? state.harmonyBuffer.duration : 0
    ) || 0;
    engine.duration = state.duration;
    if (state.mrBuffer) state.peaks.mr = D.computePeaks(state.mrBuffer, 1600);
    state.vocalBuffer = state.vocalBase;
    if (state.vocalBuffer) state.peaks.vocal = D.computePeaks(state.vocalBuffer, 1600);
    // 화음은 새 곡/보컬이 오면 지운다
    if (opts.vocal) { state.harmonyBuffer = null; state.peaks.harmony = null; trackRow.harmony.hidden = true; }
    applyVocalBuffers();
    $('emptyHint').hidden = !!(state.mrBuffer || state.vocalBase);
    updateFileStatus();
    updateLaneTags();
    refreshPitchUI();
    requestAnimationFrame(() => { drawAllLanes(); });
    return v.notes;
  }
  function tr_of(v) { return { f0: v.f0, conf: v.conf, midi: v.midi, hop: v.hop, sr: v.sr }; }

  function updateFileStatus() {
    const p = [];
    if (state.mrBuffer) p.push(`MR ${state.names.mr} (${fmtDur(state.mrBuffer.duration)})`);
    if (state.vocalBase) p.push(`보컬 ${state.names.vocal} (${fmtDur(state.vocalBase.duration)})`);
    const el = $('fileStatus');
    if (p.length) {
      el.textContent = '불러옴 · ' + p.join(' · ') + ' · 키 ' + D.keyShort(state.key.root, state.key.mode);
      el.classList.add('ok');
    } else {
      el.textContent = '아직 불러온 파일이 없어요 · 데모 곡으로 바로 테스트';
      el.classList.remove('ok');
    }
  }

  /* ---------------------------------------------------------- demo */
  async function loadDemo() {
    if (state.loading) return;
    state.loading = true;
    try {
      ensureAudio();
      setBusy(true, '데모 곡 불러오는 중…');
      const [vr, mr] = await Promise.all([fetch('assets/demo-vocal.mp3'), fetch('assets/demo-mr.mp3')]);
      if (!vr.ok || !mr.ok) throw new Error('데모 파일을 찾을 수 없어요');
      const [va, ma] = await Promise.all([vr.arrayBuffer(), mr.arrayBuffer()]);
      const [vb, mb] = await Promise.all([decodeAudio(va), decodeAudio(ma)]);
      await loadBuffers({ vocal: vb, mr: mb, names: { vocal: 'demo-vocal.mp3', mr: 'demo-mr.mp3' }, bpm: 100 });
      const v = state.vocal;
      const red = v.notes.filter(n => n.kind === 'red').length;
      toast(`데모 곡 로드 완료 — 메인 보컬 ${v.notes.length}개 음 분석 · 키 ${D.keyShort(state.key.root, 'major')} (키에서 벗어난 음 ${red}개). 재생해 보세요!`);
    } catch (err) {
      console.error(err);
      toast('데모 곡을 불러오지 못했어요: ' + err.message, true);
    } finally {
      state.loading = false;
      setBusy(false);
    }
  }

  /* ---------------------------------------------------------- file upload / mic */
  async function handleFile(kind, file) {
    if (!file) return;
    if (state.loading) return;
    state.loading = true;
    try {
      ensureAudio();
      setBusy(true, (kind === 'mr' ? 'MR' : '보컬') + ' 디코딩 중…');
      const ab = await file.arrayBuffer();
      const buf = await decodeAudio(ab);
      if (kind === 'mr') {
        await loadBuffers({ mr: buf, names: { mr: file.name } });
        toast(`MR 불러옴 · ${file.name} (${fmtDur(buf.duration)})`);
      } else {
        await loadBuffers({ vocal: buf, names: { vocal: file.name } });
        const v = state.vocal;
        toast(`보컬 불러옴 · ${file.name} — 음 ${v.notes.length}개 분석 · 키 ${D.keyShort(state.key.root, 'major')}`);
      }
    } catch (err) {
      console.error(err);
      toast('파일을 불러오지 못했어요 (지원되지 않는 형식일 수 있어요): ' + (err && err.message ? err.message : err), true);
    } finally {
      state.loading = false;
      setBusy(false);
    }
  }

  let rec = null;
  async function toggleRecord() {
    if (rec) { // stop
      try { rec.recorder.stop(); } catch (e) {}
      return;
    }
    try {
      ensureAudio();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
        toast('이 브라우저에서는 마이크 녹음을 지원하지 않아요 — 보컬 파일 올리기를 써 주세요', true);
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      let mime = '';
      for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/mp4;codecs=mp4a.40.2']) {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) { mime = m; break; }
      }
      const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
        $('recBtn').classList.remove('recording');
        $('recLabel').textContent = '마이크 녹음';
        rec = null;
        if (!chunks.length) { toast('녹음된 소리가 없어요', true); return; }
        state.loading = true;
        try {
          setBusy(true, '녹음한 소리 분석 중…');
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const ab = await blob.arrayBuffer();
          const buf = await decodeAudio(ab);
          await loadBuffers({ vocal: buf, names: { vocal: '마이크 녹음' } });
          toast(`녹음 완료 — 음 ${state.vocal.notes.length}개를 분석했어요`);
        } catch (err) {
          console.error(err);
          toast('녹음 파일을 분석하지 못했어요: ' + (err && err.message ? err.message : err), true);
        } finally { state.loading = false; setBusy(false); }
      };
      recorder.start();
      rec = { recorder, stream, chunks };
      $('recBtn').classList.add('recording');
      $('recLabel').textContent = '녹음 중지';
      toast('마이크 녹음 시작 — 다시 누르면 멈추고 메인 보컬 트랙으로 올려요');
    } catch (err) {
      console.error(err);
      const m = (err && err.name) === 'NotAllowedError' ? '마이크 권한이 거부됐어요' : ('마이크를 열지 못했어요: ' + (err && err.message ? err.message : err));
      toast(m, true);
    }
  }

  /* ---------------------------------------------------------- export */
  async function exportWav() {
    if (!state.duration) { toast('먼저 곡을 불러와 주세요', true); return; }
    if (state.loading) return;
    state.loading = true;
    ensureAudio();
    setBusy(true, 'WAV 믹스다운 중…');
    await nextFrame();
    try {
      engine.duration = state.duration;
      const wav = await engine.exportWav(state.duration);
      const blob = new Blob([wav], { type: 'audio/wav' });
      const name = 'enp-studio-mix.wav';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.style.display = 'none';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      state.lastExport = { name, bytes: wav.byteLength, at: Date.now() };
      toast(`WAV 내보내기 완료 · ${name} (${(wav.byteLength / 1048576).toFixed(1)} MB · 44.1kHz 스테레오 16-bit)`);
    } catch (err) {
      console.error(err);
      toast('WAV 내보내기 실패: ' + (err && err.message ? err.message : err), true);
    } finally {
      state.loading = false;
      setBusy(false);
    }
  }

  /* ---------------------------------------------------------- AI 튠 모달 */
  const tune = {
    stage: 'options',
    opts: { strengthKey: 'medium', root: state.key.root, keyMode: 'auto', keepOutside: true },
    stats: null, reportOpts: null
  };
  function openTune() {
    ensureAudio();
    const v = state.vocal;
    if (!v.detected) { toast('먼저 보컬을 불러와 주세요 (데모 곡 추천)', true); return; }
    tune.stage = 'options';
    tune.opts.root = state.key.root;
    renderTune();
    $('tuneModal').hidden = false;
  }
  function closeTune() { $('tuneModal').hidden = true; }

  function renderTune() {
    const v = state.vocal;
    const body = $('tuneBody'), foot = $('tuneFoot');
    if (tune.stage === 'options') {
      const red = v.notes.filter(n => n.kind === 'red').length;
      const keyOpts = ['<option value="auto">자동 (분석한 키 — ' + keyLabel() + ')</option>'];
      for (let r = 0; r < 12; r++) keyOpts.push(`<option value="${r}">${D.keyLabel(r, 'major')}</option>`);
      body.innerHTML =
        `<p class="tune-p">먼저 곡을 분석해서 키 (음계) 를 찾아 보여주고, <b>'튠 적용'</b> 을 누르면 음마다 부르던 음에 붙여요. 결과는 피치 편집기에 박스로 보이고 고칠 수 있어요. 되돌리기 = Ctrl+Z 한 번.</p>` +
        `<div class="tune-opts">` +
        `<div class="tune-label" style="margin:6px 2px 2px">튠할 트랙</div>` +
        `<div class="tune-track"><label class="switch"><input type="checkbox" id="tuneTrkMr"><span></span></label> MR <span class="dim" style="font-size:11px">(반주는 스케일 분석에만 쓰고 튠은 안 해요)</span></div>` +
        `<div class="tune-track"><label class="switch"><input type="checkbox" id="tuneTrkVocal" checked><span></span></label> 메인 보컬</div>` +
        `<p class="tune-p tune-stats" id="tuneAnalysis">분석 결과: <b>${keyLabel()}</b> · ${keySourceText()} 찾음 · 스케일 밖 음: ${red}개</p>` +
        `<div class="tune-row"><label class="switch"><input type="checkbox" id="tuneKeepOutside" ${tune.opts.keepOutside ? 'checked' : ''}><span></span></label>` +
        `<span>스케일 밖 음도 알아서 <span class="dim">(곡에 실제로 나오는 음이면 그 음으로 붙임)</span></span></div>` +
        `<div class="tune-row"><span class="tune-label">키</span><select id="tuneKeySelect" class="tune-select">${keyOpts.join('')}</select></div>` +
        `<div class="tune-row"><span class="tune-label">세기</span><select id="tuneStrength" class="tune-select">` +
        `<option value="weak" ${tune.opts.strengthKey === 'weak' ? 'selected' : ''}>약함 — 살짝만 가운데로</option>` +
        `<option value="medium" ${tune.opts.strengthKey === 'medium' ? 'selected' : ''}>보통 (8 센트 넘게 벗어난 음의 몸통을 한가운데로)</option>` +
        `<option value="strong" ${tune.opts.strengthKey === 'strong' ? 'selected' : ''}>강함 — 몸통을 스케일 정음에 완전히 붙임</option>` +
        `</select></div></div>` +
        `<p class="tune-p dim">머리 · 몸통 · 꼬리 를 나눠서 몸통만 스케일 정음으로 붙이고, 비브라토와 꺾는 음(꼬리)은 자연스럽게 살려 둬요.</p>`;
      foot.innerHTML =
        `<button class="tune-btn primary" id="tuneApplyBtn">튠 적용</button>` +
        `<button class="tune-btn" id="tuneCloseBtn">닫기</button>`;
      $('tuneApplyBtn').addEventListener('click', () => {
        const keySel = $('tuneKeySelect').value;
        const auto = keySel === 'auto';
        const root = auto ? state.key.root : parseInt(keySel, 10);
        const opts = {
          root, mode: 'major',
          strengthKey: $('tuneStrength').value,
          keepOutside: $('tuneKeepOutside').checked
        };
        tune.opts.strengthKey = opts.strengthKey;
        tune.opts.keepOutside = opts.keepOutside;
        tune.opts.keyMode = keySel;
        const stats = runAiTune(opts);
        if (!stats) return;
        tune.stats = stats;
        tune.reportOpts = opts;
        tune.stage = 'report';
        renderTune();
      });
      $('tuneTrkMr').addEventListener('change', (e) => {
        if (e.target.checked) { e.target.checked = false; toast('반주(MR)는 튠 대상이 아니에요 — 키 분석에만 쓰고 메인 보컬만 튠해요'); }
      });
    } else {
      const s = tune.stats, o = tune.reportOpts;
      const strengthLabel = D.STRENGTH_LABEL[o.strengthKey] || '보통';
      const pct = Math.round((D.STRENGTH[o.strengthKey] || 0.85) * 100);
      const rb = Math.round(s.avgBefore), ra = Math.round(s.avgAfter);
      body.innerHTML =
        `<p class="tune-p">키: <b>${D.keyLabel(o.root, 'major')}</b> · ${keySourceText()} 찾음. 키가 틀리면 <span class="em">'옵션 바꿔서 다시'</span> 에서 직접 골라 주세요.</p>` +
        `<p class="tune-p tune-stats"><b>'메인 보컬'</b>: 음 ${s.total}개 중 <b>${s.tuned}개 보정</b> (평균 어긋남 ${rb} → ${ra} 센트) · 이미 맞는 음 ${s.already}개는 그대로 · 일부러 그런 음 (미끄러지는 음 / 꺾는 음 / 아주 짧은 음) ${s.exception || 0}개는 그대로 · 직접 고정/그린 박스 ${s.lockedManual || 0}개는 안 건드림 · 스케일 밖이라 그대로 둔 음 ${s.kept}개</p>` +
        `<p class="tune-p"><b>세기: ${strengthLabel}</b> — 몸통은 스케일 정음 쪽으로 ${pct}% 만큼 붙이고, 비브라토는 기준을 같이 옮겨 그대로 살렸어요. 머리 · 꼬리는 꺾는 흐름을 남기고 자연스럽게 이어 붙였어요.</p>` +
        `<p class="tune-p"><b>방법:</b> 노트마다 머리 (발음 때문에 꺾이는 곳 / 앞 음에서 넘어오는 곳) · 몸통 (유지하는 음) · 꼬리 (끝음 / 다음 음으로 가는 준비) 로 나눠서, 몸통만 음 가운데에 놓고 머리 · 꼬리는 흐름 그대로 이어 붙여요. 음과 음 사이는 꺾임 없이 넘어가요.</p>` +
        `<p class="tune-p"><b>확인:</b> 피치 편집기에 박스로 다 보여요 (박스의 진한 부분 = 몸통). 파랑 = 키에 맞는 음 · 빨강 = 키에서 벗어난 음 · 노랑 = 직접 고정/예외 음. 마음에 안 드는 음은 박스를 두 번 눌러 <span class="em">'원래대로'</span> 하거나 <span class="em">'그리기'</span> 로 직접 그리면 돼요. 그렇게 한 박스는 AI 튠을 다시 돌려도 안 건드려요. 통째로 되돌리기 = Ctrl+Z</p>` +
        `<p class="tune-p"><b>안 한 것:</b> 박자(타이밍)는 건드리지 않았어요. 소리를 듣고 판단하는 게 아니라 음정선의 모양으로 판단해서, 박스가 잘못 나온 곳 / 일부러 낸 음 / 스케일 밖 칸에 부른 음은 틀리게 볼 수 있어요. 들어 보고 이상한 음만 손보세요.</p>` +
        `<p class="tune-p dim">끝. 재생해서 들어 보세요</p>`;
      foot.innerHTML =
        `<button class="tune-btn" id="tuneRetryBtn">옵션 바꿔서 다시</button>` +
        `<button class="tune-btn" id="tuneUndoBtn" ${state.history.length ? '' : 'disabled'}>되돌리기 (Ctrl+Z)</button>` +
        `<button class="tune-btn primary" id="tuneCloseBtn">닫기</button>`;
      $('tuneRetryBtn').addEventListener('click', () => { tune.stage = 'options'; renderTune(); });
      $('tuneUndoBtn').addEventListener('click', () => { if (undo()) { tune.stage = 'options'; renderTune(); } });
    }
    const cb = $('tuneCloseBtn');
    if (cb) cb.addEventListener('click', closeTune);
    const x = $('tuneCloseX');
    x.onclick = closeTune;
  }

  /* ---------------------------------------------------------- key / bpm */
  function onKeyChange() {
    state.key.root = parseInt($('keySelect').value, 10) || 0;
    state.keyAuto = false;
    const v = state.vocal;
    if (v.detected) {
      D.refreshNoteKinds(v.notes, v, v.targets, state.key.root, state.key.mode);
      renderCorrected();
      toast('키를 ' + D.keyShort(state.key.root, state.key.mode) + ' 로 바꿨어요 — 박스 색이 새 키 기준으로 바뀌어요');
    }
    updateFileStatus();
  }
  function onBpmChange() {
    const val = clamp(parseFloat($('bpmInput').value) || 100, 40, 220);
    state.bpm = val; state.cfg.bpm = val;
    $('bpmInput').value = String(val);
    drawAllLanes();
    if (pitch) pitch.draw();
  }

  /* ---------------------------------------------------------- mix */
  function applyMix() {
    state.cfg.vocalParams = state.mix;
    if (engine.ctx) engine.applyCfg();
    if (pitch && !pitch.view.hidden) { /* nothing */ }
  }

  /* ---------------------------------------------------------- events */
  function bindEvents() {
    $('playBtn').addEventListener('click', togglePlay);
    $('stopBtn').addEventListener('click', stopAll);
    $('demoBtn').addEventListener('click', loadDemo);
    $('demoBtn2').addEventListener('click', loadDemo);
    $('exportBtn').addEventListener('click', exportWav);
    $('tuneBtn').addEventListener('click', openTune);
    $('tuneBtn2').addEventListener('click', openTune);
    $('harmonyBtn').addEventListener('click', makeHarmony);
    $('harmonyBtn2').addEventListener('click', makeHarmony);
    $('mixerBtn').addEventListener('click', () => mixer.open());
    $('mixerOpenBtn').addEventListener('click', () => mixer.open());
    $('pitchOpenBtn').addEventListener('click', () => openPitch());
    $('pitchCloseBtn').addEventListener('click', () => pitch.close());
    $('pitchTuneBtn').addEventListener('click', openTune);
    $('pitchUndoBtn').addEventListener('click', () => undo());
    $('undoBtn').addEventListener('click', () => undo());
    $('keySelect').addEventListener('change', onKeyChange);
    $('bpmInput').addEventListener('change', onBpmChange);

    $('mrPickBtn').addEventListener('click', () => { ensureAudio(); $('mrFile').click(); });
    $('vocalPickBtn').addEventListener('click', () => { ensureAudio(); $('vocalFile').click(); });
    $('mrFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; handleFile('mr', f); });
    $('vocalFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; handleFile('vocal', f); });
    $('recBtn').addEventListener('click', toggleRecord);

    // tune modal backdrop click
    $('tuneModal').addEventListener('pointerdown', (e) => { if (e.target === $('tuneModal')) closeTune(); });

    // keyboard
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        if (typing) return;
        e.preventDefault();
        if (undo() && !$('tuneModal').hidden) { tune.stage = 'options'; renderTune(); }
        return;
      }
      if (e.key === 'Escape') {
        if (!$('tuneModal').hidden) { closeTune(); return; }
        if (!mixer.view.hidden) { mixer.close(); return; }
        if (!pitch.view.hidden) { pitch.close(); return; }
      }
      if (e.key === ' ' && !typing) {
        if (!$('tuneModal').hidden) return;
        e.preventDefault();
        togglePlay();
      }
    });

    // resize → redraw canvases
    const ro = new ResizeObserver(() => { if (engine.ctx) { drawAllLanes(); } });
    ro.observe($('tracks'));
    window.addEventListener('resize', () => { requestAnimationFrame(() => drawAllLanes()); });
    window.addEventListener('orientationchange', () => setTimeout(() => drawAllLanes(), 250));

    // unlock audio on first touch
    const unlock = () => { if (engine.ctx && engine.ctx.state !== 'running') engine.ctx.resume().catch(() => {}); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) unlock(); });
  }

  function openPitch() {
    ensureAudio();
    const v = state.vocal;
    if (!v.detected) { toast('먼저 보컬을 불러와 주세요 — 데모 곡으로 바로 확인할 수 있어요', true); }
    pitch.open();
  }

  /* ---------------------------------------------------------- init */
  function init() {
    state.cfg.bpm = state.bpm;
    state.cfg.tracks.fx2.timeSec = 0.42;
    delete state.cfg.tracks.fx1.timeSec;
    fillKeySelect();
    buildTracks();
    pitch = new window.ENP_Pitch(api);
    mixer = new window.ENP_Mixer(api);
    bindEvents();
    updateLaneTags();
    updateFileStatus();
    requestAnimationFrame(() => { drawAllLanes(); tick(); });

    // PWA service worker (있으면 등록)
    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // 외부(피치 에디터·믹서·테스트)에 노출하는 API
  const api = {
    state, engine,
    ensureAudio, toast, applyMix,
    seek, position: () => engine.ctx ? engine.position() : engine.offset,
    applyDrawnStroke, resetNote, undo, runAiTune,
    loadDemo, loadBuffers, makeHarmony, exportWav,
    openTune, openPitch, refreshPitchUI,
    get pitch() { return pitch; }, get mixer() { return mixer; },
    _updatePitchChrome: refreshPitchUI,
    setDrawMode: (on) => pitch.setDrawMode(on),
  };
  window.ENP_APP = api;

  let inited = false;
  const boot = () => { if (inited) return; inited = true; init(); };
  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();
})();
