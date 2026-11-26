//// The library of saved drawings. A drawing is a name and the source of its draw
//// function.

// ── localStorage (data_ffi.mjs) ───────────────────────────────────────────────

/// The string stored in localStorage under key, or an Error if there isn't one.
@external(javascript, "./data_ffi.mjs", "storageGet")
pub fn storage_get(key: String) -> Result(String, Nil)

/// Store value in localStorage under key, replacing anything already there. If that
/// isn't possible, this logs the reason to the browser console.
@external(javascript, "./data_ffi.mjs", "storageSet")
pub fn storage_set(key: String, value: String) -> Nil

// ── The new-drawing prompt (data_ffi.mjs) ─────────────────────────────────────

/// Prompt the user to name a new drawing; "" (empty string) means they
/// cancelled or left it blank.
@external(javascript, "./data_ffi.mjs", "promptDrawingName")
pub fn prompt_drawing_name() -> String

import examples
import gleam/dynamic/decode
import gleam/json
import gleam/list
import gleam/result

pub type Library {
  Library(drawings: List(#(String, String)), selected: String)
}

const names_key = "animator.library.names"

const selected_key = "animator.library.selected"

const source_prefix = "animator.library.source:"

pub fn defaults() -> Library {
  Library(examples.all, "fan")
}

pub fn source(library: Library) -> String {
  lookup(library, library.selected) |> result.unwrap("")
}

pub fn lookup(library: Library, name: String) -> Result(String, Nil) {
  library.drawings
  |> list.find(fn(drawing) { drawing.0 == name })
  |> result.map(fn(drawing) { drawing.1 })
}

pub fn edit(library: Library, text: String) -> Library {
  Library(
    ..library,
    drawings: list.map(library.drawings, fn(drawing) {
      case drawing.0 == library.selected {
        True -> #(drawing.0, text)
        False -> drawing
      }
    }),
  )
}

pub fn open(library: Library, name: String, starter: String) -> Library {
  case lookup(library, name) {
    Ok(_) -> Library(..library, selected: name)
    Error(_) -> Library(list.append(library.drawings, [#(name, starter)]), name)
  }
}

/// Load only a complete library; malformed or missing storage uses the examples.
pub fn load() -> Library {
  let saved = {
    use encoded <- result.try(storage_get(names_key))
    use names <- result.try(
      json.parse(encoded, decode.list(decode.string))
      |> result.replace_error(Nil),
    )
    use drawings <- result.try(
      list.try_map(names, fn(name) {
        storage_get(source_prefix <> name)
        |> result.map(fn(text) { #(name, text) })
      }),
    )
    case drawings {
      [] -> Error(Nil)
      [first, ..] -> {
        let selected = storage_get(selected_key) |> result.unwrap(first.0)
        let library = Library(drawings, selected)
        case lookup(library, selected) {
          Ok(_) -> Ok(library)
          Error(_) -> Ok(Library(..library, selected: first.0))
        }
      }
    }
  }
  result.unwrap(saved, defaults())
}

/// Sources stay raw, so quotes, newlines and Unicode round-trip exactly.
pub fn save(library: Library) -> Nil {
  list.each(library.drawings, fn(drawing) {
    storage_set(source_prefix <> drawing.0, drawing.1)
  })
  storage_set(
    names_key,
    json.to_string(json.array(
      list.map(library.drawings, fn(drawing) { drawing.0 }),
      json.string,
    )),
  )
  storage_set(selected_key, library.selected)
}
