"""Exercise the installer with synthetic release archives, entirely offline."""

import hashlib
import io
import json
import platform
import tarfile

import pytest

from nz_cliff_watch import childcare
from scripts import fetch_engine


def test_compiled_receipt():
    receipt = json.loads(childcare.RECEIPT.read_bytes())
    assert receipt["rulespec_commit"] == childcare.REVISION
    assert receipt["module"] == childcare.MODULE
    assert (
        receipt["compiled_sha256"]
        == hashlib.sha256(childcare.ARTIFACT.read_bytes()).hexdigest()
    )
    target = "Darwin-arm64" if platform.system() == "Darwin" else "Linux-x86_64"
    engine = childcare.verified_engine()
    assert (
        receipt["engine_sha256"][target]
        == hashlib.sha256(engine.read_bytes()).hexdigest()
    )


def archive(*members):
    data = io.BytesIO()
    with tarfile.open(fileobj=data, mode="w:xz") as tar:
        for name, contents in members:
            item = tarfile.TarInfo(name)
            if contents is None:
                item.type = tarfile.SYMTYPE
                item.linkname = "other"
                tar.addfile(item)
            else:
                item.size = len(contents)
                tar.addfile(item, io.BytesIO(contents))
    return data.getvalue()


@pytest.mark.parametrize("target", ["Linux-x86_64", "Darwin-arm64"])
def test_install_only_the_verified_program(tmp_path, monkeypatch, target):
    system, machine = target.split("-")
    monkeypatch.setattr(platform, "system", lambda: system)
    monkeypatch.setattr(platform, "machine", lambda: machine)
    monkeypatch.setattr(fetch_engine, "PACKAGE", tmp_path)
    receipt = tmp_path / childcare.RECEIPT.name
    previous = json.loads(childcare.RECEIPT.read_bytes())
    receipt.write_text(json.dumps(previous))
    data = archive(
        ("release/axiom-rules-engine", b"program"), ("release/other", b"unused")
    )
    filename, _ = fetch_engine.ARCHIVES[target]
    monkeypatch.setitem(
        fetch_engine.ARCHIVES, target, (filename, hashlib.sha256(data).hexdigest())
    )

    def download(url, timeout):
        assert url == f"{fetch_engine.RELEASE}/{filename}"
        return io.BytesIO(data)

    monkeypatch.setattr(fetch_engine, "urlopen", download)
    fetch_engine.main()
    engine = tmp_path / "bin" / "axiom-rules-engine"
    assert set(tmp_path.rglob("*")) == {receipt, engine.parent, engine}
    previous["engine_sha256"][target] = hashlib.sha256(b"program").hexdigest()
    assert json.loads(receipt.read_bytes()) == previous
    monkeypatch.delenv("NZ_AXIOM_ENGINE", raising=False)
    monkeypatch.setattr(childcare, "DEFAULT_ENGINE", engine)
    monkeypatch.setattr(childcare, "RECEIPT", receipt)
    assert childcare.verified_engine() == engine.resolve()
    engine.write_bytes(b"changed")
    with pytest.raises(childcare.EngineUnverified, match="verify"):
        childcare.verified_engine()


@pytest.mark.parametrize(
    "contents, message",
    [
        (b"not even an archive", "SHA-256"),
        (archive(("axiom-rules-engine", None)), "regular file"),
        (
            archive(("axiom-rules-engine", b"a"), ("dir/axiom-rules-engine", b"b")),
            "regular file",
        ),
    ],
)
def test_reject_invalid_download_before_install(
    tmp_path, monkeypatch, contents, message
):
    monkeypatch.setattr(platform, "system", lambda: "Linux")
    monkeypatch.setattr(platform, "machine", lambda: "x86_64")
    monkeypatch.setattr(fetch_engine, "PACKAGE", tmp_path)
    monkeypatch.setattr(fetch_engine, "urlopen", lambda *a, **k: io.BytesIO(contents))
    if message != "SHA-256":
        monkeypatch.setitem(
            fetch_engine.ARCHIVES,
            "Linux-x86_64",
            ("test", hashlib.sha256(contents).hexdigest()),
        )
    with pytest.raises(ValueError, match=message):
        fetch_engine.main()
    assert not list(tmp_path.iterdir())
