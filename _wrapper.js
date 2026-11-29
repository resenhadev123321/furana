process.on('uncaughtException', e => { console.error('UNCAUGHT:', e?.stack || e); });
process.on('unhandledRejection', (r, p) => { console.error('UNHANDLED:', r?.stack || r); });
require('./server.js');