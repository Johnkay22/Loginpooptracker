// Survival-only launch: LEVEL_MODES_ENABLED hides Office Floor and Corporate Lobby from the live menu
// without deleting their code or assets. Flip the flag to bring levels back.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {LEVEL_MODES_ENABLED,MODES,ALL_MODES,STAGES,SURVIVAL_ID,SURVIVAL_STAGE,stageFor} from '../dist/stages.mjs';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..');
const app=fs.readFileSync(path.join(root,'dist/app.mjs'),'utf8');
const html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'dist/style.css'),'utf8');

assert.equal(LEVEL_MODES_ENABLED,false,'launch ships with level modes off');
assert.deepEqual(MODES,[SURVIVAL_STAGE],'menu modes are survival only');
assert.equal(ALL_MODES.length,STAGES.length+1,'level stages stay registered for a later flip');
assert.equal(stageFor(1).name,'Office Floor');
assert.equal(stageFor(2).name,'Corporate Lobby');
assert.equal(stageFor(SURVIVAL_ID).name,'Survival of the Shittest');

assert.ok(app.includes('LEVEL_MODES_ENABLED'));
assert.ok(app.includes("selectedStage=LEVEL_MODES_ENABLED?1:SURVIVAL_ID"));
assert.ok(app.includes("else if(!LEVEL_MODES_ENABLED){selectedStage=SURVIVAL_ID;localStorage.setItem('pp-overtime-mode',String(SURVIVAL_ID));}"));
assert.ok(app.includes("$('start').classList.toggle('levels-off',!LEVEL_MODES_ENABLED)"));
assert.ok(html.includes('SURVIVAL OF THE SHITTEST'));
assert.ok(css.includes('#start.levels-off .sv3-arrow'));
assert.ok(fs.existsSync(path.join(root,'dist/assets/menu/card-office.webp')));
assert.ok(fs.existsSync(path.join(root,'dist/assets/menu/card-lobby.webp')));
assert.ok(fs.existsSync(path.join(root,'dist/assets/menu/card-survival.webp')));

console.log('PASS: survival-only launch keeps level code/assets, menus survival only, and falls back saved office/lobby picks.');
