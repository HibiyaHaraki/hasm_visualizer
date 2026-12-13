import React, { useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createCommitGraph, buildEntityColors, buildExperienceColorMaps, positionKey, limitRenderedNodes, DEFAULT_MAX_RENDERED_NODES } from './threeCommitGraph.js';
import { createCommitGraph2D } from './twoCommitGraph.js';
import { computeFactRows, factRowKey, computeLaneIndexByKey, graphWidthForLaneCount, ROW_HEIGHT_PX, TABLE_HEADER_HEIGHT_PX, TIME_AXIS_WIDTH_PX, deduplicateFactPlacements } from './graph2DLayout.js';
import { DEFAULT_LAYOUT_FILTER, nextLayoutFilter, TIME_SCALE_MODES } from './layoutFilter.js';
import { computeVisualizerLayoutJS } from './layoutCalculator.js';
import { SAMPLE_HASM_MODELS } from './sampleModels.js';
import {
  EMPTY_SCOPE,
  countModelEntities,
  experienceIdOf,
  factIdOf,
  isEmptyScope,
  listExperienceOptions,
  listPersonOptions,
  personIdOf,
  scopeModel,
} from './modelScope.js';
import { getPatternById } from '../hasm_color_pattern/src/index.js';
import { createLogger } from '../hasm_logger/src/react/logger.js';
import './visualizer-design.css';
import { ExperienceBadge, experienceAtNode } from './ExperienceBadge.jsx';
import { ExperienceMultiSelect } from './ExperienceMultiSelect.jsx';
import ExperienceDistribution, { distributionGeometry } from './ExperienceDistribution.jsx';
import { EntityIcon } from './EntityIcon.jsx';
import { SearchControls, SearchResults, useEntitySearch } from './EntitySearch.jsx';
import { renderedSearchKeys, searchResultKey, searchResultModel } from './searchModel.js';

const logger = createLogger('hasm-3d-visualizer');

// Above this entity count an unscoped model is not laid out at all; the user is asked for a
// PERSON / EXPERIENCE selection first, so a 60,000-entity package cannot freeze the UI.
const DEFAULT_SCOPE_PROMPT_THRESHOLD = 2000;

const selectedValues = (element) => Array.from(element.selectedOptions, (option) => option.value).filter(Boolean);

function readIdList(entity, ...keys) {
  for (const key of keys) {
    const value = entity?.[key];
    if (Array.isArray(value)) return value.map(String);
  }
  return [];
}

function limitModelForLayout(model, maxFacts) {
  const facts = model?.facts || [];
  if (!Number.isFinite(maxFacts) || maxFacts <= 0 || facts.length <= maxFacts) {
    return { model, warning: '' };
  }

  const factLimit = Math.max(1, Math.floor(maxFacts));
  const keptFacts = facts.slice(0, factLimit);
  const keptFactIds = new Set(keptFacts.map(factIdOf));
  const keptExperienceIds = new Set(keptFacts.flatMap((fact) => readIdList(fact, 'experience_ids', 'experienceIds')));
  const keptPeopleIds = new Set(keptFacts.flatMap((fact) => readIdList(fact, 'person_ids', 'personIds')));

  const experienceById = new Map((model.experiences || []).map((experience) => [experienceIdOf(experience), experience]));
  const pending = [...keptExperienceIds];
  while (pending.length) {
    const experience = experienceById.get(pending.pop());
    for (const id of readIdList(experience, 'parent_experience_ids', 'parentExperienceIds')) {
      if (!keptExperienceIds.has(id)) {
        keptExperienceIds.add(id);
        pending.push(id);
      }
    }
  }
  const experiences = (model.experiences || []).filter((experience) => keptExperienceIds.has(experienceIdOf(experience)));
  experiences.forEach((experience) => {
    const owner = experience.personId || experience.person_id;
    if (owner) keptPeopleIds.add(String(owner));
  });
  const people = (model.people || []).filter((person) => keptPeopleIds.size === 0 || keptPeopleIds.has(personIdOf(person)));
  const keptEntityIds = new Set([
    ...people.map(personIdOf),
    ...experiences.map(experienceIdOf),
    ...keptFactIds,
  ]);
  const links = (model.links || []).filter((link) => {
    const relatedIds = readIdList(link, 'related_ids', 'relatedIds');
    return relatedIds.length > 0 && relatedIds.every((id) => keptEntityIds.has(id));
  });

  return {
    model: { ...model, people, experiences, facts: keptFacts, links },
    warning: `Loading ${keptFacts.length} of ${facts.length} FACT nodes to keep visualization responsive. Narrow the PERSON or EXPERIENCE scope to inspect more.`,
  };
}

