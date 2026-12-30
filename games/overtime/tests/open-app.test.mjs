// The menu always has a way to the Poop Profit app. The footer is hidden on short screens, so the button must not
// live there, and no rule may hide it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root=path.resolve(path.dirname(new URL(import.meta.url).pathname),'..'),repo=path.join(root,'..','..');
const css=fs.readFileSync(path.join(root,'dist/style.css'),'utf8');
for(const [name,file] of [['source',path.join(root,'dist/index.html')],['built page',path.join(repo,'on-the-clock.html')]]){
 const html=fs.readFileSync(file,'utf8'),top=html.slice(html.indexOf('<div class="sv2-top">'),html.indexOf('<h1>',html.indexOf('<div class="sv2-top">')));
 const link=top.match(/<a id="openApp"[^>]*href="([^"?]+)\?[^"]*"[^>]*>OPEN APP/);
 assert.ok(link,name+': OPEN APP is in the top bar');
 assert.equal(link[1],'app.html',name+': relative link, so a preview copy opens its own app');
 assert.ok(!/<a id="openApp"[^>]*\shidden/.test(top),name+': starts visible');
}
assert.ok(fs.existsSync(path.join(repo,'app.html')));
for(const rule of css.match(/[^{}]*(?:\.sv2-app|#openApp|\.sv2-top)[^{}]*\{[^{}]*\}/g))assert.ok(!/display:none|visibility:hidden/.test(rule),'never hidden: '+rule.trim());
console.log('PASS: the menu has an OPEN APP button in the top bar at every screen size.');
