// Game stats for poopprofit.com/admin. Sends a few anonymous events (page open, run start and end, How to Play)
// to the Poop Profit database through game_log_event() (supabase/migrations/20261208120000_on_the_clock_game_stats.sql).
// Each browser gets a random player id kept in local storage under PLAYER_KEY (app.html's timer pop-up uses the same
// key, so a tap on "Play" can be matched to the run that follows). No account, email or username is sent.
// Everything here fails quietly: blocked, offline or slow, the game plays exactly the same.
import {SUPABASE_URL,SUPABASE_ANON_KEY,SESSION_KEY,sessionUser} from './leaderboard.mjs';

export const PLAYER_KEY='pp_game_player';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function newId(){
 try{if(globalThis.crypto&&typeof globalThis.crypto.randomUUID==='function')return globalThis.crypto.randomUUID();}catch{}
 return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return (c==='x'?r:(r&3|8)).toString(16);});
}

// The browser's player id, made on first use. Falls back to a per-page id if storage is blocked.
let pageId=null;
export function playerId(storage=globalThis.localStorage){
 try{let id=storage&&storage.getItem(PLAYER_KEY);if(!UUID.test(id||'')){id=newId();storage.setItem(PLAYER_KEY,id);}return id;}
 catch{return pageId||(pageId=newId());}
}

// Where this visit came from: the timer pop-up adds ?from=timer; otherwise the site, somewhere else, or nowhere.
export function visitSource(loc=globalThis.location,referrer=globalThis.document&&globalThis.document.referrer){
 try{if(new URLSearchParams(loc.search).get('from')==='timer')return 'timer';}catch{}
 if(!referrer)return 'direct';
 try{const host=new URL(referrer).hostname;return /(^|\.)poopprofit\.com$/i.test(host)?'site':'outside';}catch{return 'direct';}
}

// Never sends from a developer's own machine or a pull request preview page, so test runs stay out of the numbers.
export function isLocal(loc=globalThis.location){
 try{return loc.protocol==='file:'||/^(localhost|127\.0\.0\.1|\[::1\])$/.test(loc.hostname)||/\/pr-preview\//.test(loc.pathname);}catch{return true;}
}

// The signed-in player's login token, so the server can tell Johnny's own runs apart. null for guests.
function accessToken(storage){
 try{const raw=JSON.parse(storage.getItem(SESSION_KEY));const s=raw&&raw.currentSession||raw;return s&&s.access_token||null;}catch{return null;}
}

export function createStats({build=0,storage=globalThis.localStorage,fetcher=(...a)=>globalThis.fetch(...a),local=isLocal()}={}){
 const post=(body,token)=>fetcher(SUPABASE_URL+'/rest/v1/rpc/game_log_event',{method:'POST',keepalive:true,
  headers:{'Content-Type':'application/json',apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+(token||SUPABASE_ANON_KEY)},body:JSON.stringify(body)});
 return {
  // Resolves when sent (or given up on); never throws.
  send(event,data={},run=null){
   if(local)return Promise.resolve(false);
   try{
    const user=sessionUser(storage),token=user?accessToken(storage):null;
    const body={p_event:event,p_player:playerId(storage),p_run:run,p_data:{...data,build,signed_in:!!user}};
    // A signed-in player's login can go stale; if the server turns it down, send the same event without it.
    return post(body,token).then(r=>r&&r.status===401&&token?post(body,null):r).then(()=>true,()=>false);
   }catch{return Promise.resolve(false);}
  },
 };
}
