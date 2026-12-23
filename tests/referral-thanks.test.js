// Referral Thank-Yous (internal) — the playbook's acceptance checks, phone size. Made-up data only.
// Run: node tests/referral-thanks.test.js   (serves the repo on localhost:8766 itself; Supabase is faked)
const { chromium } = require('playwright');
const { spawn, execSync } = require('child_process');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const SB = 'https://xndcntpxhzfaqtmzcuje.supabase.co';
const lead = (id, num, first, last, stage, extra) => Object.assign({ id, arcNum: num, createdAt: 1, updatedAt: 1, stage, first, last,
  phone: '(505) 555-01' + num.slice(-2), email: last.toLowerCase() + '@example.com', address: num.slice(-2) + ' Sample St NW', city: 'Albuquerque', zip: '87120',
  scope: 'Sample roof coating', materials: '1000', labor: '500', other: '', margin: '30', activityLog: [], quotes: [], changeOrders: [] }, extra || {});
const CUSTOMERS = [
  lead('c_ref', 'ARC-00001', 'Pat', 'Sample', 'Closed'),            // the neighbor who makes the introductions
  lead('c_lead', 'ARC-00002', 'Jo', 'Example', 'Lead'),
  lead('c_decl', 'ARC-00003', 'Sam', 'Placeholder', 'Proposed'),
];
const R = [];
const ok = (n, c, x) => { R.push((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : '')); };

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8766'], { cwd: ROOT, stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 900));
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com|cdnjs\.cloudflare\.com|api\.weather\.gov|accounts\.google\.com/, r => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const S = sel => page.locator(sel);
  const refs = () => page.evaluate(() => JSON.parse(localStorage.getItem('arc_refs') || '{"recs":{}}').recs);
  const openCust = async name => {
    if (await S('#mobile-back').isVisible()) { await S('#mobile-back').click(); await page.waitForTimeout(450); }
    await page.evaluate(() => document.querySelectorAll('.lg-d').forEach(d => { d.open = true; }));   // Closed and Declined are drawers
    await page.locator('.customer-card', { hasText: name }).first().click(); await page.waitForTimeout(650);
  };

  try {
    await page.goto('http://localhost:8766/index.html');
    await page.evaluate(c => { localStorage.clear(); localStorage.setItem('arc_v3', JSON.stringify(c)); localStorage.setItem('arc_settings', JSON.stringify({ lastBackupAt: Date.now() })); }, CUSTOMERS);
    await page.reload(); await page.waitForTimeout(800);
    const v3Before = await page.evaluate(() => JSON.parse(localStorage.getItem('arc_v3')));

    // ── Log a referral on the lead, linked to the existing customer who made it ──
    await openCust('Jo Example');
    await page.evaluate(() => goSection('section-referrals'));
    ok('section on the customer file', await S('#section-referrals').isVisible() && (await S('#rf-in').innerText()).includes('No referral logged'));
    await S('#rf-add').click(); await page.waitForTimeout(300);
    ok('no gift preselected, status To thank', (await page.evaluate(() => document.querySelector('#rf-tier .on'))) === null &&
      (await S('#rf-status .on').getAttribute('data-v')) === 'to-thank' && await S('#rf-giftwrap').isHidden());
    const intro = await S('#rf-intro').inputValue();
    const due = await S('#rf-due').inputValue();
    const want = await page.evaluate(i => ARCReferrals.addBiz(i, 2), intro);
    ok('thank-by = two business days after the introduction', due === want, intro + ' → ' + due);
    ok('example note uses the lead first name', (await S('#rf-example').innerText()).includes('introducing me to Jo.'));
    await S('#rf-by').fill('pat sa');
    ok('suggests the existing customer', (await S('#rf-sug').innerText()).includes('Pat Sample'));
    await S('#rf-sug button').first().click();
    ok('linked to the customer record (reuses the id)', (await S('#rf-linked').innerText()).includes('ARC-00001'));
    await S('#rf-perm [data-v="yes"]').click();
    const tapH = await page.$$eval('#rf-perm button, #rf-status button, #rf-save, #rf-del, #rf-x', els => Math.min(...els.filter(e => e.offsetParent).map(e => e.getBoundingClientRect().height)));
    ok('taps ≥ 48px', tapH >= 48, tapH + 'px');
    await page.screenshot({ path: '/tmp/rf-sheet.png' });
    await S('#rf-save').click(); await page.waitForTimeout(400);
    let recs = Object.values(await refs());
    ok('one record saved', recs.length === 1 && recs[0].by === 'c_ref' && recs[0].lead === 'c_lead' && recs[0].status === 'to-thank' && recs[0].tier === '' && recs[0].perm === 'yes', JSON.stringify(recs[0]));
    ok('card shows on the lead', (await S('#rf-in').innerText()).includes('Pat Sample'));

    // ── Duplicate is flagged ──
    await S('#rf-add').click(); await page.waitForTimeout(250);
    await S('#rf-by').fill('Pat Sample'); await S('#rf-sug button').first().click();
    await S('#rf-save').click(); await page.waitForTimeout(250);
    ok('duplicate referrer + lead is flagged', await S('#rf-dup').isVisible() && (await S('#rf-dup').innerText()).includes('already logged'));
    ok('…and not saved on the first tap', Object.keys(await refs()).length === 1);
    await S('#rf-x').click(); await page.waitForTimeout(250);

    // ── Price or stage changes never touch the thank-you ──
    const before = JSON.stringify(Object.values(await refs())[0]);
    await page.evaluate(() => goSection('section-pricing')); await S('#f-materials').fill('25000'); await S('#btn-next').click(); await page.waitForTimeout(400);
    await page.locator('.pip-btn-save').first().click(); await page.waitForTimeout(300);
    ok('changing price and stage leaves the record unchanged (no gift suggested)', JSON.stringify(Object.values(await refs())[0]) === before);

    // ── Banner on the customer list ──
    await S('#mobile-back').click(); await page.waitForTimeout(500);
    ok('banner lists the open thank-you', await S('#rf-banner').isVisible() && (await S('#rf-banner').innerText()).includes('Pat Sample'));
    await page.screenshot({ path: '/tmp/rf-banner.png' });
    await S('#rf-banner [data-rfopen]').first().click(); await page.waitForTimeout(800);
    ok('tapping it opens the lead', (await S('#dh-name').innerText()).toLowerCase().includes('example'));

    // ── Record note + gift; gift needs a size and what was sent ──
    await S('#rf-in [data-rf]').first().click(); await page.waitForTimeout(250);
    await S('#rf-status [data-v="note-gift"]').click();
    await S('#rf-save').click(); await page.waitForTimeout(200);
    ok('gift needs a size + what was sent', (await S('#rf-msg').innerText()).includes('gift size'));
    await S('#rf-tier [data-v="small"]').click(); await S('#rf-gift').fill('Coffee card, Sample Cafe'); await S('#rf-cost').fill('20');
    await S('#rf-save').click(); await page.waitForTimeout(400);
    recs = Object.values(await refs());
    ok('note + gift recorded with tier, gift, cost, sent date', recs[0].status === 'note-gift' && recs[0].tier === 'small' && recs[0].gift === 'Coffee card, Sample Cafe' && recs[0].cost === '20' && /^\d{4}-\d\d-\d\d$/.test(recs[0].sent));
    const log = await page.evaluate(() => getCurrent().activityLog.map(x => x.msg).join(' | '));
    ok('activity log notes it, without tier or cost', /Note \+ gift sent to Pat Sample/.test(log) && !/\$|\b20\b|small|Coffee/i.test(log), log);
    ok('banner clears once thanked', await page.evaluate(() => document.getElementById('rf-banner').hidden));

    // ── A declined lead can still get a completed thank-you ──
    await openCust('Sam Placeholder');
    await page.evaluate(() => { const c = getCurrent(); c.stage = 'Declined'; save(); renderPipeline(); goSection('section-referrals'); });
    await S('#rf-add').click(); await page.waitForTimeout(250);
    await S('#rf-by').fill('Chris Neighbor'); await S('#rf-contact').fill('chris@example.com');
    await S('#rf-status [data-v="note"]').click();
    await S('#rf-save').click(); await page.waitForTimeout(400);
    const decl = Object.values(await refs()).find(r => r.lead === 'c_decl');
    ok('declined lead: thank-you completed (not a customer referrer)', decl && decl.status === 'note' && decl.by === '' && decl.byName === 'Chris Neighbor' && decl.tier === 'note');

    // ── The referrer's file lists their introductions ──
    await openCust('Pat Sample'); await page.evaluate(() => goSection('section-referrals'));
    ok("referrer's file lists the introductions they made", (await S('#rf-out').innerText()).includes('Jo Example'));

    // ── Nothing on a customer-facing document ──
    await openCust('Jo Example');
    const doc = await page.evaluate(() => { let html = ''; const o = window.openPreview; window.openPreview = x => { html = x.html; }; try { generateProposal(); } finally { window.openPreview = o; } return html; });
    ok('proposal built', doc.length > 1000);
    ok('no referral or gift data on the proposal', !/Pat Sample|Coffee card|Sample Cafe|REFERRAL|referr/i.test(doc));

    // ── Historical leads survive a reload, arc_v3 keeps its shape ──
    await page.reload(); await page.waitForTimeout(800);
    const v3After = await page.evaluate(() => JSON.parse(localStorage.getItem('arc_v3')));
    const sameShape = v3Before.every(c => { const a = v3After.find(x => x.id === c.id); return a && Object.keys(a).sort().join() === Object.keys(c).sort().concat(Object.keys(a).filter(k => !(k in c))).sort().join() && a.first === c.first && a.last === c.last && a.email === c.email; });
    ok('all leads survive a reload; arc_v3 has no referral fields', v3After.length === 3 && sameShape && !JSON.stringify(v3After).includes('rf_') && !JSON.stringify(await page.evaluate(() => localStorage.getItem('arc_ext'))).includes('rf_'));
    ok('referrals survive a reload', Object.keys(await refs()).length === 2);

    // ── Backup round-trip (internal export carries them; import merges) ──
    await S('#mobile-back').click().catch(() => {}); await page.waitForTimeout(400);
    const backup = await page.evaluate(() => { let out = ''; const oB = window.Blob; window.Blob = function (parts) { out = parts.join(''); return new oB(parts); }; try { exportData(); } finally { window.Blob = oB; } return JSON.parse(out); });
    ok('backup carries the referral records', backup[0].arcBackup && Object.keys(backup[0].arcBackup.referrals.recs).length === 2);
    await page.evaluate(() => { localStorage.removeItem('arc_refs'); });
    await page.evaluate(b => { const t = readBackup(b); mergeRefsBackup(t.referrals); }, backup);
    ok('import restores them', Object.keys(await refs()).length === 2);

    // ── Sync: this version syncs ref:<id> rows; the previous arcsync.js leaves them alone ──
    const sent = [];
    const remote = { key: 'ref:rf_remote', value: { id: 'rf_remote', lead: 'c_lead', byName: 'Lee Example', intro: '2026-12-01', due: '2026-12-03', status: 'to-thank', at: 5, upd: 5 }, mod: 5, deleted: false, updated_at: '2026-12-01T10:00:00Z' };
    await ctx.route(SB + '/rest/v1/**', async r => {
      const u = r.request().url(), m = r.request().method();
      if (m === 'GET') return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(/arc_docs/.test(u) ? [remote] : []) });
      if (m === 'POST' && /arc_docs|arc_records|arc_costs/.test(u)) { sent.push({ u, body: r.request().postData() }); return r.fulfill({ status: 201, body: '' }); }
      return r.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    await page.evaluate(() => localStorage.setItem('arc_auth', JSON.stringify({ access: 'x', refresh: 'y', exp: Date.now() + 36e5, email: 'test@example.com', uid: 'u1' })));
    await page.reload(); await page.waitForTimeout(800);
    await page.evaluate(() => ARCSync.syncNow()); await page.waitForTimeout(800);
    const pushedRefs = sent.filter(x => /arc_docs/.test(x.u) && /"ref:/.test(x.body));
    ok('remote ref row applied', !!(await refs()).rf_remote);
    ok('local ref rows pushed to arc_docs', pushedRefs.length > 0 && JSON.parse(pushedRefs[0].body).every(r => /^ref:/.test(r.key) && !r.deleted));

    // previous arcsync.js (from git) must not apply or delete ref rows
    const oldSync = execSync('git show HEAD~0:arcsync.js', { cwd: ROOT }).toString();
    const prev = (() => { try { return execSync('git show origin/main:arcsync.js', { cwd: ROOT }).toString(); } catch (e) { return oldSync; } })();
    await ctx.route('http://localhost:8766/arcsync.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: prev }));
    sent.length = 0;
    const keep = await refs();
    await page.evaluate(() => { localStorage.removeItem('arc_sync_docs'); });
    await page.reload(); await page.waitForTimeout(800);
    await page.evaluate(() => ARCSync.syncNow()); await page.waitForTimeout(800);
    ok('previous sync version leaves referral records alone', JSON.stringify(await refs()) === JSON.stringify(keep) && !sent.some(x => /"ref:/.test(x.body)));
    await ctx.unroute('http://localhost:8766/arcsync.js');

    ok('zero JavaScript errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    R.push('FAIL threw: ' + e.message.split('\n')[0]);
  } finally {
    await b.close(); srv.kill();
  }
  console.log(R.join('\n'));
  const fails = R.filter(x => x.startsWith('FAIL')).length;
  console.log('\nreferral-thanks: ' + (R.length - fails) + '/' + R.length + ' passed');
  process.exit(fails ? 1 : 0);
})();
