#!/usr/bin/env python3
"""ENP STUDIO end-to-end verification (local or live).
usage: python3 work/e2e.py [base_url] [--shots]
"""
import asyncio, functools, threading, json, os, sys, math, wave, urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.async_api import async_playwright

ROOT = "/workspace/enp-studio"
PORT = 8181
EXE = "/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
os.environ.setdefault("LD_LIBRARY_PATH", "/workspace/.libs/usr/lib/x86_64-linux-gnu")
BASE = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].startswith("http") else None
SHOTS = "--shots" in sys.argv or BASE is None


class Q(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def serve():
    s = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Q, directory=ROOT))
    threading.Thread(target=s.serve_forever, daemon=True).start()


def analyze_wav(path):
    w = wave.open(path)
    ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
    raw = w.readframes(n)
    w.close()
    import numpy as np
    x = np.frombuffer(raw, dtype='<i2').astype(np.float64) / 32768.0
    x = x.reshape(-1, ch)
    rms = float(np.sqrt(np.mean(x ** 2)))
    peak = float(np.max(np.abs(x)))
    return dict(channels=ch, sampwidth=sw, sr=sr, frames=n, dur=n / sr, rms=rms, peak=peak)


async def hide_toast(pg):
    await pg.evaluate("document.getElementById('toast').hidden = true")


