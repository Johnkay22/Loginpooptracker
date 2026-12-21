// Build 36: a logged-out survival time that makes the top 10 can be posted after signing up.
// The game module is tested against a stand-in for the database; the page wiring, the sign-in page and the database
// change file are checked as text. (The database functions were tested on the live database in a transaction that
// was rolled back, and are applied with the migration.)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createBoard,SESSION_KEY,SUPABASE_URL,SUPABASE_ANON_KEY,CLAIM_KEY,CLAIM_MS} from '../dist/leaderboard.mjs';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const repo=path.join(root,'..','..');
const RUN='0f8c2b1e-7a6d-4c3b-9e21-5a4f3d2c1b0a',RUN2='1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const SESSION={access_token:'t',refresh_token:'r',user:{id:'u-1'}};
// A small stand-in for localStorage.
const memory=(session=null)=>{const m=new Map();if(session)m.set(SESSION_KEY,JSON.stringify(session));
 return {m,getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)};};
// A stand-in for the guest web requests: answers by function name.
const server=answers=>{const calls=[];const f=async(url,o)=>{const name=url.split('/rpc/')[1];calls.push([name,JSON.parse(o.body),o.headers]);
 const a=answers[name];if(a===undefined)return {ok:false};return {ok:true,json:async()=>typeof a==='function'?a(JSON.parse(o.body)):a};};f.calls=calls;return f;};
let clock=1_000_000;const now=()=>clock;

// 1. Logged out, top 10 time: the run gets an id at the start, the server checks the time at the end and holds it.
{const storage=memory(),fetcher=server({overtime_guest_start_run:RUN,overtime_guest_finish_run:{held:true,rank:4,seconds:432.2}});
 let libraryLoads=0;
 const b=createBoard({build:36,storage,fetcher,now,client:()=>{libraryLoads++;return Promise.reject(new Error('no'));}});
 assert.equal(await b.startRun(),RUN);
 const r=await b.submitRun({seconds:432.249,kills:1802.9,level:31,bosses:2});
 assert.deepEqual(r,{posted:false,reason:'signed_out',qualifies:true,rank:4,seconds:432.2,claim:RUN});
 assert.deepEqual(fetcher.calls.map(c=>c[0]),['overtime_guest_start_run','overtime_guest_finish_run']);
 assert.deepEqual(fetcher.calls[1][1],{p_run:RUN,p_seconds:432.2,p_kills:1802,p_level:31,p_bosses:2,p_build:36});
 assert.equal(fetcher.calls[0][2].apikey,SUPABASE_ANON_KEY,'plain requests with the public key');
 assert.equal(libraryLoads,0,'guests still never load the database library');
 const held=b.pendingClaim();assert.equal(held.id,RUN);assert.equal(held.seconds,432.2);assert.equal(held.until,clock+CLAIM_MS);
 assert.equal(CLAIM_MS,30*60*1000,'held for 30 minutes');
 // The id works once: a second finish without a new start sends nothing.
 assert.deepEqual(await b.submitRun({seconds:500,kills:1,level:2,bosses:0}),{posted:false,reason:'signed_out'});assert.equal(fetcher.calls.length,2);
 // After 30 minutes the device forgets it too.
 clock+=CLAIM_MS+1;assert.equal(b.pendingClaim(),null);assert.equal(storage.m.has(CLAIM_KEY),false);clock=1_000_000;}

// 2. Logged out, not top 10 (or rejected, or offline): nothing is held and the end screen says not posted.
for(const answer of [{held:false,reason:'not_top_10',rank:14},{held:false,reason:'rejected'},undefined]){
 const storage=memory(),fetcher=server({overtime_guest_start_run:RUN,overtime_guest_finish_run:answer});
 const b=createBoard({storage,fetcher,now});await b.startRun();
 const r=await b.submitRun({seconds:60,kills:10,level:3,bosses:0});
 assert.equal(r.posted,false);assert.equal(r.reason,'signed_out');assert.ok(!r.qualifies&&!r.claim);assert.equal(b.pendingClaim(),null);}
{const b=createBoard({storage:memory(),fetcher:async()=>{throw new Error('offline');},now});
 assert.equal(await b.startRun(),null,'offline at the start: no id, the game plays as before');
 assert.deepEqual(await b.submitRun({seconds:60,kills:10,level:3,bosses:0}),{posted:false,reason:'signed_out'});}

// 3. Several held times: all are kept, the best still good is the one to post, and the link carries the new run.
{const storage=memory();let id=RUN2,secs=300;
 const fetcher=server({overtime_guest_start_run:()=>id,overtime_guest_finish_run:()=>({held:true,rank:5,seconds:secs})});
 const b=createBoard({storage,fetcher,now});
 storage.setItem(CLAIM_KEY,JSON.stringify({id:RUN,seconds:432.2,rank:4,until:clock+60000}));
 await b.startRun();const r=await b.submitRun({seconds:300,kills:10,level:3,bosses:1});
 assert.equal(r.claim,RUN2,'the link carries the run that just ended (held a full 30 minutes)');
 assert.equal(b.pendingClaim().id,RUN,'the better time waiting comes first');
 assert.deepEqual(JSON.parse(storage.getItem(CLAIM_KEY)).map(c=>c.id),[RUN,RUN2],'both kept');
 // Codex review on PR 161: the better one runs out first; the newer one is still there.
 clock+=60001;assert.equal(b.pendingClaim().id,RUN2);assert.deepEqual(JSON.parse(storage.getItem(CLAIM_KEY)).map(c=>c.id),[RUN2]);clock=1_000_000;}