// Native multi-selects only accumulate with Ctrl/Cmd-click, which is easy to miss and unavailable
// on touch. A plain click toggles just the clicked option and keeps the rest of the selection;
// modifier-clicks and keyboard interaction fall through to the browser's own behaviour.
function toggleOptionOnPlainClick(event, apply) {
  const option = event.target;
  if (option.tagName !== 'OPTION' || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const select = event.currentTarget;
  event.preventDefault();
  select.focus();
  option.selected = !option.selected;
  apply(selectedValues(select));
}

// 3D commit graph surface. Without a `model` prop it runs as a self-contained demo over the bundled
// sample packages; with `model` and `computeLayout` it renders a host application's live package,
// so copying this folder (including its hasm_logo submodule) alongside src/hasm_color_pattern
// and src/hasm_logger reproduces both.
// [REQ-03-RULE-024][REQ-03-RULE-027] Icon-first graph chrome and shared search.
export function HasmVisualizerComponent({
  colorPattern = 'classic',
  labels,
  model = null,
  computeLayout = null,
  onSelectNode = null,
  getNodeHref = null,
  maxRenderedNodes = DEFAULT_MAX_RENDERED_NODES,
  scopePromptThreshold = DEFAULT_SCOPE_PROMPT_THRESHOLD,
  factDatesById = null,
  headerSlot = null,
  toolbarSlot = null,
  overlaySlot = null,
  initialViewState = null,
  viewStateRef = null,
  searchEntities = null,
  searchModel = null,
  initialSearchQuery = '',
  initialSearchResponse = null,
  onSearchQueryChange = null,
  onSearchResponseChange = null,
  searchHelp = '',
  onSearchEffect = null,
}) {
  const sceneRef = useRef(null);
  const disposeSceneRef = useRef(() => {});
  // Camera/view state is kept per view mode: 2D (orthographic zoom) and 3D (perspective
  // position/quaternion) states are incompatible, so each mode restores only its own state.
  const viewStateByModeRef = useRef(initialViewState?.views || {});
  const discardNextCaptureRef = useRef(false);
  const lastModeRef = useRef('2d');
  const hasComputedRef = useRef(false);

  const [selectedModelIndex, setSelectedModelIndex] = useState(0);
  const [filter, setFilter] = useState(initialViewState?.filter || DEFAULT_LAYOUT_FILTER);
  const [scope, setScope] = useState(initialViewState?.scope || EMPTY_SCOPE);
  const [scopeOpen, setScopeOpen] = useState(false);
  const scopeMenuRef = useRef(null);
  const scopeButtonRef = useRef(null);
  const scopePanelId = useId();
  const [viewMode, setViewMode] = useState(initialViewState?.viewMode || '2d');
  const settingsRef = useRef(null);
  settingsRef.current = { filter, scope, viewMode };
  const [hoveredNode, setHoveredNode] = useState(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [isSceneRendering, setIsSceneRendering] = useState(false);
  const [is3DReady, setIs3DReady] = useState(false);
  const [renderError, setRenderError] = useState('');
  const [searchScope, setSearchScope] = useState(null);
  const previousSearchViewRef = useRef(null);
  const searchScopeKeyRef = useRef('');
  const [showFactTable, setShowFactTable] = useState(true);
  const [showSearchTable, setShowSearchTable] = useState(false);
  const [selectedSearch, setSelectedSearch] = useState(null);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const rendererFallbackMessage = labels?.rendererFallback || '3D rendering is unavailable; switched to 2D.';
  const renderingFailedMessage = labels?.renderingFailed || 'The 2D graph could not be rendered.';

  useEffect(() => {
    if (!scopeOpen) return undefined;
    const dismissOutside = (event) => {
      if (!scopeMenuRef.current?.contains(event.target)) setScopeOpen(false);
    };
    const dismissOnEscape = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setScopeOpen(false);
      scopeButtonRef.current?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [scopeOpen]);

  const currentSample = SAMPLE_HASM_MODELS[selectedModelIndex] || SAMPLE_HASM_MODELS[0];
  const activeModel = model || currentSample.model;
  const search = useEntitySearch(searchModel || activeModel, searchEntities, initialSearchQuery, onSearchQueryChange,
    initialSearchResponse, onSearchResponseChange);
  const results = search.response?.results || [];
  const searchKeys = useMemo(() => new Set(results.map(searchResultKey)), [search.response]);
  const searchStateRef = useRef(null);
  searchStateRef.current = { searchKeys, selectedSearch };
  useEffect(() => {
    if (search.response) setShowSearchTable(true);
    setSelectedSearch(null);
    setNoticeDismissed(false);
  }, [search.response]);
  useEffect(() => {
    setSearchScope(null);
    previousSearchViewRef.current = null;
  }, [activeModel]);
  const showSampleSelector = !model;

  const baseModel = searchScope || activeModel;
  const personOptions = useMemo(() => listPersonOptions(baseModel), [baseModel]);
  const experienceOptions = useMemo(() => listExperienceOptions(baseModel, scope.personIds), [baseModel, scope.personIds]);
  const scopedModel = useMemo(() => scopeModel(baseModel, scope), [baseModel, scope]);
  const totalEntityCount = useMemo(() => countModelEntities(baseModel), [baseModel]);
  const scopedEntityCount = useMemo(() => countModelEntities(scopedModel), [scopedModel]);
  const scopedNonFactEntityCount = (scopedModel?.people?.length || 0)
    + (scopedModel?.experiences?.length || 0)
    + (scopedModel?.links?.length || 0);
  const needsScope = (isEmptyScope(scope) && totalEntityCount > scopePromptThreshold)
    || (!isEmptyScope(scope) && scopedNonFactEntityCount > scopePromptThreshold);
  const { model: layoutModel, warning: layoutBudgetWarning } = useMemo(
    () => (needsScope ? { model: scopedModel, warning: '' } : limitModelForLayout(scopedModel, maxRenderedNodes)),
    [scopedModel, maxRenderedNodes, needsScope],
  );

  // Layout is computed once per model/filter/scope change and shared by the graph effect below and
  // the 2D FACT table, so the table rows stay aligned with the graph lanes.
  const [layoutPayload, setLayoutPayload] = useState(null);
  const [renderedModel, setRenderedModel] = useState(null);
  const relationshipModel = renderedModel || layoutModel;
  const [renderedZScale, setRenderedZScale] = useState(filter.zScaleFactor);
  const [renderedTimeScale, setRenderedTimeScale] = useState(filter.timeScaleMode);
  const isTimeAxis2D = renderedTimeScale !== 'SequentialIndex';
  useEffect(() => {
    if (needsScope) {
      setLayoutPayload(null);
      return undefined;
    }
    logger.debug('[SEQ-MD-03][LAYOUT] Computing visualizer layout', { filter, scope, entityCount: scopedEntityCount });

    let active = true;
    const isFilterUpdate = hasComputedRef.current;
    // Compute layout through the host when supplied, otherwise via the client-side JS
    // implementation kept in parity with the Rust backend.
    const request = computeLayout
      ? computeLayout(layoutModel, filter, { isFilterUpdate })
      : computeVisualizerLayoutJS(layoutModel, filter);

    Promise.resolve(request)
      .then((payload) => {
        if (!active || !payload) return;
        hasComputedRef.current = true;
        setLayoutPayload(payload);
        setRenderedModel(layoutModel);
        setRenderedZScale(filter.zScaleFactor);
        setRenderedTimeScale(filter.timeScaleMode);
      })
      .catch((error) => {
        // The host owns error presentation and routing; keep the previous scene mounted.
        logger.error('Visualizer layout failed', error);
      });

    return () => { active = false; };
  }, [layoutModel, filter, needsScope, computeLayout, scopedEntityCount, scope]);

  const { payload: renderPayload, warning: budgetWarning } = useMemo(
    () => {
      if (!layoutPayload) return { payload: null, warning: '' };
      const payload = viewMode === '2d' && renderedTimeScale === 'SequentialIndex'
        ? deduplicateFactPlacements(layoutPayload) : layoutPayload;
      return limitRenderedNodes(payload, maxRenderedNodes);
    },
    [layoutPayload, maxRenderedNodes, renderedTimeScale, viewMode],
  );
  const combinedBudgetWarning = [layoutBudgetWarning, budgetWarning].filter(Boolean).join(' ');
  const renderedKeys = useMemo(() => renderedSearchKeys(renderPayload), [renderPayload]);
  const distributionLinks = useMemo(() => new Set(
    viewMode === 'distribution' && renderPayload && renderedModel
      ? distributionGeometry(renderPayload, renderedModel).links.map((link) => `LINK:${link.id}`) : [],
  ), [viewMode, renderPayload, renderedModel]);
  const outsideResults = results.filter((result) => result.entityType !== 'PERSON'
    && !renderedKeys.has(searchResultKey(result)) && !distributionLinks.has(searchResultKey(result)));
  const resultSetKey = JSON.stringify(results.map(searchResultKey).sort());

  // 2D-mode helpers: fact rows (newest first, matching graph rows) and the lane count that
  // drives the graph's pixel width so the FACT table follows the last EXPERIENCE lane.
  const factRows = useMemo(() => {
    if (!renderPayload) return [];
    return computeFactRows(renderPayload);
  }, [renderPayload]);
  const laneCount = useMemo(() => (renderPayload ? computeLaneIndexByKey(renderPayload).size : 1), [renderPayload]);
  const graphPaneWidthPx = graphWidthForLaneCount(laneCount) + (isTimeAxis2D ? TIME_AXIS_WIDTH_PX : 0);
  const rowHeightPx = ROW_HEIGHT_PX * renderedZScale;

  // LINK descriptions keyed by each endpoint entity id, so hovering a FACT (or any other linked
  // entity) can surface "which LINK(s) touch this node" even if its other endpoint is off-screen.
  const linkDescriptionsByNodeId = useMemo(() => {
    const map = new Map();
    if (!renderPayload) return map;
    const nodeLabelById = new Map(renderPayload.nodes3d.map((node) => [node.id, node.label]));
    renderPayload.lines3d.filter((line) => line.lineType === 'LINK').forEach((line) => {
      const fromLabel = nodeLabelById.get(line.fromId) || line.fromId;
      const toLabel = nodeLabelById.get(line.toId) || line.toId;
      const description = `${fromLabel} \u2194 ${toLabel}`;
      [line.fromId, line.toId].forEach((id) => {
        const list = map.get(id) || [];
        list.push(description);
        map.set(id, list);
      });
    });
    return map;
  }, [renderPayload]);

  // Shared vertical scroll offset between the 2D commit graph and the FACT table, so the dot for a
  // FACT and its table row stay at the same height no matter which pane is scrolled. Kept as a ref
  // (not React state): syncing through setState+useEffect adds a render round trip between the two
  // panes updating, which is visible as jitter/shaking during fast or momentum scrolling.
  const scrollTop2DRef = useRef(initialViewState?.views?.['2d']?.scrollTop || 0);
  const factTableRef = useRef(null);
  const graphViewportRef = useRef(null);
  useEffect(() => {
    const viewport = graphViewportRef.current;
    if (!viewport || viewMode !== '2d' || isTimeAxis2D) return undefined;
    const updateScrollbarHeight = () => {
      viewport.parentElement?.style.setProperty(
        '--HasmVisualizer-graph-scrollbar-height',
        `${viewport.offsetHeight - viewport.clientHeight}px`,
      );
    };
    updateScrollbarHeight();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollbarHeight);
    observer?.observe(viewport);
    window.addEventListener('resize', updateScrollbarHeight);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateScrollbarHeight);
    };
  }, [viewMode, isTimeAxis2D, needsScope]);
  // Clamp against the FACT table's own measured scroll extent (not an assumed pane height), so the
  // graph and table can never be driven to different scroll ranges and lose row/dot alignment.
  const clampScroll2D = useCallback((value) => {
    const el = factTableRef.current;
    const maxScrollTop = el
      ? Math.max(0, el.scrollHeight - el.clientHeight)
      : Math.max(0, factRows.length * rowHeightPx + TABLE_HEADER_HEIGHT_PX);
    return Math.min(Math.max(value, 0), maxScrollTop);
  }, [factRows.length, rowHeightPx]);
  // Imperatively pushes a scroll offset to both panes in one synchronous call, so the table row and
  // graph dot move together on the very same frame instead of one lagging behind a React re-render.
  const syncScrollTop2D = useCallback((value) => {
    const clamped = clampScroll2D(value);
    scrollTop2DRef.current = clamped;
    if (factTableRef.current && factTableRef.current.scrollTop !== clamped) {
      factTableRef.current.scrollTop = clamped;
    }
    disposeSceneRef.current?.setScrollTop?.(clamped);
  }, [clampScroll2D]);

  // Mirror table-row hover onto the 2D graph so the corresponding FACT dots are emphasized.
  useEffect(() => {
    if (viewMode !== '2d') return;
    disposeSceneRef.current?.setHighlight?.(hoveredNode ?? null);
  }, [hoveredNode, viewMode]);

  useEffect(() => {
    disposeSceneRef.current?.setSearchHighlights?.(searchKeys, selectedSearch);
  }, [searchKeys, selectedSearch, viewMode]);

  const themeColors = getPatternById(colorPattern).colors;
  const experienceColors = useMemo(() => {
    if (!renderPayload) return null;
    return {
      entityColors: buildEntityColors(themeColors),
      ...buildExperienceColorMaps(renderPayload, themeColors, relationshipModel),
    };
  }, [renderPayload, colorPattern, relationshipModel]);
  const resolvedFactDates = useMemo(() => {
    if (factDatesById) return factDatesById;
    const map = new Map();
    (activeModel?.facts || []).forEach((fact) => {
      map.set(factIdOf(fact), fact.occurred_at || fact.occurredAt || '');
    });
    return map;
  }, [activeModel, factDatesById]);

  const handleSelectNode = useCallback((node) => {
    setSelectedNode(node);
    const { filter, scope, viewMode } = settingsRef.current;
    if (onSelectNode) onSelectNode(node, {
      filter, scope, viewMode,
      views: { ...viewStateByModeRef.current,
        [viewMode]: disposeSceneRef.current.getViewState?.() || viewStateByModeRef.current[viewMode] },
    });
  }, [onSelectNode]);

  useImperativeHandle(viewStateRef, () => ({
    getViewState: () => ({
      ...settingsRef.current,
      views: { ...viewStateByModeRef.current,
        [settingsRef.current.viewMode]: disposeSceneRef.current.getViewState?.()
          || viewStateByModeRef.current[settingsRef.current.viewMode] },
    }),
  }), []);

  const applyPersonIds = useCallback((personIds) => {
    // EXPERIENCE picks that no longer belong to any selected PERSON are dropped.
    const allowed = new Set(listExperienceOptions(baseModel, personIds).map((option) => option.id));
    setScope((current) => ({ personIds, experienceIds: current.experienceIds.filter((id) => allowed.has(id)) }));
    setSelectedNode(null);
  }, [baseModel]);

  const applyExperienceIds = useCallback((experienceIds) => {
    setScope((current) => ({ ...current, experienceIds }));
    setSelectedNode(null);
  }, []);

  useEffect(() => {
    setIs3DReady(false);
    if (viewMode === 'distribution') {
      disposeSceneRef.current = () => {};
      lastModeRef.current = viewMode;
      return undefined;
    }
    if (!sceneRef.current || !renderPayload) return undefined;

    logger.debug(`Rendering ${viewMode.toUpperCase()} commit graph`, {
      filter,
      pattern: colorPattern,
      viewMode,
    });

    // Capture previous camera view state before cleanup, keyed by the mode that created it.
    // Only keep complete states: a state captured from a broken/disposed graph must never be restored.
    const discardPrevious = discardNextCaptureRef.current;
    discardNextCaptureRef.current = false;
    if (!discardPrevious && typeof disposeSceneRef.current?.getViewState === 'function') {
      const captured = disposeSceneRef.current.getViewState();
      const isComplete2D = lastModeRef.current === '2d' && Number.isFinite(captured?.scrollTop);
      const isComplete3D = lastModeRef.current === '3d'
        && captured?.position && captured?.quaternion && captured?.target;
      if (isComplete2D || isComplete3D) {
        viewStateByModeRef.current[lastModeRef.current] = captured;
      }
    }

    // Clean up previous graph instance
    disposeSceneRef.current();
    lastModeRef.current = viewMode;

    // Both renderers share the same layout payload and color derivation; 2D is SVG and does
    // not require WebGL, so it remains available if the host cannot create a 3D context.
    setIsSceneRendering(true);
    let active = true;
    const schedule = window.requestAnimationFrame || ((callback) => window.setTimeout(callback, 0));
    const cancel = window.cancelAnimationFrame || window.clearTimeout;
    const frameId = schedule(() => {
      if (!active || !sceneRef.current) return;
      // Measure what the FACT table actually rendered at (font metrics, host CSS, browser zoom can
      // all nudge this away from the nominal ROW_HEIGHT_PX/TABLE_HEADER_HEIGHT_PX constants), so the
      // 2D graph's row grid always matches the table pixel-for-pixel instead of merely by assumption.
      const tableEl = factTableRef.current?.querySelector('table');
      const measuredHeaderHeightPx = tableEl?.querySelector('thead th')?.getBoundingClientRect().height;
      const measuredRowHeightPx = tableEl?.querySelector('tbody tr')?.getBoundingClientRect().height;
      try {
        const onHover = (node, event) => {
          if (node) setHoveredNode({ ...node, screenX: event.clientX, screenY: event.clientY });
          else setHoveredNode(null);
        };
        if (viewMode === '2d') {
          disposeSceneRef.current = createCommitGraph2D(
            sceneRef.current,
            renderPayload,
            themeColors,
            handleSelectNode,
            onHover,
            resolvedFactDates,
            viewStateByModeRef.current[viewMode],
            {
              onScroll: (nextScrollTop) => syncScrollTop2D(nextScrollTop),
              rowHeightPx: (!isTimeAxis2D && measuredRowHeightPx) || rowHeightPx,
              headerHeightPx: (!isTimeAxis2D && measuredHeaderHeightPx) || TABLE_HEADER_HEIGHT_PX,
              timeScaleMode: renderedTimeScale,
              timeLabel: labels?.factTime || 'Time',
              horizontalScrollElement: graphViewportRef.current,
            },
            relationshipModel,
          );
          // Keep the rebuilt graph at the FACT table's current shared scroll offset.
          if (!isTimeAxis2D) syncScrollTop2D(scrollTop2DRef.current);
        } else {
          const handleThreeError = (error) => {
            logger.warn('Three.js rendering failed; switching to the 2D graph.', error);
            setRenderError(rendererFallbackMessage);
            setIsSceneRendering(false);
            setViewMode('2d');
          };
          disposeSceneRef.current = createCommitGraph(
            sceneRef.current,
            renderPayload,
            themeColors,
            handleSelectNode,
            onHover,
            resolvedFactDates,
            viewStateByModeRef.current[viewMode],
            handleThreeError,
            relationshipModel,
          );
          if (active) setIs3DReady(typeof disposeSceneRef.current.setTopView === 'function');
        }
        disposeSceneRef.current?.setSearchHighlights?.(searchStateRef.current.searchKeys, searchStateRef.current.selectedSearch);
        if (active) setIsSceneRendering(false);
      } catch (error) {
        setIsSceneRendering(false);
        if (viewMode === '3d') {
          logger.warn('3D graph rendering failed; switching to the 2D graph.', error);
          setRenderError(rendererFallbackMessage);
          setViewMode('2d');
        } else {
          logger.error('2D graph rendering failed.', error);
          setRenderError(renderingFailedMessage);
        }
      }
    });

    return () => {
      active = false;
      setIs3DReady(false);
      cancel(frameId);
      setIsSceneRendering(false);
      if (!discardNextCaptureRef.current && typeof disposeSceneRef.current?.getViewState === 'function') {
        const captured = disposeSceneRef.current.getViewState();
        const isComplete = viewMode === '2d'
          ? Number.isFinite(captured?.scrollTop)
          : Boolean(captured?.position && captured?.quaternion && captured?.target);
        if (isComplete) {
          viewStateByModeRef.current[viewMode] = captured;
        }
      }
      disposeSceneRef.current();
      disposeSceneRef.current = () => {};
    };
  }, [renderPayload, viewMode, colorPattern, handleSelectNode, resolvedFactDates, rendererFallbackMessage, renderingFailedMessage, rowHeightPx, renderedTimeScale, labels?.factTime, relationshipModel]);

  const scopeSummary = isEmptyScope(scope)
    ? `${totalEntityCount} entities`
    : `${scopedEntityCount} of ${totalEntityCount} entities`;

  return (
    <main className="visualizer-page HasmVisualizer_Container">

      {headerSlot}

      <SearchControls state={search} help={searchHelp} />
      {search.response && outsideResults.length > 0 && !noticeDismissed
        && (!searchScope || searchScopeKeyRef.current !== resultSetKey) && (
        <div className="HasmVisualizer_SearchPopupAnchor">
        <div className="HasmVisualizer_SearchNotice" role="dialog" aria-label="Search results outside graph">
          <span>{outsideResults.length} search results are outside the current graph.</span>
          <button type="button" className="btn btn-outline-secondary" onClick={() => {
            if (!searchScope) {
              previousSearchViewRef.current = {
                scope, views: { ...viewStateByModeRef.current,
                  [viewMode]: disposeSceneRef.current.getViewState?.() },
              };
            }
            discardNextCaptureRef.current = true;
            viewStateByModeRef.current = {};
            setScope(EMPTY_SCOPE);
            setSearchScope(searchResultModel(searchModel || activeModel, results));
            searchScopeKeyRef.current = resultSetKey;
            logger.info('[SEQ-MD-03][SEARCH] showing search result scope');
          }}>Show all in Graph</button>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setNoticeDismissed(true)}>Dismiss</button>
        </div>
        </div>
      )}
      {searchScope && searchScopeKeyRef.current === resultSetKey && outsideResults.length > 0 && (
        <p role="status">Some results cannot be drawn within the current rendering limits or have no graph geometry.</p>
      )}
      {searchScope && <p role="status">Timeline anchors are selected heuristically; the scope may not be the smallest possible.</p>}
      {searchScope && <button type="button" className="btn btn-outline-secondary" onClick={() => {
        discardNextCaptureRef.current = true;
        viewStateByModeRef.current = previousSearchViewRef.current?.views || {};
        setScope(previousSearchViewRef.current?.scope || EMPTY_SCOPE);
        setSearchScope(null);
        searchScopeKeyRef.current = '';
      }}>Restore previous graph</button>}

      <div className="visualizer-toolbar HasmVisualizer_Toolbar" role="region" aria-label={labels?.graphControls || 'Graph controls'}>
        {showSampleSelector && (
          <div className="HasmVisualizer_ControlGroup HasmVisualizer_SampleGroup">
            <label className="HasmVisualizer_Label" htmlFor="hasm-visualizer-sample">
              {labels?.sampleModel || 'Example .hasm Package'}
            </label>
            <select
              id="hasm-visualizer-sample"
              className="HasmVisualizer_Select form-select form-select-sm"
              value={selectedModelIndex}
              onChange={(e) => {
                viewStateByModeRef.current = {};
                setSelectedModelIndex(Number(e.target.value));
                setScope(EMPTY_SCOPE);
                setSelectedNode(null);
              }}
            >
              {SAMPLE_HASM_MODELS.map((sample, idx) => (
                <option key={sample.fileName} value={idx}>
                  📂 {sample.fileName} — {sample.title}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="HasmVisualizer_ControlGroup HasmVisualizer_ScopeMenu" ref={scopeMenuRef}>
          <span className="HasmVisualizer_Label">{labels?.scope || 'Scope'}</span>
          <button type="button" ref={scopeButtonRef}
            className="HasmVisualizer_ScopeTrigger HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
            aria-expanded={scopeOpen} aria-controls={scopePanelId}
            aria-label={`${labels?.scope || 'Scope'}: ${scopeSummary}`}
            onClick={() => setScopeOpen((open) => !open)}>
            <span>{isEmptyScope(scope) ? (labels?.allEntities || 'All entities') : `${scope.personIds.length + scope.experienceIds.length} ${labels?.selected || 'selected'}`}</span>
            <span className="HasmVisualizer_ScopeCount" role="status">{scopeSummary}</span>
            <span aria-hidden="true">{scopeOpen ? '\u2212' : '+'}</span>
          </button>
          <div id={scopePanelId} className="HasmVisualizer_ScopePanel" hidden={!scopeOpen}
            role="region" aria-label={labels?.scopeSelection || 'Scope selection'}>
            <div className="HasmVisualizer_PanelHeader">
              <h2>{labels?.scopeSelection || 'Scope selection'}</h2>
              <button type="button" className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                onClick={() => { setScopeOpen(false); scopeButtonRef.current?.focus(); }}>
                {labels?.done || 'Done'}
              </button>
            </div>
            <p className="HasmVisualizer_ScopeHint">
              {labels?.scopeHint || 'Click to toggle. Select any number of entries.'}
            </p>
            <div className="HasmVisualizer_ScopeGroup">
              {personOptions.length > 1 && (
                <div className="HasmVisualizer_ScopeField">
                  <label className="HasmVisualizer_Label" htmlFor="hasm-visualizer-person-scope">
                    {labels?.personScope || 'PERSON scope'}
                  </label>
                  <select
                    id="hasm-visualizer-person-scope"
                    className="HasmVisualizer_Select HasmVisualizer_ScopeSelect form-select form-select-sm"
                    multiple
                    size={Math.min(Math.max(personOptions.length, 2), 8)}
                    value={scope.personIds}
                    onMouseDown={(event) => toggleOptionOnPlainClick(event, applyPersonIds)}
                    onChange={(event) => applyPersonIds(selectedValues(event.currentTarget))}
                  >
                    {personOptions.map((option) => (
                      <option key={option.id} value={option.id}>{option.label}</option>
                    ))}
                  </select>
                  <div className="HasmVisualizer_ScopeActions">
                    <button
                      type="button"
                      className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                      onClick={() => applyPersonIds(personOptions.map((option) => option.id))}
                      disabled={personOptions.length === 0 || scope.personIds.length === personOptions.length}
                    >
                      {labels?.selectAll || 'All'}
                    </button>
                    <button
                      type="button"
                      className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                      onClick={() => applyPersonIds([])}
                      disabled={scope.personIds.length === 0}
                    >
                      {labels?.selectNone || 'None'}
                    </button>
                  </div>
                </div>
              )}
              <div className="HasmVisualizer_ScopeField">
                <ExperienceMultiSelect
                  id="hasm-visualizer-experience-scope"
                  label={labels?.experienceScope || 'EXPERIENCE scope'}
                  options={experienceOptions}
                  value={scope.experienceIds}
                  onChange={applyExperienceIds}
                  emptyLabel={labels?.noExperienceAvailable || 'No EXPERIENCE available'}
                  noMatchesLabel={labels?.noMatchingExperiences || 'No matching experiences.'}
                  unavailableLabel={labels?.unavailableExperience || 'Unavailable EXPERIENCE'}
                  removeLabel={(title) => labels?.removeExperience
                    ? labels.removeExperience.replace('{title}', title) : `Remove ${title}`}
                />
                <div className="HasmVisualizer_ScopeActions">
                  <button
                    type="button"
                    className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                    onClick={() => applyExperienceIds(experienceOptions.map((option) => option.id))}
                    disabled={experienceOptions.length === 0 || scope.experienceIds.length === experienceOptions.length}
                  >
                    {labels?.selectAll || 'All'}
                  </button>
                  <button
                    type="button"
                    className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                    onClick={() => applyExperienceIds([])}
                    disabled={scope.experienceIds.length === 0}
                  >
                    {labels?.selectNone || 'None'}
                  </button>
                </div>
              </div>
            </div>
            <div className="HasmVisualizer_ScopeFooter">
              <button
                type="button"
                className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
                onClick={() => { setScope(EMPTY_SCOPE); setSelectedNode(null); }}
                disabled={isEmptyScope(scope)}
              >
                {labels?.clearScope || 'Clear scope'}
              </button>
            </div>
          </div>
        </div>

        <div className="HasmVisualizer_ControlGroup HasmVisualizer_ViewGroup">
          <span className="HasmVisualizer_Label">
            {labels?.viewMode || 'View Mode'}
          </span>
          <div className="HasmVisualizer_ViewToggle btn-group" role="group" aria-label={labels?.viewMode || 'View mode'}>
            <button
              type="button"
              className={`HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary${viewMode === '2d' ? ' is-active active' : ''}`}
              aria-pressed={viewMode === '2d'}
              onClick={() => { setRenderError(''); setViewMode('2d'); }}
            >
              2D
            </button>
            <button
              type="button"
              className={`HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary${viewMode === '3d' ? ' is-active active' : ''}`}
              aria-pressed={viewMode === '3d'}
              onClick={() => { setRenderError(''); setViewMode('3d'); }}
            >
              3D
            </button>
            <button
              type="button"
              className={`HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary${viewMode === 'distribution' ? ' is-active active' : ''}`}
              aria-label={labels?.distributionViewLabel || 'XY EXPERIENCE distribution'}
              aria-pressed={viewMode === 'distribution'}
              onClick={() => { setRenderError(''); setHoveredNode(null); setViewMode('distribution'); }}
            >
              {labels?.distributionView || 'XY'}
            </button>
          </div>
          <div className="HasmVisualizer_ControlGroup">
            <span className="HasmVisualizer_Label">Tables</span>
            <div className="HasmVisualizer_TableToggles">
              {viewMode === '2d' && <label><input type="checkbox" checked={showFactTable}
                onChange={(event) => setShowFactTable(event.target.checked)} /> FACT table</label>}
              <label><input type="checkbox" checked={showSearchTable}
                onChange={(event) => setShowSearchTable(event.target.checked)} /> Search results</label>
            </div>
          </div>
        </div>

        {viewMode === '3d' && (
          <div className="HasmVisualizer_ControlGroup">
            <button
              type="button"
              className="HasmVisualizer_ViewToggleButton btn btn-sm btn-outline-secondary"
              disabled={!is3DReady || isSceneRendering || needsScope}
              onClick={() => {
                logger.debug('[SEQ-MD-03][CAMERA] Showing XY top view');
                disposeSceneRef.current.setTopView?.();
              }}
            >
              {labels?.topView || 'XY top view'}
            </button>
          </div>
        )}

        <div className="HasmVisualizer_ControlGroup HasmVisualizer_TimeGroup">
          <label className="HasmVisualizer_Label" htmlFor="hasm-visualizer-time-scale">
            {labels?.timeScale || 'Time Scale'}
          </label>
          <select
            id="hasm-visualizer-time-scale"
            className="HasmVisualizer_Select form-select form-select-sm"
            value={filter.timeScaleMode}
            onChange={(e) => setFilter(nextLayoutFilter(filter, 'timeScaleMode', e.target.value))}
          >
            {TIME_SCALE_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {mode}
              </option>
            ))}
          </select>
        </div>
        <div className="HasmVisualizer_ControlGroup HasmVisualizer_ScaleGroup">
          <label className="HasmVisualizer_Label" htmlFor="hasm-visualizer-z-scale">
            {labels?.zScale || 'Z Scale'}
          </label>
          <div className="HasmVisualizer_ScaleControl">
            <input
              id="hasm-visualizer-z-scale"
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              className="HasmVisualizer_Input form-range"
              value={filter.zScaleFactor}
              onChange={(e) => setFilter(nextLayoutFilter(filter, 'zScaleFactor', e.target.value))}
            />
            <output htmlFor="hasm-visualizer-z-scale" className="HasmVisualizer_ScaleValue">{filter.zScaleFactor}x</output>
          </div>
        </div>

        {toolbarSlot ? <div className="HasmVisualizer_ToolbarActions">{toolbarSlot}</div> : null}
      </div>

      <div className="HasmVisualizer_GraphAndResults">
      {/* GRAPH STAGE (2D split view or 3D WebGL) */}
      <div className={`graph-stage HasmVisualizer_Stage${viewMode === '2d' && !isTimeAxis2D && !needsScope ? ' HasmVisualizer_StageWithTable' : ''}`} aria-label={viewMode === '2d' ? '2D Commit Graph' : viewMode === '3d' ? '3D Commit Graph' : 'EXPERIENCE distribution graph'}>
        {needsScope ? (
          <p className="HasmVisualizer_ScopePrompt">
            {labels?.scopePrompt
              || (isEmptyScope(scope)
                ? `This package holds ${totalEntityCount} entities. Select a PERSON or EXPERIENCE scope above to visualize part of it.`
                : `This scope contains ${scopedNonFactEntityCount} PERSON, EXPERIENCE, and LINK records. Narrow it to visualize this graph.`)}
          </p>
        ) : viewMode === '2d' ? (
          <div className="HasmVisualizer_Split2D" style={{ '--HasmVisualizer-row-height': `${rowHeightPx}px` }}>
            <div className="HasmVisualizer_GraphViewport2D" ref={graphViewportRef}
              style={{ flexBasis: isTimeAxis2D && !showFactTable ? '100%' : `${graphPaneWidthPx}px` }}
              role="region" aria-label={labels?.graphLanes || 'Graph lanes'} tabIndex={0}>
              <div
                className="graph-canvas HasmVisualizer_Canvas HasmVisualizer_GraphPane2D"
                style={{ width: `${graphPaneWidthPx}px`, ...(isTimeAxis2D ? { minWidth: '100%' } : {}) }}
                ref={sceneRef}
              />
            </div>
            <div
              className={`HasmVisualizer_FactTablePane${showFactTable ? '' : ' HasmVisualizer_FactTableHidden'}`}
              ref={factTableRef}
              onScroll={(event) => syncScrollTop2D(event.currentTarget.scrollTop)}
            >
              <table className="HasmVisualizer_FactTable">
                <thead>
                  <tr>
                    <th aria-label={labels?.factTitle || 'FACT'} title={labels?.factTitle || 'FACT'}>
                      <EntityIcon type="FACT" decorative /><span className="visually-hidden">{labels?.factTitle || 'FACT'}</span>
                    </th>
                    <th>{labels?.factTime || 'Time'}</th>
                  </tr>
                </thead>
                <tbody>
                  {factRows.map((row) => {
                    const isActive = hoveredNode?.id === row.id || selectedNode?.id === row.id;
                    const experience = experienceAtNode(renderPayload, row);
                    const experienceColor = experience && experienceColors?.trunkColorByPositionKey.get(positionKey(experience.x, experience.y));
                    return (
                      <tr
                        key={factRowKey(row)}
                        className={isActive ? 'is-active' : ''}
                        onMouseEnter={(event) => setHoveredNode({ ...row, screenX: event.clientX, screenY: event.clientY })}
                        onMouseLeave={() => setHoveredNode(null)}
                        onClick={() => handleSelectNode(row)}
                      >
                        <td title={row.label}>
                          <ExperienceBadge experience={experience} color={experienceColor} theme={themeColors} inline
                            href={experience && onSelectNode ? getNodeHref?.(experience) : undefined}
                            onSelect={handleSelectNode} />
                          {' '}
                          <span className="HasmVisualizer_FactTitle">
                            {row.label}
                            {row.factEndpoint ? ` (${row.factEndpoint})` : ''}
                          </span>
                        </td>
                        <td>{row.factTime || resolvedFactDates.get(row.id) || ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : viewMode === 'distribution' ? (
          renderPayload && renderedModel && <ExperienceDistribution
            payload={renderPayload} model={renderedModel}
            theme={themeColors} onSelect={handleSelectNode}
            searchKeys={searchKeys} selectedSearch={selectedSearch}
            onHover={(node, event) => setHoveredNode(node ? { ...node, screenX: event.clientX, screenY: event.clientY } : null)} />
        ) : (
          <div className="graph-canvas HasmVisualizer_Canvas" ref={sceneRef} />
        )}

        {combinedBudgetWarning ? <p className="graph-warning HasmVisualizer_BudgetWarning">{combinedBudgetWarning}</p> : null}
        {renderError ? <p className="graph-warning HasmVisualizer_RenderError" role="alert">{renderError}</p> : null}

        {isSceneRendering ? (
          <div className="HasmVisualizer_RenderSpinner" role="status" aria-label={labels?.rendering || 'Rendering visualizer'}>
            <span className="HasmVisualizer_RenderSpinnerIcon" aria-hidden="true" />
          </div>
        ) : null}

        {overlaySlot}

        {hoveredNode && (
          <div
            className="graph-tooltip HasmVisualizer_Tooltip"
            style={{ left: hoveredNode.screenX, top: hoveredNode.screenY }}
          >
            <ExperienceBadge experience={experienceAtNode(renderPayload, hoveredNode)}
              color={hoveredNode.entityType === 'FACT' ? experienceColors?.trunkColorByPositionKey.get(positionKey(hoveredNode.x, hoveredNode.y)) : undefined}
              theme={themeColors} />
            <EntityIcon type={hoveredNode.entityType} /> {hoveredNode.label}
            {hoveredNode.entityType === 'EXPERIENCE' && hoveredNode.personName && (
              <div>{labels?.owner || 'Owner'}: {hoveredNode.personName}</div>
            )}
            {viewMode === '2d' && isTimeAxis2D && hoveredNode.entityType === 'FACT' && (
              <div>{labels?.factTime || 'Time'}: {hoveredNode.factTime || resolvedFactDates.get(hoveredNode.id) || ''}</div>
            )}
            {(linkDescriptionsByNodeId.get(hoveredNode.id) || []).map((description) => (
              <div key={description} className="HasmVisualizer_TooltipLink"><EntityIcon type="LINK" />: {description}</div>
            ))}
          </div>
        )}
      </div>
      {showSearchTable && <SearchResults results={results} selected={selectedSearch}
        onSelect={(result) => setSelectedSearch(searchResultKey(result))}
        onDetail={(result) => {
          const node = renderPayload?.nodes3d.find((item) => item.id === result.id && item.entityType === result.entityType);
          handleSelectNode({ ...node, ...result, label: result.title });
        }}
        onEffect={onSearchEffect ? (result) => onSearchEffect(result, search.query) : null}
        unavailable={(result) => result.entityType === 'PERSON'
          || (viewMode === 'distribution' && result.entityType === 'FACT')
          || (viewMode === 'distribution' && result.entityType === 'LINK' && !distributionLinks.has(searchResultKey(result)))
          || (viewMode === '3d' && result.entityType === 'EXPERIENCE'
            && !renderPayload?.lines3d.some((line) => line.lineType === 'BRANCH' && line.id === `branch-${result.id}`))
          || (!renderedKeys.has(searchResultKey(result)) && !distributionLinks.has(searchResultKey(result)))} />}
      </div>

      {/* LEGEND */}
      <div className="HasmVisualizer_Legend">
        <div className="HasmVisualizer_LegendItem" title={labels?.personLegend || 'PERSON (owner/group; not drawn as a node)'}>
          <EntityIcon type="PERSON" decorative />
          <span className="visually-hidden">{labels?.personLegend || 'PERSON (owner/group; not drawn as a node)'}</span>
        </div>
        <div className="HasmVisualizer_LegendItem" title={labels?.experienceLegend || 'EXPERIENCE (fixed-position timeline)'}>
          <EntityIcon type="EXPERIENCE" decorative />
          <span className="HasmVisualizer_LegendMark HasmVisualizer_LegendExperience" aria-hidden="true" />
          <span className="visually-hidden">{labels?.experienceLegend || 'EXPERIENCE (fixed-position timeline)'}</span>
        </div>
        {viewMode !== 'distribution' && <div className="HasmVisualizer_LegendItem" title={labels?.factLegend || 'FACT (solid = recorded; hollow = reflected)'}>
          <EntityIcon type="FACT" decorative />
          <span className="HasmVisualizer_LegendMark HasmVisualizer_LegendFact" aria-hidden="true" />
          <span className="visually-hidden">{labels?.factLegend || 'FACT (solid = recorded; hollow = reflected)'}</span>
        </div>}
        <div className="HasmVisualizer_LegendItem" title={labels?.linkLegend || 'LINK (dashed line)'}>
          <EntityIcon type="LINK" decorative />
          <span className="HasmVisualizer_LegendMark HasmVisualizer_LegendLink" aria-hidden="true" />
          <span className="visually-hidden">{labels?.linkLegend || 'LINK (dashed line)'}</span>
        </div>
        <div className="HasmVisualizer_LegendHint">
          {viewMode === 'distribution'
            ? (labels?.interactionDistribution || 'Select an EXPERIENCE or LINK to inspect.')
            : viewMode === '2d'
            ? (labels?.interaction2d || 'Scroll to move along time; click a marker to inspect.')
            : (labels?.interaction3d || 'Drag to rotate, scroll to zoom, and click a marker to inspect.')}
        </div>
      </div>

      {/* NODE INSPECTOR */}
      {selectedNode && !onSelectNode && (
        <div className="HasmVisualizer_Inspector">
          <div className="HasmVisualizer_InspectorTitle">
            <EntityIcon type={selectedNode.entityType} /> {selectedNode.label}
          </div>
          <div className="HasmVisualizer_InspectorMeta">
            <span>ID: {selectedNode.id}</span>
            {[selectedNode.x, selectedNode.y, selectedNode.z].every(Number.isFinite) &&
              <span>Position 3D: ({selectedNode.x.toFixed(1)}, {selectedNode.y.toFixed(1)}, {selectedNode.z.toFixed(1)})</span>}
          </div>
        </div>
      )}
    </main>
  );
}

export default HasmVisualizerComponent;
