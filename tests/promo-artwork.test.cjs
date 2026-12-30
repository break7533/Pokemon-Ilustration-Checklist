const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { test } = require('node:test');
const { build, changes, publish, request } = require('../scripts/import-promos.cjs');

const target = 'english/me-black-star-promos';
const asc = 'english/ascended-heroes';
const prize = 'english/play-pokemon-prize-pack-series-nine';
const ref = (id, set = target) => ({ set, id });
const card = (id, name, painting) => ({ ...ref(id), name, painting: painting && { id: painting } });
const meganium = 'meganium-5f8a';
const psyduck = 'psyduck-n56o';
const dragonite = 'mega-dragonite-ex-4cii';
const mew = 'mew-4lei';

function fixture() {
  const cards = [
    { ...card('001', 'Meganium', meganium), variants: [
      { id: 'holo-prerelease', name: 'Prerelease stamp' },
      { id: 'holo-staff-prerelease', name: 'Staff Prerelease stamp' }
    ] },
    card('007', 'Psyduck', psyduck),
    card('091', 'Mega Dragonite ex', dragonite),
    card('105', 'Mew', mew),
    card('120', 'Celebratory Fanfare'),
    card('no-500', 'Pikachu at the Museum')
  ];
  const paintings = {
    [meganium]: { id: meganium, cards: [[ref('001'), ref('001'), ref('001', 'french/promos')]] },
    [psyduck]: { id: psyduck, cards: [[ref('007'), ref('039', asc)], [ref('039', asc), ref('039', prize)]] },
    [dragonite]: { id: dragonite, cards: [[ref('091')]], prints: { [asc]: { '152': { painting: { id: 'mega-dragonite-ex-xzlw' } } } } },
    [mew]: { id: mew, firstPrint: ref('001', 'japanese/promos'), cards: [[ref('105'), ref('001', 'japanese/promos')]],
      prints: { 'english/30th-celebration': { '065': { painting: { id: 'mew-cx2y' } } } } }
  };
  const calls = [];
  async function load(file) {
    calls.push(file);
    if (file === 'index.json') return {
      version: '2.0.0', pictures: { sized: 'https://img.cardcorpus.com/s1/{width}/{id}.avif', widths: [240, 480, 960] }
    };
    if (file === `sets/${target}.json`) return {
      id: target, type: 'promo', catalog: 'english', language: 'en', cards, cardCount: cards.length
    };
    if (file === 'sets/english.json') return { sets: [{ id: asc, name: 'Ascended Heroes' }] };
    const painting = paintings[path.basename(file, '.json')];
    if (painting instanceof Error) throw painting;
    return painting;
  }
  return { cards, paintings, calls, load };
}

test('English MEP acceptance cases use grouped cards, not counterparts or variants', async () => {
  const data = await build(target, fixture().load);
  assert.deepEqual(data.exclusive.map(g => g.id), [meganium, dragonite, mew]);
  assert.deepEqual(data.exclusive.flatMap(g => g.cards.map(c => c.id)), ['001', '091', '105']);
  assert.equal(data.exclusive[0].cards[0].variants.length, 2);
  assert.deepEqual(data.shared.map(g => g.id), [psyduck]);
  assert.deepEqual(data.shared[0].external.map(r => [r.set, r.id]), [[asc, '039'], [prize, '039']]);
  assert.deepEqual(data.singletons.map(g => g.cards[0].id), ['120', 'no-500']);
  assert.equal(data.unresolved.length, 0);
});

test('one fetch and tile per painting; all origins required even for same-name cards', async () => {
  const { cards, paintings, calls, load } = fixture();
  cards.push(card('121', 'Mew', mew), card('122', 'Mew', 'another-mew'));
  paintings['another-mew'] = { id: 'another-mew', cards: [[ref('122')]] };
  paintings[mew].cards.push([ref('121')]);
  const data = await build(target, load);
  assert.equal(calls.filter(file => file === `paintings/${mew}.json`).length, 1);
  assert.deepEqual(data.exclusive.map(g => g.id), [meganium, dragonite, mew, 'another-mew']);
  assert.deepEqual(data.exclusive[2].cards.map(c => c.id), ['105', '121']);
  paintings[mew].cards.pop();
  assert.equal((await build(target, load)).unresolved[0].id, mew);
});

