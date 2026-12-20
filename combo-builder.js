// Combo builder: turns a restaurant menu into up to ~20 combos that make sense, using fixed rules.
//
// Item fields used (from seed menus):
//   n name · p price · k 'main' | 'side' | 'dessert' | 'drink' · c cravings (e.g. ['tacos'])
//   meal 'am' (breakfast only) | 'all' (default) · taste 'sweet' | 'savory' (default savory for mains)
//   q how many make one serving (e.g. 3 for single tacos) · share true for sides good to share · pop 1-5
//   needs 'carb' on a main that must come with bread or rice (curries) · carb true on naan, rice, tortillas
//
// Rules
//   • One main plus at least one add-on (side, dessert or drink). Never two mains in a solo combo.
//   • At most one drink per person and one dessert per combo.
//   • Breakfast-only items only pair with breakfast-friendly items; breakfast drinks (coffee, juice) only with breakfast mains.
//   • A sweet main never gets a dessert or a sweet side.
//   • Sides must fit the main: same craving, or a side with no craving (fries, rice, chips).
//   • A main that needs a carb (a curry) always comes with naan or rice.
//   • A vegetarian main only gets vegetarian sides (or plain bread / rice).
//   • Price tiers: quick bite < $15 · regular $15–25 · hungry $25–40 · for two $30–60.
//   • Variety: a main appears in at most 2 combos (3 on small menus), a side in 4, a drink in 5. No repeat item sets.

const TIERS = [
  { id: 'quick', label: 'Quick bite', lo: 0, hi: 15, share: 0.25 },
  { id: 'regular', label: 'Regular', lo: 15, hi: 25, share: 0.4 },
  { id: 'hungry', label: 'Hungry', lo: 25, hi: 40, share: 0.15 },
  { id: 'two', label: 'For two', lo: 30, hi: 60, share: 0.2 },
];

const lc = (s) => String(s || '').trim();
const short = (s) => lc(s).replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();

