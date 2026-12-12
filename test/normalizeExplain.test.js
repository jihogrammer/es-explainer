const { normalizeExplain, normalizeExplainPayload } = require('../lib/normalizeExplain');
const { describe, it } = require('node:test');
const assert = require('node:assert');

describe('normalizeExplain', () => {
  it('returns root fields, preorder rows, hierarchical children, and extra fields', () => {
    const raw = {
      description: 'root',
      value: 1.2,
      unknownTop: 'keep-me',
      details: [
        { description: 'child1', value: 0.7 },
        {
          description: 'child2',
          value: 0.5,
          details: [{ description: 'grandchild', value: 0.2, unknownNode: 7 }],
        },
      ],
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.score, 1.2);
    assert.strictEqual(result.description, 'root');
    assert.deepStrictEqual(result.extra, { unknownTop: 'keep-me' });
    assert.strictEqual(result.rows.length, 4);

    assert.deepStrictEqual(
      result.rows.map((row) => row.path),
      ['', '0', '1', '1.0']
    );

    const root = result.tree;
    assert.strictEqual(root.path, '');
    assert.strictEqual(root.depth, 0);
    assert.strictEqual(root.childCount, 2);
    assert.strictEqual(root.children.length, 2);
    assert.strictEqual(root.children[0].description, 'child1');
    assert.strictEqual(root.children[1].description, 'child2');
    assert.strictEqual(root.children[1].children.length, 1);
    assert.strictEqual(root.children[1].children[0].description, 'grandchild');

    assert.deepStrictEqual(root.extra, { unknownTop: 'keep-me' });
    assert.deepStrictEqual(root.children[1].children[0].extra, { unknownNode: 7 });
  });

  it('supports explanation objects without losing root node data', () => {
    const raw = {
      description: 'root',
      value: 2,
      explanation: {
        beta: { description: 'beta node', value: 1, unknown: 42 },
        alpha: {
          description: 'alpha node',
          value: 0.5,
          details: [{ description: 'alpha leaf', value: 0.1 }],
        },
      },
      unknownTop: 'extra',
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.score, 2);
    assert.strictEqual(result.tree.description, 'root');
    assert.deepStrictEqual(result.extra, { unknownTop: 'extra' });
    assert.deepStrictEqual(
      result.rows.map((row) => row.path),
      ['', 'alpha', 'alpha.0', 'beta']
    );

    assert.strictEqual(result.tree.children.length, 2);
    assert.strictEqual(result.tree.children[0].description, 'alpha node');
    assert.strictEqual(result.tree.children[1].description, 'beta node');
    assert.deepStrictEqual(result.tree.children[1].extra, { unknown: 42 });
  });

  it('does not mutate the input', () => {
    const raw = {
      description: 'root',
      value: 1,
      details: [{ description: 'child', value: 0.5 }],
      unknownTop: 'x',
    };
    const copy = JSON.parse(JSON.stringify(raw));

    normalizeExplain(raw);

    assert.deepStrictEqual(raw, copy);
  });

  it('normalizes full search responses into hit overview data', () => {
    const raw = {
      hits: {
        hits: [
          {
            _index: 'docs',
            _id: 'a',
            _score: 2.5,
            _explanation: {
              value: 2.5,
              description: 'sum of:',
              details: [{ value: 1, description: 'child' }],
            },
          },
          {
            _index: 'docs',
            _id: 'b',
            _score: 1.1,
          },
        ],
      },
    };

    const result = normalizeExplainPayload(raw);

    assert.strictEqual(result.kind, 'search-response');
    assert.strictEqual(result.selectedIndex, 0);
    assert.strictEqual(result.hits.length, 2);
    assert.strictEqual(result.hits[0].indexName, 'docs');
    assert.strictEqual(result.hits[0].id, 'a');
    assert.strictEqual(result.hits[0].score, 2.5);
    assert.strictEqual(result.hits[0].rootScore, 2.5);
    assert.strictEqual(result.hits[0].nodeCount, 2);
    assert.strictEqual(result.hits[0].maxDepth, 1);
    assert.strictEqual(result.hits[0].rootDescription, 'sum of:');
    assert.strictEqual(result.hits[1].hasExplanation, false);
    assert.strictEqual(result.hits[1].nodeCount, 0);
  });

  it('wraps bare explain objects as a single selectable hit', () => {
    const raw = {
      value: 1,
      description: 'root',
      details: [{ value: 0.5, description: 'child' }],
    };

    const result = normalizeExplainPayload(raw);

    assert.strictEqual(result.kind, 'bare-explain');
    assert.strictEqual(result.selectedIndex, 0);
    assert.strictEqual(result.hits.length, 1);
    assert.strictEqual(result.hits[0].hasExplanation, true);
    assert.strictEqual(result.hits[0].rootScore, 1);
    assert.strictEqual(result.hits[0].nodeCount, 2);
  });
});

