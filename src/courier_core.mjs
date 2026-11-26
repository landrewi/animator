// Pure mission geometry and scoring. No DOM, clocks, storage or interpreter code.
export const ROBOT_RADIUS = 10;
export const JOIN_TOLERANCE = 2;
// Freshness assumes 100 world units/second. Budgets are distances, never times.
export const ASSUMED_SPEED = 100;
const point = (x, y) => ({ x, y });
const block = (name, x, y, w, h, closed = false) => ({ name, x, y, w, h, closed });
export const maps = {
  lunch: {
    title: 'Lunch to the Dorm',
    description: 'Collect lunch at Dining Hall, then reach Cedar Residence Hall. Find a way around the Library and the closed east sidewalk.',
    station: point(-400, 350), pickup: point(-350, -300), dorm: point(380, -300),
    pickupName: 'Dining Hall', dormName: 'Cedar Residence Hall', zone: 35, budget: 1400,
    obstacles: [block('Library', -230, -170, 330, 420),
      block('Student Center', 210, 60, 200, 220),
      block('Closed sidewalk', 150, -400, 25, 200, true)],
  },
  detour: {
    title: 'Construction Detour',
    description: 'Collect at Maple Café, then deliver to North Residence Hall. Two closures block the direct route; use the open southern crossing.',
    station: point(-400, 380), pickup: point(-350, -350), dorm: point(380, -350),
    pickupName: 'Maple Café', dormName: 'North Residence Hall', zone: 35, budget: 1850,
    obstacles: [block('Library', -240, -230, 220, 480),
      block('Student Center', 180, -140, 230, 340),
      block('Construction', 70, -490, 25, 590, true),
      block('Closed sidewalk', -250, 290, 240, 25, true)],
  },
};
export function getMap(id) {
  if (!Object.hasOwn(maps, id)) throw new Error('Unknown campus mission.');
  return maps[id];
}
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export const interpolate = (a, b, u) => point(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u);
const clamp = u => Math.max(0, Math.min(1, u));

// First circle entry along the complete segment, including tangencies.
export function circleEntry(a, b, c, radius) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = a.x - c.x, y = a.y - c.y;
  const C = x*x + y*y - radius*radius;
  if (C <= 0) return 0;
  const A = dx*dx + dy*dy;
  if (A === 0) return Infinity;
  const B = 2 * (x*dx + y*dy);
  const D = B*B - 4*A*C;
  if (D < 0) return Infinity;
  const u = (-B - Math.sqrt(D)) / (2*A);
  return u >= 0 && u <= 1 ? u : Infinity;
}
function rectEntry(a, b, r) {
  let lo = 0, hi = 1;
  for (const [axis, min, max] of [['x', r.x, r.x+r.w], ['y', r.y, r.y+r.h]]) {
    const d = b[axis] - a[axis];
    if (d === 0) { if (a[axis] < min || a[axis] > max) return Infinity; }
    else {
      const u = (min-a[axis])/d, v = (max-a[axis])/d;
      lo = Math.max(lo, Math.min(u,v)); hi = Math.min(hi, Math.max(u,v));
      if (lo > hi) return Infinity;
    }
  }
  return lo;
}
// Rectangle ⊕ robot circle: two strips and four round corners. Exact swept disk.
export function collisionEntry(a, b, r, radius = ROBOT_RADIUS) {
  return Math.min(
    rectEntry(a,b,{x:r.x-radius,y:r.y,w:r.w+2*radius,h:r.h}),
    rectEntry(a,b,{x:r.x,y:r.y-radius,w:r.w,h:r.h+2*radius}),
    ...[point(r.x,r.y), point(r.x+r.w,r.y), point(r.x,r.y+r.h), point(r.x+r.w,r.y+r.h)]
      .map(c => circleEntry(a,b,c,radius)),
  );
}

