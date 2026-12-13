import { experienceIdOf, factIdOf, linkIdOf, personIdOf } from './modelScope.js';

const list = (entity, camel, snake) => entity?.[camel] || entity?.[snake] || [];
const owner = (entity) => entity?.personId || entity?.person_id;
const key = (type, id) => `${type}:${id}`;

// [REQ-03-RULE-027] SEQ-MD-03: retain selected entities and their rendering context.
export function searchResultModel(model, results) {
  const people = model?.people || [];
  const experiences = model?.experiences || [];
  const facts = model?.facts || [];
  const links = model?.links || [];
  const byId = new Map([
    ...people.map((entity) => [personIdOf(entity), ['PERSON', entity]]),
    ...experiences.map((entity) => [experienceIdOf(entity), ['EXPERIENCE', entity]]),
    ...facts.map((entity) => [factIdOf(entity), ['FACT', entity]]),
    ...links.map((entity) => [linkIdOf(entity), ['LINK', entity]]),
  ]);
  const selected = new Set();
  const pending = results.map(({ entityType, id }) => [entityType, String(id)]);
  while (pending.length) {
    const [type, id] = pending.pop();
    const entry = byId.get(id);
    if (!entry || entry[0] !== type || selected.has(key(type, id))) continue;
    selected.add(key(type, id));
    const entity = entry[1];
    if (type === 'LINK') {
      for (const related of list(entity, 'relatedIds', 'related_ids')) {
        const target = byId.get(String(related));
        if (target && target[0] !== 'LINK') pending.push([target[0], String(related)]);
      }
    } else if (type === 'FACT') {
      for (const experienceId of list(entity, 'experienceIds', 'experience_ids')) pending.push(['EXPERIENCE', String(experienceId)]);
      for (const personId of list(entity, 'personIds', 'person_ids')) pending.push(['PERSON', String(personId)]);
    } else if (type === 'EXPERIENCE') {
      for (const parentId of list(entity, 'parentExperienceIds', 'parent_experience_ids')) pending.push(['EXPERIENCE', String(parentId)]);
      if (owner(entity)) pending.push(['PERSON', String(owner(entity))]);
    }
  }

  const experienceById = new Map(experiences.map((entity) => [experienceIdOf(entity), entity]));
  const covered = new Set();
  const coverFact = (fact) => {
    const pendingExperiences = list(fact, 'experienceIds', 'experience_ids').map(String);
    while (pendingExperiences.length) {
      const id = pendingExperiences.pop();
      if (covered.has(id)) continue;
      covered.add(id);
      pendingExperiences.push(...list(experienceById.get(id), 'parentExperienceIds', 'parent_experience_ids').map(String));
    }
  };
  facts.filter((fact) => selected.has(key('FACT', factIdOf(fact)))).forEach(coverFact);
  const priorityFacts = new Set(facts.filter((fact) => selected.has(key('FACT', factIdOf(fact)))).map(factIdOf));
  const bestAnchor = new Map();
  for (const fact of facts) {
    const memberships = [...new Set(list(fact, 'experienceIds', 'experience_ids').map(String))]
      .filter((id) => selected.has(key('EXPERIENCE', id)));
    for (const id of memberships) {
      const current = bestAnchor.get(id);
      const date = String(fact.occurredAt || fact.occurred_at || '');
      const currentDate = String(current?.fact.occurredAt || current?.fact.occurred_at || '');
      if (!current || memberships.length > current.count
        || (memberships.length === current.count && (date > currentDate
          || (date === currentDate && factIdOf(fact) < factIdOf(current.fact))))) {
        bestAnchor.set(id, { fact, count: memberships.length });
      }
    }
  }
  const children = new Map();
  for (const experience of experiences) {
    const id = experienceIdOf(experience);
    if (!selected.has(key('EXPERIENCE', id))) continue;
    for (const parent of list(experience, 'parentExperienceIds', 'parent_experience_ids')) {
      const entries = children.get(String(parent)) || [];
      entries.push(id);
      children.set(String(parent), entries);
    }
  }
  const childFirst = [];
  const visited = new Set();
  for (const experience of experiences) {
    const stack = [[experienceIdOf(experience), false]];
    while (stack.length) {
      const [id, expanded] = stack.pop();
      if (expanded) { childFirst.push(id); continue; }
      if (visited.has(id) || !selected.has(key('EXPERIENCE', id))) continue;
      visited.add(id);
      stack.push([id, true]);
      for (const child of children.get(id) || []) stack.push([child, false]);
    }
  }
  // Child anchors can also supply ancestor reflections, avoiding redundant parent anchors.
  for (const id of childFirst) {
    if (!selected.has(key('EXPERIENCE', id)) || covered.has(id)) continue;
    const anchor = bestAnchor.get(id)?.fact;
    if (anchor) {
      selected.add(key('FACT', factIdOf(anchor)));
      coverFact(anchor);
    }
  }
  return {
    ...model,
    people: people.filter((entity) => selected.has(key('PERSON', personIdOf(entity)))),
    experiences: experiences.filter((entity) => selected.has(key('EXPERIENCE', experienceIdOf(entity)))),
    facts: facts.filter((entity) => selected.has(key('FACT', factIdOf(entity))))
      .sort((a, b) => Number(priorityFacts.has(factIdOf(b))) - Number(priorityFacts.has(factIdOf(a)))),
    links: links.filter((entity) => selected.has(key('LINK', linkIdOf(entity)))),
  };
}

// [REQ-03-RULE-027] Standalone name search when a host provider is absent.
export function searchableNames(model, query) {
  const needle = query.trim().toLowerCase();
  const results = [];
  for (const [entities, type, prefix, idOf] of [
    [model?.people || [], 'PERSON', 'person', personIdOf],
    [model?.experiences || [], 'EXPERIENCE', 'experience', experienceIdOf],
    [model?.facts || [], 'FACT', 'fact', factIdOf],
    [model?.links || [], 'LINK', 'link', linkIdOf],
  ]) {
    for (const entity of entities) {
      const id = idOf(entity);
      const title = entity[`${prefix}Name`] || entity[`${prefix}_name`] || entity.name || id;
      if (id && String(title).toLowerCase().includes(needle)) {
        results.push({ entityType: type, id, title, matches: ['Name'] });
      }
    }
  }
  return { results, warnings: [] };
}

// [REQ-03-RULE-027] Identify entities represented by the rendered layout.
export function renderedSearchKeys(payload) {
  const keys = new Set();
  for (const node of payload?.nodes3d || []) {
    if (node.entityType === 'EXPERIENCE' || node.entityType === 'FACT') keys.add(key(node.entityType, node.id));
  }
  for (const line of payload?.lines3d || []) {
    if (line.lineType === 'LINK') keys.add(key('LINK', line.id));
  }
  return keys;
}

// [REQ-03-RULE-027] Keep search identities typed.
export const searchResultKey = (result) => key(result.entityType, result.id);
