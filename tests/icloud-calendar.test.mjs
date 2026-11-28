import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import handler,{parseCalendarData} from '../api/icloud-calendar.js';

const marker='TEST ONLY | Sample rehearsal';
const fixture=['BEGIN:VEVENT','UID:fixture-1','SUMMARY:'+marker,'DTSTART;TZID=America/New_York:20261130T183000','DTEND;TZID=America/New_York:20261130T190000','LOCATION:Example Room','DESCRIPTION:KAY SMART EVENT\\nWear: blue\\nBring: sample ',
  ' document\\nArrival: 6:15 at the east door\\nParking: Lot B\\n&lt;img src=x&gt;','END:VEVENT'].join('\r\n');

test('legacy feed does not expose notes, account identity, or new date fields',()=>{
  const [legacy]=parseCalendarData(fixture,'Work');
  assert.equal(legacy.start,'2026-11-30T18:30:00');
  assert.equal('description' in legacy,false);
  assert.equal('timezone' in legacy,false);
});

test('owner event preserves folded notes and resolves Eastern wall time to an instant',()=>{
  const [e]=parseCalendarData(fixture,'Work',true);
  assert.equal(e.start,'2026-11-30T23:30:00.000Z');
  assert.equal(e.end,'2026-12-01T00:00:00.000Z');
  assert.equal(e.timezone,'America/New_York');
  assert.match(e.description,/KAY SMART EVENT\nWear: blue\nBring: sample document\nArrival: 6:15 at the east door/);
});

test('UTC, date-only, floating, and ambiguous DST clock values stay distinct',()=>{
  const cases=[
    ['DTSTART:20261130T233000Z','UTC','2026-11-30T23:30:00.000Z',false],
    ['DTSTART;VALUE=DATE:20261130',null,'2026-11-30',true],
    ['DTSTART:20261130T183000',null,'2026-11-30T18:30:00',false],
    ['DTSTART;TZID=America/New_York:20261101T013000',null,'2026-11-01T01:30:00',false],
    ['DTSTART;TZID=America/New_York:20260308T023000',null,'2026-03-08T02:30:00',false],
  ];
  for(const [line,zone,start,allDay] of cases){
    const [e]=parseCalendarData(fixture.replace(/^DTSTART.*$/m,line),'Work',true);
    assert.deepEqual([e.timezone,e.start,e.all_day],[zone,start,allDay]);
  }
});

function response(){
  return {code:0,body:null,setHeader(){},status(code){this.code=code;return this;},json(body){this.body=body;return this;}};
}

test('owner check denies anonymous and non-owner requests before fetching private calendar',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(String(url),'https://supabase.example/auth/v1/user');
    return Response.json({id:'other',email_confirmed_at:'confirmed'});
  });
  process.env.SUPABASE_URL='https://supabase.example';
  process.env.SUPABASE_SERVICE_ROLE_KEY='fake-key';
  process.env.KAY_USER_ID='owner';
  const request={method:'GET',query:{details:'1'}};
  for(const headers of [{},{authorization:'Bearer wrong-user'}]){
    const res=response();
    await handler({...request,headers},res);
    assert.equal(res.code,401);
    assert.equal('events' in res.body,false);
  }
  assert.equal(globalThis.fetch.mock.callCount(),1);
});

test('owner-only handler returns private details; the public response never includes them',async t=>{
  Object.assign(process.env,{SUPABASE_URL:'https://supabase.example',SUPABASE_SERVICE_ROLE_KEY:'mock-key',KAY_USER_ID:'owner',ICLOUD_APPLE_ID:'mock@example.com',ICLOUD_APP_PASSWORD:'mock-password'});
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(String(url).endsWith('/auth/v1/user')){
      assert.equal(opts.headers.Authorization,'Bearer owner-session');
      return Response.json({id:'owner',email_confirmed_at:'confirmed'});
    }
    if(String(url)==='https://caldav.icloud.com/')return new Response('<d:current-user-principal><d:href>/p/</d:href></d:current-user-principal>');
    if(String(url).endsWith('/p/'))return new Response('<c:calendar-home-set><d:href>/home/</d:href></c:calendar-home-set>');
    if(String(url).endsWith('/home/'))return new Response('<d:response><d:href>/work/</d:href><d:displayname>Work</d:displayname><c:calendar/></d:response>');
    if(String(url).endsWith('/work/'))return new Response('<c:calendar-data>'+fixture+'</c:calendar-data>');
    throw Error('Unexpected mock URL');
  });
  const ev=async query=>{
    const res=response();
    await handler({method:'GET',query,headers:{authorization:'Bearer owner-session'}},res);
    assert.equal(res.code,200);
    assert.equal('account' in res.body,false);
    return res.body.events[0];
  };
  assert.equal('description' in await ev({}),false);
  assert.match((await ev({details:'1'})).description,/Arrival: 6:15/);
});

test('rendered event details show labeled notes and escape embedded markup',async()=>{
  const ui=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const src=ui.slice(ui.indexOf('function calendarDetailMarkup'),ui.indexOf('function renderCalendar'));
  const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const [e]=parseCalendarData(fixture,'Work',true);
  const html=vm.runInNewContext(src+';calendarDetailMarkup(event)',{event:e,esc});
  for(const wanted of ['Wear:</strong> blue','Bring:</strong> sample document','Arrival / prep:</strong> 6:15','Parking:</strong> Lot B','America/New_York','Test only','&lt;img'])assert.ok(html.includes(wanted),wanted);
  assert.ok(!html.includes('<img'));
});
