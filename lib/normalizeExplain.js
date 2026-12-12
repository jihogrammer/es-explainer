// lib/normalizeExplain.js
/**
 * Normalize Elasticsearch explain trees and full search responses.
 *
 * This file is the single source of truth for explain normalization. It is
 * loaded by the browser as `window.EsExplain` (index.html) and required by the
 * Node test suite, so the table/chart/share UI and the tests always exercise
 * the same code.
 */
(function attachNormalizer(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (root) {
    root.EsExplain = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildNormalizer() {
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

  // ---------------------------------------------------------------------------
  // Symbolic layer: operator detection, symbols, and equations.
  // ---------------------------------------------------------------------------

  const OPERATOR_RULES = [
    { operator: 'sum', pattern: /(^|,\s*)sum of:?\s*$/i },
    { operator: 'product', pattern: /(^|,\s*)product of:?\s*$/i },
    { operator: 'max', pattern: /(^|,\s*)(max|maximum) of:?\s*$/i },
    { operator: 'min', pattern: /(^|,\s*)(min|minimum) of:?\s*$/i },
  ];

  const NAME_RULES = [
    { name: 'BM25', pattern: /^score\(doc=/i },
    { name: 'idf', pattern: /^idf\b/i },
    { name: 'tfNorm', pattern: /^tfNorm\b/i },
    { name: 'constantScore', pattern: /^constant[\s_]?score/i },
    { name: 'boost', pattern: /^(field )?boost\b/i },
    { name: 'weight', pattern: /^weight\(/i },
    { name: 'functionScore', pattern: /^function score/i },
    { name: 'disMax', pattern: /^(dis_max|disjunction max)/i },
    { name: 'scriptScore', pattern: /^script score/i },
    { name: 'decay', pattern: /^(exponential|linear|gauss|gaussian) decay/i },
    { name: 'boostFactor', pattern: /^(maxBoost|avgBoost|minBoost|max_boost|avg_boost|min_boost)\b/i },
    { name: 'fieldValueFactor', pattern: /^field value factor\b/i },
    { name: 'coord', pattern: /^coord\b/i },
    { name: 'match', pattern: /^match\b/i },
    { name: 'term', pattern: /^term\b/i },
    { name: 'phrase', pattern: /^phrase\b/i },
  ];

  const COMBINERS = ['sum', 'product', 'max', 'min'];

  function textOf(description) {
    return description === null || description === undefined ? '' : String(description).trim();
  }

  function detectOperator(description) {
    const text = textOf(description);
    if (!text) return null;
    for (const rule of OPERATOR_RULES) {
      if (rule.pattern.test(text)) return rule.operator;
    }
    return null;
  }

  function detectName(description) {
    const text = textOf(description);
    if (!text) return null;
    for (const rule of NAME_RULES) {
      if (rule.pattern.test(text)) return rule.name;
    }
    return null;
  }

  function detectFormula(description) {
    const text = textOf(description);
    if (!text) return null;
    const computed = /computed as (.+?)(?: from:|$)/i.exec(text);
    if (computed) return computed[1].trim();
    const parenthetical = /\(((?:tf|idf|k1|dl|avgdl)[^()]*(?:\([^()]*\)[^()]*)*)\)/.exec(text);
    if (parenthetical) return parenthetical[1].trim();
    return null;
  }

  function numberLabelFor(value) {
    return String(value);
  }

  function assignSymbols(tree) {
    const order = [];
    (function walk(node) {
      node.symbol = `s${order.length}`;
      order.push(node);
      node.children.forEach(walk);
    })(tree);
    return order;
  }

  function siblingTokens(children) {
    const preferred = children.map((child) => child.token || child.symbol);
    const counts = new Map();
    preferred.forEach((token) => counts.set(token, (counts.get(token) || 0) + 1));
    return children.map((child, index) => (
      counts.get(preferred[index]) === 1 ? preferred[index] : child.symbol
    ));
  }

  /**
   * How a node is referred to by its parent. A single-child wrapper (such as the
   * `weight(...) [PerFieldSimilarity]` layer) is transparent, so a boosted query
   * reads `BM25 * boost` rather than `weight * boost`.
   */
  function preferredToken(node) {
    if (node.kind === 'wrap' && node.children.length === 1) {
      const inner = node.children[0].token;
      if (inner) return inner;
    }
    return node.name || node.symbol;
  }

  function combineEquation(operator, tokens, name) {
    switch (operator) {
      case 'sum':
        return tokens.join(' + ');
      case 'product':
        return tokens.join(' * ');
      case 'max':
        return `max(${tokens.join(', ')})`;
      case 'min':
        return `min(${tokens.join(', ')})`;
      default:
        if (tokens.length === 1) return tokens[0];
        return `${name || 'group'}(${tokens.join(', ')})`;
    }
  }

  /**
   * A `weight(...)` layer that also carries a boost multiplies its score by it.
   * Elasticsearch lists the boost as a second child without saying "product"
   * in the description, so read the implied operator from the boost child and
   * let the row show `BM25 * boost` instead of `weight(BM25, boost)`.
   */
  function impliedOperator(node) {
    if (node.children.length < 2) return null;
    return node.children.some((child) => child.name === 'boost') ? 'product' : null;
  }

  function applySymbolicMetadata(tree) {
    const order = assignSymbols(tree);

    // Children are always later than their parent in preorder, so walking the
    // list backwards lets every equation be built from finished child tokens.
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const node = order[i];
      node.formula = detectFormula(node.description);
      const operator = node.operator || impliedOperator(node);

      if (!node.children.length) {
        node.kind = 'leaf';
        node.expression = node.formula || numberLabelFor(node.score);
        node.equation = `${node.symbol} = ${node.expression}`;
        node.token = node.name || node.symbol;
        continue;
      }

      const tokens = siblingTokens(node.children);
      if (operator) {
        node.kind = 'combine';
        node.expression = combineEquation(operator, tokens, node.name);
      } else {
        node.kind = 'wrap';
        node.expression = combineEquation(null, tokens, node.name);
      }
      node.equation = `${node.symbol} = ${node.expression}`;
      node.token = preferredToken(node);
    }

    return order;
  }

  /**
   * Each node's share of its parent's score. Elasticsearch explain output does
   * not send a contribution, so it is derived here: a `sum of:` parent's
   * children add up to 100%, a `product of:` parent's children are factors and
   * the share only says which factor dominated. A parent scoring 0 has no
   * meaningful share and gets null rather than NaN/Infinity.
   */
  function assignShares(tree) {
    (function walk(node, parent) {
      if (!parent) {
        node.share = 1;
      } else if (Number.isFinite(parent.score) && parent.score !== 0) {
        node.share = node.score / parent.score;
      } else {
        node.share = null;
      }
      node.sharePercent = node.share === null
        ? null
        : Math.round(node.share * 1000) / 10;
      node.shareKind = !parent
        ? 'root'
        : parent.operator === 'sum'
          ? 'additive'
          : parent.operator === 'product'
            ? 'factor'
            : 'ratio';
      node.parentScore = parent ? parent.score : null;
      node.parentOperator = parent ? parent.operator : null;
      node.children.forEach((child) => walk(child, node));
    })(tree, null);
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
    const operator = detectOperator(description);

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
      operator,
      name: detectName(description) || null,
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

    // The rows hold the same node objects as the tree, so assigning the
    // symbolic metadata and shares once on the tree fills both views.
    applySymbolicMetadata(tree);
    assignShares(tree);

    return {
      score: typeof tree.score === 'number' ? tree.score : 0,
      description: tree.description,
      rows,
      tree,
      extra,
      maxDepth: rows.reduce((largest, row) => Math.max(largest, row.depth), 0),
      rootEquation: tree.equation,
      equations: rows.map((row) => ({
        symbol: row.symbol,
        path: row.path,
        equation: row.equation,
      })),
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
      rootEquation: normalized ? normalized.rootEquation : null,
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
          rootEquation: normalized.rootEquation,
          normalized,
        },
      ],
      selectedIndex: 0,
    };
  }

  /**
   * Share links carry the response in the URL hash. Document bodies are the
   * largest and most sensitive part of a response and the app never renders
   * them, so they are removed before encoding unless the user asks for them.
   * The input is not mutated: a shallow copy of each hit is made.
   */
  function stripDocumentSource(raw) {
    if (!isObject(raw) || !isObject(raw.hits) || !Array.isArray(raw.hits.hits)) {
      return raw;
    }

    return Object.assign({}, raw, {
      hits: Object.assign({}, raw.hits, {
        hits: raw.hits.hits.map((hit) => {
          if (!isObject(hit) || !('_source' in hit)) return hit;
          const trimmed = Object.assign({}, hit);
          delete trimmed._source;
          return trimmed;
        }),
      }),
    });
  }

  /**
   * Build the text that goes into a share link: the response without document
   * bodies by default and without the whitespace of a pretty-printed paste.
   */
  function buildShareText(raw, options) {
    const includeSource = !!(options && options.includeSource);
    const shaped = includeSource ? raw : stripDocumentSource(raw);
    return JSON.stringify(shaped);
  }

  return {
    normalizeExplain,
    normalizeExplainPayload,
    hasExplainShape,
    detectOperator,
    detectName,
    detectFormula,
    stripDocumentSource,
    buildShareText,
    combiners: COMBINERS.slice(),
  };
});
