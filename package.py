"""Build portable releases on Linux using official Electron archives."""
import sys,subprocess,shutil,os,hashlib,plistlib,tempfile,json
from pathlib import Path
ver=json.load(open('package.json'))['devDependencies']['electron']
target=sys.argv[1] if len(sys.argv)>1 else 'linux-x64'
assert target in ['linux-x64','win32-x64','darwin-arm64','darwin-x64']
mac=target.startswith('darwin')
cache=Path(os.getenv('ELECTRON_ZIPS','cache')).absolute()
cache.mkdir(exist_ok=True)
def get(name):
    file=cache/name
    if not file.exists():
        subprocess.run(['curl','-fsSL',f'https://github.com/electron/electron/releases/download/v{ver}/{name}','-o',file],check=True)
    return file
runtime=get(f'electron-v{ver}-{target}.zip')
digest=hashlib.sha256(runtime.read_bytes()).hexdigest()
if not any(line.split()[0]==digest and line.split()[-1].lstrip('*')==runtime.name for line in get('SHASUMS256.txt').read_text().splitlines()):
    raise ValueError('Checksum mismatch')
release=Path('release').absolute()
release.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as d:
    base=Path(d)/'Orbit'
    subprocess.run(['unzip','-q',runtime,'-d',base],check=True)
    if mac:
        bundle=base/'Orbit.app'
        (base/'Electron.app').rename(bundle)
        contents=bundle/'Contents'
        resources=contents/'Resources'
        plist=contents/'Info.plist'
        props=plistlib.loads(plist.read_bytes())
        props.update(CFBundleName='Orbit',CFBundleDisplayName='Orbit',CFBundleIdentifier='studio.orbit.desktop',CFBundleShortVersionString='1.1.0',CFBundleVersion='1.1.0')
        plist.write_bytes(plistlib.dumps(props))
    else:
        resources=base/'resources'
        ext='.exe' if target.startswith('win') else ''
        (base/('electron'+ext)).rename(base/('Orbit'+ext))
    (resources/'default_app.asar').unlink(missing_ok=True)
    app=resources/'app'
    app.mkdir()
    for name in ['package.json','main.cjs','preload.cjs','ssh.cjs','local.cjs','backend.cjs','bots.cjs','worker.py']:
        shutil.copy(name,app)
    shutil.copytree('dist',app/'dist')
    src=Path('node_modules/node-pty')
    dest=app/src
    shutil.copytree(src/'lib',dest/'lib')
    for f in ['package.json','LICENSE']:
        shutil.copy(src/f,dest)
    if target=='linux-x64':
        (dest/'build/Release').mkdir(parents=True)
        shutil.copy(src/'build/Release/pty.node',dest/'build/Release')
    else:
        folder=Path('prebuilds')/target
        shutil.copytree(src/folder,dest/folder,ignore=shutil.ignore_patterns('*.pdb'))
        if mac:(dest/folder/'spawn-helper').chmod(0o755)
    for file in app.rglob('*'):
        file.chmod(0o755 if file.is_dir() or file.name=='spawn-helper' else 0o644)
    if mac:
        subprocess.run([os.getenv('RCODESIGN','rcodesign'),'sign',bundle],check=True)
    out=release/f'Orbit-{target}.zip'
    subprocess.run(['zip','-qy1r',Path(d)/'out.zip','Orbit'],cwd=d,check=True)
    shutil.move(str(Path(d)/'out.zip'),out)
