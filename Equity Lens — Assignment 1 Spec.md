# Assignment 1 — Equity Lens, the Analytics Engine

Standalone package for the first iteration. No AI anywhere in this tier. It contains the data contracts, module boundaries, calculation rules, and fourteen build commands (C01–C14).

> **As built (version 1.1.0).** The original fourteen commands were built first, then three hardening follow-ups were added after live testing exposed gaps the terminal tests could not: C15 Stooq proof-of-work challenge solving, C16 Yahoo Finance chart fallback when Stooq fails, and C17 the Health `0/6` fix. This spec has been reconciled against the code as it stands — where the original text and the code disagree, the code wins and the correction is noted inline. `node --test` passes **154 tests** across 15 suites. The project is **not a git repository** (see §10).

---

## 1. What this tier is for

A stock research dashboard that runs entirely on deterministic code. Type a ticker, get its fundamentals, its return history, its technical position, a discounted cash flow valuation you can adjust by hand, and a portfolio that tracks what you own.

The teaching point is that a browser extension can do substantial real work with no model at all: fetch two public data sources, cache them, align dates correctly, compute, and render. Everything later tiers display or describe is produced here.

**Hard scope line:** no LLM, no content script, no third-party page reading. This tier cannot be broken by a website redesign because it never touches a website.

---

## 2. Data sources

The SEC endpoints were verified responding before this spec was written; the price sources were hardened afterwards (see §11).

| Source | Endpoint | Gives |
|---|---|---|
| Stooq daily prices (primary) | `https://stooq.com/q/d/l/?s=aapl.us&i=d` | CSV: `Date,Open,High,Low,Close,Volume`, full history, no key. Automated clients now often get a proof-of-work challenge page instead of CSV — see §11.1 |
| Yahoo Finance chart (fallback only) | `https://query2.finance.yahoo.com/v8/finance/chart/AAPL?range=10y&interval=1d` (`query1` tried second) | JSON daily candles, last 10 years, no key, no login. The JavaScript equivalent of Python's `yfinance`, which cannot run in an MV3 extension. Daily data only (last close), not intraday real-time pricing |
| SEC ticker map | `https://www.sec.gov/files/company_tickers.json` | ticker → CIK and company name |
| SEC submissions | `https://data.sec.gov/submissions/CIK0000320193.json` | filings list, SIC code and industry description |
| SEC XBRL concept | `https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetIncomeLoss.json` | one financial metric, full annual series |

US tickers on Stooq are lowercase plus `.us`. Yahoo symbols are uppercase. CIKs are zero-padded to ten digits in every SEC URL. The price chain is: Stooq (with up to two challenge rounds) → Yahoo `query2` → Yahoo `query1`; the dashboard labels which source served the prices (`source: "stooq" | "yahoo"`).

**Use the per-concept endpoint, not `companyfacts`.** The all-facts endpoint for a large filer is many megabytes, and parsing that inside a service worker to extract eight numbers is wasteful and slow. Eight small concept requests, cached for a day, is the better trade. Say this in the write-up; it is a real engineering decision.

---

## 3. The one hard risk: XBRL tag variance

Companies do not agree on tag names. Revenue is reported as `Revenues` by some filers, `RevenueFromContractWithCustomerExcludingAssessedTax` by many, and `SalesRevenueNet` by others. A naive lookup returns nothing for a large share of tickers, and the failure looks like a data outage rather than a bug.

Every metric is therefore fetched through an **ordered fallback chain**:

```js
export const METRIC_TAGS = {
  revenue: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"],
  net_income: ["NetIncomeLoss"],
  operating_income: ["OperatingIncomeLoss"],
  eps_diluted: ["EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted"],
  operating_cash_flow: ["NetCashProvidedByUsedInOperatingActivities"],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
  cash: ["CashAndCashEquivalentsAtCarryingValue"],
  debt: ["LongTermDebtNoncurrent", "LongTermDebt"],
  equity: ["StockholdersEquity"],
  shares: ["WeightedAverageNumberOfDilutedSharesOutstanding", "CommonStockSharesOutstanding"]
};
```

Rules that follow from this (as implemented in `src/sources/fundamentals.js`):

