# Method

## What changed from the original concept

| The concept | What was built | Why |
| --- | --- | --- |
| Kafka, Kubernetes, Snowflake, 9 staff | One Python package on GitHub's free runners | The data arrives once a day. Streaming infrastructure adds cost and failure points, not insight. |
| Temporal Fusion Transformer with text, images and graphs | 13 tested factors, a weighted vote, and boosted trees as a challenger | There are about 220 independent months to learn from. A large neural network would memorise them. |
| "The model finds correlations" | Every idea is stated first, then tested on data it has not seen | Search thousands of correlations and hundreds will look real by luck. |
| Forecast error under 5%, flag 80% of crises | Rank correlation, comparison with a simple alternative, placebo test | The original targets cannot be checked honestly, and a crisis detector tested on famous crises has already seen the answers. |
| Anomalies are the edge | Anomalies are measured and tested as one factor | Some anomalies are bargains and some are warnings. The test decides how much they count. |
| AI reasoning on top | Explanations built from the actual score arithmetic | A language model can invent a plausible reason. Arithmetic cannot. |
| Constitution, risk veto, human approval, "never let the model see the future" | Kept, and enforced by tests | These were the best ideas in the document. |

## The season

Four dials: growth, inflation, liquidity, stress. Each input is turned into a z-score against its own past ten years, then averaged. Growth and inflation are converted to probabilities and multiplied to give four seasons. When no season reaches 40%, the engine says there is no clear season.

Corporate stress uses Moody's Baa spread, because FRED now carries only three years of the ICE high-yield series.

## The factors

| Factor | Direction fixed in advance |
| --- | --- |
| Trend, 12-month momentum, near its high | Strength continues |
| Short-term snapback | One-week plunges partly reverse |
| Long-term value | Far above a three-year average is bad |
| Low volatility | Calmer than its class is good |
| Money flow | Closing near the high on volume is good |
| Macro tailwind | Current sensitivity to seven drivers, multiplied by where those drivers are heading |
| Season fit | How the asset has done in seasons like this one |
| Unexplained move | The part of the past month that macro drivers do not explain tends to fade |
| Futures crowding | Extreme speculator positions are a warning |
| Public attention | Rising Wikipedia readership is good |
| On-chain use | Network activity growing faster than price is good |

**What is predicted:** the next 21 trading days' return, divided by volatility, minus the same figure for the average asset, starting from the *next* day's close.

**How votes are set:** once a quarter, from the past ten years of weekly rank correlations whose outcomes had finished. The weight rises with average skill and certainty (Newey-West t-statistic), counts for less if a factor covers few assets, blends each asset class with the whole market, and is capped at 35%. Until the model's own out-of-sample record is solid, all scores are pulled halfway to neutral.

**Evidence grade:** the weaker of two answers. Can it rank? Did ranking make more money than owning a bit of everything? *Strong Buy* and *Sell* calls are switched off unless both pass.

## The backtest

Decisions weekly, fills at the next day's close, costs by asset type (4 to 25 basis points each way), idle cash earns Treasury bills, and the same limits and brakes as the live rules. The live site and the backtest call the same decision function.

Three checks against luck: a block bootstrap against the simple alternative, a placebo in which assets receive each other's scores, and a deflated Sharpe ratio.

## The lab

For 18 drivers, up and down, for each asset, over one month and one quarter: is the outcome after a big move different from usual? Weekly readings of one shock count as a single episode. The first 70% of history is screened with a 10% false-discovery limit. Survivors are tested once on the last 30%.

## Pairs

Every six months: Engle-Granger cointegration on two years of prices within related groups, half-life of 3 to 60 days, then greedy selection of up to ten pairs whose returns correlate below 0.4. Entry at 2 standard deviations, exit at 0.5, stop at 4.

## What the tests prove

- Hiding the future leaves every past score unchanged.
- In artificial worlds of pure noise the engine reports no skill, and the lab confirms at most one false pattern across six worlds.
- When an edge is planted, it is found.
- The limits hold for random inputs.
- The benchmark is a fair opponent. An early version of the minimum-trade rule stopped it from investing and made the engine look better than it is. A test now guards against that.

## Known weaknesses

- **Survivors.** Single stocks were picked today, so the failures of the past are missing. This flatters the engine and its benchmark alike, but not the S&P 500 line.
- **Revised data.** FRED serves today's version of history. Publication delays are respected, later revisions are not. Payrolls and industrial production are the most affected.
- **Free prices.** Yahoo's currency and futures histories contain glitches. Obvious ones are removed. Futures are front-month and ignore the cost of rolling.
- **No interest on currencies.** Currency returns are price only.
- **Versions tried.** Four builds of the engine were run on real data before release. The changes were fixes to defects, not tuning for a better result, but each look at history uses some of it up. The live record is the only clean test. The ledger was reset once, on the day of release, to drop calls made by an unfinished build.
- **Managed prices.** The Iraqi dinar, Vietnamese dong and Venezuelan bolivar are set or steered by governments. No price pattern predicts an official decision, so they are followed but not scored.

## What the missing sources would need

| Source | What stands in the way |
| --- | --- |
| Politician trades | Official filings arrive up to 45 days late, largely as PDFs. Needs a parser or a paid feed, and enough history to test. |
| Company insider trades | SEC Form 4 is free and structured. This is the best next factor to add. |
| Order-book flow | Real depth-of-book history is not free. |
| Reddit, X, TikTok | Free access is restricted and history is hard to get, so it could not be tested. Wikipedia attention stands in for now. |
| Satellite images | Free images exist. Turning them into a tested signal is a project of its own. |

The rule for adding any of them: **if it cannot be tested on history, it can be shown but it cannot vote.**
