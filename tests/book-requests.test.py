"""Website booking requests → Leads in the CRM, iPhone size (390x844), with a fake Supabase in the page.
Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers python3 tests/book-requests.test.py"""
import os, json, threading, http.server, socketserver, functools
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8131
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = Q(('127.0.0.1', PORT), H); threading.Thread(target=srv.serve_forever, daemon=True).start()

fails = 0
def ok(c, m):
    global fails
    print(('PASS ' if c else 'FAIL ') + m)
    if not c: fails += 1

EXISTING = [{'id': 'c_1', 'arcNum': 'ARC-00003', 'first': 'Sam', 'last': 'Example', 'phone': '505-555-0199', 'stage': 'Proposed', 'city': 'Albuquerque', 'requests': 'Old note'}]
REQS = [
  {'id': 'b1', 'created_at': '2026-12-08T06:00:00Z', 'info': {'kind': 'inspection', 'first': 'Pat', 'last': 'Sample', 'phone': '(505) 555-0100',
    'email': 'pat@example.com', 'address': '123 Sample St NW', 'city': 'Rio Rancho', 'zip': '87124', 'service': 'Flat roof repair',
    'timing': 'Weekday mornings', 'contact': 'Text', 'heard': 'Google', 'notes': 'Leak over the kitchen'}},
  {'id': 'b2', 'created_at': '2026-12-08T06:05:00Z', 'info': {'kind': 'repair', 'first': 'Sam', 'last': 'Example', 'phone': '5055550199',
    'address': '9 Example Ave', 'city': 'Albuquerque', 'service': 'Skylight repair', 'notes': ''}},
]
FAKE = """
window.__BK = { rows: %s, patched: [], claims: 0 };
ARCSync.status = () => ({ signedIn: true, waiting: false });
ARCSync.rest = async (path, o) => {
  o = o || {};
  if (path.startsWith('arc_sign')) return [];
  if (path.startsWith('arc_book?applied=is.false')) {
    __BK.claims++;
    const out = __BK.rows.filter(r => !r.applied); out.forEach(r => r.applied = true); return JSON.parse(JSON.stringify(out));
  }
  if (path.startsWith('arc_book?id=eq.')) { __BK.patched.push([path, o.body]); return null; }
  throw new Error('HTTP 404 ' + path);
};
true;
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 390, 'height': 844})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route('**/*', lambda r: r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
    pg.goto(f'http://127.0.0.1:{PORT}/')
    pg.evaluate("c => { localStorage.clear(); localStorage.setItem('arc_v3', JSON.stringify(c)); }", EXISTING)
    pg.reload(); pg.wait_for_timeout(800)
    pg.evaluate(FAKE % json.dumps(REQS))
    pg.evaluate('bkPoll()'); pg.wait_for_timeout(600)
    cs = pg.evaluate("JSON.parse(localStorage.getItem('arc_v3'))")
    fol = pg.evaluate("JSON.parse(localStorage.getItem('arc_follow') || '{}')")
    pat = next((c for c in cs if c.get('first') == 'Pat'), None)
    ok(pat is not None and pat['stage'] == 'Lead', 'new request becomes a Lead')
    ok(pat and pat['phone'] == '(505) 555-0100' and pat['email'] == 'pat@example.com' and pat['address'] == '123 Sample St NW' and pat['city'] == 'Rio Rancho' and pat['zip'] == '87124', 'contact + address copied')
    ok(pat and 'Needs: Flat roof repair' in pat['requests'] and 'Leak over the kitchen' in pat['requests'], 'service + notes in Customer Requests')
    ok(pat and pat['arcNum'] == 'ARC-00004', 'gets the next ARC number')
    today = pg.evaluate('localISODate()')
    ok(pat and fol.get(pat['id'], {}).get('d') == today, 'FOLLOW UP TODAY set')
    sam = [c for c in cs if c.get('last') == 'Example']
    ok(len(sam) == 1 and 'Skylight repair' in sam[0]['requests'] and 'Old note' in sam[0]['requests'] and sam[0]['stage'] == 'Proposed', 'same phone: added to the existing customer, stage kept')
    ok(len(cs) == 2, 'no duplicates')
    ok(len(pg.evaluate('__BK.patched')) == 2, 'customer id written back to each request')
    ok(pg.is_visible('#rs-banner') and 'request' in pg.inner_text('#rs-msg'), 'banner: ' + pg.inner_text('#rs-msg'))
    ok('FOLLOW' in pg.inner_text('#customer-list').upper(), 'list shows the follow-up badge')
    pg.evaluate('bkPoll()'); pg.wait_for_timeout(400)
    ok(len(pg.evaluate("JSON.parse(localStorage.getItem('arc_v3'))")) == 2, 'second check makes nothing new')
    pg.click('#rs-open'); pg.wait_for_timeout(700)
    ok(pg.input_value('#f-first') in ('Pat', 'Sam'), 'OPEN goes to the customer')
    # editing: waits
    pg.evaluate("__BK.rows.push({id:'b3',created_at:'2026-12-08T07:00:00Z',info:{first:'Lee',phone:'5055550123',address:'1 A St'}}); formDirty = true;")
    pg.evaluate('bkPoll()'); pg.wait_for_timeout(300)
    ok(pg.evaluate('__BK.rows[2].applied') is not True, 'waits while a customer is being edited')
    ok(not errs, 'no JavaScript errors ' + str(errs[:3]))
    b.close()
print('\n%d failure(s)' % fails); raise SystemExit(1 if fails else 0)
