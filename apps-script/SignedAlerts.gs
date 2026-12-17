/**
 * ARC CRM — Signed Alerts
 * Google Apps Script that runs in Orlando's Google account (orlando.montanez@agencyroofingco.com), every minute,
 * even when the CRM is closed:
 *   1. Asks Supabase for documents customers signed online (arc_sign_outbox, locked with a secret key).
 *   2. Files the signed PDF in Google Drive:  Agency Roofing › Customers › Last, First · ARC-00015
 *   3. Emails orlando.montanez@agencyroofingco.com with the signed PDF attached (shows as a Gmail push on the iPhone).
 *   4. Marks it done (arc_sign_notified) so it's only sent once.
 *   5. Also emails him each new inspection request from agencyroofingco.com/book (arc_book_outbox, supabase/book.sql),
 *      with tap-to-call / text buttons. The CRM turns the request into a Lead with FOLLOW UP TODAY.
 *
 * SETUP (once, on a computer, signed in to Google as orlando.montanez@agencyroofingco.com):
 *   a. Run supabase/sign.sql in Supabase. The last result shows your ARC_KEY. Copy it.
 *   b. script.google.com → New project → name it "ARC Signed Alerts" → replace everything in Code.gs with this file → Save.
 *   c. Project Settings (gear) → Script Properties → Add script property: ARC_KEY = the key from step a → Save.
 *   d. Back in the editor pick the function "setup" → Run → allow the permissions (Gmail send, Drive, external requests).
 *      It sends nothing unless something was signed; it says "ARC Signed Alerts is on" in the log.
 *   To stop it: run "stop".
 *
 * No passwords or secret keys live in this file. The Supabase key below is the public (publishable) one.
 */
var SB_URL = 'https://xndcntpxhzfaqtmzcuje.supabase.co';
var SB_KEY = 'sb_publishable_KuUPSNQGagKSNL2_GDLbZw_eEPwlTWc';
var TO = 'orlando.montanez@agencyroofingco.com';
var CRM_URL = 'https://orlandobmontanez-cpu.github.io/arccrm/';
var TZ = 'America/Denver';

function setup() {
  if (!key_()) throw new Error('Add the Script property ARC_KEY first (Project Settings → Script Properties).');
  stop();
  ScriptApp.newTrigger('checkSigned').timeBased().everyMinutes(1).create();
  rpc_('arc_sign_outbox', { p_key: key_() });   // fails here if the key or the SQL is wrong
  checkSigned();
  Logger.log('ARC Signed Alerts is on: checking every minute and emailing ' + TO + '.');
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'checkSigned') ScriptApp.deleteTrigger(t);
  });
}

function checkSigned() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var rows = rpc_('arc_sign_outbox', { p_key: key_() }) || [];
    rows.forEach(function (row) {
      var file = null, driveErr = '';
      try { if (row.pdf) file = fileInDrive_(row); } catch (e) { driveErr = String(e && e.message || e); }
      sendAlert_(row, file, driveErr);                       // throws → not marked, retried next minute
      rpc_('arc_sign_notified', { p_key: key_(), p_token: row.token });
    });
    checkBookings_();
  } finally {
    lock.releaseLock();
  }
}

