# hasm_visualizer

Self-contained 3D commit-graph visualizer component shared by HASM projects.

## Project status

This is a public, early-stage project maintained as a solo development effort. The API and repository structure may change as the project matures. Contributions and pull requests are currently paused.

## License

This project is licensed under the [MIT License](LICENSE).

## Purpose

Centralizes the 3D visualizer so multiple HASM projects can reuse the same implementation instead of duplicating it.

FACTs support Instant and Interval timing through `occurredAt` and optional
`endTime`, with no stored mode flag. Intervals render two endpoints, an
alpha-0.22 span and LINKs to both endpoints in 2D and 3D. See
[the timing/geometry contract](doc/visualization.md#instant-and-interval-facts).

## Layout

- `HasmVisualizerComponent.jsx` — React component entry point
- `threeCommitGraph.js` — Three.js commit graph renderer and render-budget helper
- `twoCommitGraph.js` — 2D commit graph renderer
- `modelScope.js` — PERSON / EXPERIENCE scope narrowing for large packages
- `ExperienceMultiSelect.jsx` / `ExperienceMultiSelect.css` — standalone searchable EXPERIENCE multi-picker
- `layoutFilter.js` — layout filter/time-scale state helpers
- `layoutCalculator.js` — JS port of the Rust `calculate_layout` command
- `graph2DLayout.js` — row and lane math shared by the 2D graph and FACT table
- `linkGeometry.js` — viewport-aware LINK attachment points shared by both renderers
- [`doc/visualization.md`](doc/visualization.md) — entity rendering, LINK endpoints, and hover rules
- `sampleModels.js` — demo `.hasm` models for local development
- `visualizer-design.css` — component styles
- `index.js` — barrel export

`ExperienceMultiSelect` is also reusable for FACT choices. It displays one
field containing removable Bootstrap-style badges; opening the field focuses
the search input at the top of the dropdown, above a scrollable multi-select
listbox. Callers provide `{ id, label }` options and selected opaque IDs.
`searchLabel`, `searchPlaceholder`, and `placeholder` customize labels;
optional `searchValue` / `onSearchChange` preserve a host-owned query draft.
With `entityPreview`, `entityType` selects the host preview metadata type
(default `EXPERIENCE`), and `onDismiss` handles preview cleanup.
No Bootstrap JavaScript or additional package dependency is required.

## Dependencies

This folder only depends on sibling `hasm_color_pattern` and `hasm_logger` folders via relative imports (`../hasm_color_pattern`, `../hasm_logger`). When consuming this repo as a submodule, place it alongside those two at the same depth (e.g. `src/hasm_visualizer`, `src/hasm_color_pattern`, `src/hasm_logger`).

Controls in `HasmVisualizerComponent.jsx` also carry Bootstrap CSS utility class names (`form-select`, `form-range`, `btn`, `btn-outline-secondary`, `btn-group`) alongside the component's own `HasmVisualizer_*` classes, so it visually matches a host app that loads Bootstrap's CSS. This does not add a dependency: no `react-bootstrap`/`bootstrap` package is imported, the elements stay plain native `<select>`/`<button>`/`<input>`, and the Bootstrap class names are inert no-ops if the host never loads Bootstrap's CSS.

## Usage example

Standalone demo over the bundled sample packages:

```js
import HasmVisualizerComponent from './hasm_visualizer/HasmVisualizerComponent.jsx';

<HasmVisualizerComponent colorPattern="classic" />
```

Driving a host application's own package, with layout computed by a backend:

```jsx
<HasmVisualizerComponent
  colorPattern={activePatternId}
  model={model}
  computeLayout={(scopedModel, filter, { isFilterUpdate }) => invoke('compute_visualizer_layout', { model: scopedModel, filter })}
  onSelectNode={(node) => openTicket(node.entityType, node.id)}
  headerSlot={header}
  toolbarSlot={actions}
  overlaySlot={progressOverlay}
/>
```

### Props

| Prop | Default | Purpose |
| --- | --- | --- |
| `colorPattern` | `'classic'` | `hasm_color_pattern` id driving every derived color. |
| `labels` | built-in English | Overrides for toolbar labels (`personScope`, `experienceScope`, `selectAll`, `selectNone`, `clearScope`, `scopeHint`, `timeScale`, `zScale`, `sampleModel`, `viewMode`, `topView`, `distributionView`, `distributionViewLabel`, `interactionDistribution`, `factTitle`, `factTime`), the tooltip's `owner` label, and the large-package `scopePrompt`. |
| `model` | `null` | External HASM model. When omitted, the bundled sample selector is shown instead. Accepts both camelCase and snake_case entity keys. |
| `computeLayout` | `null` | `(scopedModel, filter, { isFilterUpdate }) => payload \| Promise<payload>`. Defaults to the bundled `computeVisualizerLayoutJS`. Rejections are left to the host to present. |
| `onSelectNode` | `null` | Called on node click. When supplied, the built-in node inspector is suppressed. |
| `getNodeHref` | `null` | Host-owned `(node) => href` for EXPERIENCE table badges. Badge activation uses `onSelectNode` with the EXPERIENCE node and view snapshot, without selecting the surrounding FACT row. |
| `initialViewState` | `null` | Restores `{ filter, scope, viewMode, views }` on mount. `onSelectNode(node, viewState)` supplies the current snapshot, including per-mode scroll/camera state, for a host to carry through ticket navigation. No global/browser storage is used. |
| `maxRenderedNodes` | `1200` | FACT budget applied before layout in both views and again to rendered FACT projections; warnings name how many were withheld. |
| `scopePromptThreshold` | `2000` | An oversized unscoped model, or a selected scope retaining more PERSON/EXPERIENCE/LINK records than this threshold, is not laid out until narrowed. |
| `factDatesById` | derived | `Map<factId, date>` used for Z-axis tick labels. |
| `headerSlot` / `toolbarSlot` / `overlaySlot` | `null` | Host chrome rendered above the toolbar, at the end of the toolbar, and over the graph stage. |

## Large package handling

The toolbar groups sample package, Scope, View, Time scale, Z scale, and host
actions in that order. Scope lists are initially collapsed in a viewport-bounded
overlay, keeping the graph visible. The trigger shows the current entity count.
Done, Escape, the trigger, or an outside pointer press closes the panel without
resetting scope; Done/Escape restore trigger focus. Opening and closing it does
not recalculate layout. Narrow screens use a two-column control grid rather than
a horizontally scrolling toolbar. Labels can override the new `graphControls`,
`scope`, `scopeSelection`, `allEntities`, `selected`, and `done` strings.

The EXPERIENCE scope shows all eligible titles for an empty search and filters
titles case-insensitively as the user types. Selected titles are removable badges;
UUIDs remain internal. Escape closes the picker before closing the scope panel.
Labels may also override `noExperienceAvailable`, `noMatchingExperiences`,
`unavailableExperience`, and `removeExperience` (with a `{title}` placeholder).

Scope selection narrows the **model** before layout rather than trimming geometry afterwards, so neither the layout engine nor the GPU ever sees the whole package:

- Both scope controls are multi-select. A plain click **toggles** one entry and keeps the rest of the selection, so any number of PERSONs and EXPERIENCEs can be combined without holding Ctrl/Cmd. Modifier-click and keyboard range selection still behave natively, and each control has **All** / **None** buttons.
- The PERSON control is hidden when the package has fewer than two PERSONs; EXPERIENCE selection remains available.
- PERSON selection sets the pool; EXPERIENCE selection narrows within it. EXPERIENCE entries that stop belonging to any selected PERSON are dropped automatically.
- `scopeModel` keeps the selected EXPERIENCEs and their descendants, then adds ancestors for connectivity without expanding into siblings. FACTs follow the retained branches. PERSON-only FACTs are included only when no explicit EXPERIENCE selection is applied, so PERSON selection cannot override EXPERIENCE narrowing.
- The scope and FACT budgets run before layout in both 2D and 3D. When the FACT budget is exceeded, only the retained FACTs, their EXPERIENCE ancestors, required owner PERSONs, and fully contained LINKs enter Rust or JavaScript layout.
- After layout, the FACT projection budget is enforced before scene creation. Color maps use only IDs in the rendered payload and the already scoped/budgeted model; withheld and off-scope entities do not affect colors.
- The EXPERIENCE option list is filtered by the PERSON selection.
- Z-axis tick labels are sampled to at most 60 and their textures are cached; FACT markers share their geometries.

## Extended Commit Graph rendering

- 3D uses the XY plane for EXPERIENCE distribution and Z for time. EXPERIENCE branches stay at fixed XY positions; solid FACT markers are recorded events and hollow markers are recursive reflections on ancestor branches.
- A new 3D camera fits the rendered graph with later time vertically upward; the 3D-only XY top view button looks down from positive Z. Both automatic views refit on resize until camera navigation starts, while saved camera states are restored.
- The separate XY view shows EXPERIENCEs and parent relationships without FACT markers. FACT LINK endpoints project to their directly associated EXPERIENCEs; LINK curves and loops remain selectable.
- 2D uses the horizontal axis for EXPERIENCE distribution and vertical rows for time, with the same solid/hollow FACT distinction.
- Both views draw every supported LINK as a straight dashed line. FACT-to-EXPERIENCE LINKs attach to the nearest visible timeline point; EXPERIENCE-to-EXPERIENCE LINKs start nearest the viewport center and attach to the nearest point on the other visible timeline. Attachments update when the view changes.
- Hovering a FACT highlights its endpoint LINKs even on a recursively reflected ancestor marker. See the [visualization specification](doc/visualization.md) for all entity and hover rules.
- In SequentialIndex, the 2D graph width uses the shared lane geometry, placing the FACT/Time table immediately after the rightmost lane's label area. Many lanes cause horizontal scrolling rather than clipping or a percentage-based empty gap.
- SequentialIndex keeps newest-first, equally spaced rows. Z scale multiplies row height (30px at 1x) and matching SVG coordinates together. Linear/Logarithmic hide the table, show a date-labeled time Y-axis, and position simultaneous FACTs at the same Y using the layout's time coordinates. FACT names/dates are available on hover. These modes scroll in the graph and Z scale multiplies the timeline extent, preserving distance ratios. A failed layout retains the previous geometry, time mode, and scale. 3D behavior is unchanged.
- PERSONs are used for ownership and scope selection, not rendered as graph nodes. PERSON-related LINKs are not drawn.
- EXPERIENCE trunk tooltips in both views show the optional `personName` supplied by the layout, including any inherited owners. When absent, no owner line is displayed.
- When the FACT budget limits layout input, retained FACT branches include their ancestor EXPERIENCEs and owner PERSON context in both 2D and 3D.
- SequentialIndex discards accidental repeated FACT projections with the same UUID and EXPERIENCE position, preferring a direct projection over a reflected duplicate. Distinct direct placements and ancestor reflections remain visible, with one FACT title row per UUID.
- FACT hover shows one EXPERIENCE badge resolved from the exact hovered marker's XY line, never the FACT's complete EXPERIENCE list. The SequentialIndex title table shows the representative direct EXPERIENCE badge before the FACT title on the same line, separated by a space (falling back to a reflected branch when no direct projection survived). Badges use the branch color and a contrast-safe foreground; hosts can reuse `ExperienceBadge.jsx` with `inline` for compact detail table rows.
- The SequentialIndex table uses the EXPERIENCE name badge instead of a redundant color-only dot. Graph FACT circles remain unchanged.
- If the host cannot initialize WebGL or loses its context, the component logs the failure and falls back to the SVG-based 2D view.

## Suggested integration after adding as submodule

1. Add this repository as a submodule at `src/hasm_visualizer` in the consuming project.
2. Ensure `src/hasm_color_pattern` and `src/hasm_logger` are present as siblings.
3. Import `HasmVisualizerComponent` from the submodule path.
