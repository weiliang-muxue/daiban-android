"""Build-time only: fetch pinned engine/models. The installed APK never downloads them."""
import concurrent.futures
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
CACHE = Path(os.environ.get('VOICE_DOWNLOAD_CACHE', ROOT / '.local' / 'voice-deps'))
ASSETS = ROOT / '源码/android/app/src/main/assets/voice-models'
LIBS = ROOT / '源码/android/app/libs'

# Raw asset hashes from the pinned SenseVoice archive (v1.7.4) and FireRed CTC manifest (v1.7.6).
PREVIOUS_ASSETS = {
    'asr.onnx': 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51',
    'tokens.txt': 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc',
    'model.int8.onnx': 'ca3dbabd82170110cc0b343c2890866d449984bc9cd92b9a18371ff80a81bb99',
}


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def copy_verified(source, destination, expected):
    """Publish a verified cache file without truncating an existing file or hard link."""
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as output:
        temporary = Path(output.name)
    try:
        with temporary.open('wb') as output:
            shutil.copyfileobj(source, output, 1024 * 1024)
        if sha256(temporary) != expected:
            raise ValueError(f'Checksum mismatch for {destination}')
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def prepare(item, staged_assets, staged_libs):
    target = CACHE / item['name']
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists() or sha256(target) != item['sha256']:
        with urllib.request.urlopen(item['url'], timeout=120) as src:
            copy_verified(src, target, item['sha256'])
    if target.suffix == '.aar':
        shutil.copyfile(target, staged_libs / target.name)
    elif 'asset' in item:
        destination = staged_assets / item['asset']
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(target, destination)
    else:
        with tarfile.open(target) as archive:
            for member, name in item['files'].items():
                destination = staged_assets / name
                destination.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as src, destination.open('wb') as dst:
                    shutil.copyfileobj(src, dst, 1024 * 1024)
    print('Verified and staged ' + item['name'], flush=True)


def model_files(directory):
    files = {}
    for folder, dirs, names in os.walk(directory):
        for name in dirs + names:
            entry = Path(folder) / name
            if entry.is_symlink() or getattr(entry.lstat(), 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                raise ValueError(f'Unrecognized link in generated models: {entry}')
        for name in names:
            path = Path(folder) / name
            if not path.is_file():
                raise ValueError(f'Unrecognized entry in generated models: {path}')
            files[path.relative_to(directory).as_posix()] = path
    return files


def install(staged_assets, staged_libs):
    wanted = model_files(staged_assets)
    current = model_files(ASSETS)
    old = {}
    updates = dict(wanted)
    for name, path in current.items():
        if name not in wanted and name not in PREVIOUS_ASSETS:
            raise ValueError(f'Unrecognized local model; move it outside voice-models and retry: {path}')
        existing = sha256(path)
        if name in wanted and existing == sha256(wanted[name]):
            updates.pop(name)
        elif PREVIOUS_ASSETS.get(name) == existing:
            old[name] = existing
        else:
            raise ValueError(f'Unrecognized local model; move it outside voice-models and retry: {path}')
    libraries = []
    for staged in staged_libs.iterdir():
        target = LIBS / staged.name
        if target.is_symlink():
            raise ValueError(f'Unrecognized local library link: {target}')
        if not target.exists():
            libraries.append((staged, target))
        elif not target.is_file() or sha256(target) != sha256(staged):
            raise ValueError(f'Unrecognized local library; move it aside and retry: {target}')

    # All manifest entries are ready. Preserve every known previous byte stream before changing the checkout.
    for name, digest in old.items():
        backup = CACHE / 'retired-voice-assets' / digest / name
        backup.parent.mkdir(parents=True, exist_ok=True)
        if backup.exists():
            if sha256(backup) != digest:
                raise ValueError(f'Invalid existing backup: {backup}')
        else:
            with current[name].open('rb') as src:
                copy_verified(src, backup, digest)
    for staged, target in libraries:
        staged.replace(target)
    for name, staged in updates.items():
        target = ASSETS / name
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            existing = sha256(target)
            if existing == sha256(staged):
                continue
            if existing != old.get(name):
                raise ValueError(f'Local model changed during preparation: {target}')
        staged.replace(target)
    for name, digest in old.items():
        if name not in wanted and current[name].exists():
            if sha256(current[name]) != digest:
                raise ValueError(f'Local model changed during preparation: {current[name]}')
            current[name].unlink()
    if set(model_files(ASSETS)) != set(wanted):
        raise ValueError('Model asset set changed during preparation; retry before building.')


def main():
    for folder in (CACHE, ASSETS, LIBS):
        folder.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((ROOT / 'tools/voice-models.json').read_text(encoding='utf-8'))
    # The temporary tree is outside Android assets, on the same volume for atomic installation.
    with tempfile.TemporaryDirectory(prefix='voice-prepare-', dir=ASSETS.parent.parent) as temporary:
        staged_assets, staged_libs = Path(temporary) / 'models', Path(temporary) / 'libs'
        staged_assets.mkdir()
        staged_libs.mkdir()
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda item: prepare(item, staged_assets, staged_libs), manifest))
        install(staged_assets, staged_libs)
    print('Prepared exact offline voice model set.', flush=True)


if __name__ == '__main__':
    main()
