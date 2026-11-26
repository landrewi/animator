//// Animator -- an application for program-generated drawings.

import builtins
import courier
import data
import drawing
import editor
import errors
import gleam/float
import gleam/int
import gleam/list
import gleam/result
import gleam/string
import lustre
import lustre/attribute as attr
import lustre/effect.{type Effect}
import lustre/element.{type Element}
import lustre/element/html
import lustre/event
import parser
import render
import shape.{type Path}

/// Your app's public address, once you've deployed it in Problem 13, such as
/// "https://your-username.github.io/animator/".
pub const public_url = "https://landrewi.github.io/animator/"

/// Set to True if you would like your app's URL included in the course gallery.
pub const include_app_in_gallery = False

/// A link to your video from Problem 14, which anyone with the link can watch.
pub const video_url = "https://drive.google.com/file/d/1KxgpmkZU4MguEl1j7vfihAKwuynQ9nNa/view"

/// Set to True if you would like your video included in the course gallery.
pub const include_video_in_gallery = False

const default_code =
  "fn draw(shape_slider: Int) -> List(Path) {\n  [Path(Line(Point(0, 0), Point(100, 100)), 0, 10, 2)]\n}\n"

// ── Model ──────────────────────────────────────────────────────────────────────

pub type Model {
  Model(
    // The code in the editor.
    source: String,
    // Whether the code editor is shown.
    code_open: Bool,
    output: String,
    shape_slider: Int,
    speed: Float,
    resume_speed: Float,
    library: data.Library,
    courier_mode: Bool,
    mission_id: String,
    mission_sources: #(String, String),
    mission_status: String,
    mission_reason: String,
    distance: Float,
    freshness: Float,
    picked: Bool,
  )
}

pub type Msg {
  SetCode(String)
  Loaded(data.Library, #(String, String))
  SetMode(String)
  SelectMission(String)
  MissionStatus(String, String, Float, Float, Bool)
  RunMission
  SelectDrawing(String)
  NamedDrawing(String)
  SetShape(String)
  SetSpeed(String)
  Reset
  Play
  Pause

  // Layout controls
  ToggleCode
}

// ── Init ───────────────────────────────────────────────────────────────────────

pub fn init(_flags: Nil) -> #(Model, Effect(Msg)) {
  #(
    Model(
      source: "",
      code_open: True,
      output: "",
      shape_slider: 10,
      speed: 1.0,
      resume_speed: 1.0,
      library: data.defaults(),
      courier_mode: False,
      mission_id: "lunch",
      mission_sources: #(courier.lunch_starter, courier.detour_starter),
      mission_status: "Ready",
      mission_reason: "",
      distance: 0.0,
      freshness: 100.0,
      picked: False,
    ),
    effect.from(fn(dispatch) {
      dispatch(Loaded(data.load(), courier.load_sources()))
    }),
  )
}

// Parse and evaluate a draw function at the given shape-slider value, returning
// the rendered paths on success, or a human-readable message on failure.
fn run_source(shape_slider: Int, source: String) -> Result(List(Path), String) {
  case parser.parse_program(source, builtins.global_frame()) {
    Error(msg) -> Error(msg)
    Ok(program) ->
      drawing.try_draw(shape_slider, program)
      // Convert Error(EvalError) to Error(String) with a useful error message.
      |> result.map_error(errors.error_message)
  }
}

// ── Update ─────────────────────────────────────────────────────────────────────

fn redraw(model: Model, restart: Bool) -> #(Model, Effect(Msg)) {
  let #(paths, message) = case run_source(model.shape_slider, model.source) {
    Ok(paths) -> #(paths, "")
    Error(message) -> #([], message)
  }

  #(
    Model(
      ..model,
      output: message,
      mission_status: "Ready",
      mission_reason: "",
      distance: 0.0,
      freshness: 100.0,
      picked: False,
    ),
    effect.from(fn(dispatch) {
      courier.leave()
      render.set_drawing(
        list.map(paths, fn(path) { render.render_path(path, "#89ddff") }),
      )

      case model.courier_mode {
        True ->
          courier.prepare(
            model.mission_id,
            fn(status, reason, distance, freshness, picked) {
              dispatch(MissionStatus(
                status,
                reason,
                distance,
                freshness,
                picked,
              ))
            },
          )
        False -> Nil
      }
      case restart {
        True -> render.reset_clock()
        False -> Nil
      }
    }),
  )
}

