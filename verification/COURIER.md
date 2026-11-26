# Campus Courier development notes

## Run and play

Run `gleam dev`, open http://localhost:8000, then choose Campus Courier in Mode.
Choose a mission and edit its existing Gleam draw function. The starters reach
pickup but deliberately stop before delivery. Extend them with connected,
chronologically ordered `Path(Line(...), start, end, thickness)` segments.
Times are in tenths of a second. Gaps mean waiting. Press Run mission after edits.
Pause/Play control the current attempt; Reset returns to Ready. A failed or
completed run stays at its event location until Reset or another Run.

Lunch: move up the west side to Dining Hall, then pass below the east sidewalk
closure before turning up to Cedar Residence Hall. Construction: collect at Maple
Café, skirt above the Library, turn down along its east side, cross below the
construction barrier, then go north between construction and Student Center.
The closed southern sidewalk blocks the most obvious route around the Library.

Zones trigger when the robot's center enters the radius-35 circle. The robot has
radius 10 for collisions. Touching an obstacle counts as collision. Joins within
2 world units are accepted and snapped to the preceding endpoint (including the
station), so tolerated rounding differences do not teleport the robot. Thickness
must be positive. All route numbers must be finite and within ±10,000,000.

Reverse playback is deliberately disabled only in mission mode. Changing speed
or choosing shorter durations changes how quickly the attempt is shown, never
its distance score. Freshness assumes 100 world units/second and is expressed as
a distance budget: 1400 units for lunch and 1850 for construction, after pickup.
At zero freshness the attempt fails, even if delivery would happen at that same
point. Collision also wins ties with pickup or delivery.

## Reference solutions (development only)

These coordinates are also checked in `courier_checks.mjs`; the app never loads
them into the player's editor. Assign successive nonoverlapping positive-duration
times to each pair, such as 0–10, 10–20, etc.

- Lunch: (-400,350), (-350,350), (-350,-300), (120,-300), (120,-160),
  (380,-160), (380,-300). Delivery at 1675 total units with 27.86% freshness.
- Construction: (-400,380), (-350,380), (-350,-350), (-350,-270), (30,-270),
  (30,140), (140,140), (140,-350), (380,-350). Delivery at 2455 total units
  with 7.57% freshness.

## Architecture and interview guide

- `app.Model` holds normal library state plus mode, mission ID, the two mission
  sources, and displayed status. `SetCode`, `SelectMission`, `SetMode`, and
  `MissionStatus` messages flow through `update`. `view_mission` renders controls
  and feedback. Effects perform storage, editor mounting, and renderer calls.
- Existing `run_source` parses/evaluates the draw function without changing the
  interpreter. `redraw` converts Paths through `render.render_path` and calls
  `render.set_drawing`. In missions it also calls `courier.prepare`, returning
  to Ready on every source or shape edit. Invalid source clears the drawing and
  disables Run, while still being saved.
- `courier.gleam` bridges the app to the canvas and stores raw mission sources
  under `animator.courier.v1.source:lunch` and `:detour`. These keys are separate
  from `data.Library`; entering a mission never writes its source into a drawing.
  Returning to Drawing restores `data.source(model.library)`. Reload starts in
  Drawing mode; choosing either mission restores that mission's saved source.
- `validateRoute` creates connected segments. `planRoute` precomputes the earliest
  outcome, pickup time, and pickup distance. `circleEntry` finds exact zone entry;
  `collisionEntry` sweeps a disk against a rectangle using two strips plus four
  round corner circles. Whole segments are checked, not sampled points per frame.
- `stateAt` is a pure function of the route plan and renderer clock. It interpolates
  position, accumulates distance and subtracts only post-pickup distance from the
  budget. A pickup or delivery in the middle of a segment contributes only the
  correct partial length. Outcome time clamps both the robot and revealed route.
- `canvas.mjs` owns the only animation clock and frame loop. Its ordinary drawing
  behavior remains in place. During a mission, the same clock drives `stateAt`;
  Ready and terminal states stop its movement. A zero rate pauses it. No timer in
  the application competes with that clock. UI reports round distance/freshness,
  while scoring retains full precision.
- `editor_ffi.mjs` uses a generation number so an old asynchronous editor mount
  cannot replace a newer mission's source after a fast switch.

## Validation

From the project root:

```sh
gleam format --check src/app.gleam src/courier.gleam
gleam test -- q1
gleam test -- q9
gleam test -- q10
gleam test -- q11
gleam test -- q12
gleam build
node verification/courier_checks.mjs
node verification/courier_integration.mjs
```

The two standalone scripts are intentionally outside `test/`. They check safe
solutions, partial-segment events, zone ordering, thin obstacles, exact rounded
corners, freshness expiry, timing invariance, waiting, invalid routes, the real
canvas clock with a fake frame scheduler, pause/reset/speed behavior, source state,
and namespaced persistence including invalid Unicode source. The frame harness
stubs drawing APIs; it is not a substitute for visual browser checks.

Browser checks completed: both reference routes delivered, a fast building
collision and a fast closed-sidewalk collision failed, Pause held progress,
shape changes returned to Ready, mission switching reset progress, edited source
survived reload, and returning to Drawing restored the original fan source.
Temporary solution programs used in browser testing were restored to starters.
No interpreter files or course tests were changed. No deployment was performed.
