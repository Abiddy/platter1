"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// One-time import: copies the JSON files in DATA_DIR into Postgres. Never changes the files.
//   DATABASE_URL=... DATA_DIR=... node migrate.js            copy (refuses if the database already has data)
//   DATABASE_URL=... DATA_DIR=... node migrate.js --dry-run  show what would be copied
//   add --force to copy into a database that already has data (it is emptied first)
const fs = require("fs");
const path = require("path");
const store_1 = require("./store");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATABASE_URL = process.env.DATABASE_URL || '';
const dry = process.argv.includes('--dry-run'), force = process.argv.includes('--force');
const STREAMS = ['orders', 'guests', 'leads', 'contact'];
function stamp(d) {
    const o = d.order;
    for (const v of [d.at, o && o.createdAt, d.createdAt, d.lastSeen, d.firstSeen, d.doneAt]) {
        if (typeof v === 'string' && !isNaN(Date.parse(v)))
            return v;
    }
    return null;
}
async function main() {
    if (!DATABASE_URL)
        throw new Error('Set DATABASE_URL to the Postgres connection string.');
    const docs = [];
    for (const name of ['restaurants', 'aliases', 'fooddecks']) {
        const f = path.join(DATA_DIR, name + '.json');
        if (fs.existsSync(f))
            docs.push([name, JSON.parse(fs.readFileSync(f, 'utf8'))]);
    }
    const sf = path.join(DATA_DIR, 'secret');
    if (fs.existsSync(sf))
        docs.push(['secret', fs.readFileSync(sf, 'utf8').trim()]);
    const events = [];
    let skipped = 0;
    for (const s of STREAMS) {
        const f = path.join(DATA_DIR, s + '.jsonl');
        if (!fs.existsSync(f))
            continue;
        for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
            if (!line.trim())
                continue;
            try {
                events.push([s, JSON.parse(line)]);
            }
            catch {
                skipped++;
            }
        }
    }
    const count = (s) => events.filter((e) => e[0] === s).length;
    console.log(`Found in ${DATA_DIR}: documents [${docs.map((d) => d[0]).join(', ')}], ` + STREAMS.map((s) => `${s}: ${count(s)}`).join(', ') + (skipped ? `, unreadable lines skipped: ${skipped}` : ''));
    if (dry) {
        console.log('Dry run: nothing was written.');
        return;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Pool } = require('pg');
    const ssl = /sslmode=disable|localhost|127\.0\.0\.1|\.railway\.internal/.test(DATABASE_URL) ? undefined : { rejectUnauthorized: false };
    const pool = new Pool({ connectionString: DATABASE_URL, ssl });
    const c = await pool.connect();
    try {
        await c.query(store_1.SCHEMA);
        const have = Number((await c.query('select (select count(*) from kv) + (select count(*) from events) as n')).rows[0].n);
        if (have > 0 && !force)
            throw new Error(`The database already has ${have} rows. Nothing was copied. Use --force to empty it and copy again.`);
        await c.query('begin');
        if (have > 0)
            await c.query('truncate kv, events restart identity');
        for (const [name, data] of docs)
            await c.query('insert into kv (name, data) values ($1, $2::jsonb)', [name, JSON.stringify(data)]);
        for (const [s, d] of events)
            await c.query('insert into events (stream, data, at) values ($1, $2::jsonb, coalesce($3::timestamptz, now()))', [s, JSON.stringify(d), stamp(d)]);
        const got = (await c.query('select stream, count(*)::int as n from events group by stream')).rows;
        for (const s of STREAMS) {
            const n = (got.find((g) => g.stream === s) || { n: 0 }).n;
            if (n !== count(s))
                throw new Error(`Count mismatch for ${s}: file ${count(s)}, database ${n}. Rolled back.`);
        }
        const docsN = Number((await c.query('select count(*) as n from kv')).rows[0].n);
        if (docsN !== docs.length)
            throw new Error(`Document count mismatch: ${docs.length} vs ${docsN}. Rolled back.`);
        await c.query('commit');
        console.log('Copied and verified: ' + docs.length + ' documents, ' + events.length + ' events. The files were not changed.');
    }
    catch (e) {
        await c.query('rollback').catch(() => { });
        throw e;
    }
    finally {
        c.release();
        await pool.end();
    }
}
main().catch((e) => { console.error('Migration failed:', e.message); process.exit(1); });
