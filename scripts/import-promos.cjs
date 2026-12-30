// Node 20+: node scripts/import-promos.cjs [english/me-black-star-promos]
// No argument publishes all Black Star sets. A set argument only inspects that set.
// Commit cards/promo-index.js and its versioned JSON snapshots together.
// A schema version is not a release ID: revalidate every relationship on every run.
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { request, manifest, englishMembers, compact, pool, readSnapshot, writeSnapshot, text, key } = require('./cardcorpus.cjs');

const MEP = 'english/me-black-star-promos';
const targets = ['me', 'sv', 'swsh', 'sm', 'xy', 'bw', 'hgss', 'dp', 'nintendo', 'wizards']
  .map(era => `english/${era}-black-star-promos`);
const prefix = 'const PROMO_INDEX = ';
const categories = ['exclusive', 'reprints', 'shared', 'singletons', 'unresolved'];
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

async function classify(group, target, loadSet) {
  const promos = group.cards.map(card => ({ card, set: target }));
  const editions = [];
  const external = [];
  let shared = false;
  for (const ref of group.external) {
    const set = await loadSet(ref.set);
    const card = set.cards.find(c => c.id === ref.id);
    if (set.id !== ref.set || !text(set.type) || !text(set.name) || card?.set !== ref.set ||
        card.painting?.id !== group.id || !text(card.language) || !text(card.name)) {
      throw new Error(`Invalid print ${ref.set} #${ref.id} for ${group.id}`);
    }
    // The English catalogue also contains multilingual products.
    if (card.language !== 'en') continue;
    const print = { ...compact(card), set: ref.set, setName: set.name };
    if (targets.includes(ref.set)) promos.push({ card: print, set: ref.set });
    else if (set.type === 'box' || set.type === 'deck' ||
        (set.type === 'prize' && set.id.startsWith('english/play-pokemon-prize-pack-'))) editions.push(print);
    else shared = true;
    external.push(print);
  }
  for (const edition of editions) {
    const matches = promos.filter(p => edition.number && p.card.number === edition.number);
    if (matches.length !== 1) {
      shared = true;
      continue;
    }
    if (!edition.variants.length) throw new Error(`Missing edition variants: ${edition.set} #${edition.id}`);
    for (const variant of edition.variants) {
      const jumbo = variant.id.split('-').includes('jumbo');
      matches[0].card.variants.push({
        ...variant, name: `${edition.setName} · ${jumbo ? 'Jumbo' : variant.name || variant.id}`,
        image: variant.image || edition.image, substitute: variant.image ? variant.substitute : edition.substitute
      });
    }
    external.splice(external.indexOf(edition), 1);
  }
  group.external = external;
  if (shared) return 'shared';
  if (promos.some(p => p.set !== target)) {
    if (promos.some(p => !text(p.card.released))) throw new Error(`Missing promo release date: ${group.id}`);
    promos.sort((a, b) => a.card.released.localeCompare(b.card.released) ||
      targets.indexOf(b.set) - targets.indexOf(a.set));
    if (promos[0].set !== target) {
      group.trackedIn = promos[0].card.setName;
      return 'reprints';
    }
  }
  return 'exclusive';
}

function setLoader(load) {
  const sets = new Map();
  return id => {
    if (!sets.has(id)) sets.set(id, load(`sets/${id}.json`));
    return sets.get(id);
  };
}

async function build(target = MEP, load = request, loadSet = setLoader(load)) {
  if (!target.startsWith('english/') || !slug(target.slice(8))) throw new Error(`Invalid set: ${target}`);
  const { version, pictures } = await manifest(load);
  const set = await loadSet(target);
  if (set.id !== target || set.catalog !== 'english' || set.type !== 'promo' || set.language !== 'en' ||
      !Array.isArray(set.cards) || !set.cards.length || set.cardCount !== set.cards.length) {
    throw new Error(`Invalid or incomplete English promo set: ${target}`);
  }
  const data = {
    schemaVersion: 3, datasetVersion: version, target, pictures,
    exclusive: [], reprints: [], shared: [], singletons: [], unresolved: []
  };
  const groups = new Map();
  const seen = new Set();
  for (const [index, card] of set.cards.entries()) {
    if (!text(card?.id) || seen.has(card.id)) throw new Error(`Missing or duplicate card ID at index ${index}`);
    seen.add(card.id);
    const id = card.painting?.id;
    let print;
    try {
      if (card.set !== target || card.language !== 'en' || !text(card.name) || (card.painting !== undefined && !text(id))) {
        throw new Error('Invalid promo card or painting pointer');
      }
      print = compact(card);
    } catch (error) {
      data.unresolved.push({ cards: [{ id: card.id, name: text(card.name) ? card.name : 'Unknown', variants: [] }],
        error: error.message });
      continue;
    }
    if (!id) {
      data.singletons.push({ id: key(card), presumed: true, cards: [print] });
      continue;
    }
    if (!groups.has(id)) groups.set(id, { id, cards: [] });
    groups.get(id).cards.push(print);
  }

  const results = new Map();
  await pool(groups.values(), async group => {
    try {
      const painting = await load(`paintings/${encodeURIComponent(group.id)}.json`);
      group.external = externalMembers(painting, group.id, target, group.cards);
      results.set(group.id, await classify(group, target, loadSet));
    } catch (error) {
      group.error = error.message;
    }
  });
  for (const group of groups.values()) {
    if (group.error) data.unresolved.push(group);
    else data[results.get(group.id)].push(group);
  }
  data.fetchedAt = new Date().toISOString();
  return data;
}

