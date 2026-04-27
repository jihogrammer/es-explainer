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
