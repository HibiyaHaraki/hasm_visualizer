# Entity visualization and hover behavior

This specification covers both renderers in `hasm_visualizer`. Geometry is
shared even when a host supplies a layout through `computeLayout`.

## Entities

### Instant and Interval FACTs

`occurredAt` / `occurred_at` is the start. Missing ends or equal normalized
timestamps remain Instant FACTs. A later `endTime` / `end_time` produces start
and end markers with the same entity UUID on every direct/ancestor lane.
`factEndpoint` identifies `start`/`end`; `factTime` supplies its timestamp.
`FACT_INTERVAL` geometry joins each pair with alpha 0.22, ignores pointer
events, and disables depth writes in 3D. A slightly wider span remains visible
around the EXPERIENCE trunk without obscuring FACT markers.

SequentialIndex has distinct start/end rows (`id` / `id:end`); reflections share
each endpoint row. Linear/Logarithmic map all endpoint timestamps, including
trunk extents. All-Instant mapping is unchanged. With intervals, elapsed days
map to `(1 + days/30) * step` or `(1 + log10(days+1)) * step`, respectively;
the legacy minimum clamp is not used because it collapses short durations.
Both title rows navigate to the original FACT. Node budgeting retains/drops
complete FACT groups, including reflections, and drops their spans and LINKs.
XY distribution remains EXPERIENCE-aggregated.

Each LINK entity pair expands over direct endpoint sets: one segment for two
Instants, two against an Interval, four between Intervals. Lines retain their
LINK ID. FACT coordinates come from each line rather than a last-node-by-ID
lookup; EXPERIENCE attachments still use the visible timeline resolver.

| Entity | 3D | 2D |
| --- | --- | --- |
| PERSON | Not drawn. Used for ownership and scope selection. | Same. |
| EXPERIENCE | A colored timeline at a fixed XY position, with time along Z. The name is displayed at the branch start. | A colored vertical lane with its name in the fixed header. |
| FACT | A solid sphere on each directly registered EXPERIENCE; a hollow ring on every recursively inherited ancestor EXPERIENCE. | A solid circle for direct registration and a hollow circle for ancestor reflection, aligned with the FACT table row in SequentialIndex or the time Y-axis otherwise. |
| LINK | A straight dashed line between the endpoints described below. | The same rule, using SVG paths without a filled surface. |

EXPERIENCE timelines run from their earliest to latest reflected or direct FACT.
A timeline with one FACT has a zero-length span; an EXPERIENCE without FACTs
has no timeline to attach a LINK to. Parent/child branch-out and merge connectors
remain solid curves and are not LINKs.

Each recursively reflected FACT retains the original FACT ID and timestamp.
Reflections are not additional events. A FACT without an EXPERIENCE uses the
fallback lane. PERSON-related LINKs are not drawn.

Colors derive from the EXPERIENCE and FACT IDs in the rendered payload and the
already scoped/budgeted model; off-scope and withheld entities do not contribute.
Parent-connected EXPERIENCEs form lineage components ordered by their smallest
UUID. Within each component, a deterministic breadth-first traversal starts at
that UUID and visits visible relationship neighbors by descending accumulated
weight, then UUID; unvisited IDs are appended in UUID order. For $N$ visible
EXPERIENCEs and palette rank $r_i$, hue is $360°(r_i+\frac{1}{2})/N$, spreading
the palette across the full color wheel and placing related neighbors at nearby
palette positions. With visible relationship degree $d_i$ and maximum degree
$d_{max}$, $c_i=\ln(1+d_i)/\ln(1+d_{max})$ (or zero when $d_{max}=0$);
saturation is $55\%+30\%c_i$, and lightness is
$70\%-16\%c_i-8\%$ of normalized hierarchy depth. HSL colors are converted to
HEX and adjusted to WCAG AA contrast against the active background. FACT markers
use their EXPERIENCE's HSL color blended 40% toward the theme text color, with
the same contrast adjustment. The shared color maps serve 2D, 3D, distribution,
detail graphs, and reference badges.

The scope and FACT layout budgets are applied before computation in both 2D
and 3D. A large unscoped model, or a selected scope retaining too many
PERSON/EXPERIENCE/LINK records, requests a narrower scope without invoking the
layout. When the FACT budget is exceeded, only the retained FACTs, their
EXPERIENCE ancestors, required owner PERSONs, and fully contained LINKs enter
layout; the FACT projection budget is enforced again before scene creation.
Both steps report withheld FACTs.