pub fn update(model: Model, msg: Msg) -> #(Model, Effect(Msg)) {
  case msg {
    ToggleCode -> #(Model(..model, code_open: !model.code_open), effect.none())

    // After each keystroke in the editor, evaluate user code and report errors.
    SetCode(text) -> {
      case model.courier_mode {
        True -> {
          let sources = case model.mission_id {
            "detour" -> #(model.mission_sources.0, text)
            _ -> #(text, model.mission_sources.1)
          }
          let #(next, drawing) =
            redraw(Model(..model, source: text, mission_sources: sources), True)
          #(
            next,
            effect.batch([
              effect.from(fn(_) { courier.save_source(model.mission_id, text) }),
              drawing,
            ]),
          )
        }
        False -> {
          let library = data.edit(model.library, text)
          let #(next, drawing) =
            redraw(Model(..model, source: text, library: library), True)
          #(
            next,
            effect.batch([effect.from(fn(_) { data.save(library) }), drawing]),
          )
        }
      }
    }
    Loaded(library, sources) ->
      open_drawing(Model(..model, mission_sources: sources), library)
    SetMode(value) -> {
      let enabled = value == "courier"
      let next = Model(..model, courier_mode: enabled)
      let #(next, speed_effect) = case enabled && model.speed <. 0.0 {
        True -> change_speed(next, 1.0)
        False -> #(next, effect.none())
      }
      let text = case enabled {
        True -> mission_source(next)
        False -> data.source(model.library)
      }
      let #(next, drawing) = redraw(Model(..next, source: text), True)
      #(
        next,
        effect.batch([speed_effect, editor.mount(text, SetCode), drawing]),
      )
    }
    SelectMission(id) -> {
      let next = Model(..model, mission_id: id)
      let text = mission_source(next)
      let #(next, drawing) = redraw(Model(..next, source: text), True)
      #(next, effect.batch([editor.mount(text, SetCode), drawing]))
    }
    MissionStatus(status, reason, distance, freshness, picked) -> {
      case model.courier_mode {
        False -> #(model, effect.none())
        True -> #(
          Model(
            ..model,
            mission_status: status,
            mission_reason: reason,
            distance: distance,
            freshness: freshness,
            picked: picked,
          ),
          effect.none(),
        )
      }
    }
    RunMission -> {
      case model.courier_mode && model.output == "" {
        False -> #(model, effect.none())
        True -> {
          let rate = case model.speed >. 0.0 {
            True -> model.speed
            False -> 1.0
          }
          let #(next, speed_effect) = change_speed(model, rate)
          #(
            next,
            effect.batch([speed_effect, effect.from(fn(_) { courier.run() })]),
          )
        }
      }
    }
    SelectDrawing("") -> #(
      model,
      effect.from(fn(dispatch) {
        dispatch(NamedDrawing(data.prompt_drawing_name()))
      }),
    )
    SelectDrawing(name) ->
      open_drawing(model, data.open(model.library, name, default_code))
    NamedDrawing(name) ->
      case string.trim(name) {
        "" -> #(model, effect.none())
        name ->
          open_drawing(model, data.open(model.library, name, default_code))
      }
    SetShape(value) ->
      case int.parse(value) {
        Ok(value) -> redraw(Model(..model, shape_slider: value), False)
        Error(_) -> #(model, effect.none())
      }
    SetSpeed(value) -> {
      let parsed = case float.parse(value) {
        Ok(rate) -> Ok(rate)
        Error(_) -> int.parse(value) |> result.map(int.to_float)
      }
      case parsed {
        Ok(rate) -> change_speed(model, rate)
        Error(_) -> #(model, effect.none())
      }
    }
    Reset -> #(
      model,
      effect.from(fn(_) {
        case model.courier_mode {
          True -> courier.reset()
          False -> render.reset_clock()
        }
      }),
    )
    Pause -> change_speed(model, 0.0)
    Play -> change_speed(model, model.resume_speed)
  }
}

fn mission_source(model: Model) -> String {
  case model.mission_id {
    "detour" -> model.mission_sources.1
    _ -> model.mission_sources.0
  }
}

