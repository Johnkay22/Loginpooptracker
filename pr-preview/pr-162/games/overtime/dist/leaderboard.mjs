// Build 23: survival leaderboard. Talks to the Poop Profit database through server functions
// (supabase/migrations/20261115110043_overtime_survival_leaderboard.sql). The game never touches the table.
// Build 36: logged-out runs get a run id too, and a top 10 time is held 30 minutes so it can be posted after signing
// up (supabase/migrations/20261220110000_on_the_clock_guest_claim.sql).
//   - Guests can read the board. That is a plain web request; no extra script is loaded for them.
//   - Signed-in players (the same sign-in as the rest of poopprofit.com) get a run id when a survival run
//     starts and hand it back with their time when it ends. The server decides whether it is a new best.
// Everything here fails quietly: with no connection the game plays exactly as before.
export const SUPABASE_URL='https://ukfboxemqwuwkvfglzfq.supabase.co';
// The site's public browser key, the same one app.html uses. It only allows what the database rules allow.
export const SUPABASE_ANON_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InVrZmJveGVtcXd1d2t2ZmdsemZxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA3MDk0OTQsImV4cCI6MjA5NjI4NTQ5NH0.nXvi3ZEimwuZHfWR2DZlxX1YYzrdMe_UvZa6NkKN4Og';
export const SESSION_KEY='sb-'+new URL(SUPABASE_URL).hostname.split('.')[0]+'-auth-token';
// Build 36: a logged-out top 10 time is held on the server for 30 minutes so it can be posted after signing up.
export const CLAIM_KEY='pp-otc-claim';
export const CLAIM_MS=30*60*1000;
const RUN_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIBRARY='https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2'; // same script the site already loads

