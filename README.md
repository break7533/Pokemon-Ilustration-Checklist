# Pokémon TCG Checklist

A fan-made checklist for collecting English Pokémon TCG artwork and promos.
Tap a card to mark it obtained. Open its print count to compare releases,
variants and stamps without changing your progress.

## What counts

- **Yuka Morii, Asako Ito and Tomokazu Komiya:** one check per distinct
  CardCorpus painting. Any listed English print counts. Cards without a
  painting ID are shown separately and do not count on artist checklists.
- **Black Star Promo Artwork:** one check per artwork exclusive to English
  Black Star Promos, counted under its earliest promo set. Any qualifying
  print counts. Box, deck and Play! Pokémon Prize Pack editions are variants
  when the painting ID and full promo number match. Other English releases
  make the artwork shared and exclude it from progress.
- **ETB Promos:** one check per Elite Trainer Box promo card. A Pokémon
  Center stamp is a variant, not a second requirement.
- **Collectr Missing:** a separate tracker based on your own
  [Collectr](https://app.getcollectr.com/) export, not the CardCorpus catalogue.

On the Black Star checklist, an **orange, dashed “1 print” button** means
*presumed exclusive*. CardCorpus may omit a painting ID when no other card
is known to share the artwork. These cards count using their set and card ID.
If a refresh later links one to a painting, the checklist transfers the check,
merges duplicates and retains historical marks even if the artwork no longer
counts. Records that fail validation are not presumed exclusive.

Progress is stored in the current browser using `localStorage`. Google sign-in
enables cross-device sync through Firebase Authentication and Cloud Firestore
on a configured deployment.

## Data credits and rights

Artist and promo checklist data adapted from the
[CardCorpus Pokémon card dataset](https://github.com/cardcorpus/pokemon-card-dataset),
© 2026 The CardCorpus Authors, licensed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
See the [upstream rights notice](https://github.com/cardcorpus/pokemon-card-dataset/blob/HEAD/NOTICE)
and [API guide](https://pokemon.cardcorpus.com/v1/docs/guide.md).

The importers select and compact records, group English prints by painting ID,
classify promo eligibility and map older checklist IDs to current artwork.
These collection rules are specific to this project. Card images load from
CardCorpus’s image service; this repository does not mirror the scans.

The data licence covers the CardCorpus authors’ contributions only. It does
not grant rights to Pokémon artwork, scans, card text or trademarks, or
license this repository’s code. Pokémon and Pokémon character names are
trademarks of Nintendo, Creatures and GAME FREAK. Card images and text belong
to The Pokémon Company, Nintendo, Creatures, GAME FREAK and, for older cards,
Wizards of the Coast. This independent project is not affiliated with or
endorsed by those rights holders, CardCorpus or Collectr.

## Run locally

The site uses plain HTML, CSS and JavaScript. Catalogue snapshots are included;
no build or API refresh is needed. Serve the repository over HTTP so the
browser can load the selected promo set:

```sh
python3 -m http.server 8744 --bind 127.0.0.1
```

Open [the homepage](http://127.0.0.1:8744/). Local checks work without Firebase
configuration. The [GitHub Pages workflow](.github/workflows/deploy.yml) injects
Firebase configuration during deployment. Firestore access rules are in
[firestore.rules](firestore.rules).

## Refresh and test

Use Node.js 20 or newer from the repository root. No npm install is required.

```sh
node scripts/refresh.cjs       # Refresh all public catalogues
node --test tests/*.test.cjs   # Run the test suite
```

To refresh just one catalogue, run `node scripts/import-promos.cjs`,
`node scripts/import-artists.cjs` or `node scripts/import-etb.cjs`.
The artist importer also accepts an artist slug, e.g. `yuka-morii`.
Passing a set ID to the promo importer inspects that set without publishing it.

Review classification changes before publishing. Keep the generated
[promo index](cards/promo-index.js) and its versioned JSON files together:
the index also preserves progress mappings across refreshes. The refresh
does not import personal Collectr data or update anyone’s Firestore records.
