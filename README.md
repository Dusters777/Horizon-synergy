# Horizon Synergy

**[Open the dashboard](https://dusters777.github.io/Horizon-synergy/)**

An economic intelligence engine and dashboard that runs on free data and free hosting.

It reads the economy, scores about 150 assets, explains every score in plain English, tracks your portfolio against rules you set, and keeps a public record of every call it makes so you can see whether it is any good.

**Where it stands today:** the model grades itself **Unproven**. Over 18 years of history it had never seen, its rankings were slightly better than chance, but following it returned about the same as owning a bit of everything (about 6% a year against 6.5%), with a smaller worst loss (11% against 14%). The Proof page always shows the current numbers. Paper trade it. Do not trade it with real money until its live record earns that.

## Turn on the website

1. **Settings → Pages.** Source: *Deploy from a branch*. Branch: `main`. Either folder works. Save.
2. Open `https://dusters777.github.io/Horizon-synergy/` after a minute or two.

The engine runs by itself on weekdays at 22:15 UTC, after the US market closes. To run it now, open **Actions → Run engine → Run workflow**.

## The pages

| Page | What it answers |
| --- | --- |
| Today | Which assets are above the horizon, what changed, and how much to trust it |
| Watchlist | Opportunity score, trend score, your own price targets and the odds of touching them |
| Portfolio | What you own, what it risks, which limits you are over, what the rulebook says |
| Economy | Which season we are in: growth, inflation, liquidity and stress |
| Ripples | When oil (or any of 18 drivers) moves, what moves with it, and does anything reliably move next? |
| Pairs | Ten relative-value pairs chosen so they are not the same bet |
| Proof | Backtest, live record, every factor's test result, and the rules |

The sky at the top of every page is a reading, not a picture. The sun climbs as more assets are favored, the sea roughens as market stress rises, and haze thickens when the economy has no clear season. Night turns the sun into a moon. *Pause motion* stops the movement and *Play motion* starts it, and the choice is remembered. Gains are green and losses red everywhere; economic dials, pair gaps and risk shares stay neutral because plus is not good there. It works on phones and tablets, upright or sideways.

**Tap the sun on the Today page to leave the planet.** The whole site changes to a view from orbit, and tapping the sun again brings you home. The data and the pages are the same. The sun still rises with the share of favored assets, cyclones and lightning build with market stress, and the aurora brightens when the season is unclear. Each of the other pages has a world of its own; those are scenery and carry no data. *Night* turns the planets to their dark side.

If you change `app.js`, `ui.js`, `calc.js`, `scene.js`, `space.js` or `app.css`, raise the `?v=` number in `docs/index.html` and at the top of `docs/app.js` and `docs/scene.js` so browsers fetch the new files together.

**Your holdings and targets stay in your browser.** They are never sent anywhere, including this repository. Use *Back up everything* before switching devices.

**Coming from Hydra?** If you use Hydra in the same browser, the Portfolio page offers *Copy from Hydra*, which brings over your holdings and targets. A `hydra-settings.json` export works too. Default targets live in `config/assets.yaml` and never affect a score.

## Add an asset

On the Watchlist page, type a symbol. If the engine already follows it, it is added at once. If not, the page fills in a GitHub form for you: press **Create**, and a workflow checks the symbol, adds it and reruns the engine. Only the repository owner can do this.

You can also edit `config/assets.yaml` directly.

## How a score is made

1. **Collect.** Prices, macro data and alternative data. Macro numbers enter on the day they were published, not the day they describe.
2. **Read the season.** Four dials built from 20+ series, each compared with its own past ten years.
3. **Score 13 factors.** Each has a direction fixed in advance and a reason it should work.
4. **Vote.** Each factor's weight comes from its record on outcomes that had already finished. Factors that fail are retired, never flipped.
5. **Challenge.** A machine-learning model sees the same data and gets a vote only while it beats the simple version.
6. **Obey the rules.** `config/constitution.yaml` sets the limits. The engine reads it and never writes it.
7. **Write it down.** Every call goes to `ledger/calls.csv` before the outcome is known.

[docs/METHOD.md](docs/METHOD.md) explains each step, what was changed from the original concept and why, and the known weaknesses.

## Data

| Source | Used for | Key needed |
| --- | --- | --- |
| Yahoo Finance, with Stooq as backup | Prices and volume | No |
| CoinGecko | Live crypto prices in the browser | No |
| DEX Screener | Small tokens, by contract address | No |
| FRED | 27 macro series | No |
| CFTC | Futures positioning | No |
| New York Fed | Supply-chain pressure | No |
| Caldara and Iacoviello | Geopolitical risk | No |
| Wikimedia | Public attention | No |
| Coin Metrics community | On-chain activity (non-commercial licence) | No |
| Alternative.me | Crypto mood | No |
| Google News | Headlines, for context only | No |

Not included yet: politician trades, order-book flow, satellite images, Reddit, X and TikTok. See METHOD.md for what each would need.

## Optional: a friendlier briefing

The briefing is written from the engine's own numbers and needs no AI. To have a language model smooth the wording, add a secret `LLM_API_KEY` and variables `LLM_BASE_URL` and `LLM_MODEL` under **Settings → Secrets and variables → Actions**. Any OpenAI-compatible service works, including NVIDIA's free endpoints. If its version contains a number the engine did not produce, it is thrown away.

## Run it yourself

```bash
pip install -e ".[dev]"
horizon run        # full analysis, takes a few minutes
horizon serve      # dashboard at http://localhost:8000
pytest             # proves, among other things, that nothing looks ahead
```

A bot can read the latest results at `https://raw.githubusercontent.com/Dusters777/Horizon-synergy/data/briefing.md` and `.../data/signals.json`.

---

Research output, not financial advice.
