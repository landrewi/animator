import { getMap, planRoute, stateAt, ROBOT_RADIUS } from "./courier_core.mjs";

// The canvas animation loop. The renderer is kept out of Lustre's virtual DOM:
// Gleam computes the full curve of every path once (whenever the code or
// `shape_slider` changes) and pushes it here via `setDrawing`. A single
// requestAnimationFrame loop owns the clock and, each frame, reveals a growing
// prefix of the precomputed points straight to the 2D context. So per frame
// there is no geometry work and no vdom diffing — just canvas strokes — which
// is what lets many paths animate at high frames per second.
//
// Values cross the Gleam/JS boundary directly — no JSON: a Gleam record arrives
// as an object with named fields, and a Gleam list is iterable.


let mission = null;
let originalPaths = [];
let canvas = null;
let ctx = null;
// { paths: [{ pts: Float64Array [x0,y0,...], thickness, color, start, end }] }
let drawing = null;
let rate = 1; // a multiple of normal speed; negative plays the drawing backward
let clock = 0; // the drawing's time, in tenths of a second, in [0, endClock]
let lastTs = 0;
let running = false;
let framesWithoutCanvas = 0;

const TENTHS_PER_SECOND = 10;
// How many frames (about 10 seconds' worth) to wait for the canvas to appear
// before reporting that it hasn't.
const MAX_FRAMES_WITHOUT_CANVAS = 600;

// Replace the drawing being animated. `pathList` is the List(RenderPath) built
// by render.gleam; each path's points are packed into a flat Float64Array so
// the per-frame draw loop touches only contiguous numbers.
export function setDrawing(pathList) {
  originalPaths = Array.from(pathList, p => ({...p, points:Array.from(p.points)}));
  const paths = [];
  for (const p of pathList) {
    const flat = [];
    for (const q of p.points) flat.push(q.x, q.y);
    paths.push({
      pts: new Float64Array(flat),
      thickness: p.thickness,
      color: p.color,
      start: p.start,
      end: p.end,
    });
  }
  // Keep the current clock across drawing swaps: dragging the shape slider on an
  // already-finished drawing shows the new shape complete, rather than restarting.
  // `endClock` is the moment the last path finishes drawing, past which the frame
  // loop holds time still (see frame).
  drawing = { paths, endClock: drawingEndClock(paths) };
  if (!running) {
    running = true;
    lastTs = performance.now();
    requestAnimationFrame(frame);
  }
}

// The clock at which every path has fully drawn — the largest per-path finish
// time (u = 1). A path finishes at its `end` time, or right at `start` when it
// has no positive duration (end ≤ start, an instant path). An empty drawing
// has nothing to finish, so time runs on unbounded (Infinity).
function drawingEndClock(paths) {
  let end = Infinity;
  for (const p of paths) {
    const finish = Math.max(p.start, p.end);
    end = end === Infinity ? finish : Math.max(end, finish);
  }
  return end;
}

export function setSpeed(r) {
  rate = mission ? Math.max(0, r) : r;
}

// Jump the animation back to the start (empty canvas).
export function resetClock() {
  clock = 0;
}

function frame(ts) {
  // Cap dt so a backgrounded/paused tab can't jump the clock far ahead.
  const dt = Math.min((ts - lastTs) / 1000, 0.1);
  lastTs = ts;
  // The clock runs forward, each path drawing in over its window and then
  // staying; there is no loop back to an empty canvas. It is bounded at both
  // ends: reverse rewinds only as far as the start (0), and forward stops the
  // instant the last path has fully drawn (endClock), so time never runs on past
  // a finished drawing.
  if (!mission || mission.active) {
    clock += dt * rate * TENTHS_PER_SECOND;
    clock = clamp(clock, 0, mission?.plan ? mission.plan.outcome.time : drawing.endClock);
  }
  if (mission?.active && mission.plan) {
    mission.state = stateAt(mission.plan, clock);
    if (mission.state.terminal) mission.active = false;
    reportMission();
  }
  render();
  requestAnimationFrame(frame);
}