// 4. Signed in afterwards: the held time is posted once, through the signed-in library.
{const storage=memory(SESSION),calls=[];
 storage.setItem(CLAIM_KEY,JSON.stringify({id:RUN,seconds:432.2,rank:4,until:clock+60000}));
 const fake={rpc:async(name,args)=>{calls.push([name,args]);return {data:{posted:true,rank:3,best:432.2,seconds:432.2},error:null};}};
 const b=createBoard({storage,now,client:async()=>fake,fetcher:async()=>{throw new Error('signed-in players do not use guest requests');}});
 assert.deepEqual(await b.claimPending(),{posted:true,rank:3,best:432.2,seconds:432.2});
 assert.deepEqual(calls,[['overtime_claim_guest_run',{p_run:RUN}]]);
 assert.equal(b.pendingClaim(),null,'claimed once, then forgotten');assert.equal(await b.claimPending(),null);}
// The best one has expired on the server: the next best is posted instead.
{const storage=memory(SESSION),calls=[];
 storage.setItem(CLAIM_KEY,JSON.stringify([{id:RUN,seconds:432.2,until:clock+5000},{id:RUN2,seconds:300,until:clock+CLAIM_MS}]));
 const fake={rpc:async(name,args)=>{calls.push(args.p_run);return {data:args.p_run===RUN?{posted:false,reason:'expired'}:{posted:true,rank:5,best:300,seconds:300},error:null};}};
 const b=createBoard({storage,now,client:async()=>fake});
 assert.deepEqual(await b.claimPending(),{posted:true,rank:5,best:300,seconds:300});
 assert.deepEqual(calls,[RUN,RUN2]);assert.equal(b.pendingClaim(),null);}
// Every held time expired: the answer says so (the game shows the expired message) and nothing is left.
{const storage=memory(SESSION);storage.setItem(CLAIM_KEY,JSON.stringify([{id:RUN,seconds:432.2,until:clock+5000}]));
 const b=createBoard({storage,now,client:async()=>({rpc:async()=>({data:{posted:false,reason:'expired'},error:null})})});
 assert.deepEqual(await b.claimPending(),{posted:false,reason:'expired'});assert.equal(b.pendingClaim(),null);}
// Can't reach the board: the time stays held for the next visit.
{const storage=memory(SESSION);storage.setItem(CLAIM_KEY,JSON.stringify({id:RUN,seconds:432.2,until:clock+60000}));
 const b=createBoard({storage,now,client:async()=>({rpc:async()=>({data:null,error:new Error('down')})})});
 assert.deepEqual(await b.claimPending(),{posted:false,reason:'offline'});assert.equal(b.pendingClaim().id,RUN);}
// Still logged out: nothing is sent.
{const storage=memory();storage.setItem(CLAIM_KEY,JSON.stringify({id:RUN,seconds:432.2,until:clock+60000}));
 const b=createBoard({storage,now,client:()=>{throw new Error('should not load');}});assert.equal(await b.claimPending(),null);}

// 5. The id from the sign-in link is remembered; junk is ignored, and a matching held time keeps its details.
{const storage=memory(),b=createBoard({storage,now});
 b.rememberClaim('not-an-id');assert.equal(b.pendingClaim(),null);
 b.rememberClaim('<script>');assert.equal(b.pendingClaim(),null);
 b.rememberClaim(RUN);assert.equal(b.pendingClaim().id,RUN);assert.equal(b.pendingClaim().until,clock+CLAIM_MS);
 storage.setItem(CLAIM_KEY,JSON.stringify({id:RUN,seconds:432.2,until:clock+5000}));b.rememberClaim(RUN);assert.equal(b.pendingClaim().seconds,432.2);
 storage.setItem(CLAIM_KEY,'{broken');assert.equal(b.pendingClaim(),null);}

// 6. An email sign-in link lands on the game with the login in the address: the library is loaded to save it.
{let loads=0;const lib={auth:{getSession:async()=>({data:{session:{user:{id:'u-1'}}}})}};
 const b=createBoard({storage:memory(),client:async()=>{loads++;return lib;}});
 assert.equal(await b.signInFromUrl({hash:'',search:''}),false);assert.equal(loads,0,'plain visits load nothing');
 assert.equal(await b.signInFromUrl({hash:'#access_token=abc&refresh_token=def',search:''}),true);
 assert.equal(await b.signInFromUrl({hash:'',search:'?code=xyz'}),true);
 const already=createBoard({storage:memory(SESSION),client:async()=>{throw new Error('no');}});assert.equal(await already.signInFromUrl({hash:'#access_token=a',search:''}),false);}

