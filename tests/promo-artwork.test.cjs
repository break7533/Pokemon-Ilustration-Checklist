const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { test } = require('node:test');
const { build, changes, refresh, targets, request } = require('../scripts/import-promos.cjs');

const target = 'english/me-black-star-promos';
const asc = 'english/ascended-heroes';
const prize = 'english/play-pokemon-prize-pack-series-nine';
const ref = (id, set = target) => ({ set, id });
const card = (id, name, painting) => ({ ...ref(id), name, language: 'en', painting: painting && { id: painting } });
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
    for (const set of [asc, prize]) {
      if (file === `sets/${set}.json`) return {
        id: set, type: 'expansion', name: set,
        cards: [card('039', 'Psyduck', psyduck), card('200', 'Mew', mew)].map(c => ({ ...c, set }))
      };
    }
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
  const sets = [
    { target, name: 'ME', ids: [...after.exclusive, ...after.singletons].map(g => g.id), file: 'me.json' },
    { target: 'english/sv-black-star-promos', name: 'SV', ids: ['other'] }
  ];
  const aliases = { [`${target}#091`]: dragonite, [`${target}#105`]: mew };
  const context = vm.createContext({ PROMO_INDEX: { sets, aliases }, ETB_DATA: { groups: [] }, window: {} });
  for (const file of ['artwork.js', 'illustrators.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  }
  const tracker = vm.runInContext('TRACKERS.find(t => t.id === "promo-artwork")', context);
  const state = Object.freeze({ [mew]: true, [dragonite]: true, other: true });
  assert.equal(tracker.totalCards, 5);
  assert.equal(tracker.countObtained({ [`${target}#120`]: true, [`${target}#no-500`]: true }), 2);
  assert.equal(tracker.countObtained({ [`${target}#091`]: true, [dragonite]: true, [`${target}#105`]: true }), 1);
  assert.equal(tracker.countObtained(state), 2);
  const artwork = context.createArtworkTracker(after);
  assert.equal(artwork.count(state), 1);
  assert.equal(artwork.select(after.exclusive, '#091', 'number', 1)[0].id, dragonite);

  // Exercise the existing local and cloud write paths after the catalogue changes.
  const storage = new Map([[tracker.localStorageKey, JSON.stringify(state)]]);
  const stub = { addEventListener() {}, appendChild() {}, replaceChildren() {}, setAttribute() {}, style: {} };
  const select = { ...stub, options: [], selectedIndex: 0, add(option) { this.options.push(option); } };
  Object.assign(context, {
    AbortController, Option: class {}, fetch: async () => Response.json(after),
    location: { pathname: `/${tracker.href}` },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    document: { documentElement: stub, getElementById: id => id === 'promoSet' ? select : stub, querySelector: () => null, querySelectorAll: () => [] },
    matchMedia: () => ({ matches: false }),
    CSS: { escape: value => value }
  });
  let synced;
  context.createArtworkTracker = () => ({ ...artwork, tile() {}, renderExcluded() {} });
  context.document.querySelector = selector => selector === '[data-theme-toggle]' ? stub : null;
  context.window.syncObtainedToCloud = (page, marks) => { synced = [page, { ...marks }]; };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storage.get('promo-artwork_set'), target);
  assert.equal(select.options[0].textContent, 'ME · 1/4');
  context.toggleObtained(dragonite);
  const saved = JSON.parse(storage.get(tracker.localStorageKey));
  assert.deepEqual(saved, { [mew]: true, other: true });
  assert.deepEqual(synced, [tracker.id, saved]);
  assert.equal(tracker.countObtained(saved), 1);
  assert.equal(select.options[0].textContent, 'ME · 0/4');
  context.window.applyCloudState({ [`${target}#105`]: true, [`${target}#091`]: true });
  assert.deepEqual(JSON.parse(storage.get(tracker.localStorageKey)), { [mew]: true, [dragonite]: true });
  assert.equal(select.options[0].textContent, 'ME · 1/4');
  assert.equal(select.options[1].textContent, 'SV · 0/1');
});

test('individual languages and full promo numbers distinguish variants from outside prints', async () => {
  const { cards, paintings, load } = fixture();
  const box = 'english/box';
  cards[0].number = { printed: 'XY01' };
  paintings[meganium].cards.push([ref('special', box)]);
  const edition = { ...card('special', 'Meganium', meganium), set: box, number: { printed: 'XY01' },
    variants: [{ id: 'jumbo-stamp', picture: { front: { image: 'jumbo-image' } } }] };
  const get = file => file === `sets/${box}.json`
    ? { id: box, name: 'Box', type: 'box', cards: [edition] } : load(file);
  const result = await build(target, get);
  const group = result.exclusive.find(g => g.id === meganium);
  assert.equal(group.external.length, 0);
  assert.equal(group.cards[0].variants.length, 3);
  assert.equal(group.cards[0].variants[2].image, 'jumbo-image');
  edition.number.printed = '01';
  assert.equal((await build(target, get)).shared.find(g => g.id === meganium).external[0].id, 'special');
  edition.language = 'nl';
  assert.equal((await build(target, get)).exclusive[0].cards[0].variants.length, 2);
  delete edition.language;
  assert.equal((await build(target, get)).unresolved[0].id, meganium);
});