// Match the backing store to the element's CSS size (× device pixel ratio) so
// the drawing stays crisp; only touched when the size actually changes.
function ensureSize() {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
    canvas.width = w;
    canvas.height = h;
  }
}

// Find the page's canvas, which Lustre can add to the page after the first drawing
// arrives. Returns whether it is there.
function findCanvas() {
  const el = document.getElementById("animation-canvas");
  if (!el) {
    framesWithoutCanvas += 1;
    if (framesWithoutCanvas === MAX_FRAMES_WITHOUT_CANVAS) {
      console.error('The page has no <canvas id="animation-canvas"> element to draw on.');
    }
    return false;
  }
  if (el !== canvas) {
    canvas = el;
    ctx = canvas.getContext("2d");
  }
  return true;
}

function render() {
  if (!findCanvas()) return;
  ensureSize();
  const w = canvas.width;
  const h = canvas.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, w, h);
  // Draw functions work in a 0..1000 world centred on the origin: scale it to
  // fill the canvas and translate (0, 0) to the middle, so positive coordinates
  // run toward the bottom-right corner.
  ctx.setTransform(w / 1000, 0, 0, h / 1000, w / 2, h / 2);
  if (mission) drawCampus(mission.map);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (mission) drawRoutePreview();
  for (const p of drawing.paths) {
    // Each path is revealed by a parameter u ∈ [0, 1] that advances at a steady
    // rate. A path is complete once u reaches 1.
    const u = penU(p);
    // `u` clamps to 0 both before a path starts and at the very instant it
    // does, so it can't tell "not yet" from "just begun". Gate on the start
    // time instead, so a just-begun path is shown at rest at u = 0
    // rather than staying hidden until the clock advances.
    if (clock >= p.start) {
      drawUpToU(p, u);
    }
  }
  if (mission) drawRobot();
}

// How much of a path is revealed now: its parameter u ∈ [0, 1], advancing
// linearly from its start time to its end time — 0 before it starts, 1 once
// done. A path with no positive duration (end ≤ start) appears complete the
// moment it starts.
function penU(p) {
  const duration = p.end - p.start;
  if (duration <= 0) return clock >= p.start ? 1 : 0;
  const u = (clock - p.start) / duration;
  return u < 0 ? 0 : u > 1 ? 1 : u;
}

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

// Stroke the first `u` fraction of a path's polyline, interpolating the final
// partial segment so the curve reveals smoothly rather than a vertex at a time.
function drawUpToU(p, u) {
  const pts = p.pts;
  const count = pts.length / 2;
  if (count < 2) return;
  const segs = count - 1;
  const f = u * segs;
  const k = Math.min(segs, Math.floor(f));
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 1; i <= k; i++) ctx.lineTo(pts[2 * i], pts[2 * i + 1]);
  const frac = f - k;
  if (k < segs && frac > 0) {
    const ax = pts[2 * k];
    const ay = pts[2 * k + 1];
    const bx = pts[2 * k + 2];
    const by = pts[2 * k + 3];
    ctx.lineTo(ax + (bx - ax) * frac, ay + (by - ay) * frac);
  }
  ctx.lineWidth = p.thickness;
  ctx.strokeStyle = p.color;
  ctx.stroke();
}



