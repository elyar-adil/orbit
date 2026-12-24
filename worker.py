import sys,json,os,subprocess,hashlib,shutil,sqlite3,stat,re
from pathlib import Path

def digest(data):
    return hashlib.sha256(data).hexdigest()

def remote_node_id():
    # Read only the owner daemon's persisted identity, never inherit a
    # UWA_STATE_DIR/Bot credential from a shell startup or route.
    service=Path.home()/'.uwa'/'service'
    db=service/'state.sqlite'
    if not db.exists() and not db.is_symlink(): return None
    for path,kind in [(service.parent,stat.S_ISDIR),(service,stat.S_ISDIR),(db,stat.S_ISREG)]:
        meta=path.lstat()
        if not kind(meta.st_mode) or meta.st_uid!=os.getuid() or meta.st_mode & 0o077:
            raise ValueError('Unsafe Uwa node identity database')
    with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True,timeout=5) as conn:
        row=conn.execute("SELECT value FROM service_meta WHERE key='nodeId'").fetchone()
    if row is None: return None
    if not isinstance(row[0],str) or not re.fullmatch('[a-f0-9-]{36}',row[0]):
        raise ValueError('Invalid persisted Uwa node identity')
    return row[0]

def git(*args,check=True):
    r=subprocess.run(['git',*args],capture_output=True,encoding='utf8',errors='replace',timeout=25,env={**os.environ,'LC_ALL':'C'})
    if check and r.returncode: raise ValueError(r.stderr or r.stdout)
    return r.stdout[:500000]

def git_state(root,node):
    has_git=bool(shutil.which('git'))
    repository=False
    if has_git:
        try:
            repository=git('rev-parse','--is-inside-work-tree').strip()=='true'
        except ValueError as error:
            # An unidentified/unsafe Git repository is not equivalent to a
            # directory with no repository. Fail closed for a pinned node.
            if node and 'not a git repository' not in str(error):
                raise
    head=git('rev-parse','--verify','HEAD',check=False).strip() if repository else ''
    branch=git('branch','--show-current',check=False).strip() if repository else ''
    if node and repository and not head:
        # Only a genuinely unborn branch has no baseline; permission or
        # corruption errors must not be silently treated as an empty repo.
        if not branch:
            raise ValueError('Cannot establish pinned Git HEAD')
        status=subprocess.run(['git','show-ref','--verify','--quiet','refs/heads/'+branch],capture_output=True,timeout=25).returncode
        if status!=1:
            raise ValueError('Cannot establish pinned Git HEAD')
    top=str(Path(git('rev-parse','--show-toplevel').strip()).resolve(strict=True)) if repository else None
    return dict(root=str(root),head=head,repository=repository,branch=branch,
        agents=[x for x in ('codex','claude','opencode','gemini') if shutil.which(x)],
        binding=dict(nodeId=node,root=str(root),repoRoot=top,base=head,branch=branch) if node else None)

def workspace(q,inspect=False):
    root=Path(q['root']).expanduser().resolve(strict=True)
    if not root.is_dir(): raise ValueError('Workspace must be a directory')
    expected=q.get('binding')
    node=remote_node_id()
    if expected is not None:
        if not isinstance(expected,dict) or not node or expected.get('nodeId')!=node:
            raise ValueError('Pinned SSH node identity mismatch; refusing operation')
        if expected.get('root')!=str(root):
            raise ValueError('Pinned workspace root changed; refusing operation')
    elif node and not inspect:
        raise ValueError('Uwa node is now identifiable; reconnect to a pinned workspace before accessing it')
    # Git environmental overrides can target a different worktree from cwd.
    if node:
        redirects={'GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_COMMON_DIR',
            'GIT_OBJECT_DIRECTORY','GIT_ALTERNATE_OBJECT_DIRECTORIES','GIT_NAMESPACE',
            'GIT_CONFIG','GIT_CONFIG_COUNT','GIT_CONFIG_PARAMETERS','GIT_PREFIX',
            'GIT_CEILING_DIRECTORIES','GIT_DISCOVERY_ACROSS_FILESYSTEM','GIT_QUARANTINE_PATH'}
        for name in list(os.environ):
            if name in redirects or name.startswith(('GIT_CONFIG_KEY_','GIT_CONFIG_VALUE_')):
                os.environ.pop(name,None)
    os.chdir(root)
    if Path.cwd()!=root:
        raise ValueError('Pinned workspace root changed; refusing operation')
    info=git_state(root,node)
    if expected is not None:
        actual=info['binding']
        if expected.get('repoRoot')!=actual['repoRoot']:
            raise ValueError('Pinned Git worktree root changed; refusing operation')
        if not inspect and (expected.get('base')!=actual['base'] or expected.get('branch')!=actual['branch']):
            raise ValueError('Pinned workspace Git base or branch changed; reopen project and confirm revision')
    return root,info

