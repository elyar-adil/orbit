import sys,json,os,subprocess,hashlib,shutil
from pathlib import Path

def digest(data):
    return hashlib.sha256(data).hexdigest()

def main(q):
    root=Path(q['root']).expanduser().resolve(strict=True)
    os.chdir(root)
    p=root/q.get('path','')
    if not p.resolve().is_relative_to(root):
        raise ValueError('路径超出项目范围')
    op=q['op']
    def git(*args,check=True):
        r=subprocess.run(['git',*args],capture_output=True,encoding='utf8',errors='replace',timeout=25)
        if check and r.returncode: raise ValueError(r.stderr or r.stdout)
        return r.stdout[:500000]
    if op=='worktree':
        import re
        if not re.fullmatch('[0-9a-f]{12}',q['id']):raise ValueError('工作树编号无效')
        base=git('rev-parse','HEAD').strip()
        repo=Path(git('rev-parse','--show-toplevel').strip())
        dest=repo.parent/'.uwa-worktrees'/q['id']
        branch='uwa/'+q['id']
        git('worktree','add','-b',branch,str(dest),base)
        return dict(root=str(dest/root.relative_to(repo)),branch=branch,base=base)
    if op=='integrate':
        import re
        if not re.fullmatch('[a-f0-9]{12}',q['id']) or not re.fullmatch('[0-9a-f]{40,64}',q['base']):raise ValueError('工作树参数无效')
        repo=Path(git('rev-parse','--show-toplevel').strip())
        prefix='uwa' if (repo.parent/'.uwa-worktrees'/q['id']).exists() else 'orbit'
        src=repo.parent/('.'+prefix+'-worktrees')/q['id']
        if git('-C',str(src),'branch','--show-current').strip()!=prefix+'/'+q['id']:raise ValueError('工作树分支已改变')
        patch=subprocess.check_output(['git','-C',str(src),'diff','--binary','--no-ext-diff',q['base']],timeout=25)
        if not patch.strip():raise ValueError('暂无可带回的改动，新文件需先在工作树暂存')
        if len(patch)>2000000:raise ValueError('补丁过大，请在终端处理')
        if q.get('hash')!=digest(patch):return dict(hash=digest(patch),patch=patch.decode())
        for flag in [['--check'],[]]:
            r=subprocess.run(['git','apply',*flag,'-'],input=patch,cwd=repo,capture_output=True,timeout=25)
            if r.returncode:raise ValueError(r.stderr.decode(errors='replace'))
        return dict(applied=True)
    if op=='review':
        import re
        if not re.fullmatch('[0-9a-f]{40,64}',q['base']):raise ValueError('无效版本')
        return git('status','--short')+'\n'+git('diff','--no-color',q['base'])
    if op=='info':
        has_git=bool(shutil.which('git'))
        return dict(root=str(root),head=git('rev-parse','--verify','HEAD',check=False).strip() if has_git else '',repository=has_git and git('rev-parse','--is-inside-work-tree',check=False).strip()=='true',branch=git('branch','--show-current',check=False).strip() if shutil.which('git') else '',agents=[x for x in ('codex','claude','opencode','gemini') if shutil.which(x)])
    if op=='list':
        return sorted([[x.name,x.is_dir()] for x in p.iterdir() if x.name not in ('.git','node_modules','__pycache__')],key=lambda a:(not a[1],a[0].lower()))
    if op=='read':
        with p.open('rb') as f: data=f.read(2000001)
        if len(data)>2000000 or b'\0' in data: raise ValueError('仅支持 2 MB 以内的文本文件')
        return dict(body=data.decode(),version=digest(data))
    if op=='save':
        data=q['body'].encode()
        if len(data)>2000000: raise ValueError('文件超过 2 MB')
        if digest(p.read_bytes())!=q['version']: raise ValueError('文件已在外部修改，请先备份编辑内容再重新打开')
        p.write_bytes(data)
        return digest(data)
    if op=='create':
        if q.get('folder'): p.mkdir()
        else: p.touch(exist_ok=False)
        return True
    if op=='search':
        hits=[]
        needle=q['query'].casefold()
        for base,dirs,files in os.walk('.'):
            dirs[:]=[d for d in dirs if d not in ('.git','node_modules','dist','__pycache__','.venv')]
            for name in files:
                f=Path(base)/name
                try:
                    if f.is_symlink() or not f.is_file() or f.stat().st_size>2000000: continue
                    for n,line in enumerate(f.read_text().splitlines(),1):
                        if needle in line.casefold():
                            hits.append([str(f),n+1,line.strip()[:160]])
                            if len(hits)>=100:return hits
                except (OSError,UnicodeError): pass
        return hits
    if op=='status':
        return git('status','--short')+'\n'+git('diff','--no-color')+'\n'+git('diff','--cached','--no-color')
    if op=='stage':return git('add','-A','--','.')
    if op=='commit':return git('commit','-m',q['message'])
    if op=='log':return git('log','-30','--oneline','--decorate')
    raise ValueError('未知操作')
try: print(json.dumps(main(json.load(sys.stdin))))
except Exception as e:sys.exit(str(e))