test('Prize Pack series count as separate variants only when the full promo number matches', async () => {
  const { cards, paintings, load } = fixture();
  const series = ['one', 'two'].map(n => `english/play-pokemon-prize-pack-series-${n}`);
  const promo = { ...card('swsh149', 'Flareon V', 'flareon-v'), number: { printed: 'SWSH149' } };
  cards.push(promo);
  paintings['flareon-v'] = { id: 'flareon-v', cards: [[ref(promo.id), ...series.map(set => ref(promo.id, set))]] };
  const editions = series.map((set, i) => ({
    id: set, type: 'prize', name: `Prize Pack ${i + 1}`,
    cards: [{ ...promo, set, variants: [{ id: 'standard', name: 'Standard' }] }]
  }));
  const get = file => editions.find(set => file === `sets/${set.id}.json`) || load(file);
  const result = await build(target, get);
  const group = result.exclusive.find(g => g.id === 'flareon-v');
  assert.equal(group.cards.length, 1);
  assert.equal(group.external.length, 0);
  assert.deepEqual(group.cards[0].variants.map(v => v.name), ['Prize Pack 1 · Standard', 'Prize Pack 2 · Standard']);
  editions[1].cards[0].number = { printed: '149/200' };
  const shared = (await build(target, get)).shared.find(g => g.id === 'flareon-v');
  assert.deepEqual(shared.external.map(c => c.set), [series[1]]);
});

test('matching deck editions retain their scans under one promo; renumbered deck cards remain shared', async () => {
  const { cards, paintings, load } = fixture();
  const deck = 'english/the-truth';
  const id = 'tropical-beach-7ml1';
  const promo = { ...card('bw28', 'Tropical Beach', id), number: { printed: 'BW28' } };
  cards.push(promo);
  paintings[id] = { id, cards: [[ref('bw28'), ref('bw28', deck)]] };
  const edition = { ...promo, set: deck, variants: [{ id: 'non-holo', picture: { front: { image: 'deck-scan' } } }] };
  const get = file => file === `sets/${deck}.json`
    ? { id: deck, name: 'The Truth', type: 'deck', cards: [edition] } : load(file);
  const group = (await build(target, get)).exclusive.find(g => g.id === id);
  assert.equal(group.external.length, 0);
  assert.equal(group.cards.length, 1);
  assert.match(group.cards[0].variants[0].name, /The Truth/);
  assert.equal(group.cards[0].variants[0].image, 'deck-scan');
  edition.number = { printed: '28/30' };
  assert.equal((await build(target, get)).shared.find(g => g.id === id).external[0].number, '28/30');
});

test('cross-era artwork counts once by release date and a late failure preserves the entire release', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-test-'));
  t.after(() => { fs.rmSync(dir, { recursive: true }); });
  const sets = targets.map(id => ({ id, name: id, code: id, type: 'promo' }));
  let fail = false;
  let linked = false;
  async function load(file) {
    if (file === 'index.json') return fixture().load(file);
    if (file === 'sets/english.json') return { sets };
    const i = targets.findIndex(id => file === `sets/${id}.json`);
    if (i >= 0) {
      const cards = [card('001', 'Exclusive', `art-${i}`)];
      if (i < 2) cards.push(card('002', 'Mew', linked ? mew : undefined));
      return { ...sets[i], catalog: 'english', language: 'en', cardCount: cards.length,
        cards: cards.map(c => ({ ...c, set: targets[i], released: { date: i ? '2023' : '2025' } })) };
    }
    const id = path.basename(file, '.json');
    if (id === mew) return { id, cards: [[ref('002'), ref('002', targets[1])]] };
    const set = targets[Number(id.slice(4))];
    if (fail && set === targets.at(-1)) throw new Error('Timeout');
    return { id, cards: [[ref('001', set)]] };
  }
  await refresh(dir, load);
  const readIndex = () => vm.runInNewContext(fs.readFileSync(path.join(dir, 'promo-index.js'), 'utf8') + 'PROMO_INDEX');
  const provisional = readIndex();
  for (const set of provisional.sets.slice(0, 2)) assert(set.ids.includes(`${set.target}#002`));
  linked = true;
  await refresh(dir, load);
  await refresh(dir, load);
  const files = () => fs.readdirSync(dir).map(name => fs.readFileSync(path.join(dir, name), 'utf8'));
  const original = files();
  const index = readIndex();
  for (const set of index.sets.slice(0, 2)) assert.equal(index.aliases[`${set.target}#002`], mew);
  assert.equal(index.sets.length, 10);
  const [later, earlier] = index.sets;
  assert.equal(later.ids.includes(mew), false);
  assert.equal(earlier.ids.includes(mew), true);
  const reprint = JSON.parse(fs.readFileSync(path.join(dir, later.file))).reprints[0];
  assert.equal(reprint.trackedIn, earlier.name);
  assert.equal(reprint.external[0].name, 'Mew');
  fail = true;
  await assert.rejects(refresh(dir, load), /not replaced/);
  assert.deepEqual(files(), original);
});
