const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { build, legacyMap } = require('../scripts/import-artists.cjs');

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const artist = 'asako-ito';
const painting = 'zubat-y07n';
const legacy = [{ id: 'BST-089', name: 'Zubat', set_code: 'BST', number: '089' }];

function fixture() {
  const original = {
    set: 'english/battle-styles', id: '089', name: 'Zubat', number: { short: '089' },
    released: { date: '2021-03-19' }, artists: [{ id: artist }], painting: { id: painting }
  };
  const reprint = { ...original, set: 'english/trick-or-trade', released: { date: '2022-09-01' } };
  const singleton = { ...original, id: '090', painting: undefined };
  const files = {
    'index.json': { version: '2.0.0', pictures: { sized: 'https://img.cardcorpus.com/{width}/{id}.avif', widths: [240, 480, 960] } },
    'artists/english/asako-ito.json': { id: artist, catalog: 'english', cards: [reprint, original, singleton] },
    'paintings/zubat-y07n.json': {
      id: painting, cards: [[reprint, { set: 'japanese/promo', id: '089' }], [original, original]],
      prints: { 'english/other-art': { '089': {} } }
    },
    'sets/english/battle-styles.json': { id: original.set, name: 'Battle Styles', code: 'BST', catalog: 'english', cards: [original, singleton] },
    'sets/english/trick-or-trade.json': { id: reprint.set, name: 'Trick or Trade', catalog: 'english', cards: [reprint] }
  };
  const calls = [];
  return { files, calls, load: async file => { calls.push(file); return files[file]; } };
}

test('artist paintings include English reprints once, ordered by release, with unlinked cards separate', async () => {
  const { load, calls } = fixture();
  const data = await build(artist, legacy, load);
  assert.deepEqual(data.groups.map(g => g.id), [painting]);
  assert.deepEqual(data.groups[0].cards.map(c => c.setName), ['Battle Styles', 'Trick or Trade']);
  assert.deepEqual(data.aliases, { 'BST-089': painting });
  assert.equal(data.singletons[0].cards[0].id, '090');
  assert.equal(new Set(calls).size, calls.length);
  assert.throws(() => legacyMap(legacy, [...data.groups, ...data.groups]), /found 2/);
});

test('reject missing origins, unavailable sets and missing legacy matches', async () => {
  const { files, load } = fixture();
  await assert.rejects(build(artist, [{ ...legacy[0], number: '999' }], load), /found 0/);
  delete files['sets/english/trick-or-trade.json'];
  await assert.rejects(build(artist, legacy, load), /set/i);
  files['paintings/zubat-y07n.json'].cards.pop();
  await assert.rejects(build(artist, legacy, load), /membership mismatch/);
});

for (const [id, variable] of [['asako-ito', 'ASAKO_DATA'], ['yuka-morii', 'YUKA_DATA'], ['tomokazu-komiya', 'KOMIYA_DATA']]) {
  test(`${id}: every original checklist ID maps to one active painting`, () => {
    const old = vm.runInNewContext(`${source(`cards/${id}.js`)}\nCARDS`);
    const data = vm.runInNewContext(`${source(`cards/${id}-artwork.js`)}\n${variable}`);
    assert.equal(new Set(data.groups.map(group => group.id)).size, data.groups.length);
    assert.equal(Object.keys(data.aliases).length, old.length);
    assert.deepEqual({ ...data.aliases }, legacyMap(old, data.groups));
  });
}

test('Skitty: four English prints, one tile, any combination of legacy marks counts once', async () => {
  const id = 'skitty-79hi';
  const cards = [
    ['primal-clash', '113', 'PRC'],
    ['xy-trainer-kit-latios', '1', 'TK'],
    ['xy-trainer-kit-latios', '27', 'TK'],
    ['mcdonald-s-collection-2015', '12', 'MCD']
  ].map(([slug, number, code]) => ({
    set: `english/${slug}`, code, id: number, number: { short: number }, name: 'Skitty',
    artists: [{ id: 'yuka-morii' }], painting: { id }, released: { date: '2015' }
  }));
  const old = ['42604', '85022', '85100'].map((key, i) => ({
    id: key, set_code: cards[i].code, number: cards[i].id, name: 'Skitty'
  }));
  const data = await build('yuka-morii', old, async file => {
    if (file === 'index.json') return fixture().files[file];
    if (file.startsWith('artists/')) return { id: 'yuka-morii', catalog: 'english', cards };
    if (file.startsWith('paintings/')) return { id, cards: [cards.slice(0, 2), cards.slice(2)] };
    const set = cards.filter(c => file === `sets/${c.set}.json`);
    return { catalog: 'english', id: set[0].set, name: set[0].set, code: set[0].code, cards: set };
  });
  const context = vm.createContext({ window: {}, YUKA_DATA: data });
  vm.runInContext(source('artwork.js'), context);
  const tracker = context.window.artistTrackers['yuka-morii'];
  assert.equal(tracker.groups.length, 1);
  assert.deepEqual(tracker.groups[0].cards.map(c => c.id), ['113', '1', '27', '12']);
  assert.equal(tracker.select(data.groups, 'latios', 'name', 1).length, 1);
  for (const card of old) assert.deepEqual({ ...tracker.migrate({ [card.id]: true }) }, { [id]: true });
  assert.equal(tracker.count({ 42604: true, 85022: true, 85100: true, [id]: true }), 1);
});

test('login combines legacy and current marks, retains history and does not restore unmarked aliases', async () => {
  const data = await build(artist, legacy, fixture().load);
  const storage = new Map([['asako-ito_obtained', JSON.stringify({ 'BST-089': true, historical: true })]]);
  let login;
  let cloud = { 'BST-089': true, [painting]: true, other: true };
  const stub = { addEventListener() {}, appendChild() {}, setAttribute() {}, style: {} };
  const context = vm.createContext({
    window: {}, ASAKO_DATA: data, location: { pathname: '/asako-ito.html' },
    document: {
      ...stub, documentElement: stub, getElementById: id => id === 'authBtn' ? null : stub,
      querySelector: selector => selector === '[data-theme-toggle]' ? stub : null, querySelectorAll: () => []
    },
    CSS: { escape: id => id }, matchMedia: () => ({ matches: false }),
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    initializeApp() {}, getAuth() {}, getFirestore() {}, GoogleAuthProvider: function() {},
    onAuthStateChanged: (_, callback) => { login = callback; }, doc() {},
    getDoc: async () => ({ exists: () => true, data: () => ({ [artist]: cloud }) }),
    setDoc: async (_, fields, options) => {
      assert.deepEqual([...options.mergeFields], [artist]);
      cloud = { ...fields[artist] };
    }
  });
  vm.runInContext(source('artwork.js'), context);
  const tracker = context.window.artistTrackers[artist];
  assert.equal(tracker.count(cloud), 1);
  assert.equal(tracker.select(data.groups, 'trick or trade', 'name', 1).length, 1);
  Object.assign(tracker, { tile() {}, renderExcluded() {} });
  vm.runInContext(source('app.js'), context);
  vm.runInContext(source('firebase.js').replace(/^import .*;\n/gm, ''), context);
  await login({ uid: 'test' });
  assert.deepEqual(cloud, { [painting]: true, historical: true, other: true });
  assert.deepEqual(JSON.parse(storage.get('asako-ito_obtained')), cloud);
  context.toggleObtained(painting);
  await login({ uid: 'test' });
  assert.deepEqual(cloud, { historical: true, other: true });
  assert.equal(tracker.count(cloud), 0);
});
