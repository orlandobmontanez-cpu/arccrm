// Supabase answers an upsert of an existing row with 200 + empty body (Prefer: return=minimal).
// iPhone Safari threw "The string did not match the expected pattern." on r.json() and the change stayed "waiting".
// Run: node tests/sync-empty-200.test.js   (plain Node, fake localStorage + fake Supabase)
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'arcsync.js'), 'utf8');

function run(postStatus) {
  const store = {};
  function Storage() {}
  Storage.prototype.getItem = function (k) { return k in store ? store[k] : null; };
  Storage.prototype.setItem = function (k, v) { store[k] = String(v); };
  Storage.prototype.removeItem = function (k) { delete store[k]; };
  Storage.prototype.key = function (i) { return Object.keys(store)[i] || null; };
  Object.defineProperty(Storage.prototype, 'length', { get() { return Object.keys(store).length; } });
  const LS = new Storage();
  store.arc_auth = JSON.stringify({ access: 't', refresh: 'r', exp: Date.now() + 3600e3, email: 'pat@example.com', uid: 'u1' });
  store.arc_settings = JSON.stringify({ payLink: 'https://example.com/pay', taxRates: [{ city: 'Albuquerque', rate: 7.3125 }] });
  const posts = [];
  const resp = (status, body) => ({ ok: status < 300, status, text: async () => body, json: async () => {
    if (!body.trim()) throw new SyntaxError('The string did not match the expected pattern.'); return JSON.parse(body); } });
  const win = {
    localStorage: LS, navigator: { onLine: true }, document: { visibilityState: 'hidden', addEventListener() {} },
    addEventListener() {}, dispatchEvent() {}, CustomEvent: function () {}, setTimeout: () => 0, clearTimeout() {}, setInterval() {},
    fetch: async (url, o) => {
      if ((o.method || 'GET') === 'GET') return resp(200, '[]');
      posts.push(url); return resp(postStatus, '');
    }
  };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, { Storage, Object, JSON, Math, Date, Promise, String, Array, Error, console }));
  vm.runInContext(src, ctx);
  return ctx.ARCSync.syncNow().then(() => ({ st: ctx.ARCSync.status(), posts }));
}

let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS ' : 'FAIL ') + name); ok ? pass++ : fail++; }
(async () => {
  for (const code of [200, 201, 204]) {
    const { st, posts } = await run(code);
    check(`upsert answered ${code} + empty body: no sync error (got "${st.error}")`, st.error === '');
    check(`upsert answered ${code}: nothing left waiting (pending ${st.pending})`, st.pending === 0);
    check(`upsert answered ${code}: settings pushed`, posts.some(u => /arc_records/.test(u)));
  }
  console.log(`\nsync-empty-200: ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})();
