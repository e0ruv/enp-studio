/* ============================================================
   ENP STUDIO · pitch.js — 피치 편집기 캔버스 뷰
   파형 실루엣 + 비트 그리드 + 피아노롤 + 노트 박스 + 음정 곡선 + 직접 그리기
   ============================================================ */
(function (global) {
  'use strict';
  const D = global.ENP_DSP;
  const clamp = D.clamp;

  class PitchEditor {
    constructor(app) {
      this.app = app;
      this.view = document.getElementById('pitchView');
      this.wrap = document.getElementById('pitchWrap');
      this.canvas = document.getElementById('pitchCanvas');
      this.ctx = this.canvas.getContext('2d');
      this.playheadEl = document.getElementById('pitchPlayhead');
      this.emptyEl = document.getElementById('pitchEmpty');
      this.badge = document.getElementById('pitchBadge');
      this.drawState = document.getElementById('pitchDrawState');
      this.drawBtn = document.getElementById('pitchDrawBtn');
      this.infoEl = document.getElementById('pitchInfo');
      this.keyInfoEl = document.getElementById('pitchKeyInfo');
      this.drawMode = false;
      this.stroke = null;       // [{t, midi}]
      this.drawing = false;
      this.geom = null;
      this._raf = 0;

      this._bind();
      const ro = new ResizeObserver(() => this.resize());
      ro.observe(this.wrap);
      window.addEventListener('resize', () => this.resize());
    }

    _bind() {
      this.drawBtn.addEventListener('click', () => this.setDrawMode(!this.drawMode));
      const c = this.canvas;
      c.addEventListener('pointerdown', (e) => this._down(e));
      c.addEventListener('pointermove', (e) => this._move(e));
      c.addEventListener('pointerup', (e) => this._up(e));
      c.addEventListener('pointercancel', (e) => this._up(e));
      c.addEventListener('dblclick', (e) => this._dbl(e));
      c.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    setDrawMode(on) {
      this.drawMode = !!on;
      this.drawBtn.classList.toggle('on', this.drawMode);
      this.drawState.hidden = !this.drawMode;
      this.wrap.classList.toggle('drawing', this.drawMode);
      this.app.toast(this.drawMode
        ? '그리기 모드 — 피치 곡선을 손가락/마우스로 그려 보세요 (바이브레이션도 그리면 그대로!)'
        : '그리기 모드 꺼짐 — 이제 노트를 누르거나 두 번 눌러 되돌릴 수 있어요');
    }

    open() {
      this.view.hidden = false;
      this.resize();
      this.app._updatePitchChrome();
      this.startLoop();
    }
    close() {
      this.view.hidden = true;
      cancelAnimationFrame(this._raf);
      this._raf = 0;
      this.setDrawMode(false);
    }
    startLoop() {
      if (this._raf) return;
      const tick = () => {
        if (this.view.hidden) { this._raf = 0; return; }
        this.updatePlayhead();
        this._raf = requestAnimationFrame(tick);
      };
      this._raf = requestAnimationFrame(tick);
    }
    updatePlayhead() {
      const st = this.app.state;
      const g = this.geom;
      if (!g || !st.duration) { this.playheadEl.style.opacity = '0'; return; }
      const pos = this.app.position();
      const x = this.xOf(pos);
      this.playheadEl.style.left = x + 'px';
      this.playheadEl.style.opacity = (pos > 0 || this.app.engine.playing) ? '0.9' : '0';
    }

    resize() {
      if (this.view.hidden) return;
      const r = this.wrap.getBoundingClientRect();
      const w = Math.max(200, Math.floor(r.width)), h = Math.max(160, Math.floor(r.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.w = w; this.h = h; this.dpr = dpr;
      this.draw();
    }

    _computeGeom() {
      const st = this.app.state;
      const w = this.w || 600, h = this.h || 400;
      const v = st.vocal;
      const mobile = w < 560;
      const gut = mobile ? 30 : 42;
      const x0 = gut, x1 = w - 8, y0 = 8, y1 = h - 8;
      const dur = st.duration || 12;
      let lo = 57, hi = 79;
      if (v && v.detected) {
        let mn = 1e9, mx = -1e9;
        const nf = v.midi.length;
        for (let i = 0; i < nf; i++) {
          let val = v.midi[i];
          if (v.targets && Number.isFinite(v.targets[i])) val = v.targets[i];
          if (Number.isFinite(val)) { if (val < mn) mn = val; if (val > mx) mx = val; }
        }
        if (mn < 1e8) {
          lo = Math.floor(mn) - 2; hi = Math.ceil(mx) + 2;
          while (hi - lo < 13) { hi++; lo--; }
          if (hi - lo > 18) { const mid = (lo + hi) / 2; lo = Math.floor(mid - 9); hi = lo + 18; }
        }
      }
      return { x0, x1, y0, y1, dur, lo, hi, w, h, gut };
    }

    xOf(t) {
      const g = this.geom || this._computeGeom();
      return g.x0 + clamp(t / g.dur, 0, 1) * (g.x1 - g.x0);
    }
    yOf(midi) {
      const g = this.geom;
      return g.y0 + (g.hi - midi) / (g.hi - g.lo) * (g.y1 - g.y0);
    }
    timeOfX(x) {
      const g = this.geom;
      return clamp((x - g.x0) / (g.x1 - g.x0), 0, 1) * g.dur;
    }
    midiOfY(y) {
      const g = this.geom;
      return g.hi - (y - g.y0) / (g.y1 - g.y0) * (g.hi - g.lo);
    }

    hitNote(x, y) {
      const st = this.app.state;
      if (!st.vocal || !st.vocal.notes) return null;
      const g = this.geom;
      let best = null, bd = 1e9;
      for (const n of st.vocal.notes) {
        const nx0 = this.xOf(n.t0), nx1 = this.xOf(n.t1);
        const eff = Number.isFinite(n.medMidiEff) ? n.medMidiEff : n.medMidi;
        const ny0 = this.yOf(eff + 0.45), ny1 = this.yOf(eff - 0.45);
        if (x >= nx0 - 2 && x <= nx1 + 2 && y >= ny0 - 2 && y <= ny1 + 2) {
          const d = Math.abs((nx0 + nx1) / 2 - x);
          if (d < bd) { bd = d; best = n; }
        }
      }
      return best;
    }

    _pt(e) {
      const r = this.canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    _down(e) {
      const st = this.app.state;
      if (!st.vocal || !st.vocal.detected) return;
      this.app.ensureAudio();
      const p = this._pt(e);
      if (this.drawMode) {
        e.preventDefault();
        this.drawing = true;
        try { this.canvas.setPointerCapture(e.pointerId); } catch (err) {}
        const t = this.timeOfX(p.x), m = this.midiOfY(p.y);
        this.stroke = [{ t, midi: m, x: p.x, y: p.y }];
        this.draw();
      } else {
        // 클릭 = 재생 위치 이동
        const t = this.timeOfX(p.x);
        this.app.seek(t);
      }
    }
    _move(e) {
      if (!this.drawing || !this.stroke) return;
      e.preventDefault();
      const p = this._pt(e);
      const last = this.stroke[this.stroke.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.2) return;
      this.stroke.push({ t: this.timeOfX(p.x), midi: this.midiOfY(p.y), x: p.x, y: p.y });
      this.draw();
    }
    _up(e) {
      if (!this.drawing) return;
      this.drawing = false;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      const s = this.stroke;
      this.stroke = null;
      if (s && s.length >= 2) {
        const span = s[s.length - 1].t - s[0].t;
        if (span > 0.04) {
          this.app.applyDrawnStroke(s.map(pt => ({ t: pt.t, midi: pt.midi })));
          return;
        }
      }
      this.draw();
    }
    _dbl(e) {
      const st = this.app.state;
      if (!st.vocal || !st.vocal.detected || this.drawMode) return;
      const p = this._pt(e);
      const n = this.hitNote(p.x, p.y);
      if (n) this.app.resetNote(n);
    }

    /* ---------- draw ---------- */
    draw() {
      if (this.view.hidden) return;
      const g = this._computeGeom();
      this.geom = g;
      const ctx = this.ctx, st = this.app.state, v = st.vocal;
      const W = this.w, H = this.h, dpr = this.dpr || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const hasVocal = !!(v && v.detected);
      this.emptyEl.hidden = hasVocal || !!(st.vocalBase);
      this.badge.hidden = !hasVocal;

      // background
      ctx.fillStyle = '#0a151d';
      ctx.fillRect(0, 0, W, H);
      const pcs = D.scalePcs(st.key.root, st.key.mode);
      const rowH = (g.y1 - g.y0) / (g.hi - g.lo);

      // semitone rows
      for (let m = Math.ceil(g.lo); m <= Math.floor(g.hi); m++) {
        const yTop = this.yOf(m + 0.5), yBot = this.yOf(m - 0.5);
        if (pcs.includes(D.pc(m))) {
          ctx.fillStyle = 'rgba(44,92,146,0.30)';
          ctx.fillRect(g.x0, yTop, g.x1 - g.x0, yBot - yTop);
        } else {
          ctx.fillStyle = 'rgba(8,18,26,0.55)';
          ctx.fillRect(g.x0, yTop, g.x1 - g.x0, yBot - yTop);
        }
        ctx.strokeStyle = 'rgba(150,205,225,0.055)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(g.x0, Math.round(yBot) + 0.5); ctx.lineTo(g.x1, Math.round(yBot) + 0.5); ctx.stroke();
      }
      // gutter labels
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      for (let m = Math.ceil(g.lo); m <= Math.floor(g.hi); m++) {
        if (rowH < 11) break;
        const isC = D.pc(m) === 0;
        const inK = pcs.includes(D.pc(m));
        if (!inK && !isC && rowH < 18) continue;
        ctx.font = (isC ? '800 ' : '600 ') + (rowH < 16 ? 8.5 : 9.5) + 'px -apple-system, "Apple SD Gothic Neo", sans-serif';
        ctx.fillStyle = isC ? 'rgba(190,235,240,0.8)' : (inK ? 'rgba(130,180,200,0.62)' : 'rgba(110,140,155,0.4)');
        ctx.fillText(D.noteName(m), g.x0 - 5, this.yOf(m) + 0.5);
      }
      // gutter separator
      ctx.strokeStyle = 'rgba(130,190,210,0.16)';
      ctx.beginPath(); ctx.moveTo(g.x0 + 0.5, 0); ctx.lineTo(g.x0 + 0.5, H); ctx.stroke();

      // beat grid
      const beat = 60 / (st.bpm || 100);
      const beatPx = (g.x1 - g.x0) * beat / g.dur;
      if (beatPx > 4) {
        const step = beatPx < 10 ? 4 : 1;        // 아주 좁으면 마디선만
        let bi = 0;
        for (let t = 0; t <= g.dur + 1e-6; t += beat * step, bi++) {
          const x = Math.round(this.xOf(t)) + 0.5;
          const beatIdx = Math.round(t / beat);
          const isBar = beatIdx % 4 === 0;
          ctx.strokeStyle = isBar ? 'rgba(96,206,236,0.42)' : 'rgba(76,164,192,0.22)';
          ctx.lineWidth = isBar ? 1.2 : 1;
          ctx.beginPath(); ctx.moveTo(x, g.y0); ctx.lineTo(x, g.y1); ctx.stroke();
        }
        // 16분음표 서브 그리드
        if (beatPx >= 26) {
          ctx.strokeStyle = 'rgba(70,150,180,0.085)';
          ctx.lineWidth = 1;
          for (let t = 0; t <= g.dur; t += beat / 4) {
            const x = Math.round(this.xOf(t)) + 0.5;
            ctx.beginPath(); ctx.moveTo(x, g.y0); ctx.lineTo(x, g.y1); ctx.stroke();
          }
        }
        // bar numbers (ruler-like tiny)
        ctx.textAlign = 'left';
        ctx.font = '600 8.5px -apple-system, "Apple SD Gothic Neo", sans-serif';
        ctx.fillStyle = 'rgba(120,190,210,0.5)';
        for (let b = 0; b * 4 * beat <= g.dur; b++) {
          const x = this.xOf(b * 4 * beat) + 3;
          ctx.fillText(String(b + 1), x, g.y0 + 8);
        }
      }

      // waveform silhouette (base vocal)
      const peaks = st.peaks && st.peaks.vocalBase;
      if (peaks && peaks.length) {
        const yc = (g.y0 + g.y1) / 2;
        const half = (g.y1 - g.y0) * 0.46;
        const n = peaks.length;
        ctx.beginPath();
        const px0 = Math.floor(g.x0), px1 = Math.ceil(g.x1);
        for (let x = px0; x <= px1; x++) {
          const t = this.timeOfX(x);
          const bi = clamp(Math.floor(t / g.dur * n), 0, n - 1);
          const bi2 = clamp(Math.floor(this.timeOfX(x + 1) / g.dur * n), 0, n - 1);
          let pk = 0;
          for (let k = bi; k <= bi2; k++) if (peaks[k] > pk) pk = peaks[k];
          const amp = Math.pow(pk, 0.75) * half;
          const y = yc - amp;
          if (x === px0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        for (let x = px1; x >= px0; x--) {
          const t = this.timeOfX(x);
          const bi = clamp(Math.floor(t / g.dur * n), 0, n - 1);
          const bi2 = clamp(Math.floor(this.timeOfX(x + 1) / g.dur * n), 0, n - 1);
          let pk = 0;
          for (let k = bi; k <= bi2; k++) if (peaks[k] > pk) pk = peaks[k];
          const amp = Math.pow(pk, 0.75) * half;
          ctx.lineTo(x, yc + amp);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(140,180,200,0.115)';
        ctx.fill();
        // top outline
        ctx.beginPath();
        for (let x = px0; x <= px1; x++) {
          const t = this.timeOfX(x);
          const bi = clamp(Math.floor(t / g.dur * n), 0, n - 1);
          const bi2 = clamp(Math.floor(this.timeOfX(x + 1) / g.dur * n), 0, n - 1);
          let pk = 0;
          for (let k = bi; k <= bi2; k++) if (peaks[k] > pk) pk = peaks[k];
          const y = yc - Math.pow(pk, 0.75) * half;
          if (x === px0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = 'rgba(170,200,215,0.22)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // note boxes
      if (hasVocal && v.notes) {
        for (const note of v.notes) {
          const nx0 = this.xOf(note.t0), nx1 = this.xOf(note.t1);
          const eff = Number.isFinite(note.medMidiEff) ? note.medMidiEff : note.medMidi;
          const ny0 = this.yOf(eff + 0.42), ny1 = this.yOf(eff - 0.42);
          const bw = Math.max(2, nx1 - nx0), bh = Math.max(4, ny1 - ny0);
          const rad = Math.min(4, bw / 2.5, bh / 2.5);
          const col = note.kind === 'blue' ? { f: 'rgba(44,104,192,0.55)', s: '#5aa7ff', b: 'rgba(16,50,120,0.55)' }
            : note.kind === 'red' ? { f: 'rgba(150,34,46,0.60)', s: '#ff5a6a', b: 'rgba(86,12,22,0.55)' }
              : { f: 'rgba(245,184,61,0.10)', s: '#f5b83d', b: 'rgba(245,184,61,0.10)' };
          this._rr(ctx, nx0, ny0, bw, bh, rad);
          ctx.fillStyle = col.f; ctx.fill();
          // 몸통 (진한 부분)
          const len = note.f1 - note.f0;
          const headN = Math.min(Math.round(len * 0.16), Math.max(1, Math.round(0.09 / (v.hopSec || 0.01))));
          const tailN = Math.min(Math.round(len * 0.16), Math.max(1, Math.round(0.11 / (v.hopSec || 0.01))));
          const bt0 = note.t0 + headN * (v.hopSec || 0.01), bt1 = note.t1 - tailN * (v.hopSec || 0.01);
          const bx0 = this.xOf(bt0), bx1 = this.xOf(bt1);
          if (bx1 - bx0 > 2) {
            this._rr(ctx, bx0, ny0 + 1.5, bx1 - bx0, bh - 3, Math.min(2, (bx1 - bx0) / 3));
            ctx.fillStyle = col.b; ctx.fill();
          }
          this._rr(ctx, nx0, ny0, bw, bh, rad);
          ctx.strokeStyle = col.s; ctx.lineWidth = note.kind === 'yellow' ? 1.7 : 1.4;
          ctx.stroke();
          // note label
          if (bw > 22 && bh > 12) {
            const nm = D.noteName(Number.isFinite(note.midiEff) ? note.midiEff : note.midi);
            ctx.font = '800 ' + (bh < 17 ? 8.5 : 9.5) + 'px -apple-system, "Apple SD Gothic Neo", sans-serif';
            ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
            const tw = ctx.measureText(nm).width;
            if (tw + 6 < bw) {
              ctx.fillStyle = note.kind === 'yellow' ? 'rgba(255,225,160,0.95)' : 'rgba(235,246,255,0.95)';
              ctx.fillText(nm, nx0 + 3, ny1 - 3);
            }
            if (Math.abs(note.cents) > 8 && bw > 52) {
              ctx.fillStyle = note.kind === 'red' ? 'rgba(255,160,170,0.75)' : 'rgba(200,225,240,0.6)';
              ctx.font = '600 8px -apple-system, "Apple SD Gothic Neo", sans-serif';
              ctx.textAlign = 'right';
              const cs = (note.cents > 0 ? '+' : '') + Math.round(note.cents) + 'c';
              ctx.fillText(cs, nx1 - 3, ny1 - 3);
            }
          }
        }
      }

      // pitch curve (effective)
      if (hasVocal && v.midi) {
        const nf = v.midi.length;
        const hop = v.hopSec || 0.01;
        const stepPx = 1;
        ctx.save();
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(238,247,255,0.96)';
        ctx.lineWidth = 1.9;
        ctx.shadowColor = 'rgba(110,200,255,0.65)'; ctx.shadowBlur = 7;
        ctx.beginPath();
        let pen = false;
        const perFrame = Math.max(1, Math.round((g.x1 - g.x0) / g.dur * hop / 2));
        for (let i = 0; i < nf; i += perFrame) {
          let val = v.midi[i];
          if (v.targets && Number.isFinite(v.targets[i])) val = v.targets[i];
          if (!Number.isFinite(val)) { pen = false; continue; }
          const x = this.xOf((i + 0.5) * hop), y = this.yOf(val);
          if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      }

      // live drawing stroke
      if (this.drawing && this.stroke && this.stroke.length) {
        ctx.save();
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.strokeStyle = '#3ee8c4';
        ctx.lineWidth = 2.6;
        ctx.shadowColor = 'rgba(62,232,196,0.9)'; ctx.shadowBlur = 12;
        ctx.beginPath();
        this.stroke.forEach((pt, i) => { if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
        ctx.stroke();
        ctx.restore();
      }
      this.updatePlayhead();
    }

    _rr(ctx, x, y, w, h, r) {
      r = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
  }

  global.ENP_Pitch = PitchEditor;
})(window);