export function validateRoute(paths, map) {
  if (!paths.length) throw new Error('Add at least one movement segment using Path(Line(...), start, end, thickness).');
  let previous = map.station, end = 0, movement = false;
  const segments = paths.map((path, i) => {
    const pts = Array.from(path.points);
    if (pts.length !== 2) throw new Error('Mission routes support only straight Line paths.');
    const [a, b] = pts;
    const numbers = [a.x,a.y,b.x,b.y,path.start,path.end,path.thickness];
    if (!numbers.every(Number.isFinite) || numbers.some(n => Math.abs(n) > 1e7))
      throw new Error('Route numbers must be finite and within ±10,000,000.');
    if (path.thickness <= 0) throw new Error(`Segment ${i+1}: thickness must be positive.`);
    if (path.start < 0 || path.end <= path.start || path.start < end)
      throw new Error(`Segment ${i+1}: use nonnegative, ordered, nonoverlapping times with end > start.`);
    if (distance(previous,a) > JOIN_TOLERANCE)
      throw new Error(i === 0 ? 'Start at the charging station (within 2 units).' : `Segment ${i+1} is disconnected (2-unit tolerance).`);
    // Snap tolerated joins to the previous endpoint: even tiny teleports are forbidden.
    const length = distance(previous,b);
    const segment = {a:previous,b,start:path.start,end:path.end,length};
    previous = b; end = path.end; movement ||= length > 0;
    return segment;
  });
  if (!movement) throw new Error('The route must contain a nonzero movement segment.');
  return segments;
}

// Precompute earliest events in distance order. Time only schedules their playback.
export function planRoute(paths, map) {
  const segments = validateRoute(paths, map);
  let total = 0, pickupDistance = null, pickupTime = Infinity, outcome = null;
  for (const s of segments) {
    s.offset = total;
    const events = [];
    for (const obstacle of map.obstacles) {
      const u = collisionEntry(s.a,s.b,obstacle);
      if (u <= 1) events.push({u, kind:'collision', reason:`Collision with ${obstacle.name}.`, priority:0});
    }
    const pickup = circleEntry(s.a,s.b,map.pickup,map.zone);
    const delivery = circleEntry(s.a,s.b,map.dorm,map.zone);
    if (pickupDistance === null && pickup <= 1) events.push({u:pickup,kind:'pickup',priority:1});
    if (delivery <= 1) events.push({u:delivery,kind:'delivery',priority:3});
    if (pickupDistance !== null && total+s.length >= pickupDistance+map.budget)
      events.push({u: s.length ? (pickupDistance+map.budget-total)/s.length : 0,kind:'stale',priority:0});
    events.sort((a,b) => a.u-b.u || a.priority-b.priority);
    while (events.length) {
      const event = events.shift();
      const d = total+s.length*event.u;
      const time = s.start+(s.end-s.start)*event.u;
      if (event.kind === 'pickup') {
        pickupDistance = d; pickupTime = time;
        if (d+map.budget <= total+s.length) {
          events.push({u:(d+map.budget-total)/s.length,kind:'stale',priority:0});
          events.sort((a,b) => a.u-b.u || a.priority-b.priority);
        }
      } else if (event.kind !== 'delivery' || pickupDistance !== null) {
        outcome = {time, distance:d, position:interpolate(s.a,s.b,event.u),
          status:event.kind === 'delivery' ? 'Delivered' : 'Failed',
          reason:event.kind === 'delivery' ? 'Order delivered. Well done!' : event.reason ?? 'Food freshness ran out.'};
        break;
      }
    }
    total += s.length;
    if (outcome) break;
  }
  const last = segments.at(-1);
  outcome ??= {time:last.end,distance:total,position:last.b,status:'Failed',
    reason:pickupDistance === null ? 'Route ended before collecting the order.' : 'Route ended before delivery.'};
  return {segments, pickupDistance, pickupTime, outcome, map};
}

export function stateAt(plan, time) {
  const {segments,map,outcome,pickupTime,pickupDistance} = plan;
  time = Math.min(time,outcome.time);
  let position = map.station, travelled = 0;
  for (const s of segments) {
    if (time < s.start) break;
    const u = clamp((time-s.start)/(s.end-s.start));
    position = interpolate(s.a,s.b,u); travelled = s.offset+s.length*u;
    if (u < 1) break;
  }
  const terminal = time >= outcome.time;
  if (terminal) { position=outcome.position; travelled=outcome.distance; }
  const picked = time >= pickupTime;
  const freshness = Math.max(0, 100*(1-(picked ? travelled-pickupDistance : 0)/map.budget));
  return {position,distance:travelled,freshness,picked,
    status:terminal ? outcome.status : picked ? 'Delivering order' : 'Heading to restaurant',
    reason:terminal ? outcome.reason : '', terminal};
}
