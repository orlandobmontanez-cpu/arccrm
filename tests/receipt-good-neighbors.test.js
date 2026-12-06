// The receipt email invites Good Neighbors (a handwritten thank-you, never money). Made-up data only.
// Run: node tests/receipt-good-neighbors.test.js   (serves the repo on localhost:8768; the PDF libraries are faked)
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert');

const FAKE_PDF = `window.html2canvas = function () { var c = document.createElement('canvas'); c.width = 10; c.height = 13; return Promise.resolve(c); };
window.jspdf = { jsPDF: function () { this.addImage = function () {}; this.addPage = function () {}; this.setProperties = function () {};
  this.output = function () { return new Blob(['%PDF-1.4'], { type: 'application/pdf' }); }; } };`;
const CUST = { id: 'c_gn', arcNum: 'ARC-00009', stage: 'Closed', first: 'Pat', last: 'Sample', email: 'pat@example.com', phone: '(505) 555-0100',
  address: '123 Sample St NW', city: 'Albuquerque', zip: '87120', scope: 'Sample coating', materials: '1000', labor: '500', margin: '30',
  activityLog: [], quotes: [], changeOrders: [] };

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8768'], { cwd: path.join(__dirname, '..'), stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 900));
  const b = await chromium.launch();
  const errors = [];
  try {
    const page = await b.newPage({ viewport: { width: 390, height: 844 } });
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/cdnjs\.cloudflare\.com/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: FAKE_PDF }));
    await page.route(/fonts\.(googleapis|gstatic)\.com|accounts\.google\.com|supabase\.co/, r => r.abort());
    await page.goto('http://localhost:8768/index.html');
    await page.evaluate(c => { localStorage.clear(); localStorage.setItem('arc_v3', JSON.stringify([c])); }, CUST);
    await page.goto('http://localhost:8768/receipt.html?id=c_gn&rate=7.3125&tcity=Albuquerque');
    await page.waitForFunction(() => !document.getElementById('btnSend').disabled, null, { timeout: 15000 });

    // Gmail panel
    await page.evaluate(() => { window.__mail = null; window.ARCMail = { enabled: true, compose: o => { window.__mail = o; }, driveNote: () => '' }; });
    await page.click('#btnSend');
    const mail = await page.evaluate(() => window.__mail);
    assert.ok(mail, 'compose panel opened');
    assert.match(mail.body, /Thank you for your business\.\n\nKnow a neighbor who’s been putting off their roof\? I’d be grateful if you passed my name along\. Every introduction gets a handwritten thank-you from me\.\nhttps:\/\/orlandobmontanez-cpu\.github\.io\/arccrm\/good-neighbors\.html\n\nIf you have any questions/);
    assert.ok(!/\$\d|reward|cash/i.test(mail.body), 'no money wording');
    assert.strictEqual(mail.subject, 'Pat Sample, your Agency Roofing Co. receipt for 123 Sample St NW · ARC-00009-R');

    // Mail-app fallback copies the same invite
    await page.evaluate(() => { window.ARCMail.enabled = false; window.__clip = ''; navigator.canShare = () => false;
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__clip = t; return Promise.resolve(); } }, configurable: true }); });
    await page.click('#btnSend').catch(() => {});
    await page.waitForTimeout(300);
    const clip = await page.evaluate(() => window.__clip);
    assert.match(clip, /Every introduction gets a handwritten thank-you from me\.\nhttps:\/\/orlandobmontanez-cpu\.github\.io\/arccrm\/good-neighbors\.html$/);
    assert.deepStrictEqual(errors, []);
    console.log('receipt-good-neighbors: OK');
  } finally { await b.close(); srv.kill(); }
})().catch(e => { console.error('receipt-good-neighbors: FAIL', e.message); process.exit(1); });
