import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { createLinkGeometryResolver, linkHighlightIds } from "./linkGeometry.js";
import { buildExperienceHierarchy, buildExperienceRelationshipGraph } from "./relationshipGraph.js";

function hexToRgb(hexColor) {
  const hex = String(hexColor).replace("#", "");
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  };
}

function mixHex(firstColor, secondColor, ratio) {
  const first = hexToRgb(firstColor);
  const second = hexToRgb(secondColor);
  const channel = (key) => Math.round(first[key] + (second[key] - first[key]) * ratio);
  return `#${[channel("r"), channel("g"), channel("b")].map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

// WCAG relative luminance, used to derive the contrast ratio between two colors.
function relativeLuminance(hexColor) {
  const { r, g, b } = hexToRgb(hexColor);
  const linear = [r, g, b].map((channel) => channel / 255).map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return (0.2126 * linear[0]) + (0.7152 * linear[1]) + (0.0722 * linear[2]);
}

function contrastRatio(firstColor, secondColor) {
  const lighter = Math.max(relativeLuminance(firstColor), relativeLuminance(secondColor));
  const darker = Math.min(relativeLuminance(firstColor), relativeLuminance(secondColor));
  return (lighter + 0.05) / (darker + 0.05);
}

// Steps a color toward white or away from the background until it reads clearly against it (WCAG AA, ratio >= 4.5).
export function ensureReadableColor(color, backgroundColor, minRatio = 4.5) {
  if (contrastRatio(color, backgroundColor) >= minRatio) return color;
  const target = relativeLuminance(backgroundColor) < 0.5 ? "#ffffff" : "#000000";
  for (let step = 1; step <= 10; step += 1) {
    const candidate = mixHex(color, target, step / 10);
    if (contrastRatio(candidate, backgroundColor) >= minRatio) return candidate;
  }
  return target;
}

// Derives PERSON/EXPERIENCE/FACT accents from the active color pattern instead of fixed hex values, then
// nudges each toward readable contrast so a dark FACT commit never lands on a dark background (or vice versa).
// Shared with the 2D renderer so both modes display identical entity colors.
export function buildEntityColors(theme) {
  const background = theme.textBackgroundColor;
  return {
    EXPERIENCE: ensureReadableColor(theme.mainColor, background),
    FACT: ensureReadableColor(mixHex(theme.mainColor, theme.textColor, 0.5), background),
    LINK: ensureReadableColor(theme.mainColor, background),
  };
}

function hslToHex(hue, saturationPercent, lightnessPercent) {
  const s = saturationPercent / 100;
  const l = lightnessPercent / 100;
  const c = (1 - Math.abs((2 * l) - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - (c / 2);
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const toHex = (channel) => Math.round((channel + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function positionKey(x, y) {
  return `${x.toFixed(2)},${y.toFixed(2)}`;
}
export { positionKey };

function visibleExperienceIds(payload) {
  return new Set((payload.nodes3d || [])
    .filter((node) => node.entityType === "EXPERIENCE")
    .map((node) => String(node.id)));
}

function visibleFactIds(payload) {
  return new Set((payload.nodes3d || [])
    .filter((node) => node.entityType === "FACT")
    .map((node) => String(node.id)));
}

function orderLineageExperienceIds(lineageId, lineageExperienceIds, lineageIdByExperienceId, adjacencyByExperienceId) {
  const orderedIds = [];
  const queuedIds = new Set([lineageId]);
  const pendingIds = [lineageId];
  for (let cursor = 0; cursor < pendingIds.length; cursor += 1) {
    const id = pendingIds[cursor];
    orderedIds.push(id);
    const neighbors = [...(adjacencyByExperienceId.get(id) || new Map()).entries()]
      .filter(([neighborId]) => lineageIdByExperienceId.get(neighborId) === lineageId
        && !queuedIds.has(neighborId))
      .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0]));
    neighbors.forEach(([neighborId]) => {
      queuedIds.add(neighborId);
      pendingIds.push(neighborId);
    });
  }
  lineageExperienceIds.forEach((id) => {
    if (!queuedIds.has(id)) orderedIds.push(id);
  });
  return orderedIds;
}

// [REQ-03-RULE-009] Visible parent-connected lineages occupy contiguous portions of a full-wheel
// palette; weighted relationship neighbors receive nearby hues, while density and depth adjust tone.
export function buildExperienceColorMaps(payload, theme, model = {}) {
  const background = theme.textBackgroundColor;
  const trunkColorByPositionKey = new Map();
  const trunkColorByEntityId = new Map();
  const factColorByPositionKey = new Map();
  const visibleExperienceIdsForGraph = visibleExperienceIds(payload);
  const { relationshipCountByExperienceId, adjacencyByExperienceId } = buildExperienceRelationshipGraph(
    model,
    { experienceIds: visibleExperienceIdsForGraph, factIds: visibleFactIds(payload) },
  );
  const { depthByExperienceId, lineageIdByExperienceId } = buildExperienceHierarchy(
    model,
    visibleExperienceIdsForGraph,
  );
  const experienceIdsByLineageId = new Map();
  lineageIdByExperienceId.forEach((lineageId, id) => {
    const ids = experienceIdsByLineageId.get(lineageId) || [];
    ids.push(id);
    experienceIdsByLineageId.set(lineageId, ids);
  });
  const lineageIds = [...experienceIdsByLineageId.keys()].sort();
  const orderedExperienceIds = lineageIds.flatMap((lineageId) => (
    orderLineageExperienceIds(
      lineageId,
      experienceIdsByLineageId.get(lineageId).sort(),
      lineageIdByExperienceId,
      adjacencyByExperienceId,
    )
  ));
  const hueByExperienceId = new Map(orderedExperienceIds.map((id, index) => [
    id,
    (360 * (index + 0.5)) / Math.max(orderedExperienceIds.length, 1),
  ]));
  const maxRelationshipCount = [...relationshipCountByExperienceId.values()]
    .reduce((maximum, count) => Math.max(maximum, count), 0);
  const maxDepth = [...depthByExperienceId.values()]
    .reduce((maximum, depth) => Math.max(maximum, depth), 0);
  (payload.nodes3d || []).filter((node) => node.entityType === "EXPERIENCE").forEach((node) => {
    const id = String(node.id);
    const density = maxRelationshipCount
      ? Math.log1p(relationshipCountByExperienceId.get(id) || 0) / Math.log1p(maxRelationshipCount)
      : 0;
    const depth = depthByExperienceId.get(id) || 0;
    const depthRatio = maxDepth ? depth / maxDepth : 0;
    const hue = hueByExperienceId.get(id) || 0;
    const saturation = 55 + (30 * density);
    const lightness = 70 - (16 * density) - (8 * depthRatio);
    const baseColor = hslToHex(hue, saturation, lightness);
    const trunkColor = ensureReadableColor(baseColor, background);
    const factColor = ensureReadableColor(mixHex(baseColor, theme.textColor, 0.4), background);
    const key = positionKey(node.x, node.y);
    trunkColorByPositionKey.set(key, trunkColor);
    trunkColorByEntityId.set(id, trunkColor);
    factColorByPositionKey.set(key, factColor);
  });
  return { trunkColorByPositionKey, trunkColorByEntityId, factColorByPositionKey };
}

// Number of Z-axis tick labels drawn at most. Each label is a canvas-backed sprite, so a package
// with thousands of distinct FACT timestamps would otherwise exhaust GPU memory on the axis alone.
const MAX_TIMELINE_TICKS = 60;

// Ceiling on FACT meshes handed to the scene, so a scoped large package degrades quickly instead of
// spending seconds constructing meshes the camera cannot inspect in one view.
export const DEFAULT_MAX_RENDERED_NODES = 1200;

const FOV_CULLING_MARGIN = 1.2;

/// Trims a layout payload to a renderable size, returning the payload plus a human-readable warning
/// when nodes were dropped. EXPERIENCE and PERSON nodes are always kept (branch geometry and LINK
/// endpoints depend on them); only FACT nodes are trimmed.
export function limitRenderedNodes(payload, maxNodes = DEFAULT_MAX_RENDERED_NODES) {
  const nodes = payload?.nodes3d || [];
  if (!Number.isFinite(maxNodes) || maxNodes <= 0 || nodes.length <= maxNodes) {
    return { payload, warning: "" };
  }
  const experienceNodes = nodes.filter((node) => node.entityType === "EXPERIENCE");
  const personNodes = nodes.filter((node) => node.entityType === "PERSON");
  const allFactNodes = nodes.filter((node) => node.entityType === "FACT");
  const factNodes = [];
  const groups = new Map();
  allFactNodes.forEach((node) => {
    if (!groups.has(node.id)) groups.set(node.id, []);
    groups.get(node.id).push(node);
  });
  const available = Math.max(maxNodes - experienceNodes.length - personNodes.length, 0);
  groups.forEach((group) => { if (factNodes.length + group.length <= available) factNodes.push(...group); });
  const dropped = allFactNodes.length - factNodes.length;
  const keptIds = new Set([...experienceNodes, ...personNodes, ...factNodes].map((node) => node.id));
  const lines3d = (payload.lines3d || []).filter((line) => {
    if (line.lineType === "FACT_INTERVAL") return keptIds.has(line.id);
    if (line.lineType !== "LINK") return true;
    return keptIds.has(line.fromId) && keptIds.has(line.toId);
  });
  return {
    payload: { ...payload, nodes3d: [...experienceNodes, ...personNodes, ...factNodes], lines3d },
    warning: `Showing ${factNodes.length} of ${allFactNodes.length} FACT nodes. Narrow the PERSON or EXPERIENCE scope to see the remaining ${dropped}.`,
  };
}

// Sprite textures are cached by text and color so repeated timeline labels reuse one GPU texture.
const labelTextureCache = new Map();

function labelTexture(text, color) {
  const cacheKey = `${color}|${text}`;
  const cached = labelTextureCache.get(cacheKey);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  context.font = "28px sans-serif";
  context.fillStyle = color;
  context.textBaseline = "middle";
  context.fillText(text, 4, 32);
  const texture = new THREE.CanvasTexture(canvas);
  labelTextureCache.set(cacheKey, texture);
  return texture;
}

function createTimelineLabel(text, color) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(text, color), transparent: true, depthTest: false }));
  sprite.scale.set(3, 0.75, 1);
  return sprite;
}

// Replaces the xy-plane grid with a single Z-axis timeline. Tick positions come directly from the FACT z
// coordinates already computed by the selected TimeScaleMode, so the axis adapts to Linear/Logarithmic/SequentialIndex automatically.
function createTimelineAxis(scene, payload, factDatesById, color) {
  const disposables = [];
  const factNodes = payload.nodes3d.filter((node) => node.entityType === "FACT");
  if (factNodes.length === 0) return disposables;

  const axisX = -12;
  const axisY = 0;
  // Reduce instead of Math.max(...spread): the spread form throws past ~100k arguments.
  const maxZ = factNodes.reduce((highest, node) => Math.max(highest, node.z), 0);
  const axisGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(axisX, axisY, 0), new THREE.Vector3(axisX, axisY, maxZ)]);
  const axisMaterial = new THREE.LineBasicMaterial({ color });
  const axisLine = new THREE.Line(axisGeometry, axisMaterial);
  scene.add(axisLine);
  disposables.push(axisLine);

  const firstFactByZ = new Map();
  factNodes.forEach((node) => {
    if (!firstFactByZ.has(node.z)) firstFactByZ.set(node.z, node);
  });
  const allTickZValues = [...firstFactByZ.keys()].sort((left, right) => left - right);
  // Evenly sample the timeline when a package has more distinct timestamps than the tick budget.
  const tickStride = Math.max(1, Math.ceil(allTickZValues.length / MAX_TIMELINE_TICKS));
  const tickZValues = allTickZValues.filter((_value, index) => index % tickStride === 0);

  tickZValues.forEach((z, index) => {
    const tickGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(axisX - 0.4, axisY, z), new THREE.Vector3(axisX + 0.4, axisY, z)]);
    const tickMaterial = new THREE.LineBasicMaterial({ color });
    const tick = new THREE.Line(tickGeometry, tickMaterial);
    scene.add(tick);
    disposables.push(tick);

    const factAtZ = firstFactByZ.get(z);
    const label = factAtZ?.factTime || factDatesById?.get(factAtZ?.id) || `#${(index * tickStride) + 1}`;
    const sprite = createTimelineLabel(label, color);
    sprite.position.set(axisX - 2.2, axisY, z);
    scene.add(sprite);
    disposables.push(sprite);
  });

  return disposables;
}

