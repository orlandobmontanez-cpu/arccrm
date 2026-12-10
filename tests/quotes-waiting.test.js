// Quotes waiting (Job Board) — list logic, drafts and the text-only email. Made-up data only.
// Run: node tests/quotes-waiting.test.js   (plain Node, no browser needed)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'board.html'), 'utf8');
const src = html.slice(html.indexOf('/* QUOTES-WAITING:BEGIN */'), html.indexOf('/* QUOTES-WAITING:END */'));
assert(src.length > 500, 'QW module found in board.html');
const QW = new Function(src + '\nreturn QW;')();

const R = [];
const ok = (n, c, x) => R.push((c ? 'PASS ' : 'FAIL ') + n + (x ? ' — ' + x : ''));
const TODAY = '2026-12-10';
const ts = iso => { const [y, m, d] = iso.split('-').map(Number); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + d + ', 9:15 AM'; };
const ago = n => { const d = new Date(2026, 11, 10); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const job = (stage, log, extra) => ({ id: 'c1', stage, repair: false, qrepair: {}, c: Object.assign({ id: 'c1', arcNum: 'ARC-00001', first: 'Pat', last: 'Sample', address: '123 Sample St NW',
  email: 'pat@example.com', phone: '(505) 555-0100', materials: '1000', labor: '500', margin: '30', activityLog: log, quotes: [] }, extra || {}) });
const sentLine = n => ({ ts: ts(ago(n)), msg: 'Proposal ARC-00001 emailed to pat@example.com with a sign-online link' });
const touch = (n, day) => ({ ts: ts(ago(n)), msg: QW.touchMsg('ARC-00001', day, 'emailed to pat@example.com') });
const one = (j) => QW.items([j], TODAY);

// Dates in the log
ok('logDate reads "Dec 3, 4:15 PM"', QW.logDate('Dec 3, 4:15 PM', TODAY) === '2026-12-03');
ok('logDate reads "12/3/2026, 4:15:00 PM"', QW.logDate('12/3/2026, 4:15:00 PM', TODAY) === '2026-12-03');
ok('logDate puts a later month in last year', QW.logDate('Dec 20, 8:00 AM', '2027-01-05') === '2026-12-20');
ok('logDate gives "" for junk', QW.logDate('yesterday', TODAY) === '');

// Cadence
let it = one(job('Proposed', [sentLine(2)]))[0];
ok('2 days: listed, neutral, nothing due, next is day 3', it && it.age === 2 && it.level === 'new' && !it.due && it.next.day === 3 && it.next.date === '2026-12-11');
it = one(job('Proposed', [sentLine(3)]))[0];
ok('3 days: yellow, day 3 drafted', it.level === 'warn' && it.due === 3);
it = one(job('Proposed', [sentLine(8)]))[0];
ok('8 days, never followed up: red, day 7 drafted (day 3 skipped)', it.level === 'late' && it.due === 7);
it = one(job('Proposed', [touch(5, 3), sentLine(8)]))[0];
ok('8 days with day 3 done: day 7 drafted', it.due === 7 && it.done.length === 1);
it = one(job('Proposed', [touch(1, 7), touch(5, 3), sentLine(8)]))[0];
ok('day 7 done: nothing due, next is day 14', !it.due && it.next.day === 14);
it = one(job('Proposed', [touch(0, 14), touch(5, 7), touch(10, 3), sentLine(15)]))[0];
ok('day 14 done: gone cold', it.cold && !it.due && !it.next);
it = one(job('Proposed', [sentLine(1), touch(5, 3), sentLine(8)]))[0];
ok('re-sent yesterday: count starts over, old touches ignored', it.age === 1 && it.done.length === 0 && !it.due);
it = one(job('Proposed', [{ ts: ts(ago(4)), msg: 'Proposal ARC-00001 sign-online link texted' }]))[0];
ok('texted sign link counts as sent', it && it.age === 4 && it.due === 3);
it = one(job('Proposed', [{ ts: '12/1/2026, 3:05:00 PM', msg: 'Proposal ARC-00001 opened in Mail to pat@example.com' }]))[0];
ok('Mail-app send counts as sent', it && it.sent === '2026-12-01' && it.due === 7);

// Unknown sent date and setting it
it = one(job('Proposed', []))[0];
ok('Proposed with no send record: listed with no sent date', it && it.sent === '' && !it.due);
ok('Proposed with no price and no send record: not listed', one(job('Proposed', [], { materials: '', labor: '', margin: '' })).length === 0);
it = one(job('Proposed', [{ ts: ts(TODAY), msg: QW.setMsg('ARC-00001', ago(4)) }]))[0];
ok('sent date set on the board is used', it.sent === ago(4) && it.due === 3);
it = one(job('Proposed', [{ ts: ts(ago(10)), msg: 'Stage moved to Proposed' }]))[0];
ok('stage move to Proposed is the fallback sent date', it.sent === ago(10) && it.due === 7);
ok('Lead with no send record: not listed', one(job('Lead', [])).length === 0);

// Leaving the list
ok('signed proposal drops off', one(job('Proposed', [sentLine(5)], { sig: { customer: { name: 'Pat Sample' } } })).length === 0);
ok('Signed stage drops off', one(job('Signed', [sentLine(5)])).length === 0);
ok('Declined customer drops off', one(job('Declined', [sentLine(5)])).length === 0);
ok('Closed customer drops off', one(job('Closed', [sentLine(5)])).length === 0);

// Extra quotes
const q = (status, extra) => Object.assign({ id: 'q2', num: 'ARC-00001-Q2', title: 'Skylight repair', materials: '200', labor: '100', margin: '20', status }, extra || {});
let list = QW.items([job('Signed', [], { quotes: [q('Sent')] })], TODAY);
ok('quote marked Sent is listed even on a signed job', list.length === 1 && list[0].key === 'q:q2' && list[0].word === 'Quote' && list[0].sent === '');
list = QW.items([job('Signed', [{ ts: ts(ago(3)), msg: 'Quote ARC-00001-Q2 emailed to pat@example.com' }], { quotes: [q('Draft')] })], TODAY);
ok('emailed quote is listed and due day 3', list.length === 1 && list[0].due === 3);
ok('quote line does not date the main proposal', QW.items([job('Proposed', [{ ts: ts(ago(3)), msg: 'Quote ARC-00001-Q2 emailed to pat@example.com' }])], TODAY).filter(x => x.key === 'proposal').every(x => x.sent === ''));
ok('Accepted quote drops off', QW.items([job('Signed', [], { quotes: [q('Accepted')] })], TODAY).length === 0);
ok('Declined quote drops off', QW.items([job('Signed', [], { quotes: [q('Declined')] })], TODAY).length === 0);
ok('signed quote drops off', QW.items([job('Signed', [], { quotes: [q('Sent', { sig: { customer: {} } })] })], TODAY).length === 0);
ok('Draft quote never sent: not listed', QW.items([job('Signed', [], { quotes: [q('Draft')] })], TODAY).length === 0);
list = QW.items([Object.assign(job('Signed', [], { quotes: [q('Sent')] }), { qrepair: { q2: true } })], TODAY);
ok('repair quote reads "repair quote"', list[0].what === 'repair quote');

// Oldest first, unknown first
const j2 = job('Proposed', [sentLine(9)]); j2.id = 'c2';
const j3 = job('Proposed', []); j3.id = 'c3';
list = QW.items([job('Proposed', [sentLine(2)]), j2, j3], TODAY);
ok('sorted: no sent date first, then oldest', list.map(x => x.id).join() === 'c3,c2,c1');

// Drafts
const base = one(job('Proposed', [sentLine(3)]))[0];
const BAD = /holiday|just checking in|touching base|!|—|–(?! Orlando)|\bdeadline\b|expires?\b/i;
[3, 7, 14].forEach(d => {
  const dr = QW.draft(base, job('Proposed', []).c, d);
  const words = dr.body.split(/\s+/).length, tw = dr.text.split(/\s+/).length;
  ok('day ' + d + ' email: first name, signature, no pushy words', /^Hi Pat,/.test(dr.body) && /Orlando\nAgency Roofing Co\.\n\(505\) 900-1711$/.test(dr.body) && !BAD.test(dr.body), words + ' words');
  ok('day ' + d + ' email under 120 words', words <= 120, String(words));
  ok('day ' + d + ' text under 40 words and signed', tw < 40 && /– Orlando, Agency Roofing Co\.$/.test(dr.text) && !/holiday|!/i.test(dr.text), tw + ' words');
  ok('day ' + d + ' subject names the proposal and number', dr.subject === 'Pat Sample, your Agency Roofing Co. proposal for 123 Sample St NW · ARC-00001', dr.subject);
  ok('day ' + d + ' has a tactic note', !!dr.tactic);
});
ok('day 3 asks a "what" question', /What questions can I answer/.test(QW.draft(base, job('Proposed', []).c, 3).body));
ok('day 7 is a no-oriented question', /Would it be a bad idea/.test(QW.draft(base, job('Proposed', []).c, 7).body));
ok('day 14 lets them say no', /Have you set the project aside/.test(QW.draft(base, job('Proposed', []).c, 14).body));
ok('no first name: "Hi there"', /^Hi there,/.test(QW.draft(base, Object.assign(job('Proposed', []).c, { first: '' }), 3).body));

// Text-only email through arcmail.js (no attachment part)
const amSrc = fs.readFileSync(path.join(ROOT, 'arcmail.js'), 'utf8');
const sandbox = { window: {}, document: { addEventListener() {}, createElement() { return {}; } }, TextEncoder, btoa: s => Buffer.from(s, 'binary').toString('base64'),
  atob: s => Buffer.from(s, 'base64').toString('binary'), encodeURIComponent, unescape, escape, Promise, setTimeout, clearTimeout, console, Date, Math, JSON, String, Array, Object, RegExp };
sandbox.self = sandbox.window; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(amSrc, sandbox);
const AM = sandbox.window.ARCMail || sandbox.ARCMail;
(AM && AM._buildRaw ? AM._buildRaw({ to: 'pat@example.com', subject: 'Pat Sample, your Agency Roofing Co. proposal · ARC-00001', body: 'Hi Pat,\n\nWhat questions can I answer for you?' }) : Promise.reject(new Error('no _buildRaw')))
  .then(raw => {
    const mime = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    ok('text-only email has To and Subject', /^To: pat@example\.com/m.test(mime) && /^Subject: /m.test(mime));
    ok('text-only email has no attachment', !/multipart\/mixed|Content-Disposition: attachment|application\/pdf/i.test(mime));
    ok('compose ignores a call with no file unless textOnly', (() => { let opened = false; try { AM.compose({ to: 'x@example.com' }); } catch (e) { opened = true; } return !opened; })());
  }, e => ok('text-only email builds', false, e.message))
  .then(() => {
    console.log(R.join('\n'));
    const fails = R.filter(x => x.startsWith('FAIL')).length;
    console.log('\n' + (R.length - fails) + '/' + R.length + ' passed');
    process.exit(fails ? 1 : 0);
  });
