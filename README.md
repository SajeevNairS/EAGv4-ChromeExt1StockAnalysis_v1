# Equity Lens — Chrome Extension (Manifest V3)

Deterministic stock research in your browser: SEC XBRL fundamentals, Stooq daily prices (Yahoo Finance chart fallback),
returns & seasonality, technicals, an adjustable two-stage DCF, hand-curated peer comparison,
and a local-only portfolio. Vanilla JS, no dependencies, no AI, no content script.

## Install

1. Open `chrome://extensions` and enable **Developer mode**.
2. **Load unpacked** → select this folder.
3. Click the Equity Lens toolbar icon, or open the dashboard via the popup.
4. For live data, browse freely: SEC EDGAR, Stooq and (as a price fallback) Yahoo Finance are fetched directly — no login needed. To explore
   offline, enable **Demo mode** in Settings (popup → Settings, or the ⚙ button).

## Demo mode

Demo mode makes **no network calls**. It uses bundled sample fixtures for **AAPL** (fundamentals,
prices, submissions) and **SPY** (prices only), and the UI shows a **Demo data** badge. The
fixtures are generated sample data shaped like the real SEC/Stooq responses — close enough to
exercise every panel, not real filings. Peers fetched in demo mode (MSFT, NVDA, …) have no
fundamental fixtures and are shown as missing rather than estimated.

## What it shows

- **Fundamentals** — ten metrics from SEC XBRL with a documented fallback tag chain per metric;
  missing data is labelled *Unavailable* with the tags tried. Health score (6 criteria),
  revenue/EPS charts, net debt, free cash flow.
- **Returns** — yearly returns chart, month-by-year heatmap, month/quarter averages, top
  moves, 52-week range, RSI(14) chart, MA50/MA200, and a plain-language momentum summary.
  Growth-vs-valuation check: price CAGR vs EPS/revenue CAGR with a 10-percentage-point threshold.
- **Valuation** — two-stage DCF (years 1–5 growth, linear fade 6–10, Gordon terminal value),
  seeded from the latest fiscal year. Edit any input; bear/base/bull scenarios (±3pp growth,
  ∓2pp discount), margin of safety, a 5×5 sensitivity grid, and the projection schedule update
  instantly. Invalid inputs (e.g. discount rate ≤ terminal growth) are refused with a reason.
- **Peers** — curated sets in `data/peers.json`, chosen by hand for the same business (e.g.
  AAPL vs MSFT, GOOGL, AMZN, NVDA). *Rationale:* industry classification codes miss real
  competition (a phone maker competes with chip and cloud companies), so sets are explicit,
  inspectable, and editable. P/E uses the latest price ÷ latest diluted EPS.
- **Portfolio** — add/update/remove holdings (stored only in `chrome.storage.local`), priced
  from the same Stooq/Yahoo price source, with totals and benchmark (default SPY, configurable).
  Holdings are entered by hand: the logged-in Yahoo Finance portfolio is private and is
  deliberately not scraped (no cookies/credentials are read).

## Data & caching

- SEC: CIKs zero-padded to 10 digits; `User-Agent: EquityLens/0.1`.
- Prices: Stooq CSV first (including its proof-of-work challenge). If Stooq fails, the
  unauthenticated Yahoo Finance chart API (`query2`/`query1.finance.yahoo.com`, 10y daily)
  is tried — the JavaScript equivalent of Python's `yfinance`, which cannot run in an
  extension. Yahoo successes are cached separately (`el:yx:`); the dashboard labels the
  source. Yahoo portfolio/news endpoints require a login session and are not used.
- Cache (`el:` prefix in `chrome.storage.local`): prices 6h, submissions 12h, ticker map and
  concepts 24h; 500-entry cap, price entries evicted first on quota pressure.
- Settings (benchmark, demo toggle) live in `chrome.storage.sync`.

## Tests

```powershell
node --test test/*.test.js   # 154 tests
```

Pure logic lives in `src/lib/*` (no `chrome`, `window`, `fetch`, or `document`); only
`src/sources/*` touches the network. The background service worker only runs preflight
probes on install — the extension never injects into web pages.
