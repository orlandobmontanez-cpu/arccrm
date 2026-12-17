import sys; sys.path.insert(0, __import__('os').path.dirname(__import__('os').path.abspath(__file__))); import fontroute
# Needs: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers, and local copies of jspdf 2.5.1 / html2canvas 1.4.1 / @fontsource fonts in
# /home/claude/vendor (npm pack) when the CDNs are blocked (same setup as online-sign.test.py).
"""Save PDF and the Mail-app email file the PDF in the customer's Google Drive folder (fake Drive), iPhone size."""
import json, threading, http.server, socketserver, functools, urllib.parse, os
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8127
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = Q(('127.0.0.1', PORT), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{PORT}/'

DRIVE = {'folders': {}, 'files': {}, 'n': 0}   # fake Drive (drive.file view)
UPLOADS = []                                     # (method, name, parent)

def drive(route):
    req = route.request; u = urllib.parse.urlparse(req.url); qs = urllib.parse.parse_qs(u.query)
    def js(o): route.fulfill(status=200, content_type='application/json', headers={'Access-Control-Allow-Origin': '*'}, body=json.dumps(o))
    if req.method == 'OPTIONS': return route.fulfill(status=204, headers={'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'})
    if req.method == 'GET' and u.path == '/drive/v3/files':
        q = qs.get('q', [''])[0]
        if "mimeType='application/vnd.google-apps.folder'" in q or 'appProperties' in q and 'arc' in q and 'folder' in q:
            tag = q.split("value=")[1].split("'")[1] if 'value=' in q else None
            fid = DRIVE['folders'].get(tag)
            return js({'files': [{'id': fid, 'name': tag}] if fid else []})
        name = q.split("name='")[1].split("'")[0] if "name='" in q else None
        f = DRIVE['files'].get(name)
        return js({'files': [{'id': f}] if f else []})
    if req.method == 'POST' and u.path == '/drive/v3/files':
        meta = json.loads(req.post_data or '{}'); DRIVE['n'] += 1; fid = 'F%d' % DRIVE['n']
        DRIVE['folders'][meta['appProperties']['arc']] = fid
        return js({'id': fid})
    if u.path.startswith('/upload/drive/v3/files'):
        body = req.post_data_buffer.decode('latin-1'); meta = json.loads(body.split('\r\n\r\n', 1)[1].split('\r\n--', 1)[0])
        if req.method == 'POST':
            DRIVE['n'] += 1; fid = 'P%d' % DRIVE['n']; DRIVE['files'][meta['name']] = fid
        else: fid = u.path.rsplit('/', 1)[1]
        UPLOADS.append((req.method, meta['name'], (meta.get('parents') or [None])[0]))
        return js({'id': fid, 'name': meta['name'], 'webViewLink': 'https://drive.example.com/' + fid})
    route.fulfill(status=404, body='{}')

now = 1765000000000
CUST = {'id': 'c21', 'arcNum': 'ARC-00021', 'first': 'Pat', 'last': 'Sample', 'phone': '505-555-1234', 'email': 'pat@example.com',
        'address': '123 Sample St NW', 'city': 'Albuquerque', 'state': 'NM', 'zip': '87120', 'stage': 'Proposed',
        'scope': 'Tear off and replace flat roof\nNew drains', 'requests': '', 'materials': '4000', 'labor': '3000', 'other': '0',
        'margin': '20', 'taxRate': 7.3125, 'quotes': [], 'changeOrders': [], 'activityLog': [], 'createdAt': now, 'updatedAt': now}

errors = []
ok = lambda cond, msg: print(('PASS ' if cond else 'FAIL ') + msg) or (cond or errors.append(msg))

def setup(ctx):
    ctx.route('https://accounts.google.com/**', lambda r: r.fulfill(status=200, content_type='text/javascript', body='window.google={accounts:{oauth2:{initTokenClient:function(o){window.__tc=o;return{requestAccessToken:function(){window.__asked=(window.__asked||0)+1;setTimeout(function(){o.callback({access_token:"G2",expires_in:3600});},50);}};},hasGrantedAllScopes:function(){return true;}}}};'))
    def cdn(r):
        u = r.request.url
        f = '/home/claude/vendor/jspdf-2.5.1/dist/jspdf.umd.min.js' if 'jspdf' in u else '/home/claude/vendor/html2canvas-1.4.1/dist/html2canvas.min.js' if 'html2canvas' in u else None
        if f: r.fulfill(status=200, content_type='text/javascript', body=open(f).read())
        else: r.fulfill(status=404, body='')
    ctx.route('https://cdnjs.cloudflare.com/**', cdn)
    fontroute.install(ctx)
    ctx.route('https://www.googleapis.com/**', drive)
    ctx.route('https://xndcntpxhzfaqtmzcuje.supabase.co/**', lambda r: r.fulfill(status=200, content_type='application/json', body='[]'))
    # The share sheet: resolve at once, count calls
    ctx.add_init_script("navigator.canShare = () => true; navigator.share = () => { window.__shared = (window.__shared||0)+1; return Promise.resolve(); };")

def seed(page, drive_pass):
    page.evaluate("""([c, d]) => { localStorage.clear(); localStorage.setItem('arc_v3', JSON.stringify([c]));
      sessionStorage.clear(); if (d) sessionStorage.setItem('arc_gtoken', JSON.stringify({ t: 'G', d: true, s: 1, exp: Date.now() + 3e6 })); }""", [CUST, drive_pass])

def log_of(page):
    return page.evaluate("(customers.find(c => c.id === 'c21').activityLog || []).map(x => x.msg)")

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/opt/pw-browsers/chromium' if os.path.exists('/opt/pw-browsers/chromium') else None)
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, has_touch=True)
    setup(ctx)
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append('pageerror ' + str(e)))
    page.goto(BASE); seed(page, True)
    page.goto(BASE + '?open=c21'); page.wait_for_timeout(1200)
    page.evaluate("selectCustomer('c21')"); page.wait_for_timeout(300)

    # 1. Save PDF with a Drive pass → filed in Customers › Sample, Pat · ARC-00021
    page.evaluate("generateProposal()")
    page.wait_for_function("!document.getElementById('pv-save').disabled", timeout=30000)
    page.click('#pv-save')
    page.wait_for_function("/Saved to Google Drive/.test(document.getElementById('pv-status').textContent)", timeout=5000)
    ok(page.evaluate('window.__shared') == 1, 'Save PDF still opens the share sheet')
    ok(len(UPLOADS) == 1 and UPLOADS[0][0] == 'POST' and UPLOADS[0][1] == 'ARC Proposal - Sample - ARC-00021.pdf', 'Save PDF uploads the proposal PDF to Drive')
    ok(UPLOADS[0][2] == DRIVE['folders'].get('c:c21'), 'filed in the customer folder')
    ok(set(DRIVE['folders']) == {'root', 'customers', 'c:c21'}, 'Agency Roofing › Customers › customer folders made')
    ok('Customers › Sample, Pat · ARC-00021' in page.inner_text('#pv-status'), 'status names the Drive folder')
    ok(any('saved to Google Drive' in m for m in log_of(page)), 'activity log notes the Drive copy')
    page.screenshot(path='/tmp/df-1-saved.png')

    # 2. Save PDF again on the same PDF → no second upload
    page.click('#pv-save'); page.wait_for_timeout(500)
    ok(len(UPLOADS) == 1, 'second Save PDF of the same PDF does not upload again')

    # 3. Mail-app email (Use the Mail app instead) on a fresh preview → replaces the same Drive file
    page.evaluate("closePreview(); generateProposal()")
    page.wait_for_function("!document.getElementById('pv-save').disabled", timeout=30000)
    page.route('mailto:**', lambda r: r.abort())
    page.evaluate("pvSendMailApp()")
    page.wait_for_timeout(1500)
    ok(len(UPLOADS) == 2 and UPLOADS[1][0] == 'PATCH', 'Mail-app email files it too (replaces the same file, no duplicate)')

    # 4. No Drive pass → button appears; tapping it connects Google and files
    UPLOADS.clear()
    page.goto(BASE); seed(page, False)
    page.goto(BASE + '?open=c21'); page.wait_for_timeout(1200)
    page.evaluate("selectCustomer('c21')"); page.wait_for_timeout(300)
    page.evaluate("generateProposal()")
    page.wait_for_function("!document.getElementById('pv-save').disabled", timeout=30000)
    ok(page.locator('#pv-drive-row').is_hidden(), 'Drive button hidden until it is needed')
    page.click('#pv-save'); page.wait_for_timeout(300)
    ok(page.locator('#pv-drive').is_visible() and len(UPLOADS) == 0, 'without a Drive pass: SAVE A COPY TO GOOGLE DRIVE shows, nothing uploaded')
    bb = page.locator('#pv-drive').bounding_box()
    ok(bb and bb['height'] >= 48 and bb['width'] <= 390, 'Drive button is a 48px tap target inside 390px')
    page.screenshot(path='/tmp/df-2-button.png')
    page.click('#pv-drive')
    page.wait_for_function("/Saved to Google Drive/.test(document.getElementById('pv-status').textContent)", timeout=5000)
    ok(len(UPLOADS) == 1 and page.locator('#pv-drive-row').is_hidden(), 'tap connects Google, files the PDF, hides the button')

    # 5. Receipt page Save PDF → filed in the same customer folder
    UPLOADS.clear()
    page.goto(BASE + 'receipt.html?id=c21&rate=7.3125&tcity=Albuquerque')
    page.wait_for_function("!document.getElementById('btnPdf').disabled", timeout=30000)
    page.click('#btnPdf')
    page.wait_for_function("/Saved to Google Drive/.test(document.getElementById('pdfStat').textContent)", timeout=5000)
    ok(len(UPLOADS) == 1 and UPLOADS[0][1].startswith('ARC Receipt - Sample'), 'receipt Save PDF files the receipt in Drive')
    page.screenshot(path='/tmp/df-3-receipt.png')
    rec = page.evaluate("JSON.parse(localStorage.getItem('arc_v3'))[0].activityLog.map(x => x.msg)")
    ok(any('saved to Google Drive' in m for m in rec), 'receipt Drive copy logged on the customer')

    ok(not errs, 'zero JavaScript errors' + (': ' + '; '.join(errs) if errs else ''))
    b.close()

print('\n%d failed' % len(errors) if errors else '\nALL PASSED')
sys.exit(1 if errors else 0)
