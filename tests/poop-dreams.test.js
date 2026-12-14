// Run with node --test tests/poop-dreams.test.js
const test = require("node:test");
const assert = require("node:assert/strict");
const {progress, priceCents, eligibleOffer} = require("../js/poop-dreams.js");
const goal = {start: 100, target: 15000};
const history = [
  {endedAtMs: 99, earnings: 150},
  {endedAtMs: 101, earnings: 2},
  {endedAtMs: 102, earnings: 4}
];

test("only completed sessions since the goal contribute to estimates", () => {
  assert.deepEqual(progress(goal, history, 36), {
    cents: 600, earned: 600, left: 14400, count: 2, percent: 4, minutes: 240, sessionsLeft: 48
  });
  assert.equal(progress(goal, history.slice(0, 2), 36).earned, 200);
  assert.equal(progress({...goal, start:103}, history, 36).earned, 0);
});

test("progress has exact cents, caps at 100%, and can be recalculated after editing", () => {
  const rows = [0.1,0.2].map(earnings => ({endedAtMs: 101, earnings}));
  assert.equal(progress({...goal,target:30},rows,20).left, 0);
  const p = progress({...goal,target:29},rows,20);
  assert.equal(p.earned,29);
  assert.equal(p.percent,100);
  assert.equal(p.left,0);
  assert.equal(progress({...goal,target:31},rows,20).left,1);
  assert.equal(progress({...goal,target:601},history,20).percent,99);
});

test("missing wage and zero earnings never produce infinite estimates", () => {
  const p = progress(goal, [{endedAtMs:110,earnings:0}],0);
  assert.equal(p.minutes,null);
  assert.equal(p.sessionsLeft,null);
  assert.equal(progress(goal,[],30).minutes,300);
});

test("price accepts decimal point or comma and rejects invalid or ambiguous amounts", () => {
  assert.equal(priceCents("12,3",2),1230);
  assert.equal(priceCents(".05",2),5);
  assert.equal(priceCents("120",0),12000);
  assert.equal(priceCents("12.3",0),0);
  for (const raw of ["", "0", "-1", "2e6", "1.999", "1,000", "1234567890", "Infinity"])
    assert.equal(priceCents(raw,2),0);
});

const offer = {enabled:true, id:"sample", merchant:"Sample Store", category:"tech", currency:"USD",
  url:"https://example.com/?ref=demo", code:"DEMO"};
const find = list => eligibleOffer(list,"tech","USD");

test("unconfigured, expired, disabled or mismatched offers stay hidden", () => {
  assert.equal(find([]),undefined);
  assert.equal(find(undefined),undefined);
  for (const patch of [{enabled:false},{expiresAt:"2000-01-01T00:00:00Z"},{expiresAt:"bad"},
    {category:"home"},{currency:"EUR"},{code:"",url:""},{url:"javascript:void(0)"},{url:"http://example.com/"}])
    assert.equal(find([{...offer,...patch}]),undefined);
});

test("first approved match supports exact links, codes, or both", () => {
  for (const entry of [offer, {...offer,code:""}, {...offer,url:""}])
    assert.equal(find([null, {...offer,enabled:false},entry,offer]),entry);
});

test("item rewards require a matching product, even in the right category", () => {
  const specific = {...offer, percentOff:15, itemNames:["Studio Headphones"]};
  const match = item => eligibleOffer([specific,offer], "tech","USD",item);
  assert.equal(match(" studio HEADPHONES "),specific);
  assert.equal(match("Studio Headphones Pro"),offer);
  assert.equal(match("Phone"),offer);
  assert.equal(find([{...specific, itemNames:[]}]),undefined);
});

test("only valid shopper discount percentages can be displayed", () => {
  for (const value of [0,-1,101,Infinity,NaN,"10",null])
    assert.equal(find([{...offer,percentOff:value}]),undefined);
  for (const value of [7.5,10,100])
    assert.equal(find([{...offer,percentOff:value}]).percentOff,value);
});
