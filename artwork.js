function countPromoSet(set, state) {
  return set.ids.filter(id => state[id] === true).length;
}

function migrateArtworkMarks(state, aliases) {
  if (!aliases) return state;
  const marks = Object.create(null);
  for (const [id, checked] of Object.entries(state)) {
    if (checked) marks[Object.hasOwn(aliases, id) ? aliases[id] : id] = true;
  }
  return marks;
}

function createArtworkTracker(data, etb = false) {
  const { pictures, fetchedAt, datasetVersion, artist, aliases } = data;
  const groups = data.groups || [...data.exclusive, ...data.singletons];
  const centerStamp = card => card.variants.some(v => v.stamp === 'pokemon_center_stamp');
  const number = card => card.number || card.id;
  const printsFor = group => group.external?.length ? [...group.cards, ...group.external] : group.cards;
  const migrate = state => migrateArtworkMarks(state, aliases);
  function count(state) {
    const marks = migrate(state);
    return groups.filter(group => marks[group.id] === true).length;
  }
  const url = (image, width) => pictures.sized.replace('{width}', width).replace('{id}', encodeURIComponent(image));
  const cover = groups.find(group => group.cards[0].image)?.cards[0].image;

  function select(groups, query, field, direction) {
    const q = query.toLowerCase().replace(/^#/, '');
    const matches = groups.filter(group => printsFor(group).some(card =>
      [card.name, card.id, number(card), card.setName, card.code].some(value => value?.toLowerCase().includes(q)) ||
      (etb && card.variants.some(v => v.name?.toLowerCase().includes(q)))
    ));
    // ETB snapshots are in box release order, including ties and year-only dates.
    if (etb && field === 'date') return direction === 1 ? matches.reverse() : matches;
    return matches.sort((a, b) => {
      const left = a.cards[0], right = b.cards[0];
      if (field === 'date') return direction * left.released.localeCompare(right.released) || left.name.localeCompare(right.name);
      const byName = field === 'name' ? left.name.localeCompare(right.name) : 0;
      if (artist || etb) return direction * byName || left.released.localeCompare(right.released);
      return direction * (byName || number(left).localeCompare(number(right), 'en', { numeric: true }));
    });
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function preview(image, name, sizes = '(max-width: 599px) 46vw, 260px') {
    const fallback = element('span', 'promo-placeholder', 'Image unavailable');
    if (!image) return fallback;
    const img = element('img');
    img.alt = name;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.onerror = () => img.replaceWith(fallback);
    img.sizes = sizes;
    img.srcset = pictures.widths.map(w => `${url(image, w)} ${w}w`).join(', ');
    img.src = url(image, 240);
    return img;
  }

  const printCount = group => {
    const count = printsFor(group).length;
    return `${count} print${count === 1 ? '' : 's'}`;
  };
  const variantCount = total => total ? `${total} variant${total === 1 ? '' : 's'}` : 'No variants listed';

  function variantRow(card, variant) {
    const row = element('div', 'print-variant');
    const label = variant ? variant.name || variant.id : 'Card preview';
    const text = element('div');
    text.append(element('strong', '', label));
    if (variant) {
      const info = [variant.finish, variant.stamp, variant.material].filter(Boolean)
        .map(value => value.replaceAll('_', ' ')).filter(value => value !== label.toLowerCase());
      info.push(...(variant.distributions || []));
      if (info.length) text.append(element('p', 'print-meta', info.join(' · ')));
    }
    const substitute = variant?.image ? variant.substitute :
      card.substitute || (variant && card.image && 'card preview');
    if (substitute) text.append(element('p', 'print-meta', `Substitute image: ${substitute}`));
    row.append(preview(variant?.image || card.image, `${card.name} · ${label}`, '82px'), text);
    return row;
  }

  function showPrints(group, trigger) {
    const dialog = element('dialog', 'print-panel');
    dialog.setAttribute('aria-labelledby', 'print-title');
    const header = element('header');
    const heading = element('div');
    const prints = printsFor(group);
    const total = prints.reduce((sum, card) => sum + card.variants.length, 0);
    const title = element('h2', '', group.cards[0].name);
    title.id = 'print-title';
    heading.append(element('p', 'print-count', `${printCount(group)} · ${variantCount(total)}`), title);
    const close = element('button', 'print-close', '×');
    close.setAttribute('aria-label', 'Close details');
    close.autofocus = true;
    close.addEventListener('click', () => dialog.close());
    header.append(heading, close);
    const body = element('div', 'print-list');
    if (group.presumed) {
      body.append(element('p', 'print-description', 'Presumed exclusive · CardCorpus has not linked this card to a painting yet. It counts toward progress unless a later update shows the artwork is shared.'));
    }
    for (const [index, card] of prints.entries()) {
      const section = element('section');
      const local = group.external?.length && index < group.cards.length ? ' · Selected set' : '';
      if (prints.length > 1) section.append(element('p', 'print-index', `Print ${index + 1} of ${prints.length}${local}`));
      const name = card.name === title.textContent ? '' : `${card.name} · `;
      section.append(element('h3', '', `${name}${card.setName || data.name} #${number(card)}`),
        element('p', 'print-meta', [card.released, variantCount(card.variants.length)].filter(Boolean).join(' · ')));
      if (card.description) section.append(element('p', 'print-description', card.description));
      if (!card.variants.length) section.append(variantRow(card));
      for (const variant of card.variants) section.append(variantRow(card, variant));
      body.append(section);
    }
    if (!etb && group.id && !group.presumed) body.append(element('p', 'print-meta print-id', `Painting: ${group.id}`));
    dialog.append(header, body);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientY < rect.top) dialog.close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        dialog.close();
      }
    });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
    document.body.append(dialog);
    dialog.showModal();
  }

  function tile(group, checked, toggle) {
    const card = group.cards[0];
    const item = element('div', 'promo-item');
    const face = element(toggle ? 'button' : 'div', `card-item${checked ? ' obtained' : ''}`);
    const wrap = element('div', 'card-img-wrap');
    wrap.append(preview(card.image, card.name));
    if (toggle) {
      item.setAttribute('role', 'listitem');
      face.dataset.id = group.id;
      face.setAttribute('aria-pressed', checked);
      face.title = checked ? '✓ Obtained – click to unmark' : 'Click to mark as obtained';
      face.addEventListener('click', () => toggle(group.id));
      wrap.append(element('span', 'obtained-badge', '✓'));
    }
    const info = element('div', 'card-info');
    info.append(element('div', 'card-name', card.name));
    if (artist || etb) {
      const code = card.code ? ` (${card.code})` : '';
      const extra = etb && centerStamp(card) ? ' · Pokémon Center stamp available' : '';
      info.append(element('div', 'card-set', `${card.setName}${code}`),
        element('div', 'card-set', `#${number(card)} · ${card.released.slice(0, 4)}${extra}`));
    } else {
      info.append(element('div', 'card-set', `${data.code} ${group.cards.map(c => `#${number(c)}`).join(', ')}`),
        element('div', 'card-set', card.credit || card.artists?.join(', ')));
    }
    if (card.substitute) info.append(element('p', '', `Substitute image: ${card.substitute}`));
    if (group.trackedIn) {
      info.append(element('p', '', `Counts under ${group.trackedIn}.`));
    } else if (group.external?.length) {
      const refs = group.external.map(ref => `${ref.setName} #${number(ref)}`);
      info.append(element('p', '', `Also used in English: ${refs.join(', ')}.`));
    }
    if (group.error) info.append(element('p', '', group.error));
    face.append(wrap, info);
    const trigger = element('button', 'print-trigger', printCount(group));
    if (group.presumed) {
      trigger.classList.add('presumed');
      trigger.title = 'Presumed exclusive';
    }
    trigger.setAttribute('aria-label', `${card.name}: ${printCount(group)}${group.presumed ? ', presumed exclusive' : ''}, view details`);
    trigger.setAttribute('aria-haspopup', 'dialog');
    trigger.addEventListener('click', () => showPrints(group, trigger));
    item.append(face, trigger);
    return item;
  }

  function renderExcluded(query, field, direction) {
    const refreshed = `Refreshed ${fetchedAt.slice(0, 10)} UTC · CardCorpus schema ${datasetVersion}`;
    if (etb) {
      const stamped = groups.filter(group => centerStamp(group.cards[0])).length;
      document.getElementById('snapshot').textContent =
        `${groups.length} promos · ${stamped} with Pokémon Center stamps · ${refreshed}`;
      return;
    }
    const prints = groups.reduce((sum, group) => sum + group.cards.length, 0);
    document.getElementById('snapshot').textContent =
      `${groups.length} artworks · ${prints} ${artist ? 'English prints' : 'promo cards'} · ${refreshed}`;
    const labels = artist ? { singletons: 'Possible singletons without painting IDs' } :
      { reprints: 'Counted in earlier promo sets', shared: 'Shared artwork', unresolved: 'Unresolved' };
    for (const [key, label] of Object.entries(labels)) {
      const section = document.getElementById(key);
      const matches = select(data[key], query, field, direction);
      section.hidden = key === 'unresolved' ? !matches.length : (!!artist || key === 'reprints') && !data[key].length;
      section.querySelector('summary').textContent = `${label} (${matches.length})`;
      section.querySelector('.card-grid').replaceChildren(...matches.map(group => tile(group)));
    }
  }

  return { artist, etb, groups, count, migrate, select, tile, renderExcluded, sample: cover && url(cover, 240) };
}

if (typeof ETB_DATA !== 'undefined') window.etbTracker = createArtworkTracker(ETB_DATA, true);
window.artistTrackers = {};
for (const data of [
  typeof YUKA_DATA !== 'undefined' && YUKA_DATA,
  typeof ASAKO_DATA !== 'undefined' && ASAKO_DATA,
  typeof KOMIYA_DATA !== 'undefined' && KOMIYA_DATA
]) {
  if (data) window.artistTrackers[data.artist] = createArtworkTracker(data);
}