// ── Google Drive: Agency Roofing › Customers › <customer folder> (same names the CRM uses) ──
function fileInDrive_(row) {
  var info = row.info || {};
  var name = info.driveFolder || 'Customer · ' + row.num;
  var it = DriveApp.getFoldersByName(name), folder = null;
  while (it.hasNext() && !folder) { var f = it.next(); if (!f.isTrashed()) folder = f; }
  if (!folder) folder = child_(child_(root_('Agency Roofing'), 'Customers'), name);
  var pdfName = info.pdfName || ('ARC ' + row.num + ' - Signed.pdf');
  var old = folder.getFilesByName(pdfName);
  while (old.hasNext()) old.next().setTrashed(true);       // same name replaces the old copy, like the CRM
  var blob = Utilities.newBlob(Utilities.base64Decode(row.pdf), 'application/pdf', pdfName);
  var file = folder.createFile(blob);
  file.setDescription('Signed online by ' + row.name + ' on ' + when_(row.at) + (row.ip ? ' (IP ' + row.ip + ')' : '') +
    '. Document ID ' + (info.docId || '') + '. Filed by ARC Signed Alerts.');
  return file;
}
function root_(name) {
  var it = DriveApp.getRootFolder().getFoldersByName(name);
  if (it.hasNext()) return it.next();
  var any = DriveApp.getFoldersByName(name);
  while (any.hasNext()) { var f = any.next(); if (!f.isTrashed()) return f; }
  return DriveApp.createFolder(name);
}
function child_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// ── Email to Orlando ──
function sendAlert_(row, file, driveErr) {
  var info = row.info || {};
  var who = row.name || info.name || 'A customer';
  var what = info.what || 'document';
  var subject = '✍ ' + who + ' signed ' + what + ' ' + row.num;
  var open = CRM_URL + '?open=' + encodeURIComponent(row.cid);
  var note = row.pdf
    ? (file ? 'The signed copy is attached and saved in Google Drive.' : 'The signed copy is attached. It could not be saved to Google Drive' + (driveErr ? ' (' + driveErr + ')' : '') + '.')
    : 'Their phone didn’t save a signed copy. Open the customer in the CRM to make the signed PDF and email it to them.';
  var lines = [
    who + ' signed ' + what + ' ' + row.num + ' online.',
    info.amount ? (info.amountLabel || 'Total') + ': ' + info.amount : '',
    info.address || '',
    'Signed ' + when_(row.at) + (row.ip ? ' from IP ' + row.ip : ''),
    '', note,
    'The CRM moves it to Signed and countersigns the next time it’s open.',
    '', 'Open in the CRM: ' + open,
    file ? 'Google Drive: ' + file.getUrl() : ''
  ].filter(function (l, i, a) { return l !== '' || (a[i - 1] !== ''); });
  var btn = function (href, label, primary) {
    return '<a href="' + esc_(href) + '" style="display:inline-block;margin:0 8px 8px 0;padding:13px 20px;border-radius:6px;font-weight:bold;letter-spacing:1px;font-size:14px;text-decoration:none;' +
      (primary ? 'background:#974930;color:#ffffff' : 'background:#1C1A18;color:#EAE4DA') + '">' + label + '</a>';
  };
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#1C1A18">' +
    '<div style="background:#1C1A18;padding:14px 18px;border-bottom:3px solid #974930">' +
      '<span style="font-size:20px;font-weight:bold;letter-spacing:1px;color:#EAE4DA">AGENCY</span> ' +
      '<span style="font-size:11px;letter-spacing:3px;color:#C97E78">ROOFING CO.</span></div>' +
    '<div style="background:#EAE4DA;padding:20px 18px">' +
      '<div style="font-size:12px;letter-spacing:2px;color:#974930;font-weight:bold">SIGNED ONLINE · ' + esc_(row.num) + '</div>' +
      '<div style="font-size:24px;font-weight:bold;margin:6px 0 10px">' + esc_(who) + ' signed the ' + esc_(what) + '</div>' +
      (info.amount ? '<div style="font-size:15px;margin-bottom:4px">' + esc_(info.amountLabel || 'Total') + ': <b style="color:#974930">' + esc_(info.amount) + '</b></div>' : '') +
      (info.address ? '<div style="font-size:14px;color:#3A3734;margin-bottom:4px">' + esc_(info.address) + '</div>' : '') +
      '<div style="font-size:13px;color:#6B6560;margin-bottom:16px">Signed ' + esc_(when_(row.at)) + (row.ip ? ' · IP ' + esc_(row.ip) : '') + '</div>' +
      btn(open, 'OPEN IN CRM', true) + (file ? btn(file.getUrl(), 'VIEW IN DRIVE', false) : '') +
      '<p style="font-size:13px;line-height:1.5;color:#3A3734;margin:12px 0 0">' + esc_(note) + ' The CRM moves it to Signed and countersigns the next time it’s open.</p>' +
    '</div>' +
    '<div style="font-size:11px;color:#6B6560;padding:10px 18px;font-style:italic">Built with agency. Driven by obligation.</div></div>';
  var opts = { htmlBody: html, name: 'ARC CRM' };
  if (row.pdf) opts.attachments = [Utilities.newBlob(Utilities.base64Decode(row.pdf), 'application/pdf', info.pdfName || ('ARC ' + row.num + ' - Signed.pdf'))];
  try {
    // From a no-reply address on agencyroofingco.com so it arrives as new mail (Gmail doesn't alert on mail you sent yourself)
    GmailApp.sendEmail(TO, subject, lines.join('\n'), Object.assign({ noReply: true }, opts));
  } catch (e) {
    GmailApp.sendEmail(TO, subject, lines.join('\n'), opts);
  }
}

