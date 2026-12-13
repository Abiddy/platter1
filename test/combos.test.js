// Behavior tests for the combo engine (public/combos.js, compiled from combos.ts).
// Run: npm test   (build first with `npm run compile` if you changed combos.ts)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ctx = {}; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'combos.js'), 'utf8'), ctx);
const { build, qualifies, topUp } = ctx.FoodolCombos;

const item = (id, n, p, k, c, extra = {}) => ({ id, s: k === 'side' ? 'Sides' : 'Plates', n, d: '', p, c, k, pop: 3, on: true, ...extra });
const ITEMS = [
  item('m1', 'Pad Thai', 14, 'main', ['thai'], { t: ['halal'], pop: 5 }),
  item('m2', 'Green Curry', 15, 'main', ['thai'], { pop: 4 }),
  item('m3', 'Club Sandwich', 13, 'main', ['sandwich'], { pop: 4 }),
  item('m4', 'Veggie Wrap', 12, 'main', ['sandwich'], { t: ['vegetarian'] }),
  item('s1', 'Spring Rolls', 6, 'side', ['thai']),
  item('s2', 'Fries', 5, 'side', ['sandwich']),
  item('d1', 'Thai Iced Tea', 4, 'drink', ['thai'], { pop: 5 }),
];
const FREE = { on: true, min: 20, grace: 0.5 };

test('returns combos and never more than the five roles', () => {
  const out = build(ITEMS, 1, ['thai'], FREE.min, { hour: 12 });
  assert.ok(out.length >= 1 && out.length <= 5);
  for (const c of out) assert.ok(c.lines.length > 0 && c.total > 0);
});

test('the same inputs give the same combos (deterministic)', () => {
  const a = build(ITEMS, 1, ['thai'], 20, { hour: 12, seed: 7 });
  const b = build(ITEMS, 1, ['thai'], 20, { hour: 12, seed: 7 });
  assert.deepEqual(a, b);
});

test('the free item is never sold inside a combo', () => {
  const out = build(ITEMS, 1, ['thai', 'sandwich'], 20, { hour: 12, freeName: 'Thai Iced Tea', freeIds: ['d1'] });
  for (const c of out) assert.ok(!c.lines.some((l) => l.i.id === 'd1'));
});

test('items that are switched off never appear', () => {
  const items = ITEMS.map((i) => (i.id === 'm1' ? { ...i, on: false } : i));
  for (const c of build(items, 1, ['thai'], 20, { hour: 12 })) assert.ok(!c.lines.some((l) => l.i.id === 'm1'));
});

test('halal guests only get halal-tagged mains', () => {
  const out = build(ITEMS, 1, ['thai'], 20, { hour: 12, prefs: ['halal'] });
  assert.ok(out.length >= 1);
  for (const c of out) for (const l of c.lines) if (l.i.k === 'main') assert.ok((l.i.t || []).includes('halal'));
});

test('library plates are scored: a time-slot match outranks a mismatch', () => {
  const library = [
    { id: 'A', n: 'Lunch plate', items: [{ id: 'm1', q: 1 }], cr: ['thai'], tm: ['midday'], w: 0, why: '', src: 'ai', on: true },
    { id: 'B', n: 'Dinner plate', items: [{ id: 'm2', q: 1 }], cr: ['thai'], tm: ['evening'], w: 0, why: '', src: 'ai', on: true },
  ];
  const out = build(ITEMS, 1, ['thai'], 0, { hour: 12, library });
  assert.equal(out[0].lib[0], 'A');
});

test('learned pick rate (shown vs picked) moves a plate up', () => {
  const library = ['A', 'B'].map((id, n) => ({ id, n: 'Plate ' + id, items: [{ id: n ? 'm2' : 'm1', q: 1 }], cr: ['thai'], tm: [], w: 0, why: '', src: 'ai', on: true }));
  const out = build(ITEMS, 1, ['thai'], 0, { hour: 12, library, stats: { A: [40, 4], B: [40, 38] } });
  assert.equal(out[0].lib[0], 'B');
});

test('qualifies() allows the grace amount', () => {
  assert.equal(qualifies(19.5, FREE), true);
  assert.equal(qualifies(19.49, FREE), false);
  assert.equal(qualifies(5, { on: false, min: 1 }), false);
});

test('topUp() picks the cheapest side that closes the gap, else the biggest', () => {
  assert.equal(topUp(ITEMS, 15, FREE).id, 's2'); // gap 4.5 -> the $5 side is the cheapest that covers it
  assert.equal(topUp(ITEMS, 2, FREE).id, 's1'); // gap 17.5 -> nothing covers it -> the priciest side ($6)
});