// The signed-in user, read from where the site's sign-in keeps it. null for guests.
export function sessionUser(storage=globalThis.localStorage){
 try{const raw=storage&&storage.getItem(SESSION_KEY);if(!raw)return null;const s=JSON.parse(raw),sess=s&&s.currentSession||s;return sess&&sess.access_token&&sess.user&&sess.user.id?sess.user:null;}catch{return null;}
}
let libraryClient=null;
// Loads the site's database library once, only for signed-in players, so their sign-in stays fresh.
function defaultClient(){
 if(!libraryClient)libraryClient=new Promise((resolve,reject)=>{
  const ready=()=>{try{resolve(globalThis.supabase.createClient(SUPABASE_URL,SUPABASE_ANON_KEY));}catch(e){reject(e);}};
  if(globalThis.supabase&&globalThis.supabase.createClient)return ready();
  const tag=document.createElement('script');tag.src=LIBRARY;tag.async=true;tag.onload=ready;tag.onerror=()=>{libraryClient=null;reject(new Error('library did not load'));};document.head.append(tag);
 });
 return libraryClient;
}
export function createBoard({build=0,client=defaultClient,storage=globalThis.localStorage,fetcher=(...a)=>globalThis.fetch(...a),now=()=>Date.now()}={}){
 let run=null;
 const signedIn=()=>!!sessionUser(storage);
 const numbers=(id,{seconds,kills,level,bosses})=>({p_run:id,p_seconds:Math.round(seconds*10)/10,p_kills:Math.floor(kills),p_level:Math.floor(level),p_bosses:Math.floor(bosses),p_build:build});
 // Logged-out calls are plain web requests with the public key, the same way guests read the board.
 const guestRpc=async(name,args)=>{const res=await fetcher(SUPABASE_URL+'/rest/v1/rpc/'+name,{method:'POST',headers:{'Content-Type':'application/json',apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+SUPABASE_ANON_KEY},body:JSON.stringify(args)});
  if(!res.ok)throw new Error('board unavailable');return await res.json();};
 // Build 36: held times waiting to be claimed on this device, each kept 30 minutes from its own run. Every one is
 // kept (best first when claiming), so a better time that runs out first never costs the player a newer one.
 const readClaims=()=>{try{const raw=storage.getItem(CLAIM_KEY);if(!raw)return [];const v=JSON.parse(raw);
  return (Array.isArray(v)?v:v&&v.id?[v]:[]).filter(c=>c&&RUN_ID.test(String(c.id))&&Number(c.until)>now());}catch{return [];}};
 const byBest=(a,b)=>(Number(b.seconds)||0)-(Number(a.seconds)||0);
 const writeClaims=list=>{try{if(list.length)storage.setItem(CLAIM_KEY,JSON.stringify(list.sort(byBest).slice(0,5)));else storage.removeItem(CLAIM_KEY);}catch{}};
 const holdClaim=({id,seconds=null,rank=null})=>{if(!RUN_ID.test(String(id)))return;
  writeClaims([...readClaims().filter(c=>c.id!==String(id)),{id:String(id),seconds,rank,until:now()+CLAIM_MS}]);};
 const dropClaim=id=>writeClaims(readClaims().filter(c=>c.id!==id));
 // The best held time still in its 30 minutes (expired ones are cleared on the way).
 const pendingClaim=()=>{const list=readClaims();writeClaims(list);return list.sort(byBest)[0]||null;};
 return {
  signedIn,
  pendingClaim,
  // The sign-in page sends players back with ?claim=<id> (it may open in another browser than the run was played in,
  // so the id travels with the link). The server decides whether it is still good.
  rememberClaim(id){if(readClaims().some(c=>c.id===String(id)))return;holdClaim({id});},
  // After signing in: post the best held time. If the server says that one has expired (or can't be claimed), the
  // next best is tried. Resolves to the server's answer {posted, reason, rank, best, seconds}, {posted:false,
  // reason:'offline'} when it cannot be reached (the times stay held), or null with nothing to claim.
  async claimPending(){if(!signedIn()||!pendingClaim())return null;let last=null;
   try{const c=await client();
    for(let p=pendingClaim();p;p=pendingClaim()){const {data,error}=await c.rpc('overtime_claim_guest_run',{p_run:p.id});if(error)throw error;
     last=data||{posted:false,reason:'unknown_run'};
     if(last.reason==='expired'||last.reason==='unknown_run'||last.reason==='not_qualified'){dropClaim(p.id);continue;}
     writeClaims([]);return last;}
    return last;}
   catch{return {posted:false,reason:'offline'};}},
  // An email sign-in link lands here with the login in the address. Loading the library saves it the same way
  // app.html does, so the player counts as signed in. Resolves true when that happened.
  async signInFromUrl(loc=globalThis.location){
   try{if(signedIn()||!loc||!(/[#&]access_token=/.test(loc.hash||'')||/[?&]code=/.test(loc.search||'')))return false;
    const c=await client();const {data}=await c.auth.getSession();return !!(data&&data.session);}catch{return false;}},
  // Build 30: checks the login is still good (the library refreshes it if it can) and looks up the player's
  // name. Resolves to {signedIn, name}. Offline or slow (over `wait` ms) counts as signed in with no name, so a
  // flaky connection never blocks a run.
  who(wait=2500){if(!signedIn())return Promise.resolve({signedIn:false,name:null});
   const look=client().then(async c=>{const {data}=await c.auth.getSession();const s=data&&data.session;if(!s)return {signedIn:false,name:null};
    let name=null;try{const r=await c.from('profiles').select('username').eq('user_id',s.user.id).maybeSingle();name=r&&r.data&&r.data.username||null;}catch{}
    return {signedIn:true,name};}).catch(()=>({signedIn:true,name:null}));
   return Promise.race([look,new Promise(r=>setTimeout(()=>r({signedIn:signedIn(),name:null}),wait))]);},
  // Get the library ready ahead of the first run so starting a run is quick.
  warm(){if(signedIn())client().catch(()=>{});},
  // Call when a survival run starts. Resolves to the run id, or null for guests and when offline.
  // Build 36: logged-out players get a run id too (overtime_guest_start_run), so a top 10 time can be checked the
  // same way and claimed after signing up. Resolves to the run id, or null when offline.
  startRun(){run=null;
   if(!signedIn()){const mine=run={id:null,guest:true};
    return guestRpc('overtime_guest_start_run',{}).then(id=>{mine.id=typeof id==='string'?id:null;return mine.id;}).catch(()=>null);}
   const mine=run={id:null};
   return client().then(c=>c.rpc('overtime_start_run')).then(({data,error})=>{if(error)throw error;mine.id=data||null;return mine.id;}).catch(()=>null);},
  // Call when that run ends. Resolves to {posted, rank, best, reason}; never throws.
  // A logged-out run resolves to {posted:false, reason:'signed_out', qualifies, rank, claim}: when the server says the
  // time makes the top 10, it is held for 30 minutes and `claim` is the id to post it with after signing up.
  async submitRun({seconds,kills,level,bosses}){const mine=run;run=null;
   if(mine&&mine.guest){if(!mine.id)return {posted:false,reason:'signed_out'};
    try{const d=await guestRpc('overtime_guest_finish_run',numbers(mine.id,{seconds,kills,level,bosses}));
     if(!d||!d.held)return {posted:false,reason:'signed_out',qualifies:false,rank:d&&d.rank||null};
     // Kept alongside any other held times; signing in posts the best one still good. The sign-up link carries
     // this run, which the end screen promises is held for 30 minutes (and works from another browser).
     holdClaim({id:mine.id,seconds:Number(d.seconds),rank:d.rank});
     return {posted:false,reason:'signed_out',qualifies:true,rank:d.rank,seconds:Number(d.seconds),claim:mine.id};}
    catch{return {posted:false,reason:'signed_out'};}}
   if(!signedIn())return {posted:false,reason:'signed_out'};
   if(!mine||!mine.id)return {posted:false,reason:'offline'};
   try{const c=await client();const {data,error}=await c.rpc('overtime_submit_run',numbers(mine.id,{seconds,kills,level,bosses}));if(error)throw error;return data||{posted:false,reason:'offline'};}
   catch{return {posted:false,reason:'offline'};}},
  // The top times as [{place, username, best_seconds, is_me}]. Throws when the board cannot be reached.
  async top(limit=10){
   if(signedIn()){const c=await client();const {data,error}=await c.rpc('overtime_leaderboard',{p_limit:limit});if(error)throw error;return data||[];}
   return guestRpc('overtime_leaderboard',{p_limit:limit});},
 };
}
