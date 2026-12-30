const fs = require('node:fs/promises');
const { setTimeout: wait } = require('node:timers/promises');

const API = 'https://pokemon.cardcorpus.com/v1/';
const text = value => typeof value === 'string' && value.trim().length > 0;
const key = card => `${card.set}#${card.id}`;

async function request(file, fetcher = fetch, timeout = 15000) {
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetcher(API + file, {
        signal: AbortSignal.timeout(timeout), cache: 'no-cache',
        headers: { 'User-Agent': 'ArtworkChecklist (https://github.com/break7533/Pokemon-Yuka-Morri-Checklist)' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      const status = response?.status;
      const transient = !response || status >= 500 || status === 429 || status === 408 ||
        error.name === 'TimeoutError';
      if (!transient || attempt === 2) throw new Error(`${file}: ${error.message}`, { cause: error });
      await wait(250 * 2 ** attempt);
    }
  }
}

async function pool(queue, processItem) {
  async function worker() {
    for (const item of queue) await processItem(item);
  }
  await Promise.all(Array.from({ length: 6 }, worker));
}

async function manifest(load) {
  const { version, pictures } = await load('index.json');
  if (!text(version) || !pictures?.sized?.startsWith('https://img.cardcorpus.com/') ||
      !pictures.sized.includes('{id}') || !pictures.sized.includes('{width}') ||
      !Array.isArray(pictures.widths) || ![240, 480, 960].every(w => pictures.widths.includes(w))) {
    throw new Error('Invalid manifest version or picture template');
  }
  return { version, pictures };
}

function englishMembers(painting, id) {
  if (painting?.id !== id || !Array.isArray(painting.cards)) throw new Error(`Invalid painting: ${id}`);
  const members = new Map();
  for (const group of painting.cards) {
    if (!Array.isArray(group) || !group.length) throw new Error('Invalid painting group');
    for (const ref of group) {
      if (!text(ref?.id) || !text(ref.set) || !/^[a-z0-9-]+\/[^/\s]+$/.test(ref.set)) {
        throw new Error('Invalid card reference');
      }
      if (ref.set.startsWith('english/')) members.set(key(ref), { set: ref.set, id: ref.id });
    }
  }
  return [...members.values()];
}

function picture(front, card, variant) {
  if (!front?.image) return {};
  const of = front.of;
  const substitute = of && (of.set !== card.set || of.card !== card.id || of.id !== variant);
  return {
    image: front.image,
    substitute: substitute ? `${of.set} #${of.card} (${of.id})` : undefined
  };
}

function compact(card) {
  const { id, name, credit, defaultVariant } = card;
  if (card.number?.printed !== undefined && !text(card.number.printed)) throw new Error('Invalid printed number');
  if (card.variants !== undefined && (!Array.isArray(card.variants) || card.variants.some(v => !text(v?.id)))) {
    throw new Error('Invalid variants');
  }
  return {
    id, name, credit, defaultVariant, number: card.number?.printed, released: card.released?.date,
    artists: card.artists?.map(a => a.name), description: card.description?.text,
    ...picture(card.picture?.front, card, defaultVariant),
    variants: (card.variants ?? []).map(v => ({
      id: v.id, name: v.name, finish: v.finish, stamp: v.stamp, material: v.material,
      distributions: v.distributions?.map(d => d.name),
      ...picture(v.picture?.front, card, v.id)
    }))
  };
}

async function readSnapshot(file, prefix) {
  try {
    const source = await fs.readFile(file, 'utf8');
    if (!source.startsWith(prefix)) throw new Error(`Unexpected data format in ${file}`);
    return JSON.parse(source.slice(prefix.length).trim().replace(/;$/, ''));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function writeSnapshot(file, prefix, data) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, `${prefix}${JSON.stringify(data)}${prefix ? ';' : ''}\n`);
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

module.exports = { request, manifest, englishMembers, compact, pool, readSnapshot, writeSnapshot, text, key };
