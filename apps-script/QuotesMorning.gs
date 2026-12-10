/**
 * ARC CRM — Quotes waiting morning email
 * Google Apps Script that runs in Orlando's Google account (orlando.montanez@agencyroofingco.com) every morning, even when the
 * CRM is closed:
 *   1. Asks Supabase for open customers (arc_quotes_waiting, read only).
 *   2. Works out the Job Board's Quotes waiting list with the same code as board.html (the QW block below is a copy).
 *   3. When a day 3, 7 or 14 follow-up draft is ready, or a sent quote has no sent date, emails ONLY Orlando a short summary
 *      with a button to the Job Board. Quiet days send nothing.
 * It never emails, texts or changes anything for a customer. Follow-ups still go out only when he taps Send it on the board.
 * The list is as fresh as the CRM's last cloud sync from his phone.
 *
 * SETUP (once, on a computer, signed in to Google as orlando.montanez@agencyroofingco.com):
 *   a. Run supabase/quotes-morning.sql in Supabase (SQL Editor → New query → paste → Run).
 *   b. script.google.com → New project → name it "ARC Quotes Morning" → replace everything in Code.gs with this file → Save.
 *   c. Project Settings (gear) → Script Properties → Add script property: ARC_KEY = the same key as in "ARC Signed Alerts" → Save.
 *   d. Pick the function "sendTest" → Run → allow the permissions. It emails you today's summary, even if nothing is ready.
 *   e. Pick "setup" → Run. From then on it checks every morning around 7 AM (Albuquerque time).
 *   To stop it: run "stop".
 *
 * No passwords or secret keys live in this file. The Supabase key below is the public (publishable) one.
 * Keep the QW block identical to board.html's (tests/quotes-morning.test.js checks it).
 */
var SB_URL = 'https://xndcntpxhzfaqtmzcuje.supabase.co';
var SB_KEY = 'sb_publishable_KuUPSNQGagKSNL2_GDLbZw_eEPwlTWc';
var OWNER_EMAIL = 'orlando.montanez@agencyroofingco.com';
var SITE = 'https://orlandobmontanez-cpu.github.io/arccrm/';
var BOARD = SITE + 'board.html';
var TZ = 'America/Denver';
var HOUR = 7;

function setup() {
  if (!key_()) throw new Error('Add the Script property ARC_KEY first (Project Settings → Script Properties).');
  stop();
  ScriptApp.newTrigger('sendMorning').timeBased().everyDays(1).atHour(HOUR).inTimezone(TZ).create();
  rpc_('arc_quotes_waiting', { p_key: key_() });   // fails here if the key or the SQL is wrong
  Logger.log('ARC Quotes Morning is on: every morning around ' + HOUR + ' AM, only when a follow-up is ready.');
}

function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendMorning') ScriptApp.deleteTrigger(t);
  });
}

// Emails Orlando today's summary now, even when nothing is ready.
function sendTest() {
  var d = digest_(load_(), todayIso_());
  send_(d, true);
  Logger.log('Test sent to ' + OWNER_EMAIL + '. Ready: ' + d.ready.length + ', waiting: ' + d.waiting + ', no sent date: ' + d.noDate.length + '.');
}

// The daily run. Sends only when something needs him.
function sendMorning() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var d = digest_(load_(), todayIso_());
    if (d.ready.length || d.noDate.length) send_(d, false);
  } finally {
    lock.releaseLock();
  }
}

// ── Data ──
var STAGE_MAP = { 'Inspection': 'Inspected', 'Proposal': 'Proposed', 'Pending': 'Proposed', 'Scheduling': 'Signed',
  'Scheduled': 'In Production', 'Final Inspection': 'Closed' };
var STAGES = ['Lead', 'Inspected', 'Proposed', 'Signed', 'In Production', 'Closed', 'Declined'];
function stageOf_(c) { var s = STAGE_MAP[c.stage] || c.stage || 'Lead'; return STAGES.indexOf(s) > -1 ? s : 'Lead'; }

function load_() {
  return toJobs_(rpc_('arc_quotes_waiting', { p_key: key_() }) || []);
}
function toJobs_(rows) {
  return rows.filter(function (r) { return r && r.v3 && r.cid; }).map(function (r) {
    return { id: r.cid, c: r.v3, stage: stageOf_(r.v3), repair: !!r.repair, qrepair: r.qrepair || {} };
  });
}