// ── Inspection requests from agencyroofingco.com/book ──
// Never lets a booking problem stop signed alerts. Skips quietly until supabase/book.sql has been run.
function checkBookings_() {
  var rows;
  try { rows = rpc_('arc_book_outbox', { p_key: key_() }) || []; } catch (e) {
    if (/ 404|Could not find the function/.test(String(e && e.message))) return;
    Logger.log('Booking check failed: ' + e); return;
  }
  rows.forEach(function (row) {
    try {
      sendBooking_(row);
      rpc_('arc_book_notified', { p_key: key_(), p_id: row.id });
    } catch (e) { Logger.log('Booking alert failed for ' + row.id + ': ' + e); }   // retried next minute
  });
}

function sendBooking_(row) {
  var b = row.info || {};
  var name = [b.first, b.last].filter(Boolean).join(' ') || 'Someone';
  var place = [b.address, [b.city, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  var digits = String(b.phone || '').replace(/\D/g, '');
  var tel = digits ? 'tel:+1' + digits.slice(-10) : '';
  var sms = digits ? 'sms:+1' + digits.slice(-10) : '';
  var map = place ? 'https://maps.google.com/?q=' + encodeURIComponent(place) : '';
  var kind = b.kind === 'repair' ? 'repair' : b.kind === 'estimate' ? 'estimate' : 'inspection';
  var subject = '📅 New ' + kind + ' request: ' + name + (b.city ? ' · ' + b.city : '');
  var rowsTxt = [
    ['Phone', b.phone], ['Email', b.email], ['Address', place], ['Needs', b.service], ['Best time', b.timing],
    ['Prefers', b.contact], ['Found us', b.heard], ['Notes', b.notes]
  ].filter(function (r) { return r[1]; });
  var lines = [name + ' asked for a roof ' + kind + ' on agencyroofingco.com/book.', '']
    .concat(rowsTxt.map(function (r) { return r[0] + ': ' + r[1]; }))
    .concat(['', 'Requested ' + when_(row.created_at || b.at), 'It shows in ARC CRM as a Lead with FOLLOW UP TODAY.', 'CRM: ' + CRM_URL]);
  var html = bookingHtml_({ kind: kind, name: name, rows: rowsTxt, tel: tel, sms: sms, map: map,
    when: when_(row.created_at || b.at), urgent: /leak|water|drip|storm|wind|damage/i.test((b.notes || '') + ' ' + (b.service || '')) });
  var opts = { htmlBody: html, name: 'ARC CRM' };
  if (b.email) opts.replyTo = b.email;
  try {
    GmailApp.sendEmail(TO, subject, lines.join('\n'), Object.assign({ noReply: true }, opts));
  } catch (e) {
    GmailApp.sendEmail(TO, subject, lines.join('\n'), opts);
  }
}

// Branded alert email: same approved shell as the Six-Month Thanks email (lockup PNG on stone, ink tagline band,
// white card, Anton / Helvetica / Lora / Inter). color-scheme light keeps iPhone Mail dark mode from inverting it.
var SITE = 'https://orlandobmontanez-cpu.github.io/arccrm/';
function bookingHtml_(v) {
  var SANS = "Inter,-apple-system,BlinkMacSystemFont,'Helvetica Neue',Helvetica,Arial,sans-serif";
  var SERIF = "Lora,Georgia,'Times New Roman',serif";
  var ANTON = "Anton,Impact,'Arial Narrow Bold','Helvetica Neue',Arial,sans-serif";
  var BEBAS = "'Helvetica Neue',Helvetica,Arial,Arimo,sans-serif"; // labels: Helvetica per the locked master (was Bebas Neue)
  var INK = '#1C1A18', COPPER = '#974930', MID = '#C97E78', HI = '#F0C8C2', STONE = '#EAE4DA', MUTED = '#5E5852', CARD = '#FDFCFA', LINE = '#E3DCD1';
  var px = 'padding-left:30px;padding-right:30px';
  var pill = function (href, label, primary) {
    return '<td style="padding:0 8px 10px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="border-radius:999px;' +
      (primary ? 'background:' + COPPER : 'background:' + CARD + ';border:1.5px solid ' + INK) + '">' +
      '<a href="' + esc_(href) + '" style="display:inline-block;padding:' + (primary ? '14px 26px' : '12.5px 22px') + ';font-family:' + BEBAS +
      ';font-size:17px;line-height:18px;letter-spacing:3px;text-decoration:none;color:' + (primary ? '#FFFFFF' : INK) + '">' + label + '</a></td></tr></table></td>';
  };
  var detail = v.rows.map(function (r, i) {
    var val = esc_(r[1]).replace(/\n/g, '<br>');
    if (r[0] === 'Phone' && v.tel) val = '<a href="' + esc_(v.tel) + '" style="color:' + COPPER + ';text-decoration:none;font-weight:bold">' + val + '</a>';
    if (r[0] === 'Address' && v.map) val = '<a href="' + esc_(v.map) + '" style="color:' + INK + ';text-decoration:underline">' + val + '</a>';
    if (r[0] === 'Email') val = '<a href="mailto:' + esc_(r[1]) + '" style="color:' + COPPER + ';text-decoration:none">' + val + '</a>';
    var note = r[0] === 'Notes';
    return '<tr><td style="padding:12px 0;' + (i ? 'border-top:1px solid ' + LINE + ';' : '') + 'vertical-align:top;width:96px;font-family:' + BEBAS +
      ';font-size:14px;line-height:20px;letter-spacing:2px;color:' + MID + '">' + esc_(r[0].toUpperCase()) + '</td>' +
      '<td style="padding:12px 0;' + (i ? 'border-top:1px solid ' + LINE + ';' : '') + 'font-family:' + (note ? SERIF + ';font-style:italic;font-size:17px;line-height:26px' : SANS + ';font-size:16px;line-height:22px') +
      ';color:' + INK + '">' + val + '</td></tr>';
  }).join('');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">' +
    '<title>New ' + esc_(v.kind) + ' request</title>' +
    '<link href="https://fonts.googleapis.com/css2?family=Anton&family=Arimo:wght@400;700&family=Inter:wght@400;700&family=Lora:ital@1&display=swap" rel="stylesheet">' +
    '<style>:root{color-scheme:light only}@media (max-width:620px){.px{padding-left:22px !important;padding-right:22px !important}.nm{font-size:38px !important;line-height:42px !important}}</style></head>' +
    '<body style="margin:0;padding:0;background:' + STONE + '">' +
    '<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:' + STONE + '">' + esc_(v.name) + ' wants a roof ' + esc_(v.kind) + '. Tap to call or text.</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + STONE + '"><tr><td align="center" style="padding:0 0 28px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px">' +
    '<tr><td align="center" style="padding:30px 24px 22px"><img src="' + SITE + 'email/agency-lockup.png" width="200" alt="AGENCY ROOFING CO." ' +
      'style="display:block;border:0;width:200px;max-width:60%;height:auto;font-family:' + ANTON + ';font-size:26px;letter-spacing:2px;color:' + INK + '"></td></tr>' +
    '<tr><td align="center" style="background:' + INK + ';border-bottom:3px solid ' + COPPER + ';padding:13px 20px;font-family:' + SERIF + ';font-style:italic;font-size:15px;line-height:20px;color:' + HI + '">Built with agency. Driven by obligation.</td></tr>' +
    '<tr><td style="background:' + CARD + '"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' +
      '<tr><td class="px" style="padding-top:30px;' + px + ';font-family:' + BEBAS + ';font-size:13px;line-height:18px;letter-spacing:3px;color:' + COPPER + '">NEW ' + esc_(v.kind.toUpperCase()) + ' REQUEST' +
        (v.urgent ? ' &nbsp;<span style="background:' + HI + ';color:' + INK + ';border-radius:999px;padding:3px 10px 2px;letter-spacing:2px">POSSIBLE LEAK</span>' : '') + '</td></tr>' +
      '<tr><td class="px" style="padding-top:8px;' + px + '"><div class="nm" style="font-family:' + ANTON + ';font-size:44px;line-height:48px;text-transform:uppercase;color:' + INK + '">' + esc_(v.name) + '</div>' +
        '<div style="font-family:' + SERIF + ';font-style:italic;font-size:16px;line-height:24px;color:' + MUTED + ';padding-top:6px">Requested ' + esc_(v.when) + ' on agencyroofingco.com</div></td></tr>' +
      '<tr><td class="px" style="padding-top:22px;' + px + '"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
        (v.tel ? pill(v.tel, 'CALL', true) + pill(v.sms, 'TEXT', false) : '') + (v.map ? pill(v.map, 'MAP', false) : '') + '</tr></table></td></tr>' +
      '<tr><td class="px" style="padding-top:14px;padding-bottom:8px;' + px + '"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">' + detail + '</table></td></tr>' +
      '<tr><td class="px" style="padding-top:8px;padding-bottom:30px;' + px + '"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + INK + ';border-radius:14px"><tr>' +
        '<td style="padding:20px 22px;font-family:' + SANS + ';font-size:14px;line-height:21px;color:' + STONE + '">' +
          '<div style="font-family:' + BEBAS + ';font-size:12px;letter-spacing:3px;color:' + MID + '">IN ARC CRM</div>' +
          '<div style="padding-top:4px">Added as a Lead with <b style="color:' + HI + '">FOLLOW UP TODAY</b>.</div></td>' +
        '<td align="right" style="padding:20px 22px 20px 0"><a href="' + esc_(CRM_URL) + '" style="display:inline-block;background:' + HI + ';border-radius:999px;padding:11px 18px;font-family:' + BEBAS +
          ';font-size:15px;line-height:16px;letter-spacing:3px;color:' + INK + ';text-decoration:none;white-space:nowrap">OPEN CRM</a></td></tr></table></td></tr>' +
    '</table></td></tr>' +
    '<tr><td align="center" style="border-top:3px solid ' + COPPER + ';padding:20px 18px 0;font-family:' + SANS + ';font-size:11px;line-height:17px;letter-spacing:1px;color:' + MUTED + '">' +
      'Agency Roofing Co. LLC &middot; Albuquerque, New Mexico &middot; Flat Roof Specialists</td></tr>' +
    '</table></td></tr></table></body></html>';
}

// ── Helpers ──
function key_() { return PropertiesService.getScriptProperties().getProperty('ARC_KEY'); }
function rpc_(name, body) {
  var r = UrlFetchApp.fetch(SB_URL + '/rest/v1/rpc/' + name, {
    method: 'post', contentType: 'application/json', headers: { apikey: SB_KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
  var code = r.getResponseCode(), text = r.getContentText();
  if (code >= 300) throw new Error('Supabase ' + name + ' ' + code + ': ' + text.slice(0, 200) +
    (code === 403 || /not allowed/.test(text) ? ' — check ARC_KEY in Script Properties.' : code === 404 ? ' — run supabase/sign.sql in Supabase.' : ''));
  return text ? JSON.parse(text) : null;
}
function when_(iso) {
  try { return Utilities.formatDate(new Date(iso), TZ, "MMM d, yyyy 'at' h:mm a z"); } catch (e) { return String(iso || ''); }
}
function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
