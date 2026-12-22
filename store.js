"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.stats = exports.SCHEMA = exports.mode = void 0;
exports.init = init;
exports.getJSON = getJSON;
exports.setJSON = setJSON;
exports.secret = secret;
exports.lines = lines;
exports.append = append;
exports.flush = flush;
exports.close = close;
// Foodol storage. Two modes, chosen by the DATABASE_URL environment variable:
//   unset  → plain files in DATA_DIR (the original behavior, no dependencies)
//   set    → Postgres. Everything is loaded into memory at startup (init()), reads come
//            from that memory, and every write goes to Postgres through an ordered queue.
//            Files are still written as a backup unless STORE_BACKUP_FILES=0.
// The `pg` package is only loaded in Postgres mode.
const fs = require("fs");
const path = require("path");
const STREAMS = ['orders', 'guests', 'leads', 'contact'];
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATABASE_URL = process.env.DATABASE_URL || '';
const BACKUP_FILES = process.env.STORE_BACKUP_FILES !== '0';
exports.mode = DATABASE_URL ? 'postgres' : 'files';
fs.mkdirSync(DATA_DIR, { recursive: true });
const jsonFile = (name) => path.join(DATA_DIR, name + '.json');
const streamFile = (s) => path.join(DATA_DIR, s + '.jsonl');
exports.SCHEMA = `
create table if not exists kv (
  name text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists events (
  id bigserial primary key,
  stream text not null,
  data jsonb not null,
  at timestamptz not null default now()
);
create index if not exists events_stream_id on events (stream, id);

create or replace view v_restaurants as
  select r->>'slug' as slug, r->>'name' as name, r->>'createdAt' as created_at,
         jsonb_array_length(coalesce(r->'menu'->'items', '[]'::jsonb)) as menu_items,
         (r->'clover') is not null as has_clover, (r->'square') is not null as has_square, r as data
  from kv, jsonb_array_elements(kv.data) r where kv.name = 'restaurants';
create or replace view v_orders as
  select id as event_id, data->'order'->>'id' as order_id, data->'order'->>'r' as restaurant,
         data->'order'->>'code' as code, data->'order'->>'title' as title,
         (data->'order'->>'total')::numeric as total, data->'order'->>'src' as src,
         data->'order'->>'createdAt' as created_at, data->'order' as data
  from events where stream = 'orders' and data->>'type' = 'order';
create or replace view v_redemptions as
  select id as event_id, data->>'id' as order_id, data->>'at' as redeemed_at
  from events where stream = 'orders' and data->>'type' = 'redeem';
create or replace view v_guests as
  select id as event_id, data->>'r' as restaurant, data->>'email' as email,
         data->>'firstSeen' as first_seen, data->>'lastSeen' as last_seen, data as data
  from events where stream = 'guests' and data->>'wipe' is null;
create or replace view v_leads as
  select id as event_id, at, data from events where stream = 'leads';
create or replace view v_contact as
  select id as event_id, at, data from events where stream = 'contact';
`;
// In-memory copy (Postgres mode only).
const kvMem = new Map();
const lineMem = new Map();
let pool = null;
let ready = exports.mode === 'files';
let queue = Promise.resolve();
let failed = 0;
function enqueue(text, values) {
    queue = queue.then(async () => {
        for (let attempt = 1; attempt <= 4; attempt++) {
            try {
                await pool.query(text, values);
                return;
            }
            catch (e) {
                if (attempt === 4) {
                    failed++;
                    console.error('[store] write failed after retries:', e.message);
                }
                else
                    await new Promise((r) => setTimeout(r, 200 * attempt));
            }
        }
    });
}
/** Postgres mode: connect, create tables, load everything into memory. Files mode: nothing to do. */

