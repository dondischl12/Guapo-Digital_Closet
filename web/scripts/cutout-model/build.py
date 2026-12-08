"""Builds the website's cutout model from its upstream release.

Downloads rembg's ONNX export of ISNet (general use), checks it against its
pinned SHA-256, keeps only the graph that makes the final mask, stores the
weights as 16-bit floats (half the download), and checks the result is byte
for byte the file the website pins in web/src/data/cutout/files.ts. Writes it,
with its license notice, to the folder given (web/public/models).

With the tools pinned in requirements.txt, from the repository root:

    python3 -m venv /tmp/guapo-cutout
    /tmp/guapo-cutout/bin/pip install -r web/scripts/cutout-model/requirements.txt
    /tmp/guapo-cutout/bin/python -I web/scripts/cutout-model/build.py web/public/models

--source PATH uses an isnet-general-use.onnx already on disk (still checked)
instead of downloading it.
"""

from __future__ import annotations

import argparse
import hashlib
import shutil
import sys
import tempfile
import urllib.request
from pathlib import Path

SOURCE_URL = (
    "https://github.com/danielgatis/rembg/releases/download/v0.0.0/isnet-general-use.onnx"
)
SOURCE_SHA256 = "60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a"
MODEL_NAME = "isnet-fp16-v1.onnx"
MODEL_SHA256 = "281bde9eb4397ec3310b1afa0c1022a8fbdabca3bb4dccdfb6da2c44b5ea8b90"
HERE = Path(__file__).resolve().parent
NOTICES = ("NOTICE.txt", "LICENSE-Apache-2.0.txt")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def download(url: str, target: Path) -> None:
    print(f"Downloading {url}")
    with urllib.request.urlopen(url, timeout=60) as response, target.open("wb") as file:
        shutil.copyfileobj(response, file, 1 << 20)


def build(source: Path, work: Path) -> Path:
    # Imported here so --help works without the tools installed.
    import onnx
    from onnx import utils
    from onnxconverter_common import float16

    trimmed = work / "trimmed.onnx"
    utils.extract_model(str(source), str(trimmed), ["input_image"], ["output_image"])
    model = float16.convert_float_to_float16(onnx.load(str(trimmed)), keep_io_types=True)
    built = work / MODEL_NAME
    onnx.save(model, str(built))
    return built


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("out", type=Path, help="folder to write the model to")
    parser.add_argument("--source", type=Path, help="isnet-general-use.onnx already on disk")
    args = parser.parse_args()
    out: Path = args.out
    target = out / MODEL_NAME

    if not (target.exists() and sha256(target) == MODEL_SHA256):
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp)
            source = args.source or work / "isnet-general-use.onnx"
            if not args.source:
                download(SOURCE_URL, source)
            if sha256(source) != SOURCE_SHA256:
                print(f"{source} isn't the pinned rembg release file.", file=sys.stderr)
                return 1
            built = build(source, work)
            if sha256(built) != MODEL_SHA256:
                print(
                    "The built model doesn't match the one the website pins. Are the "
                    "tools the versions in requirements.txt?",
                    file=sys.stderr,
                )
                return 1
            out.mkdir(parents=True, exist_ok=True)
            shutil.move(str(built), target)
    for name in NOTICES:
        shutil.copyfile(HERE / name, out / name)
    print(f"{target}: {target.stat().st_size:,} bytes, SHA-256 {MODEL_SHA256}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