The X coordinate remains six units per parent depth. Each depth is ordered by
six deterministic weighted-barycenter sweeps. Parent centroids bias children;
parent/child edges have weight four, EXPERIENCE LINK pairs add weight three per
LINK, and shared FACT relationships add weight one per relationship. The layer
center is the mean parent centroid (or zero for a parentless layer). Adjacent
EXPERIENCEs have a Y gap of $2+2/(1+\ln(1+w))$, where $w$ is their accumulated
relationship weight; unrelated lanes stay four units apart and stronger
relationships approach a two-unit minimum. Final Y positions preserve the
layer's parent-centroid mean.
3D time coordinates follow the selected time scale and Z scale. 2D SequentialIndex
keeps equally spaced, newest-first FACT rows and its FACT/Time table; Z scale changes
row height. The graph lanes scroll horizontally independently of the table, which
reserves approximately 20 characters each for the EXPERIENCE badge and FACT title,
plus the date. If the window is narrower than this minimum, the page must scroll
horizontally rather than clipping the table. The graph's horizontal scroll position
is retained in view snapshots. The legend pairs entity logos with the graph's
line/marker symbols and explanatory labels. Linear/Logarithmic hide the table and project layout time coordinates
onto a newest-first Y-axis, retaining distance ratios and aligning simultaneous
FACTs (including reflections). Ticks show FACT dates; overlapping labels are omitted,
not moved. Z scale changes the timeline extent. These modes use native graph
scrolling with a fixed header; FACT names/dates appear on hover and clicks still
select the entity.

## 3D camera

The initial perspective camera fits the rendered graph and its timeline/labels,
looking horizontally across XY with later time (positive Z) upward.
In 3D, **XY top view** fits the graph looking down from positive Z with positive
Y upward. Both automatic views refit when the viewport changes, until the user
starts orbiting, panning or zooming. Saved camera positions are restored instead
of being refitted. Scope and the render budget still determine what is visible.

## XY EXPERIENCE distribution

The separate XY view displays all scoped EXPERIENCEs at their layout XY
positions, including those without FACTs, plus solid parent/child lines. It
does not draw FACT markers or a FACT table. LINKs appear as dashed selectable
curves: each FACT endpoint maps to all its directly associated visible
EXPERIENCEs, while EXPERIENCE endpoints map to themselves. Distinct endpoint
pairs form all projected pairs, including loops when they map to the same
EXPERIENCE. Duplicate pairs from one LINK collapse; separate LINKs remain
selectable. PERSON, missing, and unassociated FACT endpoints are omitted.

## LINK endpoints

Every unordered pair of distinct renderable FACT/EXPERIENCE IDs in a LINK's
`related_ids` / `relatedIds` is rendered independently. Duplicate IDs are
collapsed in first-appearance order. PERSON, missing IDs, and EXPERIENCEs
without timelines are excluded without discarding other valid pairs.
Four eligible endpoints therefore produce six segments. Each segment keeps
the original LINK ID so selection opens the same ticket from any segment.
The first entry in each pair is the source and the second is the target.
Endpoint order is stable, including for EXPERIENCE–EXPERIENCE pairs.

“Nearest” means minimum distance **on the displayed screen**, measured in
pixels, not distance in the unprojected 3D model.

| Pair | Endpoints |
| --- | --- |
| FACT–FACT | Connect a directly registered instance of each FACT. Ancestor reflections do not move the line's endpoints. |
| EXPERIENCE–FACT (either order) | Connect the FACT to the nearest point on the visible portion of the EXPERIENCE timeline. |
| EXPERIENCE–EXPERIENCE | Start at the point on the source's visible timeline nearest the center of the drawing viewport. End at the point on the target's visible timeline nearest that starting point. |

Endpoints can be anywhere along a timeline, not just at FACT markers. If there
are multiple equally near points, the first point along the timeline is used.
If a FACT has multiple direct registrations, the last direct instance in the
layout is the representative. If only reflected instances survive the render
budget, the first surviving reflection is used instead.

The visible portion is clipped to the current viewport:

- In 3D this includes the camera's side, near, and far planes. Perspective
  interpolation keeps the chosen point on the actual timeline.
- In 2D this excludes the fixed header and accounts for synchronized table scrolling
  (SequentialIndex) or native graph scrolling (Linear/Logarithmic), plus
  clipping/horizontal scrolling by containing panels.