// First start on an empty database: copy the files in DATA_DIR (the old storage) into Postgres,
// in one transaction, and check the counts. The files are never changed. Without this, an empty
// database would start a blank Foodol and the backup writes would overwrite the old files.
function fileStamp(d) {
    const o = d && d.order;
    for (const v of [d && d.at, o && o.createdAt, d && d.createdAt, d && d.lastSeen, d && d.firstSeen, d && d.doneAt])
        if (typeof v === 'string' && !isNaN(Date.parse(v))) return v;
    return null;
}
async function importFilesIfEmpty() {
    const have = Number((await pool.query('select (select count(*) from kv) + (select count(*) from events) as n')).rows[0].n);
    if (have > 0) return;
    const docs = [];
    for (const name of ['restaurants', 'aliases', 'fooddecks']) {
        const f = jsonFile(name);
        if (fs.existsSync(f)) docs.push([name, JSON.parse(fs.readFileSync(f, 'utf8'))]);
    }
    const sf = path.join(DATA_DIR, 'secret');
    if (fs.existsSync(sf)) docs.push(['secret', fs.readFileSync(sf, 'utf8').trim()]);
    const events = [];
    for (const st of STREAMS) {
        const f = streamFile(st);
        if (!fs.existsSync(f)) continue;
        for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
            if (!line.trim()) continue;
            try { events.push([st, JSON.parse(line)]); } catch { /* skip unreadable line */ }
        }
    }
    if (!docs.length && !events.length) return;
    const c = await pool.connect();
    try {
        await c.query('begin');
        for (const [name, data] of docs)
            await c.query('insert into kv (name, data) values ($1, $2::jsonb)', [name, JSON.stringify(data)]);
        for (const [st, d] of events)
            await c.query('insert into events (stream, data, at) values ($1, $2::jsonb, coalesce($3::timestamptz, now()))', [st, JSON.stringify(d), fileStamp(d)]);
        const n = Number((await c.query('select count(*) as n from events')).rows[0].n);
        if (n !== events.length) throw new Error(`import count mismatch: ${events.length} lines, ${n} rows`);
        await c.query('commit');
        console.log(`[store] first start: copied ${docs.length} documents and ${events.length} events from ${DATA_DIR} into Postgres (files unchanged)`);
    } catch (e) { await c.query('rollback').catch(() => {}); throw e; }
    finally { c.release(); }
}
async function init() {
    if (exports.mode === 'files' || ready) {
        ready = true;
        return;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Pool } = require('pg');
    const ssl = /sslmode=disable|localhost|127\.0\.0\.1|\.railway\.internal/.test(DATABASE_URL) ? undefined : { rejectUnauthorized: false };
    pool = new Pool({ connectionString: DATABASE_URL, ssl, max: 4 });
    await pool.query(exports.SCHEMA);
    await importFilesIfEmpty();
    const kvRows = (await pool.query('select name, data from kv')).rows;
    for (const row of kvRows)
        kvMem.set(String(row.name), row.data);
    for (const s of STREAMS) {
        const rows = (await pool.query('select data from events where stream = $1 order by id', [s])).rows;
        lineMem.set(s, rows.map((r) => JSON.stringify(r.data)));
    }
    ready = true;
}
function needReady() { if (!ready)
    throw new Error('Storage is not ready: start the server with `node start.js` (it connects to Postgres first).'); }
/** A JSON document (restaurants, aliases). Returns null if it doesn't exist yet. */
function getJSON(name) {
    needReady();
    if (exports.mode === 'postgres')
        return kvMem.has(name) ? kvMem.get(name) : null;
    try {
        return fs.existsSync(jsonFile(name)) ? JSON.parse(fs.readFileSync(jsonFile(name), 'utf8')) : null;
    }
    catch {
        return null;
    }
}
function writeFileJSON(name, data) { const f = jsonFile(name), tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(data, null, 1)); fs.renameSync(tmp, f); }
function setJSON(name, data) {
    needReady();
    if (exports.mode === 'files') {
        writeFileJSON(name, data);
        return;
    }
    const copy = JSON.parse(JSON.stringify(data));
    kvMem.set(name, copy);
    enqueue('insert into kv (name, data) values ($1, $2::jsonb) on conflict (name) do update set data = excluded.data, updated_at = now()', [name, JSON.stringify(copy)]);
    if (BACKUP_FILES)
        writeFileJSON(name, data);
}
/** The secret that signs login cookies. Created once and kept. */
function secret(makeNew) {
    needReady();
    if (exports.mode === 'files') {
        const f = path.join(DATA_DIR, 'secret');
        if (!fs.existsSync(f))
            fs.writeFileSync(f, makeNew());
        return fs.readFileSync(f, 'utf8').trim();
    }
    let v = kvMem.get('secret');
    if (!v) {
        const f = path.join(DATA_DIR, 'secret');
        v = (BACKUP_FILES && fs.existsSync(f)) ? fs.readFileSync(f, 'utf8').trim() : makeNew();
        kvMem.set('secret', v);
        enqueue('insert into kv (name, data) values ($1, $2::jsonb) on conflict (name) do nothing', ['secret', JSON.stringify(v)]);
    }
    return v;
}
/** All lines of an append-only stream, oldest first (each line is a JSON string). */
function lines(s) {
    needReady();
    if (exports.mode === 'postgres')
        return lineMem.get(s) || [];
    return fs.existsSync(streamFile(s)) ? fs.readFileSync(streamFile(s), 'utf8').split('\n').filter((l) => l.trim()) : [];
}
function append(s, obj) {
    needReady();
    const line = JSON.stringify(obj);
    if (exports.mode === 'files') {
        fs.appendFileSync(streamFile(s), line + '\n');
        return;
    }
    (lineMem.get(s) || lineMem.set(s, []).get(s)).push(line);
    enqueue('insert into events (stream, data) values ($1, $2::jsonb)', [s, line]);
    if (BACKUP_FILES)
        fs.appendFileSync(streamFile(s), line + '\n');
}
/** Wait for queued writes (used on shutdown and in tests). */
async function flush() { await queue; }
const stats = () => ({ mode: exports.mode, failedWrites: failed });
exports.stats = stats;
async function close() { await queue; if (pool)
    await pool.end(); }
