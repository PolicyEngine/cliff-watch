# Benefit Cliff Calculator

CliffWatch compares modeled household resources across earnings levels and states. Users can open a precomputed chart for a sampled household or enter their own household for an on-demand PolicyEngine calculation.

## What This Repo Does

- compares a selected household across all 50 states and DC
- traces a single household through an earnings curve to surface cliffs
- shows a first-pass modeled bundle of:
  - SNAP
  - TANF or state equivalent
  - WIC
  - free school meals
  - refundable tax credits
  - healthcare value

The v1 metric is:

`net resources = market income + modeled support - taxes before refundable credits`

## Chart views

The cliff chart draws one accounting identity — `net income = earnings + supports − taxes − household costs` — from four angles, controlled by two toggles:

| | Total | By program |
| --- | --- | --- |
| **Net income** | net income line with cliff markers and dead-zone shading | stacked program areas summing to the net income line |
| **Marginal tax rate** | step line of the rate between sampled earnings points | stacked per-program contributions (`−Δprogram / Δearnings`) summing to the total rate |

Because differencing is linear, the marginal tax rate decomposes exactly: each program's phase-out (or phase-in, shown below zero) stacks to the combined rate. The rate axis caps at 100% — cliffs push far past it, and the tooltip reports exact rates. The registry that drives all four views lives in `frontend/src/utils/chartModel.js`.

## Architecture

