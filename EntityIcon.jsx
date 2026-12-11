import React from 'react';
import './EntityIcon.css';

const TYPES = new Set(['PERSON', 'EXPERIENCE', 'FACT', 'LINK']);

// [REQ-03-RULE-023] Share the generated entity marks with host applications.
export function EntityIcon({ type, decorative = false }) {
  if (!TYPES.has(type)) return <span>{type}</span>;
  return <span className={`HasmEntityIcon HasmEntityIcon_${type}`}
    role={decorative ? undefined : 'img'} aria-label={decorative ? undefined : type}
    aria-hidden={decorative ? 'true' : undefined} title={decorative ? undefined : type} />;
}
