// Quotes waiting morning email (apps-script/QuotesMorning.gs). Made-up data only.
// Run: node tests/quotes-morning.test.js   (writes a sample to /tmp/quotes-morning-sample.html)
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const gsPath = path.join(ROOT, 'apps-script', 'QuotesMorning.gs');
const gs = fs.readFileSync(gsPath, 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'board.html'), 'utf8');
const block = s => s.slice(s.indexOf('/* QUOTES-WAITING:BEGIN */'), s.indexOf('/* QUOTES-WAITING:END */'));
assert.ok(block(html).length > 500 && block(gs) === block(html), 'QW block in QuotesMorning.gs matches board.html');

const S = require(gsPath);
const R = [];
const ok = (n, c, x) => R.push((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
const TODAY = '2026-12-10';
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ago = n => { const d = new Date(2026, 11, 10 - n); return MON[d.getMonth()] + ' ' + d.getDate() + ', 9:15 AM'; };
const row = (cid, first, stage, log, extra) => ({ cid, repair: false, qrepair: {},
  v3: Object.assign({ id: cid, first, last: 'Sample', address: '123 Sample St NW', stage, arcNum: 'ARC-0000' + cid.slice(1),
    materials: '1000', labor: '500', margin: '30', activityLog: log, quotes: [] }, extra || {}) });
const sent = (cid, n) => ({ ts: ago(n), msg: 'Proposal ARC-0000' + cid.slice(1) + ' emailed to pat@example.com with a sign-online link' });

const rows = [
  row('c1', 'Pat', 'Proposal', [sent('c1', 8)]),                       // legacy stage name → Proposed; day 7 ready
  row('c2', 'Sam', 'Proposed', [sent('c2', 3)]),                        // day 3 ready
  row('c3', 'Lee', 'Proposed', [sent('c3', 1)]),                        // waiting, nothing due
  row('c4', 'Kim', 'Proposed', []),                                     // no sent date
  row('c5', 'Ann', 'Proposed', [sent('c5', 2)]),                        // day 3 due tomorrow
  row('c6', 'Bo', 'Proposed', [sent('c6', 20)], { sig: { customer: true } }),   // signed: never listed
  row('c7', 'Cy', 'Signed', [{ ts: ago(4), msg: 'Quote ARC-00007-Q2 emailed to cy@example.com' }],
    { quotes: [{ id: 'q2', num: 'ARC-00007-Q2', status: 'Sent', materials: '200', labor: '100', margin: '20' }] }),
];
rows[6].qrepair = { q2: true };
const d = S.digest_(S.toJobs_(rows), TODAY);
ok('ready: day 7 for Pat and day 3 for Sam and Cy', d.ready.length === 3 && d.ready.map(i => i.name).join() === 'Pat Sample,Cy Sample,Sam Sample',
  d.ready.map(i => i.name + ' ' + i.due).join());
ok('legacy stage name "Proposal" counts as Proposed', d.ready[0].due === 7);
ok('extra quote on a Signed job is listed, as a repair quote', d.ready[1].what === 'repair quote' && d.ready[1].due === 3);
ok('no sent date is flagged', d.noDate.length === 1 && d.noDate[0].name === 'Kim Sample');
ok('signed proposal not listed', !d.ready.concat(d.noDate).some(i => i.name === 'Bo Sample'));
ok('waiting count', d.waiting === 6, String(d.waiting));
ok('late count (7+ days)', d.late === 1, String(d.late));
ok('due tomorrow', d.soon.length === 1 && d.soon[0].name === 'Ann Sample');

const m = S.build_(d, false);
ok('subject', m.subject === '3 follow-ups ready to review', m.subject);
ok('text names each ready draft', /Pat Sample: day 7 follow-up on the proposal ARC-00001, sent Dec 2 \(8 days ago\)/.test(m.text), m.text);
ok('text has the sent-date ask', /Kim Sample: proposal ARC-00004 has no sent date yet/.test(m.text));
ok('text links the Job Board', m.text.includes('https://orlandobmontanez-cpu.github.io/arccrm/board.html'));
ok('says nothing goes without Send it', /Nothing goes to a customer until you open each one and tap Send it/.test(m.text));
ok('no dashes, no exclamation marks, no "holiday"', !/[–—!]/.test(m.text) && !/holiday/i.test(m.text + m.html));
ok('html escapes names', !S.build_(S.digest_(S.toJobs_([row('c9', '<b>', 'Proposed', [sent('c9', 3)])]), TODAY), false).html.includes('<b>'));
ok('one ready: singular wording', S.build_(S.digest_(S.toJobs_([rows[1]]), TODAY), false).subject === '1 follow-up ready to review');
ok('only a missing date: subject asks for it', S.build_(S.digest_(S.toJobs_([rows[3]]), TODAY), false).subject === '1 quote needs a sent date');
const quiet = S.build_(S.digest_(S.toJobs_([rows[2]]), TODAY), true);
ok('quiet test email', quiet.subject === '[Test] Quotes waiting: nothing to send today' && /TEST:/.test(quiet.html));
ok('bad rows are skipped', S.toJobs_([null, {}, { cid: 'x' }]).length === 0);

// The daily run: only ever emails Orlando, and stays quiet when nothing needs him.
function run(fn, data) {
  const sends = [];
  global.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  global.PropertiesService = { getScriptProperties: () => ({ getProperty: () => 'test-key' }) };
  global.Utilities = { formatDate: () => TODAY };
  global.UrlFetchApp = { fetch: (url, o) => { assert.ok(/\/rpc\/arc_quotes_waiting$/.test(url)); assert.strictEqual(JSON.parse(o.payload).p_key, 'test-key');
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify(data) }; } };
  global.GmailApp = { sendEmail: (to, subject) => sends.push({ to, subject }) };
  global.Logger = { log() {} };
  S[fn]();
  return sends;
}
let s = run('sendMorning', rows);
ok('morning run sends one email, to Orlando only', s.length === 1 && s[0].to === 'orlando.montanez@agencyroofingco.com', JSON.stringify(s));
s = run('sendMorning', [rows[2]]);
ok('quiet morning sends nothing', s.length === 0);
s = run('sendTest', [rows[2]]);
ok('test sends even when quiet, to Orlando only', s.length === 1 && s[0].to === 'orlando.montanez@agencyroofingco.com');
ok('no customer address can be a recipient', !/GmailApp\.sendEmail\((?!OWNER_EMAIL)/.test(gs));

fs.writeFileSync('/tmp/quotes-morning-sample.html', m.html);
console.log(R.join('\n'));
const fails = R.filter(r => r.startsWith('FAIL'));
console.log(fails.length ? fails.length + ' FAILED' : 'All ' + R.length + ' passed');
process.exit(fails.length ? 1 : 0);
