import assert from 'node:assert/strict';
import {recalibrate} from './adaptive-plan.js';
const accounts=[{id:'a2',kind:'bill'},{id:'a7',kind:'bill'},{id:'c3',kind:'bill'}];
const line=(amount,gap,extra=0)=>({amount,gap,extra,bal:null});
const period=(date,lines,held=0,open=0)=>({date,lines,held,open,pool:Object.values(lines).reduce((n,x)=>n+x.amount,held),bills:Object.values(lines).reduce((n,x)=>n+x.amount,0)});
const original=[
period('2030-01-01',{a7:line(100,0),a2:line(0,120),c3:line(0,0)}),
period('2030-01-08',{a7:line(0,75),a2:line(25,195),c3:line(20,0,20)}),
period('2030-01-15',{a7:line(100,0),a2:line(50,145),c3:line(5,0,5)})
];
const before=JSON.stringify(original);let m=new Map();const record=(d,id)=>m.get(d+'/'+id);
const run=(periods=original)=>recalibrate(periods,accounts,record);
const at=(p,i)=>p.byDate.get(original[i].date);
assert.equal(run().changed,false);
assert.equal(at(run(),0).bills,100);
assert.equal(at(run(),1).bills,45);
m.set('2030-01-01/a7',{status:'confirmed',amount:48});
let a=run();
assert.equal(at(a,0).remaining,0);assert.equal(at(a,0).unassigned,52);
assert.equal(at(a,1).pool,97);assert.equal(at(a,1).lines.a7.amount,52);
assert.equal(at(a,1).lines.a7.gap,75);
assert.equal(at(a,1).cashVariance,0);
const revised=structuredClone(original);
revised[0].adjustments=[{status:'conditional',from:'a7',to:'a2',amount:52,mode:'remaining-after-confirmed'}];
a=run(revised);
assert.equal(at(a,0).lines.a7.amount,48);assert.equal(at(a,0).lines.a2.amount,52);
assert.equal(at(a,0).remaining,52);assert.equal(at(a,0).bills,100);
assert.equal(at(a,0).lines.a2.gap,68);
assert.equal(at(a,1).lines.a7.amount,20);assert.equal(at(a,1).lines.c3.amount,0);assert.equal(at(a,1).extraDeferred,20);
m.set('2030-01-01/a7',{status:'confirmed',amount:49.01});
assert.equal(at(run(revised),0).lines.a2.amount,50.99);
m.set('2030-01-01/a2',{status:'confirmed',amount:50});
assert.equal(at(run(revised),0).unassigned,.99);
assert.equal(at(run(revised),0).confirmed,99.01);
m.set('2030-01-01/a2',{status:'confirmed',amount:51});
assert.equal(at(run(revised),0).fundingGap,.01);
m.clear();assert.equal(at(run(revised),0).lines.a2.amount,0);
m.set('2030-01-01/a7',{status:'pending',amount:48});
assert.equal(at(run(revised),0).confirmed,0);assert.equal(at(run(revised),0).lines.a2.amount,0);
assert.equal(JSON.stringify(original),before);
console.log('PASS: cent-exact change, conditional remaining allocation, correction, undo, pending, future reflow, protected extras priority, cash-gap warning; original plan immutable');
// Confirmed excess against a reallocation reduces the same creditor's next projected allocation.
const base2=[
period('2030-02-01',{a7:line(100,0),a2:line(0,150),c3:line(0,0)}),
period('2030-02-08',{a7:line(0,50),a2:line(60,100),c3:line(0,0)})
];
base2[0].adjustments=[{status:'conditional',from:'a7',to:'a2',amount:50,mode:'remaining-after-confirmed'}];
const advanceRecord=(d,id)=>d===base2[0].date&&id==='a7'?{status:'confirmed',amount:50}:d===base2[0].date&&id==='a2'?{status:'confirmed',amount:75}:null;
const rr=recalibrate(base2,accounts,advanceRecord);
assert.equal(rr.byDate.get(base2[0].date).bills,125);
assert.equal(rr.byDate.get(base2[1].date).lines.a2.amount,35);
console.log('PASS: same-creditor advance offsets the next projected allocation once');

const topupBase=[
period('2031-01-01',{a7:line(100,0),a2:line(0,100),c3:line(0,0)}),
period('2031-01-08',{a7:line(0,100),a2:line(40,60),c3:line(60,0)})
];
const rec=(d,id)=>d===topupBase[0].date&&id==='a7'?{status:'confirmed',amount:105}:null;
const p=topupBase[1];
p.adjustments=[{status:'conditional',from:'a2',to:'a7',amount:40}];
p.plannedFunding={status:'conditional',amount:65,allocation:60,to:'a7'};
const f=recalibrate(topupBase,accounts,rec).byDate.get(p.date);
assert.equal(f.plannedFunding,65);
assert.equal(f.pool,160);assert.equal(f.bills,160);assert.equal(f.closing,0);
assert.equal(f.lines.a7.amount,100);assert.equal(f.lines.a7.gap,0);assert.equal(f.confirmed,0);
p.plannedFunding={status:'conditional',amount:15,allocation:60,to:'a7'};
assert.equal(recalibrate(topupBase,accounts,rec).byDate.get(p.date).adjustmentInvalid,true);
console.log('PASS: conditional top-up offsets prior overage exactly once, funds intended bill, is not paid, rejects invalid input');