function digest_(jobs, today) {
  var byId = {};
  jobs.forEach(function (j) { byId[j.id] = j.c; });
  var items = QW.items(jobs, today).map(function (it) {
    var c = byId[it.id] || {};
    it.name = [c.first, c.last].filter(Boolean).join(' ').trim() || 'Customer';
    it.address = String(c.address || '').trim();
    return it;
  });
  var open = items.filter(function (it) { return !it.cold; });
  return {
    today: today,
    ready: open.filter(function (it) { return it.due; }),
    noDate: open.filter(function (it) { return !it.sent; }),
    late: open.filter(function (it) { return it.level === 'late'; }).length,
    waiting: open.length,
    cold: items.length - open.length,
    soon: open.filter(function (it) { return it.next && it.next.date === plusDays_(today, 1); })
  };
}

// ── The email (to Orlando only) ──
function plural_(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
function longDay_(iso) {
  var p = iso.split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2]);
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()] + ', ' +
    ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getMonth()] + ' ' + d.getDate();
}
function shortDate_(iso) {
  var p = iso.split('-').map(Number);
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][p[1] - 1] + ' ' + p[2];
}
function plusDays_(iso, n) {
  var p = iso.split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2] + n);
  return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate();
}
function readyLine_(it) {
  return it.name + ': day ' + it.due + ' follow-up on the ' + it.what + ' ' + it.num + ', sent ' + shortDate_(it.sent) +
    ' (' + plural_(it.age, 'day', 'days') + ' ago)';
}
function noDateLine_(it) { return it.name + ': ' + it.what + ' ' + it.num + ' has no sent date yet'; }

function build_(d, test) {
  var r = d.ready.length, n = d.noDate.length;
  var subject = (test ? '[Test] ' : '') + (r
    ? plural_(r, 'follow-up', 'follow-ups') + ' ready to review'
    : n ? plural_(n, 'quote needs', 'quotes need') + ' a sent date' : 'Quotes waiting: nothing to send today');
  var lead = r
    ? 'Good morning, Orlando. ' + plural_(r, 'follow-up draft is', 'follow-up drafts are') + ' ready on the Job Board.'
    : n ? 'Good morning, Orlando. Nothing is ready to send, but ' + plural_(n, 'quote needs', 'quotes need') + ' a sent date so the count can start.'
      : 'Good morning, Orlando. Nothing is ready to send today.';
  var status = plural_(d.waiting, 'quote is', 'quotes are') + ' waiting on a signature' +
    (d.late ? ', ' + d.late + ' of them 7 days or more' : '') + '.' +
    (d.cold ? ' ' + plural_(d.cold, 'has', 'have') + ' gone cold.' : '');
  var how = 'Nothing goes to a customer until you open each one and tap Send it. Already approved by text? Tap Already approved.';
  var soonLine = d.soon.length ? plural_(d.soon.length, 'more comes', 'more come') + ' due tomorrow.' : '';

  var text = [lead, ''];
  if (r) { text.push('READY TO REVIEW'); d.ready.forEach(function (it) { text.push('• ' + readyLine_(it)); }); text.push(''); }
  if (n) { text.push('NEEDS A SENT DATE'); d.noDate.forEach(function (it) { text.push('• ' + noDateLine_(it)); }); text.push(''); }
  text.push(status);
  if (soonLine) text.push(soonLine);
  text.push('', how, '', 'Open the Job Board: ' + BOARD, '', 'ARC CRM · ' + longDay_(d.today) +
    ' · Sent only to you. Based on the CRM as of its last sync.');

  return { subject: subject, text: text.join('\n'), html: html_(d, { lead: lead, status: status, how: how, soon: soonLine, test: test }) };
}

