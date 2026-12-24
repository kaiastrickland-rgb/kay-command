// Receives the authenticated plan in memory. Confirmations never replace forecast values.
export function calendar({periods, accounts, selected, record, summary, adjusted, usd, day, esc, today=new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'})}) {
  if (!periods.length) return '<p class="kgrid-empty">No paydays loaded.</p>';
  const num = Number.isFinite;
  const dash = '<span class="kgrid-dash">—</span>';
  const money = n => num(n) ? esc(usd(n)) : dash;
  const pct = n => num(n) ? (100 * n).toFixed(1) + '%' : dash;
  const sel = periods.findIndex(p => p.date === selected?.date);
  const line = (p, a) => p.lines[a.id] || {};
  const recalc=p=>adjusted?.byDate.get(p.date);
  const actual = new Map(periods.map(p=>[p.date,summary(p)]));
  const all = (a,k) => periods.some(p => num(line(p,a)[k]));
  const sub = (label, cls='') => '<small class="kgrid-sub '+cls+'">'+label+'</small>';
  const tag = (key, label) => '<span class="kgrid-tag kgrid-'+key+'">'+label+'</span>';
  const markerKeys = [
    [/\bclear(?:ed)?\b/i,'clear','Clear'],
    [/\bon[ -]?time\b/i,'time','On time'],
    [/\b1\s*m\b/i,'one','1M'],
    [/\b2\s*m\b/i,'two','2M']
  ];
  const markers = value => value ? markerKeys.map(([match,key,name]) => match.test(value) ? tag(key,name) : '').join('') : '';
  const log = (p,id,kind) => {
    const r = record(p.date,id);
    if (!r || !num(r.amount)) return '';
    const remaining=actual.get(p.date)?.lines[id]?.remaining;
    if (r.status === 'pending') return sub('Pending '+money(r.amount),'kgrid-pending')+(remaining>0?sub('To log '+money(remaining)):'');
    if (r.status !== 'confirmed') return '';
    const action = kind === 'reserve' ? 'Held' : kind === 'saving' ? 'Saved' : kind === 'deficit' ? 'Added' : 'Paid';
    return sub('✓ '+action+' '+money(r.amount),'kgrid-logged')+(remaining>0?sub('To log '+money(remaining)):'');
  };
  const cells = fn => periods.map((p,i) => '<td'+(i===sel?' class="kgrid-selected"':'')+'>'+fn(p,i)+'</td>').join('');
  const row = (label, fn, note='', cls='') => '<tr class="kgrid-row '+cls+'"><th scope="row">'+esc(label)+(note ? sub(esc(note)) : '')+'</th>'+cells(fn)+'</tr>';
  const band = label => '<tr class="kgrid-band"><th scope="row">'+esc(label)+'</th><td colspan="'+periods.length+'"></td></tr>';
  const amountRow = (label,key,note='',strong=false) => row(label,p => money(p[key]),note,strong?'kgrid-total':'');
  const headers = periods.map((p,i) => {
    const date = esc(day(p.date)), active = i===sel;
    return '<th scope="col"'+(active?' data-selected="true" class="kgrid-selected"':'')+'><button type="button" data-week="'+esc(p.date)+'"'+(active?' aria-current="true"':'')+' aria-label="Open '+(i?'payday ':'opening period ')+date+'"><span>'+(i?'Wednesday':'Opening')+'</span>'+date+'</button></th>';
  }).join('');
  let previous;
  const bills = accounts.map((a,i) => {
    const group = a.group || 'Bills';
    const title = !i || previous !== group ? band(group) : '';
    previous = group;
    const note = {reserve:'Reserve only',contribution:'Contribution',deficit:'Cash deficit'}[a.kind] || '';
    const gap=p=>recalc(p)?.lines[a.id]?.gap??line(p,a).gap??0;
    const mark=(p,i)=>{
      const l=line(p,a),r=recalc(p),before=i?periods[i-1]:null,prev=before?gap(before):a.opening||0,now=gap(p);
      if(now<=.005&&prev>.005&&(r?.lines[a.id]?.amount??l.amount)>0)return 'clear';
      if(now<=.005&&/on[ -]?time/i.test(l.mark||''))return 'time';
      if(now<=.005&&/2\s*m/i.test(l.mark||'')&&(r?.months??p.months)>=1.99999)return 'two';
      if(now<=.005&&/1\s*m/i.test(l.mark||'')&&(r?.months??p.months)>=1)return 'one';
      return '';
    };
    const labels={clear:'Clear',time:'On time',one:'1M',two:'2M'};
    const label=a.kind==='contribution'?'Left to give':a.id==='o1'?'Due through this week':a.kind==='reserve'?'Still to reserve':'Still due';
    const payCells=periods.map((p,i)=>{
      const l=line(p,a),r=recalc(p)?.lines[a.id],amount=r?.amount??l.amount,logged=record(p.date,a.id),paid=logged?.status==='confirmed',m=mark(p,i);
      const pending=logged?.status==='pending',duePassed=!!l.due&&l.due<today&&p.date<=today,late=!paid&&amount>0&&(p.date<today||duePassed),scheduled=!paid&&!pending&&!late&&amount>0;
      const state=paid?'kgrid-cell-paid':pending?'kgrid-cell-pending':late?'kgrid-cell-late':m?'kgrid-cell-'+m:scheduled?'kgrid-cell-upcoming':'';
      const cls=['kgrid-pay-cell',i===sel?'kgrid-selected':'',state].join(' ');
      const main=paid?'<b class="kgrid-paid" aria-label="Payment logged">'+money(Number(logged.amount))+' ✓</b>':num(amount)&&amount!==0?'<b>'+money(amount)+'</b>':dash;
      const detail=paid?'':late?sub('⚠ Past date · unlogged','kgrid-marker-text'):pending?sub('Pending confirmation','kgrid-marker-text'):m?sub(labels[m],'kgrid-marker-text'):l.due?sub('Due '+esc(day(l.due))):r?.extra>0?sub('Incl. '+money(r.extra)+' extra'):scheduled?sub('Upcoming','kgrid-marker-text'):'';
      return '<td class="'+cls+'">'+main+detail+(paid||pending?'':log(p,a.id,a.kind))+'</td>';
    }).join('');
    const dueCells=periods.map((p,i)=>{
      const n=gap(p),m=mark(p,i),cls=['kgrid-due-cell',i===sel?'kgrid-selected':'',n>.005?'kgrid-cell-due':m?'kgrid-cell-'+m:'kgrid-cell-even'].join(' ');
      return '<td class="'+cls+'">'+money(n)+'</td>';
    }).join('');
    return title+'<tr class="kgrid-row kgrid-pay-row"><th scope="row">'+esc(a.name)+(note?sub(esc(note)):'')+'</th>'+payCells+'</tr><tr class="kgrid-row kgrid-due-row"><th scope="row">'+esc(label)+'</th>'+dueCells+'</tr>';
  }).join('');
  const balances = accounts.filter(a=>all(a,'bal')).map(a =>
    row(a.name,p=>money(recalc(p)?.lines[a.id]?.projectedBalance??line(p,a).bal))
  ).join('');
  const reserves = accounts.filter(a=>all(a,'reserve')).map(a =>
    row(a.name,p=>money(line(p,a).reserve))
  ).join('');
  const usage = accounts.filter(a=>num(a.limit) && a.limit>0 && all(a,'bal')).map(a =>
    row(a.name,p=>{
      const bal=recalc(p)?.lines[a.id]?.projectedBalance??line(p,a).bal;
      if (!num(bal)) return dash;
      const ratio=bal/a.limit;
      return ratio>1 ? '<span class="kgrid-gap">'+pct(ratio)+'</span>' : pct(ratio);
    }, 'Listed limit '+usd(a.limit))
  ).join('');
  const extra = accounts.filter(a=>periods.some(p=>line(p,a).extra>0)).map(a=>
    row(a.name,p=>{const n=recalc(p)?.lines[a.id]?.extra??line(p,a).extra;return n>0?money(n):dash},'Extra included above')
  ).join('');
  return '<section class="kgrid" aria-label="Full payday calendar">'+kgridStyles+
    '<div class="kgrid-intro"><strong>Open a date to review or record a payment.</strong> Scroll across for later weeks. Revised allocations and estimated unpaid needs update from your payment records. Green check = recorded payment. Each creditor has a payment row and a skinny, conditional still-due row. Later allocations and balance estimates reflow subject to creditor posting.</div>'+
    '<div class="kgrid-legend kgrid-status-legend"><span>Payment status</span><span class="kgrid-status-paid">✓ Logged paid</span><span class="kgrid-status-upcoming">Upcoming</span><span class="kgrid-status-late">⚠ Past date · unlogged</span><span class="kgrid-status-pending">Pending</span></div>'+
    '<div class="kgrid-legend"><span>Forecast markers</span>'+tag('clear','Clear')+' arrears '+tag('time','On time')+' next cycle '+tag('one','1M')+tag('two','2M')+' months reserved</div>'+
    '<div class="kgrid-scroll" role="region" aria-label="Scrollable payment plan" tabindex="0"><table aria-label="Conditional plan by payday">'+
    '<thead><tr><th scope="col">Payday <span>Eastern time</span></th>'+headers+'</tr></thead><tbody>'+
    row('Opening cash',p=>money(recalc(p)?.opening??p.open),'Includes revised carry')+
    amountRow('Net paycheck','pay','After payroll deductions')+
    amountRow('Other income','other','Only if received')+
    amountRow('Personal','personal','Protected deduction')+
    row('Bill cash',p=>money(recalc(p)?.pool??p.pool),'Conditional cash including revised carry','kgrid-total')+
    bills+
    row('Revised bills & provisions',p=>money(recalc(p)?.bills??p.bills),'Includes extras','kgrid-total')+
    band('Live payment tracking')+
    row('Payments logged',p=>money(actual.get(p.date).paid),'Kay confirmed','kgrid-total')+
    row('Provisions logged',p=>money(actual.get(p.date).provisions),'Excludes separate savings')+
    row('Recorded against plan',p=>money(actual.get(p.date).covered),'Capped by individual line')+
    row('Remaining to log',p=>money(actual.get(p.date).remaining),'Pending is not confirmation','kgrid-total')+
    row('Pending confirmation',p=>money(actual.get(p.date).pendingPlan),'Not deducted')+
    row('Over / outside plan',p=>money(actual.get(p.date).over),'Not applied to another bill')+
    row('Estimated uncovered bills',p=>{const n=recalc(p)?.changed?recalc(p).unpaid:p.openDue;return n>0?'<span class="kgrid-gap">'+money(n)+'</span>':money(n)},'Conditional after scheduled credits')+
    row('Opening catch-up',p=>money(recalc(p)?.openingGap??p.uncoveredOpening),'Conditional remaining after credits')+
    band('Get ahead')+extra+
    row('New savings',p=>{const r=record(p.date,'saving');return r?.status==='confirmed'?'<b class="kgrid-paid" aria-label="Deposit logged">'+money(Number(r.amount))+' ✓</b>':money(p.save)+log(p,'saving','saving')},'Separate deposit')+
    band('Cash held at close')+
    amountRow('Timing reserve','timing')+
    amountRow('Water reserve','waterHold','Held for past due')+
    row('Future bills',p=>money(recalc(p)?.ahead??p.ahead),'Conditional reserve')+
    row('Savings balance',p=>money(recalc(p)?.saved??p.saved),'Conditional cumulative')+
    amountRow('Next goal','nextGoal')+
    amountRow('Original total held','held','Rolls forward once',true)+
    (adjusted?.changed?row('Revised closing cash',p=>money(recalc(p)?.closing??p.held),'Original reserves retained as targets','kgrid-total')+row('Cash variance',p=>money(recalc(p)?.cashVariance??0),'Positive = conditional spare funds; negative = reserve shortfall'):'')+
    row('Unassigned',p=>num(p.free) && Math.abs(p.free)>=0.005 ? '<span class="kgrid-gap">'+money(p.free)+'</span>' : money(p.free))+
    row('Months ahead',p=>num(recalc(p)?.months??p.months)?(recalc(p)?.months??p.months).toFixed(2):dash,'Conditional cash coverage')+
    (balances?band('Revised estimated balances')+balances:'')+
    band('Credit utilization')+usage+
    row('Three cards',p=>{const cards=accounts.filter(a=>['c1','c3','c4'].includes(a.id)),limit=cards.reduce((n,a)=>n+(a.limit||0),0);return limit?pct(cards.reduce((n,a)=>n+(recalc(p)?.lines[a.id]?.projectedBalance??line(p,a).bal??0),0)/limit):pct(p.usage)},'Estimated · historical limits','kgrid-total')+
    (reserves?band('Future bills by account')+reserves:'')+
    '</tbody></table></div></section>';
}

const kgridStyles = `<style>
.kgrid{--kg-border:#223c4c;--kg-sub:#aec3d0;--kg-cyan:#57d9ff;min-width:0;max-width:100%;color:#f1f8ff;font:inherit;font-size:.9rem;line-height:1.36}
.kgrid .kgrid-intro{color:#cfdee7;margin:.35rem 0 .6rem}
.kgrid .kgrid-intro strong{color:#fff}
.kgrid .kgrid-legend{display:flex;flex-wrap:wrap;gap:.3rem .45rem;align-items:center;margin:0 0 .7rem;color:#c3d6e2;font-size:.85rem}
.kgrid .kgrid-legend>span:first-child{font-weight:700;margin-right:.35rem}
.kgrid .kgrid-tag{display:inline-block;margin:.15rem 0 0 .2rem;padding:.08rem .34rem;border-radius:.32rem;font-size:.78rem;font-weight:700}
.kgrid .kgrid-clear{background:#193c68;color:#a4d5ff}
.kgrid .kgrid-time{background:#123e36;color:#8ef1c6}
.kgrid .kgrid-one{background:#3a2957;color:#ddc3ff}
.kgrid .kgrid-two{background:#4a371b;color:#ffdc89}
.kgrid .kgrid-scroll{isolation:isolate;overflow:auto;max-width:100%;max-height:63vh;max-height:clamp(15rem,61dvh,48rem);overscroll-behavior-x:contain;scroll-padding-left:11.8rem;border:1px solid #315366;border-radius:.85rem;background:#091722;scrollbar-color:#57798b #0a1a25}
.kgrid table{width:max-content;min-width:100%;border-collapse:separate;border-spacing:0;font:inherit;font-variant-numeric:tabular-nums;letter-spacing:normal}
.kgrid th,.kgrid td{text-align:right;vertical-align:middle;white-space:nowrap;padding:.52rem .7rem;background:var(--kg-bg,#091722);border:0;border-bottom:1px solid var(--kg-border);border-right:1px solid #1d3544;line-height:1.35;font-size:.9rem;color:inherit}
.kgrid tr:nth-child(even){--kg-bg:#0d1e2b}
.kgrid th:first-child{position:sticky;left:0;z-index:2;width:11.5rem;min-width:11.5rem;max-width:11.5rem;white-space:normal;overflow-wrap:anywhere;text-align:left;box-shadow:3px 0 6px #0003;font-weight:650;border-right-color:#365363}
.kgrid thead th{position:sticky;z-index:3;top:0;padding:0;min-width:10.25rem;background:#132e40;color:#fff;border-bottom:1px solid #46718a}
.kgrid thead th:first-child{top:0;z-index:4;padding:.6rem .75rem}
.kgrid thead button{appearance:none;display:block;min-width:100%;height:auto;margin:0;padding:.65rem .7rem;min-height:3rem;background:transparent;color:var(--kg-cyan);font:inherit;font-size:.91rem;font-weight:700;text-align:right;border:0;border-radius:0;cursor:pointer}
.kgrid thead button:hover{background:#16435c}
.kgrid thead span{display:block;font-size:.78rem;color:#bfd5e2;font-weight:500}
.kgrid button:focus-visible,.kgrid .kgrid-scroll:focus-visible{outline:2px solid var(--kg-cyan);outline-offset:-3px}
.kgrid .kgrid-band{--kg-bg:#163448!important;color:#9fe6ff}
.kgrid .kgrid-band th,.kgrid .kgrid-band td{padding:.44rem .7rem;border-bottom-color:#346076;text-transform:uppercase;letter-spacing:.06em;font-size:.79rem}
.kgrid .kgrid-total{--kg-bg:#123238!important;font-weight:730;color:#aff2df}
.kgrid td.kgrid-selected{background:#103246;box-shadow:inset 1px 0 #367b98,inset -1px 0 #367b98}
.kgrid thead th.kgrid-selected{background:#0d4561;box-shadow:inset 0 3px var(--kg-cyan)}
.kgrid th.kgrid-selected button{color:#fff}
.kgrid .kgrid-sub{display:block;font-weight:500;font-size:.8rem;line-height:1.32;margin-top:.17rem;color:var(--kg-sub)}
.kgrid .kgrid-dash{color:#829bab}
.kgrid .kgrid-gap{color:#ff9fa8;font-weight:650}
.kgrid .kgrid-pay-row th{background:#e6edf5;color:#12263d;border-bottom:0;font-weight:750}
.kgrid .kgrid-pay-cell{height:44px;background:#fafcfe;color:#12263d;border-bottom:0;font-size:1rem}
.kgrid .kgrid-pay-cell .kgrid-sub{color:inherit;font-weight:650}
.kgrid .kgrid-due-row th{background:#f7f9fb;color:#536379;font-size:.78rem;font-weight:600;padding:.18rem .75rem .18rem 1rem}
.kgrid .kgrid-due-cell{height:20px;padding:.12rem .7rem;font-size:.78rem;font-weight:700;color:#12263d;border-bottom:2px solid #8fa7bb}
.kgrid td.kgrid-cell-upcoming{background:#e8f2fc;color:#174675}
.kgrid td.kgrid-cell-late{background:#f6c5be!important;color:#8c201c!important}
.kgrid td.kgrid-cell-pending{background:#fff1bc!important;color:#735313!important}
.kgrid .kgrid-status-legend span:not(:first-child){display:inline-block;border-radius:.35rem;padding:.22rem .46rem;font-weight:750;font-size:.8rem}
.kgrid .kgrid-status-paid{background:#d8f4e5;color:#076443}
.kgrid .kgrid-status-upcoming{background:#e8f2fc;color:#174675}
.kgrid .kgrid-status-late{background:#f6c5be;color:#8c201c}
.kgrid .kgrid-status-pending{background:#fff1bc;color:#735313}
.kgrid td.kgrid-cell-paid{background:#d8f4e5!important;color:#076443!important}
.kgrid td.kgrid-cell-due{background:#fce9e5!important;color:#a52a25!important}
.kgrid td.kgrid-cell-even{background:#f2f7f3!important;color:#327653!important}
.kgrid td.kgrid-cell-clear{background:#d5e9fb!important;color:#184f82!important}
.kgrid td.kgrid-cell-time{background:#d7efdc!important;color:#25633e!important}
.kgrid td.kgrid-cell-one{background:#e6dbf8!important;color:#604391!important}
.kgrid td.kgrid-cell-two{background:#fff0c6!important;color:#785217!important}
.kgrid td.kgrid-pay-cell.kgrid-selected,.kgrid td.kgrid-due-cell.kgrid-selected{box-shadow:inset 2px 0 #3482a7,inset -2px 0 #3482a7}
.kgrid .kgrid-paid{display:inline-block;color:#076443;font-weight:850}
.kgrid .kgrid-marker-text{font-size:.74rem;text-transform:uppercase;letter-spacing:.04em}.kgrid .kgrid-logged{color:#76edbd;font-weight:650}
.kgrid .kgrid-pending{color:#ffce72}
.kgrid .kgrid-extra{color:#97dcfa}
@media(max-width:650px){
.kgrid th:first-child{width:8rem;max-width:8rem;min-width:8rem}
.kgrid .kgrid-scroll{scroll-padding-left:8.2rem}
.kgrid thead th{min-width:9.3rem}
.kgrid th,.kgrid td,.kgrid thead button{padding:.46rem .5rem}
.kgrid .kgrid-legend{font-size:.8rem}
}
</style>`;

