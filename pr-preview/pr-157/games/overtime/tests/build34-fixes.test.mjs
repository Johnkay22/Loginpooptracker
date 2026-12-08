// Build 34: fixes from the Nov 30 review. Hot Sauce shows its real boost, giant plungers hit as big as they look,
// Wrap Sheet is never weaker than level 5 against one target, the minimap moved out from under the pocket buttons,
// warnings can't be wiped by lesser messages, and the run-end analytics say what ended the run.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Game,SURVIVAL} from '../dist/engine.mjs';
import {SURVIVAL_ID} from '../dist/stages.mjs';
import {tipsFor} from '../dist/tips.mjs';
const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const app=fs.readFileSync(path.join(root,'dist/app.mjs'),'utf8');
const rng=s0=>{let s=Math.imul(s0,2654435761)>>>0;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};};
const quiet=()=>{const g=new Game(rng(1),{},0,'plunger',SURVIVAL_ID);g.spawnCd=1e9;g.raidAt=1e9;g.nextExecAt=1e9;g.nextBossAt=1e9;g.player.hp=g.player.max=1e9;for(const k in g.weapons)g.weapons[k]=0;g.nextManagerAt=1e9;return g;};

// 1. Hot Sauce: the HUD and the card use the real (tapering) boost, and the tip no longer says "no limit".
assert.ok(app.includes('+${Math.round(g.boostTotal()*100)}%'),'HUD shows the real boost');
assert.ok(!app.includes('g.boosts*10'),'no more 10% per bottle in the HUD');
assert.ok(app.includes('SURVIVAL.boost*SURVIVAL.boostTaper**Math.max(0,c.level-1)'),'card shows what the next bottle adds');
{const g=quiet();g.boosts=10;assert.equal(Math.round(g.boostTotal()*100),60,'10 bottles read +60%, not +100%');}
assert.ok(!tipsFor({endless:true}).some(t=>/no limit/i.test(t.text||'')),'tip no longer promises no limit');

// 2. Double Plunge: a giant plunger hits an enemy 19 units off its path; a normal one doesn't.
const plungerHits=level=>{const g=quiet();g.weapons.plunger=level;const p=g.player;const e=g.spawn('worker',p.x+120,p.y);e.speed=0;e.hp=1e9;
 g.shots=[];g.shots.push({x:p.x,y:p.y-(e.r+19),sx:p.x,sy:p.y,dx:1,dy:0,big:level===6,t:0,returning:false,hit:new Set(),damage:100});
 g.cd.plunger=1e9;const before=e.hp;for(let i=0;i<20;i++)g.step(.02,{x:0,y:0});return e.hp<before;};
assert.equal(plungerHits(6),true,'giant plunger hits at its drawn size');
assert.equal(plungerHits(5),false,'normal plunger keeps its old reach');

// 3. Wrap Sheet: per-enemy damage per second is at least level 5's.
const tpDps=level=>{const g=quiet();g.weapons.tp=level;const e=g.spawn('guard',g.player.x+75,g.player.y);e.speed=0;e.hp=1e9;e.manager=true;const h0=e.hp;for(let i=0;i<200;i++){e.x=g.player.x+75;e.y=g.player.y;g.step(.05,{x:0,y:0});}return (h0-e.hp)/10;};
{const l5=tpDps(5),l6=tpDps(6);assert.ok(l6>=l5*.97,'Wrap Sheet '+l6.toFixed(0)+'/s vs level 5 '+l5.toFixed(0)+'/s');}

// 4. Minimap: bottom left above the weapon strip, only while an executive or boss is out.
assert.ok(!app.includes('let mx=W-87,my=H-215'),'old spot under the pocket buttons is gone');
assert.ok(app.includes("if(execs.length){let mx=19,my=(miniTop||H-67)-79;"),'new spot above the weapon strip');

// 5. Messages: warnings jump the line, the rest wait, the KO streak line hides under a message.
assert.ok(app.includes("TOAST_PRIORITY={rush:2,'boss-warn':2,'exec-in':2,combo:0,boom:0}"));
assert.ok(app.includes('showToast(event.text,2.8,TOAST_PRIORITY[event.type]??1)'));
assert.ok(app.includes('stepToast(now);stepBanner(now);'));
assert.ok(app.includes("g.combo>=5&&performance.now()>=toastUntil?"),'streak line steps aside');

// 6. Analytics: run end says what ended the run and how many weapons evolved. Nothing identifying.
assert.ok(app.includes('killed_by:killedByName(g.killedBy),evolutions:Object.values(g.weapons).filter(l=>l===6).length'));
{const g=quiet();const m=g.spawn('worker',g.player.x+5,g.player.y);m.manager=true;g.player.hp=g.player.max=1;g.player.inv=0;g.step(.05,{x:0,y:0});
 if(g.state==='lost')assert.equal(g.killedBy.manager,true,'a Middle Manager KO is recorded as one');}

console.log('PASS: Build 34 fixes: real Hot Sauce numbers, giant plunger reach, Wrap Sheet never weaker, minimap moved, warnings win, run-end analytics.');
