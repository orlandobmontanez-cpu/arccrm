# Builds forms/insurance-repair-agreement.pdf (the blank form DocuSign pulls) and the tab layout next to it
# (forms/insurance-repair-agreement.docusign.json). The letterhead, colors and type come from the documents in index.html,
# so the agreement always matches them. The field and signature positions are measured from the page, never typed by hand.
# The clauses are legal text: never reword them without Orlando asking.
# Run: python3 tools/make-insurance-agreement.py   (needs Playwright; opens Anton, Inter and Lora from Google Fonts)
import json, os, re, sys
from playwright.sync_api import sync_playwright
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
s = open(os.path.join(ROOT, 'index.html')).read()
def const(name): return re.search(r'const ' + name + r' = `(.*?)`;', s, re.S).group(1)
PHONE, EMAIL = '(505) 273-8880', 'orlando.montanez@agencyroofingco.com'
FOOT = const('ARC_DOC_FOOT').replace('${ARC_PHONE}', PHONE)
FIELDS = ['Homeowner', 'Date of Loss', 'Insurance Company', 'Homeowner Address', 'Original Roof Type', 'Policy Number',
          'City, State, Zip', 'Email', 'Claim Number', 'Cell Phone', 'Company Representative', 'Adjuster Name']
P1 = [
 ('Preamble.', 'This Insurance Repair Agreement (the “Agreement”) is made between Agency Roofing Co. LLC (the “Contractor”) and the above-named Client (together, the “Parties”).'),
 ('Purpose & Governing Law.', 'The Contractor agrees to provide roofing repair or replacement services to the Client’s property, contingent on insurance claim approval. This Agreement is governed by the laws of the State of New Mexico, and any disputes shall be resolved in New Mexico courts.'),
 ('Insurance Approval.', 'This Agreement takes effect only if the Client’s insurance provider approves the claim. Upon approval, the Client agrees to hire the Contractor to complete the work as outlined in the insurer’s scope of repairs. If the claim is denied, the Client may choose to void this Agreement or proceed at their own expense under mutually agreed terms.'),
 ('Communication with Insurance Provider.', 'The Client authorizes the Contractor and its representatives to communicate directly with the Client’s insurance provider for purposes such as documentation, scope discussions, and coordination. The Contractor is not acting as legal counsel and makes no guarantees of claim approval. Contractor has no obligation to communicate with the insurer unless this Agreement has been executed.'),
 ('Retention of Contractor & Cancellation.', 'If the claim is approved and the Contractor assisted with the process, the Client agrees to hire the Contractor for the work. If the Client hires another contractor instead, the Client shall pay Contractor 10% of the approved claim amount as compensation for services rendered.',
  'a. Nonpayment of this fee may be pursued in court, and the Client agrees to cover reasonable attorney’s fees if the Contractor prevails.',
  'b. The Client may cancel this Agreement, without penalty, any time before claim approval by providing written notice to Contractor.'),
 ('Deductible.', 'The Client is solely responsible for paying any deductible required by their insurance policy. This amount is payable to the Contractor at the start of work, unless otherwise agreed in writing.')]
P2 = [
 ('Assignment of Insurance Benefits.', 'The Client assigns to the Contractor the right to receive insurance proceeds for the roofing project. If funds are issued to the Client, they agree to promptly endorse and deliver them to the Contractor. Contractor is not required to begin work until all required payments are received.'),
 ('Additional Work & Upgrades.', 'Work beyond the insurer’s approved scope (including elective upgrades) requires a signed change order. Such work will be billed at the Contractor’s standard rates or as otherwise agreed in writing, with payment due upon completion. Deposits may be required for elective upgrades.'),
 ('Client Responsibilities.', 'The Client shall provide timely access to the property and cooperate in claim processing, inspections, and project completion. Delays caused by lack of access or cooperation may extend project timelines or result in additional charges.'),
 ('General Provisions.', '',
  'a. Entire Agreement: This document is the full agreement between the Parties. Modifications must be in writing and signed.',
  'b. Binding Effect: This Agreement benefits and binds the Parties and their successors/assigns.',
  'c. Severability: If any provision is invalid, the remainder remains enforceable, and a valid substitute shall apply.',
  'd. Amendment/Waiver: Changes or waivers must be in writing and signed.',
  'e. Enforcement: The prevailing Party in enforcement proceedings may recover reasonable attorney’s fees and costs.',
  'f. Voluntary Execution: The Parties acknowledge they have read, understand, and voluntarily sign this Agreement.')]
e = lambda t: t.replace('&', '&amp;')
def clauses(rows, n):
    return ''.join(f'<div class="cl"><b class="n">{n + i}.</b><div><p><b>{e(c[0])}</b> {e(c[1])}</p>' + ''.join(f'<p class="sub">{e(x)}</p>' for x in c[2:]) + '</div></div>' for i, c in enumerate(rows))
