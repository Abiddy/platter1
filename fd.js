// FoodDecks (the iPhone app): places, admin-posted combo posts, likes, comments, pickup passes.
// Data: DATA_DIR/fooddecks.json  { places:[], posts:[], likes:{postId:[device]}, comments:{postId:[...]}, passes:{code:{...}} }
//
// A place is a restaurant shown in the app. It can be linked to a Foodol restaurant (slug), which lets the
// admin pick items (with photos) from its menu. Partners give a free item with a pickup pass; everyone else
// gets an "Order on DoorDash" link.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function makeFD(ctx) {
  const { DATA_DIR, send, readBody, isAdmin, writeJSON, getRestaurants } = ctx;
  const FILE = path.join(DATA_DIR, 'fooddecks.json');
  const clean = (s, n = 80) => String(s ?? '').trim().slice(0, n);
  const money = (v) => Math.max(0, Math.min(9999, Math.round((+v || 0) * 100) / 100));
  const id = () => crypto.randomBytes(5).toString('hex');
  const okDevice = (d) => /^[A-Za-z0-9-]{8,64}$/.test(String(d || ''));
  const abs = (u) => !u ? '' : /^https?:/.test(u) ? u : 'https://www.foodol.app' + u;

  let db = { places: [], posts: [], likes: {}, comments: {}, passes: {} };
  try { if (fs.existsSync(FILE)) db = { ...db, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch (e) { console.error('fooddecks.json unreadable', e.message); }
  const save = () => writeJSON(FILE, db);

  // First run: seed Crepe Heaven as a partner with two posts from its saved combos, so the feed isn't empty.
  if (!db.places.length) {
    const ch = getRestaurants().find((r) => r.slug === 'crepe-heaven');
    if (ch) {
      const f = (ch.menu && ch.menu.free) || {};
      db.places.push({ id: 'crepe-heaven', name: ch.name, city: 'Lawndale', addr: ch.addr || '', lat: 33.8887, lng: -118.3534,
        slug: 'crepe-heaven', partner: true, free: f.on ? clean(f.name, 40) : 'Latte', min: 20, doordash: '', color: '#16A34A', on: true });
      const by = new Map((ch.menu.items || []).map((i) => [i.id, i]));
      let n = 0;
      for (const pl of (ch.menu.library || [])) {
        const its = pl.items.map((x) => by.get(x.id)).filter(Boolean);
        if (its.length < 2 || its.length !== pl.items.length || !its.every((i) => i.img)) continue;
        db.posts.push({ id: id(), place: 'crepe-heaven', caption: String(pl.n || 'A good combo').replace(/^./, (c) => c.toUpperCase()),
          items: its.map((i) => ({ ref: i.id, n: i.n, p: i.p, img: i.img })), at: new Date(Date.now() - n * 3600e3).toISOString(), on: true });
        if (++n >= 2) break;
      }
      save();
    }
  }

  // Partner perk: one free item on your FIRST visit to each partner, with an order of `min` or more.
  const perkUsed = (device, placeId) => !!device && Object.values(db.passes).some((x) => x.device === device && x.place === placeId && x.redeemedAt);
  // Listed restaurants show up in the app as non-partner places.
  { let ch = false;
    for (const r of getRestaurants().filter((x) => x.listing)) {
      const have = db.places.find((x) => x.slug === r.slug || x.id === r.slug);
      if (have) { if (!have.partner) { const up = { name: r.name, city: r.city || '', addr: r.addr || '', lat: r.lat ?? null, lng: r.lng ?? null, doordash: r.doordash || '', cuisine: r.cuisine || '' }; if (JSON.stringify(up) !== JSON.stringify({ name: have.name, city: have.city, addr: have.addr, lat: have.lat, lng: have.lng, doordash: have.doordash, cuisine: have.cuisine })) { Object.assign(have, up); ch = true; } } continue; }
      db.places.push({ id: r.slug, name: r.name, city: r.city || '', addr: r.addr || '', lat: r.lat ?? null, lng: r.lng ?? null, slug: r.slug, partner: false, free: '', doordash: r.doordash || '', website: r.website || '', cuisine: r.cuisine || '', color: '#3f4a42', on: true });
      ch = true;
    }
    if (ch) save(); }
  const placeOut = (pl, device) => ({ id: pl.id, name: pl.name, city: pl.city, addr: pl.addr, lat: pl.lat, lng: pl.lng, partner: !!pl.partner,
    slug: pl.slug || '', min: pl.partner ? (pl.min ?? 20) : 0, perkUsed: pl.partner ? perkUsed(device, pl.id) : false,
    free: pl.partner ? pl.free || '' : '', doordash: pl.doordash || ('https://www.doordash.com/search/store/' + encodeURIComponent(pl.name + ' ' + (pl.city || '')) + '/'),
    color: pl.color || '#3f4a42', initials: pl.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() });
  const postOut = (po, device) => {
    const likes = db.likes[po.id] || [];
    return { id: po.id, place: po.place, caption: po.caption, at: po.at,
      items: po.items.map((i) => ({ name: i.n, price: i.p, img: abs(i.img), emoji: i.emoji || '' })),
      total: Math.round(po.items.reduce((t, i) => t + (+i.p || 0), 0) * 100) / 100,
      likes: likes.length, liked: device ? likes.includes(device) : false, comments: (db.comments[po.id] || []).length };
  };
  // Every combo on Foodol becomes a post in the app's feed (one per library combo, for places in the app).
  const EMOJI = [[/musubi|onigiri/i,'🍙'],[/pancake|french toast|waffle/i,'🥞'],[/iced tea|lemonade|soda|coke|cola|agua|juice|water|calpico|sprite|7 ?up/i,'🥤'],[/taco/i,'🌮'],[/burrito|wrap/i,'🌯'],[/quesadilla|tostada|tlayuda|memela|sope/i,'🫓'],[/ramen|soba|udon|noodle|saimin|pho|pad |kee mao|khao soi|tantan/i,'🍜'],
    [/curry|masala|korma|qorma|karahi|nehari|haleem|palak|dal|daal|chana|channa|mole|coloradito/i,'🍛'],[/biryani|pulao|fried rice|chaufa|rice/i,'🍚'],[/naan|paratha|roti|pita|bread|toast/i,'🫓'],
    [/kabob|kabab|kebab|seekh|tikka|tandoori|satay|skewer/i,'🍢'],[/chicken|pollo|katsu|karaage|karage|wings|tenders/i,'🍗'],[/burger/i,'🍔'],[/cheesesteak|hoagie|sandwich|sub|bun|meatball|parmesan/i,'🥪'],
    [/fries|chips|yuca/i,'🍟'],[/onion ring/i,'🧅'],[/shrimp|camaron|tempura|tendon/i,'🍤'],[/fish|ceviche|salmon|mahi|mariscos|coctel|poke/i,'🐟'],[/salad|fatoush|papaya|slaw/i,'🥗'],
    [/soup|aguadito|pozole|caldo|tom /i,'🍲'],[/samosa|pakora|empanada|dumpling|gyoza|egg roll|fresh roll|spring roll|wonton|molote/i,'🥟'],[/hummus|baba|dolma|guac/i,'🥙'],
    [/egg|scramble|breakfast/i,'🍳'],[/pancake|french toast|waffle/i,'🥞'],[/steak|beef|lomo|asada|carne|barbacoa|kalbi/i,'🥩'],[/pork|kalua|chashu|chasu|carnitas|pibil|spam/i,'🍖'],
    [/lassi|shake|smoothie|boba|milk tea|thai tea|horchata/i,'🥤'],[/coffee|chai|tea|cafe|olla/i,'☕'],[/soda|coke|cola|lemonade|agua|juice|water|calpico|beer|drink/i,'🥤'],
    [/cake|cheesecake|leches|flan|pudding|kheer|halwa|jamun|baklava|malasada|alfajor|churro|sticky rice|kulfi|rasmalai|tastykake|kandy|krimpet/i,'🍰'],[/edamame|vegetable|veggie|palak/i,'🥬']];
  const emojiFor = (i) => { for (const [re, e] of EMOJI) if (re.test(i.n)) return e; return i.k === 'drink' ? '🥤' : i.k === 'side' ? '🍽️' : '🍽️'; };
  const comboPostId = (slug, pid) => crypto.createHash('sha1').update('combo:' + slug + ':' + pid).digest('hex').slice(0, 12);
  let comboCache = { at: 0, list: [] };
  function comboPosts() {
    if (Date.now() - comboCache.at < 60000) return comboCache.list;
    const rs = new Map(getRestaurants().map((r) => [r.slug, r]));
    const perPlace = [];
    for (const pl of db.places.filter((x) => x.on !== false)) {
      const r = rs.get(pl.slug || pl.id); const m = r && r.menu; if (!m || !Array.isArray(m.library)) continue;
      const by = new Map((m.items || []).filter((i) => i.on !== false).map((i) => [i.id, i]));
      const list = [];
      for (const lib of m.library) {
        if (lib.on === false) continue;
        const lines = (lib.items || []).map((x) => ({ i: by.get(x.id), q: +x.q || 1 }));
        if (!lines.length || lines.some((l) => !l.i)) continue;
        const name = String(lib.n || '').replace(/^./, (c) => c.toUpperCase());
        list.push({ id: comboPostId(r.slug, lib.id), place: pl.id, gen: true, caption: name + (lib.why ? ' · ' + lib.why : ''),
          items: lines.map((l) => ({ n: (l.q > 1 ? l.q + '× ' : '') + l.i.n, p: Math.round(l.i.p * l.q * 100) / 100, img: l.i.img || '', emoji: l.i.img ? '' : emojiFor(l.i) })) });
      }
      if (list.length) perPlace.push(list);
    }
    // Round-robin across places so the feed mixes restaurants.
    const out = []; const base = Date.UTC(2026, 0, 1);
    for (let k = 0; perPlace.some((l) => l[k]); k++) for (const l of perPlace) if (l[k]) out.push(l[k]);
    out.forEach((po, n) => { po.at = new Date(base - n * 60000).toISOString(); });
    comboCache = { at: Date.now(), list: out };
    return out;
  }
  const findPost = (pid) => db.posts.find((x) => x.id === pid && x.on !== false) || comboPosts().find((x) => x.id === pid);
  const findPlace = (pid) => db.places.find((x) => x.id === pid);
  const cors = (res) => res.setHeader('Access-Control-Allow-Origin', '*');
  const lastComment = new Map();

  return async function handle(req, res, p, url) {
    /* ---------- public, used by the app ---------- */
    if (p === '/api/fd/feed' && req.method === 'GET') {
      cors(res);
      const dev = okDevice(url.searchParams.get('device')) ? url.searchParams.get('device') : '';
      const places = db.places.filter((x) => x.on !== false);
      const live = new Set(places.map((x) => x.id));
      const posts = db.posts.filter((x) => x.on !== false && live.has(x.place)).sort((a, b) => b.at.localeCompare(a.at)).concat(comboPosts().filter((x) => live.has(x.place))).map((x) => postOut(x, dev));
      send(res, 200, { places: places.map((x) => placeOut(x, dev)), posts, at: new Date().toISOString() }); return true;
    }
    let m = p.match(/^\/api\/fd\/posts\/([a-f0-9]+)\/(like|comments)$/);
    if (m) {
      cors(res);
      const po = findPost(m[1]); if (!po) { send(res, 404, { error: 'post not found' }); return true; }
      if (m[2] === 'like' && req.method === 'POST') {
        const b = await readBody(req); if (!okDevice(b.device)) { send(res, 400, { error: 'device' }); return true; }
        const set = new Set(db.likes[po.id] || []); b.on === false ? set.delete(b.device) : set.add(b.device);
        db.likes[po.id] = [...set]; save(); send(res, 200, { likes: set.size, liked: set.has(b.device) }); return true;
      }
      if (m[2] === 'comments' && req.method === 'GET') {
        send(res, 200, { comments: (db.comments[po.id] || []).map((c) => ({ id: c.id, name: c.name, text: c.text, at: c.at })) }); return true;
      }
      if (m[2] === 'comments' && req.method === 'POST') {
        const b = await readBody(req), text = clean(b.text, 280), name = clean(b.name, 30) || 'Someone';
        if (!okDevice(b.device) || !text) { send(res, 400, { error: 'Write something first.' }); return true; }
        if (Date.now() - (lastComment.get(b.device) || 0) < 8000) { send(res, 429, { error: 'Slow down a little.' }); return true; }
        lastComment.set(b.device, Date.now());
        const c = { id: id(), name, text, device: b.device, at: new Date().toISOString() };
        (db.comments[po.id] = db.comments[po.id] || []).push(c); save();
        send(res, 200, { id: c.id, name, text, at: c.at }); return true;
      }
    }
    // Pickup pass: partners only. One live pass per device per place; good for 2 hours; staff tap redeem once.
    if (p === '/api/fd/pass' && req.method === 'POST') {
      cors(res);
      const b = await readBody(req), po = findPost(clean(b.post, 20)), pl = po && findPlace(po.place);
      if (!okDevice(b.device)) { send(res, 400, { error: 'device' }); return true; }
      if (!pl || !pl.partner) { send(res, 400, { error: 'This restaurant isn’t a FoodDecks Partner.' }); return true; }
      const now = Date.now();
      if (perkUsed(b.device, pl.id)) { send(res, 409, { error: 'You already used your first-visit perk at ' + pl.name + '.' }); return true; }
      let pass = Object.values(db.passes).find((x) => x.device === b.device && x.place === pl.id && !x.redeemedAt && x.exp > now);
      if (pass) pass.post = po.id;
      else {
        let code; do { code = String(crypto.randomInt(1000, 10000)); } while (db.passes[code] && db.passes[code].exp > now);
        pass = db.passes[code] = { code, device: b.device, place: pl.id, post: po.id, free: pl.free, min: pl.min ?? 20, at: new Date().toISOString(), exp: now + 2 * 3600e3 };
      }
      for (const [k, v] of Object.entries(db.passes)) if (v.exp < now - 30 * 864e5) delete db.passes[k];
      save(); send(res, 200, passOut(pass)); return true;
    }
    m = p.match(/^\/api\/fd\/pass\/(\d{4})(\/redeem)?$/);
    if (m) {
      cors(res);
      const pass = db.passes[m[1]];
      const dev = m[2] ? (await readBody(req)).device : url.searchParams.get('device');
      if (!pass || pass.device !== dev) { send(res, 404, { error: 'Pass not found.' }); return true; }
      if (m[2] && req.method === 'POST') {
        if (pass.redeemedAt) { send(res, 409, { error: 'Already redeemed.', ...passOut(pass) }); return true; }
        if (pass.exp < Date.now()) { send(res, 410, { error: 'This pass expired. Make a new one.' }); return true; }
        pass.redeemedAt = new Date().toISOString(); save();
      }
      send(res, 200, passOut(pass)); return true;
    }

    /* ---------- admin ---------- */
    if (p === '/admin/fooddecks') { send(res, 200, fs.readFileSync(path.join(__dirname, 'public', 'fooddecks.html'), 'utf8'), 'text/html; charset=utf-8'); return true; }
    if (!p.startsWith('/api/admin/fd')) return false;
    if (!isAdmin(req)) { send(res, 401, { error: 'login needed' }); return true; }
    if (p === '/api/admin/fd' && req.method === 'GET') {
      const menus = getRestaurants().map((r) => ({ slug: r.slug, name: r.name, addr: r.addr || '',
        items: ((r.menu && r.menu.items) || []).filter((i) => i.p > 0).map((i) => ({ id: i.id, n: i.n, p: i.p, img: i.img || '' })) }));
      const comments = [];
      for (const [pid, list] of Object.entries(db.comments)) for (const c of list) comments.push({ post: pid, ...c, device: undefined });
      comments.sort((a, b) => b.at.localeCompare(a.at));
      const passes = Object.values(db.passes).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 100).map((x) => ({ code: x.code, place: x.place, free: x.free, at: x.at, redeemedAt: x.redeemedAt || null }));
      send(res, 200, { places: db.places, posts: db.posts.map((x) => ({ ...x, likes: (db.likes[x.id] || []).length, comments: (db.comments[x.id] || []).length })), menus, comments: comments.slice(0, 200), passes });
      return true;
    }
    // Find restaurants near an area with OpenStreetMap (Overpass API): free, no key, data under ODbL.
    if (p === '/api/admin/fd/discover' && req.method === 'GET') {
      const lat = +url.searchParams.get('lat'), lng = +url.searchParams.get('lng');
      const radius = Math.max(300, Math.min(8000, +url.searchParams.get('r') || 3200));
      const q = clean(url.searchParams.get('q'), 40).toLowerCase();
      if (!isFinite(lat) || !isFinite(lng)) { send(res, 400, { error: 'Pick an area.' }); return true; }
      const ql = `[out:json][timeout:25];nwr["amenity"~"^(restaurant|cafe|fast_food|ice_cream)$"]["name"](around:${radius},${lat},${lng});out center tags 400;`;
      let data;
      try {
        const r = await fetch('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Foodol/1.0 (foodol.app)' }, body: 'data=' + encodeURIComponent(ql) });
        if (!r.ok) throw new Error('overpass ' + r.status);
        data = await r.json();
      } catch (e) { console.error('discover', e.message); send(res, 502, { error: 'Map search is busy. Try again in a minute.' }); return true; }
      const have = new Set(db.places.map((x) => x.osm).filter(Boolean));
      const haveNames = new Set(db.places.map((x) => x.name.toLowerCase()));
      const rad = (d) => d * Math.PI / 180;
      const miles = (a, b) => { const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng); const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2; return 3958.8 * 2 * Math.asin(Math.sqrt(h)); };
      const out = [];
      for (const el of (data.elements || [])) {
        const t = el.tags || {}, la = el.lat ?? (el.center && el.center.lat), lo = el.lon ?? (el.center && el.center.lon);
        if (!t.name || la == null) continue;
        const cuisine = String(t.cuisine || '').replace(/_/g, ' ').replace(/;/g, ', ');
        if (q && !(t.name.toLowerCase().includes(q) || cuisine.toLowerCase().includes(q) || String(t.amenity).includes(q))) continue;
        const osm = el.type[0] + el.id;
        const addr = [[t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' '), t['addr:city']].filter(Boolean).join(', ');
        out.push({ osm, name: t.name, kind: t.amenity, cuisine, addr, city: t['addr:city'] || '', lat: la, lng: lo,
          website: t.website || t['contact:website'] || '', phone: t.phone || t['contact:phone'] || '',
          chain: !!(t.brand || t['brand:wikidata']), mi: Math.round(miles({ lat, lng }, { lat: la, lng: lo }) * 10) / 10,
          added: have.has(osm) || haveNames.has(t.name.toLowerCase()) });
      }
      out.sort((a, b) => a.chain - b.chain || a.mi - b.mi);
      send(res, 200, { results: out.slice(0, 300), count: out.length }); return true;
    }
    if (p === '/api/admin/fd/places' && req.method === 'POST') {
      const b = await readBody(req);
      const name = clean(b.name, 60); if (!name) { send(res, 400, { error: 'Give it a name.' }); return true; }
      let pl = b.id && findPlace(clean(b.id, 40));
      if (!pl) { pl = { id: (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'place') + (findPlace(name.toLowerCase().replace(/[^a-z0-9]+/g, '-')) ? '-' + id().slice(0, 4) : ''), on: true }; db.places.push(pl); }
      Object.assign(pl, { name, city: clean(b.city, 40), addr: clean(b.addr, 120), slug: clean(b.slug, 40), partner: !!b.partner, free: clean(b.free, 40), min: Math.max(0, Math.min(200, Math.round(+b.min || 0))) || 20,
        doordash: /^https:\/\/(www\.)?doordash\.com\//.test(b.doordash || '') ? clean(b.doordash, 300) : '',
        lat: b.lat === '' || b.lat == null ? null : +b.lat, lng: b.lng === '' || b.lng == null ? null : +b.lng, color: /^#[0-9a-fA-F]{6}$/.test(b.color || '') ? b.color : (pl.color || '#3f4a42'), on: b.on !== false,
        osm: clean(b.osm, 30) || pl.osm || '', website: /^https?:\/\//.test(b.website || '') ? clean(b.website, 300) : (pl.website || ''), cuisine: clean(b.cuisine, 60) || pl.cuisine || '', phone: clean(b.phone, 30) || pl.phone || '' });
      save(); send(res, 200, pl); return true;
    }
    m = p.match(/^\/api\/admin\/fd\/places\/([a-z0-9-]+)$/);
    if (m && req.method === 'DELETE') {
      db.places = db.places.filter((x) => x.id !== m[1]); db.posts = db.posts.filter((x) => x.place !== m[1]); save(); send(res, 200, { ok: true }); return true;
    }
    if (p === '/api/admin/fd/posts' && req.method === 'POST') {
      const b = await readBody(req), pl = findPlace(clean(b.place, 40));
      if (!pl) { send(res, 400, { error: 'Pick a restaurant.' }); return true; }
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 8).map((i) => ({ ref: clean(i.ref, 40), n: clean(i.n, 60), p: money(i.p), img: clean(i.img, 300), emoji: clean(i.emoji, 8) })).filter((i) => i.n);
      if (items.length < 1) { send(res, 400, { error: 'Add at least one item.' }); return true; }
      let po = b.id && db.posts.find((x) => x.id === b.id);
      if (!po) { po = { id: id(), at: new Date().toISOString() }; db.posts.push(po); }
      Object.assign(po, { place: pl.id, caption: clean(b.caption, 200), items, on: b.on !== false });
      save(); send(res, 200, po); return true;
    }
    m = p.match(/^\/api\/admin\/fd\/posts\/([a-f0-9]+)$/);
    if (m && req.method === 'DELETE') {
      db.posts = db.posts.filter((x) => x.id !== m[1]); delete db.likes[m[1]]; delete db.comments[m[1]]; save(); send(res, 200, { ok: true }); return true;
    }
    m = p.match(/^\/api\/admin\/fd\/comments\/([a-f0-9]+)\/([a-f0-9]+)$/);
    if (m && req.method === 'DELETE') {
      db.comments[m[1]] = (db.comments[m[1]] || []).filter((c) => c.id !== m[2]); save(); send(res, 200, { ok: true }); return true;
    }
    send(res, 404, { error: 'not found' }); return true;
  };

  function passOut(x) {
    const pl = findPlace(x.place), po = db.posts.find((y) => y.id === x.post);
    return { code: x.code, min: x.min ?? 20, place: pl ? placeOut(pl, x.device) : null, post: po ? postOut(po) : null, free: x.free, at: x.at, expiresAt: new Date(x.exp).toISOString(), redeemedAt: x.redeemedAt || null };
  }
};
