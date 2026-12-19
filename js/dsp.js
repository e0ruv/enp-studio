/* ============================================================
   ENP STUDIO · dsp.js
   FFT · YIN 피치 감지 · 키(음계) 분석 · 노트 분리 · AI 튠 ·
   PSOLA 피치 시프트 · 화음(+3도) · 3초 보컬 분석 · WAV 인코딩
   ============================================================ */
(function (global) {
  'use strict';

  const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const MODES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  const MAJ_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MIN_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const pc = (m) => ((Math.round(m) % 12) + 12) % 12;

  function noteName(midi) {
    const m = Math.round(midi);
    return SHARP[pc(m)] + (Math.floor(m / 12) - 1);
  }
  function keyLabel(root, mode) {
    const majorRoot = mode === 'major' ? root : (root + 3) % 12;
    const minorRoot = (majorRoot + 9) % 12;
    return SHARP[majorRoot] + ' 메이저 (' + SHARP[minorRoot] + ' 마이너 와 같은 음계)';
  }
  function keyShort(root, mode) {
    return SHARP[root] + ' ' + (mode === 'major' ? 'Major' : 'Minor');
  }

  /* ---------------------------------------------------------- FFT */
  function fft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (2 * Math.PI / len) * (inverse ? 1 : -1);
      const wr = Math.cos(ang), wi = Math.sin(ang);
      const half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < half; j++) {
          const a = i + j, b = a + half;
          const vr = re[b] * cr - im[b] * ci;
          const vi = re[b] * ci + im[b] * cr;
          const ur = re[a], ui = im[a];
          re[a] = ur + vr; im[a] = ui + vi;
          re[b] = ur - vr; im[b] = ui - vi;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = ncr;
        }
      }
    }
    if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  /* ---------------------------------------------------------- YIN */
  // returns { f0: Float32Array (Hz, 0 = unvoiced), conf: Float32Array, hop, sr, midi: Float32Array (NaN = unvoiced) }
  function yinTrack(input, sr, opts) {
    opts = opts || {};
    const hop = opts.hop || Math.round(sr * 0.01);
    const W = opts.win || 768;
    const fmin = opts.fmin || 78;
    const fmax = opts.fmax || 1100;
    const tmax = Math.floor(sr / fmin);
    const tmin = Math.max(8, Math.floor(sr / fmax));
    const L = W + tmax;
    let N = 1; while (N < L) N <<= 1;
    const nFrames = Math.floor(input.length / hop);
    const f0 = new Float32Array(nFrames);
    const conf = new Float32Array(nFrames);
    const midi = new Float32Array(nFrames).fill(NaN);
    const aRe = new Float32Array(N), aIm = new Float32Array(N);
    const bRe = new Float32Array(N), bIm = new Float32Array(N);
    const cRe = new Float32Array(N), cIm = new Float32Array(N);
    const r = new Float32Array(tmax + 1);
    const d = new Float32Array(tmax + 1);
    const cmnd = new Float32Array(tmax + 1);
    const pref = new Float64Array(L + 1);
    const THRESH = 0.18, VOICE_MAX = 0.45, RMS_GATE = 0.0035;

    for (let i = 0; i < nFrames; i++) {
      const s = i * hop;
      if (s + L > input.length) break;
      // energy gate
      let e0 = 0;
      for (let j = 0; j < W; j++) { const v = input[s + j]; e0 += v * v; }
      if (Math.sqrt(e0 / W) < RMS_GATE) continue;
      aRe.fill(0); aIm.fill(0); bRe.fill(0); bIm.fill(0);
      for (let j = 0; j < W; j++) aRe[j] = input[s + j];
      for (let j = 0; j < L; j++) bRe[j] = input[s + j];
      fft(aRe, aIm, false);
      fft(bRe, bIm, false);
      for (let k = 0; k < N; k++) {
        cRe[k] = aRe[k] * bRe[k] + aIm[k] * bIm[k];
        cIm[k] = aRe[k] * bIm[k] - aIm[k] * bRe[k];
      }
      fft(cRe, cIm, true);
      for (let t = 0; t <= tmax; t++) r[t] = cRe[t];
      pref[0] = 0;
      for (let j = 0; j < L; j++) { const v = input[s + j]; pref[j + 1] = pref[j] + v * v; }
      const r0 = pref[W];
      d[0] = 0;
      for (let t = 1; t <= tmax; t++) {
        const tail = pref[W + t] - pref[t];
        d[t] = r0 + tail - 2 * r[t];
      }
      let cs = 0;
      cmnd[0] = 1;
      for (let t = 1; t <= tmax; t++) {
        cs += d[t];
        cmnd[t] = cs > 1e-12 ? d[t] * t / cs : 1;
      }
      let best = -1;
      for (let t = tmin; t <= tmax; t++) {
        if (cmnd[t] < THRESH) {
          while (t + 1 <= tmax && cmnd[t + 1] < cmnd[t]) t++;
          best = t; break;
        }
      }
      if (best < 0) {
        let mv = 1e9;
        for (let t = tmin; t <= tmax; t++) if (cmnd[t] < mv) { mv = cmnd[t]; best = t; }
      }
      if (best < 0 || cmnd[best] > VOICE_MAX) continue;
      let off = 0;
      if (best > 0 && best < tmax) {
        const a = cmnd[best - 1], b = cmnd[best], c = cmnd[best + 1];
        const den = a - 2 * b + c;
        if (Math.abs(den) > 1e-12) off = clamp(0.5 * (a - c) / den, -0.5, 0.5);
      }
      const period = best + off;
      f0[i] = sr / period;
      conf[i] = clamp(1 - cmnd[best], 0, 1);
      midi[i] = 69 + 12 * Math.log2(f0[i] / 440);
    }
    return { f0, conf, midi, hop, sr };
  }

  /* ---------------------------------------------------------- KEY */
  function correlate(a, b) {
    let sa = 0, sb = 0; const n = a.length;
    for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
    const ma = sa / n, mb = sb / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      const x = a[i] - ma, y = b[i] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    return (da > 1e-12 && db > 1e-12) ? num / Math.sqrt(da * db) : 0;
  }
  function detectKeyFromHist(hist) {
    let best = { root: 0, mode: 'major', corr: -9 };
    for (let r = 0; r < 12; r++) {
      for (const mode of ['major', 'minor']) {
        const prof = mode === 'major' ? MAJ_PROFILE : MIN_PROFILE;
        const rolled = new Array(12);
        for (let k = 0; k < 12; k++) rolled[k] = prof[(k - r + 12) % 12];
        const c = correlate(Array.from(hist), rolled);
        if (c > best.corr) best = { root: r, mode, corr: c };
      }
    }
    return best;
  }
  function chromaFromBuffer(buffer) {
    const sr = buffer.sampleRate;
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const N = 4096, hopN = 4096;
    const re = new Float32Array(N), im = new Float32Array(N);
    const hist = new Float64Array(12);
    const b0 = Math.max(1, Math.floor(82 * N / sr)), b1 = Math.min(N / 2 - 1, Math.ceil(2000 * N / sr));
    for (let s = 0; s + N <= ch0.length; s += hopN) {
      for (let k = 0; k < N; k++) {
        const v = 0.5 * (ch0[s + k] + (ch1 ? ch1[s + k] : ch0[s + k]));
        re[k] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * k / N)); im[k] = 0;
      }
      fft(re, im, false);
      for (let b = b0; b <= b1; b++) {
        const f = b * sr / N;
        const mag = Math.hypot(re[b], im[b]);
        const m = 69 + 12 * Math.log2(f / 440);
        const p = ((Math.round(m) % 12) + 12) % 12;
        hist[p] += mag * mag;
      }
    }
    return hist;
  }
  // 반주 + 보컬 히스토그램 합쳐서 키 감지. source: 'mr' | 'vocal'
  function detectKey(mrBuffer, midiFrames, conf, hopSec) {
    let hist = new Float64Array(12), source = 'vocal';
    let mrOK = false;
    if (mrBuffer) {
      const h = chromaFromBuffer(mrBuffer);
      let sum = 0; for (let i = 0; i < 12; i++) sum += h[i];
      if (sum > 0) {
        const k = detectKeyFromHist(h);
        if (k.corr > 0.45) {
          // 반주는 보조(0.3) — 보컬 멜로디(0.7)와 합쳐서 판단
          for (let i = 0; i < 12; i++) hist[i] += 0.3 * h[i] / sum;
          source = 'mr'; mrOK = true;
        }
      }
    }
    if (midiFrames) {
      const vh = new Float64Array(12);
      for (let i = 0; i < midiFrames.length; i++) {
        if (Number.isFinite(midiFrames[i]) && conf[i] > 0.5) vh[pc(midiFrames[i])] += 1;
      }
      let sum = 0; for (let i = 0; i < 12; i++) sum += vh[i];
      if (sum > 0) {
        const w = mrOK ? 0.7 : 1.0;
        for (let i = 0; i < 12; i++) hist[i] += w * vh[i] / sum;
      }
    }
    const k = detectKeyFromHist(hist);
    return { root: k.root, mode: k.mode, corr: k.corr, source };
  }

  function scalePcs(root, mode) {
    return MODES[mode].map(x => (x + root) % 12);
  }
  function inScale(midi, root, mode) {
    return scalePcs(root, mode).includes(pc(midi));
  }
  function snapToScale(midi, root, mode) {
    const pcs = scalePcs(root, mode);
    const lo = Math.floor(midi) - 3, hi = Math.ceil(midi) + 3;
    let best = null, bd = 1e9;
    for (let m = lo; m <= hi; m++) {
      if (!pcs.includes(pc(m))) continue;
      const dd = Math.abs(m - midi);
      if (dd < bd - 1e-9 || (Math.abs(dd - bd) < 1e-9 && m < best)) { bd = dd; best = m; }
    }
    return best;
  }
  function median(arr) {
    if (!arr.length) return NaN;
    const a = Array.from(arr).filter(Number.isFinite).sort((x, y) => x - y);
    if (!a.length) return NaN;
    const mid = a.length >> 1;
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }

  /* ---------------------------------------------------------- NOTES */
  // f0/midi/conf per frame (hopSec = hop/sr). Returns notes with frame ranges.
  function buildNotes(tr, root, mode) {
    const midi = tr.midi, conf = tr.conf;
    const hopSec = tr.hop / tr.sr;
    const nf = midi.length;
    const voiced = (i) => Number.isFinite(midi[i]) && conf[i] > 0.55;
    const notes = [];
    let i = 0;
    while (i < nf) {
      if (!voiced(i)) { i++; continue; }
      let j = i;
      const recent = [midi[i]];
      while (j + 1 < nf && voiced(j + 1)) {
        const med = median(recent.slice(-14));
        if (Math.abs(midi[j + 1] - med) < 0.75) { j++; recent.push(midi[j]); } else break;
      }
      const dur = (j + 1 - i) * hopSec;
      if (dur >= 0.075) {
        const seg = midi.slice(i, j + 1);
        const med = median(seg);
        const m = Math.round(med);
        const short = dur < 0.2;
        const keyed = scalePcs(root, mode).includes(pc(m));
        notes.push({
          id: notes.length,
          f0: i, f1: j + 1,
          t0: i * hopSec, t1: (j + 1) * hopSec,
          midi: m, medMidi: med,
          cents: (med - m) * 100,
          inKey: keyed,
          locked: short,            // 짧은 예외 음 = 직접 고정(노랑)
          kind: short ? 'yellow' : (keyed ? 'blue' : 'red'),
          tuned: false
        });
      }
      i = j + 1;
    }
    return notes;
  }

  // 노트 kind 재계산: locked→yellow, 스케일 안→blue, 밖→red
  function refreshNoteKinds(notes, tr, targets, root, mode) {
    const pcs = scalePcs(root, mode);
    for (const note of notes) {
      if (note.locked) { note.kind = 'yellow'; continue; }
      let seg = [];
      for (let k = note.f0; k < note.f1; k++) {
        const v = (targets && Number.isFinite(targets[k])) ? targets[k] : tr.midi[k];
        if (Number.isFinite(v)) seg.push(v);
      }
      const med = median(seg);
      const m = Math.round(med);
      note.medMidiEff = med;
      note.midiEff = m;
      note.kind = pcs.includes(pc(m)) ? 'blue' : 'red';
      note.tuned = false;
      if (targets) for (let k = note.f0; k < note.f1; k++) if (Number.isFinite(targets[k])) { note.tuned = true; break; }
    }
    return notes;
  }

  const STRENGTH = { weak: 0.55, medium: 0.85, strong: 1.0 };
  const STRENGTH_LABEL = { weak: '약함', medium: '보통', strong: '강함' };

  // AI 튠: 노트별 머리/몸통/꼬리를 나눠 몸통만 스케일 정음으로 붙임. targets(Float32Array, NaN=없음) 반환.
  function computeTuneTargets(tr, notes, prevTargets, opts) {
    const { root, mode, strengthKey, keepOutside } = opts;
    const strength = STRENGTH[strengthKey] || 0.85;
    const nf = tr.midi.length;
    const targets = prevTargets ? new Float32Array(prevTargets) : new Float32Array(nf).fill(NaN);
    const hopSec = tr.hop / tr.sr;
    const pcs = scalePcs(root, mode);
    const eff = new Float32Array(nf);
    for (let i = 0; i < nf; i++) eff[i] = (Number.isFinite(targets[i])) ? targets[i] : tr.midi[i];

    const outNotes = notes.map(n => Object.assign({}, n));
    const stats = { total: outNotes.length, tuned: 0, already: 0, kept: 0, locked: 0, exception: 0, lockedManual: 0, centsBefore: [], centsAfter: [] };

    for (const note of outNotes) {
      if (note.locked) {
        stats.locked++;
        if (note.manual) stats.lockedManual++; else stats.exception++;
        note.kind = 'yellow'; continue;
      }
      const seg = [];
      for (let k = note.f0; k < note.f1; k++) if (Number.isFinite(eff[k])) seg.push(eff[k]);
      if (!seg.length) continue;
      const med = median(seg);
      const keyed = pcs.includes(pc(med));
      const target = snapToScale(med, root, mode);
      const devCents = (med - target) * 100;
      const dur = note.t1 - note.t0;

      if (!keyed && keepOutside && dur >= 0.22) {
        // 곡에 실제로 나오는 스케일 밖 음 → 그대로 둠 (빨간 박스 유지)
        stats.kept++;
        stats.centsBefore.push(devCents);
        stats.centsAfter.push(devCents);
        continue;
      }
      if (keyed && Math.abs(devCents) <= 8) {
        stats.already++;
        stats.centsBefore.push(devCents);
        stats.centsAfter.push(devCents);
        continue;
      }
      // 머리 / 몸통 / 꼬리
      const len = note.f1 - note.f0;
      const headN = Math.min(Math.round(len * 0.16), Math.max(1, Math.round(0.09 / hopSec)));
      const tailN = Math.min(Math.round(len * 0.16), Math.max(1, Math.round(0.11 / hopSec)));
      const shift = target - med;
      for (let k = note.f0; k < note.f1; k++) {
        if (!Number.isFinite(tr.midi[k])) continue;
        const base = eff[k];
        let w;
        const rHead = k - note.f0, rTail = (note.f1 - 1) - k;
        if (rHead < headN) {
          const p = (rHead + 1) / (headN + 1);
          w = strength * (0.15 + 0.85 * p * p * (3 - 2 * p));   // 머리: 자연스럽게 붙임
        } else if (rTail < tailN) {
          const p = (rTail + 1) / (tailN + 1);
          w = strength * (0.15 + 0.85 * p * p * (3 - 2 * p));   // 꼬리: 꺾는 흐름은 남김
        } else {
          w = strength;                                          // 몸통: 스케일 정음으로
        }
        targets[k] = base + shift * w;
      }
      stats.tuned++;
      stats.centsBefore.push(devCents);
      // after
      const afterSeg = [];
      for (let k = note.f0; k < note.f1; k++) {
        const v = Number.isFinite(targets[k]) ? targets[k] : tr.midi[k];
        if (Number.isFinite(v)) afterSeg.push(v);
      }
      stats.centsAfter.push((median(afterSeg) - target) * 100);
    }

    refreshNoteKinds(outNotes, tr, targets, root, mode);
    const avg = (a) => a.length ? a.reduce((x, y) => x + Math.abs(y), 0) / a.length : 0;
    stats.avgBefore = avg(stats.centsBefore);
    stats.avgAfter = avg(stats.centsAfter);
    return { targets, notes: outNotes, stats };
  }

  /* ---------------------------------------------------------- PSOLA */
  // 프레임별 ratio(피치 배율)로 x 를 피치 시프트 (길이 유지, 포먼트 유지)
  function psolaRegion(x, out, sr, f0, ratio, hop, s0, s1, fStart, fEnd) {
    const n = x.length;
    const fr = (t) => clamp(Math.floor(t / hop), fStart, fEnd - 1);
    // 입력 마크(피치 주기 + 국소 피크 보정)
    const inMarks = [];
    let t = s0, guard = 0;
    while (t < s1 + sr / 60 && guard++ < 40000) {
      const f = f0[fr(t)] || f0[fStart];
      if (!(f > 0)) break;
      const P = sr / f;
      let best = Math.round(t), bestV = -1;
      const a = Math.max(0, Math.round(t - 0.25 * P)), b = Math.min(n - 1, Math.round(t + 0.25 * P));
      for (let k = a; k <= b; k++) { const v = Math.abs(x[k]); if (v > bestV) { bestV = v; best = k; } }
      if (inMarks.length && best <= inMarks[inMarks.length - 1]) best = inMarks[inMarks.length - 1] + Math.max(8, Math.round(0.5 * P));
      inMarks.push(best);
      t = best + P;
    }
    if (!inMarks.length) return;
    let mi = 0, t_o = s0, g2 = 0;
    while (t_o < s1 && g2++ < 200000) {
      while (mi + 1 < inMarks.length && Math.abs(inMarks[mi + 1] - t_o) <= Math.abs(inMarks[mi] - t_o)) mi++;
      const ts = inMarks[mi];
      const f = f0[fr(ts)] || f0[fStart];
      if (!(f > 0)) { t_o += sr / 200; continue; }
      const P = sr / f;
      let r = ratio[fr(ts)];
      if (!(r > 0) || !isFinite(r)) r = 1;
      r = clamp(r, 0.5, 2.0);
      const Po = P / r;
      const i0 = Math.max(0, Math.round(ts - P)), i1 = Math.min(n - 1, Math.round(ts + P));
      const to = Math.round(t_o);
      const g = 1 / r;
      for (let k = i0; k <= i1; k++) {
        const d = k - ts;
        if (Math.abs(d) >= P) continue;
        const w = 0.5 * (1 + Math.cos(Math.PI * d / P));
        const o = to + (k - Math.round(ts));
        if (o >= 0 && o < n) out[o] += x[k] * w * g;
      }
      t_o += Math.max(Po, sr / 2000);
      if (Po < 1) break;
    }
  }

  function psolaChannel(x, sr, f0, ratio, hop) {
    const n = x.length, nf = f0.length;
    const out = new Float32Array(x);
    const tmp = new Float32Array(n);
    let i = 0;
    while (i < nf) {
      if (!(f0[i] > 0)) { i++; continue; }
      let j = i; while (j < nf && f0[j] > 0) j++;
      const s0 = i * hop, s1 = Math.min(n, j * hop);
      if (s1 - s0 > 400) {
        tmp.fill(0, s0, s1);
        psolaRegion(x, tmp, sr, f0, ratio, hop, s0, s1, i, j);
        const fade = Math.min(220, Math.floor((s1 - s0) / 4));
        for (let k = s0; k < s1; k++) {
          let w = 1;
          if (k - s0 < fade) w = (k - s0) / fade;
          else if (s1 - 1 - k < fade) w = (s1 - 1 - k) / fade;
          out[k] = x[k] * (1 - w) + tmp[k] * w;
        }
      }
      i = j;
    }
    return out;
  }

  // 채널들(Array<Float32Array>) + 원본 f0 + targets → 보정된 채널들 + 보정 f0
  function applyPitchCurve(channels, sr, f0, origMidi, targets, hop) {
    const nf = f0.length;
    const ratio = new Float32Array(nf).fill(1);
    const outF0 = new Float32Array(nf);
    for (let i = 0; i < nf; i++) {
      outF0[i] = f0[i];
      if (f0[i] > 0 && targets && Number.isFinite(targets[i]) && Number.isFinite(origMidi[i])) {
        const r = Math.pow(2, (targets[i] - origMidi[i]) / 12);
        if (Math.abs(r - 1) > 1e-4) { ratio[i] = r; outF0[i] = f0[i] * r; }
      }
    }
    // ratio 스무딩(3프레임) — 급격한 프레임 점프 완화
    const sm = new Float32Array(nf);
    for (let i = 0; i < nf; i++) {
      sm[i] = (ratio[Math.max(0, i - 1)] + ratio[i] * 2 + ratio[Math.min(nf - 1, i + 1)]) / 4;
    }
    const out = channels.map(ch => psolaChannel(ch, sr, f0, sm, hop));
    return { channels: out, f0: outF0 };
  }

  /* ---------------------------------------------------------- HARMONY */
  // 스케일 기준 위 3도(다음 두 번째 음계음) midi
  function harmonyThird(midiVal, root, mode) {
    const steps = MODES[mode];
    const snapped = snapToScale(midiVal, root, mode);
    const off = ((Math.round(snapped - root) % 12) + 12) % 12;
    let idx = steps.indexOf(((off % 12) + 12) % 12);
    if (idx < 0) idx = 0;
    const targetOff = steps[(idx + 2) % 7];
    let interval = ((targetOff - steps[idx]) % 12 + 12) % 12;
    if (interval === 0) interval = 12;
    return snapped + interval;
  }
  function harmonize(channels, curF0, effMidi, root, mode, hop, sr) {
    const nf = curF0.length;
    const ratio = new Float32Array(nf).fill(1);
    const outF0 = new Float32Array(nf);
    for (let i = 0; i < nf; i++) {
      outF0[i] = curF0[i];
      if (curF0[i] > 0 && Number.isFinite(effMidi[i])) {
        const third = harmonyThird(effMidi[i], root, mode);
        const interval = third - effMidi[i];
        const r = Math.pow(2, interval / 12);
        ratio[i] = r; outF0[i] = curF0[i] * r;
      }
    }
    const sm = new Float32Array(nf);
    for (let i = 0; i < nf; i++) sm[i] = (ratio[Math.max(0, i - 1)] + ratio[i] * 2 + ratio[Math.min(nf - 1, i + 1)]) / 4;
    const out = channels.map(ch => psolaChannel(ch, sr, curF0, sm, hop));
    return { channels: out, f0: outF0 };
  }

  /* ---------------------------------------------------------- MIX ANALYSIS (3초) */
  function findLoudestStart(buffer, winSec) {
    const sr = buffer.sampleRate, ch0 = buffer.getChannelData(0);
    const win = Math.floor(winSec * sr), hop = Math.floor(0.1 * sr);
    const n = ch0.length;
    if (n <= win) return 0;
    const pref = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) pref[i + 1] = pref[i] + ch0[i] * ch0[i];
    let best = 0, bv = -1;
    for (let s = 0; s + win <= n; s += hop) {
      const e = pref[s + win] - pref[s];
      if (e > bv) { bv = e; best = s; }
    }
    return best / sr;
  }
  // 3초 창 스펙트럼/다이내믹 분석
  function analyzeVocalMix(buffer, startSec, winSec) {
    const sr = buffer.sampleRate;
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const win = Math.floor(winSec * sr);
    const s0 = Math.max(0, Math.min(ch0.length - win, Math.floor((startSec || 0) * sr)));
    const N = 4096, hopN = 2048;
    const re = new Float32Array(N), im = new Float32Array(N);
    const bands = { rumble: 0, low: 0, mud: 0, mid: 0, pres: 0, air: 0, sib: 0 };
    const ranges = {
      rumble: [28, 70], low: [80, 170], mud: [230, 480], mid: [750, 2000],
      pres: [2600, 5200], air: [7500, 14000], sib: [5600, 9500]
    };
    const acc = {}; for (const k in ranges) acc[k] = 0;
    let frames = 0, peak = 0, sq = 0, cnt = 0;
    const wave = [];
    for (let s = s0; s + N <= s0 + win && s + N <= ch0.length; s += hopN) {
      for (let k = 0; k < N; k++) {
        const v = 0.5 * (ch0[s + k] + (ch1 ? ch1[s + k] : ch0[s + k]));
        re[k] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * k / N)); im[k] = 0;
      }
      fft(re, im, false);
      for (const name in ranges) {
        const [f0, f1] = ranges[name];
        const b0 = Math.max(1, Math.floor(f0 * N / sr)), b1 = Math.min(N / 2 - 1, Math.ceil(f1 * N / sr));
        let e = 0;
        for (let b = b0; b <= b1; b++) { e += re[b] * re[b] + im[b] * im[b]; }
        acc[name] += e / Math.max(1, (b1 - b0 + 1)) / (N * N);
      }
      frames++;
    }
    for (let k = 0; k < win && s0 + k < ch0.length; k++) {
      const v = 0.5 * (ch0[s0 + k] + (ch1 ? ch1[s0 + k] : ch0[s0 + k]));
      const av = Math.abs(v); if (av > peak) peak = av;
      sq += v * v; cnt++;
    }
    // dial 안에 그릴 파형 샘플 (240점)
    const pts = 200;
    for (let i = 0; i < pts; i++) {
      const idx = s0 + Math.floor(i / pts * Math.min(win, ch0.length - s0));
      let pk = 0;
      const step = Math.floor(Math.min(win, ch0.length - s0) / pts) || 1;
      for (let k = 0; k < step; k++) { const v = Math.abs(ch0[idx + k] || 0); if (v > pk) pk = v; }
      wave.push(pk);
    }
    const rms = Math.sqrt(sq / Math.max(1, cnt));
    const db = (e) => 10 * Math.log10(e + 1e-12);
    const out = { bands: {}, rms, peak, crest: 20 * Math.log10((peak + 1e-9) / (rms + 1e-9)), wave, durationSec: win / sr, startSec: s0 / sr };
    for (const k in acc) out.bands[k] = Math.max(-120, db(acc[k] / Math.max(1, frames)));
    return out;
  }

  /* ---------------------------------------------------------- WAV / PEAKS */
  function encodeWav(channels, sr) {
    const numCh = 2;
    const len = channels[0].length;
    const L = channels[0], R = channels[1] || channels[0];
    const buf = new ArrayBuffer(44 + len * numCh * 2);
    const dv = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); dv.setUint32(4, 36 + len * numCh * 2, true); ws(8, 'WAVE'); ws(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, numCh, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * numCh * 2, true);
    dv.setUint16(32, numCh * 2, true); dv.setUint16(34, 16, true);
    ws(36, 'data'); dv.setUint32(40, len * numCh * 2, true);
    let off = 44;
    for (let i = 0; i < len; i++) {
      let l = Math.round(clamp(L[i], -1, 1) * 32767);
      let r = Math.round(clamp(R[i], -1, 1) * 32767);
      dv.setInt16(off, l, true); dv.setInt16(off + 2, r, true); off += 4;
    }
    return buf;
  }
  function computePeaks(buffer, buckets) {
    const ch0 = buffer.getChannelData(0);
    const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
    const n = ch0.length;
    const out = new Float32Array(buckets);
    for (let b = 0; b < buckets; b++) {
      const a = Math.floor(b * n / buckets), e = Math.floor((b + 1) * n / buckets);
      let pk = 0;
      const step = Math.max(1, Math.floor((e - a) / 32));
      for (let i = a; i < e; i += step) {
        let v = Math.abs(ch0[i]); if (ch1) { const v2 = Math.abs(ch1[i]); if (v2 > v) v = v2; }
        if (v > pk) pk = v;
      }
      out[b] = pk;
    }
    return out;
  }

  global.ENP_DSP = {
    SHARP, MODES, noteName, keyLabel, keyShort, clamp, pc,
    fft, yinTrack, detectKey, detectKeyFromHist, chromaFromBuffer,
    scalePcs, inScale, snapToScale, median,
    buildNotes, refreshNoteKinds, computeTuneTargets, STRENGTH, STRENGTH_LABEL,
    psolaChannel, applyPitchCurve, harmonyThird, harmonize,
    findLoudestStart, analyzeVocalMix, encodeWav, computePeaks
  };
})(window);
