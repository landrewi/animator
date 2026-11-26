// Build first. Exercises the real canvas loop with a controlled frame scheduler.
import assert from 'node:assert/strict';
import * as canvas from '../build/dev/javascript/animator/canvas.mjs';
import * as app from '../build/dev/javascript/animator/app.mjs';
import * as data from '../build/dev/javascript/animator/data.mjs';
import * as courier from '../build/dev/javascript/animator/courier.mjs';
import { solutions } from './courier_checks.mjs';
let now=0, nextFrame;
globalThis.performance={now:()=>now};
globalThis.requestAnimationFrame=callback=>{nextFrame=callback;};
const context=new Proxy({}, {get:(_,key)=>()=>{},set:()=>true});
const fakeCanvas={clientWidth:600,clientHeight:600,width:600,height:600,getContext:()=>context};
globalThis.document={getElementById:id=>id==='animation-canvas' ? fakeCanvas : null};
globalThis.window={devicePixelRatio:1};
const tick=()=>{now+=100; const callback=nextFrame;nextFrame=null;callback(now);};
const route = (points,duration=10) => points.slice(1).map((b,i)=>({points:[points[i],b],start:i*duration,end:(i+1)*duration,thickness:3}));
let reports=[];
const report=(...values)=>reports.push(values);
function run(id,rate,duration=10) {
  canvas.setDrawing(route(solutions[id],duration));
  canvas.prepareMission(id,report);canvas.setSpeed(rate);canvas.runMission();
  for(let i=0;i<2000 && !['Delivered','Failed'].includes(reports.at(-1)[0]);i++)tick();
  assert.equal(reports.at(-1)[0],'Delivered');
  return reports.at(-1);
}
for(const id of ['lunch','detour']) {
  const normal=run(id,1),fast=run(id,4),short=run(id,4,1);
  assert.deepEqual(fast,normal);assert.deepEqual(short,normal);
}
canvas.resetMission();assert.equal(reports.at(-1)[0],'Ready');
canvas.runMission();tick();canvas.setSpeed(0);const paused=reports.at(-1);
for(let i=0;i<20;i++)tick();assert.deepEqual(reports.at(-1),paused);
canvas.setSpeed(-4);tick();assert.deepEqual(reports.at(-1),paused); // clamped in missions
canvas.setSpeed(1);tick();assert.notDeepEqual(reports.at(-1),paused);
canvas.prepareMission('lunch',report);tick();assert.equal(reports.at(-1)[0],'Ready');
canvas.setDrawing(route([{x:-400,y:350},{x:400,y:-300}],0.1));
canvas.prepareMission('lunch',report);canvas.setSpeed(4);canvas.runMission();tick();
assert.equal(reports.at(-1)[0],'Failed');assert.match(reports.at(-1)[1],/Collision/);
canvas.setDrawing([]);canvas.prepareMission('lunch',report);canvas.runMission();
assert.equal(reports.at(-1)[0],'Ready');assert.match(reports.at(-1)[1],/at least one/);
canvas.leaveMission();canvas.setSpeed(-4);tick(); // normal reverse still accepted
// Application state and namespaced saves, with exact invalid text.
const store=new Map();
globalThis.localStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value)};
let model=app.init(undefined)[0];
model=app.update(model,new app.Loaded(data.load(),courier.load_sources()))[0];
const ordinary=model.source;
const dispatch=message=>{model=app.update(model,message)[0];};
function change(message,runEffects=false) {
  const [next,effect]=app.update(model,message);model=next;
  if(runEffects) for(const task of effect.synchronous) task({dispatch});
}
change(new app.SetMode('courier'));
const invalid='// 雪 "quotes" \\ slash\ninvalid program\n';
change(new app.SetCode(invalid),true);
assert.notEqual(model.output,'');assert.equal(model.mission_status,'Ready');
assert.equal(courier.load_sources()[0],invalid);
assert.equal(data.source(model.library),ordinary);
change(new app.SelectMission('detour'));assert.equal(model.source,courier.detour_starter);
change(new app.SelectMission('lunch'));assert.equal(model.source,invalid);
change(new app.SetMode('drawing'));assert.equal(model.source,ordinary);
change(new app.SetSpeed('-4'));assert.equal(model.speed,-4);
change(new app.SetMode('courier'));assert.equal(model.speed,1);
change(new app.SetShape('42'));assert.equal(model.mission_status,'Ready');
assert.equal(data.load().drawings.toArray().length,4);
assert.equal([...store.keys()].every(key=>key.startsWith('animator.courier.')),true);
console.log('Canvas clock, pause, speed invariance, high-speed collision, resets, app mode/source state and isolated persistence passed.');
