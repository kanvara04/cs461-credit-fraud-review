import {metrics,csvCell,outcome} from './metrics.mjs?v=3.1';
import {operationsInsights,caseSignals,rangeFor} from './operations.mjs?v=3.1';

const $=id=>document.getElementById(id);
const fmt=(value,digits=0)=>new Intl.NumberFormat('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value);
const pct=value=>value===null?'—':fmt(value*100,2)+'%';
const text=(id,value)=>{$(id).textContent=value;};
const node=(tag,content,className)=>{const element=document.createElement(tag);if(content!==undefined)element.textContent=content;if(className)element.className=className;return element;};
const STRATEGIES={score:'คะแนนผิดปกติสูงก่อน',amount:'ยอดเงินสูงก่อน',oldest:'รายการที่เข้ามาก่อน'};
const state={ready:false,loading:false,dataset:null,seen:[],reviewed:new Set(),view:'pending',page:1,stream:null,generation:0,selected:null,threshold:null,insights:null,lastArrival:null};
const PAGE_SIZE=30;
let queuedRender=false;

function minutes(value){
  if(value<60)return fmt(value,value%1?1:0)+' นาที';
  const hours=Math.floor(value/60),rest=value-hours*60;
  return fmt(hours)+' ชม.'+(rest?' '+fmt(rest,rest%1?1:0)+' นาที':'');
}
function options(){return {reviewed:state.reviewed,strategy:$('prioritySelect').value,batchSize:$('batchSizeInput').value,staff:$('staffInput').value,minutesPerCase:$('minutesInput').value};}
function error(message=''){text('error',message);$('error').hidden=!message;}
function busy(value){state.loading=value;controls();}
async function api(url,options={}){
  let response;
  try{response=await fetch(url,{cache:'no-store',...options});}
  catch(exc){state.ready=false;text('healthText','โปรแกรมขาดการเชื่อมต่อ');$('healthPill').classList.add('failed');controls();throw new Error('ติดต่อโปรแกรมไม่ได้ กรุณาเปิด START_WINDOWS.bat ค้างไว้ แล้วรีเฟรชหน้าเว็บ');}
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:'ประมวลผลไม่สำเร็จ กรุณาตรวจไฟล์แล้วลองอีกครั้ง');
  return data;
}
function controls(){
  const loaded=!!state.dataset,complete=loaded&&state.seen.length>=state.dataset.total;
  $('demoButton').disabled=!state.ready||state.loading;$('uploadButton').disabled=!state.ready||state.loading;
  text('demoButton',state.loading?'กำลังโหลด…':'โหลดชุดที่เลือก');
  $('playButton').disabled=!state.ready||!loaded||state.loading||!!state.stream||complete;
  $('pauseButton').disabled=!state.stream;$('resetButton').disabled=!loaded||state.loading;
  $('showAllButton').disabled=!state.ready||!loaded||state.loading||complete;
  $('exportButton').disabled=!state.seen.length;
  const hasPending=!!state.insights?.plan.pending.length;
  for(const id of ['focusButton','roundButton','workloadButton','exportRoundButton'])$(id).disabled=!hasPending;
  const label=state.stream?'กำลังส่งรายการ':complete?'ครบไฟล์แล้ว':!loaded?'รอข้อมูล':state.seen.length?'พักการส่งรายการ':'พร้อมเริ่ม';
  text('replayState',label);$('replayState').classList.toggle('playing',!!state.stream);
}
function pause(){state.generation++;if(state.stream)state.stream.close();state.stream=null;controls();}
function clearFilters(){ $('amountFilter').value='all';$('scopeFilter').value='all';$('searchInput').value='';state.page=1; }
function setView(view,{range='all',recent=false,scroll=false}={}){
  state.view=view;clearFilters();$('amountFilter').value=range;$('scopeFilter').value=recent?'recent':'all';
  document.querySelectorAll('[data-view]').forEach(button=>{const selected=button.dataset.view===view;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected));});
  renderTable();if(scroll)$('queuePanel').scrollIntoView({behavior:'smooth',block:'start'});
}
function resetLocal(){state.seen=[];state.reviewed=new Set();state.page=1;state.selected=null;state.lastArrival=null;state.view='pending';clearFilters();$('detailDialog').close();$('verification').hidden=true;document.querySelectorAll('[data-view]').forEach(button=>button.classList.toggle('selected',button.dataset.view==='pending'));}
async function reset(){
  if(!state.dataset)return;pause();busy(true);error();
  try{await api('/api/datasets/'+encodeURIComponent(state.dataset.id)+'/reset',{method:'POST'});resetLocal();render();}
  catch(exc){error(exc.message);}finally{busy(false);}
}
async function loadDataset(file=null){
  pause();busy(true);error();
  try{
    let dataset;
    if(file){const form=new FormData();form.append('file',file);dataset=await api('/api/datasets',{method:'POST',body:form});}
    else dataset=await api('/api/datasets/demo?kind='+encodeURIComponent($('demoPreset').value),{method:'POST'});
    state.dataset=dataset;resetLocal();text('sourceName',dataset.filename);
    text('sourceHint',fmt(dataset.total)+' รายการ · '+(dataset.has_labels?'มีเฉลยสำหรับหน้า “ผลทดสอบโมเดล”':'ไม่มีเฉลย · ใช้จัดคิวตรวจได้'));
    const counts=dataset.class_counts??{},balanced=counts.fraud>0&&counts.fraud===counts.normal&&counts.unknown===0;
    $('samplingNotice').hidden=false;$('samplingNotice').classList.toggle('balanced',balanced);
    text('samplingNotice',balanced?'ชุดคัดเลือกเพื่อสาธิต 50/50 · Precision และภาระงานขึ้นกับสัดส่วนนี้ ใช้ชุดเดิม 1,000 รายการเป็น Demo หลัก และใช้ผล Test ทั้งชุดประเมินประสิทธิภาพ':'สตรีมจำลองจาก CSV · Insight ครอบคลุมเฉพาะรายการที่ประมวลผลแล้วในไฟล์นี้');
    $('sourcePanel').open=false;render();
  }catch(exc){error(exc.message);}finally{busy(false);$('fileInput').value='';}
}
function showVerification(verification){
  $('verification').hidden=!verification;if(!verification)return;
  $('verification').classList.toggle('failed',!verification.passed);
  text('verification',(verification.passed?'ตรวจสอบผ่าน':'คะแนนไม่ตรงค่าอ้างอิง')+' · คะแนนตรง '+fmt(verification.score_matches)+'/'+fmt(verification.rows)+' · ผลส่งตรวจตรง '+fmt(verification.flag_matches)+'/'+fmt(verification.rows));
}
function play(){
  if(!state.ready||!state.dataset||state.stream||state.seen.length>=state.dataset.total)return;
  error();const generation=++state.generation;
  const source=new EventSource('/api/datasets/'+encodeURIComponent(state.dataset.id)+'/stream?offset='+state.seen.length+'&interval_ms='+$('speedSelect').value);
  state.stream=source;controls();
  source.addEventListener('transaction',event=>{
    if(generation!==state.generation)return;const row=JSON.parse(event.data);
    if(row.index<state.seen.length)return;
    if(row.index!==state.seen.length){pause();error('ลำดับรายการขาดช่วง กดเริ่มส่งรายการเพื่อเชื่อมต่ออีกครั้ง');return;}
    state.seen.push(row);state.lastArrival=new Date();scheduleRender();
  });
  source.addEventListener('done',event=>{if(generation===state.generation){showVerification(JSON.parse(event.data).verification);pause();render();}});
  source.addEventListener('inference_error',event=>{if(generation===state.generation){pause();error(JSON.parse(event.data).message);}});
  source.onerror=()=>{if(generation===state.generation){pause();error('การส่งรายการหยุดลง กดเริ่มส่งรายการเพื่อเล่นต่อจากรายการเดิมได้');}};
}
async function showAll(){
  if(!state.dataset)return;pause();busy(true);error();
  try{const data=await api('/api/datasets/'+encodeURIComponent(state.dataset.id)+'/rows');state.seen=data.rows;state.lastArrival=new Date();state.page=1;showVerification(data.verification);render();}
  catch(exc){error(exc.message);}finally{busy(false);}
}
function scheduleRender(){if(queuedRender)return;queuedRender=true;requestAnimationFrame(()=>{queuedRender=false;render();});}

