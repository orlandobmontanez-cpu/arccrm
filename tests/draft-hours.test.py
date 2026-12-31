# Changing the hours on a draft invoice (phone size). Made-up data only.
# Run: python3 tests/draft-hours.test.py   (serves the repo on localhost:8767 itself)
import json, os, subprocess, sys, tempfile, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.environ.get('SHOTS') or tempfile.mkdtemp()
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8767'], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
T = lambda i, d, a, b: {"id": i, "date": d, "a": a, "b": b, "who": "Sample (10001) · 123 Sample St NW", "note": "", "at": 1}
def inv(i, seq, time_, hrs, rng, amt, **kw):
    return dict({"id": i, "seq": seq, "coId": "c1", "date": "2026-12-30", "due": "2027-01-29", "status": "Draft", "job": "Consulting services · " + rng,
        "items": [{"d": "Consulting services, %s (%s hours)" % (rng, hrs), "q": 1, "rate": amt}], "taxOn": False, "time": time_, "payments": [], "log": [], "at": seq, "upd": 1}, **kw)
billing = {"co": {"c1": {"id": "c1", "name": "Sample Roofing Co", "email": "ap@example.com", "terms": "net30", "rate": 50, "hrTax": False,
                         "time": [T("t3", "2026-12-30", "13:00", "14:00"), {"id": "t9", "date": "2026-12-30", "a": "15:00", "b": ""}]}},
           "inv": {"i1": inv("i1", 1001, [T("t1", "2026-12-28", "08:00", "12:00"), T("t2", "2026-12-29", "08:00", "10:00")], "6.00", "Dec 28 – Dec 29, 2026", 300),
                   "i2": inv("i2", 1002, [T("t4", "2026-12-30", "16:00", "17:30")], "1.50", "Dec 30, 2026", 75),
                   "i3": inv("i3", 1003, [T("t5", "2026-12-20", "08:00", "09:00")], "1.00", "Dec 20, 2026", 50, status="Sent", sentAt=1766300000000)}, "seq": 1003}
errs = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page(viewport={"width": 390, "height": 844})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto("http://localhost:8767/index.html")
        pg.evaluate("b => localStorage.setItem('arc_billing', b)", json.dumps(billing))
        pg.reload(); pg.wait_for_timeout(800)
        st = lambda: json.loads(pg.evaluate("localStorage.getItem('arc_billing')"))
        def check(hrs, amt):
            v = st()["inv"]["i1"]
            assert v["items"][0]["rate"] == amt and "(%s hours)" % hrs in v["items"][0]["d"], v["items"]
            assert v["num"] == "INV-1001" and v["due"] == "2027-01-29" and v["date"] == "2026-12-30", v
            return v
        pg.click("#btn-invoices"); pg.wait_for_timeout(600)
        pg.click("[data-inv='i1']"); pg.wait_for_timeout(400)
        pg.fill("#bi-note", "Typed note")
        assert pg.locator("[data-hpull]").count() == 1, "an entry with no finish must not be offered"
        pg.locator("#ih-box").scroll_into_view_if_needed(); pg.wait_for_timeout(300); pg.screenshot(path=OUT + "/dh-1.png")
        # add the hour that is waiting on the tracker
        pg.click("[data-hpull='t3']"); pg.wait_for_timeout(300)
        v = check("7.00", 350)
        assert v["note"] == "Typed note" and "Dec 28 – Dec 30, 2026" in v["items"][0]["d"] and v["job"].endswith("Dec 28 – Dec 30, 2026"), v
        assert [t["id"] for t in st()["co"]["c1"]["time"]] == ["t9"]
        # combine the other draft (two taps)
        pg.click("[data-hmerge='i2']"); assert "i2" in st()["inv"]
        pg.click("[data-hmerge='i2']"); pg.wait_for_timeout(300)
        check("8.50", 425); assert "i2" not in st()["inv"] and st()["seq"] == 1003
        # edit an entry; leaving with the form open is stopped
        pg.click("[data-hedit='t1']"); pg.wait_for_timeout(200); pg.fill("#ih-b", "11:00")
        pg.screenshot(path=OUT + "/dh-2.png")
        pg.click("[data-b='saveinv']"); pg.click("#inv-close"); assert pg.locator("#ih-form").is_visible(), "typed hours must not be dropped"
        pg.click("[data-b='ih-save']"); pg.wait_for_timeout(300); check("7.50", 375)
        # add a new entry by hand, missing finish is refused
        pg.click("[data-b='ih-new']"); pg.fill("#ih-date", "2026-12-31"); pg.fill("#ih-a", "09:00"); pg.click("[data-b='ih-save']")
        check("7.50", 375); pg.fill("#ih-b", "09:30"); pg.click("[data-b='ih-save']"); pg.wait_for_timeout(300); check("8.00", 400)
        # take one off: back on the tracker
        pg.click("[data-hedit='t2']"); pg.click("[data-b='ih-off']"); pg.wait_for_timeout(300); check("6.00", 300)
        assert sorted(t["id"] for t in st()["co"]["c1"]["time"]) == ["t2", "t9"]
        # the draft keeps its own rate after a company rate change
        pg.evaluate("billing.co.c1.rate = 60"); pg.click("[data-hpull='t2']"); pg.wait_for_timeout(300); check("8.00", 400)
        pg.screenshot(path=OUT + "/dh-3.png")
        # the document shows the new hours, still one page
        doc = pg.evaluate("invoiceDoc(billing.inv.i1, billing.co.c1)")
        assert "8.00" in doc and "$400.00" in doc
        d = b.new_page(); d.set_content(doc); d.wait_for_timeout(1500); pdf = d.pdf(format="Letter", prefer_css_page_size=True)
        open(OUT + "/dh.pdf", "wb").write(pdf); assert pdf.count(b"/Type /Page\n") <= 1, "invoice must stay one page"
        # saved, survives a reload; sent invoices stay locked
        pg.click("[data-b='saveinv']"); pg.reload(); pg.wait_for_timeout(600); check("8.00", 400)
        pg.click("#btn-invoices"); pg.wait_for_timeout(500); pg.click("[data-inv='i3']"); pg.wait_for_timeout(300)
        assert pg.locator("#ih-box").count() == 1 and pg.locator("[data-hedit], [data-b='ih-new'], [data-hpull]").count() == 0
        b.close()
finally:
    srv.terminate()
assert not errs, errs
print("draft-hours: OK")
