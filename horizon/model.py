"""How factors become one score.

Walk-forward only: on any given day the weights come solely from outcomes that had already finished.
A factor's weight is earned by its record. A factor with no record gets no vote.
If nothing has a record, every score is 50 and every call is Hold, which is the honest answer.
"""
from __future__ import annotations

import warnings

import numpy as np
import pandas as pd
from scipy.stats import norm

from .features import FACTORS
from .stats import nw_t, rank_ic

SHRINK_WEEKS = 150        # how much class-only evidence is needed before it outweighs the all-market evidence
PRIOR = 0.20              # share of the weight spread evenly over factors that have not been retired
MAX_VOTE = 0.35           # the most any one factor may count
WINDOW_WEEKS = 520        # judge factors on the last ten years


def targets(market, vol, horizon):
    """What we try to predict: the next month's return per unit of risk, starting from TOMORROW's close."""
    lp = np.log(market.close)
    fwd = lp.shift(-(horizon + 1)) - lp.shift(-1)
    ts = (fwd / (vol * np.sqrt(horizon))).clip(-4, 4)
    return fwd, ts


def eligibility(market, vol, rules):
    """Which prices are real, liquid and long-lived enough to be worth scoring?"""
    c = market.close
    ret = market.ret
    age = c.notna().cumsum()
    flat = (ret.abs() < 1e-5).where(ret.notna()).rolling(252, min_periods=100).mean()
    # a bad feed jitters around one level: big daily noise that adds up to nothing
    v1 = ret.rolling(252, min_periods=100).var()
    v20 = (np.log(c) - np.log(c).shift(20)).rolling(252, min_periods=100).var()
    vr = v20 / (20 * v1)
    yearly = vol * np.sqrt(252)
    managed = pd.DataFrame({s: bool(market.meta["managed"].get(s, False)) for s in c}, index=c.index)
    reasons = {
        "too new": age < rules["min_history_days"],
        "a government sets this price, so there is no market signal to read": managed,
        "the free price feed is too coarse or jumpy to trust": (flat > rules["max_flat_share"]) | (vr < 0.2) | (yearly < 0.01),
        "too wild": yearly > rules["max_vol"],
        "no fresh price": c.isna(),
    }
    ok = pd.DataFrame(True, c.index, c.columns)
    for bad in reasons.values():
        ok &= ~bad.fillna(False)
    return ok & vol.notna(), reasons


def refit_days(index, months):
    """Fixed calendar dates, so a result never depends on when you happen to run it."""
    p = pd.Series(index.to_period("M"), index)
    first = ~p.duplicated()
    return np.where(first.values & np.isin(index.month, months))[0]