def main(q):
    op=q['op']
    root,info=workspace(q,inspect=op=='info')
    if op=='info': return info
    if info['binding'] and op in ('stage','commit','worktree','integrate') and info['binding']['repoRoot']!=str(root):
        raise ValueError('Open the pinned Git worktree root before changing Git state')
    p=(root/q.get('path','')).resolve()
    if not p.is_relative_to(root):
        raise ValueError('路径超出项目范围')
    if info['binding'] and '.git' in p.relative_to(root).parts:
        raise ValueError('Git metadata must be changed through the Git operations')
    if op=='worktree':
        if not re.fullmatch('[0-9a-f]{12}',q['id']):raise ValueError('工作树编号无效')
        base=git('rev-parse','HEAD').strip()
        repo=Path(git('rev-parse','--show-toplevel').strip())
        dest=repo.parent/'.uwa-worktrees'/q['id']
        branch='uwa/'+q['id']
        if info['binding'] and dest.resolve()!=dest: raise ValueError('Derived worktree path escapes pinned repository parent')
        git('worktree','add','-b',branch,str(dest),base)
        workroot=(dest/root.relative_to(repo)).resolve(strict=True)
        result=dict(root=str(workroot),branch=branch,base=base)
        if info['binding']:
            os.chdir(workroot)
            result['binding']=git_state(workroot,info['binding']['nodeId'])['binding']
        return result
    if op=='integrate':
        if not re.fullmatch('[a-f0-9]{12}',q['id']) or not re.fullmatch('[0-9a-f]{40,64}',q['base']):raise ValueError('工作树参数无效')
        repo=Path(git('rev-parse','--show-toplevel').strip())
        prefix='uwa' if (repo.parent/'.uwa-worktrees'/q['id']).exists() else 'orbit'
        src=repo.parent/('.'+prefix+'-worktrees')/q['id']
        if src.resolve(strict=True)!=src: raise ValueError('工作树路径已改变')
        if git('-C',str(src),'branch','--show-current').strip()!=prefix+'/'+q['id']:raise ValueError('工作树分支已改变')
        if info['binding']:
            source=q.get('sourceBinding')
            if not isinstance(source,dict) or source.get('nodeId')!=info['binding']['nodeId'] or source.get('repoRoot')!=str(src) or source.get('root')!=str(src/root.relative_to(repo)) or git('-C',str(src),'rev-parse','--verify','HEAD').strip()!=source.get('base') or source.get('branch')!=prefix+'/'+q['id']:
                raise ValueError('Pinned source worktree changed; refusing integration')
            git('-C',str(src),'merge-base','--is-ancestor',q['base'],source['base'])
        patch=subprocess.check_output(['git','-C',str(src),'diff','--binary','--no-ext-diff',q['base']],timeout=25)
        if not patch.strip():raise ValueError('暂无可带回的改动，新文件需先在工作树暂存')
        if len(patch)>2000000:raise ValueError('补丁过大，请在终端处理')
        if q.get('hash')!=digest(patch):return dict(hash=digest(patch),patch=patch.decode())
        for flag in [['--check'],[]]:
            r=subprocess.run(['git','apply',*flag,'-'],input=patch,cwd=repo,capture_output=True,timeout=25)
            if r.returncode:raise ValueError(r.stderr.decode(errors='replace'))
        return dict(applied=True)
    if op=='review':
        if not re.fullmatch('[0-9a-f]{40,64}',q['base']):raise ValueError('无效版本')
        return git('status','--short')+'\n'+git('diff','--no-color',q['base'])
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
    if op=='commit':
        output=git('commit','-m',q['message'])
        return dict(output=output,info=git_state(root,info['binding']['nodeId'])) if info['binding'] else output
    if op=='log':return git('log','-30','--oneline','--decorate')
    raise ValueError('未知操作')
try:
    if len(sys.argv)>1:
        # PTY and noninteractive Bot/provider command start: validate identity,
        # canonical root and revision on the very SSH connection which execs it.
        q=json.loads(sys.argv[1])
        workspace(q)
        args=q['argv']
        if not isinstance(args,list) or not args or not all(isinstance(a,str) for a in args):
            raise ValueError('Invalid workspace command')
        os.execvp(args[0],args)
    else:
        print(json.dumps(main(json.load(sys.stdin))))
except Exception as e:sys.exit(str(e))
