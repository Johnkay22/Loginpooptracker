// Game stats for /admin: anonymous per-browser player id, exact run times to the Poop Profit database,
// never from a dev machine or a PR preview, never throws, and the timer pop-up shares the same player id.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createStats,playerId,visitSource,isLocal,newId,PLAYER_KEY} from '../dist/stats.mjs';
import {SESSION_KEY,SUPABASE_URL} from '../dist/leaderboard.mjs';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const repo=path.resolve(root,'..','..');
const read=(...p)=>fs.readFileSync(path.join(...p),'utf8');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const memory=(init={})=>{const m={...init};return {getItem:k=>k in m?m[k]:null,setItem:(k,v)=>{m[k]=String(v);},m};};

// 1. Player id: made once, kept, replaced if junk, survives blocked storage.
{const s=memory();const a=playerId(s);assert.match(a,UUID);assert.equal(playerId(s),a);assert.equal(s.m[PLAYER_KEY],a);
 const junk=memory({[PLAYER_KEY]:'not-an-id'});assert.match(playerId(junk),UUID);assert.notEqual(junk.m[PLAYER_KEY],'not-an-id');
 const blocked={getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');}};const b=playerId(blocked);assert.match(b,UUID);assert.equal(playerId(blocked),b);
 assert.match(newId(),UUID);}

// 2. Where a visit came from.
assert.equal(visitSource({search:'?from=timer'},'https://www.poopprofit.com/app.html'),'timer');
assert.equal(visitSource({search:''},'https://www.poopprofit.com/'),'site');
assert.equal(visitSource({search:''},'https://poopprofit.com/app.html'),'site');
assert.equal(visitSource({search:''},'https://www.reddit.com/r/x'),'outside');
assert.equal(visitSource({search:''},''),'direct');
assert.equal(visitSource({search:''},'nonsense'),'direct');

// 3. Never sends from a dev machine or a PR preview page.
assert.equal(isLocal({protocol:'file:',hostname:'',pathname:'/x'}),true);
assert.equal(isLocal({protocol:'http:',hostname:'localhost',pathname:'/'}),true);
assert.equal(isLocal({protocol:'https:',hostname:'www.poopprofit.com',pathname:'/pr-preview/pr-160/on-the-clock.html'}),true);
assert.equal(isLocal({protocol:'https:',hostname:'www.poopprofit.com',pathname:'/on-the-clock'}),false);
{const calls=[];const st=createStats({local:true,storage:memory(),fetcher:(...a)=>{calls.push(a);return Promise.resolve({status:204});}});
 assert.equal(await st.send('page_open',{source:'direct'}),false);assert.equal(calls.length,0);}

// 4. Guests: anon key, exact seconds, run id, build, signed_in false, nothing personal.
{const calls=[];const storage=memory();
 const st=createStats({build:35,local:false,storage,fetcher:(url,opt)=>{calls.push({url,opt});return Promise.resolve({status:204});}});
 assert.equal(await st.send('run_end',{mode:'survival',result:'lost',seconds:201.4,kills:388},'run-1'),true);
 const {url,opt}=calls[0];const body=JSON.parse(opt.body);
 assert.equal(url,SUPABASE_URL+'/rest/v1/rpc/game_log_event');assert.equal(opt.method,'POST');assert.equal(opt.keepalive,true);
 assert.equal(opt.headers.Authorization,'Bearer '+opt.headers.apikey);
 assert.deepEqual(body,{p_event:'run_end',p_player:storage.m[PLAYER_KEY],p_run:'run-1',p_data:{mode:'survival',result:'lost',seconds:201.4,kills:388,build:35,signed_in:false}});
 assert.ok(!/email|username|user_id/.test(opt.body));}

// 5. Signed in: sends the login token so Johnny's runs can be left out; a stale login falls back to the anon key.
{const calls=[];const storage=memory({[SESSION_KEY]:JSON.stringify({access_token:'tok',user:{id:'u1',email:'a@b.c'}})});
 const st=createStats({local:false,storage,fetcher:(url,opt)=>{calls.push(opt);return Promise.resolve({status:calls.length===1?401:204});}});
 assert.equal(await st.send('run_start',{mode:'survival'},'r'),true);
 assert.equal(calls.length,2);assert.equal(calls[0].headers.Authorization,'Bearer tok');assert.notEqual(calls[1].headers.Authorization,'Bearer tok');
 assert.equal(JSON.parse(calls[0].body).p_data.signed_in,true);assert.ok(!calls[0].body.includes('a@b.c')&&!calls[0].body.includes('u1'));}

// 6. Never throws: network down, fetch throwing, fetch missing.
{const st=createStats({local:false,storage:memory(),fetcher:()=>Promise.reject(new Error('offline'))});assert.equal(await st.send('page_open'),false);
 const st2=createStats({local:false,storage:memory(),fetcher:()=>{throw new Error('boom');}});assert.equal(await st2.send('page_open'),false);}

// 7. The game sends the four events in the right places.
const app=read(root,'dist','app.mjs');
assert.match(app,/import \{createStats,newId,visitSource\} from '\.\/stats\.mjs';/);
assert.ok(app.includes("const stats=createStats({build:BUILD});stats.send('page_open',{source:visitSource()});"));
assert.ok(app.includes("history.replaceState(null,'',location.pathname+location.hash)"),'?from=timer is taken off the address');
assert.ok(app.includes("g.statsRun=newId();stats.send('run_start',{mode:modeName(g.stage),hard:g.difficulty===1,start_weapon:progress.start},g.statsRun);"));
assert.ok(app.includes("stats.send('run_end',{mode:modeName(g.stage),result:won?'won':'lost',seconds:Math.round(g.t*10)/10,kills:g.kills,level:g.level,bosses:g.bossesBeaten||0,killed_by:killedByName(g.killedBy),evolutions:Object.values(g.weapons).filter(l=>l===6).length},g.statsRun);"));
assert.ok(app.includes("stats.send('howto',{detail:action,first_run:!!howThen,step:howAt+1});"));
assert.ok(app.indexOf("stats.send('run_start'")>app.indexOf('function begin()')&&app.indexOf("stats.send('run_end'")>app.indexOf('function finish('));

// 8. The timer pop-up uses the same player id, logs every button, and tags the trip to the game.
const site=read(repo,'app.html');
assert.ok(site.includes('function logGameFunnel(eventName)')&&site.includes('var key = "pp_game_player"'));
assert.equal(PLAYER_KEY,'pp_game_player');
for(const e of ['shown','play','later','dismiss'])assert.ok(site.includes(`trackCoreEvent("core_overtime_invite_${e}"); logGameFunnel("invite_${e}");`),e);
assert.equal((site.match(/logGameFunnel\("invite_dismiss"\)/g)||[]).length,2);
assert.ok(site.includes('window.location.href = "on-the-clock?from=timer";'));
assert.ok(/logGameFunnel[\s\S]{0,400}pr-preview/.test(site),'pop-up stats skip previews');

// 9. The database side: the migration only accepts known events, and /admin reads through the Johnny-only function.
const sql=read(repo,'supabase','migrations','20261208120000_on_the_clock_game_stats.sql');
assert.ok(sql.includes("'page_open','run_start','run_end','howto',")&&sql.includes("'invite_shown','invite_play','invite_later','invite_dismiss'"));
assert.ok(sql.includes('revoke all on public.game_events from anon, authenticated;'));
assert.ok(sql.includes("if auth.uid() is distinct from 'c2fc8f44-0ba7-4120-87fb-18cac7de63b8'::uuid then"));
assert.ok(read(repo,'admin.html').includes('admin_game_stats'),'/admin shows the game stats');

// 10. The privacy page explains it.
const privacy=read(repo,'privacy.html');
assert.ok(privacy.includes('random game ID')&&privacy.includes('exact length'));
console.log('stats ok');