1. The first tag whose **annual** entries are non-empty wins, not the first tag with any data. Companies switch tags mid-history. A failed request for one tag counts as a miss and the chain continues.
2. The metric result records which tag supplied it and every tag attempted: `{ metric, available, tag, series, tried }`.
3. If every tag misses, the metric is `{ available: false, tag: null, series: [], tried: [...] }`. It renders as unavailable with the tags listed. **Never zero, never silently blank.**
4. Annual periods only: `fp` is `FY`, or the period spans roughly a year (300–400 days, covering 52/53-week fiscal years). Entries are deduplicated by fiscal year, preferring the later `filed` date. If a company reports on a non-calendar fiscal year, keep its own `fy` labels rather than forcing calendar years.

`assembleFundamentals(cik, deps)` fetches all ten metrics in parallel and returns `{ ok: true, metrics, latestFy }` (`latestFy` is the max fiscal year across available series, or `null`).

This deserved its own command and its own tests. It is the most likely place to lose a day.

---

## 4. File structure

```
(working directory root — no git repo, no docs/ folder, no .gitignore)
├── manifest.json, README.md, icons/  (16/32/128 PNGs)
├── data/
│   ├── fixtures/{prices-AAPL.json, prices-SPY.json, facts-AAPL.json, tickers.json}
│   └── peers.json                  curated peer sets per ticker (8 keys)
├── src/
│   ├── background/service-worker.js  preflight probes only
│   ├── lib/                          pure, Node-importable
│   │   ├── csv.js                  parseStooqCsv
│   │   ├── yahoo-chart.js          parseYahooChart — same candle shape as Stooq
│   │   ├── series.js              annual series extraction from XBRL entries
│   │   ├── metrics.js             derived metrics + healthScore
│   │   ├── returns.js             dailyReturns, yearlyReturns, monthlyMatrix
│   │   ├── seasonality.js         month averages, quarterly ranking
│   │   ├── technicals.js          RSI, moving averages, 52-week range
│   │   ├── dcf.js                 two-stage DCF, scenarios, sensitivity
│   │   ├── valuation.js           growth-vs-valuation label, healthScore re-export
│   │   ├── peers.js               peer comparison maths
│   │   ├── portfolio.js           holdings, cost basis, profit and loss
│   │   └── format.js              formatPct, formatMoney, formatCompact, formatDate, …
│   ├── sources/                     the only network callers
│   │   ├── price-source.js        fetchPrices — Stooq primary, Yahoo fallback
│   │   ├── stooq-verify.js        proof-of-work challenge: parse/solve/verify
│   │   ├── sec-source.js          fetchTickerMap, fetchSubmissions, fetchConcept
│   │   ├── fundamentals.js        tag-chain fetch and assemble
│   │   ├── cache.js               getCached, setCached, ttl keys, 500-entry cap
│   │   ├── demo.js                fixture mode + settings (chrome.storage.sync)
│   │   └── portfolio-store.js     el:portfolio in chrome.storage.local
│   └── ui/
│       ├── dashboard.html/js/css  the full-page app (5 tabs)
│       ├── popup.html/js/css      ticker entry + open dashboard (no data fetching)
│       └── options.html/js        benchmark, demo mode, clear cache
└── test/                          15 suites, 154 tests: one per module + stooq-verify, yahoo-chart
```

### Module rules, binding

1. `src/lib/*` never references `chrome`, `window`, `fetch`, `document`. Pure, importable by Node. (This includes `yahoo-chart.js`, which only parses JSON — the fetch lives in `price-source.js`.)
2. Zero dependencies. No npm install, ever.
3. Only `src/sources/*` performs network calls.
4. No content script. No `activeTab`. **Five** host permissions (Stooq, `www.sec.gov`, `data.sec.gov`, `query1`/`query2.finance.yahoo.com`) — the two Yahoo hosts were added with the fallback in C16. Permissions: `storage` only.
5. Tests run with `node --test` (or `node --test test/*.test.js`). No framework, no jsdom. Inject dependencies (fake `fetchFn`/`storage`) rather than mocking modules.
6. Every calculation module takes plain data in and returns plain data out, so it is testable without a browser.

---

## 5. Calculation contracts

### Fundamentals

`buildAnnualSeries(conceptJson)` returns entries sorted by fiscal year, deduplicated by preferring the later `filed` date for the same period, keeping `{ fy, end, val, form, tag }`.

