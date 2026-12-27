# Yarrow

How could AI disrupt the power, water and food people depend on?

Yarrow (beta) is an evidence-led atlas of the ways artificial intelligence could disrupt essential systems in the UK, starting with London and the M25. Each risk runs from what AI changes, through what fails first, to what physically stops and what people experience. Every step is marked as observed, assessed or a scenario, and every claim points to a public source.

Feedback and corrections: [open an issue](https://github.com/prismatic-labs/yarrow/issues).

## Run it

```bash
npm install
npm run dev          # syncs data to public/ and starts Astro (no validation)
npm run build        # validates data, syncs it, builds dist/
npm test             # vitest: data rules, security rules, geography, compute disclosure, model, depot exercise
npm run validate:data
```

The base path is `/yarrow`. Builds are static; no backend, no accounts, no AI model at runtime.

## Data

| Path | What it is |
|---|---|
| `data/v1/{routes,claims,incidents,sources,entities,edges}.json` | Canonical, versioned data. Schemas in `schema/v1/`. |
| `data/v1/log.json` | The daily log of the 60-day clock, newest entry first. The clock takes its answer from the newest entry. Each line of an entry names the organisations it is about (`org_ids`), from the `organisations` list that the map page of the log (`log/map/`) draws by country. |
| `data/v1/derived/compute-areas.json` | Data-centre totals by area, from Prismatic's London Compute Ring, with disclosure rules applied (`npm run derive:compute`). |
| `data/v1/derived/electricity-consumption-2024.json` | DESNZ local electricity use, 2024. |
| `data/geo/*.geojson` | Map layers built from cached raw files (`npm run build:geo`). |
| `data/raw/` | Raw downloads, gitignored, with hashes in `MANIFEST.json`. |

## Licences and attribution

Boundaries: Office for National Statistics, Open Government Licence v3.0; contains OS data © Crown copyright and database right 2024. Electricity distribution areas: supported by National Energy SO Open Data. M25 and Thames: © OpenStreetMap contributors, ODbL. Other figures remain with their publishers, as listed in `data/v1/sources.json`.

Prismatic Labs. Marco Zaccaria Di Fraia, research director; Claude Code as research lead.
