"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// Entry point. Connects to Postgres first (when DATABASE_URL is set), then starts the server.
const store = require("./store");
store.init()
    .then(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./server');
    console.log('Storage:', store.mode);
    // Railway sends SIGTERM on every deploy: finish queued writes first.
    const stop = () => { store.close().finally(() => process.exit(0)); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
})
    .catch((e) => { console.error('Could not start:', e.message); process.exit(1); });