test('malformed records, foreign-only groups, missing origins and request errors stay unresolved', async () => {
  const { cards, paintings, load } = fixture();
  paintings[meganium].cards = [[ref('001', 'japanese/promos')]];
  paintings[psyduck].cards.push([{}]);
  paintings[dragonite].id = 'wrong';
  paintings[mew] = new Error('HTTP 404');
  cards.push({ ...card('121', 'Bad'), painting: { id: 123 } });
  const data = await build(target, load);
  assert.equal(data.exclusive.length + data.shared.length, 0);
  assert.equal(data.singletons.length, 2);
  assert.equal(data.unresolved.length, 5);
  assert.match(data.unresolved.find(g => g.id === mew).error, /404/);
  await assert.rejects(build('japanese/promos', load), /Invalid set/);
});

test('HTTP failures distinguish permanent errors, timeouts and transient retries', async () => {
  let calls = 0;
  await assert.rejects(request('missing', async () => {
    calls++;
    return new Response(null, { status: 404 });
  }), /HTTP 404/);
  assert.equal(calls, 1);
  calls = 0;
  const result = await request('retry', async (_, { signal }) => {
    calls++;
    if (calls === 1) return new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      setTimeout(resolve, 20);
    });
    if (calls === 2) return new Response(null, { status: 503 });
    return Response.json({ ok: true });
  }, 5);
  assert.equal(result.ok, true);
  assert.equal(calls, 3);
  await assert.rejects(request('bad-json', async () => new Response('invalid')), /bad-json/);
});

test('same-schema refresh detects a reprint; tracker and homepage retain but exclude historical IDs', async () => {
  const { paintings, load } = fixture();
  const before = await build(target, load);
  paintings[mew].cards.push([ref('200', asc)]);
  const after = await build(target, load);
  assert.deepEqual(changes(before, after), [`#105: exclusive ${mew} -> shared ${mew}`]);
  const context = vm.createContext({ PROMO_DATA: after, ETB_DATA: { groups: [] }, window: {} });
  for (const file of ['artwork.js', 'illustrators.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  }
  const tracker = vm.runInContext('TRACKERS.find(t => t.id === "promo-artwork")', context);
  const state = Object.freeze({ [mew]: true, [dragonite]: true });
  assert.equal(tracker.totalCards, 2);
  assert.equal(tracker.countObtained(state), 1);
  assert.equal(context.window.promoArtwork.count(state), 1);
  assert.equal(context.window.promoArtwork.select(after.exclusive, '#091', 'number', 1)[0].id, dragonite);

  // Exercise the existing local and cloud write paths after the catalogue changes.
  const storage = new Map([[tracker.localStorageKey, JSON.stringify(state)]]);
  const stub = { addEventListener() {}, appendChild() {}, setAttribute() {}, style: {} };
  Object.assign(context, {
    location: { pathname: `/${tracker.href}` },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    document: { documentElement: stub, getElementById: () => stub, querySelector: () => null, querySelectorAll: () => [] },
    matchMedia: () => ({ matches: false }),
    CSS: { escape: value => value }
  });
  let synced;
  Object.assign(context.window.promoArtwork, { tile() {}, renderExcluded() {} });
  context.document.querySelector = selector => selector === '[data-theme-toggle]' ? stub : null;
  context.window.syncObtainedToCloud = (page, marks) => { synced = [page, { ...marks }]; };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
  context.toggleObtained(dragonite);
  const saved = JSON.parse(storage.get(tracker.localStorageKey));
  assert.deepEqual(saved, { [mew]: true });
  assert.deepEqual(synced, [tracker.id, saved]);
  assert.equal(tracker.countObtained(saved), 0);
});

test('failed refresh preserves last good file byte for byte', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-test-'));
  const file = path.join(dir, 'snapshot.js');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  const { paintings, load } = fixture();
  await publish(await build(target, load), file);
  const original = fs.readFileSync(file);
  paintings[mew] = new Error('Timeout');
  const partial = await build(target, load);
  assert.equal(partial.exclusive.length, 2);
  await assert.rejects(publish(partial, file), /not replaced/);
  assert.deepEqual(fs.readFileSync(file), original);
});
