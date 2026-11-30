# Task Queue

## Current Priority: Rebound Screening and Feasibility (2026-11-30)

- [x] Clarify user intent: revise candidate selection, not the manual fill form; preserve holdings and all historical records.
- [x] Add independently confirmed rebound longs and failed-rebound shorts, with extension/volume/relative-strength gates; preserve 5-long/10-short maxima and no padding.
- [x] Version the 12/01 prospective cutover; 11/30 preview remains research-only. Separate performance by selection revision and use frozen execution configuration.
- [x] Reconcile entry trigger and chase limits for the new rules; preserve qualification, price, fee and sampling controls.
- [x] Add date-checked official day-trade/margin/lending diagnostics, one-lot risk budget analysis, classified database inventory and local sensitivity inputs.
- [x] Repair live quote candidate source, exchange channels, relative path, actual tick timestamps, browser freshness and Pages publication.
- [x] Run 126 Node and 43 Playwright tests, with 1 existing skip; verify official data and 5-long/5-short research output.
- [x] Production verified: final code `ae71f66`, CI `46348922513` (129 Node / 43 Playwright passed, 1 skip), research `46348945003`, Pages `46348971341`. LINE API accepted the revision-labeled research notice at 11:44:49 Taipei; delivery/read not confirmed. Quote job succeeded but returned zero fresh quotes, honestly marked unavailable.
- [ ] Confirm actual user capital and maximum per-trade loss; original 750 TWD model risk is unchanged and currently fits none of the 10 candidates at one lot.
- [ ] Obtain verifiable broker/channel-specific permissions, inventory, borrowing fees and adjusted history; research qualification alone does not enable execution.
- [ ] Accumulate prospective observations by regime/revision, including missed/blocked days; validate before claiming superior returns. Do not optimize thresholds merely to fill requested counts.

## Current Priority: Restore Operation (2026-11-30)

- [x] Audit real scheduled runs and data: 12 blocked days, no formal V2 archive, late cron runs falsely green; preserve those records.
- [x] Replace latest-only holiday calendar with year-specific queries and cross-year tests.
- [x] Add after-close preparation, archive-first readers, a separate report concurrency group, research-only recovery and visible pipeline health.
- [x] Distinguish delayed/recovery LINE messages; never turn a late list into a pre-open report or a simulated fill.
- [x] Recover 11/30 research with official 11/27 closes: 0 long / 10 short, no padding and no trade eligibility assumed.
- [x] Verify locally: 116 Node tests and 39 Playwright tests pass, 1 existing browser skip.
- [x] Production verified: CI `46338893408`, Pages `46339092616`, recovery `46338910728` succeeded. LINE API accepted the research notice at 11/30 10:09 Taipei; delivery/read not confirmed. Live desktop/mobile show current research without layout/script errors.
- [ ] Observe a real after-close scheduled freeze and the following morning publication; configured times are not delivery guarantees.
- [ ] Replace unreliable intraday cron sampling with a monitored service; Render connector currently needs reauthentication. Keep simulation fail-closed until timing and broker verification are available.

## Current Priority: V2 Cutover on 2026-11-12

The dated checklists below document legacy implementation, not validation of live trading performance. V2 supersedes their execution behavior.

- [x] Preserve legacy records and paper holdings; add separate versioned reports, simulations and summaries.
- [x] Independent long/short scores, regime gate and separate contrarian experiment; enforce user-requested maxima of 5 long / 10 short without padding.
- [x] Repair partial current-month index cache; fetch whole-market TWSE OHLCV by trading date with schema/date checks; reject gaps/future bars and unknown qualifications.
- [x] Prepare 06:10 / publish 07:00 workflows; immutable on-time report, no late fallback, observed fills instead of prior-close fills.
- [x] ATR risk model and same-signal 6% / 4% exit baseline; costs, slippage, missing-data states, zero-return observations and version-separated summaries.
- [x] V2 scanner desktop/mobile views and pre-open/daily/weekly LINE integration; credentials remain outside the repository.
- [x] Local verification: 108 Node tests; 33 Playwright tests passed, 1 skipped (existing suite), including the standalone order page. Official-data 11/12 preview: 0 long / 10 short, all unverified/observation-only.
- [x] Diagnose cloud CI's Ubuntu-mirror DNS stall; remove redundant system-package installation and bound installation/job time without bypassing tests.
- [x] Audit first 11/12 and subsequent scheduled runs: they missed cutoff; the expected successful cutover did not occur. See 11/30 recovery checklist, not a claim of production readiness.
- [ ] Connect verifiable corporate-action, eligibility and broker inventory/price-rule/cost evidence. Current candidates remain watch-only; do not fill these fields with assumed true/false values.
- [ ] Add complete TPEx historical coverage and point-in-time delisted/changed-security coverage; the initial pool is TWSE ordinary shares, not all Taiwan stocks.
- [ ] Collect a clean prospective sample, then validate on longer adjusted history using chronological walk-forward splits; report uncertainty, turnover, costs, regime performance and incomplete-day coverage. No automatic model promotion from a short profitable period.
- [ ] Replace best-effort GitHub intraday sampling with an appropriately monitored quote service before any claim of precise intraday execution.

