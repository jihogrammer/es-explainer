// lib/normalizeExplain.js
/**
 * Normalize Elasticsearch explain response.
 * Returns an object with:
 *   - score: number (root score or 0)
 *   - description: string|null (root description)
 *   - rows: preorder flat array of all nodes
 *   - tree: hierarchical representation
 *   - extra: unknown top‑level fields (only when present)
 * Node objects contain the same fields plus `extra` for unknown node fields.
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

function collectChildren(raw) {
  const children = [];
  if (Array.isArray(raw.details)) {
    raw.details.forEach((c, i) => children.push({ key: String(i), raw: c }));
  }
  if (isObject(raw.explanation)) {
    Object.keys(raw.explanation)
      .sort()
      .forEach((k) => children.push({ key: k, raw: raw.explanation[k] }));
  }
  return children;
}

function normalizeNode(raw, pathParts, rank, depth) {
  const knownNodeFields = [
    'description', 'label', 'value', 'score', 'contribution', 'missing',
    'details', 'explanation'
  ];
  const src = isObject(raw) ? raw : {};
  const description = src.description !== undefined ? src.description : null;
  const label = src.label !== undefined ? src.label : null;
  const value = src.value !== undefined ? src.value : null;
  const score = typeof src.score === 'number'
    ? src.score
    : typeof src.value === 'number' ? src.value : 0;
  const contribution = src.contribution !== undefined ? src.contribution : null;
  const missing = !!src.missing;

  const node = {
    path: pathParts.join('.'),
    rank,
    depth,
    label,
    description,
    score,
    contribution,
    value,
    missing,
    leaf: true,
    childCount: 0,
    children: []
  };

  const extra = extractExtra(src, knownNodeFields);
  if (extra !== undefined) node.extra = extra;

  const childSources = collectChildren(src);
  if (childSources.length) {
    node.leaf = false;
    node.childCount = childSources.length;
  }

  const rows = [node];
  childSources.forEach(({ key, raw: childRaw }, i) => {
    const childPath = pathParts.concat([key]);
    const { node: childNode, rows: childRows } = normalizeNode(childRaw, childPath, i, depth + 1);
    node.children.push(childNode);
    rows.push(...childRows);
  });

  return { node, rows };
}

function normalizeExplain(raw) {
  const input = isObject(raw) ? raw : {};
  const topKnown = [
    'description', 'value', 'score', 'details', 'explanation',
    'label', 'contribution', 'missing'
  ];
  const extra = extractExtra(input, topKnown) || undefined;
  const { node: tree, rows } = normalizeNode(input, [], 0, 0);
  return {
    score: typeof tree.score === 'number' ? tree.score : 0,
    description: tree.description,
    rows,
    tree,
    ...(extra ? { extra } : {})
  };
}

module.exports = { normalizeExplain };
/**
 * Normalize Elasticsearch explain response into a deterministic model.
 * Returns an object with:
 *   - score: number (root score or 0)
 *   - description: string|null (root description)
 *   - rows: preorder flat list of every node
 *   - tree: hierarchical representation preserving children
 *   - extra: any unknown top‑level fields from the raw input
 * Nodes include the same fields plus an `extra` object for unknown node fields.
 * The function never mutates its input and tolerates missing or malformed fields.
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

  const result = {
    score: typeof tree.score === 'number' ? tree.score : 0,
    description: tree.description,
    rows,
    tree,
    extra,
  };
  return result;
}

module.exports = { normalizeExplain };