class Model:
    def __init__(self, market, F, target_ts, ok, regime, horizon=21, min_train_weeks=150, use_gbm=True):
        self.m, self.F, self.h = market, F, horizon
        self.names = list(FACTORS)
        self.idx, self.cols = market.dates, list(market.close)
        meta = market.meta
        self.cls = meta["class"].reindex(self.cols).values
        self.train_cols = (meta["leverage"].reindex(self.cols).values == 1)
        self.ok = ok
        y = target_ts.where(ok)
        y.loc[:, ~self.train_cols] = np.nan
        self.rel = y.sub(y.mean(axis=1), axis=0)              # beat the typical asset, not just ride the tide
        self.week = np.where(self.idx.day_of_week == 2)[0]        # judge once a week
        self.min_train = min_train_weeks
        self.regime = regime
        self.use_gbm = use_gbm

    def fit(self):
        idx, wk, Y = self.idx, self.week, self.rel.values
        T, N, K = len(idx), len(self.cols), len(self.names)
        okv = self.ok.values
        A = np.stack([np.where(okv, self.F[k].values, np.nan) for k in self.names])      # K x T x N
        classes = sorted(set(self.cls))
        ic = np.stack([rank_ic(A[k][wk], Y[wk]) for k in range(K)])                      # K x W
        cic = {c: np.stack([rank_ic(A[k][wk][:, self.cls == c], Y[wk][:, self.cls == c], 5) for k in range(K)])
               for c in classes}
        known = lambda t: wk + self.h + 1 <= t       # outcome finished by day t
        self._qset = quarters = set(refit_days(idx, (1, 4, 7, 10)).tolist())
        W = np.zeros((T, len(classes), K))
        cur, self.history, started = None, [], None
        for t in range(T):
            if t in quarters:
                see = np.where(known(t))[0][-WINDOW_WEEKS:]
                n_ok = np.isfinite(ic[:, see]).sum(1) if len(see) else np.zeros(K)
                if len(see) and n_ok.max() >= self.min_train:
                    cur, table = self._weights(ic[:, see], {c: v[:, see] for c, v in cic.items()}, classes)
                    self.history.append((idx[t], table))
                    started = started or t
            if cur is not None:
                W[t] = cur
        self.start = started
        self.classes = classes
        A0 = np.nan_to_num(A)
        ci = np.array([classes.index(c) for c in self.cls])
        self.contrib = np.einsum("tnk,ktn->ktn", W[:, ci, :], A0)      # each factor's share of each score
        raw = self.contrib.sum(0)
        raw[~okv] = np.nan
        self.W = W
        lin = self._standardise(raw)
        self.scale = self._scale
        self.linear_z = lin
        self.ic, self.cic = ic, cic
        z, self.gbm_z, self.gbm_votes = lin, None, np.zeros(T, bool)
        if self.use_gbm and started is not None:
            g = self._challenger(A, Y)
            if g is not None:
                self.gbm_z = g
                ig, il = rank_ic(g[wk], Y[wk]), rank_ic(lin[wk], Y[wk])
                self.ic_gbm, self.ic_lin = ig, il
                vote = False
                for t in range(started, T):
                    if t in quarters:
                        see = known(t)
                        _, tg, n = nw_t(ig[see]); dm, _, _ = nw_t((ig - il)[see])
                        vote = n >= 100 and tg > 2 and dm > 0      # the machine-learning model must earn its seat
                    self.gbm_votes[t] = vote
                both = (lin + g) / np.sqrt(2 * (1 + 0.5))
                z = np.where(self.gbm_votes[:, None] & np.isfinite(g), both, lin)
        z = np.where(okv, z, np.nan)
        if started is None:
            z[:] = np.where(okv, 0.0, np.nan)
        else:
            z[:started] = np.nan
        self._evidence(z, known)
        # conviction has to be earned: until the model's own record is solid, scores are pulled toward neutral
        trust = np.clip(self.evidence_t.values / 2, 0.5, 1.0)
        self.z = pd.DataFrame(z * trust[:, None], idx, self.cols)
        self.score = pd.DataFrame(100 * norm.cdf(self.z.values), idx, self.cols)
        return self

    def _weights(self, ic, cic, classes):
        K = len(self.names)
        stat = [nw_t(ic[k]) for k in range(K)]
        mean, t, n = (np.array([s[i] for s in stat]) for i in range(3))
        gate = np.clip(t / 3, 0, 1)                     # full vote at t = 3 (we tried 13 ideas), none at t <= 0
        alive = (t > 0) & (n >= 60)
        # a factor that covers few assets has a noisy record, so its evidence counts for less
        var = np.array([np.nanvar(ic[k]) if n[k] >= 60 else np.inf for k in range(K)])
        steady = np.clip(np.min(var) / var, 0, 1) if np.isfinite(var).any() else np.zeros(K)
        out = np.zeros((len(classes), K))
        for i, c in enumerate(classes):
            cm = np.array([nw_t(cic[c][k])[0] for k in range(K)])
            cn = np.isfinite(cic[c]).sum(1)
            blend = (cn * cm + SHRINK_WEEKS * mean) / (cn + SHRINK_WEEKS)
            raw = np.clip(blend, 0, None) * gate * steady * alive
            if raw.sum() > 0:
                w = (1 - PRIOR) * raw / raw.sum() + PRIOR * alive / alive.sum()
                out[i] = np.minimum(w, MAX_VOTE)        # no single idea runs the show
        table = {f: dict(ic=float(mean[k]), t=float(t[k]), weeks=int(n[k])) for k, f in enumerate(self.names)}
        return out, table

    def _standardise(self, raw):
        """Scale by how spread out scores have been so far."""
        sq = np.nansum(raw ** 2, axis=1); n = (np.isfinite(raw) & (raw != 0)).sum(1)
        s = np.sqrt(np.cumsum(sq) / np.maximum(np.cumsum(n), 1))
        self._scale = np.where(s > 1e-9, s, np.nan)
        return np.nan_to_num(raw / self._scale[:, None], nan=0.0, posinf=0, neginf=0)

    def _challenger(self, A, Y):
        """Gradient-boosted trees see the same factors plus the season, and may find combinations. Refit once a year."""
        from sklearn.ensemble import HistGradientBoostingRegressor
        T, N = Y.shape
        ctx = np.column_stack([self.regime["probs"].values, self.regime["stress"].values])
        cc = np.array([self.classes.index(c) for c in self.cls], float)

        def design(rows):
            f = A[:, rows].transpose(1, 2, 0).reshape(-1, A.shape[0])
            return np.column_stack([f, np.repeat(ctx[rows], N, axis=0), np.tile(cc, len(rows))])
        out = np.full((T, N), np.nan)
        years = [t for t in refit_days(self.idx, (1,)) if t >= self.start]
        years = sorted(set([self.start] + years))
        for a, b in zip(years, years[1:] + [T]):
            tr = self.week[self.week + self.h + 1 <= a]
            X, y = design(tr), Y[tr].ravel()
            keep = np.isfinite(y)
            if keep.sum() < 3000:
                continue
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                g = HistGradientBoostingRegressor(max_depth=3, learning_rate=0.05, max_iter=150, min_samples_leaf=300,
                                                  l2_regularization=10, random_state=0).fit(X[keep], y[keep])
            p = g.predict(design(np.arange(a, b))).reshape(b - a, N)
            sd = g.predict(X[keep]).std()
            out[a:b] = p / max(sd, 1e-9)
        out[~self.ok.values] = np.nan
        return out if np.isfinite(out).any() else None

    def _evidence(self, z, known):
        """The model's own out-of-sample record, as it stood on every date."""
        wk = self.week
        ic = rank_ic(z[wk], self.rel.values[wk])
        if self.start is not None:
            ic[wk < self.start] = np.nan
        self.oos_ic = pd.Series(ic, self.idx[wk])
        ev = np.zeros(len(self.idx))
        if self.start is not None:
            last = 0.0
            for t in range(self.start, len(self.idx)):
                if t in self._qset or t == len(self.idx) - 1:
                    _, last, _ = nw_t(ic[known(t)])
                ev[t] = last
        self.evidence_t = pd.Series(ev, self.idx)

    def factor_report(self):
        rows = []
        latest = self.history[-1][1] if self.history else {}
        for k, f in enumerate(self.names):
            m, t, n = nw_t(self.ic[k][-WINDOW_WEEKS - 5:])
            recent = nw_t(self.ic[k][-109:])[0]
            t_live = latest.get(f, {}).get("t", 0.0)
            state = "no data" if n < 60 else "active" if t_live >= 2 else "probation" if t_live > 0 else "retired"
            label, fam, why = FACTORS[f]
            rows.append(dict(key=f, label=label, family=fam, why=why, ic=m, t=t, weeks=n, recent_ic=recent, state=state,
                             weight=float(np.mean(self.W[-1][:, k])),
                             weights={c: float(self.W[-1][i, k]) for i, c in enumerate(self.classes)}))
        return rows


