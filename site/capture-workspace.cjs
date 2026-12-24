// Capture genuine Uwa renderer with an isolated demo Git repo and a stub adapter.
// Run after npm ci && npm run build. No model calls, no personal workspace.
const { app, dialog } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const target = process.env.UWA_SCREENSHOT;
if (!target) throw new Error('Set UWA_SCREENSHOT to the output PNG path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'uwa-site-demo-'));
const repo = path.join(root, 'atlas');
const ui = path.join(root, 'ui');
fs.mkdirSync(repo); fs.mkdirSync(ui);
fs.mkdirSync(path.join(repo, 'src')); fs.mkdirSync(path.join(repo, 'test'));
fs.writeFileSync(path.join(repo,'src/cache.cjs'), 'exports.read = (cache, key) => cache.get(key);\n');
fs.writeFileSync(path.join(repo,'test/cache.test.cjs'), 'const {test}=require("node:test"); const assert=require("node:assert/strict"); const {read}=require("../src/cache.cjs"); test("existing key",()=>assert.equal(read(new Map([["id",42]]),"id"),42)); test("missing key",()=>assert.equal(read(new Map(),"missing"),undefined));\n');
fs.writeFileSync(path.join(repo,'README.md'), '# Atlas\nA synthetic demo project.\n');
fs.writeFileSync(path.join(repo,'package.json'), '{"name":"atlas-demo","scripts":{"test":"node --test"}}\n');
const git = (...args) => execFileSync('git', args, {cwd:repo});
git('init','-q','-b','main'); git('add','.'); git('-c','user.name=Demo','-c','user.email=demo@example.invalid','commit','-qm','Synthetic fixture');
const adapter = path.join(root,'opencode');
// Deterministic adapter executes the actual tests. It does not call a provider.
fs.writeFileSync(adapter, `#!/usr/bin/env node
const {spawnSync}=require('node:child_process');
if(process.argv[2]==='models'){console.log('fixture/demo');process.exit(0);}
if(process.argv.includes('--version')){console.log('fixture 1.0');process.exit(0);}
let prompt='';process.stdin.on('data',x=>prompt+=x).on('end',()=>{
 const r=spawnSync(process.execPath,['--test'],{encoding:'utf8'});
 const text=r.status===0?'### Cache checks verified\\n\\n- Existing entries return the stored value.\\n- Missing keys return undefined.\\n\\n**Verification:** node --test · exit 0\\n\\nSynthetic fixture, no model call.':'### Check failed\\n\\n'+r.stderr;
 console.log(JSON.stringify({type:'text',part:{text}}));process.exit(r.status||0);
});
`,{mode:0o755});
process.env.PATH = root + path.delimiter + process.env.PATH;
process.env.UWA_STATE_DIR = path.join(root, 'service');
app.setPath('userData', ui);
dialog.showOpenDialog = async () => ({filePaths:[repo],canceled:false});
const stop = () => {try{execFileSync(process.execPath,[path.join(__dirname,'../cli.cjs'),'service','stop'],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:'ignore',timeout:5000});}catch{}};
const timeout = setTimeout(()=>{stop();app.exit(2);},35000);
app.on('browser-window-created', (_, w) => {
 const c=w.webContents; const js=code=>c.executeJavaScript(code);
 const wait=async code=>{const deadline=Date.now()+10000; while(!(await js(code))){if(Date.now()>deadline)throw Error(code+' '+await js('document.body.innerText.slice(-1600)'));await new Promise(r=>setTimeout(r,100));}};
 c.once('did-finish-load',async()=>{try{
   await wait("document.body.classList.contains('starting')");
   await js("document.querySelector('#settings').click();const s=document.querySelector('select[aria-label=外观]');s.value='dark';s.dispatchEvent(new Event('change'));document.querySelector('.preferences').close();document.querySelector('#openLocal').click()");
   await wait("document.querySelector('#projectName').title.endsWith('/atlas')");
   for (const [name,role] of [['Scout','Inspect changes'],['Builder','Implement updates'],['Reviewer','Run project tests']]){
     await js(`document.querySelector('#createBot').click();document.querySelector('#fields input[name=name]').value=${JSON.stringify(name)};document.querySelector('#fields input[name=role]').value=${JSON.stringify(role)};document.querySelector('#fields select').value='opencode';document.querySelector('#modal').requestSubmit()`);
     await wait("!document.querySelector('dialog').open");
   }
   await js(`document.querySelector('#createGroup').click();document.querySelector('#fields input[name=name]').value='Atlas team'; const [members,workflow]=document.querySelectorAll('#fields select');for(let i=0;i<3;i++){members.selectedIndex=1;members.dispatchEvent(new Event('change'))};workflow.value='parallel';document.querySelector('#modal').requestSubmit()`);
   await wait("document.querySelectorAll('.role').length===3");
   await js("document.querySelector('#brief').value='Verify the cache behavior and test results.';document.querySelector('#dispatch').click()");
   await wait("document.body.innerText.includes('Cache checks verified')");
   await wait("document.querySelector('#dispatch').dataset.icon==='arrow-up'");
   assert(await js("document.body.innerText.includes('Synthetic fixture, no model call.')"));
   await js("if(document.body.classList.contains('rightOff'))document.querySelector('#side').click();document.querySelector('#files').click();");
   await new Promise(r=>setTimeout(r,500));
   await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
   const screenshot=await c.capturePage(); assert(!screenshot.isEmpty());fs.writeFileSync(target,screenshot.toPNG()); console.log('Captured actual Uwa fixture',screenshot.getSize());clearTimeout(timeout);stop();app.exit(0);
 }catch(error){console.error(error);clearTimeout(timeout);stop();app.exit(1);}});
});
require('../main.cjs');
