"""Exercise the trimmed runtime, including the binary added at build time."""

import subprocess
import sys
import tomllib
from importlib.metadata import version
from pathlib import Path

import pytest
from packaging.requirements import Requirement

from nz_cliff_watch.config import MODEL_COMMIT

ROOT = Path(__file__).resolve().parents[1]
PROJECT = tomllib.loads((ROOT / "pyproject.toml").read_text())
TRIMMED = {
    Requirement(spec).name for spec in PROJECT["tool"]["uv"]["override-dependencies"]
}


def test_reference_model():
    dependencies = [Requirement(spec) for spec in PROJECT["project"]["dependencies"]]
    (model,) = [dep for dep in dependencies if dep.name == "policyengine-nz"]
    assert model.url.startswith(
        "https://github.com/PolicyEngine/policyengine-nz/archive/" + MODEL_COMMIT
    )
    assert version("policyengine-core") == "3.38.0"


def test_calculation_without_trimmed_imports():
    # Start a new interpreter so pytest cannot have preloaded any of these.
    assert TRIMMED >= {"hf-xet", "jedi", "plotly"}
    calculation = """
import sys
sys.modules.update(dict.fromkeys(sys.argv[1:]))
from nz_cliff_watch.calculator import calculate_income_series
from tests.families import EXAMPLE

point = calculate_income_series(EXAMPLE, max_earned_income=0)["data"][0]
assert point["receiving"]["sole_parent_support"] > 0
assert point["receiving"]["childcare_subsidy"] > 0
"""
    modules = [name.replace("-", "_") for name in TRIMMED]
    subprocess.run(
        [sys.executable, "-B", "-c", calculation, *modules], cwd=ROOT, check=True
    )


@pytest.mark.skipif(sys.platform != "linux", reason="needs the deployed Linux wheels")
def test_nz_function_fits_the_bundle(monkeypatch):
    monkeypatch.syspath_prepend(str(ROOT.parent / "tests"))
    import test_deploy_footprint as footprint

    project = PROJECT["project"]["name"]
    names = set(footprint._runtime_rows(ROOT, project)) - {project}
    assert {"policyengine-nz", "policyengine-core", "numpy", "pandas"} <= names
    assert TRIMMED.isdisjoint(names)
    files = footprint.repo_bytes(
        ROOT,
        "nz_cliff_watch",
        generated=("uv.lock", "nz_cliff_watch/bin/axiom-rules-engine"),
    )
    mib = (footprint.bundle_bytes(names) + files) / footprint.MIB
    mib += footprint.BUILDER_EXTRA_MIB
    footprint._report(f"NZ function uses about {mib:.1f} MiB of the 225 MiB bundle.")
    assert mib <= footprint.BUNDLE_LIMIT_MIB
