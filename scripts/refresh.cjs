// Node 20+: node scripts/refresh.cjs
// Refresh the public catalogues sequentially. Each importer publishes its own
// validated snapshots. Stop on failure; Collectr is a personal import.
// Promo refresh reports newly linked cards and keeps their progress aliases in
// cards/promo-index.js. Publish that index together with the promo snapshots.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

for (const script of ['import-promos.cjs', 'import-artists.cjs', 'import-etb.cjs']) {
  execFileSync(process.execPath, [path.join(__dirname, script)], { stdio: 'inherit' });
}
