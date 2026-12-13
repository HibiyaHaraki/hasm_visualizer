import React, { useEffect, useRef, useState } from 'react';
import { createLogger } from '../hasm_logger/src/react/logger.js';
import { searchableNames, searchResultKey } from './searchModel.js';
import { EntityIcon } from './EntityIcon.jsx';

const logger = createLogger('visualizer-search');

// [REQ-03-RULE-027] SEQ-MD-03: search uses a host provider or loaded names.
export function useEntitySearch(model, search, initialQuery, onQueryChange, initialResponse, onResponseChange) {
  const [query, setQuery] = useState(initialQuery || '');
  const [response, setResponse] = useState(initialResponse || null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const previousModel = useRef(model);
  useEffect(() => {
    if (previousModel.current !== model) {
      previousModel.current = model;
      setResponse(null);
      setError('');
      setBusy(false);
      onResponseChange?.(null);
    }
    return () => { request.current += 1; };
  }, [model, onResponseChange]);
  const edit = (value) => {
    request.current += 1;
    setQuery(value);
    setResponse(null);
    onResponseChange?.(null);
    setError('');
    setBusy(false);
  };
  const submit = async (event) => {
    event.preventDefault();
    const current = ++request.current;
    const word = query.trim();
    setResponse(null);
    onResponseChange?.(null);
    setError('');
    if (!word) {
      setBusy(false);
      setError('Enter a search word.');
      return;
    }
    setQuery(word);
    onQueryChange?.(word);
    setBusy(true);
    logger.info('[SEQ-MD-03][SEARCH] requesting entity search');
    try {
      const result = await (search ? search(word, model) : searchableNames(model, word));
      if (!Array.isArray(result?.results) || !Array.isArray(result?.warnings)
        || result.warnings.some((warning) => typeof warning !== 'string')
        || result.results.some((item) => !item || typeof item.entityType !== 'string'
          || typeof item.id !== 'string' || typeof item.title !== 'string'
          || !Array.isArray(item.matches) || item.matches.some((match) => typeof match !== 'string'))) {
        throw new Error('The search provider returned an invalid response.');
      }
      if (request.current === current) {
        setResponse(result);
        onResponseChange?.(result);
      }
    } catch (failure) {
      if (request.current !== current) return;
      logger.error('[SEQ-MD-03][SEARCH] failed', failure);
      setError(failure?.message || String(failure));
    } finally {
      if (request.current === current) setBusy(false);
    }
  };
  return { query, edit, submit, response, error, busy };
}

// [REQ-03-RULE-027] Shared search form and status.
export function SearchControls({ state, help }) {
  return (
    <section className="HasmVisualizer_Search" aria-label="Search entities">
      <form className="HasmVisualizer_SearchForm" onSubmit={state.submit}>
        <label>Search word
          <input type="search" className="form-control" value={state.query}
            onChange={(event) => state.edit(event.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline-secondary" disabled={state.busy}>
          {state.busy ? 'Searching...' : 'Search'}
        </button>
      </form>
      {help && <p>{help}</p>}
      {state.busy && <p role="status">Searching workspace...</p>}
      {state.error && <p role="alert">{state.error}</p>}
      {state.response && <>
        <p role="status">{state.response.results.length ? `${state.response.results.length} ${state.response.results.length === 1 ? 'entity' : 'entities'} found.` : 'No matching entities.'}</p>
        {state.response.warnings.length > 0 && <div role="alert">Search is incomplete:
          <ul>{state.response.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </div>}
      </>}
    </section>
  );
}

// [REQ-03-RULE-027] Shared selectable results and detail actions.
export function SearchResults({ results, selected, onSelect, onDetail, onEffect, unavailable }) {
  return (
    <aside className="HasmVisualizer_SearchResults" aria-label="Search results">
      <table>
        <thead><tr><th>Entity</th><th>Actions</th></tr></thead>
        <tbody>{results.map((result) => {
          const id = searchResultKey(result);
          return <tr key={id} className={selected === id ? 'is-selected' : ''}>
            <td>
              <button type="button" className="HasmVisualizer_SearchResult" aria-pressed={selected === id}
                onClick={() => onSelect(result)}>
                <EntityIcon type={result.entityType} /> {result.title}
              </button>
              <span>{result.matches.join('; ')}</span>
              {unavailable(result) && <span>Not represented in this view.</span>}
            </td>
            <td>
              <button type="button" className="btn btn-outline-secondary" aria-label={`Show detail: ${result.title}`}
                onClick={() => onDetail(result)}>Show detail</button>
              {onEffect && <button type="button" className="btn btn-outline-secondary" aria-label={`Show effect area: ${result.title}`}
                onClick={() => onEffect(result)}>Show effect area</button>}
            </td>
          </tr>;
        })}</tbody>
      </table>
    </aside>
  );
}
