// End-to-end checks against a real server process with a throwaway data directory.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const PORT = 4300 + Math.floor(Math.random() * 500), B = `http://127.0.0.1:${PORT}`;
let proc;
const call = async (method, url, body, cookie) => {
  const r = await fetch(B + url, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, json, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};

test.before(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'foodol-test-'));
  proc = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR: data, ADMIN_PASSWORD: 'adminpw', SESSION_SECRET: 'test-secret' } });
  for (let i = 0; i < 60; i++) { try { await fetch(B + '/privacy'); return; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
test.after(() => proc && proc.kill());

test('one-time codes: an order can be redeemed once, then returns 409', async () => {
  const o = await call('POST', '/api/order', { r: 'sausalido', items: [{ n: 'Crepe', q: 2, p: 7.5 }], title: 'Test' });
  assert.equal(o.status, 200);
  assert.match(o.json.code, /^\d{4}$/);
  assert.equal(o.json.total, 15);
  assert.equal((await call('POST', `/api/order/${o.json.id}/redeem`)).status, 200);
  assert.equal((await call('POST', `/api/order/${o.json.id}/redeem`)).status, 409);
});

test('an order with no items is rejected', async () => {
  assert.equal((await call('POST', '/api/order', { r: 'sausalido', items: [] })).status, 400);
});

test('admin and owner endpoints need a signed session cookie', async () => {
  assert.equal((await call('GET', '/api/admin/restaurants')).status, 401);
  assert.equal((await call('GET', '/api/portal/data')).status, 401);
  const bad = await call('POST', '/api/admin/login', { password: 'wrong' });
  assert.ok(bad.status >= 400 && !bad.cookie);
  const ok = await call('POST', '/api/admin/login', { password: 'adminpw' });
  assert.equal(ok.status, 200);
  assert.equal((await call('GET', '/api/admin/restaurants', null, ok.cookie)).status, 200);
  assert.equal((await call('GET', '/api/admin/restaurants', null, ok.cookie.slice(0, -2) + 'xx')).status, 401); // tampered signature
});

test('owners: create a restaurant, log in, and a wrong password is refused', async () => {
  const admin = await call('POST', '/api/admin/login', { password: 'adminpw' });
  const made = await call('POST', '/api/admin/restaurants', { name: 'Test Cafe', slug: 'test-cafe', email: 'o@t.co', password: 'password123' }, admin.cookie);
  assert.equal(made.status, 200);
  assert.equal((await call('POST', '/api/portal/login', { slug: 'test-cafe', email: 'o@t.co', password: 'nope' })).status, 401);
  const login = await call('POST', '/api/portal/login', { slug: 'test-cafe', email: 'o@t.co', password: 'password123' });
  assert.equal(login.status, 200);
  assert.equal((await call('GET', '/api/portal/data', null, login.cookie)).status, 200);
});

test('reserved or duplicate restaurant link names are refused', async () => {
  const admin = await call('POST', '/api/admin/login', { password: 'adminpw' });
  assert.equal((await call('POST', '/api/admin/restaurants', { name: 'X', slug: 'admin' }, admin.cookie)).status, 400);
  assert.equal((await call('POST', '/api/admin/restaurants', { name: 'Y', slug: 'sausalido' }, admin.cookie)).status, 400);
});

test('online ordering is a 404 for a restaurant with no POS connected', async () => {
  assert.equal((await call('POST', '/api/pay/quote', { r: 'sausalido', items: [] })).status, 404);
});
