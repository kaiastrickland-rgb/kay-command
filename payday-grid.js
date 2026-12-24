// Receives the authenticated plan in memory. Confirmations never replace forecast values.
export function calendar({periods, accounts, selected, record, summary, adjusted, usd, day, esc}) {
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
    return title+row(a.name,p => {
      const l = line(p,a),r=recalc(p)?.lines[a.id],amount=r?.amount??l.amount;
      const main = num(amount) && amount !== 0 ? '<b>'+money(amount)+'</b>' : dash;
      return main +
        (r&&Math.abs(r.difference)>.004?sub('Original '+money(r.original),'kgrid-extra'):'')+
        ((r?.extra??l.extra)>0 ? sub('Incl. '+money(r?.extra??l.extra)+' extra','kgrid-extra') : '') +
        (l.due ? sub('Due '+esc(day(l.due))) : '') +
        ((r?.gap??l.gap)>0 ? sub((a.kind==='contribution'?'Left ':a.kind==='reserve'?'Unfunded ':'Est. still due ')+money(r?.gap??l.gap),'kgrid-gap') : '') +
        (recalc(p)?.changed&&l.mark?sub('Original milestone · review'):markers(l.mark)) + log(p,a.id,a.kind);
    },note);
  }).join('');
  const balances = accounts.filter(a=>all(a,'bal')).map(a =>
    row(a.name,p=>money(line(p,a).bal))
  ).join('');
  const reserves = accounts.filter(a=>all(a,'reserve')).map(a =>
    row(a.name,p=>money(line(p,a).reserve))
  ).join('');
  const usage = accounts.filter(a=>num(a.limit) && a.limit>0 && all(a,'bal')).map(a =>
    row(a.name,p=>{
      const bal=line(p,a).bal;
      if (!num(bal)) return dash;
      const ratio=bal/a.limit;
      return ratio>1 ? '<span class="kgrid-gap">'+pct(ratio)+'</span>' : pct(ratio);
    }, 'Listed limit '+usd(a.limit))
  ).join('');
  const extra = accounts.filter(a=>periods.some(p=>line(p,a).extra>0)).map(a=>
    row(a.name,p=>line(p,a).extra>0?money(line(p,a).extra):dash,'Extra included above')
  ).join('');
  return '<section class="kgrid" aria-label="Full payday calendar">'+kgridStyles+
    '<div class="kgrid-intro"><strong>Open a date to review or record a payment.</strong> Scroll across for later weeks. Revised allocations and estimated unpaid needs update from your payment records. Forecasts remain separate from actuals; original payoff and goal dates require reforecast.</div>'+
    '<div class="kgrid-legend"><span>Forecast markers</span>'+tag('clear','Clear')+' arrears '+tag('time','On time')+' next cycle '+tag('one','1M')+tag('two','2M')+' months reserved</div>'+
    '<div class="kgrid-scroll" role="region" aria-label="Scrollable payment plan" tabindex="0"><table aria-label="Conditional plan by payday">'+
    '<thead><tr><th scope="col">Payday <span>Eastern time</span></th>'+headers+'</tr></thead><tbody>'+
    amountRow('Opening cash','open','Includes reserves')+
    amountRow('Net paycheck','pay','After payroll deductions')+
    amountRow('Other income','other','Only if received')+
    amountRow('Personal','personal','Protected deduction')+
    amountRow('Original bill cash','pool','Includes carryover',true)+
    (adjusted?.changed?row('Revised bill cash',p=>money(recalc(p)?.pool??p.pool),'Conditional cash incl. revised carry','kgrid-total'):'')+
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
    amountRow('Opening catch-up','uncoveredOpening','Remaining from start')+
    band('Get ahead')+extra+
    row('New savings',p=>money(p.save)+log(p,'saving','saving'),'Separate deposit')+
    band('Cash held at close')+
    amountRow('Timing reserve','timing')+
    amountRow('Water reserve','waterHold','Held for past due')+
    amountRow('Future bills','ahead')+
    amountRow('Savings balance','saved','Cumulative')+
    amountRow('Next goal','nextGoal')+
    amountRow('Original total held','held','Rolls forward once',true)+
    (adjusted?.changed?row('Revised closing cash',p=>money(recalc(p)?.closing??p.held),'Original reserves retained as targets','kgrid-total')+row('Cash variance',p=>money(recalc(p)?.cashVariance??0),'Positive = conditional spare funds; negative = reserve shortfall'):'')+
    row('Unassigned',p=>num(p.free) && Math.abs(p.free)>=0.005 ? '<span class="kgrid-gap">'+money(p.free)+'</span>' : money(p.free))+
    row('Months ahead',p=>num(p.months)?p.months.toFixed(2):dash,'Cash coverage')+
    (balances?band('Original projected balances')+balances:'')+
    band('Credit utilization')+usage+
    row('Three cards',p=>pct(p.usage),'Historical limits','kgrid-total')+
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
.kgrid .kgrid-logged{color:#76edbd;font-weight:650}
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