## Priority 1: Separate Bullish and Bearish Models

- [x] Create separate deterministic scores for bullish reversal confirmation and bearish continuation.
- [x] Do not reuse the decline-risk score as a buy recommendation.
- [x] Add filters for price ceiling (default 50), minimum volume, disposition status, and trading eligibility.
- [x] Save every daily candidate snapshot to `data/shared/bullish-latest.json` and `data/shared/bearish-latest.json`, with immutable per-date history in `data/shared/bullish-history.json` and `data/shared/bearish-history.json`.

### Implementation notes

- `market-risk-scanner/scripts/models.js` holds pure `computeBullishScore`, `computeBearishScore`, `applyFilters`, and `staleness` functions.
- `update-risk-data.js` computes both scores per stock, applies filters, and writes `candidates.bullish` / `candidates.bearish` into `market-risk.json`.
- `save-shared-candidates.js` reads `market-risk.json` and writes the latest + history candidate files; it is wired into the `update-market-risk-scanner.yml` workflow after data generation.
- `index.html` shows separate bullish and bearish candidate tabs with pass/fail reasons and a stale-data warning.

### Remaining

- Priority 4 (shared agent workflow) is ongoing; keep secrets out of the repository and update `AI_CHANGELOG.md` after meaningful work.

## Priority 2: Long-Term Evaluation

- [x] Store signal date, trigger price, target, stop, maximum favorable excursion, maximum adverse excursion, exit reason, gross return, and net return.
- [x] Produce 3-day, 5-day, and 20-day performance summaries.
- [x] Compare model candidates against the TAIEX and against a simple random or liquidity-matched baseline.
- [x] Report win rate, average net return, profit factor, maximum drawdown, and sample size.

### Implementation notes

- `market-risk-scanner/scripts/evaluation.js` holds pure `buildTradeRecord`, `summarizeTrades`, and `compareToBaseline` functions.
- `market-risk-scanner/scripts/evaluate-candidates.js` generates historical signals, computes forward returns, and writes `data/shared/evaluation.json`.
- Trade records include entry/target/stop, MFE/MAE, exit reason, gross/net return, and 3/5/20-day returns. Net return subtracts commission (0.1425% per side) and 0.3% sale tax.
- Benchmarks: TAIEX 20-day forward return and a liquidity-matched baseline (all stocks with average volume >= 500,000).

## Priority 3: Visual Interface

- [x] Add separate tabs for bullish candidates, bearish candidates, actual holdings, and historical performance.
- [x] Display data timestamp and stale-data warnings prominently.
- [x] Show why each candidate passed or failed each rule.
- [x] Keep paper trades separate from unfilled candidates.

### Implementation notes

- `market-risk-scanner/index.html` now has four tabs: 多頭候選, 空頭候選, 實際持倉, 歷史績效.
- Holdings tab reads `data/paper-trade-positions.json` and `data/paper-trade-latest.json`, showing buy/current price and estimated P/L; kept separate from unfilled candidates.
- History tab reads `data/shared/evaluation-summary.json` (a small summary of `evaluation.json`) and shows model summaries and benchmark comparison.
- The status line shows the snapshot generation timestamp and stale-data warnings.

## Priority 4: Shared Agent Workflow

- Copilot and Codex must update `AI_CHANGELOG.md` after meaningful work.
- Work sequentially when touching shared files.
- Keep secrets in environment variables or platform secret stores only.
- [x] Add a reusable TWSE MIS intraday analyzer that preserves the latest complete daily snapshot and requires model/relative-strength/forecast direction agreement.

## Priority 5: Pre-open Quant Research Upgrade

- [x] Add a strict pre-open research engine with Taiwan tick sizes, 61-bar feature validation, liquidity/price/disposition/trading-eligibility gates, next-open simulation, stop-first same-bar handling, locked-limit unfilled handling, and fee/tax-aware net returns.
- [x] Add a 07:00 Asia/Taipei GitHub Actions workflow that refreshes scanner data and publishes `data/shared/preopen-report.json` plus immutable `data/shared/preopen-history.json`.
- [x] Keep the published report capped at 5 long candidates and 10 short candidates, and filter out legacy rows that are ineligible, DR listings, or direction-conflicting with the OLS prediction.
- [x] Persist 61+ trading days of OHLCV history per stock so `preopen-research.js` can fully replace the legacy snapshot ranking in the published report. Added `market-risk-scanner/scripts/persist-ohlcv-history.js` (official TWSE STOCK_DAY for listed, TPEx OpenAPI for OTC, TAIEX via MI_5MINS_HIST), incremental with bounded concurrency; `build-preopen-report.js` now prefers the strict engine when candidate OHLCV + index align through the report data date, otherwise falls back to legacy ranking (`modelStatus` reflects which path was used).
- [ ] Broker-side inventory confirmation remains unimplemented. Legacy `MI_MARGN` quotas were incorrectly treated as sufficient for a tradability badge; V2 never infers broker inventory from those quotas. See the current verification integration task above.
- [x] Add a UI panel for `preopen-report.json` so non-technical users can view the 07:00 long/short report directly on the scanner page.

