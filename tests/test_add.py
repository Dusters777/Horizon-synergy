"""Adding an asset from the dashboard. The text comes from a web form, so treat it as hostile."""
import runpy

import pandas as pd
import pytest

from horizon import cli, config, data


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    (tmp_path / "assets.yaml").write_text((config.CONFIG / "assets.yaml").read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setattr(config, "CONFIG", tmp_path)
    monkeypatch.setattr(cli, "CONFIG", tmp_path)
    monkeypatch.setattr(data, "_yahoo_batch", lambda s, start: {} if s == ["NOPE"] else {s[0]: pd.DataFrame({"Close": [1.0, 2.0]})})
    return tmp_path


def form(sym, name="_No response_", cls="equity", inv="No"):
    return f"### Symbol\n\n{sym}\n\n### Name\n\n{name}\n\n### Class\n\n{cls}\n\n### Quoted per US dollar?\n\n{inv}\n"


def run(monkeypatch, body):
    monkeypatch.setenv("BODY", body)
    runpy.run_path(str(config.ROOT / "tools" / "add_from_issue.py"), run_name="__main__")


def test_new_asset(sandbox, monkeypatch):
    run(monkeypatch, form("pltr", 'Palantir "}, x: {y'))
    a = config.load_assets()
    assert a.at["PLTR", "watch"] and a.at["PLTR", "class"] == "equity" and "{" not in a.at["PLTR", "name"]


def test_new_asset_does_not_land_among_the_extras(sandbox, monkeypatch):
    extras = config.load_extras(sandbox / "assets.yaml")
    run(monkeypatch, form("PLTR"))
    assert config.load_assets().index[-1] == "PLTR" and config.load_extras(sandbox / "assets.yaml") == extras and len(extras) == 3


def test_currency_is_flipped(sandbox, monkeypatch):
    run(monkeypatch, form("TRY=X", "Turkish lira", "fx", "Yes"))
    assert config.load_assets().at["TRY=X", "invert"]


def test_known_asset_moves_to_watchlist(sandbox, monkeypatch):
    n = len(config.load_assets())
    run(monkeypatch, form("SPY", cls="index"))
    a = config.load_assets()
    assert a.at["SPY", "watch"] and len(a) == n


@pytest.mark.parametrize("body", [form("NOPE"), form("$(curl x)"), form("AAPL; rm -rf /"), form("PLTR", cls="yacht"), "", "### Symbol\n\n"])
def test_bad_requests_change_nothing(sandbox, monkeypatch, body):
    before = (sandbox / "assets.yaml").read_text(encoding="utf-8")
    with pytest.raises(SystemExit):
        run(monkeypatch, body)
    assert (sandbox / "assets.yaml").read_text(encoding="utf-8") == before
