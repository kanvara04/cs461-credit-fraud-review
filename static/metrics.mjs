export function metrics(rows) {
  let alerts = 0, amount = 0, labelled = 0, tp = 0, fp = 0, tn = 0, fn = 0;
  let detectedAmount = 0, missedAmount = 0, falseAlertAmount = 0;
  for (const row of rows) {
    if (row.alert) { alerts++; amount += Number(row.amount) || 0; }
    if (row.label === 0 || row.label === 1) {
      labelled++;
      if (row.alert && row.label === 1) { tp++; detectedAmount += Number(row.amount) || 0; }
      else if (row.alert) { fp++; falseAlertAmount += Number(row.amount) || 0; }
      else if (row.label === 1) { fn++; missedAmount += Number(row.amount) || 0; }
      else tn++;
    }
  }
  return { total: rows.length, alerts, amount, labelled, tp, fp, tn, fn, detectedAmount, missedAmount, falseAlertAmount,
    alertRate: rows.length ? alerts / rows.length * 1000 : null,
    recall: tp + fn ? tp / (tp + fn) : null,
    precision: tp + fp ? tp / (tp + fp) : null,
    fpr: fp + tn ? fp / (fp + tn) : null };
}

export function outcome(row) {
  if (row.label !== 0 && row.label !== 1) return 'unknown';
  return row.alert ? (row.label === 1 ? 'tp' : 'fp') : (row.label === 1 ? 'fn' : 'tn');
}

export function amountBuckets(rows) {
  const buckets = [
    {label:'ต่ำกว่า 50',max:50}, {label:'50–199.99',max:200},
    {label:'200–999.99',max:1000}, {label:'1,000 ขึ้นไป',max:Infinity},
  ].map(bucket=>({...bucket,total:0,alerts:0,fraud:0,caught:0}));
  for (const row of rows) {
    if (row.amount === null || row.amount === undefined || !Number.isFinite(Number(row.amount))) continue;
    const bucket = buckets.find(item=>Number(row.amount)<item.max);
    bucket.total++; if(row.alert)bucket.alerts++; if(row.label===1)bucket.fraud++;
    if(row.alert&&row.label===1)bucket.caught++;
  }
  return buckets;
}

export function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
