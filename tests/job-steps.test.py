import json, threading, http.server, socketserver, functools, urllib.parse, os, datetime
"""Customer file in steps, grouped customer list, keep-what-was-typed, Declined → reopen, and several scans at once
(fake Google), iPhone size. Made-up data only. Run: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers python3 tests/job-steps.test.py"""
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
H = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
class Q(socketserver.ThreadingMixIn, http.server.HTTPServer): daemon_threads = True
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = Q(('127.0.0.1', 8129), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = 'http://127.0.0.1:8129/'
day = lambda n: (datetime.date.today() + datetime.timedelta(days=n)).isoformat()
T0 = 1765000000000

def mk(i, stage, **k):
    c = dict(id=f'c{i}', arcNum=f'ARC-{i:05d}', first='Pat', last=f'Sample{i}', phone=f'505-555-01{i:02d}', email='pat@example.com', address=f'{i} Sample St NW',
             city='Albuquerque', state='NM', zip='87120', stage=stage, scope='New roof', materials='4000', labor='3000', margin='30', createdAt=T0, updatedAt=T0 + i, activityLog=[])
    c.update(k); return c
SEED = [mk(1, 'Lead', address='', phone='', email=''), mk(2, 'Inspected', materials='', labor=''), mk(3, 'Proposed', followUp=day(-1), followNote='Call'), mk(4, 'Signed'),
        mk(5, 'In Production', scheddate=day(0)), mk(6, 'Closed', closedAt=day(-9)),
        mk(7, 'Declined', activityLog=[{'ts': 'x', 'msg': 'Customer marked Declined'}, {'ts': 'x', 'msg': 'Stage moved to Inspected'}]), mk(8, 'Declined'), mk(9, 'Lead')]

UP, FOLD, N = [], {}, [0]
def google(route):
    r = route.request; u = urllib.parse.urlparse(r.url); q = urllib.parse.parse_qs(u.query).get('q', [''])[0]
    cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*'}
    js = lambda o: route.fulfill(status=200, content_type='application/json', headers=cors, body=json.dumps(o))
    if r.method == 'OPTIONS': return route.fulfill(status=204, headers=cors)
    if u.path == '/drive/v3/files' and r.method == 'GET':
        tag = q.split("value='")[1].split("'")[0] if "value='" in q else None
        return js({'files': [{'id': FOLD[tag]}] if tag in FOLD else []})
    if u.path == '/drive/v3/files' and r.method == 'POST':
        m = json.loads(r.post_data); N[0] += 1; FOLD[m['appProperties']['arc']] = 'F%d' % N[0]; return js({'id': 'F%d' % N[0]})
    if u.path.startswith('/upload/'):
        m = json.loads(r.post_data_buffer.decode('latin-1').split('\r\n\r\n', 1)[1].split('\r\n--', 1)[0]); N[0] += 1
        if 'fail' in m.get('name', ''): return route.fulfill(status=500, headers=cors, body='{}')
        UP.append(m); return js({'id': 'P%d' % N[0], 'name': m.get('name', ''), 'webViewLink': 'https://drive.example.com/x'})
    if u.path.endswith('/copy'): return js({'id': 'D1'})
    if u.path.endswith('/export'): return route.fulfill(status=200, content_type='text/plain', headers=cors, body='ABC SUPPLY\nInvoice 77\nSubtotal 100.00\nTax 7.00\nTotal 107.00')
    js({'id': 'x', 'name': 'x'})
GIS = 'window.google={accounts:{oauth2:{initTokenClient:function(o){return{requestAccessToken:function(){setTimeout(function(){o.callback({access_token:"G",expires_in:3600});},20);}};},hasGrantedAllScopes:function(){return true;}}}};'

bad, errs = [], []
def ok(c, m): print(('PASS ' if c else 'FAIL ') + m); c or bad.append(m)

with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
    ctx.route('**/*', lambda r: r.continue_() if '127.0.0.1' in r.request.url else google(r) if 'googleapis.com/' in r.request.url and 'fonts' not in r.request.url
              else r.fulfill(status=200, content_type='text/javascript', body=GIS) if 'accounts.google.com' in r.request.url else r.abort())
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(BASE); pg.evaluate("c => { localStorage.clear(); localStorage.setItem('arc_v3', JSON.stringify(c)); }", SEED); pg.reload(); pg.wait_for_timeout(700)
    rec = lambda i: pg.evaluate("i => customers.find(c => c.id === i)", i)
    txt = lambda s: pg.inner_text(s)
    def back(): pg.click('#mobile-back'); pg.wait_for_timeout(550)
    def openc(i): pg.evaluate("i => selectCustomer(i)", i); pg.wait_for_timeout(650)
    openstep = lambda: pg.evaluate("[...document.querySelectorAll('.st.open')].map(s => s.dataset.step).join()")

    # List: every customer once, under its stage; follow-ups due on top; finished ones tucked away
    heads = pg.evaluate("[...document.querySelectorAll('#customer-list .lg-h b')].map(e => e.textContent).join()")
    ok(heads == 'Follow up today,Lead,Inspected,Signed,In Production,Closed,Declined', 'list is grouped in job order: ' + heads)
    ok(pg.locator('.customer-card').count() == 9, 'every customer is on the list once')
    ok(not pg.is_visible('.customer-card[data-id=c6]'), 'closed jobs start tucked away')
    pg.click('.lg-d[data-lg=Closed] summary'); pg.evaluate("renderList()"); pg.wait_for_timeout(100)
    ok(pg.is_visible('.customer-card[data-id=c6]'), 'the Closed drawer stays open when the list redraws')
    pg.fill('#search', 'Sample6'); pg.wait_for_timeout(100)
    ok(pg.is_visible('.customer-card[data-id=c6]') and pg.locator('.lg-h').count() == 0, 'searching shows a plain list, closed ones too')
    pg.fill('#search', ''); pg.evaluate("renderList()")

    # What's next + the step that opens
    for i, step, words, button in [('c1', 'who', 'Add a phone or email and an address.', 'FILL IT IN'), ('c9', 'who', 'mark it inspected', ''), ('c2', 'quote', 'price it', 'PRICE THE JOB'),
                                   ('c3', 'quote', 'overdue', ''), ('c4', 'start', 'Send the payment invoice', 'PAYMENT INVOICE'), ('c5', 'job', 'receipts as you buy', 'ADD RECEIPT SCANS'),
                                   ('c6', 'done', 'thank-you letter', 'THANK-YOU LETTER'), ('c7', '', 'Reopen', '')]:
        openc(i); go = txt('#btn-go') if pg.is_visible('#btn-go') else ''
        ok(openstep() == step and words in txt('#pip-next') and go == button, f'{i}: step "{step}", next "{txt("#pip-next")}" [{go}]')
        back()
    openc('c2'); pg.click('#btn-go'); pg.wait_for_timeout(200)
    y = pg.evaluate("document.getElementById('section-pricing').getBoundingClientRect().top - document.getElementById('form-area').getBoundingClientRect().top")
    ok(0 <= y < 40, 'the next button lands on the pricing card')
    ids = ['f-first', 'f-roofsize', 'f-scope', 'f-materials', 'btn-generate', 'btn-new-quote', 'btn-new-co', 'btn-new-dep', 'f-scheddate', 'btn-add-scan', 'btn-receipt', 'f-completed', 'f-relnotes', 'rf-add', 'activity-log', 'f-followup']
    ok(pg.evaluate("ids => ids.every(i => document.querySelectorAll('#' + i).length === 1 && document.getElementById(i).closest('.st-b'))", ids), 'every section is still there, in a step')
    ok(pg.evaluate("[...document.querySelectorAll('.st-h')].every(h => { h.click(); const o = h.parentNode; const good = o.classList.contains('open') && document.querySelectorAll('.st.open').length === 1; return good && document.getElementById('form-area').scrollWidth <= 390; })"), 'one step open at a time, nothing runs off the side')
    back()

    # Typed but not saved: kept on back, on switching customers and on switching apps
    openc('c9'); pg.fill('#f-first', 'Robin'); back()
    ok(rec('c9')['first'] == 'Robin' and not pg.evaluate('formDirty'), 'going back keeps what was typed and lets sync run again')
    openc('c9'); pg.fill('#f-first', 'Lee'); pg.evaluate("Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState")
    ok('Lee' in pg.evaluate("localStorage.getItem('arc_v3')"), 'switching apps keeps what was typed')
    pg.evaluate("goSection('section-follow')"); pg.click('[data-fdays="3"]'); pg.wait_for_timeout(100); openc('c2')
    ok(rec('c9')['followUp'] == day(3) and rec('c2')['first'] == 'Pat', 'a quick follow-up tap is kept when another customer opens, and stays on the right one')
    before = rec('c2')['updatedAt']; back(); ok(rec('c2')['updatedAt'] == before, 'just looking never marks a customer as changed')

    # Stage moves
    openc('c9'); pg.click('#btn-next'); pg.wait_for_timeout(150)
    ok(rec('c9')['stage'] == 'Inspected' and openstep() == 'quote', 'marking it inspected opens the quote step')
    pg.click('.pip-btn-back'); pg.wait_for_timeout(150); ok(rec('c9')['stage'] == 'Lead', 'back one stage'); back()
    for i, want in (('c7', 'Inspected'), ('c8', 'Proposed')):
        openc(i); pg.click('.pip-btn-back'); pg.wait_for_timeout(100); pg.reload(); pg.wait_for_timeout(500)
        ok(rec(i)['stage'] == want and not rec(i)['closedAt'], f'declined {i} reopens as {want}, never Closed (no six-month email)')

    # Scans: from the customers screen, three receipts in a row (one skipped), then other paperwork
    pdf = lambda n: {'name': n, 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 x'}
    pg.wait_for_timeout(500); pg.click('#btn-scans'); pg.wait_for_timeout(500)
    ok(pg.locator('#scan-inner [data-scanfor]').first.get_attribute('data-scanfor') == 'c5', 'the job on the roof is first')
    pg.click('[data-scanfor=c5]'); pg.wait_for_timeout(900)
    ok(openstep() == 'job' and 'CHOOSE THE SCANS' in txt('#btn-add-scan'), 'picking a customer opens their job costing and connects Google')
    with pg.expect_file_chooser() as fc: pg.click('#btn-add-scan')
    fc.value.set_files([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')]); pg.wait_for_function("ex_state && !ex_state.busy")
    ok(txt('#exp-title') == 'Receipt 1 of 3' and pg.input_value('#ex-total') == '107.00' and txt('#exp-save') == 'SAVE, NEXT', 'first of three is read')
    pg.click('#exp-save'); pg.wait_for_function("ex_state && !ex_state.busy && scanQ.n === 2")
    ok(txt('#exp-cancel') == 'SKIP', 'second one comes up by itself'); pg.click('#exp-cancel'); pg.wait_for_function("ex_state && !ex_state.busy && scanQ.n === 3")
    ok(txt('#exp-save') == 'SAVE' and txt('#exp-cancel') == 'CANCEL', 'last one'); pg.click('#exp-save'); pg.wait_for_timeout(400)
    ok(len(rec('c5')['expenses']) == 2 and not pg.evaluate('!!scanQ || !!ex_state'), 'two saved, one skipped, done')
    ok('$214.00 spent' in txt('#st-s-job'), 'the step header adds them up: ' + txt('#st-s-job'))
    with pg.expect_file_chooser() as fc: pg.click('#btn-add-paper')
    fc.value.set_files([pdf('permit.pdf'), pdf('fail.pdf')]); pg.wait_for_function("!document.getElementById('btn-add-paper').disabled")
    m = [u for u in UP if u['name'] == 'permit.pdf'][0]
    ok(m['parents'] == [FOLD['cp:c5']] and m['appProperties'] == {'arcPaper': 'c5'}, 'paperwork goes to the customer’s Paperwork folder, not job costing')
    ok('1 filed' in txt('#paper-hint') and 'fail.pdf' in txt('#paper-hint') and 'permit.pdf' in rec('c5')['activityLog'][0]['msg'] and 'fail' not in rec('c5')['activityLog'][0]['msg'], 'says what went and what didn’t: ' + txt('#paper-hint'))
    ok(not errs, 'zero JavaScript errors ' + str(errs)); b.close()
print('\n%d failed' % len(bad)); raise SystemExit(1 if bad else 0)
