# CliffWatch NZ calculator

This is the Vercel project for custom New Zealand households for the year ending
31 March 2027. Set the project root to `nz-api`. The build fetches the Linux
Axiom executable. Both functions have a 60-second limit.
The deployment omits `hf-xet`, `jedi` and `plotly`. CI runs a calculation
with all three imports blocked and checks the 225 MiB bundle limit.

## Run locally

From this directory on Linux x86_64 or Apple Silicon, with uv and Python 3.12,
run the following commands.

```sh
uv sync --extra dev
uv run --no-sync python scripts/fetch_engine.py
OMP_NUM_THREADS=1 uv run --no-sync python -m pytest -q
OMP_NUM_THREADS=1 uv run --no-sync python -m api
```

Use `GET /api/metadata` and `POST /api/series` at `http://127.0.0.1:8000`.
Send a JSON object with `household` and optional `min_earned_income`,
`max_earned_income` and `step`. Only the first adult’s wages vary. Each point
shows the better of the two scenarios, keeping a paid benefit on a tie.
Subtract `household_costs` from `net_resources` once for income after costs.

Enter paid `childcare_hours` in the same order as `child_ages`, excluding
20 Hours ECE. The model covers paid care of at least three hours for children
under five at year end. It assumes work and paid care overlap, uses the shorter
working week for couples, and counts 26 weeks for a baby. For sole parents,
up to $20 per week in childcare fees after subsidy can be exempt from the
main benefit income test. The calculator omits travel,
KiwiSaver and student loans. Jobseeker Support is unavailable if either adult
is 18 or 19.

## Refresh Axiom

Run `uv run --no-sync python scripts/fetch_engine.py` to reinstall v0.1.2. It verifies
the release archive and records the executable hash for this platform in
`nz_cliff_watch/childcare.receipt.json`. Keep the receipt and compiled rules
in git. The binary is ignored. `NZ_AXIOM_ENGINE` can point to a binary with
the same recorded hash. Households without paid care can run without Axiom.

To update rules, set `RULESPEC` to a clean rulespec-nz checkout at the
intended commit and rebuild the module.

```sh
module=nz/regulations/social_security/childcare_assistance/core.yaml
nz_cliff_watch/bin/axiom-rules-engine compile --program "$RULESPEC/$module" --output nz_cliff_watch/childcare.compiled.json
git -C "$RULESPEC" rev-parse HEAD
shasum -a 256 "$RULESPEC/$module" nz_cliff_watch/childcare.compiled.json
```

Update `REVISION` in `childcare.py` and the commit and both rules hashes in
the receipt. Run the tests and review any changes against `tests/checkpoint.json.gz`.
The older `789e139.json.gz` fixture predates the childcare exemption.
