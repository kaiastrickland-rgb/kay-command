import { createHash, createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';

const COOKIE='__Host-kay_browser_approval';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest=s=>createHash('sha256').update(s).digest('hex');

export function createHandler({env=process.env, request=fetch, now=Date.now, random=randomBytes}={}){
  return async (req,res)=>{
    const send=(status,data)=>res.status(status).json(data);
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    if(req.method!=='POST'){
      res.setHeader('Allow','POST');
      return send(405,{error:'Method not allowed'});
    }
    const {KAY_DEVICE_APPROVAL_ORIGIN:origin,KAY_USER_ID:owner,SUPABASE_URL:base,
      SUPABASE_SERVICE_ROLE_KEY:key}=env;
    if(!origin || !owner || !base || !key) return send(503,{error:'Browser approval is not enabled here yet.'});
    if(req.headers.origin!==origin || req.headers['sec-fetch-site']!=='same-origin' ||
       req.headers['content-type']?.split(';')[0]!=='application/json')
      return send(403,{error:'Open Kay Command directly and retry.'});
    let body;
    try{body=typeof req.body==='string' ? JSON.parse(req.body) : req.body;}
    catch{return send(400,{error:'Invalid request'});}
    if(!body || typeof body!=='object' || Array.isArray(body))return send(400,{error:'Invalid request'});
    const {action,id}=body;
    const matchId=typeof id==='string' && uuid.test(id);
    const cookie=secret=>res.setHeader('Set-Cookie',
      COOKIE+'='+secret+'; Path=/; Max-Age='+(secret?300:0)+'; Secure; HttpOnly; SameSite=Strict');
    const db=async(path,{method='GET',data,token=key}={})=>{
      const response=await request(base.replace(/\/$/,'')+path,{
        method,redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},
        body:data===undefined?undefined:JSON.stringify(data)
      });
      if(!response.ok){
        if(path==='/auth/v1/user' && [401,403].includes(response.status))return null;
        throw new Error('Browser approval dependency error');
      }
      return response.json();
    };
    const table=(filters={},select='id,label,expires_at')=>'/rest/v1/kay_browser_approval?'+
      new URLSearchParams({select,origin:'eq.'+origin,expires_at:'gt.'+new Date(now()).toISOString(),...filters});
    try{
      if(action==='start'){
        const forwarded=req.headers['x-vercel-forwarded-for'];
        const ip=typeof forwarded==='string'?forwarded.split(',')[0].trim():'';
        const network=createHmac('sha256',key).update('kay-browser-approval:'+ (isIP(ip)?ip:'unknown')).digest('hex');
        const secret=random(32).toString('hex');
        const [approval]=await db('/rest/v1/rpc/kay_start_browser_approval',{method:'POST',data:{
          p_origin:origin,p_browser_hash:digest(secret),p_network_hash:network
        }});
        if(!approval)return send(429,{error:'Too many recent requests. Try again in a few minutes.'});
        cookie(secret);
        return send(201,approval);
      }
      if(['list','approve','deny'].includes(action)){
        const token=req.headers.authorization;
        if(typeof token!=='string' || !/^Bearer [\w.-]+$/.test(token) ||
           (await db('/auth/v1/user',{token:token.slice(7)}))?.id!==owner)
          return send(403,{error:'Only Kay can approve a browser from a signed-in dashboard.'});
        if(action==='list'){
          const pending=await db(table({status:'eq.pending',order:'created_at.desc',limit:'30'}));
          return send(200,{pending});
        }
        if(!matchId)return send(400,{error:'Invalid request'});
        const [row]=await db(table({id:'eq.'+id,status:'eq.pending'}),{
          method:'PATCH',data:{status:action==='approve'?'approved':'denied'}
        });
        return row?send(200,{ok:true}):send(409,{error:'This request was already handled or expired.'});
      }
      if(action==='check' && matchId){
        const raw=typeof req.headers.cookie==='string'?req.headers.cookie:'';
        const secret=raw.split(/;\s*/).find(c=>c.startsWith(COOKIE+'='))?.slice(COOKIE.length+1);
        if(!secret || !/^[a-f0-9]{64}$/.test(secret))return send(410,{error:'This request expired. Start again.'});
        const scope={id:'eq.'+id,browser_hash:'eq.'+digest(secret)};
        const [row]=await db(table(scope,'status'));
        if(!row || !['pending','approved'].includes(row.status)){
          cookie('');
          return send(410,{error:row?.status==='denied'?'Kay declined this request.':'This request expired. Start again.'});
        }
        if(row.status==='pending')return send(200,{status:'pending'});
        // Compare-and-set under the database row lock. Concurrent polls cannot both claim.
        const [claim]=await db(table({...scope,status:'eq.approved'},'id'),{
          method:'PATCH',data:{status:'claimed'}
        });
        if(!claim)return send(409,{error:'This request was already used. Start again if needed.'});
        cookie('');
        const account=await db('/auth/v1/admin/users/'+encodeURIComponent(owner));
        if(account?.id!==owner || !account.email) throw new Error('Owner account is unavailable');
        const link=await db('/auth/v1/admin/generate_link',{method:'POST',data:{type:'magiclink',email:account.email}});
        const hash=link?.hashed_token || link?.properties?.hashed_token;
        if(typeof hash!=='string' || !hash)throw new Error('No one-time token');
        return send(200,{status:'approved',token_hash:hash});
      }
      return send(400,{error:'Invalid request'});
    }catch{
      // Do not log provider responses, email, access token, or one-time credential.
      return send(503,{error:'Browser approval is temporarily unavailable. Try again later.'});
    }
  };
}

export default createHandler();
