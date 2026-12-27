// The Guides list starts with its first part like the notes; the row in focus stays in sight when a redraw moves it down.
// Keys on a button inside a row act on that button alone, and the counts at the side and above the list agree.
//   HARNESS_ROOT=<folder with cdp.mjs and page.mjs> node test/guides-and-rows.browser.mjs [app dir]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url)));
const H=process.env.HARNESS_ROOT;
if(!H){console.log('Set HARNESS_ROOT to run this browser test.');process.exit(2);}
const {launch}=await import(pathToFileURL(path.join(H,'cdp.mjs'))),{testPage}=await import(pathToFileURL(path.join(H,'page.mjs')));
const at=i=>new Date(Date.UTC(2026,0,1)-i*36e5).toISOString();
const notes=Array.from({length:60},(_,i)=>({id:'n'+i,platform:'xhs',title:'Made-up note '+i,author:'test',tags:[],body:'Nothing real here.',savedAt:at(i),images:[],archived:i>=55}));
const guide=(i,archived)=>({id:'g'+i,title:'Made-up guide '+i+' with a title long enough for two lines on a phone',summary:'Invented.',savedAt:at(i),runAt:at(i),archived,sourceNoteIds:[],images:[],sections:[{heading:'One',content:'Text.',sources:[{title:'Made-up note 0',url:''}]}]});
const compilations=Array.from({length:70},(_,i)=>guide(i,i>=67));
const seed={'content.json':{version:1,updatedAt:'2026-01-02T00:00:00.000Z',notes,deleted:[],compilations,deletedComps:[]}};
const storage={co_connection:{owner:'o',repo:'Database',token:'test-token'},xhs_notes_v1:notes,xhs_deleted_v1:[],'pha-lang':'en','pha-theme':'light'};
let b,passed=0;
const ok=(name,v)=>{assert.ok(v,name);passed++;console.log('PASS',name);};
const wait=()=>new Promise(r=>setTimeout(r,500));
const guides="[...document.querySelectorAll('#compList .guide-row')]",shown=guides+'.filter(e=>e.offsetParent).length';
try{
 for(const [w,h] of [[1440,900],[390,844]]){
  await b?.close();b=await launch();   // a fresh profile: each width changes the library
  const p=await b.open(testPage(root,{seed,storage}).url,{width:w,height:h});
  await p.until('XHS.store.getComps().length===70',20000);await wait();
  const go=async v=>{await p.eval(`document.querySelector('[data-place=${v}]').click()`);await wait();};
  await go('guides');
  const first=await p.eval(shown);
  ok(w+' the guides list is cut',first>=12&&first<59&&await p.eval(guides+'.length===67'));
  await p.eval("document.querySelector('#compsCard .more-row button').click()");
  ok(w+' the button shows more and focus moves to the first new guide',await p.eval(shown)>first&&await p.eval(`document.activeElement.closest('.guide-row')===${guides}[${first}]`));
  await go('saved');await go('guides');
  await p.eval(`(()=>{const row=${guides}[2].querySelector('[data-cact=read]');row.focus();window.kept=row.dataset.id;})()`);
  await p.eval(`(()=>{for(let i=0;i<${first}+5;i++)XHS.store.saveComp({...XHS.store.getComps()[0],id:'new'+i,title:'Newer guide '+i,archived:false,savedAt:new Date(Date.now()+i*1000).toISOString()});XHS.app.rerender();})()`);await wait();
  ok(w+' a guide in focus that moves below the first part stays in sight with the focus',await p.eval('document.activeElement.dataset.id===kept&&!!document.activeElement.offsetParent'));
  await go('saved');
  await p.eval("(()=>{const row=document.querySelectorAll('#libList [data-note]')[2];row.focus();window.kept=row.dataset.note;})()");
  await p.eval("(()=>{for(const n of XHS.store.getAll().filter(n=>n.archived))XHS.store.update(n.id,{archived:false});for(const n of XHS.store.getAll())if(n.id!==kept)XHS.store.update(n.id,{savedAt:new Date(Date.now()+1000).toISOString()});XHS.app.rerender();})()");await wait();
  ok(w+' a note in focus that moves down stays in sight with the focus',await p.eval('document.activeElement.dataset.note===kept&&!!document.activeElement.offsetParent'));
  await p.eval("(()=>{for(const id of ['n10','n11','n12'])XHS.store.update(id,{archived:true});XHS.app.rerender();})()");
  await go('archive');
  const side=await p.eval("+document.querySelector('[data-place=archive]').textContent.replace(/\\D/g,'')"),head=await p.eval("(document.querySelector('#pileTitle').textContent.match(/\\d+/g)||[]).map(Number)");
  ok(w+' the archive names both kinds and they add up to the number at the side',side===6&&head.length===2&&head[0]+head[1]===side);
  await p.eval("document.querySelector('#libList [data-act=unarch]').focus()");await p.key('Enter','\r');await wait();
  ok(w+' Enter on Restore restores that note and opens nothing',await p.eval("document.querySelectorAll('#libList [data-note]').length===2&&!document.querySelector('dialog[open]')"));
  await p.eval("document.querySelector('#libList [data-act=unarch]').focus()");await p.key(' ',' ');await wait();
  ok(w+' Space on Restore does the same',await p.eval("document.querySelectorAll('#libList [data-note]').length===1&&!document.querySelector('dialog[open]')"));
  await go('guides');
  await p.eval("document.querySelector('#compList [data-cact=read]').click()");await wait();
  await p.eval("document.querySelector('[data-read=edit]').click()");await wait();
  ok(w+' a long guide title is whole while it is edited',await p.eval("[...document.querySelectorAll('.comp__ed-title,.comp__ed-h')].every(e=>e.scrollHeight<=e.clientHeight+1&&e.scrollWidth<=e.clientWidth+1)"));
  await p.eval("(()=>{const e=document.querySelector('.comp__ed-title');e.value='  First line\\nsecond line ';document.querySelector('[data-read=save-edit]').click();})()");await wait();
  ok(w+' the title is saved as one line',await p.eval("XHS.store.getComps().some(c=>c.title==='First line second line')"));
  await p.eval("(()=>{const d=document.querySelector('#readDlg');d.scrollTop=1e5;document.querySelector('[data-read=trace]').click();})()");await wait();
  ok(w+' How it was made comes into sight',await p.eval("(()=>{const r=document.querySelector('.trace').getBoundingClientRect();return r.height>0&&r.top>=0&&r.top<innerHeight/2;})()"));
  await p.close();
  // the first answer is still open: the page says so instead of showing an empty library
  const made=testPage(root,{seed,storage:{co_connection:storage.co_connection,'pha-lang':'en'}}),file=path.join(made.dir,'index.html');
  const html=fs.readFileSync(file,'utf8'),hold='<script>window.__free=[];window.__held=window.fetch;window.fetch=(...a)=>new Promise(r=>window.__free.push(r)).then(()=>window.__held(...a));</script>';
  fs.writeFileSync(file,html.replace(/<meta http-equiv/i,m=>hold+m));
  await b.close();b=await launch();
  const q=await b.open(made.url,{width:w,height:h});await q.until('window.__free?.length>0',20000);await wait();
  ok(w+' a first read says Loading, with no empty state and no number',await q.eval("document.querySelector('#libList').textContent==='Loading…'&&document.querySelector('[data-save-status]').textContent.startsWith('Loading…')&&!/\\d/.test(document.querySelector('#pileTitle').textContent)"));
  await q.eval('(()=>{window.fetch=window.__held;window.__free.forEach(r=>r());})()');await q.until("document.querySelectorAll('#libList [data-note]').length>0",20000);
  ok(w+' then the notes appear',true);
  await q.close();
 }
 console.log(`guides-and-rows: ${passed} passed; 0 failed.`);
}finally{await b?.close();}