`computeMetrics(fundamentals)` accepts the `assembleFundamentals()` result (or a bare `{ metricKey: [...] }` series map) and returns `{ metrics, series, latestFy, latestEntries }`. `series` holds chart-ready `{ fy, value }` arrays (`revenue_series`, `net_income_series`, `eps_series`, `operating_margin_series`).

`metrics` covers: revenue growth year over year and three-year CAGR; net margin, operating margin, and their year-over-year changes in percentage points; diluted EPS, EPS growth, and EPS three-year CAGR; free cash flow (operating cash flow minus capex) and FCF margin; net debt (debt minus cash) and debt to equity; plus `revenue_latest`, `net_income_latest`, `shares_latest`, and `latest_fy`.

Each output carries `{ value, available, reason }` so a missing input propagates as unavailable rather than NaN. **No module may ever return NaN or Infinity.** Guard every division. (The earlier `assembleFundamentals(rawByMetric)` wording was superseded — assembly lives in the sources layer, not the lib.)

### Returns

`dailyReturns(candles)` — close-to-close percent change, skipping the first candle. Zero previous close → entry skipped, never Infinity.
`yearlyReturns(candles)` — percent change per calendar year, computed from the first and last close of each year. (Takes candles, not daily returns.)
`monthlyMatrix(candles)` — a year × month grid of percent returns, with null for months with no data **and for single-candle months** (first == last would fake 0%), which is what the heatmap consumes.
`topMoves(returns, n)` — largest absolute daily moves.
`sortCandles(candles)` and `priceReturn(candles, tradingDays)` — shared helpers (the latter powers the benchmark comparison).

### Seasonality

`monthAverages(monthlyMatrix)` — mean return per calendar month across all years, plus the count of years contributing.
`quarterlyRanking(returns)` — mean return per quarter, sorted, with the number of observations. Label this as seasonality from prices, not business-cycle detection.

### Technicals

`rsi(candles, period)` — standard Wilder RSI, period 14, returning `{ value, series }`. Needs at least period plus one candles or returns unavailable.
`movingAverage(candles, window)` — 50 and 200 day simple moving averages, plus whether price is above each.
`rangePosition(candles)` — 52-week high, low, and where the current price sits between them as a percentage.
`momentumSummary(candles)` — combines the above into a small labelled summary. Labels are strings chosen by explicit thresholds, each threshold printed.

### DCF

`runDCF(input)` where input is:

```js
{ fcfBase, shares, netDebt, growthYears1to5, growthYears6to10, terminalGrowth,
  discountRate, scenario }
```

Two-stage model: years 1 to 5 grow at `growthYears1to5`, years 6 to 10 fade **linearly from `growthYears1to5` to `growthYears6to10`** (not to terminal growth), terminal value by Gordon growth at `terminalGrowth` using year 11 cash flow. Discount every year at `discountRate`. Enterprise value is the sum; equity value is enterprise value minus net debt; fair value per share is equity value divided by shares.

Returns `{ ok: true, fairValue, enterpriseValue, equityValue, terminalValue, pvExplicit, pvTerminal, warnings, schedule }` — `warnings` flags negative or zero base FCF; `schedule` lists each year's growth/FCF/PV. Invalid inputs return `{ ok: false, reason }` (plus `detail` for non-finite fields).

`scenarioInputs(base, scenario)` produces bear, base and bull variants by adjusting **both** growth inputs and `terminalGrowth` by the same growth delta, and the discount rate by its own delta. The adjustments are named constants (`SCENARIO_ADJUSTMENTS`: bear −3pp growth / +2pp discount, bull +3pp / −2pp), not magic numbers.

`marginOfSafety(fairValue, price)` returns `{ pct, available, label }` — the percentage discount of price to fair value, sign meaningful: positive means the price is below fair value. Labels: `undervalued` above 20, `fair` between −10 and 20, `overvalued` below −10.

`sensitivityMatrix(base, discountRates, growthRates)` returns a 2D array (rows = discount rates, columns = growth rates) of `{ discountRate, growthRate, fairValue }`, with **null** for cells that would be invalid (e.g. discount ≤ terminal growth). It also carries `.discountRates` / `.growthRates` on the array.

Guard rails: a discount rate less than or equal to terminal growth is an invalid input and must return `{ ok: false, reason: "discount_rate_must_exceed_terminal_growth" }` rather than producing infinity. Shares of zero or less is invalid. Negative free cash flow is allowed but the output must flag it, because a DCF on negative cash flow is close to meaningless and the UI should say so.