function classifications(data) {
  const result = new Map();
  for (const key of categories) {
    for (const group of data[key] || []) {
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

function report(data) {
  console.log(data.target, data.fetchedAt, categories.map(k => `${k}: ${data[k].length}`).join(', '));
  if (data.unresolved.length) {
    for (const group of data.unresolved) console.error(group.id, group.cards.map(c => c.id), group.error);
    throw new Error(`${data.target}: incomplete refresh; snapshot not replaced`);
  }
}

async function refresh(dir = path.join(__dirname, '..', 'cards'), load = request) {
  const file = path.join(dir, 'promo-index.js');
  const previous = await readSnapshot(file, prefix);
  const catalog = await load('sets/english.json');
  const api = await load('index.json');
  const cached = key => key === 'sets/english.json' ? catalog : key === 'index.json' ? api : load(key);
  const loadSet = setLoader(load);
  const index = { schemaVersion: 2, sets: [], aliases: { ...previous?.aliases } };
  const snapshots = new Map();
  const active = new Set();
  for (const target of targets) {
    const set = catalog.sets.find(s => s.id === target);
    if (set?.type !== 'promo' || !text(set.name) || !text(set.code)) throw new Error(`Invalid index entry: ${target}`);
    const data = await build(target, cached, loadSet);
    report(data);
    const old = previous?.sets.find(s => s.target === target);
    if (old) {
      const before = await readSnapshot(path.join(dir, old.file), '');
      if (before?.target !== target) throw new Error(`Invalid previous snapshot: ${target}`);
      changes(before, data).forEach(line => console.log(line));
    }
    // Remember provisional keys even across skipped refreshes and later reprints.
    for (const group of data.singletons) index.aliases[group.id] = group.id;
    for (const group of [...data.exclusive, ...data.reprints, ...data.shared]) {
      for (const card of group.cards) {
        const provisional = key({ set: target, id: card.id });
        if (Object.hasOwn(index.aliases, provisional)) index.aliases[provisional] = group.id;
      }
    }
    const ids = [...data.exclusive, ...data.singletons].map(group => group.id);
    for (const id of ids) {
      if (active.has(id)) throw new Error(`Conflicting exclusive painting: ${id}`);
      active.add(id);
    }
    const image = data.exclusive.find(g => g.cards[0].image)?.cards[0].image;
    if (!index.sample && image) index.sample = data.pictures.sized.replace('{width}', 240).replace('{id}', encodeURIComponent(image));
    // Keep unchanged detail URLs stable across refreshes.
    const { fetchedAt, ...details } = data;
    const hash = createHash('sha256').update(JSON.stringify(details)).digest('hex').slice(0, 16);
    const name = `${target.slice(8)}.${hash}.json`;
    snapshots.set(name, details);
    index.sets.push({ target, name: set.name, code: set.code, ids, file: name, fetchedAt });
  }
  for (const data of snapshots.values()) {
    for (const group of data.reprints) {
      if (!active.has(group.id)) throw new Error(`Missing original promo: ${group.id}`);
    }
  }
  for (const [name, details] of snapshots) await writeSnapshot(path.join(dir, name), '', details);
  await writeSnapshot(file, prefix, index);
  const presumed = [...snapshots.values()].reduce((sum, data) => sum + data.singletons.length, 0);
  console.log(`Black Star progress: ${active.size} artworks, including ${presumed} presumed exclusive.`);
  for (const [id, painting] of Object.entries(index.aliases)) {
    if (id !== painting && previous?.aliases?.[id] !== painting) {
      const status = active.has(painting) ? 'counts once' : 'shared; check retained outside progress';
      console.log(`Linked promo: ${id} -> ${painting} (${status})`);
    }
  }
  for (const old of previous?.sets || []) {
    if (!snapshots.has(old.file) && /^[a-z]+-black-star-promos\.[a-f0-9]{16}\.json$/.test(old.file)) {
      await fs.rm(path.join(dir, old.file));
    }
  }
}

if (require.main === module) {
  const run = process.argv[2] ? build(process.argv[2]).then(report) : refresh();
  run.catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { build, request, refresh, targets, changes, externalMembers };
