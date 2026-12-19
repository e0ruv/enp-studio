#!/usr/bin/env python3
"""ENP STUDIO demo song generator — 8 bars, 100 BPM, A# major (G minor), ~19.2s.
Synthesizes a sung vocal (formant additive synth) and an MR (pad/bass/pluck/drums).
"""
import numpy as np, subprocess, os
from scipy.signal import iirpeak, butter, lfilter

FS = 44100
BPM = 100.0
BEAT = 60.0 / BPM
BARS = 8
BEATS = BARS * 4
DUR = BEATS * BEAT  # 19.2 s
N = int(round(DUR * FS))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(20261219)


def midi2hz(m):
    return 440.0 * 2 ** ((m - 69) / 12.0)


# ---------------------------------------------------------------- VOCAL
# (startBeat, durBeats, midi(pitch), vowel, flags)
# flags: v=vibrato, f=fall, s=short pickup(예외), out=out-of-key
NOTES = [
    (0.72, 0.24, 65.04, 'e', 's'),
    (1.00, 0.55, 65.31, 'a', ''),
    (1.55, 0.45, 61.95, 'o', ''),
    (2.00, 0.95, 65.22, 'a', ''),
    (3.00, 0.50, 67.02, 'e', ''),
    (3.50, 1.45, 68.82, 'a', 'v'),
    (5.00, 1.50, 70.06, 'o', 'v'),
    (6.55, 0.45, 69.00, 'e', ''),
    (7.00, 0.50, 66.98, 'e', ''),
    (7.50, 0.50, 64.90, 'a', 'f'),
    (8.00, 0.95, 62.28, 'o', ''),
    (8.95, 0.50, 65.00, 'a', ''),
    (9.50, 0.50, 71.35, 'e', 'out'),
    (10.00, 1.40, 71.88, 'a', 'v'),
    (11.55, 0.42, 70.04, 'e', ''),
    (12.00, 0.95, 69.26, 'a', ''),
    (13.00, 0.48, 67.00, 'e', ''),
    (13.50, 0.48, 68.97, 'e', ''),
    (14.00, 1.90, 69.90, 'o', 'v'),
    (16.00, 0.48, 65.05, 'a', ''),
    (16.50, 0.48, 67.00, 'e', ''),
    (17.00, 0.95, 70.24, 'a', ''),
    (18.00, 0.48, 69.00, 'e', ''),
    (18.50, 0.50, 63.65, 'e', 'out'),
    (19.00, 0.95, 66.78, 'o', ''),
    (20.00, 0.95, 65.02, 'a', ''),
    (21.00, 0.48, 62.00, 'e', ''),
    (21.50, 0.48, 65.03, 'e', ''),
    (22.00, 1.90, 66.92, 'a', 'v'),
    (24.00, 0.95, 63.30, 'o', ''),
    (25.00, 0.48, 65.00, 'e', ''),
    (25.50, 0.48, 67.00, 'e', ''),
    (26.00, 0.95, 69.95, 'a', ''),
    (27.00, 0.48, 69.00, 'e', ''),
    (27.50, 0.48, 67.00, 'e', ''),
    (28.00, 1.70, 64.75, 'a', 'f'),
]
FORMANTS = {'a': (800, 1200, 2600), 'e': (500, 1900, 2600), 'i': (300, 2300, 3000),
            'o': (500, 900, 2600), 'u': (350, 700, 2500)}


def formant(sig, vowel):
    F = FORMANTS[vowel]
    out = 0.10 * sig
    for f, g, q in zip(F, (1.0, 0.72, 0.38), (7.0, 10.0, 12.0)):
        b, a = iirpeak(f / (FS / 2), q)
        out += g * lfilter(b, a, sig)
    return out