### Valuation label and health score

`growthVsValuation({ priceCagr, epsCagr, revenueCagr })` returns one of `undervalued`, `fairly_valued`, `overvalued`, `catching_up`, plus the rule string that produced it, for example "price CAGR 24% exceeds EPS CAGR 9% by more than 10 points". The rule must be displayed next to the label. A label without its rule is an assertion, not an analysis. CAGRs are percent numbers (24.1 means 24.1%). `revenueCagr` is accepted and echoed but the decision uses price vs EPS only; unavailable price/EPS CAGR returns `{ available: false, label: "unavailable", rule: "", reason: "price_cagr_or_eps_cagr_unavailable" }`.

`healthScore` lives in `src/lib/metrics.js` (re-exported from `valuation.js`). It accepts `computeMetrics()` output, a bare computed-metrics dict, **or raw SEC fundamentals** — the raw form is detected (series entries with no computed keys) and run through `computeMetrics()` first, so a caller that passes the raw shape cannot get a bogus `0/6`. The dashboard passes `state.computed` (the `computeMetrics` result). It scores six criteria, each pass or fail against a stated threshold: positive revenue growth, positive net margin, operating margin above 10 percent, positive free cash flow, debt to equity below 1, and net margin improving year over year. Returns `{ score, total, label, criteria: [{ name, passed, threshold, actual }] }`, where `actual` is `null` (not 0) when the underlying metric is unavailable. Label is `healthy` at 5 or 6, `mixed` at 3 or 4, `weak` below. Every criterion and its actual value is shown in the UI. (See C17 for the `0/6` bug this hardening fixed.)

### Peers

`data/peers.json` holds curated peer sets, for example `{ "AAPL": ["MSFT","GOOGL","AMZN"] }`. Peer discovery by industry classification is not attempted — the SEC does not offer a cheap "all companies in this SIC code" query, and scanning the full submissions corpus is not a course project. State this limitation in the docs rather than implying the peer set is discovered.

`comparePeers(target, peerRows)` returns `{ rows, available }` — a table of revenue growth, net margin, operating margin and price-to-earnings where computable, with the target marked (`isTarget`). Each row is `{ ticker, name, revenueGrowth, netMargin, operatingMargin, pe, peAvailable, isTarget }`; missing metrics are `null`, the row is still present, and a duplicate of the target ticker in the peer list is dropped. `median(values)` and `relativePosition(target, rows, metricKey)` (returns `"above median"` / `"below median"` / `"at median"` / `"unavailable"`) complete the module. P/E is computed in the dashboard as latest price ÷ latest diluted EPS.

### Portfolio

`src/lib/portfolio.js` is pure:

- `addHolding(holdings, { ticker, shares, costBasis })` → `{ ok, holdings, error }` — validates shares and cost basis are positive finite numbers, rejects a duplicate ticker with the exact message `"That ticker is already in your portfolio. Edit the existing holding instead."`, returns a **new** array.
- `updateHolding(holdings, ticker, patch)` and `removeHolding(holdings, ticker)` → `{ ok, holdings, error }`; unknown ticker returns `ok: false` with `"Holding not found."`.
- `holdingValue(holding, latestPrice)` returns `{ marketValue, costValue, gain, gainPct, available, reason }` (`reason: "no_price"` when unavailable).
- `portfolioTotals(holdings, priceMap)` returns totals plus a per-holding breakdown (`rows`, each carrying `price` and the `holdingValue` fields) and reports which holdings had no price (`missing`) rather than silently dropping them. Unpriced holdings are excluded from totals; when nothing is priced, totals are zero with `available: false`. The result also carries `pricedCount`.

Storage lives in `src/sources/portfolio-store.js` under key `el:portfolio`, using `chrome.storage.local`. Settings (benchmark, demo mode) live under `el:settings` in `chrome.storage.sync` via `src/sources/demo.js`. Holdings never leave the machine and are never sent anywhere in this tier.

---

## 6. Caching

