// A long library shows its first part; selection, search and counts keep every note. Covers never show their alternative text.
//   HARNESS_ROOT=<folder with cdp.mjs and page.mjs> node test/long-list.browser.mjs [app dir] [picture folder]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(process.argv[2]||fileURLToPath(new URL('..',import.meta.url))),pictures=process.argv[3];
const H=process.env.HARNESS_ROOT;
if(!H){console.log('Set HARNESS_ROOT to run this browser test.');process.exit(2);}
const {launch}=await import(pathToFileURL(path.join(H,'cdp.mjs'))),{testPage}=await import(pathToFileURL(path.join(H,'page.mjs')));
const notes=Array.from({length:100},(_,i)=>({id:'n'+i,platform:'xhs',title:i===1?'Made-up &quot;quoted&quot; note':'Made-up note number '+i,author:'test',tags:[],
  body:'Nothing real here.',savedAt:new Date(Date.UTC(2026,0,1)-i*36e5).toISOString(),images:i%3===0?['https://pictures.invalid/'+i+'.jpg']:[],archived:i>=10}));
const seed={'content.json':{version:1,updatedAt:'2026-01-02T00:00:00.000Z',notes,deleted:[],compilations:[],deletedComps:[]}};
const storage={co_connection:{owner:'o',repo:'Database',token:'test-token'},xhs_notes_v1:notes,xhs_deleted_v1:[],'pha-lang':'en','pha-theme':process.env.THEME||'light'};
const b=await launch();let passed=0;
const ok=(name,v)=>{if(!pictures)assert.ok(v,name);else if(!v)return console.log('MISS',name);passed++;console.log('PASS',name);};
const rows="[...document.querySelectorAll('#libList [data-note]')]",shown=rows+".filter(e=>e.offsetParent).length";
const wait=()=>new Promise(r=>setTimeout(r,500));
try{
 for(const [w,h] of [[1440,900],[390,844]]){
  const p=await b.open(testPage(root,{seed,storage}).url,{width:w,height:h});
  await p.until(rows+'.length>0',20000);await wait();
  await p.eval("document.querySelector('[data-place=archive]').click()");await wait();
  const screens=await p.eval('+(document.documentElement.scrollHeight/innerHeight).toFixed(1)'),first=await p.eval(shown);
  console.log('MEASURE',w,JSON.stringify({screens,first,all:await p.eval(rows+'.length')}));
  if(pictures){fs.mkdirSync(pictures,{recursive:true});const height=await p.eval('Math.min(document.documentElement.scrollHeight,12000)');
    const {data}=await p.cdp('Page.captureScreenshot',{format:'jpeg',quality:60,captureBeyondViewport:true,clip:{x:0,y:0,width:w,height,scale:w>600?0.5:0.75}});
    fs.writeFileSync(path.join(pictures,`archive-${w}-${process.env.THEME||'light'}.jpg`),Buffer.from(data,'base64'));await p.close();continue;}
  ok(w+' the archive is cut and ends within four screens',first<90&&screens<=4);
  ok(w+' no cover shows alternative text',await p.eval("[...document.querySelectorAll('.cover img')].every(i=>i.alt==='')&&[...document.querySelectorAll('.cover')].every(c=>c.querySelector(':scope > svg'))"));
  await p.eval("document.querySelector('.more-row button').click()");
  const opened=await p.eval(shown);
  ok(w+' the button shows more and focus moves to the first new note',opened>first&&await p.eval('document.activeElement.matches("[data-note]")'));
  await p.eval("document.querySelector('[data-place=archive]').click()");await wait();
  ok(w+' stays open through a redraw',await p.eval(shown)===opened);
  const search=q=>p.eval(`(()=>{const s=document.querySelector('#search');s.value=${JSON.stringify(q)};s.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await search('number 99');
  ok(w+' search finds a note that was not shown',await p.eval(shown)===1);
  await search('');
  ok(w+' a new search starts at the first part again',await p.eval(shown)===first);
  await p.eval("document.querySelector('.more-row button:last-child').click()");
  ok(w+' show all reaches every note of the place',await p.eval(shown+'===90&&!document.querySelector(".more-row")'));
  await p.eval("document.querySelector('[data-place=saved]').click()");await wait();
  ok(w+' the small saved list is not cut and the entity reads as a quote',await p.eval(shown+'===10&&!document.querySelector(".more-row")&&document.querySelector("#libList").textContent.includes(\'Made-up "quoted" note\')'));
  ok(w+' the saved note keeps its text',await p.eval("__gh.json('content.json').notes.some(n=>n.title.includes('&quot;'))"));
  await p.close();
 }
 console.log(`long-list: ${passed} passed; 0 failed.`);
}finally{await b.close();}