def synth_vocal():
    buf = np.zeros(N, dtype=np.float64)
    prev_end_t, prev_end_pitch = -10.0, None
    for (b, d, m, v, fl) in NOTES:
        t0 = b * BEAT
        t1 = (b + d) * BEAT - 0.045
        if 's' in fl or t1 - t0 < 0.09:
            t1 = (b + d) * BEAT
        dur = t1 - t0
        n = int(dur * FS)
        u = np.arange(n) / FS
        # pitch contour
        if prev_end_pitch is not None and t0 - prev_end_t < 0.14:
            p0 = prev_end_pitch
        else:
            p0 = m - 0.65   # scoop into the note
        w = np.exp(-u / 0.022)
        p = m + (p0 - m) * w
        vib_phase = 0.0
        if 'v' in fl:
            dv = min(0.24, dur * 0.34)
            ramp = np.clip((u - dv) / 0.18, 0, 1)
            vib_phase = 2 * np.pi * 5.6 * u + 0.4
            vib = 0.30 * ramp * np.sin(vib_phase)
            p = p + vib
        if 'f' in fl:
            fp = np.clip((u - (dur - 0.17)) / 0.17, 0, 1)
            p = p - 1.55 * fp ** 1.7
        f = midi2hz(p)
        phase = 2 * np.pi * np.cumsum(f) / FS
        fmean = float(np.mean(f))
        sig = np.zeros(n)
        for k in range(1, 22):
            kf = k * fmean
            if kf > 6000:
                break
            ak = (1.0 / k ** 1.18) * np.exp(-(kf / 5200.0) ** 2)
            sig += ak * np.sin(k * phase + 0.3 * k)
        sig = formant(sig, v)
        # breath
        br = rng.standard_normal(n)
        bb, ba = butter(2, [900 / (FS / 2), 4500 / (FS / 2)], btype='band')
        sig += 0.05 * lfilter(bb, ba, br)
        # consonant burst at onset
        cb = int(0.022 * FS)
        if 's' not in fl:
            burst = rng.standard_normal(cb) * np.hanning(cb) * 0.16
            hb, ha = butter(2, [2200 / (FS / 2), 5200 / (FS / 2)], btype='band')
            sig[:cb] += lfilter(hb, ha, burst)
        # envelope
        env = np.ones(n)
        na = int(0.028 * FS); nr = int(0.05 * FS)
        env[:na] = 0.5 - 0.5 * np.cos(np.pi * np.arange(na) / na)
        env[-nr:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(nr) / nr)
        env *= 0.82 + 0.18 * np.exp(-u / 0.5)
        if 'v' in fl:
            env *= 1.0 + 0.05 * np.sin(vib_phase)
        sig *= env
        rms = np.sqrt(np.mean(sig ** 2)) + 1e-9
        sig *= 0.135 / rms
        i0 = int(round(t0 * FS))
        i1 = min(N, i0 + n)
        buf[i0:i1] += sig[: i1 - i0]
        prev_end_t = t1
        prev_end_pitch = float(p[-1])
    return buf


# ---------------------------------------------------------------- MR
def adsr(n, a, d, s, r):
    env = np.ones(n) * s
    na = min(n, int(a * FS)); nr = min(n, int(r * FS))
    nd = min(n - na, int(d * FS))
    if na > 0:
        env[:na] = np.linspace(0, 1, na)
    if nd > 0:
        env[na:na + nd] = np.linspace(1, s, nd)
    if nr > 0:
        env[-nr:] *= np.linspace(1, 0, nr)
    return env


def add(buf, start, sig):
    i0 = int(round(start * FS)); i1 = min(len(buf), i0 + len(sig))
    if i0 < len(buf) and i1 > i0:
        buf[i0:i1] += sig[: i1 - i0]


