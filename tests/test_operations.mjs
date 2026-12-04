import test from 'node:test';
import assert from 'node:assert/strict';
import {rankPending,queuePlan,operationalGroups,arrivalTrend,alertSeries,medianAmount,rangeFor,caseSignals,operationsInsights} from '../static/operations.mjs';

const rows=[
  {index:0,transaction_id:'A',score:.02,alert:true,amount:100,label:0},
  {index:1,transaction_id:'B',score:.04,alert:true,amount:1000,label:1},
  {index:2,transaction_id:'C',score:.01,alert:true,amount:200,label:0},
  {index:3,transaction_id:'D',score:.001,alert:false,amount:50000,label:1},
];

test('employee queue ranks only unreviewed alerts and supports explicit strategies',()=>{
  assert.deepEqual(rankPending(rows).map(row=>row.transaction_id),['B','A','C']);
  assert.deepEqual(rankPending(rows,new Set([1])).map(row=>row.transaction_id),['A','C']);
  assert.deepEqual(rankPending(rows,new Set(),'amount').map(row=>row.transaction_id),['B','C','A']);
  assert.deepEqual(rankPending(rows,new Set(),'oldest').map(row=>row.transaction_id),['A','B','C']);
});

test('round planning measures pending amount and uses whole cases per employee',()=>{
  const plan=queuePlan(rows,{batchSize:2,staff:2,minutesPerCase:3});
  assert.equal(plan.pendingAmount,1300);assert.equal(plan.roundAmount,1100);
  assert.equal(plan.roundAmountShare,1100/1300);assert.equal(plan.remaining,1);
  assert.equal(plan.clearMinutes,6);assert.equal(plan.roundMinutes,3);
  assert.equal(queuePlan(rows,{reviewed:new Set([0,1]),staff:10,minutesPerCase:3}).clearMinutes,3);
});

test('closing a case removes its amount from pending insights without changing model alerts',()=>{
  const groups=operationalGroups(rows,new Set([1]));
  assert.equal(groups.find(group=>group.key==='1000plus').alerts,1);
  assert.equal(groups.find(group=>group.key==='1000plus').pending,0);
  assert.equal(queuePlan(rows,{reviewed:new Set([1])}).reviewed,1);
  assert.equal(queuePlan(rows,{reviewed:new Set([1])}).pendingAmount,300);
});

test('amount insights respect boundaries and skip unknown values instead of treating them as zero',()=>{
  assert.equal(rangeFor(null),null);assert.equal(rangeFor(''),null);assert.equal(rangeFor(-10),null);
  assert.equal(rangeFor(49.99).key,'under50');assert.equal(rangeFor(50).key,'50to200');
  assert.equal(rangeFor(200).key,'200to1000');assert.equal(rangeFor(1000).key,'1000plus');
  assert.equal(medianAmount([{amount:null},{amount:0},{amount:10}]),5);
  assert.equal(medianAmount([{amount:null}]),null);
  assert.equal(caseSignals({score:.01,amount:50},.01,0).amountMedianRatio,null);
});

test('trend compares two equally sized observed windows and reports percentage-point difference',()=>{
  const data=Array.from({length:100},(_,index)=>({index,alert:index<50?index<5:index<65}));
  assert.equal(arrivalTrend(data.slice(0,99)).ready,false);
  const trend=arrivalTrend(data);
  assert.equal(trend.currentAlerts,15);assert.equal(trend.previousAlerts,5);
  assert.equal(trend.currentRate,.3);assert.equal(trend.previousRate,.1);
  assert.equal(trend.delta,.2);assert.equal(trend.firstRecentIndex,50);
});

test('recent alert chart labels incomplete windows with their actual denominators',()=>{
  const data=Array.from({length:55},(_,index)=>({index,alert:index%2===0}));
  const series=alertSeries(data);
  assert.deepEqual(series.map(group=>group.total),[50,5]);
  assert.deepEqual(series.map(group=>group.alerts),[25,3]);
  assert.equal(series[1].complete,false);assert.equal(series[1].rate,.6);
});

test('ground truth cannot affect the suggested action, ordering, groups, money or trend',()=>{
  const flipped=rows.map(row=>({...row,label:row.label===1?0:1}));
  const left=operationsInsights(rows),right=operationsInsights(flipped);
  assert.deepEqual(left.plan.pending.map(row=>row.transaction_id),right.plan.pending.map(row=>row.transaction_id));
  for(const key of ['pendingAmount','roundAmount','roundAmountShare','clearMinutes','remaining'])assert.equal(left.plan[key],right.plan[key]);
  for(const key of ['groups','concentration','median','trend','series'])assert.deepEqual(left[key],right[key]);
});

test('empty data and invalid planning inputs produce a usable state without invented coverage',()=>{
  const plan=queuePlan([],{batchSize:NaN,staff:0,minutesPerCase:-1});
  assert.equal(plan.batchSize,20);assert.equal(plan.staff,2);assert.equal(plan.minutesPerCase,3);
  assert.equal(plan.clearMinutes,0);assert.equal(plan.roundAmountShare,null);
  assert.equal(queuePlan(rows,{minutesPerCase:.01}).minutesPerCase,.1);
  assert.equal(operationsInsights([]).concentration,null);
  assert.deepEqual(alertSeries([]),[]);
});
