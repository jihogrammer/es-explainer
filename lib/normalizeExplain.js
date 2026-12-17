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

  function normalizeHit(hit, index, responseIndex) {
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
      // Only the single-document _explain endpoint reports whether the
      // document matched at all; search hits matched by construction.
      matched: typeof source.matched === 'boolean' ? source.matched : null,
      // Which _msearch response this hit came from (0-based), or null for
      // every other input shape. Hits from different responses answered
      // different queries, so the origin has to stay visible.
      responseIndex: typeof responseIndex === 'number' ? responseIndex : null,
      // The document body, when the response carried one. Kept verbatim
      // (object, scalar, or whatever was sent) so the Source Table can
      // flatten it; undefined means the hit had no _source at all, which
      // is different from an explicit `_source: null`. Share links still
      // strip it from the raw payload before encoding.
      source: '_source' in source ? source._source : undefined,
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

  /**
   * `GET /{index}/_explain/{id}` (Elasticsearch and OpenSearch alike) answers
   * for one document as `{ _index, _id, matched, explanation }` — note
   * `explanation`, not the `_explanation` a search hit carries. Without this
   * check the wrapper itself parses as a bare explain node whose children are
   * the explanation's keys, silently rendering a root score of 0.
   */
  function isExplainEndpointResponse(raw) {
    return isObject(raw)
      && typeof raw.matched === 'boolean'
      && 'explanation' in raw
      // A bare explain node that happens to carry both fields still describes
      // itself with value/description/details; the endpoint wrapper does not.
      && !('value' in raw)
      && !('score' in raw)
      && !('description' in raw)
      && !('details' in raw);
  }

  function normalizeExplainPayload(raw) {
    if (!isObject(raw)) {
      throw new Error('Expected a JSON object at the root.');
    }

    if (isObject(raw.hits) && Array.isArray(raw.hits.hits)) {
      const hits = raw.hits.hits.map((hit, index) => normalizeHit(hit, index));
      return {
        kind: 'search-response',
        hits,
        meta: extractResponseMeta(raw),
        aggregationTables: buildAggregationTables(raw.aggregations),
        selectedIndex: hits.findIndex((hit) => hit.hasExplanation),
      };
    }

    // `POST /_msearch` answers several queries at once as
    // `{ responses: [ <search response>, { error: ... }, ... ] }`. Each
    // entry is an ordinary search response whose hits carry _explanation,
    // so the hits flatten into one list tagged with their response number.
    // A failed sub-request keeps its slot as an error entry instead of
    // failing the whole paste; the failures are reported, not hidden.
    if (Array.isArray(raw.responses)) {
      const hits = [];
      const failedResponses = [];
      const responseMetas = [];
      const aggregationTables = [];
      raw.responses.forEach((entry, responseIndex) => {
        if (isObject(entry) && isObject(entry.hits) && Array.isArray(entry.hits.hits)) {
          entry.hits.hits.forEach((hit) => {
            hits.push(normalizeHit(hit, hits.length, responseIndex));
          });
          const meta = extractResponseMeta(entry);
          if (meta) responseMetas.push({ responseIndex, meta });
          aggregationTables.push(
            ...buildAggregationTables(entry.aggregations, { responseIndex })
          );
          return;
        }
        const failure = isObject(entry) && isObject(entry.error) ? entry.error : null;
        failedResponses.push({
          responseIndex,
          status: isObject(entry) && typeof entry.status === 'number' ? entry.status : null,
          type: failure && typeof failure.type === 'string' ? failure.type : null,
          reason: failure && typeof failure.reason === 'string'
            ? failure.reason
            : 'response entry has no hits.hits array',
        });
      });
      return {
        kind: 'msearch-response',
        hits,
        meta: null,
        responseMetas,
        aggregationTables,
        responseCount: raw.responses.length,
        failedResponses,
        selectedIndex: hits.findIndex((hit) => hit.hasExplanation),
      };
    }

    // A single-document _explain response is a one-hit response whose hit may
    // not have matched: `matched: false` still carries the explanation that
    // says why, so it stays selectable instead of reading as an empty result.
    if (isExplainEndpointResponse(raw)) {
      const explanation = raw.explanation;
      const hit = normalizeHit({
        _index: raw._index === undefined ? '(explain)' : raw._index,
        _id: raw._id === undefined ? '(no _id)' : raw._id,
        // The endpoint sends no _score; the explanation value is the score
        // the document would have had.
        _score: typeof raw._score === 'number'
          ? raw._score
          : isObject(explanation) && typeof explanation.value === 'number'
            ? explanation.value
            : null,
        matched: raw.matched,
        _explanation: explanation,
        // Present when _source was requested on the _explain call.
        ...('_source' in raw ? { _source: raw._source } : {}),
      }, 0);
      return {
        kind: 'explain-response',
        hits: [hit],
        selectedIndex: hit.hasExplanation ? 0 : -1,
      };
    }

    // A single hit copied out of a response (`_id` / `_score` / `_explanation`)
    // is a one-hit response as far as the reader is concerned.
    if ('_explanation' in raw) {
      const hit = normalizeHit(raw, 0);
      return {
        kind: 'single-hit',
        hits: [hit],
        selectedIndex: hit.hasExplanation ? 0 : -1,
      };
    }

    // A query that was pasted instead of its response is a common mistake, and
    // "expected an explain object" would not explain what to do about it.
    if (isObject(raw.aggregations) && !isObject(raw.query)) {
      // A trimmed aggregation response: aggregations without the hits
      // wrapper. A request carries query/aggs instead, handled below.
      return {
        kind: 'search-response',
        hits: [],
        meta: extractResponseMeta(raw),
        aggregationTables: buildAggregationTables(raw.aggregations),
        selectedIndex: -1,
      };
    }

    if (isObject(raw.query) || isObject(raw.aggs) || isObject(raw.aggregations)) {
      throw new Error('This looks like a search request, not a response. Run it with "explain": true and paste the response JSON (hits.hits[*]._explanation).');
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
          matched: null,
          responseIndex: null,
          source: undefined,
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

  // ---------------------------------------------------------------------------
  // Lenient input layer.
  //
  // A search response rarely arrives as clean JSON. Kibana Dev Tools pastes come
  // with `#` comment lines and a `GET _search` request line, a single hit is
  // copied out on its own, and hand-edited bodies keep trailing commas. The
  // cleaner below blanks the parts that are not JSON instead of deleting them,
  // so every character keeps its index and a JSON.parse error still points at
  // the line and column of the pasted text.
  // ---------------------------------------------------------------------------

  // A Dev Tools request line: method, then a path such as `_search` or
  // `articles/_search?pretty`, and never the `{` that opens the body.
  const REQUEST_LINE = /^(GET|POST|PUT|DELETE|HEAD|PATCH)[ \t]+[^\s{]+/i;

  class ParseInputError extends Error {
    constructor(message, details) {
      super(message);
      this.name = 'ParseInputError';
      Object.assign(this, details || {});
    }
  }

  function lineIndexAt(text, position) {
    let line = 1;
    let lineStart = 0;
    for (let i = 0; i < position && i < text.length; i += 1) {
      if (text[i] === '\n') {
        line += 1;
        lineStart = i + 1;
      }
    }
    return { line, lineStart };
  }

  function excerptAt(text, position) {
    const { line, lineStart } = lineIndexAt(text, position);
    let lineEnd = text.indexOf('\n', lineStart);
    if (lineEnd === -1) lineEnd = text.length;
    const full = text.slice(lineStart, lineEnd).replace(/\r$/, '');
    const column = Math.max(1, position - lineStart + 1);

    if (full.length <= 120) {
      return { line, column, source: full, caret: Math.min(column, Math.max(1, full.length)) };
    }

    // Keep the caret visible in a very long line instead of showing its head.
    const from = Math.max(0, Math.min(column - 40, full.length - 120));
    const source = full.slice(from, from + 120);
    return { line, column, source, caret: Math.max(1, Math.min(source.length, column - from)) };
  }

  /**
   * Blank comments, a Dev Tools request line, and trailing commas in place.
   * The returned text has the same length and line breaks as the input, so any
   * index into it is also an index into what the user pasted.
   */
  function cleanJsonText(text) {
    const chars = text.split('');
    const notes = { comments: 0, requestLines: 0, trailingCommas: 0 };

    if (chars[0] === '\uFEFF') chars[0] = ' ';

    const blankRange = (from, to) => {
      for (let k = from; k < to && k < chars.length; k += 1) {
        if (chars[k] !== '\n' && chars[k] !== '\r') chars[k] = ' ';
      }
    };
    const lineEndAt = (from) => {
      const found = text.indexOf('\n', from);
      return found === -1 ? chars.length : found;
    };

    let inString = false;
    let lineStart = true;

    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];

      if (inString) {
        if (ch === '\\') {
          i += 1;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        lineStart = false;
        continue;
      }

      if (ch === '\n') {
        lineStart = true;
        continue;
      }

      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\u00a0' || ch === '\uFEFF') continue;

      if (ch === '#' || (ch === '/' && chars[i + 1] === '/')) {
        const end = lineEndAt(i);
        blankRange(i, end);
        notes.comments += 1;
        i = end - 1;
        lineStart = true;
        continue;
      }

      if (lineStart && REQUEST_LINE.test(text.slice(i, i + 200))) {
        const match = REQUEST_LINE.exec(text.slice(i, lineEndAt(i)));
        if (match) {
          blankRange(i, i + match[0].length);
          notes.requestLines += 1;
          i += match[0].length - 1;
          lineStart = false;
          continue;
        }
      }

      lineStart = false;
    }

    let afterString = false;
    for (let i = 0; i < chars.length; i += 1) {
      const ch = chars[i];
      if (afterString) {
        if (ch === '\\') i += 1;
        else if (ch === '"') afterString = false;
        continue;
      }
      if (ch === '"') {
        afterString = true;
        continue;
      }
      if (ch !== ',') continue;

      let next = i + 1;
      while (next < chars.length && /\s/.test(chars[next])) next += 1;
      if (chars[next] === '}' || chars[next] === ']') {
        chars[i] = ' ';
        notes.trailingCommas += 1;
      }
    }

    return { text: chars.join(''), notes };
  }

  /**
   * Read pasted text into a value, accepting the shapes Kibana hands out.
   * Throws a ParseInputError carrying `line`, `column`, `reason`, `source`,
   * `caret` and `hint` when the body still cannot be read.
   */
  function parseExplainInput(text) {
    const source = typeof text === 'string' ? text : '';
    const { text: cleaned, notes } = cleanJsonText(source);

    if (!cleaned.trim()) {
      throw new ParseInputError('No JSON body found in the pasted text.', {
        line: 1,
        column: 1,
        reason: 'No JSON body found.',
        source: '',
        caret: 1,
        hint: 'Paste a search response, an explain object, or a single hit.',
        notes,
        position: 0,
      });
    }

    try {
      return { raw: JSON.parse(cleaned), notes, text: cleaned };
    } catch (error) {
      const found = /position (\d+)/.exec(error.message || '');
      const position = found ? Number(found[1]) : cleaned.length;
      const place = excerptAt(source, position);
      const reason = String(error.message || 'Invalid JSON.')
        .replace(/\s+in JSON at position \d+(?: \(line \d+ column \d+\))?\.?$/, '')
        .replace(/\s+at position \d+(?: \(line \d+ column \d+\))?\.?$/, '')
        .replace(/\s+is not valid JSON\.?$/, '')
        .replace(/, ".*$/s, '')
        .trim();
      // V8 reports a truncated paste as whatever token it expected next, so the
      // end of the text is the signal: nothing follows the reported position.
      const atEnd = position >= cleaned.replace(/\s+$/, '').length;
      const hint = atEnd || /unexpected end|unterminated/i.test(reason)
        ? 'The paste stops before the JSON is closed; check for a missing } or ].'
        : '';
      const message = `Line ${place.line}, column ${place.column}: ${reason || 'Invalid JSON.'}`;
      throw new ParseInputError(message, {
        line: place.line,
        column: place.column,
        reason,
        hint,
        source: place.source,
        caret: place.caret,
        notes,
        position,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // One-line cause summary.
  //
  // The first question a reader has is "what made this document score?", and the
  // answer is usually one clause. The summary names that clause, counts the
  // filters that score 0, and lists the multipliers, so the reader does not have
  // to scan a 20-node tree to find them.
  // ---------------------------------------------------------------------------

  const MULTIPLIER_NAMES = ['boost', 'decay', 'fieldValueFactor', 'boostFactor'];
  const MULTIPLIER_BASE_LABELS = {
    boost: 'boost',
    decay: 'decay',
    fieldValueFactor: 'field value',
    boostFactor: 'boost factor',
    functionScore: 'function score',
    scriptScore: 'script score',
    constantScore: 'constant score',
  };

  function isMultiplierNode(node) {
    return !!node && (
      MULTIPLIER_NAMES.includes(node.name) ||
      node.name === 'functionScore' ||
      node.name === 'scriptScore' ||
      node.name === 'constantScore'
    );
  }

  function fieldOf(description) {
    const text = textOf(description);
    if (!text) return null;
    // \b keeps `MatchAllDocsQuery(*:*)` from reading as a `query(field:` call.
    const call = /\b(?:weight|constant_?score|match|match_phrase|match_phrase_prefix|phrase|term|terms|query)\(([^:()]+):/i.exec(text);
    if (call) return call[1].trim();
    const onField = /\bon field ([\w.]+)/i.exec(text);
    if (onField) return onField[1];
    const onTarget = /\bon ([\w.]+)/i.exec(text);
    if (onTarget) return onTarget[1];
    const forTarget = /\bfor ([\w.]+)(?:,|$)/i.exec(text);
    if (forTarget) return forTarget[1];
    const colonField = /^(?:\d+ )?([a-z_][\w.]*):/i.exec(text);
    if (colonField) return colonField[1];
    return null;
  }

  function stripClauseTail(text) {
    return textOf(text)
      .replace(/,\s*(?:result of|product of|sum of|max of|min of|computed as[^:]*)\s*:?\s*$/i, '')
      .replace(/\s*\[PerFieldSimilarity\]\s*/gi, ' ')
      .replace(/\s+in \d+\)\s*/g, ')')
      .replace(/\bdoc=\d+,?\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function shortLabel(node) {
    const text = stripClauseTail(textOf(node && node.description));
    if (text) return text;
    if (node && node.name) return node.name;
    return node && node.symbol ? node.symbol : 'node';
  }

  /**
   * How a clause is named in the summary: the field it matches, prefixed by the
   * scoring method inside it (`BM25 · title`), or the cleaned description when
   * no field can be read.
   */
  function clauseLabel(node, root) {
    const ownField = fieldOf(node.description);
    if (ownField) {
      // weight(field:term) [PerFieldSimilarity] is the BM25 score of that field,
      // whatever its children are called.
      const innerName = node.name === 'weight'
        ? 'BM25'
        : node.name || (node.children.find((child) => child.name) || {}).name;
      return innerName ? `${innerName} \u00b7 ${ownField}` : ownField;
    }

    const rootField = fieldOf(root && root.description);
    if (rootField) {
      const name = node.name || (root && root.name);
      return name ? `${name} \u00b7 ${rootField}` : rootField;
    }

    return shortLabel(node);
  }

  function scoreText(value) {
    if (!Number.isFinite(value)) return '-';
    if (Math.abs(value) >= 1000) return Math.round(value).toLocaleString('en-US');
    return String(Math.round(value * 1000) / 1000);
  }

  function factorText(value) {
    if (!Number.isFinite(value)) return '-';
    if (Math.abs(value) >= 100) return String(Math.round(value));
    return String(Math.round(value * 100) / 100);
  }

  function pickMainNode(tree) {
    if (!tree) return null;
    if (!tree.children.length) return tree;
    if (tree.kind === 'wrap' && tree.children.length === 1) return tree;

    const clauses = tree.children.filter((child) => !isMultiplierNode(child));
    // A root that names one field and holds a single clause (plus its boost) is
    // that clause: `weight(title:...^3)` is the title match, boost included.
    if (clauses.length <= 1 && fieldOf(tree.description)) return tree;

    const pool = clauses.length ? clauses : tree.children;
    return pool.reduce(
      (best, child) => (Math.abs(child.score) > Math.abs(best.score) ? child : best),
      pool[0]
    );
  }

  /** The first node in the branch that names a field, so `product of:` leaning on a title match reads `BM25 · title`. */
  function fieldNodeWithin(node) {
    if (fieldOf(node.description)) return node;
    for (const child of node.children) {
      const found = fieldNodeWithin(child);
      if (found) return found;
    }
    return null;
  }

  function collectMultipliers(tree) {
    const found = [];
    const seen = new Set();
    const hasDescendantMultiplier = (node) => node.children.some(
      (child) => MULTIPLIER_NAMES.includes(child.name) || hasDescendantMultiplier(child)
    );

    (function walk(node, ancestorField) {
      const field = fieldOf(node.description) || ancestorField;
      const ownMultiplier = MULTIPLIER_NAMES.includes(node.name);

      if (ownMultiplier) {
        if (Number.isFinite(node.score) && node.score !== 1) {
          const label = field ? `${MULTIPLIER_BASE_LABELS[node.name]} \u00b7 ${field}` : MULTIPLIER_BASE_LABELS[node.name];
          const key = `${label}\u0000${node.score}`;
          if (!seen.has(key)) {
            seen.add(key);
            found.push({ name: node.name, factor: node.score, label });
          }
        }
      } else if ((node.name === 'functionScore' || node.name === 'scriptScore') && !hasDescendantMultiplier(node)) {
        const key = `${MULTIPLIER_BASE_LABELS[node.name]}\u0000${node.score}`;
        if (!seen.has(key)) {
          seen.add(key);
          found.push({ name: node.name, factor: node.score, label: MULTIPLIER_BASE_LABELS[node.name] });
        }
      }

      node.children.forEach((child) => walk(child, field));
    })(tree, null);

    return found;
  }

  function summarizeExplain(normalized) {
    if (!normalized || !normalized.tree) return null;
    const tree = normalized.tree;
    const rootScore = Number.isFinite(normalized.score) ? normalized.score : tree.score;
    const mainNode = rootScore === 0 ? null : pickMainNode(tree);

    const zeroNodes = normalized.rows.filter((row) => row.path !== '' && row.score === 0);
    const filterLabels = Array.from(new Set(zeroNodes.map((row) => shortLabel(row)))).slice(0, 3);
    const multipliers = collectMultipliers(tree);

    let main = null;
    if (mainNode) {
      const share = rootScore ? mainNode.score / rootScore : null;
      const named = fieldNodeWithin(mainNode) || mainNode;
      main = {
        path: mainNode.path,
        label: named === mainNode ? clauseLabel(mainNode, tree) : clauseLabel(named, tree),
        name: mainNode.name,
        score: mainNode.score,
        share,
        shareKind: tree.operator === 'product' ? 'factor' : 'share',
        sharePercent: share === null ? null : Math.round(share * 1000) / 10,
      };
    }

    // A negative sibling clause, or a product root, means a plain percentage of
    // the root would mislead: say what the branch adds or multiplies instead.
    function relationText() {
      if (!main) return '';
      if (main.shareKind === 'factor') {
        return ` \u2014 factor \u00d7${factorText(main.score)} of ${scoreText(rootScore)}`;
      }
      if (main.sharePercent === null) return '';
      if (main.sharePercent < 0 || main.sharePercent > 100) {
        return ` \u2014 adds ${scoreText(main.score)} to ${scoreText(rootScore)}`;
      }
      return ` \u2014 ${main.sharePercent}% of ${scoreText(rootScore)}`;
    }

    const parts = [];
    if (main) {
      parts.push(`Main driver: ${main.label}${relationText()}`);
    } else {
      parts.push('No scoring driver: the root score is 0');
    }

    parts.push(zeroNodes.length
      ? `${zeroNodes.length} zero-score filter${zeroNodes.length === 1 ? '' : 's'}`
      : 'no 0-score filters');

    parts.push(multipliers.length
      ? `multipliers: ${multipliers.map((item) => `${item.label} \u00d7${factorText(item.factor)}`).join(', ')}`
      : 'no multipliers');

    return {
      main,
      rootScore,
      filters: zeroNodes.length,
      filterLabels,
      multipliers,
      parts: parts.slice(),
      text: parts.join(' \u00b7 '),
    };
  }

  // ---------------------------------------------------------------------------
  // Two-hit comparison.
  //
  // Hits of the same query share their clause structure, so nodes are matched by
  // what they score (field, term, method) rather than by path: the title match of
  // A lines up with the title match of B even when the trees differ in shape.
  // ---------------------------------------------------------------------------

  function termOf(description) {
    const text = textOf(description);
    const call = /\b(?:weight|match|match_phrase|match_phrase_prefix|phrase|term|terms)\(([^:()]+):([^\s^),]+)/i.exec(text);
    return call ? { field: call[1].trim(), term: call[2].trim() } : null;
  }

  function signatureOf(node, field) {
    const term = termOf(node.description);
    if (term) return `term|${term.field}|${term.term}`;
    if (field) return `field|${field}|${node.name || 'clause'}`;
    if (node.name) return `name|${node.name}`;
    return `label|${shortLabel(node)}`;
  }

  /**
   * Only clauses and multipliers are compared: `idf` / `tfNorm` / the inner
   * `score(doc)` layer sit inside a BM25 clause and would count the same score
   * two or three times. A root that is itself a clause (`weight(title:...)`) is
   * an item; a `sum of:` root is not.
   */
  function isComparableNode(node) {
    if (!node) return false;
    if (node.path === '' && !fieldOf(node.description)) return false;
    if (isMultiplierNode(node)) return true;
    return fieldOf(node.description) !== null;
  }

  function itemLabel(node, field) {
    const term = termOf(node.description);
    const names = {
      weight: 'BM25',
      constantScore: 'constant score',
      scriptScore: 'script score',
      functionScore: 'function score',
    };
    const name = names[node.name] || node.name;
    if (term) {
      const short = name ? `${name} \u00b7 ${term.field}:${term.term}` : `${term.field}:${term.term}`;
      return short.length <= 34 ? short : (name ? `${name} \u00b7 ${term.field}` : term.field);
    }
    if (field && name) return `${name} \u00b7 ${field}`;
    if (names[node.name]) return name;
    return shortLabel(node);
  }

  function collectItems(normalized, options) {
    const map = new Map();
    const scoreForNode = options && typeof options.scoreForNode === 'function'
      ? options.scoreForNode
      : null;
    const excludeMultipliers = !!(options && options.excludeMultipliers);
    const leafMostOnly = !!(options && options.leafMostOnly);

    // The heatmap wants atomic clauses: a wrapper clause and the clause inside
    // it describe the same contribution, so counting both would double it.
    // Mark wrappers up front so the walk below stays in preorder, exactly as
    // the two-hit comparison has always collected its rows.
    const wrappers = new Set();
    if (leafMostOnly) {
      (function mark(node) {
        let descendantClause = false;
        node.children.forEach((child) => {
          if (mark(child)) descendantClause = true;
        });
        if (descendantClause) wrappers.add(node);
        return descendantClause
          || (isComparableNode(node) && !MULTIPLIER_NAMES.includes(node.name));
      })(normalized.tree);
    }

    (function walk(node, ancestorField) {
      const field = fieldOf(node.description) || ancestorField;
      const multiplier = isMultiplierNode(node);

      if (
        isComparableNode(node)
        // Factor leaves (boost, decay, field value factor) are already
        // inside the clause score they scale. Constant-score and script-score
        // nodes are the score itself, so they keep their column.
        && !(excludeMultipliers && MULTIPLIER_NAMES.includes(node.name))
        && !wrappers.has(node)
      ) {
        const key = signatureOf(node, field);
        const provided = scoreForNode ? scoreForNode(node) : null;
        const score = Number.isFinite(provided) ? provided : node.score;
        const entry = map.get(key);
        if (entry) {
          entry.score += score;
          entry.originalScore += node.score;
          entry.count += 1;
          entry.paths.push(node.path);
        } else {
          map.set(key, {
            key,
            label: itemLabel(node, field),
            field,
            name: node.name,
            multiplier,
            score,
            originalScore: node.score,
            count: 1,
            paths: [node.path],
            order: map.size,
          });
        }
      }

      node.children.forEach((child) => walk(child, field));
    })(normalized.tree, null);

    return map;
  }

  /**
   * Compare two explained hits clause by clause. Rows appear in order of how
   * much they move the score apart; a clause found in only one hit keeps its
   * score on that side and `null` on the other, so it is visible rather than
   * silently dropped.
   */
  function compareHits(hitA, hitB) {
    if (!hitA || !hitB || !hitA.normalized || !hitB.normalized) return null;

    const aMap = collectItems(hitA.normalized);
    const bMap = collectItems(hitB.normalized);
    const keys = Array.from(new Set([...aMap.keys(), ...bMap.keys()]));

    const rows = keys.map((key) => {
      const a = aMap.get(key);
      const b = bMap.get(key);
      const row = {
        key,
        label: (a || b).label,
        field: (a || b).field,
        name: (a || b).name,
        multiplier: (a || b).multiplier,
        a: a ? a.score : null,
        b: b ? b.score : null,
        order: (a || b).order,
      };
      row.delta = a && b ? b.score - a.score : null;
      row.magnitude = Math.abs(row.delta === null ? (b ? b.score : a.score) : row.delta);
      return row;
    });

    rows.sort((left, right) => (
      right.magnitude - left.magnitude || left.order - right.order
    ));

    const scoreA = hitA.normalized.score;
    const scoreB = hitB.normalized.score;

    return {
      rows,
      total: { a: scoreA, b: scoreB, delta: scoreB - scoreA },
      onlyA: rows.filter((row) => row.b === null).length,
      onlyB: rows.filter((row) => row.a === null).length,
    };
  }


  // ---------------------------------------------------------------------------
  // Boost simulation.
  //
  // Changing only a query boost does not change idf, tfNorm, or document
  // length, and the explain tree already carries every clause score and boost
  // value. Re-evaluating the tree with a new boost therefore gives the exact
  // score the same document would get, not an estimate. The one thing it
  // cannot do is bring in documents that were not in the response: simulation
  // only re-ranks the hits that are already here.
  // ---------------------------------------------------------------------------

  function multiplierFor(multipliers, field) {
    if (!field || !multipliers) return 1;
    const value = multipliers[field];
    return Number.isFinite(value) && value >= 0 ? value : 1;
  }

  function hasDescendantBoost(node) {
    return node.children.some(
      (child) => child.name === 'boost' || hasDescendantBoost(child)
    );
  }

  function descendantBoostValues(node) {
    const values = [];
    (function walk(child) {
      if (child.name === 'boost' && Number.isFinite(child.score)) values.push(child.score);
      // A nested clause for another field carries its own boost; do not
      // attribute it to the clause above.
      child.children.forEach((grandchild) => {
        if (!isFieldClause(grandchild)) walk(grandchild);
      });
    })(node);
    return values;
  }

  /**
   * A node that scores one field: `weight(title:...)`, `match(body:...)`, a
   * constant-score clause, or a bare `title:term` leaf. Zero-score filter
   * leaves (`status:open`) name a field too, but they are not boosted clauses
   * and get no slider; a clause whose boost is currently 0 still counts,
   * because its inner BM25 score is in the tree.
   */
  function isFieldClause(node) {
    // Multiplier leaves name a field too (decay on published_at, field value
    // factor for popularity), but they are factors, not boosted clauses, and
    // adjusting them is out of scope for the boost simulator.
    if (!node || MULTIPLIER_NAMES.includes(node.name)) return false;
    if (node.name === 'functionScore' || node.name === 'scriptScore') return false;
    if (!fieldOf(node.description)) return false;
    return node.score !== 0 || hasDescendantBoost(node);
  }

  function hasDescendantFieldClause(node, field) {
    return node.children.some((child) => {
      const childField = fieldOf(child.description);
      if (childField && childField !== field && isFieldClause(child)) return true;
      return hasDescendantFieldClause(child, field);
    });
  }

  /**
   * The fields a boost slider can move, in first-appearance order. A field
   * with no boost node in the tree currently runs at boost 1. When hits
   * disagree about a field's boost, the most common value is the baseline the
   * slider starts from and `varied` says so.
   */
  function collectBoostFields(payload) {
    const byField = new Map();
    const hits = payload && Array.isArray(payload.hits) ? payload.hits : [];

    hits.forEach((hit) => {
      if (!hit || !hit.hasExplanation || !hit.normalized) return;
      const seenInHit = new Set();

      (function walk(node, clauseField) {
        const clause = isFieldClause(node) && fieldOf(node.description) !== clauseField;
        if (clause) {
          const field = fieldOf(node.description);
          const boosts = descendantBoostValues(node);
          const currentBoost = boosts.length
            ? boosts.reduce((total, value) => total * value, 1)
            : 1;
          let entry = byField.get(field);
          if (!entry) {
            entry = {
              field,
              currentBoost,
              hitCount: 0,
              clauseCount: 0,
              boostValues: [],
              varied: false,
              order: byField.size,
              counts: new Map(),
            };
            byField.set(field, entry);
          }
          entry.clauseCount += 1;
          if (!seenInHit.has(field)) {
            seenInHit.add(field);
            entry.hitCount += 1;
          }
          const key = String(currentBoost);
          entry.counts.set(key, (entry.counts.get(key) || 0) + 1);
          if (!entry.boostValues.includes(currentBoost)) entry.boostValues.push(currentBoost);
        }
        node.children.forEach((child) => walk(child, clause ? fieldOf(node.description) : clauseField));
      })(hit.normalized.tree, null);
    });

    return Array.from(byField.values())
      .sort((a, b) => a.order - b.order)
      .map((entry) => {
        const ranked = Array.from(entry.counts.entries())
          .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));
        return {
          field: entry.field,
          currentBoost: Number(ranked[0][0]),
          hitCount: entry.hitCount,
          clauseCount: entry.clauseCount,
          boostValues: entry.boostValues.slice().sort((a, b) => a - b),
          varied: entry.boostValues.length > 1,
        };
      });
  }

  function simulationCaveats(tree) {
    const reasons = [];
    (function walk(node) {
      if (node.name === 'functionScore' && !reasons.includes('function_score')) {
        reasons.push('function_score');
      }
      if (node.name === 'scriptScore' && !reasons.includes('script_score')) {
        reasons.push('script_score');
      }
      if (node.name === 'disMax' && !reasons.includes('dis_max')) {
        reasons.push('dis_max');
      }
      node.children.forEach(walk);
    })(tree);
    return reasons;
  }

  /**
   * Re-evaluate one explain tree with field boost multipliers applied.
   * Returns the simulated root score and records every node's simulated score
   * by path, so the node table can show the same numbers the ranking used.
   */
  function evaluateSimulated(node, ancestorField, multipliers, nodeScores) {
    const field = fieldOf(node.description) || ancestorField;

    // A boost leaf scales by its field's multiplier. The field comes from the
    // clause above it: the leaf itself only says "boost".
    if (node.name === 'boost' && !node.children.length) {
      const value = node.score * multiplierFor(multipliers, field);
      nodeScores[node.path] = value;
      return value;
    }

    // A field clause with no boost node of its own runs at boost 1 today, so
    // the multiplier applies to the clause score directly. Its children keep
    // their original scores: the inner BM25 layer is the unboosted score.
    // A clause that wraps other fields' clauses is not scaled whole; those
    // children are evaluated on their own below.
    if (
      isFieldClause(node)
      && !hasDescendantBoost(node)
      && !hasDescendantFieldClause(node, field)
    ) {
      node.children.forEach((child) => evaluateSimulated(child, field, {}, nodeScores));
      const value = node.score * multiplierFor(multipliers, field);
      nodeScores[node.path] = value;
      return value;
    }

    if (!node.children.length) {
      nodeScores[node.path] = node.score;
      return node.score;
    }

    const childValues = node.children.map(
      (child) => evaluateSimulated(child, field, multipliers, nodeScores)
    );
    const unchanged = node.children.every(
      (child, index) => childValues[index] === child.score
    );
    if (unchanged) {
      nodeScores[node.path] = node.score;
      return node.score;
    }

    const operator = node.operator || impliedOperator(node);
    let value;
    if (operator === 'sum') {
      value = childValues.reduce((total, child) => total + child, 0);
    } else if (operator === 'product') {
      value = childValues.reduce((total, child) => total * child, 1);
    } else if (operator === 'max') {
      value = Math.max(...childValues);
    } else if (operator === 'min') {
      value = Math.min(...childValues);
    } else if (node.children.length === 1) {
      // A wrapper layer (such as weight(...)) derives its score from its one
      // child, so it moves in proportion to that child.
      const child = node.children[0];
      value = child.score !== 0
        ? node.score * (childValues[0] / child.score)
        : childValues[0];
    } else {
      // No operator to recombine with: move in proportion to the children as
      // a whole. This is the approximate path (for example dis_max, whose
      // tie-breaker arithmetic is not in the tree as an operator).
      const originalTotal = node.children.reduce((total, child) => total + child.score, 0);
      const simulatedTotal = childValues.reduce((total, child) => total + child, 0);
      value = originalTotal !== 0
        ? node.score * (simulatedTotal / originalTotal)
        : simulatedTotal;
    }

    nodeScores[node.path] = value;
    return value;
  }

  /**
   * Simulate new field boosts over a whole response. `multipliers` maps a
   * field to newBoost / currentBoost, so { title: 5 / 3 } is "title boost
   * 3 -> 5". Ranks are by score, ties keep response order. Hits without an
   * explanation keep their _score and are flagged approximate, because there
   * is no tree to re-evaluate.
   */
  function simulateBoost(payload, multipliers) {
    const hits = payload && Array.isArray(payload.hits) ? payload.hits : [];

    const results = hits.map((hit) => {
      const originalScore = hit && hit.hasExplanation
        ? hit.rootScore
        : hit && Number.isFinite(hit.score) ? hit.score : null;

      if (!hit || !hit.hasExplanation || !hit.normalized) {
        return {
          index: hit ? hit.index : 0,
          indexName: hit ? hit.indexName : '-',
          id: hit ? hit.id : '',
          originalScore,
          simulatedScore: originalScore,
          scoreDelta: originalScore === null ? null : 0,
          originalRank: null,
          simulatedRank: null,
          rankDelta: null,
          approximate: true,
          reasons: ['missing_explanation'],
          nodeScores: {},
        };
      }

      const nodeScores = {};
      const simulatedScore = evaluateSimulated(
        hit.normalized.tree,
        null,
        multipliers || {},
        nodeScores
      );
      const reasons = simulationCaveats(hit.normalized.tree);

      return {
        index: hit.index,
        indexName: hit.indexName,
        id: hit.id,
        originalScore,
        simulatedScore,
        scoreDelta: simulatedScore - originalScore,
        originalRank: null,
        simulatedRank: null,
        rankDelta: null,
        approximate: reasons.length > 0,
        reasons,
        nodeScores,
      };
    });

    function assignRanks(key, rankKey) {
      results
        .slice()
        .sort((a, b) => {
          const left = a[key] === null ? -Infinity : a[key];
          const right = b[key] === null ? -Infinity : b[key];
          return right - left || a.index - b.index;
        })
        .forEach((result, position) => {
          result[rankKey] = position + 1;
        });
    }

    assignRanks('originalScore', 'originalRank');
    assignRanks('simulatedScore', 'simulatedRank');
    results.forEach((result) => {
      result.rankDelta = result.originalRank - result.simulatedRank;
    });

    return results;
  }


  // ---------------------------------------------------------------------------
  // Icicle score tree layout.
  //
  // Width is a partition of the parent cell, but explain scores are not all
  // additive, so the partition rule depends on the parent operator:
  //
  // - `sum of:` children split the parent width by score magnitude. That is
  //   exact for ordinary positive clauses. A zero-score filter would vanish,
  //   so it gets a small hatched marker strip instead; a negative clause is
  //   sized by magnitude and marked, because width cannot be negative.
  // - `product of:` children are factors, not added parts. Giving a boost of
  //   3 three times the width of a BM25 score of 1 would say the boost
  //   "contributed" 75% of the score, which is false. So when a product has a
  //   score-bearing child (the query/BM25 clause), multiplier leaves (boost,
  //   decay, field value factor, script score) get a fixed narrow strip and
  //   the score-bearing children share the rest. When every child is a factor
  //   (BM25 = idf * tfNorm), the children split the width equally: the labels
  //   carry the factor values, the widths carry no contribution claim.
  // - `max of:` / `min of:` give the winning child most of the width and keep
  //   the losers visible as muted strips, because "what almost won" is the
  //   interesting part of a dis_max. Losers are marked not counted; their
  //   strip width is visibility, not contribution. A zero loser only gets a
  //   marker strip.
  // - A wrapper with one child passes its full width down. A wrapper with
  //   several children and no operator (dis_max tie-breaker arithmetic,
  //   plugin combinations) is normalised by child magnitude and flagged,
  //   because the tree does not say how the parent was combined.
  //
  // Every departure from "width = share of parent score" is reported in
  // `notes` and per-cell `allocation`/`counted` flags so the UI can say so
  // instead of letting the picture lie quietly.
  // ---------------------------------------------------------------------------

  const ICICLE_FACTOR_NAMES = [
    'boost', 'decay', 'fieldValueFactor', 'boostFactor', 'idf', 'tfNorm',
    'scriptScore',
  ];
  const ICICLE_FACTOR_STRIP = 0.06;
  const ICICLE_FACTOR_STRIP_CAP = 0.24;
  const ICICLE_ZERO_MARKER = 0.015;
  const ICICLE_ZERO_MARKER_CAP = 0.06;
  const ICICLE_WINNER_SHARE = 0.78;

  function icicleEffectiveOperator(node) {
    if (!node.children.length) return null;
    if (node.operator) return node.operator;
    const implied = impliedOperator(node);
    if (implied) return implied;
    // A weight(...) layer over idf/tfNorm with no stated operator is still
    // BM25 multiplication, whatever the description omitted.
    if (node.children.length > 1
      && node.children.every((child) => ICICLE_FACTOR_NAMES.includes(child.name))) {
      return 'product';
    }
    return null;
  }

  function icicleIsFactor(node) {
    return ICICLE_FACTOR_NAMES.includes(node.name);
  }

  function icicleLabel(node, isRoot) {
    const field = fieldOf(node.description);
    const termMatch = termOf(node.description);
    const term = termMatch ? termMatch.term : null;
    if (node.name === 'weight' && field) {
      return term ? `${field}:${term}` : field;
    }
    if (node.name === 'BM25') return field ? `BM25 · ${field}` : 'BM25';
    if (node.name === 'functionScore') return 'function score';
    if (node.name === 'scriptScore') return 'script score';
    if (node.name === 'constantScore') return field ? `constant · ${field}` : 'constant score';
    if (node.name === 'fieldValueFactor') return 'field value factor';
    if (node.name === 'boostFactor') return 'boost factor';
    if (node.name === 'disMax') return 'dis_max';
    if (node.name) return node.name;
    const operator = icicleEffectiveOperator(node);
    if (operator) return isRoot ? `root · ${operator}` : operator;
    if (field) return term ? `${field}:${term}` : field;
    return shortLabel(node);
  }

  /**
   * Split one parent's width among its children. Returns one entry per child:
   * `share` is the fraction of the parent width, `allocation` names the rule
   * that produced it, and `counted` says whether the child actually feeds the
   * parent score (max/min losers do not).
   */
  function icicleChildShares(node, scoreOf) {
    const children = node.children;
    const scores = children.map(scoreOf);
    const magnitudes = scores.map((score) => Math.abs(score));
    const operator = icicleEffectiveOperator(node);
    const shares = children.map(() => ({
      share: 0, allocation: 'normalized', counted: true, distorted: false,
    }));

    const spread = (indexes, pool, allocation, distorted) => {
      if (!indexes.length || pool <= 0) return;
      const total = indexes.reduce((sum, index) => sum + magnitudes[index], 0);
      indexes.forEach((index) => {
        shares[index].share = total > 0
          ? pool * (magnitudes[index] / total)
          : pool / indexes.length;
        shares[index].allocation = allocation;
        shares[index].distorted = distorted || total === 0;
      });
    };

    if (children.length === 1) {
      shares[0].share = 1;
      shares[0].allocation = 'single';
      shares[0].distorted = icicleIsFactor(children[0]);
      return { operator, shares };
    }

    if (operator === 'product') {
      const factorIndexes = [];
      const scoreIndexes = [];
      children.forEach((child, index) => {
        (icicleIsFactor(child) ? factorIndexes : scoreIndexes).push(index);
      });
      if (!scoreIndexes.length) {
        // Pure factor product (idf * tfNorm): equal widths, factor values in
        // the labels. Proportional widths would invent a contribution split.
        children.forEach((child, index) => {
          shares[index].share = 1 / children.length;
          shares[index].allocation = 'factor-equal';
          shares[index].distorted = true;
        });
        return { operator, shares };
      }
      const stripPool = Math.min(
        ICICLE_FACTOR_STRIP_CAP,
        ICICLE_FACTOR_STRIP * factorIndexes.length
      );
      factorIndexes.forEach((index) => {
        shares[index].share = factorIndexes.length ? stripPool / factorIndexes.length : 0;
        shares[index].allocation = 'factor-strip';
        shares[index].distorted = true;
      });
      spread(scoreIndexes, 1 - stripPool, 'product-score', scoreIndexes.length > 1);
      return { operator, shares };
    }

    if (operator === 'max' || operator === 'min') {
      const extreme = operator === 'max' ? Math.max(...scores) : Math.min(...scores);
      const winnerIndexes = [];
      const loserIndexes = [];
      scores.forEach((score, index) => {
        (Math.abs(score - extreme) <= 1e-12 ? winnerIndexes : loserIndexes).push(index);
      });
      const scoredLosers = loserIndexes.filter((index) => magnitudes[index] > 0);
      const zeroLosers = loserIndexes.filter((index) => magnitudes[index] === 0);
      const zeroPool = Math.min(
        ICICLE_ZERO_MARKER_CAP,
        ICICLE_ZERO_MARKER * zeroLosers.length
      );
      const loserPool = scoredLosers.length ? 1 - ICICLE_WINNER_SHARE : 0;
      const winnerPool = 1 - loserPool - zeroPool;
      spread(winnerIndexes, winnerPool, 'winner', loserIndexes.length > 0);
      spread(scoredLosers, loserPool, 'loser', true);
      zeroLosers.forEach((index) => {
        shares[index].share = zeroLosers.length ? zeroPool / zeroLosers.length : 0;
        shares[index].allocation = 'zero-marker';
        shares[index].distorted = true;
      });
      loserIndexes.forEach((index) => {
        shares[index].counted = false;
      });
      return { operator, shares };
    }

    // Sum, and operator-less wrappers normalised the same way. Zero children
    // keep a marker strip so filters stay visible and clickable.
    const zeroIndexes = [];
    const scoredIndexes = [];
    magnitudes.forEach((magnitude, index) => {
      (magnitude === 0 ? zeroIndexes : scoredIndexes).push(index);
    });
    const zeroPool = scoredIndexes.length
      ? Math.min(ICICLE_ZERO_MARKER_CAP, ICICLE_ZERO_MARKER * zeroIndexes.length)
      : 0;
    zeroIndexes.forEach((index) => {
      shares[index].share = zeroIndexes.length ? zeroPool / zeroIndexes.length : 0;
      shares[index].allocation = 'zero-marker';
      shares[index].distorted = true;
    });
    const allocation = operator === 'sum' ? 'additive' : 'normalized';
    const distorted = operator !== 'sum'
      || scores.some((score) => score < 0);
    spread(
      scoredIndexes.length ? scoredIndexes : children.map((child, index) => index),
      1 - zeroPool,
      allocation,
      distorted
    );
    if (!scoredIndexes.length) {
      shares.forEach((entry) => {
        entry.allocation = 'equal-zero';
        entry.distorted = true;
      });
    }
    return { operator, shares };
  }

  /**
   * Lay out one hit's explain tree as icicle cells.
   *
   * `normalized` is a hit's normalized explain (or a bare tree node).
   * Options: `rootPath` drills into that node (invalid paths fall back to the
   * tree root), `nodeScores` maps path -> display score and is how the boost
   * simulator's re-evaluated scores reach the layout; without it the
   * original scores are used. Cell `x`/`width` are fractions of the chart
   * width, `depth` is relative to the drill root.
   */
  function buildIcicleLayout(normalized, options) {
    const tree = normalized && normalized.tree ? normalized.tree : normalized;
    if (!tree || !Array.isArray(tree.children)) return null;
    const opts = options || {};
    const nodeScores = opts.nodeScores || null;
    const scoreOf = (node) => {
      const simulated = nodeScores ? nodeScores[node.path] : undefined;
      return Number.isFinite(simulated) ? simulated : node.score;
    };

    const byPath = new Map();
    const parentOf = new Map();
    (function index(node, parent) {
      byPath.set(node.path, node);
      parentOf.set(node.path, parent);
      node.children.forEach((child) => index(child, node));
    })(tree, null);

    const root = byPath.get(opts.rootPath || '') || tree;
    const rootScore = scoreOf(root);

    const breadcrumb = [];
    for (let node = root; node; node = parentOf.get(node.path)) {
      breadcrumb.unshift({
        path: node.path,
        label: icicleLabel(node, node === tree),
        score: scoreOf(node),
      });
    }

    const cells = [];
    const notes = new Set();
    let maxDepth = 0;

    (function place(node, x, width, depth, branch, inheritedField, allocationInfo) {
      const score = scoreOf(node);
      const field = fieldOf(node.description) || inheritedField;
      const parent = parentOf.get(node.path);
      const parentScore = parent ? scoreOf(parent) : null;
      const operator = icicleEffectiveOperator(node);
      maxDepth = Math.max(maxDepth, depth);
      cells.push({
        path: node.path,
        parentPath: parent ? parent.path : null,
        depth,
        absoluteDepth: node.depth,
        x,
        width,
        branch,
        field,
        label: icicleLabel(node, node === tree),
        description: node.description || '',
        name: node.name || null,
        kind: node.kind || (node.children.length ? 'wrap' : 'leaf'),
        operator,
        parentOperator: allocationInfo ? allocationInfo.parentOperator : null,
        score,
        originalScore: node.score,
        shareOfParent: parentScore !== null && parentScore !== 0
          ? score / parentScore
          : null,
        shareOfRoot: rootScore !== 0 ? score / rootScore : null,
        widthShareOfParent: allocationInfo ? allocationInfo.share : 1,
        allocation: allocationInfo ? allocationInfo.allocation : 'root',
        counted: allocationInfo ? allocationInfo.counted : true,
        distorted: allocationInfo ? allocationInfo.distorted : false,
        isFactor: icicleIsFactor(node),
        childCount: node.children.length,
      });

      if (!node.children.length) return;
      const { operator: childOperator, shares } = icicleChildShares(node, scoreOf);
      if (childOperator === 'product') {
        notes.add('Product children are factors: multiplier leaves get a fixed strip and pure factor groups (idf × tfNorm) split width equally, so width is not a contribution share there.');
      } else if (childOperator === 'max' || childOperator === 'min') {
        notes.add(`${childOperator} of: the winning child takes most of the width; muted strips are alternatives that did not count.`);
      } else if (!childOperator && node.children.length > 1) {
        notes.add('A wrapper with no stated operator is normalised by child score magnitude; the tree does not say how it combined.');
      }
      if (shares.some((entry) => entry.allocation === 'zero-marker')) {
        notes.add('Zero-score clauses keep a thin hatched marker so filters stay visible; the marker width is not score.');
      }
      if (node.children.some((child) => scoreOf(child) < 0)) {
        notes.add('Negative clauses are sized by magnitude and hatched; width cannot show the sign.');
      }

      let cursor = x;
      node.children.forEach((child, index) => {
        const childWidth = width * shares[index].share;
        place(
          child,
          cursor,
          childWidth,
          depth + 1,
          depth === 0 ? index : branch,
          field,
          { ...shares[index], parentOperator: childOperator }
        );
        cursor += childWidth;
      });
    })(root, 0, 1, 0, -1, null, null);

    return {
      rootPath: root.path,
      rootScore,
      originalRootScore: root.score,
      breadcrumb,
      cells,
      maxDepth,
      notes: Array.from(notes),
    };
  }

  // ---------------------------------------------------------------------------
  // Hit x clause heatmap.
  //
  // One row per hit, one column per clause, matched across hits with the same
  // field+term signature the two-hit comparison uses. Colour intensity is
  // normalised against the largest clause score anywhere in the displayed
  // matrix (square-root scaled), not per row or per column: that keeps cells
  // comparable across the whole picture, so a dark cell always means "this
  // clause contributed a lot to the ranking", and dragging a boost slider
  // visibly darkens or fades the whole column. A per-row scale would make a
  // weak hit's only clause look as strong as the winner's, and a per-column
  // scale would hide which clause actually drives the ranking. The square
  // root keeps mid-sized contributions distinguishable when one clause
  // dominates. Each cell also carries its score and its share of the row
  // total, so colour is never the only signal.
  // ---------------------------------------------------------------------------

  function buildClauseHeatmap(payload, simulation, options) {
    const hits = payload && Array.isArray(payload.hits) ? payload.hits : [];
    const maxClauses = options && Number.isFinite(options.maxClauses)
      ? Math.max(2, Math.floor(options.maxClauses))
      : 8;
    const maxHits = options && Number.isFinite(options.maxHits)
      ? Math.max(1, Math.floor(options.maxHits))
      : 20;
    const simulationByIndex = new Map(
      (Array.isArray(simulation) ? simulation : []).map((row) => [row.index, row])
    );

    // Collect every hit's clauses first, in response order, so column order
    // and first-appearance tie-breaking do not depend on the simulated rank.
    const perHit = hits.map((hit) => {
      const result = simulationByIndex.get(hit.index) || null;
      const items = hit.hasExplanation && hit.normalized
        ? collectItems(hit.normalized, {
          excludeMultipliers: true,
          leafMostOnly: true,
          scoreForNode: result
            ? (node) => result.nodeScores[node.path]
            : null,
        })
        : new Map();
      return { hit, result, items };
    });

    const columnsByKey = new Map();
    perHit.forEach(({ items }) => {
      items.forEach((item) => {
        let column = columnsByKey.get(item.key);
        if (!column) {
          column = {
            key: item.key,
            label: item.label,
            field: item.field,
            name: item.name,
            totalScore: 0,
            totalMagnitude: 0,
            totalOriginalMagnitude: 0,
            maxMagnitude: 0,
            maxOriginalMagnitude: 0,
            hitCount: 0,
            order: columnsByKey.size,
          };
          columnsByKey.set(item.key, column);
        }
        column.totalScore += item.score;
        column.totalMagnitude += Math.abs(item.score);
        column.totalOriginalMagnitude += Math.abs(item.originalScore);
        column.maxMagnitude = Math.max(column.maxMagnitude, Math.abs(item.score));
        column.maxOriginalMagnitude = Math.max(
          column.maxOriginalMagnitude,
          Math.abs(item.originalScore)
        );
        column.hitCount += 1;
      });
    });

    // A clause that scores 0 on every hit (a filter) contributes nothing to
    // any ranking; a whole column of zeroes is noise, so it is left out and
    // counted rather than silently dropped. The test is on the original
    // scores: a clause the simulator has just switched off must keep its
    // column, or the layout would jump while the slider moves.
    const scoredColumns = Array.from(columnsByKey.values())
      .filter((column) => column.maxOriginalMagnitude > 0)
      // Order by the original contribution, not the simulated one: columns
      // must not swap places under the reader while a slider is moving.
      .sort((a, b) => b.totalOriginalMagnitude - a.totalOriginalMagnitude || a.order - b.order);
    const omittedZeroClauseCount = columnsByKey.size - scoredColumns.length;

    const folded = scoredColumns.length > maxClauses;
    const visibleColumns = folded ? scoredColumns.slice(0, maxClauses - 1) : scoredColumns;
    const hiddenColumns = folded ? scoredColumns.slice(maxClauses - 1) : [];
    const columns = visibleColumns.slice();
    if (hiddenColumns.length) {
      columns.push({
        key: '__other__',
        label: `Other (${hiddenColumns.length} clause${hiddenColumns.length === 1 ? '' : 's'})`,
        field: null,
        name: null,
        totalScore: hiddenColumns.reduce((total, column) => total + column.totalScore, 0),
        totalMagnitude: hiddenColumns.reduce(
          (total, column) => total + column.totalMagnitude,
          0
        ),
        maxMagnitude: Math.max(...hiddenColumns.map((column) => column.maxMagnitude)),
        hitCount: Math.max(...hiddenColumns.map((column) => column.hitCount)),
        order: columns.length,
        other: true,
        hiddenKeys: hiddenColumns.map((column) => column.key),
      });
    }

    function cellFor(items, column, totalScore) {
      let score = null;
      let count = 0;
      const keys = column.other ? column.hiddenKeys : [column.key];
      keys.forEach((key) => {
        const item = items.get(key);
        if (item) {
          score = (score === null ? 0 : score) + item.score;
          count += item.count;
        }
      });
      return {
        key: column.key,
        present: score !== null,
        score,
        count,
        share: score !== null && Number.isFinite(totalScore) && totalScore !== 0
          ? score / totalScore
          : null,
        intensity: 0,
      };
    }

    const rows = perHit.map(({ hit, result, items }) => {
      const totalScore = result
        ? result.simulatedScore
        : hit.hasExplanation
          ? hit.rootScore
          : hit.score;
      return {
        index: hit.index,
        indexName: hit.indexName,
        id: hit.id,
        responseIndex: typeof hit.responseIndex === 'number' ? hit.responseIndex : null,
        hasExplanation: !!hit.hasExplanation,
        approximate: result ? !!result.approximate : !hit.hasExplanation,
        reasons: result ? result.reasons.slice() : [],
        originalScore: result ? result.originalScore : totalScore,
        totalScore,
        originalRank: result ? result.originalRank : null,
        simulatedRank: result ? result.simulatedRank : null,
        rankDelta: result ? result.rankDelta : null,
        cells: columns.map((column) => cellFor(items, column, totalScore)),
      };
    });

    if (simulationByIndex.size) {
      rows.sort((a, b) => (
        (a.simulatedRank === null ? Infinity : a.simulatedRank)
        - (b.simulatedRank === null ? Infinity : b.simulatedRank)
        || a.index - b.index
      ));
    }

    const shownRows = rows.slice(0, maxHits);
    const maxCellMagnitude = shownRows.reduce(
      (largest, row) => row.cells.reduce(
        (rowLargest, cell) => (cell.present
          ? Math.max(rowLargest, Math.abs(cell.score))
          : rowLargest),
        largest
      ),
      0
    );
    shownRows.forEach((row) => {
      row.cells.forEach((cell) => {
        cell.intensity = cell.present && maxCellMagnitude > 0
          ? Math.sqrt(Math.min(1, Math.abs(cell.score) / maxCellMagnitude))
          : 0;
      });
    });

    return {
      columns,
      rows: shownRows,
      normalization: 'global-max-sqrt',
      maxCellMagnitude,
      totalClauseCount: scoredColumns.length,
      hiddenClauseCount: hiddenColumns.length,
      omittedZeroClauseCount,
      totalHitCount: hits.length,
      hiddenHitCount: rows.length - shownRows.length,
    };
  }

  // ---------------------------------------------------------------------------
  // Source Table data.
  //
  // The explain views answer "why this score"; the Source Table answers
  // "what are these documents". Each hit's _source is flattened into
  // dot-path cells (`author.name`) and the columns are the union of paths
  // across hits, so documents with different fields still line up in one
  // table. This section is pure data shaping; rendering is the UI's job.
  //
  // Array rule: arrays stay in one cell, never explode into `tags.0`,
  // `tags.1`, ... columns. Index columns would make the column set depend
  // on the longest array and on element order, and for object arrays
  // (nested documents) flattening would break the grouping that says which
  // name belongs to which price. A scalar array is a plain cell value the
  // UI can join inline; an array containing objects or arrays is marked
  // `collapsed` so the UI summarizes it in the cell (count + type) and can
  // offer in-cell expansion instead of pretending it is a scalar.
  //
  // Caps: nesting deeper than maxDepth path segments (default 4) stays a
  // collapsed object cell at the cap instead of minting ever-longer paths;
  // typical _source nesting is two or three levels, and deeper blobs are
  // usually metadata read as a whole. Columns beyond maxColumns (default
  // 50) are dropped from the table but reported by path, so the UI can say
  // "+N more columns" instead of silently hiding fields. Nothing is lost:
  // the original _source stays on the hit untouched.
  // ---------------------------------------------------------------------------

  function sourceValueType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value; // string | number | boolean | object | undefined
  }

  // A literal dot inside a field name (`"user.name": ...`, common in
  // Elasticsearch) must not collide with nesting (`user: {name: ...}`),
  // so dots and backslashes in a segment are escaped in the path.
  function escapePathSegment(segment) {
    return segment.replace(/\\/g, '\\\\').replace(/\./g, '\\.');
  }

  function sourceCell(path, value) {
    const type = sourceValueType(value);
    const cell = { path, value, type, collapsed: false };
    if (type === 'array') {
      const elementTypes = [];
      value.forEach((element) => {
        const elementType = sourceValueType(element);
        if (!elementTypes.includes(elementType)) elementTypes.push(elementType);
      });
      cell.elementTypes = elementTypes.sort();
      cell.collapsed = elementTypes.includes('object') || elementTypes.includes('array');
    }
    return cell;
  }

  /**
   * Flatten one hit's _source into dot-path cells in document order:
   * `[{ path, value, type, collapsed, elementTypes? }]`.
   *
   * - Nested objects recurse; scalars, null, and arrays are leaf cells.
   * - An object at the maxDepth cap (or an empty object) is a leaf cell
   *   with type 'object'; capped ones carry `collapsed: true`.
   * - A missing _source (undefined) flattens to no cells. A scalar or
   *   array _source — unusual, but valid JSON a paste can contain — is a
   *   single cell at the root path ''.
   * Values are references into the parsed payload; nothing is mutated.
   */
  function flattenSource(source, options) {
    const maxDepth = options && Number.isFinite(options.maxDepth)
      ? Math.max(1, Math.floor(options.maxDepth))
      : 4;
    if (source === undefined) return [];
    if (!isObject(source)) return [sourceCell('', source)];

    const cells = [];
    const walk = (object, prefix, depth) => {
      Object.keys(object).forEach((key) => {
        const path = prefix ? `${prefix}.${escapePathSegment(key)}` : escapePathSegment(key);
        const value = object[key];
        if (isObject(value) && Object.keys(value).length > 0 && depth < maxDepth) {
          walk(value, path, depth + 1);
          return;
        }
        const cell = sourceCell(path, value);
        if (isObject(value) && Object.keys(value).length > 0) cell.collapsed = true;
        cells.push(cell);
      });
    };
    walk(source, '', 1);
    return cells;
  }

  function sourceHitsOf(payload) {
    if (Array.isArray(payload)) return payload;
    return payload && Array.isArray(payload.hits) ? payload.hits : [];
  }

  /**
   * Infer the Source Table columns from a normalized payload (or a hits
   * array): the union of flattened paths across hits, each with how many
   * hits carry it (`hitCount`, `frequency` over hits that have a _source),
   * the value types seen (`types`, most common first; `type` is the most
   * common), an example value (first non-null seen), and whether any cell
   * was collapsed. Sorted by hitCount descending, ties by path ascending,
   * so fields every document has come first and the order is stable.
   * Columns past maxColumns are returned separately as `hiddenColumns`.
   */
  function inferSourceColumns(payload, options) {
    const maxColumns = options && options.maxColumns === null
      ? Infinity
      : options && Number.isFinite(options.maxColumns)
        ? Math.max(1, Math.floor(options.maxColumns))
        : 50;
    const hits = sourceHitsOf(payload);
    const hitsWithSource = hits.filter((hit) => hit && hit.source !== undefined).length;

    const byPath = new Map();
    hits.forEach((hit, hitPosition) => {
      if (!hit || hit.source === undefined) return;
      // One hit counts once per path even if escaping still left a
      // duplicate (it should not); frequency means "hits carrying it".
      const seenInHit = new Set();
      flattenSource(hit.source, options).forEach((cell) => {
        let column = byPath.get(cell.path);
        if (!column) {
          column = {
            path: cell.path,
            hitCount: 0,
            frequency: 0,
            type: null,
            types: [],
            typeCounts: {},
            elementTypes: [],
            example: undefined,
            exampleHitIndex: null,
            collapsed: false,
          };
          byPath.set(cell.path, column);
        }
        if (!seenInHit.has(cell.path)) {
          seenInHit.add(cell.path);
          column.hitCount += 1;
        }
        column.typeCounts[cell.type] = (column.typeCounts[cell.type] || 0) + 1;
        (cell.elementTypes || []).forEach((elementType) => {
          if (!column.elementTypes.includes(elementType)) column.elementTypes.push(elementType);
        });
        if (cell.collapsed) column.collapsed = true;
        if (column.example === undefined || (column.example === null && cell.value !== null)) {
          column.example = cell.value;
          column.exampleHitIndex = typeof hit.index === 'number' ? hit.index : hitPosition;
        }
      });
    });

    const columns = Array.from(byPath.values());
    columns.forEach((column) => {
      column.frequency = hitsWithSource > 0 ? column.hitCount / hitsWithSource : 0;
      column.types = Object.keys(column.typeCounts).sort((a, b) => (
        column.typeCounts[b] - column.typeCounts[a] || (a < b ? -1 : 1)
      ));
      column.type = column.types[0] || null;
      column.elementTypes.sort();
    });
    columns.sort((a, b) => (
      b.hitCount - a.hitCount || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    ));

    return {
      columns: columns.slice(0, maxColumns),
      hiddenColumns: columns.slice(maxColumns),
      totalColumnCount: columns.length,
      hitsWithSource,
      totalHitCount: hits.length,
    };
  }

  /**
   * Build the full Source Table: inferred columns plus one row per hit
   * with cells aligned to the columns (null where the hit lacks the
   * field). Rows keep the hit identity (index, indexName, id,
   * responseIndex) so selection can sync with the explain views, and hits
   * without a _source stay as rows with `hasSource: false` instead of
   * vanishing. Options: maxDepth, maxColumns (null = no column cap).
   */
  function buildSourceTable(payload, options) {
    const hits = sourceHitsOf(payload);
    const inferred = inferSourceColumns(hits, options);
    const columnPosition = new Map(inferred.columns.map((column, i) => [column.path, i]));

    const rows = hits.map((hit, hitPosition) => {
      const cells = inferred.columns.map(() => null);
      if (hit && hit.source !== undefined) {
        flattenSource(hit.source, options).forEach((cell) => {
          const position = columnPosition.get(cell.path);
          if (position !== undefined) cells[position] = cell;
        });
      }
      return {
        index: hit && typeof hit.index === 'number' ? hit.index : hitPosition,
        indexName: hit ? hit.indexName : '-',
        id: hit ? hit.id : String(hitPosition + 1),
        responseIndex: hit && typeof hit.responseIndex === 'number' ? hit.responseIndex : null,
        hasSource: !!(hit && hit.source !== undefined),
        cells,
      };
    });

    return {
      columns: inferred.columns,
      hiddenColumns: inferred.hiddenColumns,
      totalColumnCount: inferred.totalColumnCount,
      hiddenColumnCount: inferred.hiddenColumns.length,
      rows,
      hitsWithSource: inferred.hitsWithSource,
      totalHitCount: inferred.totalHitCount,
    };
  }


  // ---------------------------------------------------------------------------
  // Source Table view operations: sorting and filtering rows.
  //
  // Missing vs null is the distinction that matters. A field absent from a
  // document (no cell) and a field explicitly null are different facts, and
  // neither is a value that can rank among present values. Both sort to the
  // tail in either direction — explicit nulls before absent fields — so
  // reversing a sort never floods the top with blanks. Mixed-type columns
  // (the same path holding a number in one document and a string in
  // another) order by type rank first, then by value, so the order is
  // total and stable instead of depending on comparison accidents.
  // ---------------------------------------------------------------------------

  const SOURCE_TYPE_RANK = {
    number: 0, string: 1, boolean: 2, array: 3, object: 4, null: 5,
  };

  function compareSourceValues(left, right) {
    const leftType = sourceValueType(left);
    const rightType = sourceValueType(right);
    if (leftType !== rightType) {
      return (SOURCE_TYPE_RANK[leftType] ?? 6) - (SOURCE_TYPE_RANK[rightType] ?? 6);
    }
    if (leftType === 'number' || leftType === 'string') {
      return left < right ? -1 : left > right ? 1 : 0;
    }
    if (leftType === 'boolean') return left === right ? 0 : left ? 1 : -1;
    if (leftType === 'array') {
      const shared = Math.min(left.length, right.length);
      for (let i = 0; i < shared; i += 1) {
        const order = compareSourceValues(left[i], right[i]);
        if (order) return order;
      }
      return left.length - right.length;
    }
    if (leftType === 'object') {
      const a = JSON.stringify(left);
      const b = JSON.stringify(right);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    return 0; // null vs null
  }

  /**
   * Sort source-table rows by one column path. `direction` is 'asc'
   * (default) or 'desc'. Present values compare by type rank then value;
   * explicit nulls and absent fields stay at the tail in both directions
   * (nulls first). Ties keep response order. Returns a new array; an
   * unknown path returns the rows in their original order.
   */
  function sortSourceRows(rows, columns, options) {
    const path = options && options.path;
    const direction = options && options.direction === 'desc' ? -1 : 1;
    const position = (columns || []).findIndex((column) => column.path === path);
    const list = Array.isArray(rows) ? rows.slice() : [];
    if (position === -1) return list;
    const tailRank = (cell) => (!cell ? 2 : cell.type === 'null' ? 1 : 0);
    return list
      .map((row, order) => ({ row, order }))
      .sort((a, b) => {
        const cellA = a.row.cells[position];
        const cellB = b.row.cells[position];
        const tail = tailRank(cellA) - tailRank(cellB);
        if (tail) return tail;
        if (tailRank(cellA) > 0) return a.order - b.order;
        const order = compareSourceValues(cellA.value, cellB.value);
        return order ? order * direction : a.order - b.order;
      })
      .map((entry) => entry.row);
  }

  /** Text a cell contributes to row filtering. */
  function sourceCellText(cell) {
    if (!cell) return '';
    if (cell.type === 'string') return cell.value;
    if (cell.type === 'null') return 'null';
    if (cell.type === 'array' || cell.type === 'object') {
      try {
        return JSON.stringify(cell.value);
      } catch (error) {
        return '';
      }
    }
    return String(cell.value);
  }

  /**
   * Keep rows whose _id, index, or any cell text contains the query
   * (case-insensitive substring). An empty query keeps every row. Column
   * visibility is a display concern: filtering searches all columns given,
   * so a value in a hidden column still finds its row.
   */
  function filterSourceRows(rows, columns, query) {
    const needle = String(query || '').trim().toLowerCase();
    const list = Array.isArray(rows) ? rows.slice() : [];
    if (!needle) return list;
    return list.filter((row) => {
      if (String(row.id).toLowerCase().includes(needle)) return true;
      if (String(row.indexName).toLowerCase().includes(needle)) return true;
      return row.cells.some(
        (cell) => cell && sourceCellText(cell).toLowerCase().includes(needle)
      );
    });
  }

  /**
   * Window an already filtered/sorted row list for rendering. Filtering and
   * sorting always run over the full list; only the DOM render is capped, so
   * a size=10000 response does not build tens of thousands of cells up
   * front. A null/non-finite limit shows every row. `nextLimit` is the limit
   * after one more page, or null when nothing is hidden.
   */
  const ROW_PAGE_SIZE = 100;
  const SOURCE_ROW_PAGE_SIZE = ROW_PAGE_SIZE;

  function limitRows(rows, limit) {
    const list = Array.isArray(rows) ? rows : [];
    const total = list.length;
    const capped = Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : total;
    const shown = Math.min(capped, total);
    const hidden = total - shown;
    return {
      rows: list.slice(0, shown),
      shown,
      total,
      hidden,
      hasMore: hidden > 0,
      nextLimit: hidden > 0 ? shown + ROW_PAGE_SIZE : null,
    };
  }

  // ---------------------------------------------------------------------------
  // Column distribution inspector.
  //
  // The Source Table header says a field's type and how many documents carry
  // it, but relevance bias — "are the top results all one category?", "do
  // only high-view documents rank?" — needs the value distribution, and
  // specifically the top of the ranking against the rest. Sorting a column
  // and eyeballing it destroys the rank order that makes the question
  // meaningful, so the inspector computes over rows in their current table
  // order (the caller passes filtered, ordered rows; the render cap never
  // limits the statistics) and splits every summary into the first `topN`
  // rows versus the remaining rows.
  //
  // Kinds, decided by the present (non-null) values:
  // - all numbers            -> 'number': min/median/mean/max + histogram
  // - all booleans           -> 'boolean': true/false categories
  // - all ISO date strings with many distinct values
  //                          -> 'date': numeric summary over epoch ms
  // - other all strings      -> 'category': top values by count
  // - all arrays             -> 'array': element presence categories (a row
  //                             counts once per element) + length summary;
  //                             object arrays keep only the length summary
  // - all objects            -> 'object': presence/distinct only
  // - anything else          -> 'mixed': type breakdown, plus a numeric
  //                             summary of the numeric subset when one exists
  // Absent fields and explicit nulls are counted separately throughout, the
  // same distinction the table cells draw. Category shares use segment row
  // counts as denominators (top rows for topShare, remaining rows for
  // restShare, all rows for share), so a category's top share answers "of
  // the top 10 rows, how many are this?" even when some rows lack the field.
  // ---------------------------------------------------------------------------

  const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

  function numericSummary(values) {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
    const sum = sorted.reduce((total, value) => total + value, 0);
    return {
      count: sorted.length,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      median,
      mean: sum / sorted.length,
    };
  }

  // Equal-width bins over the value range; the last bin includes the max.
  // Each bin also splits its count into top-segment and rest rows so the UI
  // can stack them and show where the top of the ranking sits in the range.
  function buildHistogram(entries, maxBins) {
    // entries: [{ value, segment: 'top' | 'rest' }]
    if (!entries.length) return [];
    const values = entries.map((entry) => entry.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const distinct = new Set(values).size;
    if (min === max) {
      return [{
        from: min,
        to: max,
        count: entries.length,
        topCount: entries.filter((entry) => entry.segment === 'top').length,
        restCount: entries.filter((entry) => entry.segment === 'rest').length,
      }];
    }
    const binCount = Math.max(1, Math.min(maxBins, distinct));
    const width = (max - min) / binCount;
    const bins = Array.from({ length: binCount }, (_, index) => ({
      from: min + width * index,
      to: index === binCount - 1 ? max : min + width * (index + 1),
      count: 0,
      topCount: 0,
      restCount: 0,
    }));
    entries.forEach((entry) => {
      const index = Math.min(binCount - 1, Math.floor((entry.value - min) / width));
      bins[index].count += 1;
      if (entry.segment === 'top') bins[index].topCount += 1;
      else bins[index].restCount += 1;
    });
    return bins;
  }

  /**
   * Distribution of one Source Table column over rows in their current
   * order. `rows` are buildSourceTable rows (already filtered/ordered by
   * the caller); returns null for an unknown column path. Options: topN
   * (default 10), maxCategories (default 8 shown before folding into
   * Other), histogramBins (default 10).
   */
  function buildColumnDistribution(rows, columns, path, options) {
    const position = (columns || []).findIndex((column) => column.path === path);
    if (position === -1) return null;
    const list = Array.isArray(rows) ? rows : [];
    const topN = options && Number.isFinite(options.topN)
      ? Math.max(1, Math.floor(options.topN)) : 10;
    const maxCategories = options && Number.isFinite(options.maxCategories)
      ? Math.max(1, Math.floor(options.maxCategories)) : 8;
    const histogramBins = options && Number.isFinite(options.histogramBins)
      ? Math.max(1, Math.floor(options.histogramBins)) : 10;

    const totalRows = list.length;
    const topSize = Math.min(topN, totalRows);
    const restSize = totalRows - topSize;

    const segments = {
      top: { size: topSize, presentCount: 0, missingCount: 0, nullCount: 0 },
      rest: { size: restSize, presentCount: 0, missingCount: 0, nullCount: 0 },
    };
    const present = []; // { value, type, segment }
    const typeCounts = {};
    list.forEach((row, index) => {
      const segment = index < topN ? 'top' : 'rest';
      const cell = row && Array.isArray(row.cells) ? row.cells[position] : null;
      if (!cell) {
        segments[segment].missingCount += 1;
        return;
      }
      if (cell.type === 'null') {
        segments[segment].nullCount += 1;
        return;
      }
      segments[segment].presentCount += 1;
      typeCounts[cell.type] = (typeCounts[cell.type] || 0) + 1;
      present.push({ value: cell.value, type: cell.type, segment });
    });

    const presentCount = present.length;
    const missingCount = segments.top.missingCount + segments.rest.missingCount;
    const nullCount = segments.top.nullCount + segments.rest.nullCount;
    const shareOf = (count, denominator) => (denominator > 0 ? count / denominator : null);

    // Category rows with top/rest splits. Shown categories are the union of
    // the most frequent overall and the most frequent in the top segment —
    // a value rare overall but concentrated at the top is exactly the bias
    // signal, so it must not fold into Other. The rest fold into one row.
    function buildCategories(entries) {
      // entries: [{ key, label, segment }]
      const byKey = new Map();
      entries.forEach((entry) => {
        let category = byKey.get(entry.key);
        if (!category) {
          category = {
            key: entry.key, label: entry.label, count: 0, topCount: 0, restCount: 0,
          };
          byKey.set(entry.key, category);
        }
        category.count += 1;
        if (entry.segment === 'top') category.topCount += 1;
        else category.restCount += 1;
      });
      const all = Array.from(byKey.values());
      const byCount = all.slice().sort((a, b) => (
        b.count - a.count || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
      ));
      const byTop = all.slice().sort((a, b) => (
        b.topCount - a.topCount || b.count - a.count
        || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
      ));
      const shownKeys = new Set();
      byCount.slice(0, maxCategories).forEach((category) => shownKeys.add(category.key));
      byTop.slice(0, Math.min(4, maxCategories))
        .forEach((category) => shownKeys.add(category.key));
      const shown = byCount.filter((category) => shownKeys.has(category.key));
      const folded = byCount.filter((category) => !shownKeys.has(category.key));
      const decorate = (category) => ({
        ...category,
        share: shareOf(category.count, totalRows),
        topShare: shareOf(category.topCount, topSize),
        restShare: shareOf(category.restCount, restSize),
      });
      const categories = shown.map(decorate);
      if (folded.length) {
        categories.push(decorate({
          key: '__other__',
          label: `Other (${folded.length} value${folded.length === 1 ? '' : 's'})`,
          count: folded.reduce((total, category) => total + category.count, 0),
          topCount: folded.reduce((total, category) => total + category.topCount, 0),
          restCount: folded.reduce((total, category) => total + category.restCount, 0),
          isOther: true,
          distinctCount: folded.length,
        }));
      }
      return { categories, distinctCount: all.length };
    }

    function numericBlock(entries) {
      // entries: [{ value (number), segment }]
      const valuesOf = (segment) => entries
        .filter((entry) => !segment || entry.segment === segment)
        .map((entry) => entry.value);
      return {
        overall: numericSummary(valuesOf(null)),
        top: numericSummary(valuesOf('top')),
        rest: numericSummary(valuesOf('rest')),
        histogram: buildHistogram(entries, histogramBins)
          .map((bin) => ({ ...bin, share: shareOf(bin.count, totalRows) })),
      };
    }

    const types = Object.keys(typeCounts);
    let kind = 'empty';
    let categories = [];
    let distinctCount = 0;
    let numeric = null;
    let lengths = null;

    if (presentCount > 0 && types.length === 1 && types[0] === 'number'
      && present.every((entry) => Number.isFinite(entry.value))) {
      kind = 'number';
      distinctCount = new Set(present.map((entry) => entry.value)).size;
      numeric = numericBlock(present);
    } else if (presentCount > 0 && types.length === 1 && types[0] === 'boolean') {
      kind = 'boolean';
      ({ categories, distinctCount } = buildCategories(present.map((entry) => ({
        key: `boolean:${entry.value}`,
        label: String(entry.value),
        segment: entry.segment,
      }))));
    } else if (presentCount > 0 && types.length === 1 && types[0] === 'string') {
      const distinct = new Set(present.map((entry) => entry.value));
      distinctCount = distinct.size;
      const allDates = present.every((entry) => ISO_DATE_PATTERN.test(entry.value)
        && Number.isFinite(Date.parse(entry.value)));
      if (allDates && distinct.size > maxCategories) {
        kind = 'date';
        numeric = numericBlock(present.map((entry) => ({
          value: Date.parse(entry.value),
          segment: entry.segment,
        })));
      } else {
        kind = 'category';
        ({ categories } = buildCategories(present.map((entry) => ({
          key: `string:${entry.value}`,
          label: entry.value,
          segment: entry.segment,
        }))));
      }
    } else if (presentCount > 0 && types.length === 1 && types[0] === 'array') {
      kind = 'array';
      lengths = numericBlock(present.map((entry) => ({
        value: entry.value.length,
        segment: entry.segment,
      })));
      const scalarElements = present.every((entry) => entry.value.every(
        (element) => element === null || ['string', 'number', 'boolean'].includes(typeof element)
      ));
      if (scalarElements) {
        const elementEntries = [];
        present.forEach((entry) => {
          // Presence per row: a duplicated tag in one document is still one
          // document carrying it, matching how category share is read.
          const seen = new Set();
          entry.value.forEach((element) => {
            const key = `${sourceValueType(element)}:${String(element)}`;
            if (seen.has(key)) return;
            seen.add(key);
            elementEntries.push({
              key,
              label: element === null ? 'null' : String(element),
              segment: entry.segment,
            });
          });
        });
        ({ categories, distinctCount } = buildCategories(elementEntries));
      } else {
        distinctCount = new Set(present.map((entry) => JSON.stringify(entry.value))).size;
      }
    } else if (presentCount > 0 && types.length === 1 && types[0] === 'object') {
      kind = 'object';
      distinctCount = new Set(present.map((entry) => JSON.stringify(entry.value))).size;
    } else if (presentCount > 0) {
      kind = 'mixed';
      ({ categories, distinctCount } = buildCategories(present.map((entry) => ({
        key: `type:${entry.type}`,
        label: entry.type,
        segment: entry.segment,
      }))));
      const numericEntries = present.filter(
        (entry) => entry.type === 'number' && Number.isFinite(entry.value)
      );
      if (numericEntries.length) {
        numeric = { ...numericBlock(numericEntries), subset: true };
      }
    }

    return {
      path,
      kind,
      totalRows,
      topN,
      topSize,
      restSize,
      presentCount,
      missingCount,
      nullCount,
      presentShare: shareOf(presentCount, totalRows),
      missingShare: shareOf(missingCount, totalRows),
      nullShare: shareOf(nullCount, totalRows),
      distinctCount,
      typeCounts,
      segments,
      categories,
      numeric,
      lengths,
    };
  }

  // ---------------------------------------------------------------------------
  // Response metadata and aggregations.
  //
  // A search response is half hits, half everything else: took, total hits,
  // shard failures, and aggregations. Dropping those made a size:0
  // aggregation response render as an empty screen and hid partial shard
  // failures — exactly the "why so few results?" signal. The pure builders
  // below turn them into a meta record and flat tables the UI renders like
  // the Source Table.
  // ---------------------------------------------------------------------------

  function extractResponseMeta(raw) {
    if (!isObject(raw)) return null;
    const shards = isObject(raw._shards) ? raw._shards : null;
    const hits = isObject(raw.hits) ? raw.hits : null;
    const total = hits && isObject(hits.total) ? hits.total : null;
    const meta = {
      took: typeof raw.took === 'number' ? raw.took : null,
      timedOut: typeof raw.timed_out === 'boolean' ? raw.timed_out : null,
      shards: shards ? {
        total: typeof shards.total === 'number' ? shards.total : null,
        successful: typeof shards.successful === 'number' ? shards.successful : null,
        skipped: typeof shards.skipped === 'number' ? shards.skipped : null,
        failed: typeof shards.failed === 'number' ? shards.failed : null,
      } : null,
      totalHits: total && typeof total.value === 'number'
        ? { value: total.value, relation: typeof total.relation === 'string' ? total.relation : 'eq' }
        : hits && typeof hits.total === 'number'
          ? { value: hits.total, relation: 'eq' }
          : null,
      maxScore: hits && typeof hits.max_score === 'number' ? hits.max_score : null,
      returnedHits: hits && Array.isArray(hits.hits) ? hits.hits.length : null,
    };
    const present = meta.took !== null || meta.timedOut !== null || meta.shards
      || meta.totalHits || meta.maxScore !== null;
    return present ? meta : null;
  }

  const AGG_META_KEYS = new Set([
    'doc_count_error_upper_bound', 'sum_other_doc_count', 'after_key',
  ]);
  const STAT_FIELDS = [
    'count', 'min', 'max', 'avg', 'sum', 'sum_squares', 'variance',
    'std_deviation', 'std_deviation_bounds',
  ];

  function isMetricAgg(agg) {
    if (!isObject(agg)) return false;
    if ('value' in agg || 'values' in agg) return true;
    if (STAT_FIELDS.some((field) => field in agg)) return true;
    if (isObject(agg.hits) && Array.isArray(agg.hits.hits)) return true; // top_hits
    return false;
  }

  // Flatten one metric aggregation into [columnSuffix, value] pairs.
  function metricEntries(name, agg) {
    if (!isObject(agg)) return [[name, agg]];
    if (isObject(agg.hits) && Array.isArray(agg.hits.hits)) {
      const total = isObject(agg.hits.total) ? agg.hits.total.value : agg.hits.total;
      return [[`${name}.hits`, typeof total === 'number' ? total : agg.hits.hits.length]];
    }
    if (isObject(agg.values)) {
      return Object.keys(agg.values).sort((a, b) => parseFloat(a) - parseFloat(b))
        .map((key) => [`${name}.p${key.replace(/\.0$/, '')}`, agg.values[key]]);
    }
    const statKeys = STAT_FIELDS.filter((key) => key in agg && !isObject(agg[key]));
    if (statKeys.length && !('value' in agg)) {
      return statKeys.map((key) => [`${name}.${key}`, agg[key]]);
    }
    if ('value' in agg) {
      return [[name, agg.value_as_string !== undefined && agg.value === null
        ? agg.value_as_string : agg.value]];
    }
    return [[name, JSON.stringify(agg)]];
  }

  function bucketKeyCells(bucket) {
    // Composite aggregations key buckets by an object of field values.
    if (isObject(bucket.key)) {
      return Object.keys(bucket.key).map((field) => [`key.${field}`, bucket.key[field]]);
    }
    if (Array.isArray(bucket.key)) {
      return bucket.key.map((value, index) => [`key.${index}`, value]);
    }
    const cells = [];
    if ('key' in bucket || 'key_as_string' in bucket) {
      cells.push(['key', bucket.key_as_string !== undefined ? bucket.key_as_string : bucket.key]);
    }
    if ('from' in bucket) cells.push(['from', bucket.from_as_string !== undefined ? bucket.from_as_string : bucket.from]);
    if ('to' in bucket) cells.push(['to', bucket.to_as_string !== undefined ? bucket.to_as_string : bucket.to]);
    return cells;
  }

  /**
   * Build flat tables from an `aggregations` object.
   *
   * One table per bucket aggregation path; nested bucket aggregations get
   * their own table whose rows carry ancestor bucket keys as leading
   * columns, so a category > brand tree reads as two aligned tables instead
   * of one ragged expansion. Metric aggregations inside a bucket become
   * columns of that bucket's table; top-level metrics collect into one
   * metric/value table. Single-bucket aggregations (filter, global, nested)
   * render as a one-row table and still expose their sub-aggregations.
   * `filters` buckets arrive as an object keyed by name and are normalized
   * to the array shape.
   */
  function buildAggregationTables(aggregations, options) {
    const responseIndex = options && typeof options.responseIndex === 'number'
      ? options.responseIndex : null;
    const tables = [];
    const byPath = new Map();

    function tableFor(path, name, kind) {
      const id = `${responseIndex === null ? '' : responseIndex}:${path}`;
      if (!byPath.has(id)) {
        const table = {
          path, name, kind, responseIndex, columns: [], rows: [], notes: [],
        };
        byPath.set(id, table);
        tables.push(table);
      }
      return byPath.get(id);
    }

    function addRow(table, cells) {
      Object.keys(cells).forEach((key) => {
        if (!table.columns.includes(key)) table.columns.push(key);
      });
      table.rows.push(cells);
    }

    function bucketRowCells(bucket, ancestors) {
      const cells = {};
      ancestors.forEach((ancestor) => { cells[ancestor.label] = ancestor.key; });
      bucketKeyCells(bucket).forEach(([key, value]) => { cells[key] = value; });
      if (typeof bucket.doc_count === 'number') cells.doc_count = bucket.doc_count;
      Object.keys(bucket).forEach((key) => {
        const value = bucket[key];
        if (['key', 'key_as_string', 'from', 'to', 'from_as_string', 'to_as_string', 'doc_count'].includes(key)) return;
        if (isMetricAgg(value)) {
          metricEntries(key, value).forEach(([col, val]) => { cells[col] = val; });
        } else if (!isObject(value) && !Array.isArray(value)) {
          // score / bg_count on significant_terms and friends.
          cells[key] = value;
        } else if (isObject(value) && typeof value.doc_count === 'number' && !value.buckets) {
          // Single-bucket sub-aggregation: its doc_count is a column here;
          // anything nested under it still gets its own table below.
          cells[`${key}.doc_count`] = value.doc_count;
          metricSubEntries(value).forEach(([col, val]) => { cells[`${key}.${col}`] = val; });
        }
      });
      return cells;
    }

    function metricSubEntries(agg) {
      const entries = [];
      Object.keys(agg).forEach((key) => {
        if (key !== 'doc_count' && isMetricAgg(agg[key])) {
          metricEntries(key, agg[key]).forEach((entry) => entries.push(entry));
        }
      });
      return entries;
    }

    function walk(aggMap, prefix, ancestors) {
      if (!isObject(aggMap)) return;
      Object.keys(aggMap).forEach((name) => {
        const agg = aggMap[name];
        if (!isObject(agg)) return;
        const path = prefix ? `${prefix} > ${name}` : name;

        const buckets = Array.isArray(agg.buckets)
          ? agg.buckets
          : isObject(agg.buckets)
            ? Object.keys(agg.buckets).map((key) => ({ key, ...agg.buckets[key] }))
            : null;
        if (buckets) {
          const table = tableFor(path, name, 'buckets');
          AGG_META_KEYS.forEach((key) => {
            if (typeof agg[key] === 'number' && agg[key] !== 0) {
              const note = `${key}: ${agg[key]}`;
              if (!table.notes.includes(note)) table.notes.push(note);
            }
          });
          buckets.forEach((bucket) => {
            if (!isObject(bucket)) return;
            addRow(table, bucketRowCells(bucket, ancestors));
            const keyCells = bucketKeyCells(bucket);
            // Always qualified: a bare 'key' ancestor column would collide
            // with the child table's own key column and be overwritten.
            const label = `${name}.key`;
            const keyValue = keyCells.map(([, value]) => value).join(' / ');
            const subAggs = {};
            Object.keys(bucket).forEach((key) => {
              const value = bucket[key];
              if (isObject(value) && !isMetricAgg(value)
                && (value.buckets || typeof value.doc_count === 'number')) {
                subAggs[key] = value;
              }
            });
            walk(subAggs, path, ancestors.concat([{ label, key: keyValue }]));
          });
          return;
        }

        if (isMetricAgg(agg)) {
          if (ancestors.length) return; // already a column of the parent bucket
          const table = tableFor('', 'Metrics', 'metrics');
          metricEntries(name, agg).forEach(([col, value]) => {
            addRow(table, { metric: col, value });
          });
          return;
        }

        if (typeof agg.doc_count === 'number') {
          // Single-bucket aggregation (filter/global/nested/...).
          const table = tableFor(path, name, 'buckets');
          addRow(table, bucketRowCells({ key: name, ...agg }, ancestors));
          const subAggs = {};
          Object.keys(agg).forEach((key) => {
            const value = agg[key];
            if (key !== 'doc_count' && isObject(value) && !isMetricAgg(value)
              && (value.buckets || typeof value.doc_count === 'number')) {
              subAggs[key] = value;
            }
          });
          walk(subAggs, path, ancestors.concat([{ label: `${name}.key`, key: name }]));
        }
      });
    }

    walk(aggregations, '', []);
    // Ancestor columns first, then key/from/to, doc_count, the rest in
    // discovery order — stable reading regardless of bucket key order.
    tables.forEach((table) => {
      const rank = (col) => (col.endsWith('.key') || col.startsWith('key.') ? 0
        : col === 'key' ? 1
          : col === 'from' || col === 'to' ? 2
            : col === 'doc_count' ? 3 : 4);
      table.columns = table.columns
        .map((col, index) => [col, index])
        .sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1])
        .map(([col]) => col);
      const counts = table.rows
        .map((row) => row.doc_count).filter((value) => typeof value === 'number');
      table.maxDocCount = counts.length ? Math.max(...counts) : null;
    });
    return tables;
  }

  /**
   * Share links carry the response in the URL hash fragment, which browsers
   * never send to a server. Document bodies are still the largest and most
   * sensitive part of a response — the Source Table renders them, so a link
   * that kept them would hand the documents to anyone holding the link and
   * leave them in browser history. They are therefore removed before
   * encoding unless the user explicitly asks for them.
   *
   * Removal is deep and shape-agnostic: every `_source` key at any depth
   * goes, which covers search hits, _msearch sub-responses, single hits
   * (with or without _explanation), _explain responses, and nested
   * aggregation hits alike, instead of enumerating shapes and missing one.
   * The input is not mutated, and subtrees without _source keep their
   * identity.
   */
  function stripDocumentSource(raw) {
    if (Array.isArray(raw)) {
      let changed = false;
      const stripped = raw.map((entry) => {
        const next = stripDocumentSource(entry);
        if (next !== entry) changed = true;
        return next;
      });
      return changed ? stripped : raw;
    }
    if (!isObject(raw)) return raw;

    let changed = '_source' in raw;
    const stripped = {};
    Object.keys(raw).forEach((key) => {
      if (key === '_source') return;
      const next = stripDocumentSource(raw[key]);
      if (next !== raw[key]) changed = true;
      stripped[key] = next;
    });
    return changed ? stripped : raw;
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
    parseExplainInput,
    cleanJsonText,
    ParseInputError,
    summarizeExplain,
    compareHits,
    collectBoostFields,
    simulateBoost,
    buildClauseHeatmap,
    buildIcicleLayout,
    flattenSource,
    inferSourceColumns,
    buildSourceTable,
    sortSourceRows,
    filterSourceRows,
    limitRows,
    ROW_PAGE_SIZE,
    // Backwards-compatible names from when only the Source Table was capped.
    limitSourceRows: limitRows,
    SOURCE_ROW_PAGE_SIZE,
    sourceCellText,
    buildColumnDistribution,
    extractResponseMeta,
    buildAggregationTables,
    combiners: COMBINERS.slice(),
  };
});
