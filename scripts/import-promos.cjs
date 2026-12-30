// Node 20+: node scripts/import-promos.cjs [english/me-black-star-promos]
// Review the classification log and commit cards/<set-slug>.js with the site.
// A schema version is not a release ID: revalidate every relationship on every run.
const path = require('node:path');
const { request, manifest, englishMembers, compact, pool, readSnapshot, writeSnapshot, text } = require('./cardcorpus.cjs');

const MEP = 'english/me-black-star-promos';
const prefix = 'const PROMO_DATA = ';
const categories = ['exclusive', 'shared', 'singletons', 'unresolved'];
const slug = value => text(value) && /^[a-z0-9-]+$/.test(value);

function externalMembers(painting, id, target, cards) {
  const members = englishMembers(painting, id);
  const local = new Set(members.filter(r => r.set === target).map(r => r.id));
  // The target cards plus the external refs reconstruct the full English membership.
  if (local.size !== cards.length || cards.some(card => !local.has(card.id))) {
    throw new Error(`Target membership mismatch: expected ${cards.map(c => c.id)}, found ${[...local]}`);
  }
  return members.filter(r => r.set !== target);
}

async function build(target = MEP, load = request) {
  if (!target.startsWith('english/') || !slug(target.slice(8))) throw new Error(`Invalid set: ${target}`);
  const { version, pictures } = await manifest(load);
  const set = await load(`sets/${target}.json`);
  if (set.id !== target || set.catalog !== 'english' || set.type !== 'promo' || set.language !== 'en' ||
      !Array.isArray(set.cards) || !set.cards.length || set.cardCount !== set.cards.length) {
    throw new Error(`Invalid or incomplete English promo set: ${target}`);
  }
  const data = {
    schemaVersion: 1, datasetVersion: version, target, pictures,
    exclusive: [], shared: [], singletons: [], unresolved: []
  };
  const groups = new Map();
  const seen = new Set();
  for (const [index, card] of set.cards.entries()) {
    if (!text(card?.id) || seen.has(card.id)) throw new Error(`Missing or duplicate card ID at index ${index}`);
    seen.add(card.id);
    const id = card.painting?.id;
    let print;
    try {
      if (card.set !== target || !text(card.name) || (card.painting !== undefined && !text(id))) {
        throw new Error('Invalid promo card or painting pointer');
      }
      print = compact(card);
    } catch (error) {
      data.unresolved.push({ cards: [{ id: card.id, name: text(card.name) ? card.name : 'Unknown', variants: [] }],
        error: error.message });
      continue;
    }
    if (!id) {
      data.singletons.push({ cards: [print] });
      continue;
    }
    if (!groups.has(id)) groups.set(id, { id, cards: [] });
    groups.get(id).cards.push(print);
  }

  await pool(groups.values(), async group => {
    try {
      const painting = await load(`paintings/${encodeURIComponent(group.id)}.json`);
      group.external = externalMembers(painting, group.id, target, group.cards);
    } catch (error) {
      group.error = error.message;
    }
  });
  for (const group of groups.values()) {
    if (group.error) data.unresolved.push(group);
    else if (group.external.length) data.shared.push(group);
    else data.exclusive.push(group);
  }
  if (data.shared.length) {
    const catalog = await load('sets/english.json');
    const names = new Map(catalog.sets.map(set => [set.id, set.name]));
    for (const group of data.shared) {
      for (const ref of group.external) ref.name = names.get(ref.set);
    }
  }
  data.fetchedAt = new Date().toISOString();
  return data;
}

function classifications(data) {
  const result = new Map();
  for (const key of categories) {
    for (const group of data[key]) {
      for (const card of group.cards) result.set(card.id, `${key} ${group.id || '-'}`);
    }
  }
  return result;
}

function changes(before, after) {
  const old = classifications(before);
  const next = classifications(after);
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter(id => old.get(id) !== next.get(id))
    .map(id => `#${id}: ${old.get(id) || 'new'} -> ${next.get(id) || 'removed'}`);
}

async function publish(data, file) {
  const previous = await readSnapshot(file, prefix);
  if (previous) {
    if (previous.target !== data.target) throw new Error('Refusing to overwrite a different set');
    changes(previous, data).forEach(line => console.log(line));
  }
  if (data.unresolved.length) {
    for (const group of data.unresolved) console.error(group.id, group.cards.map(c => c.id), group.error);
    if (previous || (!data.exclusive.length && !data.shared.length)) {
      throw new Error('Incomplete refresh; snapshot not replaced');
    }
  }
  await writeSnapshot(file, prefix, data);
}

if (require.main === module) {
  build(process.argv[2]).then(async data => {
    console.log(data.target, data.fetchedAt, categories.map(k => `${k}: ${data[k].length}`).join(', '));
    await publish(data, path.join(__dirname, '..', 'cards', `${data.target.slice(8)}.js`));
    if (data.unresolved.length) process.exitCode = 1;
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { build, request, publish, changes, externalMembers };