function build(items, opts = {}) {
  const max = opts.max || 20;
  const minSpend = opts.minSpend || 0; // partners: at least half the combos reach this
  const all = items.filter((i) => i.on !== false && i.p > 0).map((i) => ({ ...i, meal: i.meal || 'all', taste: i.taste || (i.k === 'dessert' ? 'sweet' : 'savory'), q: Math.max(1, i.q || 1), pop: i.pop || 3 }));
  const byPop = (a, b) => b.pop - a.pop || a.p - b.p;
  const mains = all.filter((i) => i.k === 'main').sort(byPop);
  const sides = all.filter((i) => i.k === 'side').sort(byPop);
  const desserts = all.filter((i) => i.k === 'dessert').sort(byPop);
  const drinks = all.filter((i) => i.k === 'drink').sort(byPop);
  if (!mains.length) return [];

  const cravingFit = (m, s) => !s.c || !s.c.length || (m.c || []).some((c) => s.c.includes(c));
  const mealFit = (m, x) => (x.meal === 'am' ? m.meal === 'am' : true) && (m.meal === 'am' ? x.meal !== 'pm' : true);
  const veg = (i) => (i.t || []).includes('vegetarian');
  // A vegetarian main only gets vegetarian sides (or plain bread / rice).
  const vegFit = (m, s) => !veg(m) || veg(s) || !!s.carb;
  const sideOk = (m, s) => cravingFit(m, s) && mealFit(m, s) && vegFit(m, s) && !(m.taste === 'sweet' && s.taste === 'sweet');
  const dessertOk = (m, d) => m.taste !== 'sweet' && mealFit(m, d);
  const drinkOk = (m, d) => mealFit(m, d);

  const cap = { main: mains.length <= 6 ? 3 : 2, side: 4, drink: 5, dessert: 4 };
  const used = new Map();
  const seen = new Set();
  const seenPairs = new Set();
  const seenFood = new Set();
  const out = [];
  const count = (i) => used.get(i) || 0;
  const free = (i, kind) => count(i) < cap[kind];
  const total = (lines) => Math.round(lines.reduce((t, l) => t + l.i.p * l.q, 0) * 100) / 100;
  const key = (lines) => lines.map((l) => l.i.id + 'x' + l.q).sort().join('|');
  const tierOf = (t, two) => two ? (t >= 30 && t <= 60 ? 'two' : null) : t < 15 ? 'quick' : t <= 25 ? 'regular' : t <= 40 ? 'hungry' : null;
  const rot = (arr, n) => arr.length ? arr.slice(n % arr.length).concat(arr.slice(0, n % arr.length)) : arr;

  const name = (lines, two) => {
    const m = lines.filter((l) => l.i.k === 'main');
    const rest = lines.filter((l) => l.i.k !== 'main');
    const mName = (l) => (l.q > 1 ? l.q + ' ' : '') + short(l.i.n);
    let s = two ? 'For two: ' + m.map(mName).join(' & ') : mName(m[0]);
    const tail = rest.filter((l) => l.i.k !== 'drink').map((l) => short(l.i.n).toLowerCase());
    const drink = rest.find((l) => l.i.k === 'drink');
    const parts = tail.concat(drink && !two ? [short(drink.i.n).toLowerCase()] : []);
    if (parts.length && (s + ' + ' + parts.join(' + ')).length <= 48) s += ' + ' + parts.join(' + ');
    else if (parts.length && (s + ' + ' + parts[0]).length <= 48) s += ' + ' + parts[0];
    return s.length > 48 ? s.slice(0, 47).replace(/\s+\S*$/, '') + '…' : s;
  };

  function add(lines, two) {
    const t = total(lines), tier = tierOf(t, two);
    if (!tier) return false;
    const k = key(lines);
    const fk = key(lines.filter((l) => l.i.k !== 'drink'));
    if (seen.has(k) || seenFood.has(fk)) return false;
    for (const l of lines) if (!free(l.i, l.i.k)) return false;
    seen.add(k); seenFood.add(fk);
    for (const l of lines) used.set(l.i, count(l.i) + 1);
    const m = lines.find((l) => l.i.k === 'main').i;
    out.push({ tier, total: t, two, lines, main: m });
    return true;
  }
  const L = (i, q) => ({ i, q: q || i.q || 1 });

  // Candidates per main, in a fixed order so results are stable.
  const want = Object.fromEntries(TIERS.map((t) => [t.id, Math.max(1, Math.round(max * t.share))]));
  const have = (id) => out.filter((c) => c.tier === id).length;
  for (let round = 0; round < 4 && out.length < max; round++) {
    mains.forEach((m, n) => {
      if (out.length >= max) return;
      const dr = rot(drinks.filter((d) => drinkOk(m, d)), n + round);
      const sd = rot(sides.filter((s) => sideOk(m, s)), n + round);
      const ds = rot(desserts.filter((d) => dessertOk(m, d)), n + round);
      // A main that needs a carb gets one first (naan or rice), and every combo for it includes it.
      const carbs = m.needs === 'carb' ? rot(sd.filter((x) => x.carb), n + round) : [];
      if (m.needs === 'carb' && !carbs.length) return;
      const base = carbs.length ? [L(m), L(carbs[0])] : [L(m)];
      const extra = sd.filter((x) => !(carbs.length && x.carb));
      const tries = [];
      // fuller combos first, then lighter ones; the tier caps keep the mix balanced
      if (extra[0] && dr[0]) tries.push([...base, L(extra[0]), L(dr[0])]);       // main + side + drink
      if (ds[0] && dr[0]) tries.push([...base, L(ds[0]), L(dr[0])]);             // main + dessert + drink
      if (extra[0] && ds[0] && dr[0]) tries.push([...base, L(extra[0]), L(ds[0]), L(dr[0])]); // hungry
      if (extra[0] && extra[1] && dr[0]) tries.push([...base, L(extra[0]), L(extra[1]), L(dr[0])]);
      if (dr[0]) tries.push([...base, L(dr[0])]);                                 // main (+ carb) + drink
      if (extra[0]) tries.push([...base, L(extra[0])]);                           // main + side
      if (ds[0]) tries.push([...base, L(ds[0])]);                                 // main + dessert
      if (!dr.length && extra[0] && ds[0]) tries.push([...base, L(extra[0]), L(ds[0])]); // no drinks on the menu
      if (!dr.length && extra[0] && extra[1]) tries.push([...base, L(extra[0]), L(extra[1])]);
      if (dr.length) tries.push([...base, L(dr.slice().sort((a, b) => a.p - b.p)[0])]); // cheapest drink: quick bite
      // pick the candidate whose price tier is most under-filled; ties keep the order above
      const gap = (lines) => { const t = tierOf(total(lines), false); return t ? want[t] - have(t) : -99; };
      tries.sort((a, b) => gap(b) - gap(a));
      for (const lines of tries) {
        const t = total(lines), tier = tierOf(t, false);
        if (tier && have(tier) < want[tier] && add(lines, false)) break;
      }
      // for two: this main + another main of the same craving, a shared side, two drinks
      if (have('two') < want.two) {
        const m2 = mains.find((x) => x !== m && free(x, 'main') && x.meal === m.meal && (m.c || []).some((c) => (x.c || []).includes(c)));
        const needCarb = m.needs === 'carb' || (m2 && m2.needs === 'carb');
        const sh = sides.find((s) => (needCarb ? s.carb : (s.share || s.p >= 5)) && sideOk(m, s) && sideOk(m2 || m, s));
        if (needCarb && !sh) return;
        const pairKey = [m.id, m2 && m2.id].sort().join('+');
        if (m2 && (dr[0] || sh) && !seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          const d2 = dr[1] && drinkOk(m2, dr[1]) ? dr[1] : dr[0];
          const lines = [L(m), L(m2)].concat(sh ? [L(sh)] : []).concat(!dr[0] ? [] : d2 === dr[0] ? [L(dr[0], 2)] : [L(dr[0]), L(d2)]);
          add(lines, true);
        }
      }
    });
  }
  // Fill any space left with whatever valid combos remain, cheapest tier rules still apply.
  if (out.length < max) mains.forEach((m) => {
    for (const d of drinks.filter((d) => drinkOk(m, d))) {
      if (out.length >= max) return;
      for (const s of [null, ...sides.filter((s) => sideOk(m, s))]) {
        if (out.length >= max) return;
        if (m.needs === 'carb' && !(s && s.carb)) continue;
        add([L(m)].concat(s ? [L(s)] : []).concat([L(d)]), false);
      }
    }
  });
  // Menus with no drinks listed: fill with main + side, or main + dessert.
  if (out.length < max && !drinks.length) mains.forEach((m) => {
    for (const x of [...sides.filter((s) => sideOk(m, s)), ...desserts.filter((d) => m.taste !== 'sweet' && d.meal !== 'am' || m.meal === 'am')]) {
      if (out.length >= max) return;
      if (m.needs === 'carb' && !x.carb) continue;
      add([L(m), L(x)], false);
    }
  });

  // Partners: make sure at least half reach the free-item minimum.
  let combos = out;
  if (minSpend) {
    const hi = combos.filter((c) => c.total >= minSpend), lo = combos.filter((c) => c.total < minSpend);
    combos = hi.concat(lo.slice(0, Math.max(0, hi.length)));
  }
  const order = { regular: 0, quick: 1, two: 2, hungry: 3 };
  combos.sort((a, b) => order[a.tier] - order[b.tier] || (b.main.pop - a.main.pop));
  return combos.slice(0, max).map((c, n) => ({
    id: 'B' + String(n + 1).padStart(2, '0'),
    n: name(c.lines, c.two),
    items: c.lines.map((l) => ({ id: l.i.id, q: l.q })),
    cr: (c.main.c || []).slice(0, 2),
    tm: c.main.meal === 'am' ? ['morning'] : ['midday', 'afternoon', 'evening'],
    w: 0,
    why: TIERS.find((t) => t.id === c.tier).label,
    src: 'ai',
    on: true,
  }));
}

module.exports = { build, TIERS };