function html_(d, v) {
  var SANS = "Inter,-apple-system,BlinkMacSystemFont,'Helvetica Neue',Helvetica,Arial,sans-serif";
  var SERIF = "Lora,Georgia,'Times New Roman',serif";
  var BEBAS = "'Bebas Neue','Arial Narrow',Arial,sans-serif";
  var INK = '#1C1A18', COPPER = '#974930', MID = '#C97E78', HI = '#F0C8C2', STONE = '#EAE4DA', MUTED = '#5E5852';
  var WARN_BG = '#F3E3B5', WARN_INK = '#6E5312', LATE_BG = '#F0C8C2', LATE_INK = '#7A2E1C';
  function pill(it) {
    var late = it.level === 'late', bg = late ? LATE_BG : it.level === 'warn' ? WARN_BG : STONE, fg = late ? LATE_INK : it.level === 'warn' ? WARN_INK : INK;
    return '<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:' + bg + ';color:' + fg +
      ';font-family:' + SANS + ';font-size:12px;font-weight:bold;white-space:nowrap">' + (it.age == null ? 'SENT DATE?' : plural_(it.age, 'day', 'days')) + '</span>';
  }
  function row(it, line) {
    return '<tr><td style="padding:12px 0;border-top:1px solid #E3DCD1">' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td style="font-family:' + SANS + ';font-size:16px;line-height:22px;color:' + INK + '"><strong>' + esc_(it.name) + '</strong><br>' +
      '<span style="font-size:14px;color:' + MUTED + '">' + esc_(line) + '</span></td>' +
      '<td align="right" valign="top" style="padding-left:10px">' + pill(it) + '</td></tr></table></td></tr>';
  }
  function section(title, list, lineOf) {
    if (!list.length) return '';
    return '<tr><td class="px" style="padding:22px 28px 0"><div style="font-family:' + BEBAS + ';font-size:15px;letter-spacing:3px;color:' + COPPER + '">' + title + '</div>' +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:6px">' +
      list.map(function (it) { return row(it, lineOf(it)); }).join('') + '</table></td></tr>';
  }
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Quotes waiting</title>' +
    '<style>@media (max-width:620px){.px{padding-left:18px !important;padding-right:18px !important}}</style></head>' +
    '<body style="margin:0;padding:0;background:' + STONE + '">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:' + STONE + '"><tr><td align="center" style="padding:20px 10px 30px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#FDFCFA;border-radius:14px;overflow:hidden">' +
    (v.test ? '<tr><td style="background:' + HI + ';padding:10px 28px;font-family:' + SANS + ';font-size:13px;color:' + INK + '">TEST: this is what the morning email looks like today.</td></tr>' : '') +
    '<tr><td style="background:' + INK + ';border-bottom:3px solid ' + COPPER + ';padding:16px 28px">' +
      '<div style="font-family:' + BEBAS + ';font-size:20px;letter-spacing:3px;color:' + STONE + '">QUOTES WAITING</div>' +
      '<div style="font-family:' + SERIF + ';font-style:italic;font-size:14px;color:' + HI + '">' + esc_(longDay_(d.today)) + '</div></td></tr>' +
    '<tr><td class="px" style="padding:24px 28px 0;font-family:' + SERIF + ';font-style:italic;font-size:20px;line-height:28px;color:' + INK + '">' + esc_(v.lead) + '</td></tr>' +
    section('READY TO REVIEW', d.ready, readyLine_) +
    section('NEEDS A SENT DATE', d.noDate, noDateLine_) +
    '<tr><td class="px" style="padding:20px 28px 0;font-family:' + SANS + ';font-size:15px;line-height:23px;color:' + INK + '">' + esc_(v.status) +
      (v.soon ? ' ' + esc_(v.soon) : '') + '</td></tr>' +
    '<tr><td class="px" align="left" style="padding:22px 28px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="center" style="background:' + COPPER + ';border-radius:999px"><a href="' + esc_(BOARD) + '" style="display:inline-block;padding:15px 28px;font-family:' + BEBAS +
      ';font-size:17px;line-height:18px;letter-spacing:3px;color:#FFFFFF;text-decoration:none">OPEN THE JOB BOARD</a></td></tr></table></td></tr>' +
    '<tr><td class="px" style="padding:18px 28px 26px;font-family:' + SANS + ';font-size:13px;line-height:20px;color:' + MUTED + '">' + esc_(v.how) + '</td></tr>' +
    '<tr><td style="border-top:3px solid ' + MID + ';padding:14px 28px;font-family:' + SANS + ';font-size:11px;line-height:17px;color:' + MUTED + '">' +
      'ARC CRM · Sent only to you. Based on the CRM as of its last sync.</td></tr>' +
    '</table></td></tr></table></body></html>';
}

function send_(d, test) {
  var m = build_(d, test);
  GmailApp.sendEmail(OWNER_EMAIL, m.subject, m.text, { htmlBody: m.html, name: 'ARC CRM' });
}

