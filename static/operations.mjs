// Operational insights use only transactions that have arrived, model alerts and
// the employee's review marks. Ground-truth labels never determine the queue.
export const AMOUNT_RANGES = [
  {key:'under50', label:'ต่ำกว่า 50', min:0, max:50},
  {key:'50to200', label:'50 ถึงต่ำกว่า 200', min:50, max:200},
  {key:'200to1000', label:'200 ถึงต่ำกว่า 1,000', min:200, max:1000},
  {key:'1000plus', label:'ตั้งแต่ 1,000', min:1000, max:Infinity},
];

const amount = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) || Number(value)<0 ? null : Number(value);
const sumAmount = rows => rows.reduce((total,row)=>total+(amount(row.amount)??0),0);
const positive = (value,fallback,max,integer=false) => {
  const parsed=Number(value);
  if(!Number.isFinite(parsed)||parsed<=0)return fallback;
  return Math.min(max,integer?Math.max(1,Math.floor(parsed)):parsed);
};

export function rangeFor(value) {
  const parsed=amount(value);
  return parsed===null?null:AMOUNT_RANGES.find(range=>parsed>=range.min&&parsed<range.max)??null;
}

export function medianAmount(rows) {
  const values=rows.map(row=>amount(row.amount)).filter(value=>value!==null).sort((a,b)=>a-b);
  if(!values.length)return null;
  const middle=Math.floor(values.length/2);
  return values.length%2?values[middle]:(values[middle-1]+values[middle])/2;
}

export function rankPending(rows,reviewed=new Set(),strategy='score') {
  const compare={
    score:(a,b)=>b.score-a.score||a.index-b.index,
    amount:(a,b)=>(amount(b.amount)??-1)-(amount(a.amount)??-1)||b.score-a.score||a.index-b.index,
    oldest:(a,b)=>a.index-b.index,
  }[strategy]??((a,b)=>b.score-a.score||a.index-b.index);
  return rows.filter(row=>row.alert&&!reviewed.has(row.index)).sort(compare);
}

export function queuePlan(rows,options={}) {
  const reviewed=options.reviewed??new Set();
  const pending=rankPending(rows,reviewed,options.strategy);
  const batchSize=positive(options.batchSize,20,1000,true);
  const staff=positive(options.staff,2,100,true);
  const minutesPerCase=Math.max(.1,positive(options.minutesPerCase,3,120));
  const round=pending.slice(0,batchSize);
  const pendingAmount=sumAmount(pending),roundAmount=sumAmount(round);
  return {pending,round,batchSize,staff,minutesPerCase,pendingAmount,roundAmount,
    roundAmountShare:pendingAmount>0?roundAmount/pendingAmount:null,
    remaining:pending.length-round.length,
    // Whole cases: even a single case takes the full assumed review time.
    clearMinutes:Math.ceil(pending.length/staff)*minutesPerCase,
    roundMinutes:Math.ceil(round.length/staff)*minutesPerCase,
    reviewed:rows.filter(row=>row.alert&&reviewed.has(row.index)).length,
    amountKnown:pending.filter(row=>amount(row.amount)!==null).length,
  };
}

export function operationalGroups(rows,reviewed=new Set()) {
  const groups=AMOUNT_RANGES.map(range=>({...range,total:0,alerts:0,pending:0,pendingAmount:0}));
  for(const row of rows){
    const range=rangeFor(row.amount);
    if(!range)continue;
    const group=groups.find(item=>item.key===range.key);
    group.total++;
    if(row.alert){
      group.alerts++;
      if(!reviewed.has(row.index)){group.pending++;group.pendingAmount+=amount(row.amount);}
    }
  }
  return groups.map(group=>({...group,alertRate:group.total?group.alerts/group.total:null}));
}

export function arrivalTrend(rows,windowSize=50) {
  const size=positive(windowSize,50,1000,true);
  if(rows.length<size*2)return {ready:false,needed:size*2,received:rows.length,windowSize:size};
  const current=rows.slice(-size),previous=rows.slice(-size*2,-size);
  const currentAlerts=current.filter(row=>row.alert).length;
  const previousAlerts=previous.filter(row=>row.alert).length;
  return {ready:true,windowSize:size,currentAlerts,previousAlerts,
    currentRate:currentAlerts/size,previousRate:previousAlerts/size,
    delta:(currentAlerts-previousAlerts)/size,
    firstRecentIndex:current[0].index,
  };
}

export function alertSeries(rows,windowSize=50,maxGroups=8) {
  const size=positive(windowSize,50,1000,true);
  const last=Math.floor(Math.max(rows.length-1,0)/size);
  const first=Math.max(0,last-maxGroups+1);
  const groups=[];
  for(let group=first;group<=last;group++){
    const slice=rows.slice(group*size,(group+1)*size);
    if(!slice.length)continue;
    const alerts=slice.filter(row=>row.alert).length;
    groups.push({start:group*size+1,end:group*size+slice.length,total:slice.length,alerts,rate:alerts/slice.length,complete:slice.length===size});
  }
  return groups;
}

export function caseSignals(row,threshold,baseline) {
  const ratio=Number.isFinite(threshold)&&threshold>0&&Number.isFinite(row.score)?row.score/threshold:null;
  const value=amount(row.amount);
  return {scoreRatio:ratio,amount:value,
    amountMedianRatio:value!==null&&baseline!==null&&baseline>0?value/baseline:null,
    range:rangeFor(value),
  };
}

export function operationsInsights(rows,options={}) {
  const plan=queuePlan(rows,options);
  const groups=operationalGroups(rows,options.reviewed);
  const concentration=groups.filter(group=>group.pending>0).sort((a,b)=>b.pendingAmount-a.pendingAmount||b.pending-a.pending)[0]??null;
  return {plan,groups,concentration,median:medianAmount(rows),trend:arrivalTrend(rows),series:alertSeries(rows)};
}
