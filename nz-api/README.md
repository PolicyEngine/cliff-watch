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
uv sync --locked --extra dev
uv run --no-sync python scripts/fetch_engine.py
OMP_NUM_THREADS=1 uv run --no-sync python -m pytest -q
OMP_NUM_THREADS=1 uv run --no-sync python -m api
```

Use `GET /api/metadata` and `POST /api/series` at `http://127.0.0.1:8000`.
Send a JSON object with `household` and optional `min_earned_income`,
`max_earned_income` and `step`. Only the first adult’s wages vary. Each point
shows the better of the two scenarios, keeping a paid benefit on a tie.
Once the benefit ends, `receiving` is the same as `without_benefit`. A benefit that
rounds to less than a cent a year counts as ended.
Subtract `household_costs` from `net_resources` once for income after costs.

Enter paid `childcare_hours` in the same order as `child_ages`, excluding
20 Hours ECE. The model covers paid care of at least three hours for children
under five at year end. It assumes work and paid care overlap, and counts 26 weeks
for a baby. For sole parents, up to $20 per week in childcare fees after subsidy can
be exempt from the main benefit income test. That test runs separately for each half
of the year when a baby's care starts in October. A benefit that would last only half
the year counts as not claimed. The calculator omits KiwiSaver and student loans.

Jobseeker Support ends when a person works 30 hours a week or more. For a couple,
this applies only when both partners work 30 hours or more, because either can apply.
A partner whose hours you leave out counts as working fewer than 30. Hours are pay divided by 52 and by the
hourly wage.

The calculator also makes these choices:

- For couples, we count the working hours of the parent who works fewer hours, as
  Work and Income's staff guide does; if the other parent is the child's main
  caregiver, the law may allow more.
- We round weekly hours of work and care up to a whole hour for the Childcare Subsidy,
  as Work and Income can. The subsidy never passes the fees.
- We don't count lunch breaks or travel to childcare, which Work and Income also pays
  for.
- When a parent works under 9 hours a week, we still count up to 9 hours of Childcare
  Subsidy for each child, because the staff manual sets no work condition for
  them; the law may pay only for the hours worked.
- We assume that a family takes every Working for Families payment it qualifies for,
  even when it would be better off going without and keeping the independent earner tax
  credit (up to $520 a year for each adult).
- We drop the cents of weekly income for Jobseeker Support, and of yearly income for
  Sole Parent Support, as Work and Income does. Sole Parent Support is assessed over 52
  weeks, so its cents drop once, after the childcare amount comes off (Social Security
  Regulations 2018, regulation 205 and Schedule 6). Without childcare costs it ends at
  $49,736 a year, the figure Work and Income publishes. Work and Income has no example
  with cents for Sole Parent Support, so we follow its example for NZ Super. Counting
  every cent instead would change Sole Parent Support by at most 70 cents a year.

`weekly_rent` is rent only. The Accommodation Supplement counts 62% of board,
so entering board here would overstate it.

Send `partner_wages` and `cash_assets` in whole dollars. `hourly_wage`,
`weekly_rent`, `childcare_hourly_fee`, `partner_hours` and `childcare_hours` can
have two decimal places. Finer figures could round across a threshold.

Yearly amounts can differ from exact arithmetic by a cent. The service has the
tax model store amounts in 64 bits instead of its usual 32, but the model still
rounds some Working for Families steps to 32. The Family Tax Credit, In-Work Tax
Credit and Best Start fall for each whole dollar of family income, so when
income is within a cent or so of a whole dollar they can be one step out: 27.5
cents for the first two together, and 21 cents for Best Start. Net income is
within $1 a year. When a household does as well with a benefit as without it, to
within $1, the service can show either.

The page compares these rounded amounts when it decides what to report as a
cliff, so a fall within a cent or so of one of its limits can go either way.

The service refuses these households with a 400 and a plain sentence:

- anyone aged 65 or over, because NZ Super isn't included
- Jobseeker Support if either adult is 18 or 19
- Sole Parent Support if the parent is under 20, or the youngest child is 14 or older
- a main benefit if a birth in the year would change it, for a couple's first child or a
  single parent with no child aged 1 to 13
- any figure with more decimal places than those above, an hourly wage over $1,000, or
  partner wages over $1,000,000
- cash assets over $1,000,000,000
- more than 2,500 pay points times children in paid care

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

Update `REVISION` in `childcare.py`, the commit and both rules hashes in the
receipt, and the commit in `tests/test_api.py`.

To update policyengine-nz, change its commit in `pyproject.toml`,
`MODEL_COMMIT` in `config.py` and `tests/test_api.py`, then run `uv lock`.

After either update, `tests/test_checkpoint.py` fails wherever a figure changed.
Rebuild the saved results, and explain every difference before you commit them.

```sh
OMP_NUM_THREADS=1 uv run --no-sync python -m tests.make_checkpoint
```

The older `789e139.json.gz` fixture predates six corrections: the childcare
exemption, counting a baby for the Accommodation Supplement only from birth,
ending a benefit's other effects on the `receiving` line when the benefit ends,
rounding up each winter instalment, dropping the cents of yearly income for
Sole Parent Support, and rounding up hours of childcare and work.