// Mission playback shares `clock` and `rate` with normal path animation.
export function prepareMission(id, callback) {
  const map = getMap(id);
  mission = {map, callback, active:false, plan:null, lastReport:"",
    state:{position:map.station, distance:0, freshness:100, picked:false, status:"Ready", reason:""}};
  clock = 0;
  rate = Math.max(0, rate);
  reportMission();
}
export function leaveMission() { mission = null; }
export function resetMission() {
  if (!mission) return;
  clock = 0; mission.active = false;
  mission.state = {position:mission.map.station, distance:0, freshness:100, picked:false, status:"Ready", reason:""};
  reportMission();
}
export function runMission() {
  if (!mission) return;
  resetMission();
  try {
    mission.plan = planRoute(originalPaths, mission.map);
    clock = 0; lastTs = performance.now();
    mission.active = true;
    mission.state = stateAt(mission.plan, 0);
    if (mission.state.terminal) mission.active = false;
  } catch (error) {
    mission.plan = null;
    mission.state.reason = error.message;
  }
  reportMission();
}
function reportMission() {
  const s = mission.state;
  // UI gets meaningful, rounded changes; geometry always uses full precision.
  const args = [s.status,s.reason,Math.round(s.distance),Math.round(s.freshness*10)/10,s.picked];
  const key = JSON.stringify(args);
  if (key !== mission.lastReport) {
    mission.lastReport = key;
    mission.callback(...args);
  }
}
function label(text, x, y, color = "#dae4dc") {
  ctx.fillStyle=color; ctx.font="19px system-ui"; ctx.textAlign="center";
  ctx.fillText(text,x,y);
}
function drawCampus(map) {
  ctx.fillStyle="#142c2b"; ctx.fillRect(-500,-500,1000,1000);
  ctx.strokeStyle="#264440"; ctx.lineWidth=1;
  for(let n=-500;n<=500;n+=50) {
    ctx.beginPath();ctx.moveTo(n,-500);ctx.lineTo(n,500);ctx.stroke();
    ctx.beginPath();ctx.moveTo(-500,n);ctx.lineTo(500,n);ctx.stroke();
  }
  for (const r of map.obstacles) {
    ctx.fillStyle=r.closed ? "#735332" : "#394c63";ctx.fillRect(r.x,r.y,r.w,r.h);
    if(r.closed) {
      ctx.save();ctx.beginPath();ctx.rect(r.x,r.y,r.w,r.h);ctx.clip();
      ctx.strokeStyle="#f7c878";ctx.lineWidth=5;
      for(let n=r.x-r.h;n<r.x+r.w;n+=20) {
        ctx.beginPath();ctx.moveTo(n,r.y);ctx.lineTo(n+r.h,r.y+r.h);ctx.stroke();
      }
      ctx.restore();
    } else label(r.name,r.x+r.w/2,r.y+r.h/2);
  }
  for (const [p,name,color] of [[map.station,"Charging station", "#aacbff"],
    [map.pickup,map.pickupName,"#ffd080"],[map.dorm,map.dormName,"#95e8b0"]]) {
    ctx.beginPath();ctx.arc(p.x,p.y,map.zone,0,Math.PI*2);
    ctx.fillStyle=color+"33";ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();
    label(name,p.x,p.y-48,color);
    label(`(${p.x}, ${p.y})`,p.x,p.y+60,color);
  }
}
function drawRoutePreview() {
  ctx.save();ctx.setLineDash([8,8]);ctx.strokeStyle="#90cddb88";ctx.lineWidth=2;
  for(const p of drawing.paths) {
    ctx.beginPath();ctx.moveTo(p.pts[0],p.pts[1]);ctx.lineTo(p.pts[2],p.pts[3]);ctx.stroke();
  }
  ctx.restore();
}
function drawRobot() {
  const {position:p,status} = mission.state;
  ctx.beginPath();ctx.arc(p.x,p.y,ROBOT_RADIUS,0,Math.PI*2);
  ctx.fillStyle=status === "Failed" ? "#ff7d88" : "#f4f7ff";ctx.fill();
  ctx.strokeStyle="#14202c";ctx.lineWidth=3;ctx.stroke();
  if(status === "Failed") {
    ctx.strokeStyle="#ff7d88";ctx.lineWidth=3;
    ctx.beginPath();ctx.arc(p.x,p.y,20,0,Math.PI*2);ctx.stroke();
    ctx.beginPath();ctx.moveTo(p.x-15,p.y-15);ctx.lineTo(p.x+15,p.y+15);ctx.stroke();
  }
}
