#!/usr/bin/env python3
"""Export the shared UI and web API as a self-contained Next.js source tree.

Example: python3 scripts/export-next-site.py --source /path/yingxiang-agent --ref HEAD --out /tmp/website
Use --working-tree instead of --ref to verify local edits before a commit. The destination
must be new or empty. Keep the release repository's own README, patch, and release manifest.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

WEB = ('app', 'components', 'lib', 'hooks', 'vendor', 'public')
ROOT_FILES = ('middleware.ts', 'next.config.ts', 'postcss.config.mjs', 'package.json',
              'package-lock.json', 'tsconfig.json', 'tokens.css')
SOURCES = ('.tsx', '.ts', '.mts', '.js', '.jsx', '.mjs', '.css', '.md', '.json')
ASSETS = ('.woff2', '.woff', '.ttf', '.otf', '.txt', '.pdf', '.svg', '.jpg', '.jpeg', '.webp', '.png', '.ico')

def git(root, *args):
    return subprocess.check_output(['git', '-C', str(root), *args])

def export_source(root, out, ref, working):
    paths = (*WEB, *ROOT_FILES)
    if working:
        names = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', *paths)
    else:
        names = git(root, 'ls-tree', '-rz', '--name-only', ref, '--', *paths)
    entries = []
    for name in names.decode('utf-8').split('\0'):
        if not name:
            continue
        item = Path(name)
        if any(part.startswith('.') or part == 'node_modules' for part in item.parts):
            raise ValueError(f'Unexpected file in web sources: {name}')
        if name not in ROOT_FILES:
            suffixes = SOURCES + ASSETS if item.parts[0] == 'public' else SOURCES
            if item.parts[0] not in WEB or item.suffix not in suffixes:
                raise ValueError(f'Unrecognized web file: {name}')
        if working:
            src = root / item
            if src.is_symlink() or root not in src.resolve().parents:
                raise ValueError(f'Unexpected link: {name}')
            if not src.is_file():
                continue
            (out / item).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, out / item)
        entries.append(name)
    if not working:
        archive = git(root, 'archive', '--format=tar', ref, '--', *entries)
        with tarfile.open(fileobj=io.BytesIO(archive), mode='r:') as tar:
            for item in tar:
                if item.isdir():
                    continue
                if not item.isfile() or item.name not in entries:
                    raise ValueError(f'Unexpected archive member: {item.name}')
                dest = out / item.name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(tar.extractfile(item).read())
    if not set(ROOT_FILES).issubset(entries):
        raise ValueError('Missing web build files')

def replace_once(file, old, new):
    source = file.read_text()
    if source.count(old) != 1:
        raise ValueError(f'Check the platform adaptation for {file}')
    file.write_text(source.replace(old, new))

def write_json(file, obj):
    file.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + '\n')

def adapt(out, patch):
    # Older application revisions also sourced their login settings from Workers.
    for name in ('server', 'auth-server'):
        module = out / f'lib/{name}.ts'
        if name == 'server' or module.exists():
            replace_once(module, "import { env } from 'cloudflare:workers';", 'const env = process.env;')
    loader = out / 'lib/dicom-browser.ts'
    replace_once(loader, "import DicomWorker from './dicom-worker?worker';\n", '')
    replace_once(loader, 'new DicomWorker()', "new Worker(new URL('./dicom-worker.ts', import.meta.url), { type: 'module' })")
    if {line.split(' b/', 1)[-1] for line in patch.read_text().splitlines() if line.startswith('diff --git ')} != {'app/page.tsx', 'app/landing.module.css'}:
        raise ValueError('Unexpected homepage patch')
    subprocess.run(['git', 'apply', '--whitespace=error', str(patch)], cwd=out, check=True)
    config = json.loads((out / 'tsconfig.json').read_text())
    config['exclude'] = [name for name in config.get('exclude', []) if name != 'desktop']
    write_json(out / 'tsconfig.json', config)
    package = json.loads((out / 'package.json').read_text())
    package['scripts'] = {'dev': 'next dev --webpack', 'build': 'next build --webpack', 'start': 'next start'}
    write_json(out / 'package.json', package)
    write_json(out / 'vercel.json', {'framework': 'nextjs', 'buildCommand': 'npm run build'})
    (out / '.gitignore').write_text('node_modules/\n.next/\n.vercel/\n.env*\n.dev.vars*\nnext-env.d.ts\n*.tsbuildinfo\n*.log\n.DS_Store\n')

def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--source', type=Path, required=True)
    cli.add_argument('--patch', type=Path, help='Defaults to the sibling site repository homepage-downloads.patch')
    cli.add_argument('--out', type=Path, required=True)
    choice = cli.add_mutually_exclusive_group()
    choice.add_argument('--ref', help='Git revision; default HEAD')
    choice.add_argument('--working-tree', action='store_true', help='Include current web sources, including new UI files')
    args = cli.parse_args()
    source = args.source.resolve()
    output = args.out.resolve()
    patch = (args.patch or (source.parent / 'yuepiandazi-site/homepage-downloads.patch')).resolve()
    if source == output or source in output.parents or (output.exists() and (not output.is_dir() or any(output.iterdir()))):
        cli.error('Use an empty destination outside the application repository')
    ref = git(source, 'rev-parse', '--verify', (args.ref or 'HEAD')+'^{commit}').decode().strip()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / 'web'
        stage.mkdir()
        export_source(source, stage, ref, args.working_tree)
        adapt(stage, patch)
        stage.replace(output)
    print(json.dumps({'base': ref, 'workingTree': args.working_tree, 'directory': str(output),
                      'homepagePatchSha256': hashlib.sha256(patch.read_bytes()).hexdigest(),
                      'files': sum(p.is_file() for p in output.rglob('*'))}, ensure_ascii=False))
if __name__ == '__main__':
    main()
