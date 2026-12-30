// Node 20+: node scripts/import-etb.cjs
const path = require('node:path');
const legacy = require('../cards/etb-promos.js');
const { request, manifest, compact, pool, readSnapshot, writeSnapshot, text, key } = require('./cardcorpus.cjs');

const prefix = 'const ETB_DATA = ';
const stamp = 'pokemon_center_stamp';
const isBox = distribution => /(^|-)elite-trainer-box(-|$)/.test(distribution.id);
const hasBox = variant => variant.distributions?.some(isBox);

function promo(set, card, previous) {
  const variants = card.variants.filter(v => hasBox(v) || v.stamp === stamp);
  const standard = variants.find(v => hasBox(v) && v.id === card.defaultVariant && v.stamp !== stamp) ||
    variants.find(v => hasBox(v) && v.stamp !== stamp);
  if (!standard) throw new Error(`Review stamp-only distribution: ${key(card)}`);
  const product = standard.distributions.find(d => isBox(d) && !d.id.includes('pokemon-center')) ||
    standard.distributions.find(isBox);
  if (!text(product.name) || !text(card.name) || !text(card.id) || card.set !== set.id ||
      !/^\d{4}/.test(card.released?.date)) throw new Error(`Invalid ETB card: ${key(card)}`);

  const code = set.id.split('/')[1].split('-')[0].toUpperCase();
  const setCode = code === 'ME' || code === 'SV' ? `${code}P` : code;
  const print = compact({ ...card, variants });
  const front = print.variants.find(v => v.id === standard.id);
  if (front.image) {
    print.image = front.image;
    print.substitute = front.substitute;
  } else if (print.image && card.picture.front.of?.id !== standard.id) {
    print.substitute = print.substitute || 'card preview';
  }
  print.set = set.id;
  print.code = setCode;
  print.setName = previous?.set || product.name.replace(/ (Pokémon Center )?Elite Trainer Box/, '');
  return {
    id: previous?.id || key(card), order: previous?.page_order,
    cards: [print]
  };
}

async function build(originals = legacy, load = request) {
  const { version, pictures } = await manifest(load);
  const catalog = await load('sets/english.json');
  const sets = catalog.sets.filter(s => /^english\/[a-z0-9-]+-black-star-promos$/.test(s.id));
  if (!sets.length) throw new Error('No English Black Star Promo sets found');
  const old = new Map();
  for (const card of originals) {
    // Two old display codes refer to SV promos. IDs are opaque and may contain outdated numbers.
    const code = ['SFA', 'SVPEN'].includes(card.set_code) ? 'SVP' : card.set_code;
    const series = { SVP: 'sv', MEP: 'me' }[code] || code.toLowerCase();
    const number = (code === 'SVP' || code === 'MEP' ? '' : series) + card.number;
    const ref = `english/${series}-black-star-promos#${number}`;
    if (old.has(ref)) throw new Error(`Ambiguous legacy ETB card: ${ref}`);
    old.set(ref, card);
  }

  const groups = [];
  await pool(sets.values(), async ({ id }) => {
    const set = await load(`sets/${id}.json`);
    if (set?.id !== id || set.catalog !== 'english' || !Array.isArray(set.cards) || set.cards.length !== set.cardCount) {
      throw new Error(`Invalid or incomplete promo set: ${id}`);
    }
    for (const card of set.cards) {
      // A stamp or a generic Pokémon Center link alone is not evidence of ETB membership.
      if (!card.variants?.some(hasBox)) continue;
      const previous = old.get(key(card));
      if (previous && previous.name !== card.name) throw new Error(`ETB name changed for ${key(card)}`);
      groups.push(promo(set, card, previous));
    }
  });
  const ids = new Set(groups.map(g => g.id));
  const refs = new Set(groups.map(g => key(g.cards[0])));
  if (ids.size !== groups.length || refs.size !== groups.length) throw new Error('Duplicate ETB card');
  const missing = originals.filter(card => !ids.has(card.id));
  if (missing.length) throw new Error(`Missing legacy ETB promos: ${missing.map(c => c.name).join(', ')}`);
  groups.sort((a, b) => {
    const left = a.cards[0], right = b.cards[0];
    const year = right.released.slice(0, 4).localeCompare(left.released.slice(0, 4));
    return year || (a.order ?? -1) - (b.order ?? -1) ||
      right.released.localeCompare(left.released) || right.id.localeCompare(left.id);
  });
  return { schemaVersion: 1, datasetVersion: version, fetchedAt: new Date().toISOString(), pictures, groups };
}

async function refresh() {
  const file = path.join(__dirname, '..', 'cards', 'etb-catalog.js');
  const previous = await readSnapshot(file, prefix);
  const data = await build();
  const ids = new Set(data.groups.map(g => g.id));
  const old = new Set((previous?.groups || legacy).map(g => g.id));
  for (const id of old) if (!ids.has(id)) throw new Error(`Review removed ETB promo: ${id}`);
  for (const id of ids) if (!old.has(id)) console.log(`New ETB promo: ${id}`);
  await writeSnapshot(file, prefix, data);
  const stamped = data.groups.filter(g => g.cards[0].variants.some(v => v.stamp === stamp));
  console.log(`${ids.size} ETB promos, ${stamped.length} with Pokémon Center stamps`);
}

if (require.main === module) refresh().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { build, refresh };