BUCKETS = [(0, 10), (10, 30), (30, 55), (55, 70), (70, 90), (90, 100.01)]


def calibrate(model, fwd):
    """When the engine said X in the past, what actually happened? This is where the stated odds come from."""
    wk = model.week
    if model.start is None:
        return []
    wk = wk[wk >= model.start]
    s, y = model.score.values[wk], fwd.where(model.ok).values[wk]
    y = np.where(model.train_cols[None, :], y, np.nan)
    med = pd.DataFrame(y).median(axis=1).values[:, None]
    ok = np.isfinite(s) & np.isfinite(y)
    base_up = float((y[ok] > 0).mean()) if ok.any() else .5
    out = []
    for lo, hi in BUCKETS:
        b = ok & (s >= lo) & (s < hi)
        n = int(b.sum())
        weeks = int(b.any(1).sum())
        eff = weeks / 4.2                            # overlapping months are not separate evidence
        k = 12
        beat = float((y > med)[b].mean()) if n else .5
        up = float((y > 0)[b].mean()) if n else base_up
        out.append(dict(lo=lo, hi=min(hi, 100), n=n, months=round(eff), beat=(beat * eff + .5 * k) / (eff + k),
                        up=(up * eff + base_up * k) / (eff + k), avg=float(y[b].mean()) if n else 0.0, base_up=base_up))
    return out
