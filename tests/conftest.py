import pathlib
import sys

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from horizon import engine  # noqa: E402
from horizon.config import load_constitution  # noqa: E402
from worlds import world  # noqa: E402


@pytest.fixture(scope="session")
def rules():
    return load_constitution()


@pytest.fixture(scope="session")
def noise():
    return world(n=40, years=9, edge=0.0, seed=5)


@pytest.fixture(scope="session")
def planted():
    return world(n=40, years=9, edge=0.12, seed=3)


@pytest.fixture(scope="session")
def noise_run(noise, rules):
    return engine.analyse(noise, rules)


@pytest.fixture(scope="session")
def planted_run(planted, rules):
    return engine.analyse(planted, rules)
