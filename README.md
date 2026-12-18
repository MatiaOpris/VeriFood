# VeriFood v2 — Global Ingredient, Regulatory & Provenance Checker

A **100% frontend** Manifest V3 Chrome extension using **Open Food Facts exclusively**, organized with a **Feature-Based + Layered Architecture**.

## Architecture (`src/`)

```text
src/
├── app/                              # Application shell, entrypoints & state
│   ├── background/service-worker.js  # MV3 stateless worker (Tier 1 -> 2 -> 3 orchestration)
│   ├── popup/                        # Popup shell (popup.html, popup.css, popup.js)
│   ├── content/content-script.js     # On-demand content bridge (activeTab + scripting)
│   └── state/settings.js             # User settings (market, badge toggle)
├── features/                         # Domain features (vertical slices)
│   ├── ingredients/
│   │   ├── data/ingredient-db.js
│   │   ├── adapters/off-ingredient-normalizer.js
│   │   └── services/ingredient-analyzer.js
│   ├── discovery/
│   │   ├── extractors/page-extractor.js
│   │   └── services/fuzzy-matcher.js
│   ├── provenance/
│   │   └── services/provenance-engine.js
│   └── badge/
│       └── ui/floating-badge.js
├── shared/                           # Reusable UI components, constants & utilities
│   ├── components/                   # dom.js, ingredient-tree.js, report-view.js
│   ├── constants/legal.js
│   └── utils/text.js
└── infrastructure/                   # External API & browser storage adapters
    ├── openfoodfacts/off-client.js
    └── chrome/storage.js
```

## Load / Reload in Chrome (Unpacked)
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** (selecting `/Users/Matia/Facultate/VeriFood`) or click **Reload (↻)** on VeriFood if already installed.
3. Visit any grocery product page and click the **VeriFood** toolbar icon.

## Run Tests & Tier 3 Benchmark
```bash
node --test
node tests/benchmark/run-benchmark.js
```
