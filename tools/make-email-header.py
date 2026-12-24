# Builds email/agency-header.png: the black letterhead at the top of every customer email (arcmail.js htmlBody and
# apps-script/SixMonthThanks.gs). Email apps can't show SVG, so this draws the documents' own logo and Sandias lines
# (ARC_DOC_HEAD + ARC_DOC_TOPO in index.html) as a picture. Run it again if either one changes.
# Run: python3 tools/make-email-header.py   (needs Playwright + Pillow; opens Anton and Arimo from Google Fonts)
import io, os, re, sys
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
s = open(os.path.join(ROOT, 'index.html')).read()
def svg(name): return re.search(r'<svg.*?</svg>', re.search(r'const ' + name + r' = `(.*?)`;', s, re.S).group(1), re.S).group(0)
html = '''<link href="https://fonts.googleapis.com/css2?family=Anton&family=Arimo&display=swap" rel="stylesheet"><style>
*{margin:0;box-sizing:border-box} body{width:600px;height:150px;background:#1C1A18;position:relative;overflow:hidden}
.t{position:absolute;right:0;top:0;width:306px;height:150px} .t svg{width:100%;height:100%}
.f{position:absolute;left:290px;top:0;width:150px;height:150px;background:linear-gradient(90deg,#1C1A18 10%,rgba(28,26,24,0))}
.l{position:absolute;left:26px;top:0;height:150px;display:flex;align-items:center;gap:13px} .l svg{width:90px;height:90px}
.a{font:400 49px/1 Anton;letter-spacing:.6px;color:#EAE4DA} .r{font:400 15.5px/1 Arimo;letter-spacing:4.7px;color:#C97E78;margin-top:7px;white-space:nowrap}
</style><div class="t">''' + svg('ARC_DOC_TOPO') + '</div><div class="f"></div><div class="l">' + svg('ARC_DOC_HEAD') + '<div><div class="a">AGENCY</div><div class="r">ROOFING CO.</div></div></div>'
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport=dict(width=600, height=150), device_scale_factor=2)
    if len(sys.argv) > 1:                       # offline: folder holding tests/fontroute.py
        sys.path.insert(0, sys.argv[1]); import fontroute; fontroute.install(c)
    g = c.new_page(); g.set_content(html); g.evaluate('document.fonts.ready'); g.wait_for_timeout(300)
    assert g.evaluate("document.fonts.check('20px Anton')"), 'Anton did not load'
    png = g.screenshot(); b.close()
Image.open(io.BytesIO(png)).convert('RGB').quantize(160, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(
    os.path.join(ROOT, 'email/agency-header.png'), optimize=True)
