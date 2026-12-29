import {calendar} from './payday-grid.js';
import {recalibrate} from './adaptive-plan.js';
const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}),usd=n=>n!=null&&Number.isFinite(Number(n))?dollars.format(Number(n)):'—';
const round=n=>Math.round(n*100)/100;
const pct=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':'—';
const eastern=()=>new Date().toLocaleDateString('sv-SE',{timeZone:'America/New_York'});
const day=s=>!s?'—':/^\d{4}-\d\d-\d\d$/.test(s)?new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'America/New_York'}):esc(s);
const stamp=s=>new Date(s).toLocaleString('en-US',{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET';
const bar=n=>`<span class="kp-track"><i style="width:${Math.min(100,Math.max(0,100*n))}%"></i></span>`;
const link=(url,label)=>url&&/^https:\/\/[^/]+\//i.test(url)?`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-label="Open ${esc(label)} in a new tab">${esc(label)}<svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 2h4v4M14 2 7 9M7 3H2v11h11V9"/></svg></a>`:esc(label);
const sum=(rows,fn)=>round(rows.reduce((n,r)=>n+(Number(fn(r))||0),0));
const moneyInput=(label,name,value,required=false)=>`<label>${esc(label)}<input type="number" inputmode="decimal" min="${required?'.01':'0'}" step=".01" max="9999999.99" name="${name}" value="${esc(value)}" ${required?'required':''}></label>`;
const jump=(date,title=day(date))=>`<button class="kp-link" data-week="${esc(date)}">${title}</button>`;

export const nextPayday=(periods,today)=>periods.slice(1).find(p=>p.date>=today)||periods.at(-1);
export const defaultPeriod=(periods,today)=>periods[1]&&today<periods[1].date?periods[0]:nextPayday(periods,today);

// Latest owner-confirmed cumulative record per period/item is authoritative.
// Work in cents; one bill's overpayment cannot satisfy another bill's plan.
export function summarizePayday(period,accounts,record){
 const cents=v=>v!=null&&Number.isFinite(Number(v))?Math.round(Number(v)*100):0;
 const money=v=>v/100;
 const items=[...accounts,{id:'saving',kind:'saving'}];
 let count=0,done=0,plan=0,paid=0,provisions=0,savings=0,pending=0,pendingPlan=0,covered=0,left=0,over=0;
 const lines={};
 for(const a of items){
   const planned=Math.max(0,cents(a.kind==='saving'?period.save:period.lines[a.id]?.amount));
   const r=record(period.date,a.id),confirmed=r?.status==='confirmed'?Math.max(0,cents(r.amount)):0;
   const waiting=r?.status==='pending'?Math.max(0,cents(r.amount)):0;
   const remaining=Math.max(0,planned-confirmed),extra=Math.max(0,confirmed-planned);
   lines[a.id]={planned:money(planned),confirmed:money(confirmed),pending:money(waiting),remaining:money(remaining),over:money(extra)};
   if(planned){count++;if(confirmed>=planned)done++}
   pending+=waiting;
   if(a.kind==='saving'){savings+=confirmed;continue}
   plan+=planned;covered+=Math.min(planned,confirmed);left+=remaining;over+=extra;pendingPlan+=waiting;
   if(['bill','contribution'].includes(a.kind))paid+=confirmed;else provisions+=confirmed;
 }
 return {count,done,planned:money(plan),paid:money(paid),provisions:money(provisions),savings:money(savings),pending:money(pending),pendingPlan:money(pendingPlan),covered:money(covered),remaining:money(left),over:money(over),allocated:money(provisions+savings),lines};
}

export function mount({db,user,historyView,projectView,onClose}) {
 const host=document.createElement('dialog');
 host.id='kay-paydays';host.setAttribute('aria-label','Finance dashboard');
 document.body.append(host);
 let profile,periods=[],accounts=[],selected,tab='dashboard',map=new Map(),owner,turn=0,loading=false,saving=false,notice='',edit,adjusted;
 const $=q=>host.querySelector(q);
 const key=(date,id)=>date+'/'+id;
 const latest=(date,id)=>map.get(key(date,id));
 const record=(date,id)=>{let a=latest(date,id);return a?.status==='void'?null:a};
 const all=()=>Array.from(map.values()).filter(x=>x.status!=='void');
 const confirmed=()=>all().filter(x=>x.status==='confirmed');
 const savings={id:'saving',name:'Separate savings',kind:'saving',verify:'Record only a deposit you already made into separate savings.'};
 const account=id=>id.startsWith('snapshot.')?{id,name:account(id.slice(9)).name+' balance',kind:'snapshot'}:id==='saving'?savings:accounts.find(a=>a.id===id);
 const revised=p=>adjusted?.byDate.get(p.date);
 const estimate=(p,a)=>revised(p)?.lines[a.id]?.projectedBalance??p.lines[a.id]?.bal;
 const loggedFor=a=>sum(confirmed().filter(x=>x.item===a.id),x=>x.amount);
 const conditionalApplied=a=>Math.min(a.opening||0,Math.max(used(a)||0,loggedFor(a)));
 const forecastDate=(test,baseline)=>!adjusted?.changed?baseline:periods.find(p=>test(revised(p),p))?.date||'Needs reforecast';
 const milestones=()=>{const h=profile,loan=accounts.find(a=>a.featured);return {
   catchDate:forecastDate(r=>r.openingGap<=.005,h.catchDate),
   clearDate:forecastDate(r=>r.unpaid<=.005,h.clearDate),
   cleanDate:h.cleanDate,
   oneDate:forecastDate(r=>r.months>=1,h.oneDate),
   twoDate:forecastDate(r=>r.months>=1.99999,h.twoDate),
   paidDate:forecastDate(r=>r.lines[loan.id]?.projectedBalance!=null&&r.lines[loan.id].projectedBalance<=.005,h.paidDate),
   saveDate:forecastDate(r=>r.saved>=h.savings,h.saveDate)
 }};
 const goalDate=d=>periods.some(p=>p.date===d)?jump(d):esc(d||'Needs reforecast');
 const proposed=(p,a)=>a.kind==='saving'?p.save:revised(p)?.lines[a.id]?.amount??p.lines[a.id].amount;
 const bills=p=>accounts.filter(a=>proposed(p,a)>0);
 const reportable=p=>[...bills(p),...(p.save>0?[savings]:[])];
 const full=(p,a)=>{let r=record(p.date,a.id);return r?.status==='confirmed'&&r.amount>=proposed(p,a)};
  const getDefault=()=>defaultPeriod(periods,eastern());
 const totalApplied=(id,except)=>sum(confirmed().filter(x=>x.item===id&&x.period!==except),x=>Number(x.applied)||0);
 const used=a=>Math.min(a.opening,totalApplied(a.id));
 const newest=id=>confirmed().filter(x=>(x.item===id||x.item==='snapshot.'+id)&&x.balance!=null).sort((a,b)=>b.actual_date.localeCompare(a.actual_date)||b.recorded_at.localeCompare(a.recorded_at))[0];
 const position=a=>newest(a.id)?.balance??a.start;
 const progress=(n,t)=>t>0?bar(n/t):'';
 const info=message=>`<div class="kp-splash"><h2>Finance</h2><p role="status">${esc(message)}</p><button data-action="reload">Reload</button> <button data-action="close">Close</button></div>`;
 function clear(){
   ++turn;owner=null;map.clear();periods=[];profile=selected=edit=adjusted=null;accounts=[];notice='';saving=loading=false;tab='dashboard';
   host.replaceChildren();if(host.open)host.close();
 }
 function close(){clear();onClose()}
 async function reload(){
   if(loading||saving||edit)return;
   const id=user()?.id;if(!id||id!==owner){clear();return}
   const seq=++turn;loading=true;
   try{
     const {data,error}=await db.from('kay_finance_periods').select('period,payload').eq('user_id',id).order('period');
     if(seq!==turn||user()?.id!==id)return;
     if(error)throw error;
     const meta=data.find(x=>x.period==='profile')?.payload, list=data.filter(x=>x.period!=='profile').map(x=>x.payload);
     if(!meta||list.length<2||list.length!==meta.periodCount||!list.every((p,i)=>p.date===data[i].period&&meta.accounts.every(a=>p.lines[a.id])&&Math.abs(sum(Object.values(p.lines),l=>l.amount)-p.bills)<.005&&Math.abs(p.pool-p.bills-p.held)<.005))throw Error('Plan incomplete');
     const newMap=new Map();
     for(let offset=0;;){
       const result=await db.from('kay_finance_checks').select('period,item,revision,amount,status,applied,actual_date,recorded_at,balance').eq('user_id',id).order('period').order('item').order('revision').range(offset,offset+399);
       if(seq!==turn||user()?.id!==id)return;
       if(result.error)throw result.error;
       for(const item of result.data)newMap.set(key(item.period,item.item),item);
       offset+=result.data.length;if(result.data.length<400)break;
     }
     map=newMap;profile=meta;periods=list;accounts=meta.accounts;adjusted=recalibrate(periods,accounts,record);selected=list.find(p=>p.date===selected?.date)||getDefault();notice='';render();
   }catch(e){if(seq===turn){host.innerHTML=info('The full private plan could not be verified. Refresh your signed-in connection before recording anything.');}}
   finally{if(seq===turn)loading=false}
 }
 function open(){
   if(!user()?.id)return;
   if(host.open)return;
   owner=user().id;host.innerHTML=info('Loading your private plan…');host.showModal();reload()
 }
 host.addEventListener('cancel',e=>{e.preventDefault();if(saving)return;if(edit){cancelEdit()}else close()});
 const nav=[['dashboard','Dashboard'],['week','Wednesday'],['calendar','Full plan'],['accounts','Bills & goals'],['journal','Records']];
 function header(){
   const idx=periods.indexOf(selected);
   return `<header><div class="kp-brand"><div><span class="kp-eyebrow">KAY // COMMAND &nbsp; / &nbsp; FINANCE</span><h1>${esc(profile.title)}</h1></div><button class="kp-close" aria-label="Close finance" data-action="close">×</button></div>
    <div class="kp-toolbar"><nav>${nav.map(([id,name])=>`<button data-tab="${id}" aria-pressed="${tab===id}">${name}</button>`).join('')}</nav>
    <div class="kp-select"><button aria-label="Previous period" data-step="-1" ${!idx?'disabled':''}>‹</button><select aria-label="Plan period">${periods.map((p,i)=>`<option value="${p.date}" ${p===selected?'selected':''}>${i?'Wed':'Opening'} · ${day(p.date)}</option>`).join('')}</select><button aria-label="Next period" data-step="1" ${idx===periods.length-1?'disabled':''}>›</button></div>
    </div></header>`;
 }
 function banner(){
   const h=profile;
   // The existing bridge checkpoints are a deadline-specific funding test, not additional bills.
   // Compute from the same revised allocations as the full calendar on every render.
   const bridgeIds=['a4','a2','a1','a3','a7','a8','c5','c1','o1','a6','o2','a5'];
   const window=periods.filter(p=>p.date<=h.threshold);
   const rows=h.bridge.map(([name,need],i)=>{
     const id=bridgeIds[i],allocated=sum(window,p=>revised(p)?.lines[id]?.amount??p.lines[id]?.amount);
     const logged=sum(window,p=>revised(p)?.lines[id]?.confirmed??0);
     return {name,need,allocated,logged,unfunded:Math.max(0,round(need-allocated))};
   });
   const need=sum(rows,r=>r.need),funded=sum(rows,r=>Math.min(r.need,r.allocated)),gap=round(need-funded);
   const daddy=accounts.find(a=>a.kind==='contribution'),daddyFuture=sum(periods.filter(p=>p.date<=h.lastCheck),p=>revised(p)?.lines[daddy.id]?.amount??p.lines[daddy.id]?.amount);
   return `<details class="kp-checkpoint"><summary><b>Outstanding obligations through ${day(h.threshold)}</b> <span>${usd(gap)} not yet funded in plan</span> <strong>View breakdown</strong></summary>
    <div class="kp-padded"><p>${usd(need)} in obligations through this date · ${usd(funded)} covered by logged and planned allocations. This is a checkpoint in the recovery plan, not an additional bill or a requirement to clear all arrears by January 10.</p>
    <div class="kp-scroll"><table><thead><tr><th>Creditor</th><th>Due / target</th><th>Logged + planned</th><th>Not funded</th></tr></thead><tbody>${rows.map(r=>`<tr><th>${esc(r.name)}</th><td>${usd(r.need)}</td><td>${usd(r.allocated)}<small>${usd(r.logged)} logged</small></td><td>${usd(r.unfunded)}</td></tr>`).join('')}</tbody></table></div>
    <p class="kp-meta">This checkpoint includes three weekly water targets; the full water notice remains a separate obligation. Amounts assume creditor credits as planned, not confirmed posting. No amount is counted as a second expense.</p>
    <h3 class="kp-warn">Urgent protection &amp; deadlines</h3>
    <p>USAA · coverage deadline Jan 10 (delivery cutoff may be earlier). Santander and Ally · overdue lender obligations. Sezzle and Four · scheduled installments. These risks do not reopen payments already logged.</p>
    <p>${esc(daddy.name)} · ${usd(Math.max(0,round(Number(daddy.dueNow)-daddyFuture)))} still unfunded by the ${day(h.lastCheck)} payday for ${day(h.daddyDue)}. No extension assumed.</p>
    <p class="kp-meta">Your logged payments count immediately. This is a forecast of remaining obligations; creditor balances and deadlines can change.</p></div></details>`
 }
  const summary=p=>summarizePayday({...p,lines:Object.fromEntries(accounts.map(a=>[a.id,{...p.lines[a.id],amount:proposed(p,a)}]))},accounts,record);
  function recordedTotals(){
   const totals=periods.map(summary);
   return Object.fromEntries(['paid','provisions','savings','pending','over'].map(k=>[k,sum(totals,x=>x[k])]));
  }
  function tracking(p,s){
   return `<section class="kp-panel kp-tracking" aria-label="Wednesday live totals">
    <div class="kp-kv"><h2>Live Wednesday totals</h2><small>Kay-confirmed records</small></div>
    <div class="kp-cash">
     <div><small>Revised bills &amp; provisions</small><b>${usd(s.planned)}</b></div>
     <div><small>Payments logged</small><b>${usd(s.paid)}</b></div>
     <div><small>Provisions logged</small><b>${usd(s.provisions)}</b></div>
     <div><small>Remaining revised plan</small><b class="kp-neg">${usd(s.remaining)}</b></div>
     <div><small>Pending confirmation</small><b>${usd(s.pendingPlan)}</b></div>
     <div><small>Over / outside plan</small><b>${usd(s.over)}</b></div>
    </div>
    <div class="kp-kv"><b>${usd(s.covered)} recorded against ${usd(s.planned)}</b><span>${s.done} / ${s.count} allocation items recorded</span></div>${progress(s.covered,s.planned)}
    ${p.save||s.savings?'<p>Separate savings · '+usd(s.savings)+' logged of '+usd(p.save)+' planned</p>':''}
    <p class="kp-meta">The revised allocation updates after each saved payment amount. Your paid records count immediately. Pending items are only those you mark pending.</p>
   </section>`
  }
 function adjustmentPanel(p){
   const r=revised(p);if(!r?.changed)return '';
   const diffs=accounts.filter(a=>Math.abs(r.lines[a.id].difference)>.004);
   const expected=periods.find(x=>x.date>p.date);
   return `<section class="kp-panel"><div class="kp-kv"><h2>Recalculated plan</h2><span class="kp-warn">Conditional</span></div>
   <div class="kp-cash">${[['Revised allocations',r.bills],['Confirmed bills & provisions',r.confirmed],['Remaining allocation',r.remaining],['Cash vs original reserve',r.cashVariance],['Projected closing cash',r.closing],['Conditional unpaid needs',r.unpaid]].map(([label,v])=>`<div><small>${label}</small><b>${usd(v)}</b></div>`).join('')}</div>
   ${r.plannedFunding?`<p class="kp-warn">Includes ${usd(r.plannedFunding)} planned extra funding; not confirmed received.</p>`:''}
   ${r.adjustmentInvalid?'<p class="kp-warn">An allocation instruction could not be validated. Review the original plan.</p>':''}
   ${diffs.length?`<div class="kp-scroll"><table><thead><tr><th>Creditor</th><th>Original</th><th>Revised</th><th>Remaining to log</th><th>Projected uncovered*</th></tr></thead><tbody>${diffs.map(a=>`<tr><th>${link(a.url,a.name)}</th><td>${usd(r.lines[a.id].original)}</td><td>${usd(r.lines[a.id].amount)}</td><td>${usd(r.lines[a.id].remaining)}</td><td>${usd(r.lines[a.id].gap)}</td></tr>`).join('')}</tbody></table></div>`:''}
   ${r.fundingGap>0?`<p class="kp-neg">Projected cash shortfall · ${usd(r.fundingGap)}. Do not assume funding is available.</p>`:''}
   ${r.extraDeferred>0?`<p class="kp-warn">Goal extras deferred this period · ${usd(r.extraDeferred)}.</p>`:''}
   <p class="kp-meta">*Your logged payments drive the plan. Future allocations and balances are estimates; contractual due dates remain unchanged.</p>
   ${expected?`<button class="kp-primary" data-week="${expected.date}">Review next recalculated payday</button>`:''}
   </section>`
 }
 function openingEstimate(a){
   if(!(a.opening>0))return '';
   const paid=sum(confirmed().filter(x=>x.item===a.id),x=>Number(x.amount));
   const applied=used(a);
   if(!paid)return '';
   const conditional=Math.max(0,round(a.opening-Math.max(applied,paid)));
   const statement=Number.isFinite(a.dueNow)?` · opening statement less logged payments ${usd(Math.max(0,round(a.dueNow-paid)))}`:'';
   return `<small>${usd(paid)} logged paid · estimated opening arrears remaining ${usd(conditional)}${statement}.</small>`
 }
 function tile(name,main,desc,sub,ratio,cls){
   return `<article class="kp-tile ${cls}"><h3>${name}</h3><div class="kp-value">${main}</div><div class="kp-label">${desc}</div>${bar(ratio)}<div class="kp-sub">${sub}</div></article>`
 }
 function dashboard(){
   const h=profile,p=selected,s=summary(p),paid=confirmed(),totals=recordedTotals(),m=milestones();
  const applied=sum(accounts,conditionalApplied),saved=sum(paid.filter(x=>x.item==='saving'),x=>x.amount);
  const open=accounts.filter(a=>a.scope==='open'),base=sum(open,a=>a.limit),reported=sum(open,position),forecast=sum(open,a=>estimate(p,a));
  const obligations=accounts.filter(a=>p.lines[a.id].bal!=null);
  const next=reportable(p).filter(a=>!full(p,a));
  const loan=accounts.find(a=>a.featured);
  const balance=newest('saving');
  const depositsSince=balance?sum(paid.filter(x=>x.item==='saving'&&x.actual_date>balance.actual_date),x=>x.amount):0;
  const savingsTotal=balance?round(balance.balance+depositsSince):saved;
  return `<div class="kp-tiles">
    ${tile('Arrears & catch-up',usd(Math.max(0,round(h.target-applied))),usd(applied)+' estimated catch-up from your payments toward '+usd(h.target), 'Projected after period '+usd(revised(p)?.openingGap??p.uncoveredOpening),applied/h.target,'kp-blue')}
    ${tile('Separate savings',usd(savingsTotal),balance?'Balance at '+day(balance.actual_date)+(depositsSince?' + later deposits':''):'Logged deposits toward '+usd(h.savings),'Revised forecast · '+usd(revised(p)?.saved??p.saved)+' · <button data-snapshot="saving" class="kp-link">Log balance</button>',savingsTotal/h.savings,'kp-mint')}
    ${tile('Open card utilization',pct(reported/base),usd(reported)+' of '+usd(base)+' listed', 'Revised estimate · '+pct(forecast/base),reported/base,'kp-gold')}
    ${tile(esc(loan.name)+' balance',usd(position(loan)),newest(loan.id)?'Last entered · '+day(newest(loan.id).actual_date):'Starting payoff estimate','Revised estimate · '+usd(estimate(p,loan)),1-position(loan)/loan.start,'kp-violet')}
   </div>
   ${adjustmentPanel(p)}<div class="kp-meta">Recorded figures use your checkoffs and latest balance entries. Catch-up includes fees and a checking deficit. Savings uses logged deposits until you enter an end-of-day balance, then adds later deposits. Revised payoff and milestone estimates assume future allocations and creditor credits occur as modeled.</div>
   <div class="kp-layout">
   <article class="kp-panel kp-weekcard"><div class="kp-eyebrow">${p===periods[0]?'Opening window':'Wednesday'} · ${day(p.date)}</div><h2>${usd(revised(p)?.pool??p.pool)} <small>projected bill cash</small></h2>
      <div class="kp-kv"><span>${s.done} of ${s.count} planned items recorded in full</span><b>${usd(s.remaining)} remaining to log</b></div>${progress(s.covered,s.planned)}
      <div class="kp-list">${next.slice(0,4).map(a=>`<div><span>${esc(a.name)}${s.lines[a.id].pending?' · pending confirmation':''}</span><b>${usd(s.lines[a.id].remaining)}</b></div>`).join('')||'<p>No remaining planned items in this window.</p>'}</div>
      <div class="kp-meta">${next.length>4?(next.length-4)+' more · ':''}${usd(s.paid)} logged paid · ${usd(s.pending)} pending · ${usd(s.allocated)} saved, reserved or added</div>
      <button class="kp-primary" data-tab="week">Review ${p===periods[0]?'opening period':'Wednesday'}</button> <button data-tab="accounts">Bills &amp; goals</button>
   </article>
   <article class="kp-panel"><div class="kp-eyebrow">Recalculated conditional milestone dates</div><h2>Get ahead</h2>
     <div class="kp-list">${[['Opening needs funded',m.catchDate],['All bills at zero due',m.clearDate],['First clean cycle · original target, verify',m.cleanDate],['One month reserved',m.oneDate],['Two months reserved',m.twoDate],[esc(loan.name)+' paid off',m.paidDate],[usd(h.savings)+' saved',m.saveDate]].map(([k,d])=>`<div><span>${k}</span>${goalDate(d)}</div>`).join('')}</div>
     <p class="kp-meta">Cash reserved is separate from credit on a bill. Revised dates are conditional estimates. Original deadlines remain unchanged; first on-time cycle and payoff require creditor evidence.</p>
     <button data-tab="calendar">Open full plan</button>
    </article></div>
    <section class="kp-panel"><h2>Recorded across the full plan</h2><div class="kp-cash">${[['Payments logged',totals.paid],['Provisions logged',totals.provisions],['Separate savings deposits',totals.savings],['Pending confirmation',totals.pending],['Over / outside plan',totals.over]].map(([k,v])=>`<div><small>${k}</small><b>${usd(v)}</b></div>`).join('')}</div><p class="kp-meta">Your logged payments count as paid. Future balances and milestone dates are estimates.</p></section>
   <section class="kp-panel"><h2>Running balances</h2><p class="kp-meta">${day(p.date)} forecast compared with your last recorded balances. Optional balance entries are available; interest and fees can change estimates.</p>
   <div class="kp-scroll"><table><thead><tr><th>Account</th><th>Last known</th><th>As of</th><th>Revised estimate</th><th>Limit</th><th>Use now</th><th>Plan use</th></tr></thead><tbody>
   ${obligations.map(a=>`<tr><th>${link(a.url,a.name)}${a.scope==='closed'?'<small>Closed · prior limit</small>':''}</th><td>${usd(position(a))}<small><button class="kp-link" data-snapshot="${a.id}" aria-label="Log balance for ${esc(a.name)}">Log balance</button></small></td><td>${newest(a.id)?day(newest(a.id).actual_date):'Baseline'}</td><td>${usd(estimate(p,a))}</td><td>${usd(a.limit)}</td><td>${a.limit?pct(position(a)/a.limit):'—'}</td><td>${a.limit?pct(estimate(p,a)/a.limit):'—'}</td></tr>`).join('')}
   </tbody></table></div>
   <p class="kp-meta">Open card use divides reported balances by listed limits for ${open.map(x=>esc(x.name)).join(' and ')}. The calendar’s three-card figure includes a closed card’s old limit. The credit line is separate. Neither percentage is a score.</p></section>
   <section class="kp-panel"><h2>Goal tracking</h2><div class="kp-layout">${[['Wealth goals',h.wealth],['Credit restoration · target '+h.scoreTarget,h.credit]].map(([label,values])=>`<div><div class="kp-kv">${label}<b>${values.join(' / ')}</b></div>${progress(...values)}</div>`).join('')}</div><p class="kp-meta">DR-01 · Catch-up progress from your logged payments. CR-02 · Credit restoration. Formal milestones stay separate from estimated progress.</p></section>`
 }

 function badge(a,p){
   const r=record(p.date,a.id),verb=({reserve:'Set aside',saving:'Deposited',deficit:'Added'})[a.kind]||'Paid';
   const state=!r?'Log '+(a.kind==='bill'?'payment':a.kind==='reserve'?'reserve':a.kind==='saving'?'deposit':'amount'):r.status==='pending'?'Pending':r.amount<proposed(p,a)?'Partial':verb;
   return `<button type="button" class="kp-check ${r?r.status:''}" data-log="${a.id}" aria-label="${esc(state+' · '+a.name)}"><span>${full(p,a)?'✓':r?'•':''}</span>${state}${r?' · '+usd(r.amount):''}</button>`
 }
 function line(a,p){
   const l=p.lines[a.id]||{amount:p.save},rl=revised(p)?.lines[a.id];
    const body=proposed(p,a),actual=summary(p).lines[a.id];
   return `<div class="kp-row">
    <div class="kp-name"><b>${link(a.url,a.name)}</b><small>${l.due?'Due '+day(l.due):a.kind==='saving'?'Separate deposit':a.kind==='reserve'?'Set aside only':a.kind==='contribution'?'Target '+day(profile.daddyDue):'Check prior balance'}</small></div>
    <div class="kp-amount">${body?usd(body):'—'}${rl&&Math.abs(rl.difference)>.004?`<small>Original ${usd(rl.original)}</small>`:''}${(rl?.extra??l.extra)>0?`<small>Incl. ${usd(rl?.extra??l.extra)} extra</small>`:''}</div>
     <div class="kp-detail">${actual.confirmed?'':esc(a.verify)}${actual.confirmed||actual.pending?`<small>${usd(actual.remaining)} remaining to log${actual.pending?' · pending '+usd(actual.pending):''}</small>`:''}${actual.over?`<small class="kp-neg">${usd(actual.over)} over / outside plan</small>`:''}${(rl?.gap??l.gap)>0?`<small class="kp-neg">Projected uncovered in window · ${usd(rl?.gap??l.gap)}</small>`:''}${openingEstimate(a)}</div>
    <div>${badge(a,p)}</div></div>`
 }
 function week(){
   const p=selected,s=summary(p),items=[...accounts,savings];
   const active=items.filter(a=>proposed(p,a)>0||record(p.date,a.id)),rest=items.filter(a=>!active.includes(a));
   const r=revised(p),cash=[['Opening held',r?.opening??p.open],['Net paycheck',p.pay],['Other income',p.other],...(r?.plannedFunding?[['Planned extra funding (not received)',r.plannedFunding]]:[]),['Personal',-p.personal],['Bill cash',r?.pool??p.pool],['Bills & provisions',r?.bills??p.bills],['Closing held',r?.closing??p.held],['Cash variance',r?.cashVariance??p.free]];
    return `<article class="kp-panel"><div class="kp-kv"><h2>${p===periods[0]?'Opening period':'Wednesday'} · ${day(p.date)}</h2><button data-action="next">Next payday</button></div>
     ${p===periods[0]?'<p class="kp-meta">December 24 opening period. Log payments made after the opening snapshot.</p>':`<button class="kp-link" data-week="${esc(periods[0].date)}">Open ${day(periods[0].date)} opening period</button>`}
     <button class="kp-link" data-tab="accounts">View all bills &amp; goals</button></article>
     ${tracking(p,s)}
     ${adjustmentPanel(p)}
     <article class="kp-panel"><h2>Revised cash forecast</h2>
    <div class="kp-cash">${cash.map(([s,v])=>`<div><small>${s}</small><b>${usd(v)}</b></div>`).join('')}</div>
    <p class="kp-meta">${p.incomeDate?'Other income expected around '+day(p.incomeDate)+'. ':''}Payroll deductions are excluded. Future income is projected.</p>
     </article>
    <section class="kp-panel"><h2>Planned for this check</h2>
     <div class="kp-meta">Tap a linked name to open its official account portal. Log once after you pay. Reserves, deposits and checking corrections stay separate.</div>
     ${active.map(a=>line(a,p)).join('')||'<p>No new payments planned.</p>'}
      <details ${p===periods[0]||rest.some(a=>p.lines[a.id]?.gap>0||p.lines[a.id]?.due)?'open':''}><summary>Other creditors · ${rest.length} with no payment planned</summary>
     <p class="kp-meta">A dash means nothing was allocated. An outstanding bill can still require attention.</p>${rest.map(a=>line(a,p)).join('')}</details>
    </section>
    <section class="kp-panel"><h2>Through Tuesday</h2>
     <p><b class="kp-neg">${usd(revised(p)?.changed?revised(p).unpaid:p.openDue)} projected uncovered</b> · Includes outstanding water and prior bills. Estimate after planned credits; not a verified creditor statement.</p>
     <p class="kp-meta">Estimated delivery from this date · 4 bank days ${day(p.arrivals[1])} · 7 bank days ${day(p.arrivals[0])}. Confirm the route, cutoff and effective credit date with each payee.</p>
     <div class="kp-list">${[['Timing',p.timing],['Held for water',p.waterHold],['Future bills',revised(p)?.ahead??p.ahead],['Savings to date',revised(p)?.saved??p.saved],['Next goal',p.nextGoal]].map(([label,x])=>`<div><span>${label}</span><b>${usd(x)}</b></div>`).join('')}</div>
     <p class="kp-meta">Conditional reserve targets; cash shortfalls reduce projected discretionary reserves in priority order. A new savings deposit is included in savings to date; actual deposits are separately logged.</p>
    </section>${external()}`
 }
 function external(){
   return `<section class="kp-panel"><h2>Outside the bill pool</h2>${profile.outside.map(([name,due,amount,detail,url])=>`<details><summary>${link(url,name)} · ${esc(due)} · ${usd(amount)}</summary><p>${esc(detail)}</p></details>`).join('')}<p class="kp-meta">From the opening statements. Verify these separately. No second paycheck deduction.</p></section>`
 }
 function details(){
   const h=profile,p=selected,s=summary(p),loan=accounts.find(a=>a.featured),paid=confirmed(),savingBalance=newest('saving'),m=milestones();
   const savingLogged=savingBalance?round(savingBalance.balance+sum(paid.filter(x=>x.item==='saving'&&x.actual_date>savingBalance.actual_date),x=>x.amount)):sum(paid.filter(x=>x.item==='saving'),x=>x.amount);
   const applied=sum(accounts,conditionalApplied);
   const goalRows=[
    ['DR-01 · Clear arrears',usd(applied)+' estimated catch-up from your logged payments toward '+usd(h.target),m.clearDate,applied,h.target],
    ['DR-01 · First on-time cycle','Original target; on-time cycle remains a milestone',m.cleanDate],
    ['DR-02 · One month ahead',usd(h.buffer)+' reserve target; actual held balance not established',m.oneDate],
    ['DR-02 · Two months ahead',usd(h.stretch)+' cumulative reserve target; not an additional month-one amount',m.twoDate],
    ['DR-03 · Westlake payoff',loan?usd(position(loan))+' last known balance':'Balance not available',m.paidDate],
    ['DR-04 · Separate savings',usd(savingLogged)+' recorded toward '+usd(h.savings),m.saveDate,savingLogged,h.savings]
   ];
   const groups=[...new Set(accounts.map(a=>a.group||'Bills'))];
   const roadmapGroups=[['Credit above minimums',['c1','c2','c3','c4']],['Westlake extra',['a3']],['Separate savings',[]],['Santander extra',['a2']],['Ally extra',['a1']]];
   const revisedRoadmap=roadmapGroups.map(([name,ids])=>{let prior=0;const entries=periods.map(p=>{const r=revised(p),saved=r?.saved??p.saved,n=ids.length?sum(ids,id=>r?.lines[id]?.extra??p.lines[id]?.extra):Math.max(0,round(saved-prior));prior=saved;return {date:p.date,n}}).filter(x=>x.n>0);return [name,entries[0]?.date,entries[0]?.n??0,entries.at(-1)?.date,sum(entries,x=>x.n)]});
   const amountOrText=v=>typeof v==='number'?usd(v):esc(v??'—');
   const card=a=>{
    const l=p.lines[a.id],actual=s.lines[a.id],rl=revised(p)?.lines[a.id],known=newest(a.id),balance=position(a);
    return `<article class="kp-panel"><div class="kp-kv"><h3>${link(a.url,a.name)}</h3><span>${esc(a.statement)}</span></div>
     <div class="kp-cash">
      ${[['Opening statement / target',amountOrText(a.dueNow)],['Logged payments',usd(loggedFor(a))],['Estimated statement remainder',Number.isFinite(a.dueNow)?usd(Math.max(0,round(a.dueNow-loggedFor(a)))):'—'],['Estimated opening arrears left',usd(Math.max(0,round(a.opening-conditionalApplied(a))))],['Monthly plan',usd(a.monthly)],['Last known balance',usd(balance)],['Selected date estimate',usd(estimate(p,a))],['APR',a.apr?pct(a.apr):'Check statement'],['Revised period plan',usd(actual.planned)],['Projected uncovered in window',usd(rl?.gap??l.gap)],['Remaining to log',usd(actual.remaining)]].map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}
     </div>
     <div class="kp-meta">Cycle · ${esc(a.cycle)} · Balance ${known?'entered '+day(known.actual_date):'opening snapshot '+day(h.asof.slice(0,10))}${a.limit?' · Listed limit '+usd(a.limit)+(a.scope==='closed'?' (historical, closed account)':'')+' · Use '+pct(balance/a.limit):''}</div>
     <p>${esc(a.note)}${openingEstimate(a)}</p>
     <div class="kp-kv"><span>${usd(actual.confirmed)} confirmed · ${usd(actual.pending)} pending</span><span>${badge(a,p)}</span></div>
     <details><summary>Catch-up, reserves and milestones</summary><div class="kp-padded">
      <div class="kp-list">${[['Opening catch-up',usd(a.opening)],['Estimated applied to opening',usd(conditionalApplied(a))],['Estimated remaining from opening',usd(round(a.opening-conditionalApplied(a)))],['Starting balance',usd(a.start)],['Original reserve target · '+day(p.date),usd(l.reserve)]].map(([k,v])=>`<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
      ${a.reference?`<p>${esc(a.reference)}</p>`:''}
      ${a.markers?.map(([k,v,d])=>`<div class="kp-kv"><span>${esc(k)} · ${usd(v)}</span>${periods.some(p=>p.date===d)?jump(d):day(d)}</div>`).join('')||''}
     </div></details></article>`
   };
  return `<article class="kp-panel"><h2>Normal recovery budget</h2>
   <div class="kp-cash">${[['Bills per month',h.monthly],['Weekly average',h.weekly],['Personal per week',h.personal],['Check margin',h.margin],['Extra per month',h.extra]].map(([k,v])=>`<div><small>${k}</small><b>${usd(v)}</b></div>`).join('')}</div>
   <p class="kp-meta">Full-check margin before catch-up and one-time obligations. Monthly income enters only when cleared. Reduced checks are in the calendar.</p>
    </article>
    <section class="kp-panel"><h2>Wealth goals</h2><div class="kp-list">${goalRows.map(([label,detail,date,n,t])=>`<div><span><b>${esc(label)}</b><small>${esc(detail)}</small><small>Revised conditional forecast · ${day(date)}</small>${Number.isFinite(n)&&Number.isFinite(t)?progress(n,t):''}</span>${goalDate(date)}</div>`).join('')}</div><p class="kp-meta">DR-01–04 verified · ${h.wealth.join(' / ')}. Credit restoration · ${h.credit.join(' / ')} · CR-02 next · score target ${h.scoreTarget}. Milestone dates are estimates.</p></section>
    <section class="kp-panel"><h2>All creditor information</h2><p class="kp-meta">The same source as the workbook’s Bills and goals tab · ${stamp(h.asof)}. Select any period to see its payment record. Statement dues are snapshots; creditor balances can change.</p></section>
    ${groups.map(g=>`<h2>${esc(g)}</h2>${accounts.filter(a=>(a.group||'Bills')===g).map(card).join('')}`).join('')}
   <section class="kp-panel"><h2>Revised extra allocations</h2><p class="kp-meta">Conditional first and last extra allocations. The original goal targets and workbook remain preserved; issuer payoff and interest may change these estimates.</p>
   <div class="kp-scroll"><table><thead><tr><th>Goal</th><th>First payday</th><th>First amount</th><th>Total extra</th><th>Projected finish</th></tr></thead><tbody>
   ${revisedRoadmap.map(([k,d,v,end,total])=>`<tr><th>${esc(k)}</th><td>${goalDate(d)}</td><td>${usd(v)}</td><td>${usd(total)}</td><td>${goalDate(end)}</td></tr>`).join('')}
   </tbody></table></div></section>${external()}`
 }
 function journal(){
   return `<section class="kp-panel"><h2>Payment records</h2><p class="kp-meta">Latest entry per account and period. Your checkoffs count as paid and never initiate transfers. Edit the cumulative total for a period if another payment posts. Changes recalculate allocation forecasts, not lender balances.</p>
    ${all().sort((a,b)=>b.recorded_at.localeCompare(a.recorded_at)).map(r=>`<div class="kp-row"><div><b>${esc(account(r.item).name)}</b><small>Plan · ${jump(r.period)}</small></div><div><b>${usd(r.item.startsWith('snapshot.')?r.balance:r.amount)}</b><small>${day(r.actual_date)}</small></div><div class="kp-detail">${r.status==='pending'?'Pending':'Kay confirmed'} · ${stamp(r.recorded_at)}${r.applied?'<small>'+usd(r.applied)+' applied to opening</small>':''}${r.balance!=null&&!r.item.startsWith('snapshot.')?'<small>Balance '+usd(r.balance)+'</small>':''}</div><button data-log="${r.item}" data-period="${r.period}">Edit</button></div>`).join('')||'<p>No new checkoffs recorded since the opening snapshot.</p>'}</section>
    <article class="kp-panel"><h2>Previous activity</h2><p>Earlier payment records, account snapshots, alerts and tasks are still available. Older scheduled amounts are excluded from this plan.</p><button data-action="history">Open previous finance center</button><button data-action="project">Open project tasks</button></article>`
 }

 function render(keep=false){
   const top=keep?$('.kp-body')?.scrollTop:0;
    const main=tab==='dashboard'?dashboard():tab==='week'?week():tab==='accounts'?details():tab==='journal'?journal():calendar({periods,accounts,selected,record,summary,adjusted,usd,day,esc});
   host.innerHTML=header()+`<main class="kp-body">${notice?`<div class="kp-notice" role="status">${esc(notice)}</div>`:''}${banner()}${main}
    <footer><span>${link(profile.book,profile.source)} · v${profile.version} · ${stamp(profile.asof)}</span>
    <span>${link(profile.evidence,'Private evidence')} &nbsp; <button class="kp-link" data-action="reload">Refresh</button></span></footer></main>`;
   $('.kp-body').scrollTop=top||0;
   if(tab==='calendar'){
    const th=$('th[data-selected]'),vp=$('.kgrid-scroll');
    if(th&&vp)vp.scrollLeft+=th.getBoundingClientRect().left-vp.getBoundingClientRect().left-(vp.clientWidth+vp.querySelector('th').offsetWidth-th.offsetWidth)/2;
   }
 }
 function cancelEdit(){const id=edit?.a.id;edit=null;$('.kp-entry')?.remove();if(id)$('button[data-log="'+id+'"]')?.focus()}
 function entry(a,p){
  const snap=a.kind==='snapshot';
  const r=record(p.date,a.id),amount=snap?0:proposed(p,a),left=snap?0:round(Math.max(0,a.opening-totalApplied(a.id,p.date)));
  const action=({saving:'deposit',reserve:'reserve',deficit:'checking correction',contribution:'contribution'})[a.kind]||'payment';
  const done=({saving:'Deposited',reserve:'Set aside',deficit:'Added'})[a.kind]||'Paid';
  const duplicate=all().find(x=>x.item===a.id&&x.period!==p.date&&x.actual_date===eastern());
  edit={a,p,revision:(latest(p.date,a.id)?.revision||0)+1};
  host.insertAdjacentHTML('beforeend',`<dialog class="kp-entry" aria-label="Record ${esc(a.name)}"><form>
    <div class="kp-eyebrow">${day(p.date)} · ${snap?'Balance only':amount?'Plan '+usd(amount):'No amount planned'}</div>
    <h2>${esc(a.name)}</h2><p>${snap?'Enter the balance shown on your account. This records no payment or deposit. For savings, include deposits made through the end of that day.':'Record the exact '+action+' amount you already made. Save updates the revised plan; no money is transferred.'}</p>
    ${!snap&&p.date>eastern()?'<p class="kp-warn">Future payday selected. Only log an early transaction that already happened.</p>':''}
    ${duplicate?`<p class="kp-warn">Another record today under ${day(duplicate.period)}. Check for a duplicate before saving.</p>`:''}
    ${!snap&&r?'<p class="kp-warn">Editing this period replaces the recorded total. Include earlier partial amounts in the new total.</p>':''}
    <label>Status<select name="status"><option value="confirmed">${snap?'Balance':done}</option>${snap||a.kind==='reserve'?'':'<option value="pending" '+(r?.status==='pending'?'selected':'')+'>Submitted · pending</option>'}${r?'<option value="void">Undo this record</option>':''}</select></label>
    <div class="kp-fields">${snap?moneyInput('Account balance','balance',r?.balance??'').replace('name="balance"','required name="balance"'):moneyInput('Actual total paid this period','amount',r?.amount??'',true)}
    <label>Actual date · ET<input type="date" required name="actual_date" max="${eastern()}" min="${periods[0].date}" value="${r?.actual_date||eastern()}"></label></div>
    <details class="kp-optional"><summary>Optional payment details</summary>
     ${left>0?moneyInput('Of that total, applied to opening catch-up · up to '+usd(left),'applied',r?.applied||'')+'<small>Optional. If blank, the forecast assumes payments reduce the oldest outstanding amount first.</small>':''}
     ${p.lines[a.id]?.bal!=null?moneyInput('Issuer balance after posting · optional','balance',r?.balance??'')+'<small>Use the balance shown by the creditor. Leaving this blank keeps the last known figure from other records or the baseline.</small>':''}
    </details>
    <p class="kp-error" role="alert"></p>
    <div class="kp-kv"><button type="button" data-action="cancel">Cancel</button><button type="submit" class="kp-primary">Save &amp; recalculate</button></div>
   </form></dialog>`);
   const dialog=$('.kp-entry'),form=dialog.querySelector('form');
   dialog.showModal();dialog.addEventListener('cancel',e=>{e.preventDefault();if(!saving)cancelEdit()});
   const mode=()=>{const status=form.elements.status.value;
    for(const [selector,cond] of [['.kp-fields',status==='void'],['.kp-optional',status!=='confirmed']]){
      const group=dialog.querySelector(selector);group.hidden=cond;group.querySelectorAll('input').forEach(i=>i.disabled=cond)
    }
    form.querySelector('[type=submit]').textContent=status==='void'?'Confirm undo':snap?'Save balance':'Save & recalculate'
   };form.elements.status.onchange=mode;mode();
   form.onsubmit=async e=>{
    e.preventDefault();if(saving||!edit||owner!==user()?.id)return;
    const values=Object.fromEntries(new FormData(form)),status=values.status;
    const item={period:p.date,item:a.id,revision:edit.revision,status,amount:Number(values.amount||0),actual_date:values.actual_date||eastern(),applied:Number(values.applied||0),balance:values.balance?Number(values.balance):null};
    const fail=message=>{form.querySelector('.kp-error').textContent=message};
    if(item.applied>Math.min(left,item.amount))return fail('Applied amount exceeds the payment or remaining opening need.');
    if(item.actual_date>eastern()||item.actual_date<periods[0].date)return fail('Use the actual date within the tracking window.');
    const rev=turn;saving=true;form.querySelectorAll('button').forEach(b=>b.disabled=true);
    try{
      const res=await db.from('kay_finance_checks').insert(item).select('period,item,revision,status,amount,actual_date,applied,balance,recorded_at').single();
      if(rev!==turn||owner!==user()?.id)return;
      if(res.error||!res.data)throw res.error||Error('Not saved');
      map.set(key(p.date,a.id),res.data);
      adjusted=recalibrate(periods,accounts,record);
       notice=(status==='void'?'Record undone.':a.name+' · '+usd(snap?item.balance:item.amount)+(status==='pending'?' pending.':' recorded.'))+' '+usd(summary(p).remaining)+' remains in the revised plan for this period. Saved to your private plan; no money moved by Kay Command.';
      edit=null;render(true)
    }catch(err){if(rev===turn)fail(err?.code==='23505'?'This item changed elsewhere. Cancel and refresh to see the latest record.':'Save not confirmed. Cancel and refresh before retrying.')}
    finally{if(rev===turn){saving=false;form.querySelectorAll('button').forEach(b=>b.disabled=false)}}
   }
 }
 host.addEventListener('click',e=>{
   const b=e.target.closest('button');if(!b||saving)return;
   const {action,tab:page,step,log,period,week:date,snapshot}=b.dataset;
   if(action==='cancel')return cancelEdit();
   if(edit)return;
   if(action==='close')return close();
   if(action==='reload')return reload();
   if(action==='history'){close();historyView();return}
   if(!profile||loading)return;
   if(action==='project'){close();projectView();return}
   if(snapshot)return entry(account('snapshot.'+snapshot),periods.filter(p=>p.date<=eastern()).at(-1)||periods[0]);
   if(log)return entry(account(log),periods.find(p=>p.date===period)||selected);
   notice='';
   if(page)tab=page;
   else if(step)selected=periods[periods.indexOf(selected)+Number(step)]||selected;
   else if(date){selected=periods.find(p=>p.date===date)||selected;tab='week'}
   else if(action==='next')selected=nextPayday(periods,eastern());
   else return;
   render();
   if(page){const active=$('nav button[aria-pressed=true]');active?.focus({preventScroll:true});active?.scrollIntoView({inline:'nearest',block:'nearest'})}
 });
 host.addEventListener('change',e=>{
   if(e.target.matches('.kp-select select')&&!edit&&!loading){
    selected=periods.find(p=>p.date===e.target.value)||selected;notice='';render();$('.kp-select select').focus({preventScroll:true})
   }
 });
 return {open,clear,refresh:()=>{if(host.open&&!edit&&!saving)reload()}}
}

