// Read-only derived scenario over the private workbook snapshot and latest owner records.
// Amounts in integer cents. An owner log is not a lender receipt or bank available balance.
const cents=v=>v==null||!Number.isFinite(Number(v))?0:Math.round(Number(v)*100);
const money=v=>v/100;
const positive=n=>Math.max(0,n);
const priority=['a6','c1','c2','c3','c4','c5','a4','a5','a3','a2','a1','a7','a8','o1','o2','o3'];
const order=a=>{const n=priority.indexOf(a.id);return n<0?priority.length:n};
export function recalibrate(periods,accounts,record){
  const sorted=[...accounts].sort((a,b)=>order(a)-order(b));
  let changed=false,carry=0,prevGap={},prevOriginal={},prevBalance={},openingOriginal={},openingRevised={},advance={},firstChange=null;
  const lastLogged=periods.filter(p=>accounts.some(a=>['confirmed','pending'].includes(record(p.date,a.id)?.status))).at(-1)?.date;
  const byDate=new Map();
  for(const p of periods){
    const lines={},targets={},holdback={},adjustments=[];
    const originalBills=cents(p.bills);
    const funding=p.plannedFunding;
    const fundingValid=!funding||(funding.status==='conditional'&&Number.isFinite(funding.amount)&&Number.isFinite(funding.allocation)&&cents(funding.amount)>0&&cents(funding.allocation)>=0&&cents(funding.allocation)<=cents(funding.amount)&&accounts.some(a=>a.id===funding.to));
    const topup=funding&&fundingValid?cents(funding.amount):0;
    for(const a of accounts){
      const line=p.lines[a.id]||{},base=positive(cents(line.amount)),extra=Math.min(base,positive(cents(line.extra)));
      targets[a.id]=base;
      lines[a.id]={a,original:base,originalExtra:extra,originalGap:positive(cents(line.gap)),originalBalance:line.bal,base,extra,amount:base,gap:positive(cents(line.gap)),due:line.due};
    }
    let adjustmentInvalid=!fundingValid;
    for(const adj of p.adjustments||[]){
      const requested=cents(adj.amount);
      if(adj.status!=='conditional'||!Object.hasOwn(targets,adj.from)||!Object.hasOwn(targets,adj.to)||adj.from===adj.to||requested<=0||requested>targets[adj.from]){adjustmentInvalid=true;continue}
      const source=record(p.date,adj.from);
      const n=adj.mode==='remaining-after-confirmed'?(source?.status==='confirmed'?positive(targets[adj.from]-cents(source.amount)):0):requested;
      if(!n)continue;
      targets[adj.from]-=n;targets[adj.to]+=n;adjustments.push({...adj,amount:money(n)});
    }
    if(topup){targets[funding.to]+=cents(funding.allocation);adjustments.push({status:'conditional',to:funding.to,amount:funding.allocation,reason:funding.reason});}
    const fixed=accounts.some(a=>{
      const r=record(p.date,a.id);
      return r?.status==='confirmed'&&cents(r.amount)!==lines[a.id].original || r?.status==='pending'&&cents(r.amount)>lines[a.id].original;
    });
    if(fixed||adjustments.length||adjustmentInvalid){changed=true;firstChange??=p.date}
    const before=carry;
    const locked=lastLogged&&p.date<=lastLogged||adjustments.length>0;
    let budget=positive(originalBills+before+topup),fixedUse=0;
    for(const a of accounts){
      const l=lines[a.id],r=record(p.date,a.id),target=targets[a.id];
      l.target=target;
      l.need=positive(l.originalGap+l.original-l.originalExtra+(prevGap[a.id]??0)-(prevOriginal[a.id]??0));
      l.confirmed=r?.status==='confirmed'?positive(cents(r.amount)):0;
      l.pending=r?.status==='pending'?positive(cents(r.amount)):0;
      l.fixed=r?.status==='confirmed';
      // Confirmed means money Kay says she paid, not a certified application. Pending remains a cash commitment.
      if(l.fixed){l.amount=l.confirmed;l.extra=0;fixedUse+=l.amount;advance[a.id]=(advance[a.id]??0)+positive(l.confirmed-target)}
      else if(l.pending){l.amount=Math.max(target,l.pending);l.extra=0;fixedUse+=l.amount}
      else if(locked||!changed){l.amount=target;l.extra=Math.min(l.originalExtra,target);fixedUse+=target}
      else{l.amount=0;l.extra=0}
    }
    // Protect original gate/order for all remaining necessary payments.
    // Future weeks only: use conditional spare funds or planned debt extras on increased due exposure.
    // Do not raid held timing/water/bill/savings envelopes or change protected personal allowance.
    if(changed&&!locked){
      let available=positive(budget-fixedUse);
      for(const a of sorted){
        const l=lines[a.id];if(l.fixed||l.pending)continue;
        const base=Math.min(l.need,positive(l.target-l.originalExtra)),credit=Math.min(base,advance[a.id]??0);
        advance[a.id]=positive((advance[a.id]??0)-credit);
        l.advanceCredit=credit;
        const n=Math.min(base-credit,available);
        l.amount=n;available-=n;
      }
      for(const a of sorted){
        const l=lines[a.id];if(l.fixed||l.pending)continue;
        // Only incremental exposure created by the changed plan, not the original pre-existing shortfall.
        // Retain the weekly water cap and reserve/contribution instructions.
        if(a.id==='a6'||a.kind==='reserve'||a.kind==='contribution'||a.kind==='deficit')continue;
        const incremental=positive(l.need-l.originalGap-l.amount-(l.advanceCredit??0));
        const n=Math.min(incremental,available);l.amount+=n;available-=n;
      }
      // The same workbook already sequences the debt/utilization goals; no new targets.
      for(const a of sorted){
        const l=lines[a.id];if(l.fixed||l.pending)continue;
        const balanceCap=Number.isFinite(l.originalBalance)?positive(cents(l.originalBalance)+l.original+(prevBalance[a.id]??0)-l.amount):l.originalExtra;
        const n=Math.min(l.originalExtra,balanceCap,available);l.amount+=n;l.extra=n;available-=n;
      }
    }
    let revised=0,unpaid=0,remaining=0,confirmedTotal=0,pendingTotal=0,extraDeferred=0,openingVariance=0;
    for(const a of accounts){
      const l=lines[a.id],paymentForDue=l.pending?0:Math.min(l.need,positive(l.amount-l.extra));
      // Existing baseline gaps are unchanged before the first changed allocation.
      l.gap=changed?positive(l.need-paymentForDue):l.originalGap;
      if(l.pending&&!changed)l.gap=l.originalGap; // pending already distinguished in the original tracking view
      prevGap[a.id]=l.gap;prevOriginal[a.id]=l.originalGap;
      revised+=l.amount;unpaid+=l.gap;remaining+=positive(l.amount-l.confirmed);confirmedTotal+=l.confirmed;pendingTotal+=l.pending;
      extraDeferred+=positive(l.originalExtra-l.extra);
      // Baseline debt balances are not lender amounts. Only provide a projected cash-payment variance;
      // do not assume that an extra payment reduces principal or carries an installment forward.
      const balanceDelta=(prevBalance[a.id]??0)+l.original-l.amount;
      prevBalance[a.id]=balanceDelta;
      // Conditional first-to-opening allocation; confirmed lender application remains a separate ledger fact.
      const opening=positive(cents(a.opening));
      openingOriginal[a.id]=Math.min(opening,(openingOriginal[a.id]??0)+(a.kind==='reserve'?0:l.original));
      openingRevised[a.id]=Math.min(opening,(openingRevised[a.id]??0)+(a.kind==='reserve'||l.pending?0:l.amount));
      openingVariance+=openingOriginal[a.id]-openingRevised[a.id];
      l.projectedBalanceVariance=money(balanceDelta);
      const original=l.original,origExtra=l.originalExtra,originalGap=l.originalGap;
      lines[a.id]={original:money(original),originalExtra:money(origExtra),originalGap:money(originalGap),amount:money(l.amount),extra:money(l.extra),gap:money(l.gap),confirmed:money(l.confirmed),pending:money(l.pending),remaining:money(positive(l.amount-l.confirmed)),difference:money(l.amount-original),projectedBalanceVariance:l.projectedBalanceVariance,projectedBalance:Number.isFinite(l.originalBalance)?money(positive(cents(l.originalBalance)+balanceDelta)):null,openingRemaining:money(positive(opening-openingRevised[a.id])),advanceCredit:money(l.advanceCredit??0)};
    }
    carry=before+originalBills+topup-revised;
    const close=cents(p.held)+carry;
    const reserveReduction=positive(-carry);
    const afterNext=positive(reserveReduction-cents(p.nextGoal));
    const saved=positive(cents(p.saved)-afterNext),ahead=positive(cents(p.ahead)-positive(afterNext-cents(p.saved)));
    const result={date:p.date,changed,openingGap:money(positive(cents(p.uncoveredOpening)+openingVariance)),ahead:money(ahead),saved:money(saved),months:p.ahead>0?Math.max(0,p.months*ahead/cents(p.ahead)):0,adjustments,adjustmentInvalid,originalBills:p.bills,bills:money(revised),remaining:money(remaining),confirmed:money(confirmedTotal),pending:money(pendingTotal),opening:money(cents(p.open)+before),pool:money(cents(p.pool)+before+topup),plannedFunding:money(topup),closing:money(close),cashVariance:money(carry),unassigned:money(positive(carry)),fundingGap:money(positive(-close)),unpaid:money(unpaid),extraDeferred:money(extraDeferred),lines};
    byDate.set(p.date,result);
  }
  return {byDate,changed,firstChange};
}
