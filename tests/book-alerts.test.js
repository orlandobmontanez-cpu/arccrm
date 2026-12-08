// Booking-request alerts in apps-script/SignedAlerts.gs with fake Gmail / Supabase. node tests/book-alerts.test.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '../apps-script/SignedAlerts.gs'), 'utf8');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

function world(bookings, opts = {}) {
  const sent = [], notified = [];
  const g = {
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k === 'ARC_KEY' ? 'KEY' : null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
    Utilities: { formatDate: d => d.toISOString() },
    GmailApp: { sendEmail(to, subject, body, o) { if (opts.mailFails) throw new Error('mail down'); sent.push({ to, subject, body, o }); } },
    UrlFetchApp: { fetch(url, o) {
      const name = url.split('/rpc/')[1], b = JSON.parse(o.payload);
      const res = (c, j) => ({ getResponseCode: () => c, getContentText: () => JSON.stringify(j) });
      if (b.p_key !== 'KEY') return res(403, { message: 'not allowed' });
      if (name === 'arc_sign_outbox') return res(200, []);
      if (name === 'arc_book_outbox') return opts.noSql ? res(404, { message: 'Could not find the function' }) : res(200, bookings.filter(r => !notified.includes(r.id)));
      if (name === 'arc_book_notified') { notified.push(b.p_id); return res(200, { ok: true }); }
      return res(404, {});
    } },
  };
  vm.createContext(g); vm.runInContext(code, g);
  return { g, sent, notified };
}
const req = (o = {}) => ({ id: 'b1', created_at: '2026-12-08T06:00:00Z', info: Object.assign({ kind: 'inspection', first: 'Pat', last: 'Sample',
  phone: '(505) 555-0100', email: 'pat@example.com', address: '123 Sample St NW', city: 'Albuquerque', zip: '87120',
  service: 'Flat roof repair', timing: 'Weekday mornings', contact: 'Text', heard: 'Google', notes: 'Leak over the kitchen' }, o) });

let w = world([req()]); w.g.checkSigned();
ok(w.sent.length === 1 && w.sent[0].to === 'orlando.montanez@agencyroofingco.com', 'emails orlando.montanez@agencyroofingco.com');
ok(w.sent[0].subject === '📅 New inspection request: Pat Sample · Albuquerque', 'subject: ' + w.sent[0].subject);
ok(w.sent[0].o.htmlBody.includes('tel:+15055550100') && w.sent[0].o.htmlBody.includes('sms:+15055550100'), 'call + text buttons');
ok(w.sent[0].o.replyTo === 'pat@example.com', 'reply goes to the customer');
ok(/Leak over the kitchen/.test(w.sent[0].body) && /FOLLOW UP TODAY/.test(w.sent[0].body), 'notes + CRM line in the text version');
ok(w.notified.length === 1, 'marked as sent'); w.g.checkSigned(); ok(w.sent.length === 1, 'never sent twice');

w = world([req({ notes: '<script>x</script>' })]); w.g.checkSigned();
ok(!w.sent[0].o.htmlBody.includes('<script>'), 'customer text is escaped');

w = world([req()], { noSql: true }); w.g.checkSigned();
ok(w.sent.length === 0, 'before book.sql is run: quietly skips, signed alerts unaffected');

w = world([req()], { mailFails: true }); w.g.checkSigned();
ok(w.notified.length === 0, 'mail failure is retried next minute (not marked sent)');

console.log('\n' + fails + ' failure(s)'); process.exit(fails ? 1 : 0);