fn change_speed(model: Model, rate: Float) -> #(Model, Effect(Msg)) {
  let rate = case model.courier_mode && rate <. 0.0 {
    True -> 0.0
    False -> rate
  }
  let resume = case rate == 0.0 {
    True ->
      case model.courier_mode && model.resume_speed <. 0.0 {
        True -> 1.0
        False -> model.resume_speed
      }
    False -> rate
  }
  #(
    Model(..model, speed: rate, resume_speed: resume),
    effect.from(fn(_) { render.set_speed(rate) }),
  )
}

fn open_drawing(model: Model, library: data.Library) -> #(Model, Effect(Msg)) {
  let text = data.source(library)
  let #(next, drawing) =
    redraw(Model(..model, library: library, source: text), True)
  #(
    next,
    effect.batch([
      effect.from(fn(_) { data.save(library) }),
      editor.mount(text, SetCode),
      drawing,
    ]),
  )
}

// ── View ──────────────────────────────────────────────────────────────────
//
// Two side-by-side panes: the code editor on the left and its rendered output on
// the right. The code column can be hidden to expand the right pane.

pub fn view(model: Model) -> Element(Msg) {
  let app_class = case model.code_open {
    True -> "app"
    False -> "app code-hidden"
  }
  // The code column still exists even when hidden (CSS collapses it) so the
  // mounted CodeMirror editor keeps its state across show/hide.
  html.div([attr.class(app_class)], [
    html.div([attr.class("code-col")], [
      editor.view_panel(ToggleCode),
    ]),
    html.div([attr.class("drawing-col")], [
      view_controls(model),
      view_mission(model),
      view_anim(model),
    ]),
  ])
}

fn view_controls(model: Model) -> Element(Msg) {
  html.div([attr.class("controls")], [
    html.label([], [
      html.text("Mode"),
      html.select(
        [
          attr.value(case model.courier_mode {
            True -> "courier"
            False -> "drawing"
          }),
          event.on_change(SetMode),
        ],
        [
          html.option(
            [attr.value("drawing"), attr.selected(!model.courier_mode)],
            "Drawing",
          ),
          html.option(
            [attr.value("courier"), attr.selected(model.courier_mode)],
            "Campus Courier",
          ),
        ],
      ),
    ]),
    html.label([], [
      html.text("Drawing"),
      html.select(
        [
          attr.attribute("data-test-id", "drawing-select"),
          attr.disabled(model.courier_mode),
          attr.value(model.library.selected),
          event.on_change(SelectDrawing),
        ],
        list.append(
          list.map(model.library.drawings, fn(drawing) {
            html.option(
              [
                attr.value(drawing.0),
                attr.selected(drawing.0 == model.library.selected),
              ],
              drawing.0,
            )
          }),
          [
            html.option(
              [attr.value(""), attr.selected(False)],
              "+ New drawing…",
            ),
          ],
        ),
      ),
    ]),
    html.label([], [
      html.text("Shape: " <> int.to_string(model.shape_slider)),
      html.input([
        attr.type_("range"),
        attr.min("0"),
        attr.max("100"),
        attr.step("1"),
        attr.value(int.to_string(model.shape_slider)),
        attr.attribute("data-test-id", "shape-slider"),
        event.on_input(SetShape),
      ]),
    ]),
    html.label([], [
      html.text("Speed: " <> float.to_string(model.speed)),
      html.input([
        attr.type_("range"),
        attr.min(case model.courier_mode {
          True -> "0"
          False -> "-4"
        }),
        attr.max("4"),
        attr.step("0.1"),
        attr.value(float.to_string(model.speed)),
        attr.attribute("data-test-id", "speed-slider"),
        event.on_input(SetSpeed),
      ]),
    ]),
    html.div([attr.class("playback")], [
      html.button([attr.class("icon-btn"), event.on_click(Reset)], [
        html.text("Reset"),
      ]),
      html.button([attr.class("icon-btn"), event.on_click(Play)], [
        html.text("Play"),
      ]),
      html.button([attr.class("icon-btn"), event.on_click(Pause)], [
        html.text("Pause"),
      ]),
    ]),
  ])
}