// SEQ-MD-03: include curved connectors and labels, not just FACT positions.
function graphBounds(payload) {
  const bounds = new THREE.Box3();
  payload.nodes3d.forEach((node) => {
    if (node.entityType !== "PERSON") bounds.expandByPoint(new THREE.Vector3(node.x, node.y, node.z));
  });
  payload.lines3d.forEach((line) => {
    [line.from, line.to, ...(line.controlPoints || [])].forEach((point) => {
      bounds.expandByPoint(new THREE.Vector3(...point));
    });
  });
  const facts = payload.nodes3d.filter((node) => node.entityType === "FACT");
  if (facts.length) {
    const maxZ = facts.reduce((highest, node) => Math.max(highest, node.z), 0);
    bounds.expandByPoint(new THREE.Vector3(-14.2, 0, 0));
    bounds.expandByPoint(new THREE.Vector3(-14.2, 0, maxZ));
  }
  if (bounds.isEmpty()) bounds.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  bounds.min.sub(new THREE.Vector3(2, 2, 0.6));
  bounds.max.add(new THREE.Vector3(2, 2, 0.6));
  return bounds;
}

// [REQ-03-RULE-027] Render the 3D graph with persistent search emphasis.
export function createCommitGraph(container, payload, theme, onSelect, onHover, factDatesById, initialViewState, onError, relationshipModel = {}) {
  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(theme.textBackgroundColor);
  const entityColors = buildEntityColors(theme);
  const { trunkColorByPositionKey, factColorByPositionKey } = buildExperienceColorMaps(payload, theme, relationshipModel);

  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
  const bounds = graphBounds(payload);
  const sphere = bounds.getBoundingSphere(new THREE.Sphere());
  const restore3D = initialViewState && initialViewState.position && initialViewState.quaternion;
  if (restore3D && initialViewState.up) camera.up.copy(initialViewState.up);
  else if (!restore3D) camera.up.set(0, 0, 1);
  if (restore3D) {
    camera.position.copy(initialViewState.position);
    camera.quaternion.copy(initialViewState.quaternion);
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch (error) {
    if (onError) {
      onError(error);
      return () => {};
    }
    throw error;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  container.appendChild(renderer.domElement);
  renderer.domElement.style.touchAction = "none";

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = false;
  controls.enablePan = true;
  controls.minDistance = 4;
  let autoFitDirection = null;
  const fitView = (direction) => {
    const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2);
    const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * camera.aspect);
    const right = new THREE.Vector3().crossVectors(camera.up, direction).normalize();
    const up = new THREE.Vector3().crossVectors(direction, right).normalize();
    let distance = controls.minDistance;
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
          const corner = new THREE.Vector3(x, y, z).sub(sphere.center);
          const depth = corner.dot(direction);
          const extent = Math.max(Math.abs(corner.dot(right)) / Math.tan(horizontalHalfFov),
            Math.abs(corner.dot(up)) / Math.tan(verticalHalfFov));
          distance = Math.max(distance, depth + extent * 1.1, depth + camera.near * 2);
        }
      }
    }
    controls.target.copy(sphere.center);
    camera.position.copy(sphere.center).addScaledVector(direction, distance);
    controls.maxDistance = Math.max(80, distance * 10);
    camera.far = Math.max(1000, controls.maxDistance + sphere.radius * 2);
    camera.updateProjectionMatrix();
    controls.update();
  };
  if (restore3D) {
    if (initialViewState.target) controls.target.copy(initialViewState.target);
    const distance = camera.position.distanceTo(controls.target);
    controls.maxDistance = Math.max(80, distance * 10);
    camera.far = Math.max(1000, controls.maxDistance + sphere.radius * 2);
    camera.updateProjectionMatrix();
  } else {
    autoFitDirection = new THREE.Vector3(13, 11, 0).normalize();
    fitView(autoFitDirection);
  }
  controls.update();
  controls.addEventListener("start", () => { autoFitDirection = null; });

  scene.add(new THREE.AmbientLight(theme.textColor, 1.5));
  const keyLight = new THREE.DirectionalLight(theme.mainColor, 2);
  keyLight.position.set(8, 12, 10);
  scene.add(keyLight);

  const timelineAxisObjects = createTimelineAxis(scene, payload, factDatesById, entityColors.FACT);

  const nodeById = new Map(payload.nodes3d.map((node) => [node.id, node]));
  const experienceIdByPositionKey = new Map(payload.nodes3d
    .filter((node) => node.entityType === "EXPERIENCE")
    .map((node) => [positionKey(node.x, node.y), node.id]));
  const timelineLines = [];
  const lineMeshes = [];
  const fovCulledMeshes = [];
  const experienceMeshesById = new Map();
  const factMeshesById = new Map();
  const experienceLabelObjects = [];
  const experienceLabelsById = new Map();
  const highlightColor = ensureReadableColor(theme.textColor, theme.textBackgroundColor);
  // BRANCH_OUT lands on the child EXPERIENCE (`to`); BRANCH_MERGE departs from it (`from`); everything else uses `to`.
  const resolveLineColor = (line) => {
    const endpoint = line.lineType === "BRANCH_MERGE" ? line.from : line.to;
    return trunkColorByPositionKey.get(positionKey(endpoint[0], endpoint[1])) || entityColors.EXPERIENCE;
  };
  payload.lines3d.filter((line) => line.lineType !== "LINK").forEach((line) => {
    const from = new THREE.Vector3(...line.from);
    const to = new THREE.Vector3(...line.to);
    const points = line.controlPoints?.length
      ? new THREE.QuadraticBezierCurve3(from, new THREE.Vector3(...line.controlPoints[0]), to).getPoints(24)
      : [from, to];
    const color = resolveLineColor(line);
    const interval = line.lineType === "FACT_INTERVAL";
    if (interval) {
      const geometry = new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 1, 0.14, 8, false);
      const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false });
      const mesh = new THREE.Mesh(geometry, material);
      scene.add(mesh);
      lineMeshes.push(mesh);
      fovCulledMeshes.push(mesh);
      return;
    }
    const curve = new THREE.CatmullRomCurve3(points);
    const geometry = new THREE.TubeGeometry(curve, Math.max(points.length - 1, 1), 0.075, 8, false);
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.1 });
    const mesh = new THREE.Mesh(geometry, material);
    const nodeId = line.lineType === "BRANCH" ? line.id.replace("branch-", "") : null;
    const node = nodeId ? nodeById.get(nodeId) : null;
    mesh.userData = { ...node, baseColor: color, baseOpacity: 1 };
    if (node) {
      timelineLines.push(mesh);
      experienceMeshesById.set(node.id, mesh);
      // Unlike the FACT/EXPERIENCE tooltip (hover-only), the EXPERIENCE name itself must always be
      // legible - a sprite with depthTest disabled never gets hidden behind FACT boxes or other
      // branch tubes, unlike a name simply drawn onto the tube's own material.
      const label = createTimelineLabel(node.label, color);
      label.position.set(from.x - 1.4, from.y, from.z);
      label.renderOrder = 1;
      scene.add(label);
      experienceLabelObjects.push(label);
      experienceLabelsById.set(node.id, label);
    }
    lineMeshes.push(mesh);
    fovCulledMeshes.push(mesh);
    scene.add(mesh);
  });


  const resolveLinkGeometry = createLinkGeometryResolver(payload);
  const linkRecords = [];
  const linkMeshesByEndpointId = new Map();
  const linkHoverMeshes = [];
  const trackLinkMesh = (id, mesh) => {
    const list = linkMeshesByEndpointId.get(id) || [];
    list.push(mesh);
    linkMeshesByEndpointId.set(id, list);
  };
  payload.lines3d.filter((line) => line.lineType === "LINK").forEach((line) => {
    const color = entityColors.LINK;
    const fromLabel = nodeById.get(line.fromId)?.label || line.fromId;
    const toLabel = nodeById.get(line.toId)?.label || line.toId;
    const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    geometry.setAttribute("lineDistance", new THREE.Float32BufferAttribute([0, 0], 1));
    const material = new THREE.LineDashedMaterial({ color, transparent: true, opacity: 0.7, dashSize: 0.35, gapSize: 0.2 });
    const mesh = new THREE.Line(geometry, material);
    mesh.userData = { baseColor: color, baseOpacity: 0.7, highlightOpacity: 1 };
    // Extra hover metadata (on top of baseColor/baseOpacity above) so hovering this shape shows
    // LINK information, and hovering it also highlights both of its endpoint entities.
    mesh.userData.entityType = "LINK";
    mesh.userData.id = line.id;
    mesh.userData.label = `${fromLabel} \u2194 ${toLabel}`;
    mesh.userData.linkedEntityIds = [line.fromId, line.toId];
    scene.add(mesh);
    lineMeshes.push(mesh);
    linkHoverMeshes.push(mesh);
    linkRecords.push({ line, mesh });
    trackLinkMesh(line.fromId, mesh);
    trackLinkMesh(line.toId, mesh);
  });

  // FACTs are points: directly recorded ones are solid spheres; recursive ancestor reflections
  // are hollow rings so they remain distinguishable without implying a second event.
  const directFactGeometry = new THREE.SphereGeometry(0.28, 12, 8);
  const reflectedFactGeometry = new THREE.TorusGeometry(0.22, 0.06, 6, 16);
  const nodes = payload.nodes3d.filter((node) => node.entityType === "FACT").map((node) => {
    const color = factColorByPositionKey.get(positionKey(node.x, node.y)) || entityColors.FACT;
    const geometry = node.isDirectFact ? directFactGeometry : reflectedFactGeometry;
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.15 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(node.x, node.y, node.z);
    mesh.userData = { ...node, baseColor: color, baseOpacity: 1 };
    if (!node.isDirectFact) {
      // Pick the hollow center as FACT too, instead of the timeline behind the ring.
      const hitTarget = new THREE.Mesh(directFactGeometry, material);
      hitTarget.position.copy(mesh.position);
      hitTarget.userData = mesh.userData;
      hitTarget.updateMatrixWorld();
      mesh.raycast = (raycaster, intersections) => hitTarget.raycast(raycaster, intersections);
    }
    const meshes = factMeshesById.get(node.id) || [];
    meshes.push(mesh);
    factMeshesById.set(node.id, meshes);
    scene.add(mesh);
    fovCulledMeshes.push(mesh);
    return mesh;
  });

  const frustum = new THREE.Frustum();
  const projectionMatrix = new THREE.Matrix4();
  const updateLinkGeometry = () => {
    const viewport = {
      width: renderer.domElement.clientWidth || width,
      height: renderer.domElement.clientHeight || height,
      project: (point) => new THREE.Vector4(...point, 1).applyMatrix4(projectionMatrix).toArray(),
    };
    linkRecords.forEach(({ line, mesh }) => {
      const endpoints = resolveLinkGeometry(line, viewport);
      mesh.visible = Boolean(endpoints);
      if (!endpoints) return;
      const positions = mesh.geometry.getAttribute("position");
      positions.setXYZ(0, ...endpoints.from);
      positions.setXYZ(1, ...endpoints.to);
      positions.needsUpdate = true;
      mesh.geometry.computeBoundingSphere();
      const distances = mesh.geometry.getAttribute("lineDistance");
      distances.setX(1, Math.hypot(...endpoints.to.map((value, index) => value - endpoints.from[index])));
      distances.needsUpdate = true;
    });
  };
  const cullingSphere = new THREE.Sphere();
  const updateFovSelection = () => {
    camera.updateMatrixWorld();
    projectionMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projectionMatrix);
    fovCulledMeshes.forEach((mesh) => {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      cullingSphere.copy(mesh.geometry.boundingSphere).applyMatrix4(mesh.matrixWorld);
      cullingSphere.radius *= FOV_CULLING_MARGIN;
      mesh.visible = frustum.intersectsSphere(cullingSphere);
    });
  };

  const renderVisibleScene = () => {
    if (renderFailed) return;
    try {
      updateFovSelection();
      updateLinkGeometry();
      renderer.render(scene, camera);
    } catch (error) {
      reportRendererError(error);
    }
  };
  let renderFailed = false;
  const reportRendererError = (error) => {
    if (renderFailed) return;
    renderFailed = true;
    if (onError) onError(error);
    else throw error;
  };
  const handleContextLost = (event) => {
    event.preventDefault();
    reportRendererError(new Error("WebGL context was lost."));
  };
  renderer.domElement.addEventListener("webglcontextlost", handleContextLost);

  let hovered = null;
  let searchKeys = new Set();
  let selectedSearch = null;
  const setHighlight = (node) => {
    hovered = node;
    const highlightedIds = new Set(node ? [node.id, ...(node.linkedEntityIds || []), ...(node.parentExperienceIds || [])] : []);
    if (node?.entityType === "FACT") {
      const experienceId = experienceIdByPositionKey.get(positionKey(node.x, node.y));
      if (experienceId) highlightedIds.add(experienceId);
    }
    experienceMeshesById.forEach((mesh, id) => {
      const matched = searchKeys.has(`EXPERIENCE:${id}`);
      const selected = selectedSearch === `EXPERIENCE:${id}`;
      mesh.material.color.set(highlightedIds.has(id) || matched ? highlightColor : mesh.userData.baseColor);
      mesh.material.emissive.set(matched ? highlightColor : 0x000000);
      mesh.material.emissiveIntensity = selected ? 0.8 : 0.25;
      experienceLabelsById.get(id)?.scale.set(selected ? 4.5 : 3, selected ? 1.125 : 0.75, 1);
    });
    factMeshesById.forEach((meshes, id) => {
      meshes.forEach((mesh) => {
        const matched = searchKeys.has(`FACT:${id}`);
        const selected = selectedSearch === `FACT:${id}`;
        const highlighted = highlightedIds.has(id) || matched;
        mesh.material.color.set(highlighted ? highlightColor : mesh.userData.baseColor);
        mesh.material.opacity = highlighted ? 1 : mesh.userData.baseOpacity;
        mesh.scale.setScalar(selected ? 2 : matched ? 1.4 : 1);
        mesh.material.emissive.set(matched ? highlightColor : 0x000000);
        mesh.material.emissiveIntensity = selected ? 0.8 : 0.25;
      });
    });
    // LINK meshes are always visible; emphasize (brighter color, higher opacity) whenever a
    // hovered node owns one of their endpoints.
    const emphasizedLinkMeshes = new Set();
    linkHighlightIds(node).forEach((id) => (linkMeshesByEndpointId.get(id) || []).forEach((mesh) => emphasizedLinkMeshes.add(mesh)));
    linkMeshesByEndpointId.forEach((meshes) => meshes.forEach((mesh) => {
      const emphasized = emphasizedLinkMeshes.has(mesh);
      mesh.material.color.set(emphasized ? highlightColor : mesh.userData.baseColor);
      mesh.material.opacity = emphasized ? mesh.userData.highlightOpacity : mesh.userData.baseOpacity;
    }));
    linkRecords.forEach(({ line, mesh }) => {
      const searchKey = `LINK:${line.id}`;
      if (searchKeys.has(searchKey)) {
        mesh.material.color.set(highlightColor);
        mesh.material.opacity = 1;
      }
      mesh.material.dashSize = searchKey === selectedSearch ? 0.8 : 0.35;
    });
    renderVisibleScene();
  };

  const raycaster = new THREE.Raycaster();
  raycaster.params.Line.threshold = 0.3;
  const pointer = new THREE.Vector2();
  let lastHoverAt = 0;
  const pointerPosition = (event) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  };
  const intersectEntity = (event) => {
    pointerPosition(event);
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects([...nodes, ...timelineLines, ...linkHoverMeshes].filter((mesh) => mesh.visible))[0]?.object.userData;
  };
  const handleMove = (event) => {
    if (performance.now() - lastHoverAt < 100) return;
    lastHoverAt = performance.now();
    const node = intersectEntity(event) || null;
    setHighlight(node);
    onHover(node, event);
  };
  const handleClick = (event) => {
    const node = intersectEntity(event);
    if (node) onSelect(node);
  };
  const handleLeave = (event) => {
    setHighlight(null);
    onHover(null, event);
  };
  renderer.domElement.addEventListener("pointermove", handleMove);
  renderer.domElement.addEventListener("pointerleave", handleLeave);
  renderer.domElement.addEventListener("click", handleClick);

  const resize = () => {
    const nextWidth = Math.max(container.clientWidth, 1);
    const nextHeight = Math.max(container.clientHeight, 1);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(nextWidth, nextHeight);
    if (autoFitDirection) fitView(autoFitDirection);
    renderVisibleScene();
  };
  window.addEventListener("resize", resize);
  const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
  resizeObserver?.observe(container);
  controls.addEventListener("change", renderVisibleScene);
  renderVisibleScene();

  const disposeFn = () => {
    window.removeEventListener("resize", resize);
    resizeObserver?.disconnect();
    renderer.domElement.removeEventListener("pointermove", handleMove);
    renderer.domElement.removeEventListener("pointerleave", handleLeave);
    renderer.domElement.removeEventListener("click", handleClick);
    controls.dispose();
    directFactGeometry.dispose();
    reflectedFactGeometry.dispose();
    nodes.forEach((node) => { node.material.dispose(); });
    lineMeshes.forEach((line) => { line.geometry.dispose(); line.material.dispose(); });
    timelineAxisObjects.forEach((object) => {
      object.geometry?.dispose();
      // Label textures live in a process-wide cache and are deliberately not disposed here.
      object.material?.dispose();
    });
    experienceLabelObjects.forEach((sprite) => { sprite.material?.dispose(); });
    renderer.domElement.removeEventListener("webglcontextlost", handleContextLost);
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };
  disposeFn.getViewState = () => ({
    position: camera.position.clone(),
    quaternion: camera.quaternion.clone(),
    target: controls.target.clone(),
    up: camera.up.clone(),
  });
  disposeFn.setTopView = () => {
    autoFitDirection = camera.up.z === 1
      ? new THREE.Vector3(0, -0.000001, 1).normalize()
      : new THREE.Vector3(0, 0, 1);
    fitView(autoFitDirection);
  };
  disposeFn.setSearchHighlights = (keys, selected) => {
    searchKeys = keys;
    selectedSearch = selected;
    setHighlight(hovered);
  };
  return disposeFn;
}
