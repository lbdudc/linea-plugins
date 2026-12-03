# spl-code-editor

A LINEA plugin for **simple SPLs** (`kind: plain`) and **projects** (`kind: project`): edit their files in the browser, see which code belongs to which feature, and derive the open file for a configuration without making a product. It adds a **Code** tab to the line, laid out and working like the Code tab of a module (module-code-editor), without its code insertion points.

- **Top bar.** The branch, the *N changes* counter, *Discard* (asks twice), *Result* (shows or hides the panel on the right), *Save* (Ctrl/Cmd+S: one commit on a branch; a new name makes the branch) and full screen. Switching branch with changes not saved asks first.
- **Explorer.** *New file* (a path), one search field that filters the tree or, with the content button, searches the text of every file (Aa, replace in all of them), and the tree with rename and delete.
- **Editor.** Tabs, breadcrumbs and Monaco. The annotated regions (`/*% if (feature.x) { %*/ … /*% } %*/`, also `else if` / `else`) are highlighted with the color of their feature and the code the configuration leaves out is dimmed. The floating bar *Feature* annotates the selected lines (Ctrl/Cmd+Alt+A) and the eraser removes the annotation under the cursor (Ctrl/Cmd+Alt+U). The delimiters of each file type are the line's own, from `src/platform/config.json`.
- **Derivation panel.** On one line: *Configuration*, the file, *Changed since the last run* when the code, the features or the models changed, the scenario history, the *Debug* switch and *Derive file* (Ctrl/Cmd+Enter; it pulses when the configuration changed). Nothing is derived until it is asked for. *Derive file* runs the open file in the browser (a sandboxed frame, for the debugger) and asks LINEA's engine for what it makes, with the changes not saved. With *Debug* off the panel shows LINEA's result (and *Compare* with the previous run); with it on, the product line by line with where each line comes from and why. When the file makes nothing, it says why (the header, or the conditions that are not met, each feature switchable from there); when the features chosen do not fit the model, it says so with a button to review them.
- **Derive all.** The *Derive all* button of the Derivation panel derives in the browser (the same sandboxed frame, one for the whole run) every template of `src/platform/code/` with the configuration and the changes not saved, and says either that it finished with no errors (and how many files it made) or which files failed, why and where (a click opens the file at that line). Files with no markers, images and fonts are only copied, as the engine does. In projects the code of the modules the project brings in is not included.
- **Configuration.** A window with *Features* (the tree of the model, All / In this file, a filter) and, in projects, *Models* (one model per metamodel, edited with the bango workbench). *Choose the features of the open file automatically* ticks them (and, for the groups they open whose options are not in the file, the first options the model needs); *Reset all* clears the choice. Changes are a draft until *Save configuration*, checked as they are made (the feature model here; LINEA for the rest), and the button stays disabled while the check runs or when the configuration is not valid; saving closes the window and derives again.
- **Earlier scenarios.** The history button lists the latest configurations (features and, in projects, the models edited) and lets you keep one with a name; picking one applies it and derives.

## Index

The annotations are indexed in the plugin's own MongoDB collections (`splCodeEditor_annotations`, `…_fileIndex`, `…_indexState`). It is only an index: drop them and the next read rebuilds the same annotations from the repository. It is brought up to date per commit, re-reading only the files whose revision changed; a `git:pushed` event makes the pushed repository's index stale.

## Settings

`maxFileKb`, `editableExtensions` (both public), `delimiters` (JSON override by extension), `coreUrl` (empty: this server on its own port). See `plugin.json`.

## Routes (`/api/plugins/spl-code-editor`)

`GET /lines/:id/features?ref=` · `GET /lines/:id/annotations?ref=&path=` · `POST /lines/:id/annotations/parse` · `POST /lines/:id/annotate` · `POST /lines/:id/reindex` (`force: true` reads every file again; without it only what changed since the last index, when the host can list it) · `GET /lines/:id/models?ref=` · `POST /lines/:id/models/check` (`models`, `features`, `files`) · `POST /lines/:id/try` (`models` for a project; `zip: true` also returns the whole derived product as base64; `spec` is a sample of the product's spec for the templates' `data`). All run as the person asking (their authorization is forwarded to LINEA's API) and answer `409` for a line that is not simple or a project.

## Develop

`shared/` holds what both sides run (the annotation parser): the client image is built without `plugins/*/server`, so the web code must not import from there.

Needs the host contract `hostApi ^1.0.0` and the `line.tabs` slot of LINEA (a tab of the line page). Tests: `test/server`, `test/client` (run by the server's vitest, see `server/vitest.config.js`).
