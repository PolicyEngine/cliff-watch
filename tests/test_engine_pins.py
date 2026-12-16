"""Every place that pins the engine pins the same versions.

Vercel installs from pyproject.toml through uv.lock, Modal from modal_app.py, and
anyone running `pip install -r` from requirements.txt. A bump that misses one would
make that deployment show different amounts.
"""

from __future__ import annotations

import ast
import tomllib
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name, parse_wheel_filename

REPO = Path(__file__).resolve().parents[1]
ENGINE = {"policyengine", "policyengine-us", "policyengine-core", "spm-calculator"}


def _pin(line: str) -> tuple[str, str]:
    """A requirement's package and the one version it allows.

    policyengine's `us` extra pins its own policyengine-us and policyengine-core, so
    an extra anywhere would fight the versions below it. A marker could leave the
    package out of an install without changing its version.
    """
    requirement = Requirement(line)
    assert not requirement.extras, line
    assert requirement.marker is None, line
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


def _requirements_lines() -> list[str]:
    lines = (REPO / "requirements.txt").read_text().splitlines()
    return [line for line in lines if line.strip() and not line.startswith("#")]


def _modal_lines() -> list[str]:
    """The strings modal_app.py passes to pip_install."""
    tree = ast.parse((REPO / "modal_app.py").read_text())
    [install] = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "pip_install"
    ]
    return [ast.literal_eval(argument) for argument in install.args]


@pytest.mark.parametrize("lines", [_requirements_lines, _modal_lines])
def test_other_installs_use_the_same_versions(lines):
    engine = [
        line for line in lines() if canonicalize_name(Requirement(line).name) in ENGINE
    ]
    assert len(engine) == len(ENGINE)
    assert dict(_pin(line) for line in engine) == _pyproject_pins()