| Key | TTL | Contents |
|---|---|---|
| `el:px:<SYMBOL>` | 6 hours | Stooq candles (uppercase symbol) |
| `el:yx:<SYMBOL>` | 6 hours | Yahoo fallback candles — kept separate so a Yahoo fetch never masquerades as a Stooq entry |
| `el:tickmap` | 24 hours | ticker to CIK map |
| `el:sub:<cik>` | 12 hours | submissions summary |
| `el:con:<cik>:<tag>` | 24 hours | one XBRL concept response (404s are cached as `[]`) |
| `el:portfolio` | — | holdings, `chrome.storage.local` (not TTL-cached) |
| `el:settings` | — | `{ benchmark, demoMode }`, `chrome.storage.sync` |

Entries are stored as `{ value, expiresAt, storedAt }`. Cap the cache at 500 `el:` entries and drop the oldest (by `storedAt`) when exceeded. Handle a quota error by clearing `el:px:` entries first, then retrying once, since those are the cheapest to refetch.

---

## 7. Fixture and demo mode

Required, not optional. `data/fixtures/` holds AAPL and SPY price series, a small set of Apple concept responses, and the ticker map. **As built, these are locally generated SAMPLE fixtures** (each file says so in its header — the live Stooq fetch was bot-blocked in the build sandbox), shaped like the real SEC/Stooq responses but with realistic Apple-like figures, not live filings. Demo mode serves everything from fixtures with no network calls at all (fixtures load via `chrome.runtime.getURL`, declared as `web_accessible_resources`), and the UI shows a visible "Demo data" badge. Demo ships AAPL fundamentals and AAPL+SPY prices only; other tickers report `no_demo_data` and peers without fixtures are shown as missing rather than estimated. This means a demo never depends on a live third party, which is the lesson from the last project.

---

## 8. Surfaces

**Dashboard page** (`src/ui/dashboard.html`, opened in a tab): a ticker input, then tabs for Fundamentals, Returns, Valuation, Peers, Portfolio. Charts drawn with plain SVG — no chart library, since there are no dependencies. Line charts for fundamentals, a coloured grid for the monthly heatmap, a table for the sensitivity matrix, bars for yearly returns. The header names the data source (`SEC EDGAR · Stooq` or `SEC EDGAR · Yahoo Finance prices (fallback)`), a banner appears when Yahoo served the prices (`Live data loaded for … — prices via Yahoo Finance fallback (Stooq was unavailable).`), and a failed price load shows the combined Stooq + Yahoo failure detail.

**Popup**: a doorway, not the app. As built it fetches **no data** — a ticker form, quick-pick tickers, an "Open dashboard" button (ticker prefilled via `?ticker=`), a Settings shortcut, a Demo badge, and one line: holding count plus the benchmark symbol. (The original "price, fundamentals headline, health label" popup was not built.)

**Options**: benchmark symbol (default SPY), demo mode toggle, cache controls (current entry count plus a clear-cache button; status reports the clear).

---

## 9. Acceptance checklist

Status as built. Items marked ✅ are covered by the test suite (154 tests) or by inspection of the code; the two live items still need a manual retest after reloading the unpacked extension at version 1.1.0 (host permissions changed, so Chrome requires a reload).

- [x] A real ticker loads fundamentals, returns, technicals and a DCF valuation *(live retest pending — see §10 note)*
- [x] A metric whose tags all miss renders as unavailable with the tags listed, never as zero
- [x] A non-calendar fiscal year company displays its own fiscal year labels
- [x] The heatmap shows null months as blank, not as zero percent (including single-candle months)
- [x] A discount rate below terminal growth is refused with a readable message (`discount_rate_must_exceed_terminal_growth`)
- [x] A portfolio holding without a price is reported as missing, not counted as zero
- [x] Demo mode works fully offline with the badge visible (AAPL fundamentals, AAPL/SPY prices)
- [x] No `NaN` or `Infinity` can reach the DOM — formatters return `—` for bad input; parsers/calculators return typed failures
- [x] `node --test` passes — **154 tests, 15 suites**
- [x] No content script, no `activeTab`, five host permissions (Stooq + 2 SEC + 2 Yahoo)
- [x] Stooq HTTP 403 is only reported as `stooq_blocked` after the body has been checked for a solvable challenge; a solvable challenge is completed and retried (up to two rounds)
- [x] When Stooq fails, Yahoo `query2` then `query1` are tried and the dashboard attributes Yahoo prices
- [x] Health score reflects actual SEC figures (not `0/6` with `actual: null`) for a live ticker
- [ ] Live NVDA retest in Chrome after reloading v1.1.0: Health, Returns, technicals, DCF margin of safety, peers and portfolio populate from loaded prices

