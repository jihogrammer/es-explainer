// lib/normalizeExplain.js
/**
 * Normalize Elasticsearch explain trees and full search responses.
 */

function isObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function extractExtra(source, known) {
  const extra = {};
  for (const k of Object.keys(source)) {
    if (!known.includes(k)) extra[k] = source[k];
  }
  return Object.keys(extra).length ? extra : undefined;
}

function getChildSources(raw) {
  const children = [];

  if (Array.isArray(raw?.details)) {
    raw.details.forEach((childRaw, index) => {
      children.push({ key: String(index), raw: childRaw });
    });
  }

  if (isObject(raw?.explanation)) {
    Object.keys(raw.explanation)
      .sort()
      .forEach((key) => {
        children.push({ key, raw: raw.explanation[key] });
      });
  }

  return children;
}

function hasExplainShape(raw) {
  return isObject(raw) && (
    'value' in raw ||
    'score' in raw ||
    'description' in raw ||
    Array.isArray(raw.details) ||
    isObject(raw.explanation)
  );
}

function normalizeNode(raw, pathParts, rank, depth) {
  const knownNodeFields = [
    'description',
    'label',
    'value',
    'score',
    'contribution',
    'missing',
    'details',
    'explanation',
  ];

  const path = pathParts.join('.');
  const source = isObject(raw) ? raw : {};
  const description = source.description !== undefined ? source.description : null;
  const label = source.label !== undefined ? source.label : null;
  const value = source.value !== undefined ? source.value : null;
  const score = typeof source.score === 'number'
    ? source.score
    : typeof source.value === 'number'
      ? source.value
      : 0;
  const contribution = source.contribution !== undefined ? source.contribution : null;
  const missing = !!source.missing;
  const childSources = getChildSources(source);

  const node = {
    path,
    rank,
    depth,
    label,
    description,
    score,
    contribution,
    value,
    missing,
    leaf: childSources.length === 0,
    childCount: childSources.length,
    children: [],
  };

  const extra = extractExtra(source, knownNodeFields);
  if (extra !== undefined) node.extra = extra;

  const rows = [node];

  childSources.forEach(({ key, raw: childRaw }, i) => {
    const childPath = pathParts.concat([key]);
    const { node: childNode, rows: childRows } = normalizeNode(
      childRaw,
      childPath,
      i,
      depth + 1
    );
    node.children.push(childNode);
    rows.push(...childRows);
  });

  return { node, rows };
}

function normalizeExplain(raw) {
  const input = isObject(raw) ? raw : {};
  const topKnown = [
    'explanation',
    'description',
    'value',
    'score',
    'details',
    'label',
    'contribution',
    'missing',
  ];
  const extra = extractExtra(input, topKnown) || {};
  const { node: tree, rows } = normalizeNode(input, [], 0, 0);

  return {
    score: typeof tree.score === 'number' ? tree.score : 0,
    description: tree.description,
    rows,
    tree,
    extra,
    maxDepth: rows.reduce((largest, row) => Math.max(largest, row.depth), 0),
  };
}

function assertExplain(raw) {
  if (!hasExplainShape(raw)) {
    throw new Error('Expected an explain object with fields like value, score, description, details, or explanation.');
  }
}

function normalizeHit(hit, index) {
  const source = isObject(hit) ? hit : {};
  let normalized = null;
  let error = '';

  if (source._explanation !== undefined) {
    try {
      assertExplain(source._explanation);
      normalized = normalizeExplain(source._explanation);
    } catch (err) {
      error = err.message;
    }
  }

  return {
    index,
    indexName: source._index === undefined ? '-' : String(source._index),
    id: source._id === undefined ? String(index + 1) : String(source._id),
    score: typeof source._score === 'number' ? source._score : null,
    hasExplanation: !!normalized,
    error,
    rootScore: normalized ? normalized.score : null,
    nodeCount: normalized ? normalized.rows.length : 0,
    maxDepth: normalized ? normalized.maxDepth : 0,
    rootDescription: normalized ? normalized.description : null,
    normalized,
  };
}

function normalizeExplainPayload(raw) {
  if (!isObject(raw)) {
    throw new Error('Expected a JSON object at the root.');
  }

  if (isObject(raw.hits) && Array.isArray(raw.hits.hits)) {
    const hits = raw.hits.hits.map(normalizeHit);
    return {
      kind: 'search-response',
      hits,
      selectedIndex: hits.findIndex((hit) => hit.hasExplanation),
    };
  }

  assertExplain(raw);
  const normalized = normalizeExplain(raw);
  return {
    kind: 'bare-explain',
    hits: [
      {
        index: 0,
        indexName: '(bare explain)',
        id: 'root',
        score: null,
        hasExplanation: true,
        error: '',
        rootScore: normalized.score,
        nodeCount: normalized.rows.length,
        maxDepth: normalized.maxDepth,
        rootDescription: normalized.description,
        normalized,
      },
    ],
    selectedIndex: 0,
  };
}

module.exports = { normalizeExplain, normalizeExplainPayload };