| Layer | Technology |
| --- | --- |
| Frontend | Next.js static export, React, Recharts |
| Runtime calculations | Python, `calculate_household` from [policyengine.py](https://github.com/PolicyEngine/policyengine.py), which runs [PolicyEngine US](https://github.com/PolicyEngine/policyengine-us) |
| Local API | built-in `http.server` wrapper around shared compute helpers |
| Deploy target | static frontend + serverless-style `api/` handlers |

CliffWatch calculates custom households on demand and caches repeated requests in memory by input signature.

**Try a sample household** opens a chart from the shared wizard’s 2024 US microdata catalog. The catalog supplies the state. CliffWatch uses an editable example ZIP from that state or keeps the user’s ZIP if it matches. An example ZIP is the most populous single-county residential ZIP in the state that the wizard recognizes, using the bundled 2020 Census lookup.

For a sample with an example ZIP, CliffWatch downloads the selected household’s earnings curve, including the more closely spaced observations around each cliff. Its share link opens the same chart. The browser checks the calculation inputs and model revision. It can reopen a finished chart from browser storage. For an older link without a sample ID, the browser looks for a match locally using the state’s chart file. Custom inputs, missing intervals and model revisions without matching results use the live calculator.

After changing the model, ZIP data, sample catalog or refinement intervals, install the frontend dependencies and run `uv run python -m scripts.build_sample_charts` from the repository root. Commit the regenerated state bundles with the change. The frontend extracts individual chart files from those bundles during development and production builds. CI checks that every catalog slot and every requested cliff interval has a saved result.

More detail is in [COMPUTE_STRATEGY.md](COMPUTE_STRATEGY.md).

## Repo Layout

- `frontend/`: React app
- `cliff_watch/`: installable Python package with the calculator, config, and a local dev API server
- `api/`: serverless-style request handlers that share the same compute layer
- `examples/`: sample payloads for the CLI
- `tests/`: pytest suite
- `docs/`: static build output from Vite

## Getting Started

### 1. Python setup

Install the locked environment Vercel deploys:

```bash
uv sync --extra dev
```

The calculator runs on `pe.us.calculate_household` from [policyengine.py](https://github.com/PolicyEngine/policyengine.py). `pyproject.toml` pins `policyengine` and the engine (`policyengine-us`, `policyengine-core`, `spm-calculator`) exactly, with the reason for each pin, and `uv.lock` locks the rest. `requirements.txt` and `modal_app.py` repeat the four pins, and `tests/test_engine_pins.py` fails when they disagree. `GET /api/metadata` reports the deployed versions under `engine`. Bump a pin on purpose: engine releases change displayed numbers, so compare `/api/series` output before and after.

policyengine.py warns at import when the installed `policyengine-us` differs from the release its national dataset was certified with, and it calculates with the installed one. CliffWatch loads no dataset, so `cliff_watch/engine.py` hides that warning.

To calculate with a local `policyengine-us` checkout, install it into the environment. CliffWatch then calculates sample charts with that checkout as well.

```bash
uv pip install -e ../policyengine-us
```

### 2. Frontend setup

```bash
cd frontend
bun install
```

### 3. Run locally

Start the local API:

```bash
cliff-watch-dev-server
```

In a second terminal:

```bash
cd frontend
bun run dev
```

The app will run at `http://localhost:3000/`, with `/api/*` proxied to the local Python server.

## Tests

```bash
uv run pytest                  # calculator, payload invariants, JS-vs-Python builder differential
cd frontend && bun run test    # Vitest, including fast-check payload invariants
```

Both suites check the situation builders (`cliff_watch/calculator.py` and
`frontend/src/policyengineApi.js`) against the PolicyEngine US variable graph.
Some PolicyEngine US variables are sums of components (`adds`). An input on
such a total replaces the sum, so every rule that reads a component sees zero:
sending `pension_income` once left pension income out of AGI. The builders
therefore send each income field to a component (`HEAD_INCOME_INPUTS`), and the
invariant tests fail if either builder sets a total that isn't listed, with a
reason, in `REVIEWED_TOTAL_INPUTS`. The frontend tests read a snapshot of the
graph; regenerate it after changing either builder or the pinned
`policyengine-us`:

```bash
uv run python scripts/generate_variable_graph.py
```

Opt-in live checks post built situations to api.policyengine.org. They send no
credential, so they stop working once the Public API accepts only PolicyEngine's
own servers:

```bash
POLICYENGINE_LIVE_API=1 uv run pytest tests/test_live_policyengine_api.py
cd frontend && bun run test:live
```

## Modal Fallback API

If the public PolicyEngine API has not yet picked up a required
`policyengine-us` fix, deploy the same CliffWatch compute layer to Modal and
point the frontend at it.

First verify the Modal CLI is using the PolicyEngine workspace:

```bash
modal token new --profile policyengine  # only needed the first time
modal profile activate policyengine
modal profile list
```

Then deploy the backend:

```bash
modal deploy modal_app.py --env main
```

The production URL should look like:

```text
https://policyengine--cliff-watch-fastapi-app.modal.run
```

Set the frontend environment variable to that origin and redeploy the frontend:

```bash
vercel env add NEXT_PUBLIC_CLIFF_WATCH_API_ORIGIN production
vercel --prod --force --yes --scope policy-engine
```

With that variable set, browser requests go to the Modal backend's
`/api/metadata`, `/api/calculate`, `/api/series`, and `/api/households` routes.

## Cold-start install

The function's dependencies exceed the 225 MiB that Vercel's Python runtime bundles, so the runtime installs the public ones into `/tmp` when an instance starts, before any of this app's code runs. Packages with a URL source stay in the zip. That install runs under two platform limits:

- Lambda gives an instance's init 10 seconds. An init that runs longer stops and starts again on the same instance, and `/tmp` keeps what it wrote.
- `/tmp` holds about 513 MiB, and each file takes whole 4 KiB blocks, so many small files take more room than their sizes add up to.

An install that stops partway leaves its temporary files in `/tmp`. If a complete install no longer fits beside them, every request on that instance fails with "No space left on device" until the platform replaces it. So `pyproject.toml` removes packages a household calculation never imports and gives `policyengine` and `policyengine-us` URL sources, and `tests/test_deploy_footprint.py` fails if a complete install stops fitting on top of a stopped one. If that test fails after a version bump, trim another package or give one a URL source. `spm-calculator`, at 57 MiB, comes next. `main` requires no checks, so a failing run warns the author of a bump and doesn't block its merge.

## County from ZIP

The form asks for a ZIP and no county. The API resolves the county, so the form, share links, direct API calls and the Modal fallback all follow one rule:

1. An explicit `county`, such as a share link's `county=MIDDLESEX_COUNTY_MA`, always wins.
2. Otherwise the household gets the ZIP's first county in its state. A ZIP that spans counties lists the county with the most 2020 Census residents first, and a tie goes to the lower county code.
3. A ZIP code tabulation area (ZCTA) with no residents ranks its counties by land area.
4. A ZIP with no ZCTA of its own, such as a post-office-box ZIP, uses GeoNames' county, or else the first county in its state of the ZCTA the crosswalk gives it.
5. A ZIP with no county in the household's state resolves to nothing. policyengine-us then uses the state's first county alphabetically, and the results page says so.

A series response carries a `location` block saying which county the calculation used and why (`source` is `explicit`, `zip` or `none`). When a ZIP spans counties, the results page shows each county's share of the ZIP's residents and lets the user pick another. The choice goes in the share link, and editing the ZIP clears it. The API also sends the ZIP to policyengine-us, because Los Angeles County's rating area reads it.

The small-area rent variables read the ZIP too, but no household takes up housing assistance. CliffWatch has no input for whether a household holds a voucher (#30), and its rent field also takes mortgage payments, so wherever the ZIP carries a payment standard the engine would otherwise pay a voucher's subsidy to renters and homeowners alike.

policyengine-us finds a county's ACA rating area by joining the county's code to its rating-area files, and it gives rating area 1 to any county the join misses. `tests/test_zip_county_engine.py` fails if an engine update leaves any county in the table without a rating area or a benchmark premium.

`scripts/build_zip_county.py` builds `cliff_watch/data/zip_county.json.gz`. It reads the [Census 2020 ZCTA-county relationship file](https://www.census.gov/geographies/reference-files/time-series/geo/relationship-files.html), [2020 DHC table P1](https://api.census.gov/data/2020/dec/dhc) at summary level 881, [GeoNames US postal codes](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); the table keeps each ZIP's county and drops the rest) and the UDS Mapper ZIP-to-ZCTA crosswalk as `policyengine-us-data` stored it. The script's docstring lists the sources, and the table's `meta` block records each downloaded file's hash.

Rebuild the table when `policyengine-us` renames a county; `tests/test_zip_county.py` fails if a code stops being an engine county.

```bash
CENSUS_API_KEY=... uv run python scripts/build_zip_county.py --cache-dir /tmp/zip-county
```

## Quick CLI Smoke Test

You can also run the calculator without the frontend:

```bash
python3 -m cliff_watch.calculator examples/sample_household.json --mode household
python3 -m cliff_watch.calculator examples/sample_household.json --mode states
python3 -m cliff_watch.calculator examples/sample_household.json --mode series
```

## Current Scope Notes

- Household inputs are person-based in v1, with each family member entered individually by type and age.
- Earnings are assigned to the first adult and held constant over the year.
- A second adult is treated as a spouse, and later adults are modeled as additional household members in the same household unit.
- The form has no county field. The API resolves the county from the ZIP, as [County from ZIP](#county-from-zip) describes.
- Head Start, Early Head Start and school meals cover part of the year for a family that qualifies only through monthly assistance such as SNAP. policyengine-us counts them from the family's first month of that assistance through December ([PolicyEngine/policyengine-us#10766](https://github.com/PolicyEngine/policyengine-us/pull/10766)). USDA updates SNAP's income limits and benefits each October, so just past the limits that apply in January, a family can get three months of SNAP and three twelfths of a year of these programs.
- The modeled bundle is intentionally narrower than every possible administrative program.
- Every adult counts as working 40 hours a week at every earnings level, including zero, because the form doesn't ask about hours. Tests that count hours therefore pass at every wage: SNAP's time limit, child care activity tests such as Rhode Island's and, from 2027, Medicaid's community engagement test. Some states' child care rules also ask for earnings, such as California's CalWORKs child care, so a family without any fails those.
- A household that selects TANF counts as enrolled at every earnings level, even where the calculated grant is zero, so rules that favor enrolled families apply throughout, such as Nebraska's waived child care fee and Florida's extra earnings disregard.
- State and local taxes include the local taxes policyengine-us derives from a household's county: New York City's income tax, Maryland's and Indiana's county income taxes, Louisville's and Lexington's occupational taxes, and Multnomah County's preschool tax in Oregon. The engine needs to know more than a county for other local taxes, such as Philadelphia's wage tax, so the chart leaves them out. The line also holds the state payroll contributions policyengine-us models in 16 states, such as California's State Disability Insurance and Hawaii's Temporary Disability Insurance, which the engine counts in employee payroll tax beside Social Security and Medicare.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).