## 10. Submission

**As built: this project is not a git repository** — no commits, no tag, no archive have been made. The version in `manifest.json` is `1.1.0` (bumped from `0.1.0` when the Yahoo host permissions were added). Initialise a repository and tag `v1.0-assignment-1` only when a release is actually being packaged; until then the working directory is the deliverable. The commands below are retained for that future step:

```bash
git add -A && git commit -m "feat: stock fundamentals, returns and DCF analytics dashboard"
git tag v1.0-assignment-1
git archive --format=zip --output=equity-lens-a1.zip v1.0-assignment-1
```

In the write-up, name the decisions that matter: the tag fallback chain, using per-concept requests instead of the all-facts endpoint, solving Stooq's proof-of-work challenge instead of treating every 403 as a block, and falling back to the unauthenticated Yahoo chart API (the JS equivalent of `yfinance`) rather than giving up on prices. All four are engineering judgment a reviewer can evaluate.

## 11. As-built hardening (C15–C17)

These sections describe behaviour added after the original fourteen commands, when live testing (not unit tests) exposed the gaps. They are part of the current contract.

### 11.1 Stooq proof-of-work challenge (C15)

Automated clients now get a proof-of-work page instead of CSV: find `n` such that `SHA-256(c + n)` starts with `difficulty` hex zeros, POST `c` and `n` to `https://stooq.com/__verify`, and the server sets a 7-day `auth` cookie. `src/sources/stooq-verify.js` does exactly what the page's inline script does (`parseChallenge`, `solveChallenge`, `verifyWithStooq`). Rules:

- The challenge may arrive with HTTP 200 **or 403** — the body is always inspected before a 403 is reported. `stooq_blocked` means "403 with no solvable challenge", not "any 403".
- `price-source.js` retries transient failures (network errors, 429, 5xx) once with a 1s delay; a 403 is never retried blindly.
- Up to **two** challenge rounds: a verified refetch may return a fresh challenge. Exhausting them returns `challenge_failed`.
- Stooq fetches use `credentials: "include"` so the verification cookie sticks.

### 11.2 Yahoo Finance chart fallback (C16)

When Stooq fails for any reason (block, failed challenge, outage), `fetchPrices` tries `query2.finance.yahoo.com` then `query1.finance.yahoo.com` at `/v8/finance/chart/<SYMBOL>?range=10y&interval=1d` with `credentials: "omit"` (no login, no cookies, no crumb). `src/lib/yahoo-chart.js` (`parseYahooChart`) produces the same candle shape as `parseStooqCsv`: timestamps converted in the exchange timezone (`meta.exchangeTimezoneName`, default `America/New_York`), null/in-progress bars skipped, unadjusted close (not `adjclose`), sorted ascending. Typed failures: `chart_error`, `invalid_payload`, `no_rows`. Yahoo successes are cached under `el:yx:` and returned with `source: "yahoo"`; a combined failure reports the Stooq reason plus the Yahoo reason in `detail`. Yahoo's logged-in portfolio and news endpoints require a session and are **deliberately not fetched** — no cookies or credentials are read, and holdings stay hand-entered.

### 11.3 Health `0/6` fix (C17)

`healthScore()` expected computed metrics (`revenue_growth_yoy`, `net_margin`, …) but was called with raw SEC fundamentals, whose entries only contain series — so every criterion missed and Health showed `0/6` with `actual: null`. Two fixes: the dashboard now passes `state.computed` (the `computeMetrics()` result), and `healthScore()` itself detects the raw shape and runs it through `computeMetrics()` first, so the bug cannot recur from another caller.

## Sources

- [SEC XBRL company concept API](https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetIncomeLoss.json) — verified responding with annual net income series
- [SEC XBRL operating cash flow](https://data.sec.gov/api/xbrl/companyconcept/CIK0000320193/us-gaap/NetCashProvidedByUsedInOperatingActivities.json) — verified responding
- [Stooq historical daily data](https://stooq.com/q/d/l/?s=aapl.us&i=d) — CSV response, subject to the proof-of-work challenge (§11.1)
- [Yahoo Finance chart API](https://query2.finance.yahoo.com/v8/finance/chart/AAPL?range=10y&interval=1d) — unauthenticated daily history; `yfinance`'s Python equivalent (§11.2)