async def desktop_check(b, base, errors):
    ctx = await b.new_context(viewport={"width": 1440, "height": 900})
    pg = await ctx.new_page()
    pg.on("console", lambda m: errors.append(("console-desktop", m.text)) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append(("pageerror-desktop", str(e))))
    await pg.goto(base + "/", wait_until="networkidle")
    await pg.screenshot(path=ROOT + "/work/e-00-empty.png")

    # ---------- demo load ----------
    await pg.click("#demoBtn")
    await pg.wait_for_function("window.ENP_APP && ENP_APP.state.vocal.detected && ENP_APP.state.duration > 0", timeout=60000)
    await pg.wait_for_timeout(400)
    info = await pg.evaluate("""() => { const s = ENP_APP.state, v = s.vocal; return {
        dur: +s.duration.toFixed(2), bpm: s.bpm, key: s.key, keySource: s.keySource,
        notes: v.notes.length, kinds: v.notes.reduce((a,n)=>{a[n.kind]=(a[n.kind]||0)+1;return a;},{}),
        keySelect: document.getElementById('keySelect').selectedOptions[0].textContent,
        trackNames: [...document.querySelectorAll('.track:not([hidden]) .t-name')].map(e=>e.textContent.trim().split(' ')[0]) }; }""")
    print("[demo]", json.dumps(info, ensure_ascii=False))
    assert info["dur"] == 19.2 and info["notes"] == 36, info
    assert info["key"]["root"] == 10 and info["key"]["mode"] == "major", info["key"]
    assert info["kinds"].get("red") == 2 and info["kinds"].get("yellow") == 1, info["kinds"]

    # ---------- playback ----------
    await pg.click("#playBtn")
    await pg.wait_for_timeout(1000)
    pl = await pg.evaluate("({playing: ENP_APP.engine.playing, pos: +ENP_APP.position().toFixed(2), tc: document.getElementById('timecode').textContent, lv: ENP_APP.engine.levels()})")
    print("[play]", json.dumps(pl))
    assert pl["playing"] and pl["pos"] > 0.5 and pl["tc"] != "00:00.00", pl
    assert pl["lv"]["mr"] > -45 and pl["lv"]["vocal"] > -45, pl["lv"]
    await pg.click("#playBtn")   # pause
    await pg.wait_for_timeout(150)
    p2 = await pg.evaluate("({playing: ENP_APP.engine.playing, pos: +ENP_APP.position().toFixed(2)})")
    print("[pause]", p2);
    assert not p2["playing"] and p2["pos"] > 0.5
    await pg.click("#stopBtn"); await pg.wait_for_timeout(100)
    assert await pg.evaluate("ENP_APP.position()") == 0

    # ---------- pitch editor ----------
    await pg.click("#pitchOpenBtn"); await pg.wait_for_timeout(500)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-01-pitch-pre.png")
    # tune modal options
    await pg.click("#pitchTuneBtn"); await pg.wait_for_timeout(250)
    await pg.screenshot(path=ROOT + "/work/e-02-tune-options.png")
    await pg.select_option("#tuneStrength", "medium")
    await pg.click("#tuneApplyBtn")
    await pg.wait_for_function("!document.getElementById('tuneModal').hidden && !!document.getElementById('tuneRetryBtn')", timeout=30000)
    await pg.wait_for_timeout(800)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-03-tune-report.png")
    rep = await pg.evaluate("document.getElementById('tuneBody').innerText.split('\\n').filter(Boolean).slice(0,3)")
    print("[tune-report]", rep)
    post = await pg.evaluate("""() => { const v = ENP_APP.state.vocal; return { kinds: v.notes.reduce((a,n)=>{a[n.kind]=(a[n.kind]||0)+1;return a;},{}),
        edited: v.edited, hist: ENP_APP.state.history.length, sameBuf: ENP_APP.state.vocalBuffer === ENP_APP.state.vocalBase }; }""")
    print("[tune-state]", json.dumps(post, ensure_ascii=False))
    assert post["kinds"].get("red", 0) == 0 and post["edited"] and not post["sameBuf"], post

    # verify corrected buffer pitch actually moved toward scale (re-run YIN on corrected buffer)
    acc = await pg.evaluate("""async () => {
        const D = ENP_DSP, s = ENP_APP.state, v = s.vocal;
        const b = s.vocalBuffer, ch = b.getChannelData(0);
        const tr = D.yinTrack(ch, b.sampleRate, { hop: v.hop });
        const before = [], after = [];
        for (const n of v.notes) {
          let mids = []; for (let k = n.f0; k < n.f1; k++) if (Number.isFinite(v.midi[k])) mids.push(v.midi[k]);
          const medB = D.median(mids);
          const target = D.snapToScale(medB, s.key.root, s.key.mode);
          let ms = []; for (let k = n.f0; k < n.f1; k++) if (Number.isFinite(tr.midi[k]) && tr.conf[k] > 0.5) ms.push(tr.midi[k]);
          if (!ms.length) continue;
          const medA = D.median(ms);
          before.push(Math.abs((medB - target) * 100)); after.push(Math.abs((medA - target) * 100));
        }
        const avg = a => a.reduce((x,y)=>x+y,0)/a.length;
        return { avgBefore: +avg(before).toFixed(1), avgAfter: +avg(after).toFixed(1), n: before.length };
      }""")
    print("[tune-accuracy]", acc)
    assert acc["avgAfter"] < acc["avgBefore"] * 0.5, acc

    await pg.click("#tuneCloseBtn"); await pg.wait_for_timeout(300)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-04-pitch-post.png")

    # double-click a note → 그 음만 원래대로
    n0 = await pg.evaluate("""() => { const p = ENP_APP.pitch, v = ENP_APP.state.vocal; const n = v.notes[3];
        const r = p.canvas.getBoundingClientRect(); return { x: r.left + (p.xOf(n.t0) + p.xOf(n.t1)) / 2, y: r.top + p.yOf(n.medMidiEff ?? n.medMidi), notes: v.notes.length }; }""")
    await pg.mouse.dblclick(n0["x"], n0["y"]); await pg.wait_for_timeout(400)
    rst_note = await pg.evaluate("({hist: ENP_APP.state.history.length, tuned: ENP_APP.state.vocal.notes[3].tuned})")
    print("[dblclick-reset]", rst_note)
    assert rst_note["hist"] == 2 and rst_note["tuned"] is False, rst_note
    await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(300)
    assert await pg.evaluate("ENP_APP.state.history.length") == 1

    # ---------- drawing mode ----------
    await pg.click("#pitchDrawBtn"); await pg.wait_for_timeout(150)
    assert await pg.evaluate("!document.getElementById('pitchDrawState').hidden"), "그리는 중 badge"
    # draw a vibrato wiggle across note index 6 (A#4 long vibrato)
    geo = await pg.evaluate("""() => { const p = ENP_APP.pitch, v = ENP_APP.state.vocal;
        const n = v.notes[6]; const r = p.canvas.getBoundingClientRect();
        const t0 = n.t0 + 0.02, t1 = n.t1 - 0.02, m = n.medMidiEff ?? n.medMidi;
        const pts = []; for (let i = 0; i <= 40; i++) { const u = i / 40; const t = t0 + (t1 - t0) * u;
          const midi = m + 0.45 * Math.sin(u * Math.PI * 6);
          pts.push([r.left + p.xOf(t), r.top + p.yOf(midi)]); }
        return { pts, noteId: n.id, before: v.notes.filter(x=>x.kind==='yellow').length }; }""")
    x0, y0 = geo["pts"][0]
    await pg.mouse.move(x0, y0); await pg.mouse.down()
    for (x, y) in geo["pts"][1:]:
        await pg.mouse.move(x, y, steps=1)
    await pg.mouse.up()
    await pg.wait_for_timeout(600)
    drawn = await pg.evaluate("""() => { const v = ENP_APP.state.vocal; return {
        yellow: v.notes.filter(n=>n.kind==='yellow').length, manual: v.notes.filter(n=>n.manual).length,
        edited: v.edited, hist: ENP_APP.state.history.length }; }""")
    print("[draw]", drawn)
    assert drawn["manual"] >= 1 and drawn["hist"] >= 2, drawn
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-05-pitch-drawn.png")
    if SHOTS:
        await pg.screenshot(path=ROOT + "/preview-pitch.png")

    # undo with keyboard
    await pg.keyboard.press("Control+z"); await pg.wait_for_timeout(400)
    undone = await pg.evaluate("({hist: ENP_APP.state.history.length, manual: ENP_APP.state.vocal.notes.filter(n=>n.manual).length})")
    print("[undo]", undone)
    assert undone["hist"] == 1 and undone["manual"] == 0, undone
    # redo draw for the final preview
    await pg.mouse.move(geo["pts"][0][0], geo["pts"][0][1]); await pg.mouse.down()
    for (x, y) in geo["pts"][1:]:
        await pg.mouse.move(x, y, steps=1)
    await pg.mouse.up(); await pg.wait_for_timeout(500)
    await pg.click("#pitchDrawBtn"); await pg.wait_for_timeout(150)
    await pg.keyboard.press("Escape"); await pg.wait_for_timeout(300)
    assert await pg.evaluate("document.getElementById('pitchView').hidden"), "pitch closed by Esc"

    # ---------- mixer ----------
    await pg.click("#mixerBtn"); await pg.wait_for_timeout(500)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-06-mixer-idle.png")
    mix_before = await pg.evaluate("JSON.parse(JSON.stringify(ENP_APP.state.mix))")
    await pg.click("#dialBtn"); await pg.wait_for_timeout(1400)
    mid = await pg.evaluate("({pct: document.getElementById('dialPct').textContent, sub: document.getElementById('dialSub').textContent, disabled: document.getElementById('dialBtn').disabled})")
    print("[mix-analyzing]", mid)
    assert mid["disabled"] and mid["pct"].endswith("%"), mid
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-07-mixer-analyzing.png")
    await pg.wait_for_function("document.getElementById('dialPct').textContent === '완료'", timeout=8000)
    await pg.wait_for_timeout(400)
    mix_after = await pg.evaluate("""() => ({ knobs: ENP_APP.state.mix.knobs, bands: ENP_APP.state.mix.bands.map(b=>[b.id,b.freq,+b.gain.toFixed(1)]),
        preset: ENP_APP.state.mix.preset, desc: document.getElementById('mixDesc').textContent,
        engineParams: ENP_Audio.effectiveParams(ENP_APP.state.mix) })""")
    print("[mix-after]", json.dumps({"knobs": mix_after["knobs"], "bands": mix_after["bands"], "preset": mix_after["preset"]}, ensure_ascii=False))
    print("[mix-desc]", mix_after["desc"])
    assert mix_after["knobs"]["tone"] != mix_before["knobs"]["tone"], "analysis changed params"
    assert abs(mix_after["knobs"]["tone"]) <= 20.01 and 86 <= mix_after["knobs"]["detail"] <= 132.01, mix_after["knobs"]
    await hide_toast(pg)
    if SHOTS:
        await pg.screenshot(path=ROOT + "/preview-mixer.png")
    await pg.screenshot(path=ROOT + "/work/e-08-mixer-done.png")
    # preset
    await pg.click(".preset-btn[data-preset=rock]"); await pg.wait_for_timeout(300)
    pr = await pg.evaluate("({preset: ENP_APP.state.mix.preset, sat: ENP_APP.state.mix.knobs.sat, punch: ENP_APP.state.mix.knobs.punch, on: document.querySelector('.preset-btn.on').dataset.preset})")
    print("[preset-rock]", pr)
    assert pr["preset"] == "rock" and pr["on"] == "rock" and pr["sat"] == 46, pr
    await pg.screenshot(path=ROOT + "/work/e-09-mixer-rock.png")
    # band chip toggle + eq drag
    await pg.click("#bandChips .chip:nth-child(3)"); await pg.wait_for_timeout(150)
    off = await pg.evaluate("ENP_APP.state.mix.bands[2].on")
    assert off is False, "mud band toggled off"
    await pg.click("#bandChips .chip:nth-child(3)"); await pg.wait_for_timeout(100)
    # drag LOW point upward
    lp = await pg.evaluate("""() => { const m = ENP_APP.mixer, c = m.eqCanvas, r = c.getBoundingClientRect();
        const b = ENP_APP.state.mix.bands[1]; const pt = m.bandPoint(b); return [r.left + pt.x, r.top + pt.y]; }""")
    await pg.mouse.move(lp[0], lp[1]); await pg.mouse.down(); await pg.mouse.move(lp[0], lp[1] - 30, steps=4); await pg.mouse.up()
    await pg.wait_for_timeout(200)
    lowg = await pg.evaluate("ENP_APP.state.mix.bands[1].gain")
    print("[eq-drag] low gain ->", lowg)
    assert lowg > 0, lowg
    # reset
    await pg.click("#resetMixBtn"); await pg.wait_for_timeout(250)
    rst = await pg.evaluate("({preset: ENP_APP.state.mix.preset, sat: ENP_APP.state.mix.knobs.sat, low: ENP_APP.state.mix.bands[1].gain})")
    print("[reset]", rst)
    assert rst["preset"] == "rnb" and rst["sat"] == 20 and rst["low"] == 2.0, rst
    # re-analyze then select R&B for final state, close
    await pg.click("#dialBtn"); await pg.wait_for_timeout(3300)
    await pg.click("#mixerCloseBtn"); await pg.wait_for_timeout(200)
    assert await pg.evaluate("document.getElementById('mixerView').hidden")

    # ---------- harmony ----------
    await pg.click("#harmonyBtn")
    await pg.wait_for_function("!!ENP_APP.state.harmonyBuffer", timeout=30000)
    await pg.wait_for_timeout(600)
    h = await pg.evaluate("""() => { const s = ENP_APP.state; return { dur: +s.harmonyBuffer.duration.toFixed(2), hidden: document.querySelector('.track[data-id=harmony]').hidden,
        rows: [...document.querySelectorAll('.track')].map(r=>r.dataset.id + ':' + (r.hidden ? 'hidden' : 'shown')) }; }""")
    print("[harmony]", h)
    assert not h["hidden"] and abs(h["dur"] - 19.2) < 0.05
    # play with harmony audible — sample levels over 1.6s
    await pg.click("#playBtn")
    peaklv = {"vocal": -999, "harmony": -999, "mr": -999}
    for _ in range(10):
        await pg.wait_for_timeout(160)
        lv = await pg.evaluate("ENP_APP.engine.levels()")
        for k in peaklv:
            peaklv[k] = max(peaklv[k], lv.get(k, -999))
    print("[harmony-play]", {k: round(v, 1) for k, v in peaklv.items()})
    assert peaklv["harmony"] > -38 and peaklv["vocal"] > -30, peaklv
    await hide_toast(pg)
    await pg.wait_for_timeout(200)
    await pg.screenshot(path=ROOT + "/work/e-10-desktop-harmony.png")
    if SHOTS:
        await pg.screenshot(path=ROOT + "/preview-desktop.png")
    await pg.click("#stopBtn"); await pg.wait_for_timeout(200)

    # ---------- mute/solo quick check ----------
    await pg.click(".track[data-id=mr] .ms-btn[data-act=mute]"); await pg.wait_for_timeout(100)
    assert await pg.evaluate("ENP_APP.state.cfg.tracks.mr.mute") is True
    await pg.click(".track[data-id=mr] .ms-btn[data-act=mute]"); await pg.wait_for_timeout(100)

    # ---------- export WAV ----------
    async with pg.expect_download(timeout=60000) as dl_info:
        await pg.click("#exportBtn")
    dl = await dl_info.value
    out_wav = ROOT + "/work/e2e-export.wav"
    await dl.save_as(out_wav)
    wa = analyze_wav(out_wav)
    print("[export]", dl.suggested_filename, json.dumps(wa))
    assert wa["channels"] == 2 and wa["sampwidth"] == 2 and wa["sr"] == 44100 and abs(wa["dur"] - 19.2) < 0.05
    assert wa["rms"] > 0.02 and wa["peak"] > 0.1, wa
    await pg.wait_for_timeout(300)
    ex = await pg.evaluate("ENP_APP.state.lastExport")
    print("[export-state]", ex)
    await ctx.close()
    return info


