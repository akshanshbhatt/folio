"""Install Folio's local agent skills, or package the standalone ChatGPT skills."""
import argparse
import os
from pathlib import Path
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT=Path(__file__).resolve().parents[1]
NATIVE=('folio-motion-studio','folio-map-studio')
# Local scenes, recordings and rendered examples may also be in these folders.
# Publish only the named sources and notices, never the entire working tree.
SHARED=(
    'SKILL.md','assets/DMSans.ttf','assets/DMSans-LICENSE.txt',
    'references/rendering.md','scripts/cue_times.py','scripts/render.py',
)
CHAT={
    'chatgpt-motion-studio': SHARED+(
        'assets/dial.py','assets/dial-colors.json',
        'references/motion-handbook.md','references/tool-catalog.json',
    ),
    'chatgpt-map-studio': SHARED+(
        'assets/gibraltar.json','assets/strait.py','assets/strait-colors.json',
        'references/data.md','references/map-handbook.md','references/paper-preset.json',
        'scripts/prepare_coast.py',
    ),
}

def link(source,target):
    if target.is_symlink() and target.resolve()==source.resolve():
        print(f'Ready {target}')
        return
    if target.exists() or target.is_symlink(): raise SystemExit(f'Already occupied by another installation: {target}')
    target.parent.mkdir(parents=True,exist_ok=True)
    target.symlink_to(source,target_is_directory=source.is_dir())
    print(f'Installed {target}')

def sources(name):
    paths={path:ROOT/'skills'/name/path for path in CHAT[name]}
    paths['LICENSE']=ROOT/'LICENSE'
    for file in paths.values():
        # ROOT is canonical. Reject redirected parent folders as well as files.
        if file.resolve()!=file or not file.is_file():
            raise SystemExit(f'Missing or symlinked archive input: {file}')
    return {path:file.read_bytes() for path,file in paths.items()}

def bundle(name,dest,files):
    with tempfile.NamedTemporaryFile(dir=dest,delete=False) as scratch: tmp=Path(scratch.name)
    try:
        with ZipFile(tmp,'w') as archive:
            for path,data in sorted(files.items()):
                info=ZipInfo(name+'/'+path,(2020,1,1,0,0,0))
                info.create_system=3  # Unix permissions, regardless of the host.
                info.external_attr=0o100644<<16
                archive.writestr(info,data,compress_type=ZIP_DEFLATED,compresslevel=9)
        target=dest/(name+'.zip')
        tmp.replace(target)
        print(target)
    finally:
        tmp.unlink(missing_ok=True)

def pack(dest):
    # Validate both packages before replacing either existing archive.
    packages={name:sources(name) for name in CHAT}
    for name in packages:
        target=dest/(name+'.zip')
        if target.is_symlink() or (target.exists() and not target.is_file()):
            raise SystemExit(f'Expected a regular archive destination: {target}')
    dest.mkdir(parents=True,exist_ok=True)
    for name,files in packages.items():
        bundle(name,dest,files)

def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='action',required=True)
    install=sub.add_parser('install')
    install.add_argument('--dest',type=Path,default=Path(os.environ.get('CODEX_HOME') or Path.home()/'.codex')/'skills')
    install.add_argument('--bin-dir',type=Path,help='Also put the folio command on this existing PATH directory')
    sub.add_parser('pack').add_argument('--out',required=True,type=Path)
    args=p.parse_args()
    if args.action=='pack':
        pack(args.out)
    else:
        for name in NATIVE:
            source=ROOT/'skills'/name
            if not (source/'SKILL.md').is_file():raise SystemExit(f'Missing {source}')
            link(source,args.dest/name)
        if args.bin_dir:link(ROOT/'src/cli.mjs',args.bin_dir/'folio')
if __name__=='__main__':main()
