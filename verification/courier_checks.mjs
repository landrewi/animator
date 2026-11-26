// Run after `gleam build`: node verification/courier_checks.mjs
import assert from 'node:assert/strict';
import { maps, planRoute, stateAt, collisionEntry, validateRoute } from '../src/courier_core.mjs';
const p = (x,y) => ({x,y});
export const solutions = {
  lunch:[p(-400,350),p(-350,350),p(-350,-300),p(120,-300),p(120,-160),p(380,-160),p(380,-300)],
  detour:[p(-400,380),p(-350,380),p(-350,-350),p(-350,-270),p(30,-270),p(30,140),p(140,140),p(140,-350),p(380,-350)],
};
const route = (points, duration = 10, gap = 0) => points.slice(1).map((b,i) => ({points:[points[i],b],start:i*(duration+gap),end:i*(duration+gap)+duration,thickness:3}));
const finish = plan => stateAt(plan,Infinity);
for(const [id,points] of Object.entries(solutions)) {
  const plan = planRoute(route(points),maps[id]);
  const end = finish(plan);
  assert.equal(end.status,'Delivered',`${id}: ${end.reason}`);
  assert.equal(end.picked,true); assert.ok(end.freshness>0);
  const fast = finish(planRoute(route(points,0.125),maps[id]));
  const slow = finish(planRoute(route(points,100,50),maps[id]));
  assert.ok(Math.abs(fast.freshness-end.freshness)<1e-8);
  assert.ok(Math.abs(slow.freshness-end.freshness)<1e-8);
  assert.equal(stateAt(plan,0).freshness,100);
  // Stepping to the end in one jump has the same result as small updates.
  for(const dt of [0.01,1,4,10000]) {
    let result;
    for(let t=0;t<plan.outcome.time;t+=dt) result=stateAt(plan,t);
    result=stateAt(plan,plan.outcome.time);
    assert.equal(result.status,end.status);assert.equal(result.freshness,end.freshness);
  }
  console.log(`${id}: delivered, distance ${end.distance.toFixed(2)}, freshness ${end.freshness.toFixed(2)}%`);
}
const emptyMap = {station:p(0,0),pickup:p(100,0),dorm:p(200,0),zone:10,budget:150,obstacles:[]};
let plan=planRoute(route([p(0,0),p(300,0)]),emptyMap);
assert.equal(plan.pickupDistance,90);
assert.equal(plan.outcome.distance,190);assert.equal(finish(plan).status,'Delivered');
assert.ok(Math.abs(finish(plan).freshness-100/3)<1e-8);
assert.equal(stateAt(plan,2).freshness,100); // before pickup
assert.equal(finish(planRoute(route([p(0,0),p(300,0)]),{...emptyMap,budget:50})).reason,'Food freshness ran out.');
// Dorm first does not count; must return after collecting.
const reverseMap={...emptyMap,pickup:p(200,0),dorm:p(100,0),budget:400};
assert.equal(finish(planRoute(route([p(0,0),p(220,0)]),reverseMap)).status,'Failed');
assert.equal(finish(planRoute(route([p(0,0),p(220,0),p(100,0)]),reverseMap)).status,'Delivered');
const wall={name:'Thin closure',x:145,y:-20,w:1,h:40,closed:true};
assert.equal(finish(planRoute(route([p(0,0),p(300,0)]),{...emptyMap,obstacles:[wall]})).reason,'Collision with Thin closure.');
assert.equal(finish(planRoute(route([p(0,0),p(300,0)]),{...emptyMap,obstacles:[{...wall,x:230}]})).status,'Delivered');
assert.equal(finish(planRoute(route([p(0,0),p(300,0)]),{...emptyMap,obstacles:[{...wall,x:200}]})).status,'Failed'); // collision ties delivery
// Exact round corners avoid the false collisions of a square-expanded rectangle.
assert.equal(collisionEntry(p(-9,-9),p(-8,-8),{x:0,y:0,w:10,h:10}),Infinity);
assert.ok(collisionEntry(p(-20,-6),p(20,-6),{x:0,y:0,w:10,h:10})<1);
assert.ok(collisionEntry(p(-20,-10),p(20,-10),{x:0,y:0,w:10,h:10})<1);
const paths=route([p(0,0),p(100,0),p(200,0)]);
assert.throws(()=>validateRoute([],emptyMap),/at least one/);
assert.throws(()=>validateRoute(route([p(3,0),p(10,0)]),emptyMap),/station/);
assert.throws(()=>validateRoute([{...paths[0],points:[p(0,0)]}],emptyMap),/Line/);
assert.throws(()=>validateRoute([{...paths[0],start:-1}],emptyMap),/times/);
assert.throws(()=>validateRoute([{...paths[0],end:0}],emptyMap),/times/);
assert.throws(()=>validateRoute([paths[0],{...paths[1],start:9}],emptyMap),/times/);
assert.throws(()=>validateRoute([paths[0],{...paths[1],points:[p(104,0),p(200,0)]}],emptyMap),/disconnected/);
assert.throws(()=>validateRoute([{...paths[0],end:NaN}],emptyMap),/finite/);
assert.throws(()=>validateRoute([{...paths[0],points:[p(0,0),p(Infinity,0)]}],emptyMap),/finite/);
assert.throws(()=>validateRoute(route([p(0,0),p(0,0)]),emptyMap),/nonzero/);
assert.equal(validateRoute([paths[0],{...paths[1],points:[p(101,0),p(200,0)]}],emptyMap)[1].a.x,100);
const waiting=planRoute(route([p(0,0),p(100,0),p(200,0)],10,10),emptyMap);
assert.equal(stateAt(waiting,15).position.x,100);
assert.equal(stateAt(waiting,15).distance,stateAt(waiting,19).distance);
assert.equal(stateAt(waiting,15).freshness,stateAt(waiting,19).freshness);
console.log('Geometry, event ordering, validation, waits, partial-segment events and timing invariance passed.');
