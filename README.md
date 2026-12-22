# Foodol

Trust me, I've tried everything here.

Foodol lives on a QR code at the restaurant. Guests answer two quick questions (who's eating, what they're craving) and Foodol holds up three combo cards. They pick one, show the ticket to the cashier, and get a free extra. The cashier taps "Mark as redeemed", which uses the code once and counts it for the owner.

## Pieces
- `public/index.html`: the guest app (Sausalido Cafe menu, combo engine, ticket)
- `server.js`: serves the app, creates one-time combo codes, handles redeem, owner stats at `/owner?key=OWNER_KEY`
- Orders are stored in `DATA_DIR/orders.jsonl` (a Railway volume at `/data`)

## Run locally
    npm start   # http://localhost:3000, owner stats at /owner?key=dev

## Settings
- `OWNER_KEY`: password for the owner stats page
- `DATA_DIR`: where orders are stored (default `./data`)
- Free extra: `FREE_EXTRA` at the top of the script in `public/index.html`

## Cloudflare (Workers)

`wrangler.jsonc` + `src/worker.js` run the same app on Cloudflare Workers:
static files from `public/`, orders in a SQLite-backed Durable Object.
Set the `OWNER_KEY` secret in the Worker's settings for `/owner?key=...`.
Local: `npx wrangler dev`. Deploy: connected GitHub repo, or `npx wrangler deploy`.

## Postgres storage (optional)

By default Foodol stores data as files in `DATA_DIR`. If `DATABASE_URL` is set, it stores everything in Postgres instead
(`kv` for restaurants, aliases, the FoodDecks app data and the cookie secret; `events` for orders, guests, leads and contact messages).
Readable views: `v_restaurants`, `v_orders`, `v_redemptions`, `v_guests`, `v_leads`, `v_contact`.
Files are still written as a backup unless `STORE_BACKUP_FILES=0`.

Move an existing deployment (the files are never changed or deleted):

1. Add a Postgres database to the Railway project and give the web service `DATABASE_URL` = the database's connection string.
2. Copy the data once from the volume: `node migrate.js --dry-run`, then `node migrate.js` (needs `DATABASE_URL` and `DATA_DIR`).
3. Deploy. `npm start` runs `start.js`, which connects to Postgres, loads everything, then starts the server.

Writes go to Postgres through an ordered queue and are flushed on shutdown, so a hard crash can lose the last few writes (the file backup keeps them).
