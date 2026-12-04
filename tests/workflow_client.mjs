// Integration of the real UI controller and real HTTP API using a minimal DOM
// fixture. This exercises actions and exports; it is not a visual browser test.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import vm from 'node:vm';
import {metrics,csvCell,outcome} from '../static/metrics.mjs';
import {operationsInsights,caseSignals,rangeFor} from '../static/operations.mjs';

const base=process.argv[2],project=new URL('../',import.meta.url);
const html=readFileSync(new URL('static/index.html',project),'utf8');
const source=readFileSync(new URL('static/app.js',project),'utf8').replace(/^import .*?;\r?\n/gm,'');
const elements=new Map(),all=[],downloads=[];
class Element{
  constructor(tag,attrs={}){this.tagName=tag;this.attrs=attrs;this.children=[];this.listeners={};this.dataset={};this.style={};this.hidden='hidden'in attrs;this.disabled='disabled'in attrs;this.value=attrs.value??'';this._text='';this.open=false;this.files=[];const classes=new Set((attrs.class??'').split(' ').filter(Boolean));this.classList={add:(...values)=>values.forEach(value=>classes.add(value)),remove:(...values)=>values.forEach(value=>classes.delete(value)),toggle:(value,force)=>{const active=force??!classes.has(value);if(active)classes.add(value);else classes.delete(value);return active;},contains:value=>classes.has(value)};for(const [name,value]of Object.entries(attrs))if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=value;}
  get textContent(){return this._text+this.children.map(child=>typeof child==='string'?child:child.textContent).join('');}
  set textContent(value){this._text=String(value);this.children=[];}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;this._text='';}
  setAttribute(name,value){this.attrs[name]=value;}
  removeAttribute(name){delete this.attrs[name];}
  addEventListener(name,handler){(this.listeners[name]??=[]).push(handler);}
  async dispatch(name){for(const handler of this.listeners[name]??[])await handler({target:this});}
  async click(){assert.equal(this.disabled,false,'Button is disabled');if(this.href?.startsWith('blob:'))downloads.push({name:this.download,url:this.href});await this.dispatch('click');}
  showModal(){this.open=true;}
  close(){this.open=false;}
  closest(){return this._ancestor??=new Element('article');}
  scrollIntoView(){}
}
for(const match of html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)){
  const attrs={};for(const item of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))attrs[item[1]]=item[2]??'';
  const element=new Element(match[1],attrs);all.push(element);if(attrs.id)elements.set(attrs.id,element);
}
for(const match of html.matchAll(/<select\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
  const options=[...match[2].matchAll(/<option\s+value="([^"]+)"([^>]*)>/g)];elements.get(match[1]).value=(options.find(option=>option[2].includes('selected'))??options[0])[1];
}
// Static copy is used to verify the user-visible disclosures too.
for(const id of ['reviewStateNotice','modelTrainingSummary'])elements.get(id).textContent=html.match(new RegExp('id="'+id+'"[^>]*>([^<]+)'))[1];
const document={getElementById:id=>{assert(elements.has(id),'Missing element '+id);return elements.get(id);},createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),querySelectorAll:selector=>all.filter(element=>selector==='[data-tab]'?element.dataset.tab:selector==='[data-view]'?element.dataset.view:false)};
const realFetch=globalThis.fetch;
const fixtureFetch=(url,options)=>realFetch(String(url).startsWith('/')?base+url:url,options);
let context;
class EventSourceFixture{
  constructor(path){this.listeners={};this.controller=new AbortController();this.closed=false;queueMicrotask(()=>this.run(path));}
  addEventListener(name,handler){(this.listeners[name]??=[]).push(handler);}
  close(){this.closed=true;this.controller.abort();}
  async run(path){try{const response=await fixtureFetch(path,{signal:this.controller.signal});assert(response.ok);let buffer='';const reader=response.body.getReader(),decoder=new TextDecoder();while(!this.closed){const chunk=await reader.read();if(chunk.done)break;buffer+=decoder.decode(chunk.value,{stream:true});let end;while((end=buffer.indexOf('\n\n'))>=0&&!this.closed){const block=buffer.slice(0,end);buffer=buffer.slice(end+2);const event=block.match(/^event: (.+)$/m)?.[1],data=block.match(/^data: (.+)$/m)?.[1];for(const handler of this.listeners[event]??[])handler({data});if(context.__creditTest.state.seen.length===120&&!this.closed)await elements.get('pauseButton').click();}}}catch(error){if(!this.closed){this.failure=error;if(this.onerror)this.onerror(error);}}}
}
context=vm.createContext({console,document,window:{addEventListener(){}},fetch:fixtureFetch,FormData,Blob,URL,EventSource:EventSourceFixture,requestAnimationFrame:handler=>queueMicrotask(handler),setTimeout,clearTimeout,metrics,csvCell,outcome,operationsInsights,caseSignals,rangeFor,Intl,Date,Map,Set});
vm.runInContext(source+'\nglobalThis.__creditTest={state};',context,{filename:'app.js'});
const state=context.__creditTest.state;
async function until(predicate,message,ms=45000){const end=Date.now()+ms;while(Date.now()<end){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,25));}throw Error('Timed out: '+message);}
const report={mode:'UI controller + minimal DOM fixture + actual frozen-model HTTP/SSE API',visual_browser_test:false,steps:[]};
await until(()=>state.ready,'boot');
await elements.get('demoButton').click();assert.equal(state.dataset.total,1000);assert.equal(state.seen.length,0);report.steps.push('load original 1000 without inference');
await elements.get('playButton').click();await until(()=>state.seen.length===120&&!state.stream,'stream first 120 rows then pause');await until(()=>state.insights.plan.pending.length>0,'render streamed alerts');report.steps.push('stream 120 actual predictions and pause');
const before=state.insights.plan.pending.length;await elements.get('focusButton').click();assert(elements.get('detailDialog').open);const selected=state.selected.transaction_id;
assert(elements.get('detailContent').textContent.includes('เหตุผลที่อยู่ในคิวตรวจ'));report.steps.push('open first pending transaction and view its reasons');
await elements.get('reviewButton').click();assert(!elements.get('detailDialog').open);assert.equal(state.insights.plan.pending.length,before-1);report.steps.push('mark reviewed and remove from pending queue');
await elements.get('exportRoundButton').click();assert.equal(downloads.length,1);const round=await realFetch(downloads[0].url).then(response=>response.text());assert(round.includes('reviewed_in_this_tab'));assert.equal(round.trim().split(/\r?\n/).length-1,state.insights.plan.round.length);report.steps.push('export current review round to actual CSV blob');
await all.find(element=>element.dataset.tab==='experiments').click();await until(()=>elements.get('testStats').children.length===4,'recorded test results');assert.equal(elements.get('experimentsPage').hidden,false);assert.equal(elements.get('recallValue').textContent,metrics(state.seen).recall===null?'—':(metrics(state.seen).recall*100).toFixed(2)+'%');report.steps.push('open evaluation and compare processed rows with labels');
await all.find(element=>element.dataset.tab==='dashboard').click();await elements.get('showAllButton').click();assert.equal(state.seen.length,1000);assert.equal(state.insights.plan.pending.length,227);
assert.equal(elements.get('tpStat').textContent,'17');assert.equal(elements.get('fpStat').textContent,'211');assert.equal(elements.get('missedValue').textContent,'6');
assert(elements.get('queueScope').textContent.includes('จาก Alert ทั้งหมด 228 รายการ'));
elements.get('amountFilter').value='200to1000';await elements.get('amountFilter').dispatch('change');const filtered=elements.get('queueCount').textContent;
assert(elements.get('queueScope').textContent.startsWith(filtered+' รายการตามตัวกรอง'));
const ranks=elements.get('transactionsBody').children.map(row=>Number(row.children[0].textContent.slice(1)));assert(ranks.some((rank,index)=>rank!==index+1));
report.steps.push('filter queue with visible global ranks and Alert denominator 228');
await elements.get('clearFilters').click();await elements.get('exportButton').click();const exported=await realFetch(downloads.at(-1).url).then(response=>response.text());
assert.equal(exported.trim().split(/\r?\n/).length-1,1000);assert(exported.includes(selected));
const out=new URL('../runtime/rehearsal/',import.meta.url);mkdirSync(out,{recursive:true});writeFileSync(new URL('review_round.csv',out),round,'utf8');writeFileSync(new URL('processed_1000.csv',out),exported,'utf8');
report.steps.push('export all 1000 processed rows including review status');
assert(elements.get('reviewStateNotice').textContent.includes('กรุณาส่งออกผลก่อนรีเฟรชหรือเปลี่ยนชุดข้อมูล'));
assert(elements.get('modelTrainingSummary').textContent.includes('โดยไม่มีป้าย Fraud เป็น Input'));
report.full_demo={rows:1000,alerts:228,pending_after_one_review:227,reviewed_id:selected,tp:17,fp:211,fn:6};report.passed=true;
writeFileSync(new URL('workflow_result.json',out),JSON.stringify(report,null,2),'utf8');console.log(JSON.stringify(report,null,2));