function render(){
  state.insights=operationsInsights(state.seen,options());
  const {plan}=state.insights,summary=metrics(state.seen);
  text('pendingValue',fmt(plan.pending.length));text('amountStat',fmt(plan.pendingAmount,2));
  text('alertsFoot','ส่งตรวจทั้งหมด '+fmt(summary.alerts)+' · ตรวจแล้ว '+fmt(plan.reviewed));
  text('roundCountStat',fmt(plan.round.length));text('roundFoot','รับสูงสุด '+fmt(plan.batchSize)+' รายการต่อรอบ');
  text('estimateStat',state.seen.length?minutes(plan.clearMinutes):'—');
  text('estimateFoot',fmt(plan.staff)+' คน · '+fmt(plan.minutesPerCase,plan.minutesPerCase%1?1:0)+' นาทีต่อรายการ (สมมติฐาน)');
  text('scopeText','เข้ามาแล้ว '+fmt(summary.total)+' รายการ · ส่งตรวจ '+fmt(summary.alerts)+' รายการ');
  text('lastUpdate',state.lastArrival?'ข้อมูลล่าสุด '+state.lastArrival.toLocaleTimeString('th-TH'):'Insight คำนวณจากรายการที่เข้ามาแล้ว');
  const progress=state.dataset?summary.total/state.dataset.total*100:0;
  text('progressCount',fmt(summary.total)+' / '+fmt(state.dataset?.total??0));text('progressPercent',fmt(progress)+'%');$('progressBar').style.width=progress+'%';
  const last=state.seen.at(-1);text('latencyValue',last&&Number.isFinite(last.processing_ms)?fmt(last.processing_ms,1)+' ms'+(last.batch_size>1?' / '+fmt(last.batch_size)+' รายการ':' / รายการ'):'—');
  renderInsights();renderTable();renderPatterns();renderEvaluation(summary);controls();
}
function reasonFor(row){
  const signal=caseSignals(row,state.threshold,state.insights.median);
  const parts=[];
  if(signal.scoreRatio!==null)parts.push('คะแนนเป็น '+fmt(signal.scoreRatio,2)+' เท่าของเกณฑ์ส่งตรวจ');
  if(signal.amountMedianRatio!==null&&signal.amountMedianRatio>1)parts.push('ยอดเงินเป็น '+fmt(signal.amountMedianRatio,1)+' เท่าของค่ากลางรายการที่เข้ามา');
  return parts.join(' · ')||'ดูรายละเอียดเพื่อประกอบการตรวจ';
}
function renderInsights(){
  const {plan,concentration,trend,median}=state.insights,first=plan.pending[0],strategy=$('prioritySelect').value;
  text('priorityLabel',STRATEGIES[strategy]);
  if(first){
    text('focusTitle','เริ่มที่รายการ '+first.transaction_id);
    text('focusReason',reasonFor(first));
    text('focusContext','อันดับแรกตาม “'+STRATEGIES[strategy]+'” · ยอดเงิน '+(first.amount===null?'ไม่ระบุ':fmt(first.amount,2))+(median!==null?' · ค่ากลางของข้อมูลที่เข้ามา '+fmt(median,2):''));
  }else{
    text('focusTitle',state.seen.length?'ยังไม่มีงานค้างในคิวส่งตรวจ':'รอรายการที่ควรตรวจสอบ');
    text('focusReason',state.seen.length?'เมื่อมีรายการเข้าเกณฑ์ส่งตรวจใหม่ คิวและ Insight จะอัปเดตอีกครั้ง':'เมื่อเริ่มส่งรายการ ระบบจะแสดงงานที่ควรตรวจเป็นลำดับแรกพร้อมข้อมูลประกอบ');
    text('focusContext','');
  }
  const top=$('topCases');top.replaceChildren();$('topCasesEmpty').hidden=!!first;
  for(const [index,row] of plan.pending.slice(0,5).entries()){
    const li=node('li'),button=node('button',undefined,'case-shortcut');
    button.append(node('span',String(index+1),'rank-mark'),node('span',row.transaction_id,'shortcut-id'));
    const money=node('span',row.amount===null?'ไม่ระบุยอด':fmt(row.amount,2),'shortcut-money');
    const ratio=caseSignals(row,state.threshold,median).scoreRatio;money.append(node('small',ratio===null?'เข้าเกณฑ์ส่งตรวจ':fmt(ratio,2)+' เท่าของเกณฑ์'));
    button.append(money);button.addEventListener('click',()=>openDetail(row));li.append(button);top.append(li);
  }
  $('concentrationButton').disabled=!concentration;
  if(concentration){
    const share=plan.pendingAmount?concentration.pendingAmount/plan.pendingAmount:null;
    text('concentrationTitle',share!==null?fmt(share*100,1)+'% ของเงินค้าง อยู่ในยอด'+concentration.label:'กลุ่มยอด'+concentration.label+' มีงานค้างมากที่สุด');
    text('concentrationDetail','ค้าง '+fmt(concentration.pending)+' รายการ รวม '+fmt(concentration.pendingAmount,2)+' จากยอดค้างทั้งหมด '+fmt(plan.pendingAmount,2)+' · เปิดตรวจกลุ่มนี้เป็นชุดได้');
  }else{text('concentrationTitle','ยังไม่มียอดเงินค้างตรวจ');text('concentrationDetail','เมื่อมีรายการน่าสงสัยที่ระบุยอดเงิน จะแสดงกลุ่มที่รวมยอดเงินค้างไว้มากที่สุด');}
  const trendCard=$('trendTitle').closest('article');trendCard.classList.toggle('warm',trend.ready&&trend.delta>0);
  $('trendButton').disabled=!trend.ready||trend.currentAlerts===0;
  if(trend.ready){
    text('trendTitle',trend.delta===0?'อัตราส่งตรวจคงเดิม '+fmt(trend.currentRate*100,1)+'%':(trend.delta>0?'อัตราส่งตรวจเพิ่ม ':'อัตราส่งตรวจลด ')+fmt(Math.abs(trend.delta)*100,1)+' จุดเปอร์เซ็นต์');
    text('trendDetail','50 รายการล่าสุด ส่งตรวจ '+fmt(trend.currentAlerts)+' รายการ ('+fmt(trend.currentRate*100,1)+'%) เทียบ 50 ก่อนหน้า '+fmt(trend.previousAlerts)+' รายการ ('+fmt(trend.previousRate*100,1)+'%)'+(trend.delta>0?' · ควรติดตามงานที่เข้ามาเพิ่ม': ''));
  }else if(state.dataset&&state.dataset.total<100){text('trendTitle','ไฟล์นี้ยังไม่พอเทียบสองช่วง');text('trendDetail','ไฟล์นี้มี '+fmt(state.dataset.total)+' รายการ ต้องมีอย่างน้อย 100 รายการเพื่อเทียบ 50 ล่าสุดกับ 50 ก่อนหน้า');}
  else{text('trendTitle','รออีก '+fmt(Math.max(0,100-state.seen.length))+' รายการเพื่อเทียบแนวโน้ม');text('trendDetail','ใช้ 50 รายการล่าสุดเทียบ 50 ก่อนหน้า เพื่อให้จำนวนรายการที่เปรียบเทียบเท่ากัน');}
  text('workloadTitle',plan.pending.length?'หลังรอบนี้ยังเหลือ '+fmt(plan.remaining)+' รายการ':'ยังไม่มีงานค้างตรวจ');
  text('workloadDetail',plan.pending.length?'รอบนี้ '+fmt(plan.round.length)+' รายการ ใช้เวลาประมาณ '+minutes(plan.roundMinutes)+' เมื่อมี '+fmt(plan.staff)+' คนตรวจพร้อมกัน · จัดรอบถัดไปสำหรับงานที่เหลือ':'กำหนดจำนวนงานต่อรอบและจำนวนพนักงานไว้ล่วงหน้าได้ เวลาที่แสดงคำนวณจากสมมติฐานนี้');
  text('roundCoverage',plan.round.length?'รอบนี้ครอบคลุม '+(plan.roundAmountShare===null?'ยอดเงินที่ทราบ':fmt(plan.roundAmountShare*100,1)+'% ของยอดเงินค้าง')+' ('+fmt(plan.roundAmount,2)+') · เรียง'+STRATEGIES[strategy]:'เวลาตรวจเป็นค่าประมาณ สมมติว่าพนักงานทุกคนเริ่มพร้อมกันและใช้เวลาเท่ากันต่อรายการ');
}
function filteredRows(){
  const {plan}=state.insights;
  let rows=state.view==='pending'?plan.pending:state.view==='round'?plan.round:state.seen.filter(row=>state.view==='alerts'?row.alert:state.view==='reviewed'?state.reviewed.has(row.index):true);
  const range=$('amountFilter').value,recent=$('scopeFilter').value==='recent',search=$('searchInput').value.trim().toLowerCase();
  rows=rows.filter(row=>(range==='all'||rangeFor(row.amount)?.key===range)&&(!recent||row.index>=Math.max(0,state.seen.length-50))&&(!search||String(row.transaction_id).toLowerCase().includes(search)));
  if(state.view==='pending'||state.view==='round')return rows;
  const strategy=$('prioritySelect').value;
  return [...rows].sort(state.view==='all'?(a,b)=>b.index-a.index:strategy==='oldest'?(a,b)=>a.index-b.index:strategy==='amount'?(a,b)=>(b.amount??-1)-(a.amount??-1)||b.score-a.score:(a,b)=>b.score-a.score||a.index-b.index);
}
function toggleReviewed(row){if(state.reviewed.has(row.index))state.reviewed.delete(row.index);else state.reviewed.add(row.index);render();}
function renderTable(){
  if(!state.insights)return;
  const rows=filteredRows(),pages=Math.max(1,Math.ceil(rows.length/PAGE_SIZE));state.page=Math.min(state.page,pages);const start=(state.page-1)*PAGE_SIZE;
  const ranks=new Map(state.insights.plan.pending.map((row,index)=>[row.index,index+1])),body=$('transactionsBody');body.replaceChildren();
  for(const row of rows.slice(start,start+PAGE_SIZE)){
    const tr=node('tr');tr.append(node('td',ranks.has(row.index)?'#'+fmt(ranks.get(row.index)):'—','rank-cell'),node('td',row.transaction_id,'id-cell'),node('td',row.amount===null?'—':fmt(row.amount,2),'numeric'));
    const signal=node('td',undefined,'numeric signal-number'),ratio=caseSignals(row,state.threshold,state.insights.median).scoreRatio;
    signal.append(node('span',ratio===null?'—':fmt(ratio,2)+'×'),node('small','MSE '+row.score.toFixed(6)));tr.append(signal);
    tr.append(node('td',row.alert?reasonFor(row):'คะแนนยังไม่ถึงเกณฑ์ส่งตรวจ','reason-cell'));
    const checked=state.reviewed.has(row.index),status=node('td');
    if(row.alert||checked){const button=node('button',checked?'ตรวจแล้ว':'รอตรวจ','review-status'+(checked?' checked':''));button.addEventListener('click',()=>toggleReviewed(row));status.append(button);}
    else status.append(node('span','ไม่เข้าคิว','tag'));
    const action=node('td'),button=node('button','เปิดตรวจ','detail-button');button.addEventListener('click',()=>openDetail(row));action.append(button);tr.append(status,action);body.append(tr);
  }
  const hints={pending:'เฉพาะงานที่ยังไม่ตรวจ · ',round:'งานตามจำนวนที่วางแผนในรอบนี้ · ',alerts:'รวมทั้งที่ตรวจแล้วและยังรอตรวจ · ',reviewed:'รายการที่พนักงานทำเครื่องหมายตรวจแล้ว · ',all:'รายการที่เข้ามาแล้ว เรียงล่าสุดก่อน'};
  text('queueCount',fmt(rows.length));
  const totalAlerts=state.seen.filter(row=>row.alert).length;
  text('queueScope',fmt(rows.length)+' รายการตามตัวกรอง จาก '+(state.view==='all'?'ธุรกรรมที่ประมวลผลแล้ว '+fmt(state.seen.length):'Alert ทั้งหมด '+fmt(totalAlerts))+' รายการ');
  text('queueHint',hints[state.view]+(state.view==='all'?'':STRATEGIES[$('prioritySelect').value]+' · อันดับนับจากคิวรอตรวจทั้งหมดก่อนใช้ตัวกรอง'));
  $('emptyState').hidden=rows.length>0;text('emptyTitle',!state.seen.length?'รอรายการเข้ามา':state.insights.plan.pending.length?'ไม่มีรายการตรงกับตัวกรองนี้':'ยังไม่มีงานค้างในคิวนี้');
  text('emptyDescription',!state.seen.length?'เลือกไฟล์แล้วกดเริ่มส่งรายการ':'เปลี่ยนสถานะงานหรือล้างตัวกรองเพื่อดูรายการอื่น');
  text('paginationLabel',rows.length?'แสดง '+fmt(start+1)+'–'+fmt(Math.min(start+PAGE_SIZE,rows.length))+' จาก '+fmt(rows.length)+' รายการ':'ยังไม่มีรายการ');
  text('pageNumber',fmt(state.page));$('previousPage').disabled=state.page<=1;$('nextPage').disabled=state.page>=pages;
}
function svgNode(svg,tag,attrs,content){const element=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attrs))element.setAttribute(key,String(value));if(content!==undefined)element.textContent=content;svg.append(element);return element;}
function renderPatterns(){
  const container=$('amountBuckets');container.replaceChildren();
  for(const group of state.insights.groups){
    const button=node('button',undefined,'amount-bucket');button.disabled=group.pending===0;
    const heading=node('div',undefined,'bucket-heading');heading.append(node('span','ยอด'+group.label),node('strong',group.alertRate===null?'—':fmt(group.alertRate*100,1)+'%'));
    const track=node('div',undefined,'bucket-track'),fill=node('div');fill.style.width=(group.alertRate===null?0:group.alertRate*100)+'%';track.append(fill);
    button.append(heading,track,node('small','ส่งตรวจ '+fmt(group.alerts)+' / ทั้งหมด '+fmt(group.total)+' · ยังรอตรวจ '+fmt(group.pending)));
    button.addEventListener('click',()=>setView('pending',{range:group.key,scroll:true}));container.append(button);
  }
  const svg=$('arrivalChart');svg.replaceChildren();const series=state.insights.series;
  text('trendChartHint','กราฟอัปเดตเมื่อรายการใหม่เข้ามา');
  if(!series.length){svgNode(svg,'text',{x:250,y:95,'text-anchor':'middle',class:'chart-empty'},'กราฟจะแสดงเมื่อรายการเข้ามา');return;}
  for(const value of [0,.5,1]){const y=148-value*120;svgNode(svg,'line',{x1:39,x2:492,y1:y,y2:y,stroke:'#e7eef2'});svgNode(svg,'text',{x:31,y:y+4,'text-anchor':'end',fill:'#7895a4','font-size':12},fmt(value*100)+'%');}
  const step=448/series.length,width=Math.min(40,step*.58);
  series.forEach((group,index)=>{
    const x=43+index*step+(step-width)/2,height=group.rate*120;
    const bar=svgNode(svg,'rect',{x,y:148-height,width,height:Math.max(height,1),rx:3,fill:group.complete?'#5e9ea3':'#a1c8ca'});
    svgNode(bar,'title',{},group.start+'–'+group.end+': ส่งตรวจ '+group.alerts+'/'+group.total+' ('+fmt(group.rate*100,1)+'%)');
    svgNode(svg,'text',{x:x+width/2,y:Math.max(16,140-height),'text-anchor':'middle',fill:'#3c7181','font-size':12},fmt(group.rate*100,0)+'%');
    svgNode(svg,'text',{x:x+width/2,y:170,'text-anchor':'middle',fill:'#7893a1','font-size':11},String(group.end));
  });
  text('trendChartHint','แกนนอน: ลำดับรายการสุดท้ายของกลุ่ม · กลุ่มล่าสุด '+fmt(series.at(-1).total)+' รายการ'+(!series.at(-1).complete?' (ยังไม่ครบ 50)':''));
}
function renderEvaluation(summary){
  const hasLabels=!!state.dataset?.has_labels;$('evaluationPanel').hidden=!hasLabels;$('liveEvaluationNote').hidden=hasLabels;
  text('evaluationHint',state.dataset?state.dataset.filename+' · เทียบเฉพาะ '+fmt(summary.labelled)+' รายการที่ประมวลผลแล้วและมีเฉลย':'รอเลือกไฟล์และประมวลผลรายการ');
  text('liveEvaluationNote',state.dataset?'ไฟล์นี้ไม่มีเฉลย isFraud จึงยังวัดการจับถูกหรือแจ้งผิดไม่ได้':'โหลดไฟล์ที่มี isFraud เพื่อเทียบผลกับเฉลยในชุดข้อมูล');
  text('tpStat',hasLabels?fmt(summary.tp):'—');text('fpStat',hasLabels?fmt(summary.fp):'—');text('missedValue',hasLabels?fmt(summary.fn):'—');
  text('recallValue',pct(summary.recall));text('precisionValue',pct(summary.precision));text('fprValue',pct(summary.fpr));
  text('liveEvaluationSummary','Fraud ที่จับได้มียอดรวม '+fmt(summary.detectedAmount,2)+' · Fraud ที่พลาดมียอดรวม '+fmt(summary.missedAmount,2)+' · ยอดเหล่านี้เป็นมูลค่าธุรกรรมในชุดข้อมูล ไม่ใช่เงินที่ป้องกันความเสียหายได้จริง');
  const body=$('liveOutcomesBody');body.replaceChildren();
  const cases=state.seen.filter(row=>['fp','fn'].includes(outcome(row))).sort((a,b)=>(b.amount??0)-(a.amount??0)).slice(0,20);
  for(const row of cases){const tr=node('tr');tr.append(node('td',row.transaction_id),node('td',row.amount===null?'—':fmt(row.amount,2),'numeric'),node('td',row.alert?'ส่งตรวจ':'ไม่เข้าคิว'),node('td',row.label===1?'Fraud':'ปกติ'));const result=node('td');result.append(node('span',outcome(row)==='fn'?'พลาด Fraud':'แจ้งปกติผิด','tag '+outcome(row)));tr.append(result);body.append(tr);}
  const svg=$('scoreChart');svg.replaceChildren();const rows=state.seen.slice(-40);
  if(!rows.length||!state.threshold){svgNode(svg,'text',{x:250,y:75,'text-anchor':'middle',class:'chart-empty'},'รอคะแนนจากรายการที่ประมวลผล');return;}
  const max=Math.max(state.threshold*1.3,...rows.map(row=>row.score)),x=i=>12+i/Math.max(rows.length-1,1)*475,y=value=>128-value/max*107;
  svgNode(svg,'line',{x1:8,x2:493,y1:y(state.threshold),y2:y(state.threshold),stroke:'#be8f3a','stroke-dasharray':'4 4'});
  svgNode(svg,'polyline',{points:rows.map((row,index)=>x(index)+','+y(row.score)).join(' '),fill:'none',stroke:'#448b91','stroke-width':1.8});
  rows.forEach((row,index)=>svgNode(svg,'circle',{cx:x(index),cy:y(row.score),r:row.alert?3:1.5,fill:row.alert?'#b98833':'#68a6ab'}));
}
function openDetail(row){
  state.selected=row;text('detailId','รายการ '+row.transaction_id);const content=$('detailContent');content.replaceChildren();
  const signal=caseSignals(row,state.threshold,state.insights.median),rank=state.insights.plan.pending.findIndex(item=>item.index===row.index),stats=node('div',undefined,'detail-stats');
  for(const [label,value] of [['ยอดเงิน',row.amount===null?'ไม่ระบุ':fmt(row.amount,2)],['คะแนนเทียบเกณฑ์',signal.scoreRatio===null?'—':fmt(signal.scoreRatio,2)+' เท่า'],['อันดับในคิวรอตรวจ',rank<0?'—':'#'+fmt(rank+1)],['สถานะงาน',state.reviewed.has(row.index)?'ตรวจแล้ว':row.alert?'รอตรวจ':'ไม่เข้าคิว']]){const box=node('div');box.append(node('span',label),node('strong',value));stats.append(box);}content.append(stats);
  const callout=node('div',undefined,'detail-callout');callout.append(node('h3',row.alert?'เหตุผลที่อยู่ในคิวตรวจ':'ผลคัดกรองรายการนี้'),node('p',row.alert?reasonFor(row):'คะแนนของรายการนี้ยังต่ำกว่าเกณฑ์ส่งตรวจ การตรวจยืนยันเพิ่มเติมขึ้นกับแนวทางของหน่วยงาน'));content.append(callout);
  content.append(node('h3','สิ่งที่พนักงานควรตรวจต่อ'));
  const checklist=node('ul',undefined,'detail-checklist');for(const line of ['เปิดรายละเอียดธุรกรรมในระบบต้นทางและตรวจข้อมูลประกอบ','ตรวจยืนยันตามขั้นตอนของหน่วยงานก่อนตัดสินใจเกี่ยวกับลูกค้า','ทำเครื่องหมายเมื่อเสร็จ เพื่อให้คิวและเวลางานค้างอัปเดต'])checklist.append(node('li',line));content.append(checklist);
  const technical=node('details',undefined,'detail-technical');technical.append(node('summary','ดูคะแนนและช่องข้อมูลที่โมเดลสร้างกลับได้ต่างจากต้นฉบับ'));
  technical.append(node('p','MSE '+row.score.toFixed(8)+' · เกณฑ์ส่งตรวจ '+state.threshold.toFixed(8),'detail-note'));
  const max=Math.max(...(row.deviations??[]).map(item=>item.error),1e-12);
  for(const deviation of row.deviations??[]){const line=node('div',undefined,'deviation-row'),bar=node('div',undefined,'deviation-bar'),fill=node('div');fill.style.width=deviation.error/max*100+'%';bar.append(fill);line.append(node('span',deviation.feature),bar,node('small',deviation.error.toFixed(6)));technical.append(line);}
  technical.append(node('p','ช่อง C, D และ V หลายช่องปกปิดความหมายในชุดข้อมูล ความคลาดเคลื่อนเหล่านี้ใช้ประกอบการอ่านคะแนน และยังไม่ยืนยันพฤติกรรมฉ้อโกง','detail-note'));content.append(technical);
  content.append(node('p','คะแนนเทียบเกณฑ์คือ MSE ÷ เกณฑ์ส่งตรวจ ไม่ใช่เปอร์เซ็นต์โอกาสเป็น Fraud · เครื่องหมายตรวจแล้วเป็นสถานะงานของพนักงาน','detail-note'));
  $('reviewButton').disabled=!row.alert&&!state.reviewed.has(row.index);text('reviewButton',state.reviewed.has(row.index)?'นำรายการนี้กลับเข้าคิวรอตรวจ':'ทำเครื่องหมายว่าตรวจแล้ว');$('detailDialog').showModal();
}
function exportRows(roundOnly=false){
  const rows=roundOnly?state.insights.plan.round:state.seen,ranks=new Map(state.insights.plan.pending.map((row,index)=>[row.index,index+1]));
  const header=['TransactionID','TransactionAmt','score_mse','threshold','score_to_threshold','alert','pending_rank','queue_strategy','reviewed_in_this_tab','review_context','processing_ms'];
  const data=rows.map(row=>[row.transaction_id,row.amount,row.score,state.threshold,caseSignals(row,state.threshold,state.insights.median).scoreRatio,row.alert?1:0,ranks.get(row.index)??'',$('prioritySelect').value,state.reviewed.has(row.index)?1:0,reasonFor(row),row.processing_ms]);
  const csv='\ufeff'+[header,...data].map(row=>row.map(csvCell).join(',')).join('\r\n'),url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=node('a');
  link.href=url;link.download=(roundOnly?'review_round_':'processed_transactions_')+rows.length+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function loadExperiments(){
  try{
    const data=await api('/api/experiments'),test=data.test[0];
    const cards=[['Recall',fmt(Number(test.recall_pct),2)+'%','พบ Fraud จริงได้มากแค่ไหน'],['Precision',fmt(Number(test.precision_pct),2)+'%','สัดส่วน Fraud ในรายการส่งตรวจ'],['False Positive Rate',fmt(Number(test.fpr_pct),2)+'%','สัดส่วนปกติที่ถูกแจ้งผิด'],['แจ้งเตือน / 1,000',fmt(Number(test.alerts_per_1000),1),'ภาระงานจาก Test ทั้งชุด']];
    $('testStats').replaceChildren();for(const [label,value,foot] of cards){const card=node('article',undefined,'stat-card');card.append(node('p',label),node('strong',value),node('small',foot));$('testStats').append(card);}
    text('testDescription',fmt(Number(test.transactions))+' รายการ · Fraud จริง '+fmt(Number(test.actual_fraud))+' รายการ · Threshold เดิมจาก Validation');
    const counts=[['จับ Fraud ได้ (TP)',test.fraud_caught],['แจ้งปกติผิด (FP)',test.false_alerts],['พลาด Fraud (FN)',test.fraud_missed],['ปกติไม่ถูกแจ้ง (TN)',Number(test.transactions)-Number(test.actual_fraud)-Number(test.false_alerts)]];
    $('testConfusion').replaceChildren();for(const [label,value] of counts){const box=node('div');box.append(node('span',label),node('strong',fmt(Number(value))));$('testConfusion').append(box);}
    $('validationBody').replaceChildren();for(const result of data.validation){const tr=node('tr'),method=result.method==='AE_Normal'?'AE_Normal':'AE-SAD λ'+result.method.split('lambda')[1];for(const [index,value] of [method,result.seed,fmt(Number(result.recall_pct),2)+'%',fmt(Number(result.precision_pct),2)+'%',fmt(Number(result.alerts_per_1000),1),fmt(Number(result.average_precision),4)].entries())tr.append(node('td',value,index>=2?'numeric':''));$('validationBody').append(tr);}
  }catch(exc){error(exc.message);}
}

for(const button of document.querySelectorAll('[data-tab]'))button.addEventListener('click',()=>{const experiments=button.dataset.tab==='experiments';$('dashboardPage').hidden=experiments;$('experimentsPage').hidden=!experiments;document.querySelectorAll('[data-tab]').forEach(item=>{const selected=item.dataset.tab===button.dataset.tab;item.classList.toggle('active',selected);if(selected)item.setAttribute('aria-current','page');else item.removeAttribute('aria-current');});text('pageLabel',experiments?'ผลทดสอบโมเดล':'โต๊ะตรวจสอบ');if(experiments)loadExperiments();});
for(const button of document.querySelectorAll('[data-view]'))button.addEventListener('click',()=>setView(button.dataset.view,{range:$('amountFilter').value,recent:$('scopeFilter').value==='recent'}));
$('demoButton').addEventListener('click',()=>loadDataset());$('demoPreset').addEventListener('change',()=>{$('downloadDemoLink').href='/api/demo.csv?kind='+encodeURIComponent($('demoPreset').value);});
$('uploadButton').addEventListener('click',()=>$('fileInput').click());$('fileInput').addEventListener('change',()=>{if($('fileInput').files[0])loadDataset($('fileInput').files[0]);});
$('playButton').addEventListener('click',play);$('pauseButton').addEventListener('click',pause);$('resetButton').addEventListener('click',reset);$('showAllButton').addEventListener('click',showAll);
$('speedSelect').addEventListener('change',()=>{if(state.stream){pause();play();}});
for(const id of ['batchSizeInput','staffInput','minutesInput'])$(id).addEventListener('input',()=>{state.page=1;render();});
for(const [id,key] of [['batchSizeInput','batchSize'],['staffInput','staff'],['minutesInput','minutesPerCase']])$(id).addEventListener('change',()=>{$(id).value=state.insights.plan[key];render();});
$('prioritySelect').addEventListener('change',()=>{state.page=1;render();});
for(const id of ['amountFilter','scopeFilter'])$(id).addEventListener('change',()=>{state.page=1;renderTable();});
$('searchInput').addEventListener('input',()=>{state.page=1;renderTable();});$('clearFilters').addEventListener('click',()=>{clearFilters();renderTable();});
$('focusButton').addEventListener('click',()=>{const first=state.insights.plan.pending[0];if(first)openDetail(first);});
for(const id of ['roundButton','workloadButton'])$(id).addEventListener('click',()=>setView('round',{scroll:true}));
$('concentrationButton').addEventListener('click',()=>{const group=state.insights.concentration;if(group)setView('pending',{range:group.key,scroll:true});});
$('trendButton').addEventListener('click',()=>setView('alerts',{recent:true,scroll:true}));
$('previousPage').addEventListener('click',()=>{state.page--;renderTable();});$('nextPage').addEventListener('click',()=>{state.page++;renderTable();});
$('exportButton').addEventListener('click',()=>exportRows());$('exportRoundButton').addEventListener('click',()=>exportRows(true));
$('closeDialog').addEventListener('click',()=>$('detailDialog').close());$('detailDialog').addEventListener('click',event=>{if(event.target===$('detailDialog'))$('detailDialog').close();});
$('reviewButton').addEventListener('click',()=>{if(!state.selected)return;const row=state.selected;$('detailDialog').close();toggleReviewed(row);});window.addEventListener('beforeunload',pause);
async function boot(){
  render();
  try{
    const health=await api('/api/health');state.ready=health.ready;state.threshold=health.threshold;
    if(health.inference_mode!=='on_arrival'){state.ready=false;error('ตัวโปรแกรมที่เปิดอยู่เป็นรุ่นก่อน กรุณาปิดหน้าต่างดำ เปิด START_WINDOWS.bat ใหม่ แล้วกด Ctrl+F5 ที่หน้าเว็บ');}
    text('healthText',state.ready?'โมเดลพร้อมใช้งาน':'โมเดลยังไม่พร้อม');$('healthPill').classList.toggle('failed',!state.ready);
    if(state.ready){text('thresholdLabel',Number(health.threshold).toFixed(8));$('thresholdLabel').title=String(health.threshold);render();}
    else if(health.error)error('โหลดโมเดลไม่สำเร็จ กรุณาดูข้อความในหน้าต่างโปรแกรม');
  }catch(exc){text('healthText','เชื่อมต่อไม่ได้');$('healthPill').classList.add('failed');error(exc.message);}
  controls();
}
boot();
