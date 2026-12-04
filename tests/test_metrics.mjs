import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {metrics, csvCell, outcome, amountBuckets} from '../static/metrics.mjs';

test('precision, recall and FPR use their own denominators',()=>{
  const result=metrics([{alert:true,label:1,amount:20},{alert:true,label:0,amount:10},{alert:false,label:1,amount:5},{alert:false,label:0,amount:99}]);
  assert.equal(result.tp,1);assert.equal(result.fp,1);assert.equal(result.fn,1);assert.equal(result.tn,1);
  assert.equal(result.recall,.5);assert.equal(result.precision,.5);assert.equal(result.fpr,.5);
  assert.equal(result.alertRate,500);assert.equal(result.amount,30);
});

test('transactions without labels still count as workload but not evaluation',()=>{
  const result=metrics([{alert:true,label:null,amount:7},{alert:false,label:null,amount:9}]);
  assert.equal(result.total,2);assert.equal(result.alerts,1);assert.equal(result.amount,7);
  assert.equal(result.labelled,0);assert.equal(result.recall,null);assert.equal(result.precision,null);assert.equal(result.fpr,null);
});

test('empty and no-positive prefixes have undefined recall instead of a perfect score',()=>{
  assert.equal(metrics([]).alertRate,null);
  assert.equal(metrics([{alert:false,label:0,amount:0}]).recall,null);
  assert.equal(metrics([{alert:false,label:0,amount:0}]).precision,null);
});

test('mixed labels are evaluated only on the labelled subset',()=>{
  const result=metrics([{alert:true,label:1,amount:1},{alert:true,label:null,amount:5},{alert:false,label:0,amount:2}]);
  assert.equal(result.labelled,2);assert.equal(result.precision,1);assert.equal(result.recall,1);assert.equal(result.fpr,0);assert.equal(result.alerts,2);
});

test('CSV escapes quotes and keeps a transaction ID from becoming an Excel formula',()=>{
  assert.equal(csvCell('a"b'),'"a""b"');
  assert.equal(csvCell('=1+1'),'"\'=1+1"');
  assert.equal(csvCell(null),'""');
});

test('stored 1,000-row reference data gives the independently counted workload metrics',()=>{
  const content=readFileSync(new URL('../assets/demo_transactions.csv',import.meta.url),'utf8').replace(/^\uFEFF/,'').trim();
  const lines=content.split(/\r?\n/);const header=lines.shift().split(',');
  const threshold=JSON.parse(readFileSync(new URL('../assets/deployment_config.json',import.meta.url),'utf8')).threshold;
  const labelIndex=header.indexOf('isFraud'),scoreIndex=header.indexOf('expected_score_mse'),amountIndex=header.indexOf('TransactionAmt');
  const rows=lines.map(line=>{const cells=line.split(',');return {label:Number(cells[labelIndex]),alert:Number(cells[scoreIndex])>=threshold,amount:Number(cells[amountIndex])};});
  const result=metrics(rows);
  assert.equal(result.total,1000);assert.equal(result.tp,17);assert.equal(result.fp,211);assert.equal(result.tn,766);assert.equal(result.fn,6);
  assert.equal(result.alertRate,228);assert.equal(result.recall,17/23);assert.equal(result.precision,17/228);assert.equal(result.fpr,211/977);
});

test('labelled outcomes distinguish caught fraud, false alerts and missed fraud',()=>{
  assert.equal(outcome({alert:true,label:1}),'tp');
  assert.equal(outcome({alert:true,label:0}),'fp');
  assert.equal(outcome({alert:false,label:1}),'fn');
  assert.equal(outcome({alert:false,label:0}),'tn');
  assert.equal(outcome({alert:true,label:null}),'unknown');
});

test('money insights separate detected fraud from false alerts and missed fraud',()=>{
  const result=metrics([{alert:true,label:1,amount:100},{alert:true,label:0,amount:50},{alert:false,label:1,amount:25},{alert:true,label:null,amount:10}]);
  assert.equal(result.amount,160);assert.equal(result.detectedAmount,100);assert.equal(result.falseAlertAmount,50);assert.equal(result.missedAmount,25);
});

test('amount insight ranges have exact boundaries and skip missing amounts',()=>{
  const result=amountBuckets([{amount:49.99,alert:true,label:1},{amount:50,alert:true,label:0},{amount:200,alert:false,label:1},{amount:1000,alert:true,label:null},{amount:null,alert:true,label:1}]);
  assert.deepEqual(result.map(b=>b.total),[1,1,1,1]);
  assert.deepEqual(result.map(b=>b.alerts),[1,1,0,1]);
  assert.deepEqual(result.map(b=>b.caught),[1,0,0,0]);
});
