"""Every place that pins the engine pins the same versions.

Vercel installs from pyproject.toml through uv.lock, Modal from modal_app.py, and
anyone running `pip install -r` from requirements.txt. A bump that misses one would
make that deployment show different amounts.
"""

from __future__ import annotations

import re
import tomllib
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name, parse_wheel_filename

REPO = Path(__file__).resolve().parents[1]
ENGINE = {"policyengine", "policyengine-us", "policyengine-core", "spm-calculator"}


def _pin(line: str) -> tuple[str, str]:
    """A requirement's package and the one version it allows."""
    requirement = Requirement(line)
    name = canonicalize_name(requirement.name)
    if requirement.url:
        wheel, version, *_ = parse_wheel_filename(requirement.url.rsplit("/", 1)[1])
        assert wheel == name, line
        return name, str(version)
    (specifier,) = requirement.specifier
    assert specifier.operator == "==", f"{line} allows more than one version"
    return name, specifier.version


def _pyproject_pins() -> dict[str, str]:
    project = tomllib.loads((REPO / "pyproject.toml").read_text())["project"]
    return dict(_pin(line) for line in project["dependencies"])


def test_pyproject_pins_the_whole_engine():
    assert _pyproject_pins().keys() == ENGINE


def test_the_lock_holds_the_pinned_versions():
    rows = tomllib.loads((REPO / "uv.lock").read_text())["package"]
    locked = {row["name"]: row["version"] for row in rows if row["name"] in ENGINE}
    assert locked == _pyproject_pins()


@pytest.mark.parametrize("name", ["requirements.txt", "modal_app.py"])
def test_other_installs_use_the_same_versions(name):
    text = (REPO / name).read_text()
    pattern = r"(?:policyengine|spm-calculator)[\w\[\]-]*\s*==[\w.]+"
    assert dict(_pin(line) for line in re.findall(pattern, text)) == _pyproject_pins()
