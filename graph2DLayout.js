import { positionKey } from "./threeCommitGraph.js";

// Shared lane/row geometry for the 2D mode: the SVG commit-graph panel and the HTML
// FACT table must agree on lane order and row positions so rows stay aligned.
// Both panes render in real CSS pixels (no world-unit/camera conversion), so a FACT's
// row center here is defined identically to where the HTML table renders that row.

export const ROW_HEIGHT_PX = 30;
export const TABLE_HEADER_HEIGHT_PX = 37;
export const LANE_WIDTH_PX = 56;
export const LANE_LEFT_MARGIN_PX = 21;
export const TIME_AXIS_WIDTH_PX = 190;

// [REQ-03-RULE-022] Distinct endpoint rows retain the original entity identity.
export function factRowKey(node) {
  return node.factEndpoint === "end" ? `${node.id}:end` : node.id;
}

// [REQ-03-RULE-022] Reflections share endpoint rows, preferring direct placements.
export function computeFactRows(payload) {
  const rows = new Map();
  payload.nodes3d.filter((node) => node.entityType === "FACT")
    .slice().sort((a, b) => b.z - a.z || factRowKey(a).localeCompare(factRowKey(b)))
    .forEach((node) => {
      const key = factRowKey(node);
      if (!rows.has(key) || node.isDirectFact && !rows.get(key).isDirectFact) rows.set(key, node);
    });
  return [...rows.values()];
}

// Preserve distinct branch placements/reflections, but prefer direct records for duplicate lanes.
export function deduplicateFactPlacements(payload) {
  const placements = new Map();
  for (const node of payload.nodes3d) {
    if (node.entityType !== "FACT") continue;
    const key = `${factRowKey(node)}|${positionKey(node.x, node.y)}`;
    if (!placements.has(key) || node.isDirectFact) placements.set(key, node);
  }
  return { ...payload, nodes3d: [
    ...payload.nodes3d.filter((node) => node.entityType !== "FACT"), ...placements.values(),
  ] };
}

// SEQ-MD-03: project the backend's selected time scale without assigning FACT rows.
export function computeTimeLayout(payload, rowHeightPx, headerHeightPx, viewportHeightPx = 0) {
  const factsByZ = new Map();
  payload.nodes3d.filter((node) => node.entityType === "FACT").forEach((node) => {
    if (!factsByZ.has(node.z)) factsByZ.set(node.z, node);
  });
  const ticks = [...factsByZ.values()].sort((left, right) => right.z - left.z);
  const maxZ = ticks[0]?.z ?? 0;
  const minZ = ticks.at(-1)?.z ?? maxZ;
  const spanPx = Math.max(8, ticks.length - 1) * rowHeightPx;
  const toY = (z) => headerHeightPx + rowHeightPx / 2
    + (maxZ === minZ ? 0 : (maxZ - z) / (maxZ - minZ) * spanPx);
  return {
    ticks,
    toY,
    contentHeightPx: Math.max(viewportHeightPx, headerHeightPx + spanPx + rowHeightPx),
  };
}

export function graphWidthForLaneCount(laneCount, laneWidthPx = LANE_WIDTH_PX) {
  return LANE_LEFT_MARGIN_PX + Math.max(1, laneCount) * laneWidthPx + 10;
}

// One lane per parallel EXPERIENCE branch (root branches included), plus fallback
// lanes for FACT positions that do not belong to a visible EXPERIENCE.
// Lanes are ordered by depth, then by lane position — this count is what drives the
// responsive left/right width split of the 2D view.
export function computeLaneIndexByKey(payload) {
  const laneIndexByKey = new Map();
  payload.nodes3d
    .filter((node) => node.entityType === "EXPERIENCE")
    .map((node) => ({ key: positionKey(node.x, node.y), x: node.x, y: node.y }))
    .sort((left, right) => (left.x - right.x) || (left.y - right.y))
    .forEach(({ key }) => {
      if (!laneIndexByKey.has(key)) laneIndexByKey.set(key, laneIndexByKey.size);
    });
  payload.nodes3d.filter((node) => node.entityType === "FACT").forEach((node) => {
    const key = positionKey(node.x, node.y);
    if (!laneIndexByKey.has(key)) laneIndexByKey.set(key, laneIndexByKey.size);
  });
  return laneIndexByKey;
}

// Row index shared by the 2D graph and the FACT table: rows are ordered by z
// (newest first, so the table reads newest → oldest top to bottom), and a fact that
// appears on multiple lanes (ancestor EXPERIENCE copies) shares a single row.
export function computeFactRowIndexById(payload) {
  return new Map(computeFactRows(payload).map((node, index) => [factRowKey(node), index]));
}

export function laneX(laneIndexByKey, key, laneWidthPx = LANE_WIDTH_PX) {
  return (laneIndexByKey.get(key) ?? 0) * laneWidthPx;
}

// Pixel Y, measured from the top of the scrollable content (header included), of the
// vertical center of a row — the exact same formula the HTML table renders that row at
// (headerHeightPx + rowIndex * rowHeightPx + half a row). Sharing one native `scrollTop`
// between the two panes is therefore enough to keep them pixel-aligned. Accepts the *actual*
// measured header/row height (see HasmVisualizerComponent.jsx) so the graph always matches
// whatever the table really rendered at, not just the nominal ROW_HEIGHT_PX/TABLE_HEADER_HEIGHT_PX
// constants (which a browser's own font metrics or a host app's CSS could nudge slightly).
export function rowCenterY(rowIndex, rowHeightPx = ROW_HEIGHT_PX, headerHeightPx = TABLE_HEADER_HEIGHT_PX) {
  return headerHeightPx + rowIndex * rowHeightPx + rowHeightPx / 2;
}
