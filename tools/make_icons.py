#!/usr/bin/env python3
"""Render icons/icon.svg → PNG sizes with headless Chromium (Playwright)."""
import asyncio, os, sys
from playwright.async_api import async_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'icons')
EXE = "/workspace/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell"
SIZES = {'icon-1024.png': 1024, 'icon-512.png': 512, 'icon-192.png': 192, 'apple-touch-icon.png': 180,
         'brand-120.png': 120, 'favicon-48.png': 48, 'favicon-32.png': 32}

MASK_SVG = '''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#122832"/><stop offset="1" stop-color="#070f14"/></linearGradient>
<linearGradient id="mint" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5cf5d6"/><stop offset="1" stop-color="#2a8dff"/></linearGradient></defs>
<rect width="512" height="512" fill="url(#bg)"/>
<g transform="translate(256 256) scale(0.72) translate(-256 -256)">
<rect x="120" y="222" width="30" height="68" rx="15" fill="url(#mint)"/><rect x="168" y="176" width="30" height="160" rx="15" fill="url(#mint)"/>
<rect x="216" y="126" width="30" height="260" rx="15" fill="url(#mint)"/><rect x="264" y="98" width="30" height="316" rx="15" fill="url(#mint)"/>
<rect x="312" y="150" width="30" height="212" rx="15" fill="url(#mint)"/><rect x="360" y="204" width="30" height="104" rx="15" fill="url(#mint)"/>
<path d="M408 96 l10 26 26 10 -26 10 -10 26 -10 -26 -26 -10 26 -10 z" fill="#eafffb"/>
<rect x="104" y="398" width="304" height="10" rx="5" fill="#3ee8c4" fill-opacity="0.35"/></g></svg>'''


async def main():
    svg = open(os.path.join(ROOT, 'icon.svg'), encoding='utf-8').read()
    mask_path = os.path.join(ROOT, 'maskable.svg')
    open(mask_path, 'w', encoding='utf-8').write(MASK_SVG)
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=EXE)
        for name, size in SIZES.items():
            pg = await b.new_page(viewport={'width': size, 'height': size})
            await pg.set_content(f'<html><body style="margin:0;background:transparent">{svg.replace("width=\"512\" height=\"512\"", f"width=\"{size}\" height=\"{size}\"")}</body></html>')
            await pg.wait_for_timeout(120)
            await pg.screenshot(path=os.path.join(ROOT, name), omit_background=True,
                                clip={'x': 0, 'y': 0, 'width': size, 'height': size})
            await pg.close()
        pg = await b.new_page(viewport={'width': 512, 'height': 512})
        await pg.set_content(f'<html><body style="margin:0">{MASK_SVG}</body></html>')
        await pg.wait_for_timeout(120)
        await pg.screenshot(path=os.path.join(ROOT, 'maskable-512.png'), clip={'x': 0, 'y': 0, 'width': 512, 'height': 512})
        await pg.close()
        await b.close()
    print('icons done:', sorted(os.listdir(ROOT)))


asyncio.run(main())
