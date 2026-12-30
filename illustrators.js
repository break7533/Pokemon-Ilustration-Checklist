const artistNames = {
  "yuka-morii": "Yuka Morii",
  "asako-ito": "Asako Ito",
  "tomokazu-komiya": "Tomokazu Komiya"
};

const TRACKERS = [
  ...Object.values(window.artistTrackers).map(tracker => ({
    id: tracker.artist,
    name: artistNames[tracker.artist],
    sampleImg: tracker.sample,
    totalCards: tracker.groups.length,
    countObtained: tracker.count,
    localStorageKey: `${tracker.artist}_obtained`,
    href: `${tracker.artist}.html`
  })),
  {
    id: "etb-promos",
    name: "ETB Promos",
    sampleImg: window.etbTracker.sample,
    totalCards: window.etbTracker.groups.length,
    countObtained: window.etbTracker.count,
    localStorageKey: "etb-promos_obtained",
    href: "etb-promos.html"
  },
  {
    id: "promo-artwork",
    name: "Black Star Promo Artwork",
    sampleImg: PROMO_INDEX.sample,
    totalCards: PROMO_INDEX.sets.reduce((sum, set) => sum + set.ids.length, 0),
    countObtained: state => {
      const marks = migrateArtworkMarks(state, PROMO_INDEX.aliases);
      return PROMO_INDEX.sets.reduce((sum, set) => sum + countPromoSet(set, marks), 0);
    },
    localStorageKey: "promo-artwork_obtained",
    href: "promo-artwork.html"
  },
  {
    id: "collectr-missing",
    name: "Collectr Missing",
    sampleImg: "https://public.getcollectr.com/public-assets/products/product_716437.jpg?optimizer=image&format=webp&width=300&quality=80&strip=metadata",
    totalCards: 0,
    localStorageKey: "collectr-missing_obtained",
    catalogStorageKey: "collectr-missing_state",
    href: "collectr-missing.html"
  }
];