CSS = '''<style>
  .page { height: 11in; overflow: hidden; page-break-after: always; } .page:last-child { page-break-after: auto; }
  .ttl { display: flex; justify-content: space-between; align-items: flex-end; margin: 26px 0 20px; }
  .ttl h1 { font: 400 33px/1.05 Anton, sans-serif; color: #1C1A18; margin: 0; }
  .ttl .who { font: 400 10px/1.55 Inter, sans-serif; color: #5E5852; text-align: right; }
  .lab { font: 700 9.5px/1 Inter, sans-serif; letter-spacing: 2.2px; text-transform: uppercase; color: #974930; margin: 0 0 8px; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); background: #F4F0E8; border: 1px solid #DFC9BF; border-radius: 4px; padding: 5px 4px 11px; margin-bottom: 18px; }
  .f { padding: 7px 10px 0; } .f span { display: block; font: 600 9.5px/1.2 Inter, sans-serif; color: #974930; }
  .f i { display: block; height: 22px; margin-top: 4px; background: #fff; border: 1px solid #DFC9BF; border-radius: 3px; }
  .cl { display: flex; gap: 9px; margin-top: 13px; font: 400 11.5px/1.52 Inter, sans-serif; color: #1C1A18; } .cl p { margin: 0; }
  .cl .n { flex: 0 0 18px; text-align: right; color: #974930; } .cl .sub { margin-top: 5px; }
  .p2 .cl { margin-top: 17px; font-size: 12.3px; line-height: 1.6; } .p2 .cl .sub { margin-top: 7px; }
  .wit { font: 400 12.3px/1.6 Inter, sans-serif; margin: 30px 0 0; }
  .sg { display: grid; grid-template-columns: 1fr 210px; gap: 30px; margin-top: 62px; }
  .sg div { border-top: 1px solid #1C1A18; padding-top: 7px; font: 600 10px/1.3 Inter, sans-serif; color: #974930; }
  .cont { font: 700 9.5px/1 Inter, sans-serif; letter-spacing: 2.2px; text-transform: uppercase; color: #974930; padding-bottom: 12px; border-bottom: 1px solid #DFC9BF; }
  .pg { font: 400 9px/1 Inter, sans-serif; color: #5E5852; text-align: center; position: absolute; left: 0; right: 0; bottom: 0.37in; }
</style>'''
fields = ''.join(f'<div class="f"><span>{x}:</span><i data-f="{x}"></i></div>' for x in FIELDS)
def page(cls, n, body): return f'<div class="page {cls}">{const("ARC_DOC_TOPO") if n == 1 else ""}<div class="pg-in"><div class="flow">{body}</div>{FOOT}</div><div class="pg">Page {n} of 2</div></div>'
html = f'''<!DOCTYPE html><html><head><meta charset="utf-8"><title>Insurance Repair Agreement</title>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Arimo:wght@400;700&family=Inter:wght@300;400;500;600;700&family=Lora:ital@1&display=swap" rel="stylesheet">
{const('ARC_DOC_CSS')}{CSS}</head><body>''' + page('p1', 1, const('ARC_DOC_HEAD') + f'''
<div class="ttl"><h1>Insurance Repair Agreement</h1><div class="who">{PHONE}<br>{EMAIL}<br>Albuquerque, New Mexico<br>NM Lic. # ____________</div></div>
<div class="lab">Insurance &amp; Property Information</div><div class="grid">{fields}</div>{clauses(P1, 1)}''') + page('p2', 2, f'''
<div class="cont">Insurance Repair Agreement</div>{clauses(P2, 7)}
<p class="wit">IN WITNESS WHEREOF, the Parties agreed to be bound by the terms and conditions of this Agreement.</p>
<div class="sg" data-s="contractor"><div>Agency Roofing Co. Representative</div><div>Date</div></div>
<div class="sg" data-s="homeowner"><div>Homeowner</div><div>Date</div></div>''') + '</body></html>'
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport=dict(width=816, height=1056))
    if len(sys.argv) > 1:                       # offline: folder holding tests/fontroute.py
        sys.path.insert(0, sys.argv[1]); import fontroute; fontroute.install(c)
    g = c.new_page(); g.emulate_media(media='print'); g.set_content(html); g.evaluate('document.fonts.ready'); g.wait_for_timeout(300)
    assert g.evaluate("document.fonts.check('20px Anton') && document.fonts.check('12px Inter')"), 'fonts did not load'
    m = g.evaluate('''() => { const P = [...document.querySelectorAll('.page')].map(x => x.getBoundingClientRect()), k = 0.75;
      const box = (el, i) => { const r = el.getBoundingClientRect(); return { x: (r.left - P[i].left) * k, y: (r.top - P[i].top) * k, w: r.width * k, h: r.height * k }; };
      return { fields: [...document.querySelectorAll('[data-f]')].map(x => [x.dataset.f, box(x, 0)]),
        lines: [...document.querySelectorAll('[data-s]')].map(x => [x.dataset.s, ...[...x.children].map(y => box(y, 1))]),
        room: [...document.querySelectorAll('.flow')].map(f => f.clientHeight - f.scrollHeight), last: [...document.querySelectorAll('.flow')].map(f => f.getBoundingClientRect().bottom - f.lastElementChild.getBoundingClientRect().bottom) }; }''')
    assert min(m['room']) >= 0, 'text is cut off'
    print('space left on each page (px):', m['last'])
    g.pdf(path=os.path.join(ROOT, 'forms/insurance-repair-agreement.pdf'), prefer_css_page_size=False, width='8.5in', height='11in', print_background=True, margin=dict(top='0', right='0', bottom='0', left='0'))
    b.close()
L = {x[0]: x for x in m['lines']}; r = round
json.dump({'document': 'forms/insurance-repair-agreement.pdf', 'units': 'points, top-left origin, page 1 for text tabs, page 2 for signatures',
  'text_tabs': [dict(label=k, x=r(v['x'] + 4), y=r(v['y'] + 2), width=r(v['w'] - 8), height=r(v['h'] - 3)) for k, v in m['fields']],
  'contractor_line_y': r(L['contractor'][1]['y']), 'homeowner_line_y': r(L['homeowner'][1]['y']), 'line_x': r(L['homeowner'][1]['x']), 'date_x': r(L['homeowner'][2]['x'])},
  open(os.path.join(ROOT, 'forms/insurance-repair-agreement.docusign.json'), 'w'), indent=1)