async def mobile_check(b, base, errors):
    dev = dict(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
               user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
    ctx = await b.new_context(**dev)
    pg = await ctx.new_page()
    pg.on("console", lambda m: errors.append(("console-mobile", m.text)) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append(("pageerror-mobile", str(e))))
    await pg.goto(base + "/", wait_until="networkidle")
    await pg.screenshot(path=ROOT + "/work/e-m0-empty.png")
    await pg.tap("#demoBtn")
    await pg.wait_for_function("window.ENP_APP && ENP_APP.state.vocal.detected && ENP_APP.state.duration > 0", timeout=60000)
    await pg.wait_for_timeout(600)
    await hide_toast(pg)
    # horizontal overflow check
    ov = await pg.evaluate("({sw: document.documentElement.scrollWidth, iw: window.innerWidth, btnVis: document.getElementById('demoBtn').getBoundingClientRect().width})")
    print("[mobile-overflow]", ov)
    await pg.screenshot(path=ROOT + "/work/e-m1-loaded.png")
    if SHOTS:
        await pg.screenshot(path=ROOT + "/preview-mobile.png")
    # tap play
    await pg.tap("#playBtn"); await pg.wait_for_timeout(900)
    pl = await pg.evaluate("({playing: ENP_APP.engine.playing, pos: +ENP_APP.position().toFixed(2), lv: ENP_APP.engine.levels()})")
    print("[mobile-play]", {k: (round(v, 1) if isinstance(v, float) else v) for k, v in pl.items()})
    assert pl["playing"] and pl["pos"] > 0.4, pl
    await pg.tap("#playBtn"); await pg.wait_for_timeout(150); await pg.tap("#stopBtn")
    # pitch view on mobile
    await pg.tap("#pitchOpenBtn"); await pg.wait_for_timeout(600)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-m2-pitch.png")
    # tune via pitch header
    await pg.tap("#pitchTuneBtn"); await pg.wait_for_timeout(300)
    await pg.screenshot(path=ROOT + "/work/e-m3-tune.png")
    await pg.tap("#tuneApplyBtn")
    await pg.wait_for_function("!!document.getElementById('tuneRetryBtn')", timeout=20000)
    await pg.wait_for_timeout(600)
    await pg.tap("#tuneCloseBtn"); await pg.wait_for_timeout(300)
    post = await pg.evaluate("ENP_APP.state.vocal.notes.reduce((a,n)=>{a[n.kind]=(a[n.kind]||0)+1;return a;},{})")
    print("[mobile-tune]", post)
    assert post.get("red", 0) == 0
    # draw on mobile via touch pointer events: use mouse drag (emits pointer events)
    await pg.tap("#pitchDrawBtn"); await pg.wait_for_timeout(200)
    geo = await pg.evaluate("""() => { const p = ENP_APP.pitch, v = ENP_APP.state.vocal; const n = v.notes[3];
        const r = p.canvas.getBoundingClientRect(); const m = n.medMidiEff ?? n.medMidi;
        const pts = []; for (let i = 0; i <= 24; i++) { const u = i/24; pts.push([r.left + p.xOf(n.t0 + 0.02 + (n.t1 - n.t0 - 0.04) * u), r.top + p.yOf(m + 0.35 * Math.sin(u * Math.PI * 4))]); }
        return pts; }""")
    await pg.mouse.move(*geo[0]); await pg.mouse.down()
    for pt in geo[1:]:
        await pg.mouse.move(*pt, steps=1)
    await pg.mouse.up(); await pg.wait_for_timeout(600)
    dr = await pg.evaluate("({manual: ENP_APP.state.vocal.notes.filter(n=>n.manual).length, yellow: ENP_APP.state.vocal.notes.filter(n=>n.kind==='yellow').length})")
    print("[mobile-draw]", dr)
    assert dr["manual"] >= 1, dr
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-m4-pitch-drawn.png")
    await pg.tap("#pitchDrawBtn"); await pg.wait_for_timeout(100)
    await pg.tap("#pitchCloseBtn"); await pg.wait_for_timeout(300)
    # mixer on mobile
    await pg.tap("#mixerBtn"); await pg.wait_for_timeout(500)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-m5-mixer.png")
    await pg.tap("#dialBtn"); await pg.wait_for_timeout(3400)
    md = await pg.evaluate("({pct: document.getElementById('dialPct').textContent, preset: ENP_APP.state.mix.preset, knobs: ENP_APP.state.mix.knobs})")
    print("[mobile-mixer]", md)
    assert md["pct"] in ("완료", "다시 분석")
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-m6-mixer-done.png")
    await pg.tap("#mixerCloseBtn"); await pg.wait_for_timeout(200)
    # harmony on mobile
    await pg.tap("#harmonyBtn")
    await pg.wait_for_function("!!ENP_APP.state.harmonyBuffer", timeout=30000)
    await pg.wait_for_timeout(700)
    await hide_toast(pg)
    await pg.screenshot(path=ROOT + "/work/e-m7-harmony.png")
    # export on mobile
    async with pg.expect_download(timeout=60000) as dl_info:
        await pg.tap("#exportBtn")
    dl = await dl_info.value
    await dl.save_as(ROOT + "/work/e2e-export-mobile.wav")
    wa = analyze_wav(ROOT + "/work/e2e-export-mobile.wav")
    print("[mobile-export]", json.dumps(wa))
    assert wa["channels"] == 2 and wa["rms"] > 0.02
    await ctx.close()


async def upload_check(b, base, errors):
    ctx = await b.new_context(viewport={"width": 1280, "height": 800})
    pg = await ctx.new_page()
    pg.on("console", lambda m: errors.append(("console-upload", m.text)) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append(("pageerror-upload", str(e))))
    await pg.goto(base + "/", wait_until="networkidle")
    await pg.set_input_files("#mrFile", ROOT + "/assets/demo-mr.mp3")
    await pg.wait_for_function("!!ENP_APP.state.mrBuffer", timeout=30000)
    await pg.wait_for_timeout(300)
    await pg.set_input_files("#vocalFile", ROOT + "/assets/demo-vocal.mp3")
    await pg.wait_for_function("ENP_APP.state.vocal.detected", timeout=60000)
    await pg.wait_for_timeout(400)
    up = await pg.evaluate("({mr: !!ENP_APP.state.mrBuffer, notes: ENP_APP.state.vocal.notes.length, key: ENP_APP.state.key, dur: ENP_APP.state.duration, status: document.getElementById('fileStatus').textContent})")
    print("[upload]", json.dumps(up, ensure_ascii=False))
    assert up["mr"] and up["notes"] == 36 and up["key"]["root"] == 10
    await ctx.close()


async def ref_check(pg, errors):
    pass


async def record_check(base, errors):
    EXE2 = EXE
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=EXE2, headless=True, args=[
            "--autoplay-policy=no-user-gesture-required", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
        ctx = await b.new_context(viewport={"width": 1280, "height": 800}, permissions=["microphone"])
        pg = await ctx.new_page()
        pg.on("console", lambda m: errors.append(("console-rec", m.text)) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(("pageerror-rec", str(e))))
        await pg.goto(base + "/", wait_until="networkidle")
        await pg.click("#recBtn")
        await pg.wait_for_function("document.getElementById('recBtn').classList.contains('recording')", timeout=10000)
        await pg.wait_for_timeout(2200)
        await pg.click("#recBtn")
        await pg.wait_for_function("!!ENP_APP.state.vocalBase && !document.getElementById('recBtn').classList.contains('recording')", timeout=30000)
        await pg.wait_for_timeout(300)
        rec = await pg.evaluate("({dur: +ENP_APP.state.vocalBase.duration.toFixed(2), detected: ENP_APP.state.vocal.detected, notes: ENP_APP.state.vocal.notes.length, label: document.getElementById('fileStatus').textContent})")
        print("[rec]", rec)
        assert rec["dur"] > 1.0 and rec["detected"], rec
        await ctx.close(); await b.close()


async def main():
    base = BASE
    if not base:
        serve(); base = f"http://127.0.0.1:{PORT}"
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=EXE, headless=True, args=["--autoplay-policy=no-user-gesture-required"])
        await desktop_check(b, base, errors := [])
        await mobile_check(b, base, errors)
        await upload_check(b, base, errors)
        await record_check(base, errors)
        # extra: manifest + icons reachable
        for path in ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon.svg", "/icons/apple-touch-icon.png", "/sw.js"]:
            try:
                r = urllib.request.urlopen(base + path, timeout=10)
                print("[asset]", path, r.status, r.headers.get("content-type"))
                assert r.status == 200
            except Exception as e:
                print("[asset-fail]", path, e); errors.append(("asset", path))
        print("[errors]", errors)
        assert not errors, errors
        await b.close()
    print("ALL E2E CHECKS PASSED", "base=", base)


asyncio.run(main())