fn view_mission(model: Model) -> Element(Msg) {
  case model.courier_mode {
    False -> element.none()
    True ->
      html.section(
        [
          attr.class("mission-panel"),
          attr.attribute("aria-label", "Campus Courier mission"),
        ],
        [
          html.div([attr.class("mission-heading")], [
            html.strong([], [html.text("Campus Courier")]),
            html.select(
              [
                attr.value(model.mission_id),
                event.on_change(SelectMission),
                attr.attribute("aria-label", "Mission"),
              ],
              [
                html.option(
                  [
                    attr.value("lunch"),
                    attr.selected(model.mission_id == "lunch"),
                  ],
                  "Lunch to the Dorm",
                ),
                html.option(
                  [
                    attr.value("detour"),
                    attr.selected(model.mission_id == "detour"),
                  ],
                  "Construction Detour",
                ),
              ],
            ),
            html.button(
              [
                attr.class("icon-btn"),
                event.on_click(RunMission),
                attr.disabled(model.output != ""),
              ],
              [html.text("Run mission")],
            ),
            html.button([attr.class("icon-btn"), event.on_click(Reset)], [
              html.text("Reset mission"),
            ]),
          ]),
          html.p([], [
            html.text(case model.mission_id {
              "detour" ->
                "Collect at Maple Café, then reach North Residence Hall. Two closures block the direct route; use the open southern crossing."
              _ ->
                "Collect lunch at Dining Hall, then reach Cedar Residence Hall. Find a way around the Library and the closed east sidewalk."
            }),
          ]),
          html.p([], [
            html.text(
              "Edit connected Gleam Line paths. Start at the charging station; joins tolerate 2 units and snap to the previous endpoint. Times are tenths of a second. Edits return the mission to Ready; press Run mission again.",
            ),
          ]),
          html.div([attr.class("mission-stats")], [
            html.strong([attr.attribute("role", "status")], [
              html.text(model.mission_status),
            ]),
            html.span([], [
              html.text(case model.picked {
                True -> "Order: collected"
                False -> "Order: awaiting pickup"
              }),
            ]),
            html.span([], [
              html.text(
                "Distance: " <> float.to_string(model.distance) <> " units",
              ),
            ]),
            html.label([], [
              html.text(
                "Freshness: " <> float.to_string(model.freshness) <> "%",
              ),
              html.progress(
                [attr.max("100"), attr.value(float.to_string(model.freshness))],
                [html.text(float.to_string(model.freshness) <> "%")],
              ),
            ]),
          ]),
          html.p(
            [attr.class("mission-feedback"), attr.attribute("role", "status")],
            [html.text(model.mission_reason)],
          ),
          html.details([], [
            html.summary([], [html.text("Map legend & rules")]),
            html.p([], [
              html.text(
                "Blue filled rectangles: buildings. Amber stripes: closed sidewalks. Both block a robot of radius 10. Gold circle: pickup; green circle: delivery. Enter a zone with the robot center. The faint dashed line previews your full route.",
              ),
            ]),
            html.p([], [
              html.text(
                case model.mission_id {
                  "detour" -> "Freshness budget: 1850 units after pickup."
                  _ -> "Freshness budget: 1400 units after pickup."
                }
                <> " Freshness assumes 100 units per second; waiting and playback speed do not affect it. Reverse playback is disabled in missions. Pause and Play control an existing run; Run mission begins a new attempt.",
              ),
            ]),
          ]),
        ],
      )
  }
}

fn view_anim(model: Model) -> Element(Msg) {
  html.div([attr.class("canvas-area")], [
    view_reveal_code(model),
    html.canvas([
      attr.id("animation-canvas"),
      attr.class("canvas"),
    ]),
    case model.output {
      "" -> element.none()
      message ->
        html.pre(
          [
            attr.class("output error-output"),
            attr.attribute("role", "alert"),
          ],
          [html.text(message)],
        )
    },
  ])
}

// The button that brings the code column back, overlaid on the top-left of the
// right pane. Nothing is rendered while the column is already showing (its own
// header holds the button that hides it).
fn view_reveal_code(model: Model) -> Element(Msg) {
  case model.code_open {
    True -> element.none()
    False ->
      html.button(
        [
          attr.class("icon-btn reveal-code"),
          attr.attribute("title", "Show code"),
          event.on_click(ToggleCode),
        ],
        [html.text("⟩")],
      )
  }
}

// ── Main ───────────────────────────────────────────────────────────────────────

pub fn main() -> Nil {
  let app = lustre.application(init, update, view)
  let assert Ok(_) = lustre.start(app, "#app", Nil)
  Nil
}