// 7. The page: the end screen offers SIGN UP TO POST IT only for a held time, and the link carries the run id.
const app=fs.readFileSync(path.join(root,'dist/app.mjs'),'utf8'),html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8'),css=fs.readFileSync(path.join(root,'dist/style.css'),'utf8');
assert.ok(html.includes('<a id="endClaim" class="end-claim" href="auth.html?next=on-the-clock" hidden><b>SIGN UP TO POST IT</b>'));
assert.ok(css.includes('.end-claim[hidden]{display:none}'));
assert.ok(app.includes("label('YOUR TIME QUALIFIES FOR THE LEADERBOARD'+(r.rank?' · '+ordinal(r.rank):''));"));
assert.ok(app.includes("a.href='auth.html?next=on-the-clock&claim='+encodeURIComponent(r.claim);a.hidden=false;"));
assert.ok(app.includes("if(!r||!r.qualifies||!r.claim){label('NOT POSTED · LOG IN BEFORE YOUR NEXT RUN');return;}"));
assert.ok(app.includes("$('endBoard').hidden=!g.endless;$('endClaim').hidden=true;"),'hidden on every new end screen');
assert.ok(app.includes("board.rememberClaim(c);q.delete('claim');history.replaceState("),'the id is taken off the address');
assert.ok(app.includes('claimHeldTime();'));
// The email sign-in is finished on every visit, not only when a time is held (Codex review on PR 161).
assert.ok(app.includes("function claimHeldTime(){\n board.signInFromUrl().then(signed=>{if(signed)refreshWho();return board.pendingClaim()?board.claimPending():null;})"));
assert.ok(!/—/.test(app.slice(app.indexOf('function claimHeldTime'),app.indexOf('claimHeldTime();')))&&!/—/.test(html));

// 8. The sign-in page: back to the game with the claim, for Google and email links alike; only a real id passes.
const auth=fs.readFileSync(path.join(repo,'auth.html'),'utf8');
assert.ok(auth.includes('emailRedirectTo: afterSignInUrl()'));
const src=auth.slice(auth.indexOf('function appRedirectUrl()'),auth.indexOf('/* =========================================='));
const run=search=>{const ctx={URL,URLSearchParams,APP_URL:'app.html',window:{location:{href:'https://www.poopprofit.com/auth.html'+search,search}}};vm.runInNewContext(src+';out=afterSignInUrl();',ctx);return ctx.out;};
assert.equal(run('?next=on-the-clock&claim='+RUN),'https://www.poopprofit.com/on-the-clock?claim='+RUN);
assert.equal(run('?next=on-the-clock'),'https://www.poopprofit.com/on-the-clock');
assert.equal(run('?next=on-the-clock&claim=%22%3E%3Cscript%3E'),'https://www.poopprofit.com/on-the-clock','junk is dropped');
assert.equal(run('?claim='+RUN),'https://www.poopprofit.com/app.html','no game, no claim: the app as before');
assert.equal(run('?next=https://evil.example'),'https://www.poopprofit.com/app.html');

// 9. The database change: locked-down table, guests can start and finish runs but never claim, same time checks.
const sql=fs.readFileSync(path.join(repo,'supabase/migrations/20261220110000_on_the_clock_guest_claim.sql'),'utf8');
assert.match(sql,/alter table public\.overtime_guest_runs enable row level security;/);
assert.match(sql,/revoke all on table public\.overtime_guest_runs from anon, authenticated;/);
assert.ok(!/create policy/i.test(sql));
for(const fn of ['overtime_guest_start_run','overtime_guest_finish_run','overtime_claim_guest_run'])assert.match(sql,new RegExp('create or replace function public\\.'+fn+'\\([^)]*\\)[\\s\\S]*?security definer\\s+set search_path = public, pg_temp'),fn+' pins its search path');
assert.match(sql,/revoke all on function public\.overtime_claim_guest_run\(uuid\) from public, anon;/);
assert.match(sql,/grant execute on function public\.overtime_claim_guest_run\(uuid\) to authenticated;/);
assert.ok(!/grant execute on function public\.overtime_claim_guest_run[^;]*anon/.test(sql),'guests cannot claim');
assert.match(sql,/v_secs > 1200 or v_secs > v_elapsed \+ 20/,'same 20 minute cap and real-time check as signed-in runs');
assert.match(sql,/v_ok := v_rank <= 10;/,'held only when it makes the top 10');
assert.match(sql,/interval '30 minutes'/);
assert.ok(!/\b(drop|truncate|alter table public\.(?!overtime_guest_runs))/i.test(sql),'nothing existing is changed');
console.log('PASS: a logged-out top 10 time is checked by the server and held 30 minutes, the end screen offers to sign up and post it, sign-in (Google or email) comes back to the game with it, and it posts once.');
