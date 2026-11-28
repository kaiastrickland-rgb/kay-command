import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../api/browser-approval.js';
const owner='f2ca3489-5ca8-454c-a45f-cbb8ce132c89';
const id='19d98c62-424f-4a13-9fe9-4010c1842c7e';
const origin='https://example.test';
const cookieName='__Host-kay_browser_approval';
const now=Date.parse('2026-11-28T19:00Z');
const expires_at=new Date(now+300000).toISOString();
const label='2062FBD1';
function setup({enabled=true,limited=false}={}){
 let row, minted=0, time=now;
 const request=async(url,options)=>{
   const u=new URL(url), data=options.body&&JSON.parse(options.body), method=options.method;
   const reply=(body,status=200)=>new Response(JSON.stringify(body),{status});
   if(u.pathname.endsWith('/rpc/kay_start_browser_approval')){
     assert.match(data.p_browser_hash,/^[a-f0-9]{64}$/);
     assert.match(data.p_network_hash,/^[a-f0-9]{64}$/);
     assert.equal(data.p_origin,origin);
     if(limited)return reply([]);
     row={id,label,expires_at,browser_hash:data.p_browser_hash,status:'pending'};
     return reply([{id,label,expires_at}]);
   }
   if(u.pathname==='/auth/v1/user'){
     const token=options.headers.Authorization;
     return token==='Bearer signed-in-owner'?reply({id:owner}):token==='Bearer other-user'?reply({id:'other'}):reply({},401);
   }
   if(u.pathname.startsWith('/auth/v1/admin/users/'))return reply({id:owner,email:'kay@example.test'});
   if(u.pathname==='/auth/v1/admin/generate_link'){
     assert.equal(row.status,'claimed');assert.equal(data.type,'magiclink');
     minted++;return reply({hashed_token:'one-time-test-credential'});
   }
   assert.equal(u.pathname,'/rest/v1/kay_browser_approval');
   const q=u.searchParams;
   if(!row || q.get('origin')!=='eq.'+origin ||
      Date.parse(q.get('expires_at').slice(3))>=Date.parse(row.expires_at) ||
      ['status','id','browser_hash'].some(k=>q.has(k) && q.get(k)!=='eq.'+row[k]))return reply([]);
   if(method==='PATCH')row.status=data.status;
   return reply([Object.fromEntries(q.get('select').split(',').map(k=>[k,row[k]]))]);
 };
 const handler=createHandler({now:()=>time,request,env:{
   KAY_DEVICE_APPROVAL_ORIGIN:enabled?origin:'',KAY_USER_ID:owner,
   SUPABASE_URL:'https://db.example.test',SUPABASE_SERVICE_ROLE_KEY:'test-key'
 }});
 const call=async(action,{requestId,token,cookie,from=origin,site='same-origin',method='POST'}={})=>{
   const out={headers:{}};
   await handler({method,headers:{origin:from,'sec-fetch-site':site,'content-type':'application/json',
     ...(token?{authorization:'Bearer '+token}:{}),...(cookie?{cookie}:{})},body:{action,id:requestId}},
    {setHeader:(k,v)=>out.headers[k]=v,status(s){out.status=s;return this;},json(body){out.body=body;}});
   assert.equal(out.headers['Cache-Control'],'private, no-store');
   return out;
 };
 return {call,minted:()=>minted,expire:()=>time=now+300001};
}
const parseCookie=r=>r.headers['Set-Cookie'].split(';')[0];
test('must explicitly enable; reject cross-origin, foreign fetch context, and unsupported method',async()=>{
 assert.equal((await setup({enabled:false}).call('start')).status,503);
 const {call}=setup();
 assert.equal((await call('start',{from:'https://other.test'})).status,403);
 assert.equal((await call('start',{site:'cross-site'})).status,403);
 assert.equal((await call('start',{method:'GET'})).status,405);
});
test('only the signed-in owner lists or approves; no sensitive fields in labels',async()=>{
 const {call}=setup();
 const started=await call('start');
 assert.deepEqual(started.body,{id,label,expires_at});
 assert.match(started.headers['Set-Cookie'],/Max-Age=300; Secure; HttpOnly; SameSite=Strict/);
 assert.equal((await call('list')).status,403);
 assert.equal((await call('approve',{token:'other-user',requestId:id})).status,403);
 assert.deepEqual((await call('list',{token:'signed-in-owner'})).body,{pending:[{id,label,expires_at}]});
});
test('one authorized browser receives one verification token only after approval',async()=>{
 const {call,minted}=setup();
 const cookie=parseCookie(await call('start'));
 assert.deepEqual((await call('check',{requestId:id,cookie})).body,{status:'pending'});
 assert.equal(minted(),0);
 assert.equal((await call('approve',{requestId:id,token:'signed-in-owner'})).status,200);
 assert.equal((await call('check',{requestId:id,cookie:cookieName+'='+'4'.repeat(64)})).status,410);
 const checks=await Promise.all([call('check',{requestId:id,cookie}),call('check',{requestId:id,cookie})]);
 assert.equal(checks.filter(r=>r.body.token_hash==='one-time-test-credential').length,1);
 assert.equal(minted(),1);
 assert.equal((await call('check',{requestId:id,cookie})).status,410);
});
test('declined and expired requests never mint a credential',async()=>{
 let d=setup();
 const cookie=parseCookie(await d.call('start'));
 assert.equal((await d.call('deny',{requestId:id,token:'signed-in-owner'})).status,200);
 assert.equal((await d.call('check',{requestId:id,cookie})).status,410);
 assert.equal(d.minted(),0);
 d=setup();
 const late=parseCookie(await d.call('start'));
 d.expire();
 assert.equal((await d.call('approve',{requestId:id,token:'signed-in-owner'})).status,409);
 assert.equal((await d.call('check',{requestId:id,cookie:late})).status,410);
 assert.equal(d.minted(),0);
});
test('request throttling does not set a credential cookie',async()=>{
 const r=await setup({limited:true}).call('start');
 assert.equal(r.status,429);
 assert.equal(r.headers['Set-Cookie'],undefined);
});