// ── Helpers ──
function todayIso_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function key_() { return PropertiesService.getScriptProperties().getProperty('ARC_KEY'); }
function rpc_(name, body) {
  var r = UrlFetchApp.fetch(SB_URL + '/rest/v1/rpc/' + name, {
    method: 'post', contentType: 'application/json', headers: { apikey: SB_KEY },
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
  var code = r.getResponseCode(), text = r.getContentText();
  if (code >= 300) throw new Error('Supabase ' + name + ' ' + code + ': ' + text.slice(0, 200) +
    (code === 403 || /not allowed/.test(text) ? ' — check ARC_KEY in Script Properties.' : code === 404 ? ' — run supabase/quotes-morning.sql in Supabase.' : ''));
  return text ? JSON.parse(text) : null;
}
function esc_(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

// ── The Quotes waiting logic: a copy of board.html's QW block. Change both together. ──
/* QUOTES-WAITING:BEGIN */
// Quotes waiting (Dec 10 2026, Orlando's design): every sent proposal/quote the customer hasn't signed, oldest first.
// Nothing new is stored. The sent date and follow-ups are read from the customer's activity log:
//   CRM lines  "Proposal ARC-00007 emailed to …", "Quote ARC-00007-Q2 sign-online link texted"
//   Job Board  "Quote follow-up · ARC-00007 · day 3 · emailed to …", "Quote sent date set: ARC-00007 went out 2026-12-08 (Job Board)"
// Day 3, 7 and 14 follow-ups are drafted here; nothing goes out until he taps Send it and then Send.
var QW = (function () {
  'use strict';
  var DAYS = [3, 7, 14];
  var MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  var PHONE = '(505) 900-1711';
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dOf(s) { var p = String(s || '').split('-').map(Number); return p[0] ? new Date(p[0], (p[1] || 1) - 1, p[2] || 1) : null; }
  function days(a, b) { return Math.round((dOf(b) - dOf(a)) / 864e5); }
  function plus(s, n) { var d = dOf(s); d.setDate(d.getDate() + n); return iso(d); }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function rx(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  // Log times come as "Dec 3, 4:15 PM" (no year: the latest Dec 3 on or before today) or "12/3/2026, 4:15:00 PM".
  function logDate(ts, today) {
    ts = String(ts || '').trim();
    var m = ts.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return iso(new Date(+m[3], +m[1] - 1, +m[2]));
    m = ts.match(/^([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})\b/);
    if (!m || MON[m[1]] == null) return '';
    var t = dOf(today), d = new Date(t.getFullYear(), MON[m[1]], +m[2]);
    if (d > t) d.setFullYear(d.getFullYear() - 1);
    return iso(d);
  }
  function signed(sig) { return !!(sig && sig.customer); }
  var TOUCH = /^Quote follow-up · (\S+) · day (3|7|14) · (.*)$/;
  var SET = /^Quote sent date set: (\S+) went out (\d{4}-\d{2}-\d{2})/;
  // When the document last went out (newest log line first). Re-sending a revised copy starts the count again.
  function sentOf(log, n, isMain, today) {
    var sent = new RegExp('^(?:Proposal|Quote) ' + rx(n) + ' (?:emailed|opened in Mail|sign-online link texted)'), stage = '';
    for (var i = 0; i < log.length; i++) {
      var e = log[i] || {}, msg = String(e.msg || ''), s;
      if ((s = msg.match(SET)) && s[1] === n) return s[2];
      if (sent.test(msg)) return logDate(e.ts, today);
      if (isMain && !stage && /^Stage moved (?:back )?to Proposed/.test(msg)) stage = logDate(e.ts, today);
    }
    return stage;
  }
  function touchesOf(log, n, sent, today) {
    var out = [];
    log.forEach(function (e) {
      var m = String((e && e.msg) || '').match(TOUCH);
      if (!m || m[1] !== n) return;
      var d = logDate(e.ts, today);
      if (d && d >= sent) out.push({ day: +m[2], date: d, how: m[3] });
    });
    return out.sort(function (a, b) { return a.day - b.day; });
  }
  function priceOf(o) { return Math.max(0, (num(o.materials) + num(o.labor) + num(o.other)) * (1 + num(o.margin) / 100) - num(o.discountAmount)); }

  // jobs: [{ id, c: arc_v3 record, stage: 6-stage name, repair: bool, qrepair: { quoteId: true } }]
  function items(jobs, today) {
    var out = [];
    jobs.forEach(function (j) {
      var c = j && j.c;
      if (!c || j.stage === 'Declined' || j.stage === 'Closed') return;
      var log = Array.isArray(c.activityLog) ? c.activityLog : [], docs = [];
      var open = j.stage === 'Lead' || j.stage === 'Inspected' || j.stage === 'Proposed';
      if (open && c.arcNum && !signed(c.sig)) docs.push({ key: 'proposal', num: c.arcNum, word: 'Proposal', repair: !!j.repair, obj: c, title: '', proposed: j.stage === 'Proposed' && priceOf(c) > 0 });
      (Array.isArray(c.quotes) ? c.quotes : []).forEach(function (q) {
        if (!q || !q.id || !q.num || q.status === 'Accepted' || q.status === 'Declined' || signed(q.sig)) return;
        docs.push({ key: 'q:' + q.id, num: q.num, word: 'Quote', repair: !!(j.qrepair && j.qrepair[q.id]), obj: q, title: q.title || '', proposed: q.status === 'Sent' });
      });
      docs.forEach(function (d) {
        var sent = sentOf(log, d.num, d.key === 'proposal', today);
        if (!sent && !d.proposed) return;   // never went out
        if (sent > today) sent = today;
        var done = sent ? touchesOf(log, d.num, sent, today) : [];
        var last = done.reduce(function (m, t) { return Math.max(m, t.day); }, 0);
        var cold = last >= 14, age = sent ? days(sent, today) : null, due = 0, next = null;
        if (!cold && age != null) {
          DAYS.forEach(function (x) { if (age >= x && x > last) due = x; });
          if (!due) for (var k = 0; k < DAYS.length; k++) if (DAYS[k] > last && DAYS[k] > age) { next = { day: DAYS[k], date: plus(sent, DAYS[k]) }; break; }
        }
        out.push({ id: j.id, key: d.key, num: d.num, word: d.word, title: d.title, what: d.repair ? 'repair quote' : d.word === 'Quote' ? 'quote' : 'proposal',
          sent: sent, age: age, level: age == null ? 'new' : age >= 7 ? 'late' : age >= 3 ? 'warn' : 'new',
          done: done, due: due, next: next, cold: cold, price: priceOf(d.obj) });
      });
    });
    // Oldest first; a quote with no sent date on file goes on top so it gets one
    return out.sort(function (a, b) { return (a.sent || '0') < (b.sent || '0') ? -1 : (a.sent || '0') > (b.sent || '0') ? 1 : 0; });
  }

  // Drafts in Orlando's voice (Chris Voss tactics, never pushy). He can edit every word before it goes.
  var TACTIC = {
    3: 'A label and a "what" question: it invites their questions without pressure.',
    7: 'Says the awkward part first, then a question that is safe to answer "no".',
    14: 'A clear, respectful "have you set it aside?" so a no is easy to give.'
  };
  function draft(it, c, day) {
    var first = String(c.first || '').trim() || 'there';
    var full = [c.first, c.last].filter(Boolean).join(' ') || 'Customer';
    var addr = String(c.address || '').trim(), what = it.what;
    var subject = full + ', your Agency Roofing Co. ' + what + (addr ? ' for ' + addr : '') + ' · ' + it.num;
    var sign = '\n\nOrlando\nAgency Roofing Co.\n' + PHONE;
    var body, text;
    if (day === 3) {
      body = 'Hi ' + first + ',\n\nThank you again for the chance to put together your ' + what + (addr ? ' for ' + addr : '') + '. ' +
        'It seems like there may be a few things to weigh before you decide, and that\'s completely fair.\n\n' +
        'What questions can I answer for you? Please take your time.' + sign;
      text = 'Hi ' + first + ', it seems like there may be a few things to weigh on your ' + what + '. What questions can I answer for you? – Orlando, Agency Roofing Co.';
    } else if (day === 7) {
      body = 'Hi ' + first + ',\n\nYou may feel like I\'m chasing you on this, and that\'s the last thing I want.\n\n' +
        'Would it be a bad idea to find ten minutes this week to go over your ' + what + ' (' + it.num + ') together? ' +
        'If something in it doesn\'t fit, I\'d rather know so I can make it right.' + sign;
      text = 'Hi ' + first + ', would it be a bad idea to find ten minutes this week to go over your ' + what + '? If something doesn’t fit, I’d rather know. – Orlando, Agency Roofing Co.';
    } else {
      body = 'Hi ' + first + ',\n\nIt looks like the timing on the roof may not be right just yet, and that\'s okay.\n\n' +
        'Have you set the project aside for now? Either answer helps me plan, and I\'m here whenever you\'re ready.' + sign;
      text = 'Hi ' + first + ', have you set the roof project aside for now? Either answer helps, and I’m here whenever you’re ready. – Orlando, Agency Roofing Co.';
    }
    return { subject: subject, body: body, text: text, tactic: TACTIC[day] || '' };
  }
  function touchMsg(n, day, how) { return 'Quote follow-up · ' + n + ' · day ' + day + ' · ' + how; }
  function setMsg(n, d) { return 'Quote sent date set: ' + n + ' went out ' + d + ' (Job Board)'; }
  return { items: items, draft: draft, logDate: logDate, touchMsg: touchMsg, setMsg: setMsg, DAYS: DAYS };
})();
/* QUOTES-WAITING:END */

if (typeof module !== 'undefined') module.exports = { QW: QW, toJobs_: toJobs_, digest_: digest_, build_: build_, sendMorning: sendMorning, sendTest: sendTest };   // tests (Node) only
