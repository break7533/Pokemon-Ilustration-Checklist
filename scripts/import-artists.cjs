// Node 20+: node scripts/import-artists.cjs [asako-ito|yuka-morii|tomokazu-komiya]
// Omit the argument to refresh all migrated artists.
// Use node scripts/refresh.cjs to include the other public catalogues.
const path = require('node:path');
const { request, manifest, englishMembers, compact, pool, readSnapshot, writeSnapshot, text, key } = require('./cardcorpus.cjs');

const snapshots = {
  'asako-ito': 'const ASAKO_DATA = ',
  'yuka-morii': 'const YUKA_DATA = ',
  'tomokazu-komiya': 'const KOMIYA_DATA = '
};

// These are legacy print identifiers, not artwork equivalences. Only painting.id groups art.
const setCodes = {
  TR: 'TRR', SMP: 'PR-SM', XYP: 'PR-XY', BWP: 'PR-BLW', EXP: 'EX', MCD22: 'M22',
  MCD16: 'M16', WBP: 'PR', P2: 'POP2', P3: 'POP3', P8: 'POP8'
};
const collectorNumber = value => value?.replace(/^0+(?=\d)/, '');
const printedName = value => value.replace('&#038;', '&').replace('Pokémon', 'Pokemon')
  .replace(/ (δ|Sandy Cloak|East Sea)$/, '');

function legacyMap(legacy, groups) {
  const aliases = {};
  const prints = groups.flatMap(group => group.cards.map(card => ({ card, painting: group.id })));
  for (const old of legacy) {
    const code = setCodes[old.set_code] || old.set_code;
    const matches = prints.filter(({ card }) => card.code === code &&
      collectorNumber(card.short) === collectorNumber(old.number) && printedName(card.name) === printedName(old.name));
    if (matches.length !== 1) throw new Error(`${old.id}: expected one legacy print match, found ${matches.length}`);
    aliases[old.id] = matches[0].painting;
  }
  return aliases;
}

async function build(artist, legacy, load = request) {
  const { version, pictures } = await manifest(load);
  const source = await load(`artists/english/${artist}.json`);
  if (source?.id !== artist || source.catalog !== 'english' || !Array.isArray(source.cards) || !source.cards.length) {
    throw new Error(`Invalid ${artist} artist catalogue`);
  }
  const origins = new Map();
  const paintings = new Map();
  for (const card of source.cards) {
    if (!/^english\/[a-z0-9-]+$/.test(card?.set) || !text(card.id) || origins.has(key(card)) ||
        !card.artists?.some(a => a.id === artist) || (card.painting !== undefined && !text(card.painting?.id))) {
      throw new Error(`Invalid or duplicate artist card: ${card?.set} #${card?.id}`);
    }
    origins.set(key(card), card);
    if (card.painting) paintings.set(card.painting.id, []);
  }

  // Artist attribution selects paintings; membership includes every English reprint.
  await pool(paintings.keys(), async id => {
    const painting = await load(`paintings/${encodeURIComponent(id)}.json`);
    paintings.set(id, englishMembers(painting, id));
  });
  const members = new Map();
  for (const [id, refs] of paintings) {
    for (const ref of refs) {
      if (members.has(key(ref))) throw new Error(`Conflicting paintings for ${key(ref)}`);
      members.set(key(ref), id);
    }
  }
  for (const [ref, card] of origins) {
    if (members.get(ref) !== card.painting?.id) throw new Error(`Painting membership mismatch for ${ref}`);
  }

  // Artist pointers omit variants. Read each required set once, retaining only matching prints.
  const prints = new Map();
  const sets = new Set([...source.cards, ...[...paintings.values()].flat()].map(c => c.set));
  await pool(sets.values(), async setId => {
    if (!/^english\/[a-z0-9-]+$/.test(setId)) throw new Error(`Invalid English set: ${setId}`);
    const set = await load(`sets/${setId}.json`);
    if (set?.id !== setId || set.catalog !== 'english' || !text(set.name) || !Array.isArray(set.cards)) {
      throw new Error(`Invalid set: ${setId}`);
    }
    for (const card of set.cards) {
      const ref = key(card);
      if (!members.has(ref) && !origins.has(ref)) continue;
      if (card.set !== setId || prints.has(ref) || !text(card.name) || !/^\d{4}/.test(card.released?.date) ||
          card.painting?.id !== members.get(ref)) throw new Error(`Invalid artist print: ${ref}`);
      prints.set(ref, {
        ...compact(card), set: setId, setName: set.name, code: set.code, short: card.number?.short
      });
    }
  });
  function print(ref) {
    const card = prints.get(key(ref));
    if (!card) throw new Error(`Missing artist print: ${key(ref)}`);
    return card;
  }
  const groups = [...paintings].map(([id, refs]) => ({
    id, cards: refs.map(print).sort((a, b) => a.released.localeCompare(b.released))
  }));
  const singletons = source.cards.filter(c => !c.painting).map(c => ({ cards: [print(c)] }));
  return {
    schemaVersion: 1, datasetVersion: version, fetchedAt: new Date().toISOString(), artist, pictures,
    groups, singletons, aliases: legacyMap(legacy, groups)
  };
}

async function refresh(artist) {
  if (!Object.hasOwn(snapshots, artist)) throw new Error(`Unknown artist: ${artist}`);
  const prefix = snapshots[artist];
  const dir = path.join(__dirname, '..', 'cards');
  const file = path.join(dir, `${artist}-artwork.js`);
  const legacy = await readSnapshot(path.join(dir, `${artist}.js`), 'const CARDS = ');
  if (!legacy?.length) throw new Error(`Missing legacy ${artist} checklist`);
  const previous = await readSnapshot(file, prefix);
  const data = await build(artist, legacy);
  if (previous) {
    for (const [id, painting] of Object.entries(previous.aliases)) {
      if (data.aliases[id] !== painting) throw new Error(`Legacy mapping changed for ${id}; review before replacing`);
    }
    const ids = new Set(data.groups.map(g => g.id));
    const removed = previous.groups.filter(g => !ids.has(g.id));
    if (removed.length) throw new Error(`Review removed paintings: ${removed.map(g => g.id).join(', ')}`);
  }
  await writeSnapshot(file, prefix, data);
  console.log(`${artist}: ${data.groups.length} artworks, ${data.groups.flatMap(g => g.cards).length} linked English prints, ` +
    `${data.singletons.length} possible singletons, ${Object.keys(data.aliases).length} legacy IDs mapped`);
}

async function main() {
  const artists = process.argv[2] ? [process.argv[2]] : Object.keys(snapshots);
  for (const artist of artists) await refresh(artist);
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { build, legacyMap, refresh };