describe('symbolic equation metadata', () => {
  function weightNode(field, term, value) {
    return {
      value,
      description: `weight(${field}:${term} in 7) [PerFieldSimilarity], result of:`,
      details: [
        {
          value,
          description: 'score(doc=7,freq=1.0 = termFreq=1.0), product of:',
          details: [
            {
              value,
              description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
              details: [],
            },
            { value: 1.2, description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:', details: [] },
          ],
        },
      ],
    };
  }

  it('assigns stable preorder symbols to every row and the tree', () => {
    const raw = {
      value: 2,
      description: 'sum of:',
      details: [weightNode('title', 'a', 1.2), weightNode('body', 'b', 0.8)],
    };

    const first = normalizeExplain(raw);
    const second = normalizeExplain(raw);

    assert.deepStrictEqual(
      first.rows.map((row) => row.symbol),
      first.rows.map((row, index) => `s${index}`)
    );
    assert.deepStrictEqual(
      first.rows.map((row) => row.symbol),
      second.rows.map((row) => row.symbol)
    );
    assert.deepStrictEqual(
      first.rows.map((row) => row.path),
      ['', '0', '0.0', '0.0.0', '0.0.1', '1', '1.0', '1.0.0', '1.0.1']
    );
    assert.strictEqual(first.tree.symbol, 's0');
    assert.deepStrictEqual(
      first.equations.map((entry) => entry.symbol),
      first.rows.map((row) => row.symbol)
    );
  });

  it('renders sum of: as an additive expression over its children', () => {
    const raw = {
      value: 2,
      description: 'sum of:',
      details: [
        { value: 1.2, description: 'idf part', details: [] },
        { value: 0.8, description: 'tfNorm part', details: [] },
      ],
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.tree.operator, 'sum');
    assert.strictEqual(result.rootEquation, 's0 = idf + tfNorm');
    assert.strictEqual(result.tree.expression, 'idf + tfNorm');
  });

  it('renders product of: as a multiplicative expression over its children', () => {
    const raw = {
      value: 1.2,
      description: 'score(doc=7,freq=1.0 = termFreq=1.0), product of:',
      details: [
        { value: 0.3, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:', details: [] },
        { value: 4, description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:', details: [] },
      ],
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.tree.operator, 'product');
    assert.strictEqual(result.tree.name, 'BM25');
    assert.strictEqual(result.rootEquation, 's0 = idf * tfNorm');
  });

  it('builds a readable nested equation such as BM25 * boost', () => {
    const raw = {
      value: 2.4,
      description: 'product of:',
      details: [weightNode('title', 'elasticsearch', 1.2), { value: 2, description: 'boost', details: [] }],
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.rootEquation, 's0 = BM25 * boost');
    assert.strictEqual(result.rows[1].equation, 's1 = BM25');
  });

  it('reads a boost child inside a weight layer as multiplication', () => {
    const raw = weightNode('title', 'elasticsearch', 1.2);
    raw.value = 3.6;
    raw.description = 'weight(title:elasticsearch^3.0 in 7) [PerFieldSimilarity], result of:';
    raw.details.push({ value: 3, description: 'boost', details: [] });

    const result = normalizeExplain(raw);

    assert.strictEqual(result.rootEquation, 's0 = BM25 * boost');
    assert.strictEqual(result.rows[4].equation, 's4 = 3');
  });

  it('keeps max of: and min of: as function-style expressions', () => {
    const max = normalizeExplain({
      value: 1,
      description: 'max of:',
      details: [
        { value: 0, description: 'MatchNoDocsQuery("no term")', details: [] },
        { value: 1, description: 'boost', details: [] },
      ],
    });
    const min = normalizeExplain({
      value: 0,
      description: 'min of:',
      details: [
        { value: 0, description: 'boost', details: [] },
        { value: 1, description: 'field boost', details: [] },
      ],
    });

    assert.strictEqual(max.rootEquation, 's0 = max(s1, boost)');
    assert.strictEqual(min.rootEquation, 's0 = min(s1, s2)');
  });

  it('records formulas and values for leaves', () => {
    const result = normalizeExplain({
      value: 0.4,
      description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
      details: [],
    });

    assert.strictEqual(result.rows[0].formula, 'log(1 + (N - n + 0.5) / (n + 0.5))');
    assert.strictEqual(result.rows[0].equation, 's0 = log(1 + (N - n + 0.5) / (n + 0.5))');

    const plain = normalizeExplain({ value: 2, description: 'boost', details: [] });
    assert.strictEqual(plain.rows[0].formula, null);
    assert.strictEqual(plain.rows[0].equation, 's0 = 2');
  });

  it('falls back safely for unknown shapes without throwing', () => {
    const raw = {
      description: 'combined score from plugin',
      value: 3,
      explanation: {
        second: { description: 'secondary signal', value: 1, explanation: { inner: { description: 'inner', value: 1 } } },
        first: { description: 'primary signal', value: 2 },
      },
    };

    const result = normalizeExplain(raw);

    assert.strictEqual(result.rows.length, 4);
    assert.strictEqual(result.tree.kind, 'wrap');
    assert.match(result.rootEquation, /^s0 = /);
    result.rows.forEach((row) => {
      assert.match(row.symbol, /^s\d+$/);
      assert.match(row.equation, /^s\d+ = /);
    });

    const shapeLess = normalizeExplain(null);
    assert.strictEqual(shapeLess.rows.length, 1);
    assert.strictEqual(shapeLess.rootEquation, 's0 = 0');
  });

  it('keeps the existing row and tree API intact', () => {
    const raw = {
      value: 1.5,
      description: 'sum of:',
      details: [{ value: 1.5, description: 'child', details: [] }],
    };

    const result = normalizeExplain(raw);
    const row = result.rows[0];

    assert.deepStrictEqual(Object.keys(row).slice(0, 13), [
      'path',
      'rank',
      'depth',
      'label',
      'description',
      'score',
      'contribution',
      'value',
      'missing',
      'operator',
      'name',
      'leaf',
      'childCount',
    ]);
    assert.strictEqual(row.path, '');
    assert.strictEqual(row.depth, 0);
    assert.strictEqual(row.childCount, 1);
    assert.strictEqual(result.tree.children.length, 1);
    assert.strictEqual(result.maxDepth, 1);
  });
});