## Priority 6: Daily Pre-open Candidate Intraday Simulator

- [x] Add `scripts/simulate-preopen-candidates.js` to simulate the given day's 15 report candidates (5 long + 10 short) at intraday moments using official TWSE MIS live quotes, with a fill at the report `close` basis.
- [x] Implement the user-confirmed exit strategy: +6% take-profit, -4% stop-loss, force-close at 13:00 Taipei, no overnight; long/short thresholds mirrored.
- [x] Include commission (0.1425%/side, min TWD 20) and 0.3% sale transaction tax in net P/L, per AGENTS.md.
- [x] Add `data/preopen-simulation-latest.json` (overwrite) and `data/preopen-simulation-history.json` (append) outputs.
- [x] Add `.github/workflows/simulate-preopen-candidates.yml` running every 30 min during Taipei 09:00-13:30 on weekdays.
- [x] Add `tests/preopen-simulation.test.js` covering tick sizes, long/short exits, and force-close.
- [x] Add a "候選模擬" tab to `market-risk-scanner/index.html` rendering the latest simulation snapshot (report date, net P/L, exit counts, long/short tables with live prices and exit status).
- [x] Report detailed per-trade amounts: quantity, buy/sell price and amount, commission, sale tax, gross/net P/L; plus snapshot totals for buy, sell, commission, and tax.
- [x] Keep one final simulation record per trading day (`marketDate`) so a 30-day window is 30 clean daily records.
- [x] Add daily fund detail and a rolling 30-day cumulative view (days, net P/L, return %, invested capital, buy/sell, commission, tax) to the 候選模擬 tab.
- [x] Switch to day-trade margin basis (定稿): long = 40% margin buy, short = 90% margin sell, day-trade sale tax 0.15%, invested capital = 市值×保證金比例, 投報率 = 淨損益 ÷ investedCapital.
- [x] Add a "每日盈虧（累積）" chart to the 候選模擬 tab showing per-day net P/L bars plus a cumulative curve and cumulative-detail card.
- [x] Enable LINE push: `LINE_CHANNEL_ID`, `LINE_CHANNEL_SECRET`, and `LINE_USER_ID` are set as repo secrets; a live test push was confirmed received on 2026-09-15. Pre-open report (08:00), candidate simulation summaries, and paper-trade alert monitors can now push to the user's LINE.

## Priority 7: Restore 08:00 Pre-open Report Schedule

- [x] Diagnose why the 08:00 pre-open report LINE push stopped firing on 2026-09-16: the send step's `if:` referenced `secrets.LINE_USER_ID` / `secrets.LINE_CHANNEL_*` directly, which GitHub rejects at workflow validation; the failing validation also disables the workflow's `schedule` trigger, so the 08:00 run never started.
- [x] Fix `.github/workflows/preopen-research-report.yml`: move LINE secrets to job-level `env` and make the send step's `if` read them via the `env` context; require `LINE_USER_ID` plus either a long-lived token OR (channel id + secret). No secrets stored in the repo.
- [ ] Deploy the fix and re-run the pre-open workflow manually once so GitHub re-registers the schedule; confirm the 08:00 push the following morning. Until then, the simulate workflow and other LINE pushes continue to run unaffected.

## Priority 8: Weekly Strategy Sample Accumulation

- [x] Confirm the strategy's long-term record is `data/preopen-simulation-history.json`, currently only 3 days (9/15–9/17). Sample is too small to judge viability; plan is to accumulate one record per trading day and review once enough weeks accumulate.
- [x] Add `scripts/weekly-strategy-summary.js` (pure, tested): aggregates daily records into cumulative net P/L, total return %, win rate, max drawdown (and %), expected value (avg daily), exit breakdown; renders a Chinese LINE-friendly summary; writes `data/shared/strategy-weekly-latest.json` + `data/shared/strategy-weekly-history.json`; pushes to LINE via job-level env.
- [x] Add `.github/workflows/weekly-strategy-summary.yml` running every Monday 09:00 Taipei (01:00 UTC, cron `0 1 * * 1`) + `workflow_dispatch`. Uses job-level `env` for LINE secrets (never `secrets.*` in an `if:`).
- [x] Add `tests/weekly-strategy-summary.test.js` (5 cases: aggregation, sorting/mix, max drawdown, invalid rows, text rendering).
- [ ] Review accumulated strategy stats every few weeks; decide strategy viability only after a meaningful sample (e.g. 15–20+ trading days).
