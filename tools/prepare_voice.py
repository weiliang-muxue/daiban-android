"""Build-time only: fetch pinned engine/models. The installed APK never downloads them."""
import hashlib
import json
import pathlib
import shutil
import tarfile
import urllib.request
import concurrent.futures
import os

ROOT = pathlib.Path(__file__).resolve().parents[1]
CACHE = pathlib.Path(os.environ.get('VOICE_DOWNLOAD_CACHE', ROOT / '.local' / 'voice-deps'))
ASSETS = ROOT / '源码/android/app/src/main/assets/voice-models'
LIBS = ROOT / '源码/android/app/libs'

def prepare(item):
    target = CACHE / item['name']
    if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest() != item['sha256']:
        part = target.with_suffix(target.suffix + '.part')
        with urllib.request.urlopen(item['url'], timeout=120) as src, part.open('wb') as dst:
            shutil.copyfileobj(src, dst, 1024 * 1024)
        if hashlib.sha256(part.read_bytes()).hexdigest() != item['sha256']:
            raise ValueError('Checksum mismatch: ' + item['name'])
        part.replace(target)
    if target.suffix == '.aar':
        shutil.copyfile(target, LIBS / target.name)
    elif target.suffix == '.onnx':
        shutil.copyfile(target, ASSETS / 'speaker.onnx')
    else:
        mapping = item['files']
        with tarfile.open(target) as archive:
            for member, name in mapping.items():
                with archive.extractfile(member) as src, (ASSETS / name).open('wb') as dst:
                    shutil.copyfileobj(src, dst)
    print('Verified and prepared ' + item['name'], flush=True)

if __name__ == '__main__':
    for folder in (CACHE, ASSETS, LIBS):
        folder.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((ROOT / 'tools/voice-models.json').read_text(encoding='utf-8'))
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(prepare, manifest))