- Camera changes, scrolling, and resizing recompute the attachment points.
- If a required EXPERIENCE timeline is missing or entirely outside the viewport,
  the LINK is hidden until it becomes visible. A FACT on or behind the 3D camera
  plane cannot supply a screen-space target for an EXPERIENCE attachment.
- Missing/scoped-out endpoints are not drawn. FACT–FACT lines are clipped by
  the renderer normally.

No triangles, rectangles, membranes, or artificial lateral offsets are used,
even for older backend payloads containing `RECT`, `TRIANGLE`, or `MEMBRANE`
metadata. Timelines in the payload (`BRANCH` lines) are authoritative. Coincident
endpoints produce a zero-length line, not a fabricated offset or surface.

## Hover and selection

| Hover target | Highlight behavior |
| --- | --- |
| EXPERIENCE timeline | Highlight that EXPERIENCE and every LINK with its ID as an endpoint. |
| Direct FACT | Highlight all displayed instances of the same FACT, the timeline under the hovered marker, and all LINKs with that FACT ID as an endpoint. |
| Recursively reflected FACT | Exactly the same FACT/LINK highlighting as the direct instance, including FACT–FACT and EXPERIENCE–FACT LINKs. The timeline under the reflected marker is highlighted, not an unrelated direct-registration timeline. |
| LINK | Highlight its endpoint entities and the LINKs attached to those entities. |
| FACT table row (2D) | Highlight the FACT's displayed instances and endpoint LINKs as for a marker. The representative FACT's timeline is highlighted. |

LINK highlighting uses entity IDs, never marker position or `isDirectFact`.
Highlighting a FACT's supporting timeline does not additionally highlight
unrelated LINKs attached only to that EXPERIENCE.

Highlights use the theme's readable text color. LINK opacity increases from
0.7 to 1. In 2D a hovered hollow FACT circle is temporarily filled; in 3D its
ring shape remains unchanged. Leaving a marker/timeline/LINK clears highlighting;
leaving the 3D canvas clears it as well.
The hollow center of a reflected marker is also a FACT hit target in both views,
so its supporting timeline cannot intercept that hover.

Hover tooltips show entity type/name and endpoint LINK descriptions. Pointer
screen coordinates are stored separately from model coordinates so showing a
tooltip cannot change which EXPERIENCE is highlighted. Clicking invokes the
host's `onSelectNode`, or shows the built-in inspector when no callback exists.
EXPERIENCE header labels and PERSON scope entries are not graph hover targets.

## Scope and compatibility

Scope selection happens before layout. Ancestors are retained for connectivity,
and FACTs propagate recursively through those retained ancestors. The 3D render
budget may withhold FACT instances and LINKs whose endpoint IDs no longer exist.
These limits do not turn LINKs into membranes or duplicate reflected events.

Hosts can translate toolbar, tooltip-adjacent, and legend copy using the existing
`labels` prop. The default LINK legend describes dashed lines; host-provided
`labels.linkLegend` should describe the same behavior.

## Validation

From a consuming project's root with React and Three.js installed:

```sh
node --test src/hasm_visualizer/test/*.test.js
```

Tests cover viewport clipping, perspective and aspect-ratio correctness,
time-to-Y projection and SequentialIndex rows, legacy layout input, recursive FACT hover,
scroll updates, and dashed-only SVG output.
## FACT identity, EXPERIENCE badges and navigation state

In 2D SequentialIndex, identical FACT UUID/XY projections are rendered once;
direct projections take precedence over reflected duplicates. Separate EXPERIENCE
placements and recursive ancestor reflections are intentional and remain visible.
The FACT title table retains one row per UUID.

FACT hover identifies exactly the EXPERIENCE whose XY line contains that marker,
including ancestor reflections. A Bootstrap-like badge appears alongside the FACT
title, with the branch's generated color and contrast-safe foreground. The
SequentialIndex FACT table places a representative direct EXPERIENCE badge before
the title on the same line, separated by a space; a reflected projection is used
only when no direct one survives scope.

Hosts can provide `getNodeHref` with `onSelectNode` to link table EXPERIENCE badges
to their entity tickets while preserving the view snapshot. Badge clicks do not
select the surrounding FACT row.
The name badge replaces the table's color-only dot; SVG FACT markers are unchanged.
Compact host graphs reuse the same badge component and position lookup.

Hosts may pass `initialViewState` and retain the second argument to
`onSelectNode(node, viewState)` across ticket navigation. The snapshot contains
filter, scope, 2D/3D mode and per-mode renderer camera/scroll states. It is
workspace-specific route context, not persisted model metadata or global storage.
