// Barrel export for the self-contained 3D visualizer folder.
// Copying this entire directory (plus the sibling src/hasm_color_pattern and
// src/hasm_logger folders it depends on) is enough to reproduce the same 3D visualizer.
export { HasmVisualizerComponent, default } from './HasmVisualizerComponent.jsx';
export { EntityIcon } from './EntityIcon.jsx';
export { createCommitGraph, limitRenderedNodes, DEFAULT_MAX_RENDERED_NODES } from './threeCommitGraph.js';
export { createCommitGraph2D } from './twoCommitGraph.js';
export { DEFAULT_LAYOUT_FILTER, nextLayoutFilter, TIME_SCALE_MODES } from './layoutFilter.js';
export { computeVisualizerLayoutJS } from './layoutCalculator.js';
export { SAMPLE_HASM_MODELS } from './sampleModels.js';
export {
  EMPTY_SCOPE,
  countModelEntities,
  isEmptyScope,
  listExperienceOptions,
  listPersonOptions,
  scopeModel,
} from './modelScope.js';