def synth_mr():
    L = np.zeros(N); R = np.zeros(N)
    chords = {
        'Bb': [58, 62, 65, 70], 'Gm': [55, 58, 62, 67],
        'Eb': [51, 55, 58, 63], 'F': [53, 57, 60, 65],
    }
    roots = {'Bb': 46, 'Gm': 43, 'Eb': 39, 'F': 41}
    prog = ['Bb', 'Gm', 'Eb', 'F', 'Bb', 'Gm', 'Eb', 'F']
    for bar, name in enumerate(prog):
        t0 = bar * 4 * BEAT
        dur = 4 * BEAT
        # --- pad
        n = int((dur + 0.5) * FS)
        u = np.arange(n) / FS
        for ci, m in enumerate(chords[name]):
            for det, ch in ((-0.0016, L), (0.0016, R)):
                f = midi2hz(m + det * 12)
                ph = 2 * np.pi * f * u + rng.uniform(0, 6)
                sig = sum((1 / k ** 1.9) * np.sin(k * ph) for k in range(1, 9))
                env = adsr(n, 0.35, 0.5, 0.8, 0.45)
                sig = sig * env * 0.055
                add(ch, t0, sig)
        # --- pluck arpeggio (8ths)
        arp = [0, 2, 1, 2, 3, 2, 1, 2]
        cnotes = [c + 12 for c in chords[name]]
        for e in range(8):
            m = cnotes[arp[e]] + (12 if e % 4 == 3 else 0)
            f = midi2hz(m)
            n2 = int(0.32 * FS); u2 = np.arange(n2) / FS
            ph = 2 * np.pi * f * u2
            s = np.sin(ph) + 0.33 * np.sin(3 * ph) + 0.14 * np.sin(5 * ph)
            s *= np.exp(-u2 / 0.09) * (1 - np.exp(-u2 / 0.004)) * 0.11
            pan = 0.35 if e % 2 == 0 else -0.35
            add(L, t0 + e * 0.5 * BEAT, s * (1 - pan))
            add(R, t0 + e * 0.5 * BEAT, s * (1 + pan))
        # --- bass
        r = roots[name]
        pat = [(0, 0.45, 0), (0.5, 0.45, 0), (1.0, 0.42, 0), (2.0, 0.45, 0),
               (2.5, 0.45, 0), (3.0, 0.45, 0), (3.5, 0.42, 12)]
        for (bt, bd, off) in pat:
            f = midi2hz(r + off)
            n3 = int(bd * BEAT * FS); u3 = np.arange(n3) / FS
            ph = 2 * np.pi * f * u3
            s = np.sin(ph) + 0.35 * np.sin(2 * ph) + 0.15 * np.sin(3 * ph)
            s *= np.exp(-u3 / 0.28) * (1 - np.exp(-u3 / 0.006)) * 0.26
            add(L, t0 + bt * BEAT, s); add(R, t0 + bt * BEAT, s)
        # --- drums
        for bt in (0, 2):
            n4 = int(0.24 * FS); u4 = np.arange(n4) / FS
            fr = 48 + 95 * np.exp(-u4 / 0.028)
            s = np.sin(2 * np.pi * np.cumsum(fr) / FS) * np.exp(-u4 / 0.085) * 0.52
            add(L, t0 + bt * BEAT, s); add(R, t0 + bt * BEAT, s)
        for bt in (1, 3):
            n5 = int(0.2 * FS); u5 = np.arange(n5) / FS
            nz = rng.standard_normal(n5)
            bb, ba = butter(2, [1400 / (FS / 2), 6500 / (FS / 2)], btype='band')
            s = lfilter(bb, ba, nz) * np.exp(-u5 / 0.055) * 0.20 + 0.12 * np.sin(2 * np.pi * 188 * u5) * np.exp(-u5 / 0.045)
            add(L, t0 + bt * BEAT, s); add(R, t0 + bt * BEAT, s)
        for h in range(8):
            bt = h * 0.5
            n6 = int(0.06 * FS); u6 = np.arange(n6) / FS
            nz = rng.standard_normal(n6)
            bb, ba = butter(2, 7000 / (FS / 2), btype='high')
            s = lfilter(bb, ba, nz) * np.exp(-u6 / 0.014) * (0.10 if h % 2 == 0 else 0.14)
            add(L, t0 + bt * BEAT, s * 0.9); add(R, t0 + bt * BEAT, s * 1.1)
    # gentle lowpass + soft clip
    bb, ba = butter(2, 11000 / (FS / 2)); L = lfilter(bb, ba, L); R = lfilter(bb, ba, R)
    st = np.stack([L, R], axis=1)
    st *= 0.92 / max(np.max(np.abs(st)), 1e-9)
    st = np.tanh(st * 1.15) / np.tanh(1.15)
    fade = int(0.25 * FS)
    st[-fade:] *= np.linspace(1, 0, fade)[:, None]
    st[:int(0.01 * FS)] *= np.linspace(0, 1, int(0.01 * FS))[:, None]
    return st


def write_wav(path, data):
    import wave
    data = np.asarray(data)
    if data.ndim == 1:
        data = data[:, None]
    ch = data.shape[1]
    pcm = (np.clip(data, -1, 1) * 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(ch); w.setsampwidth(2); w.setframerate(FS); w.writeframes(pcm.tobytes())


def main():
    v = synth_vocal()
    v = np.tanh(v * 1.1) / np.tanh(1.1)
    write_wav(os.path.join(OUT, 'demo-vocal.wav'), v)
    mr = synth_mr()
    write_wav(os.path.join(OUT, 'demo-mr.wav'), mr)
    for src, dst, kbps in (('demo-vocal.wav', 'demo-vocal.mp3', '128k'),
                           ('demo-mr.wav', 'demo-mr.mp3', '160k')):
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', os.path.join(OUT, src),
                        '-codec:a', 'libmp3lame', '-b:a', kbps, '-ar', str(FS),
                        os.path.join(OUT, dst)], check=True)
    for f in ('demo-vocal.mp3', 'demo-mr.mp3'):
        print(f, os.path.getsize(os.path.join(OUT, f)))
    print('vocal peak', float(np.max(np.abs(v))), 'mr peak', float(np.max(np.abs(mr))))


if __name__ == '__main__':
    main()
