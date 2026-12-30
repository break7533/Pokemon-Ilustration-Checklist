const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const legacy = require('../cards/etb-promos.js');
const { build } = require('../scripts/import-etb.cjs');

const set = 'english/me-black-star-promos';
const box = { id: 'delta-reign-elite-trainer-box', name: 'Delta Reign Elite Trainer Box' };
const center = { id: 'pokemon-center', name: 'Pokémon Center' };
const standard = { id: 'holo', name: 'No stamp', distributions: [box], picture: { front: { image: 'standard' } } };
const stamp = {
  id: 'holo-pokemon-center-stamp', name: 'Pokémon Center stamp', stamp: 'pokemon_center_stamp',
  distributions: [center], picture: { front: { image: 'stamped' } }
};
const card = {
  set, id: '117', name: 'Kyogre', number: { printed: '117' }, released: { date: '2026-11-06' },
  painting: { id: 'same-painting' }, defaultVariant: 'holo', variants: [stamp, standard]
};
const previous = { id: 'legacy-id', number: '117', name: 'Kyogre', set_code: 'MEP', set: 'Delta Reign', page_order: 0 };

function fixture(cards) {
  const files = {
    'index.json': { version: '2.0.0', pictures: { sized: 'https://img.cardcorpus.com/{width}/{id}.avif', widths: [240, 480, 960] } },
    'sets/english.json': { sets: [{ id: set }] },
    [`sets/${set}.json`]: { id: set, catalog: 'english', cards, cardCount: cards.length }
  };
  return async file => files[file];
}

test('ETB membership requires a box link, not a stamp; reprints keep independent card checks', async () => {
  const second = { ...card, id: '118', variants: [standard] };
  const unrelated = { ...card, id: '119', variants: [stamp] };
  const data = await build([previous], fixture([card, second, unrelated]));
  assert.deepEqual(data.groups.map(g => g.id), [`${set}#118`, previous.id]);
  const print = data.groups[1].cards[0];
  assert.equal(print.image, 'standard');
  assert.equal(print.variants.find(v => v.stamp === 'pokemon_center_stamp').image, 'stamped');
  assert.equal(data.groups[0].cards[0].setName, 'Delta Reign');
});

test('direct Pokémon Center products and substitute variants do not add checklist entries', async () => {
  const direct = { ...stamp, distributions: [{ id: 'delta-reign-pokemon-center-elite-trainer-box', name: 'Delta Reign Pokémon Center Elite Trainer Box' }] };
  const error = { ...standard, id: 'error', picture: { front: { image: 'standard', of: { set, card: '117', id: 'holo' } } } };
  const data = await build([], fixture([{ ...card, variants: [standard, direct, error] }]));
  assert.equal(data.groups.length, 1);
  const variants = data.groups[0].cards[0].variants;
  assert.equal(variants.length, 3);
  assert.match(variants[2].substitute, /117 \(holo\)/);
});

test('missing, ambiguous or mismatched legacy promos prevent publication', async () => {
  await assert.rejects(build([previous], fixture([])), /Missing legacy/);
  await assert.rejects(build([previous], fixture([card, card])), /Duplicate/);
  await assert.rejects(build([previous], fixture([{ ...card, name: 'Wrong card' }])), /name changed/);
});

test('published ETB snapshot retains every progress ID and original within-year order', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const context = vm.createContext({ window: {} });
  vm.runInContext(read('cards/etb-catalog.js'), context);
  vm.runInContext(read('artwork.js'), context);
  const tracker = context.window.etbTracker;
  const marks = Object.fromEntries(legacy.map(c => [c.id, true]));
  assert.equal(tracker.count({ ...marks, obsolete: true }), legacy.length);
  const newest = tracker.select(tracker.groups, '', 'date', -1);
  assert.deepEqual(Array.from(newest, g => g.id).filter(id => marks[id]), legacy.map(c => c.id));
  for (const original of legacy) {
    const print = newest.find(g => g.id === original.id).cards[0];
    assert.equal(print.name, original.name);
    assert.equal(print.setName, original.set);
  }
});
