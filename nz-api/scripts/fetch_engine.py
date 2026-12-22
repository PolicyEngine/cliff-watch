"""Install the pinned Axiom executable and record its platform-specific digest."""

import hashlib
import io
import json
import platform
import tarfile
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

PACKAGE = Path(__file__).resolve().parents[1] / "nz_cliff_watch"
PROGRAM = "axiom-rules-engine"
RELEASE = (
    "https://github.com/TheAxiomFoundation/axiom-rules-engine/releases/download/v0.1.2"
)
ARCHIVES = {
    "Linux-x86_64": (
        "axiom-rules-engine-x86_64-unknown-linux-gnu.tar.xz",
        "75dd1cb7cbc2e3ac049eb3c1f419733fd469dcc1a543a3852b87fdc28c457d36",
    ),
    "Darwin-arm64": (
        "axiom-rules-engine-aarch64-apple-darwin.tar.xz",
        "df8b4eb07661f0e9551f7954455f2b93bc6d181c89ff880153c2b3f84ca47f20",
    ),
}


def main():
    target = f"{platform.system()}-{platform.machine()}"
    if target not in ARCHIVES:
        raise SystemExit(f"No pinned Axiom release for {target}.")
    filename, digest = ARCHIVES[target]
    with urlopen(f"{RELEASE}/{filename}", timeout=60) as response:
        archive = response.read()
    if hashlib.sha256(archive).hexdigest() != digest:
        raise ValueError(f"SHA-256 mismatch for {filename}")

    # Release archives can have a top-level directory. Never use an archive
    # path, link or permission as part of the installation.
    with tarfile.open(fileobj=io.BytesIO(archive), mode="r:xz") as tar:
        matches = [item for item in tar if Path(item.name).name == PROGRAM]
        if len(matches) != 1 or not matches[0].isfile():
            raise ValueError(f"Expected one regular file named {PROGRAM}")
        with tar.extractfile(matches[0]) as stream:
            program = stream.read()

    receipt_path = PACKAGE / "childcare.receipt.json"
    receipt = json.loads(receipt_path.read_bytes())
    receipt["engine_sha256"][target] = hashlib.sha256(program).hexdigest()
    destination = PACKAGE / "bin"
    destination.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=PACKAGE) as tmp:
        engine = Path(tmp) / PROGRAM
        engine.write_bytes(program)
        engine.chmod(0o755)
        updated = Path(tmp) / receipt_path.name
        updated.write_text(json.dumps(receipt, indent=2) + "\n")
        engine.replace(destination / PROGRAM)
        updated.replace(receipt_path)


if __name__ == "__main__":
    main()
