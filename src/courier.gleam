//// Bridge to the existing canvas clock; scoring lives in courier_core.mjs.

import data
import gleam/result

pub const lunch_starter =
  "// Start at (-400, 350). Collect at (-350, -300), deliver to (380, -300).\n// Add connected segments after pickup to get around the closed sidewalk.\nfn draw(shape_slider: Int) -> List(Path) {\n  [\n    Path(Line(Point(-400, 350), Point(-350, 350)), 0, 10, 3),\n    Path(Line(Point(-350, 350), Point(-350, -300)), 10, 50, 3),\n  ]\n}\n"

pub const detour_starter =
  "// Start (-400, 380), pickup (-350, -350), dorm (380, -350).\n// Extend this route around construction. All times are tenths of a second.\nfn draw(shape_slider: Int) -> List(Path) {\n  [\n    Path(Line(Point(-400, 380), Point(-350, 380)), 0, 10, 3),\n    Path(Line(Point(-350, 380), Point(-350, -350)), 10, 55, 3),\n  ]\n}\n"

pub fn load_sources() -> #(String, String) {
  #(
    data.storage_get("animator.courier.v1.source:lunch")
      |> result.unwrap(lunch_starter),
    data.storage_get("animator.courier.v1.source:detour")
      |> result.unwrap(detour_starter),
  )
}

pub fn save_source(id: String, source: String) -> Nil {
  data.storage_set("animator.courier.v1.source:" <> id, source)
}

@external(javascript, "./canvas.mjs", "prepareMission")
pub fn prepare(
  id: String,
  callback: fn(String, String, Float, Float, Bool) -> Nil,
) -> Nil

@external(javascript, "./canvas.mjs", "leaveMission")
pub fn leave() -> Nil

@external(javascript, "./canvas.mjs", "runMission")
pub fn run() -> Nil

@external(javascript, "./canvas.mjs", "resetMission")
pub fn reset() -> Nil
