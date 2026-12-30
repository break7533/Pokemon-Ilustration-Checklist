// Derive storage key from page filename (e.g. "yuka-morii.html" -> "yuka-morii")
const PAGE_ID = location.pathname.split('/').pop().replace('.html', '') || 'index';
window.PAGE_ID = PAGE_ID;
const LS_OBTAINED = PAGE_ID + '_obtained';
const LS_UI = PAGE_ID + '_ui';

let obtained = Object.create(null);
window.obtained = obtained;
let filterMode = 'all';
const artwork = window.artistTrackers?.[PAGE_ID] || window.promoArtwork || window.etbTracker;
let sortField = artwork.artist || artwork.etb ? 'name' : 'number';
let sortDir = { name: 1, date: 1, number: 1 };
let searchQuery = '';

// Load obtained state (with migration from old keys)
try {
  const current = localStorage.getItem(LS_OBTAINED);
  const saved = current ?? (PAGE_ID === 'yuka-morii' ? localStorage.getItem('yukaMoriiObtained') : null);
  if (saved) {
    const marks = JSON.parse(saved);
    Object.assign(obtained, artwork.migrate(marks));
    if (artwork.artist && JSON.stringify(obtained) !== current) saveState();
  }
} catch (error) { console.warn('Could not load checklist progress.', error); }

// Load UI state (filter, sort)
try {
  const savedUI = localStorage.getItem(LS_UI);
  if (savedUI) {
    const ui = JSON.parse(savedUI);
    if (ui.filterMode) filterMode = ui.filterMode;
    if (ui.sortField) sortField = ui.sortField;
    if (ui.sortDir) sortDir = ui.sortDir;
  }
} catch(e) {}

function saveState() {
  try { localStorage.setItem(LS_OBTAINED, JSON.stringify(obtained)); }
  catch (error) { console.warn('Could not save checklist progress locally.', error); }
}

function saveUIState() {
  try { localStorage.setItem(LS_UI, JSON.stringify({ filterMode, sortField, sortDir })); } catch(e) {}
}

function updateTile(cardId) {
  const el = document.querySelector(`[data-id="${CSS.escape(cardId)}"]`);
  if (!el) return;
  const isObtained = !!obtained[cardId];
  el.classList.toggle('obtained', isObtained);
  el.title = isObtained ? '\u2713 Obtained \u2013 click to unmark' : 'Click to mark as obtained';
  el.setAttribute('aria-pressed', isObtained);
}

function toggleObtained(cardId) {
  if (obtained[cardId]) delete obtained[cardId];
  else obtained[cardId] = true;
  saveState();

  if (filterMode === 'all') {
    updateTile(cardId);
    updateStats();
  } else {
    render();
  }

  if (typeof window.syncObtainedToCloud === 'function') {
    window.syncObtainedToCloud(PAGE_ID, obtained);
  }
}

// Called by firebase.js after login to merge cloud state
window.applyCloudState = function(cloudData) {
  cloudData = artwork.migrate(cloudData);
  // Skip if data is identical
  if (JSON.stringify(obtained) === JSON.stringify(cloudData)) return;

  // Find what changed and apply targeted updates
  const added = Object.keys(cloudData).filter(k => !obtained[k]);
  const removed = Object.keys(obtained).filter(k => !cloudData[k]);

  Object.keys(obtained).forEach(k => delete obtained[k]);
  Object.assign(obtained, cloudData);
  saveState();

  // If in a filtered view, full re-render is needed
  if (filterMode !== 'all') { render(); return; }

  // Targeted DOM updates
  added.concat(removed).forEach(updateTile);
  updateStats();
};

function getFilteredSorted() {
  let list = artwork.select(artwork.groups, searchQuery, sortField, sortDir[sortField]);

  if (filterMode === 'obtained') list = list.filter(c => obtained[c.id]);
  else if (filterMode === 'missing') list = list.filter(c => !obtained[c.id]);

  return list;
}

function updateStats() {
  const total = artwork.groups.length;
  const obtainedCount = artwork.count(obtained);
  const missing = total - obtainedCount;
  const pct = total > 0 ? Math.round((obtainedCount / total) * 100) : 0;
  document.getElementById('statTotal').textContent = total + ' total';
  document.getElementById('statObtained').textContent = obtainedCount + ' obtained';
  document.getElementById('statMissing').textContent = missing + ' missing';
  document.getElementById('progressBar').style.width = pct + '%';
  document.getElementById('progressText').textContent = pct + '%';
}

function render() {
  const grid = document.getElementById('cardGrid');
  const list = getFilteredSorted();
  updateStats();

  grid.innerHTML = '';
  artwork.renderExcluded(searchQuery, sortField, sortDir[sortField]);

  if (list.length === 0) {
    grid.innerHTML = `<div class="empty-state">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
      <h3>${artwork.etb ? 'No cards found' : artwork.artist ? 'No matching artwork' : 'No matching exclusive artwork'}</h3><p style="color:var(--color-text-muted);font-size:var(--text-sm)">Try a different search or filter.</p></div>`;
    return;
  }

  function appendCard(card) {
    grid.appendChild(artwork.tile(card, !!obtained[card.id], toggleObtained));
  }
  if (sortField === 'date') {
    const groups = {};
    list.forEach(c => {
      const y = c.cards[0].released.slice(0, 4);
      if (!groups[y]) groups[y] = [];
      groups[y].push(c);
    });
    const years = Object.keys(groups).sort((a, b) => sortDir.date * (a - b));
    years.forEach(year => {
      const header = document.createElement('div');
      header.className = 'year-header';
      header.innerHTML = `<h2>${year}</h2><div class="year-header-line"></div><span class="year-count">${groups[year].length} ${artwork.etb ? 'card' : 'artwork'}${groups[year].length !== 1 ? 's' : ''}</span>`;
      grid.appendChild(header);
      groups[year].forEach(appendCard);
    });
  } else {
    list.forEach(appendCard);
  }
}

// Sync UI buttons with loaded state
function syncUI() {
  // Filter buttons
  document.querySelectorAll('.filter-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.filter === filterMode);
  });
  // Sort buttons
  document.querySelectorAll('.sort-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.sort === sortField);
    b.querySelector('.arrow').textContent = sortDir[b.dataset.sort] === 1 ? '\u2191' : '\u2193';
  });
}

// Filter buttons
document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    filterMode = btn.dataset.filter;
    document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    saveUIState();
    render();
  });
});

// Sort buttons
document.querySelectorAll('.sort-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const field = btn.dataset.sort;
    if (sortField === field) {
      sortDir[field] *= -1;
    } else {
      sortField = field;
    }
    syncUI();
    saveUIState();
    render();
  });
});

// Search
let searchTimeout;
document.getElementById('searchInput').addEventListener('input', e => {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => { searchQuery = e.target.value.trim(); render(); }, 200);
});

// Theme toggle
(function(){
  const t = document.querySelector('[data-theme-toggle]');
  const r = document.documentElement;
  let d = localStorage.getItem('yukaMoriiTheme') || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light');
  r.setAttribute('data-theme', d);
  function updateIcon() {
    t.innerHTML = d === 'dark'
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  }
  updateIcon();
  if (t) t.addEventListener('click', () => {
    d = d === 'dark' ? 'light' : 'dark';
    r.setAttribute('data-theme', d);
    localStorage.setItem('yukaMoriiTheme', d);
    updateIcon();
  });
})();

syncUI();
render();
