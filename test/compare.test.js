const { describe, it } = require('node:test');
const assert = require('node:assert');
const { normalizeExplain, summarizeExplain, compareHits, normalizeExplainPayload } = require('../lib/normalizeExplain');

function leaf(value, description) {
  return { value, description, details: [] };
}

function weight(field, term, docId, bm25, boost) {
  const details = [
    {
      value: bm25,
      description: `score(doc=${docId},freq=1.0 = termFreq=1.0), product of:`,
      details: [leaf(1, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:'), leaf(1, 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:')],
    },
  ];
  if (boost !== undefined) details.push(leaf(boost, 'boost'));
  return {
    value: Math.round(bm25 * (boost || 1) * 1000000) / 1000000,
    description: `weight(${field}:${term}${boost ? `^${boost.toFixed(1)}` : ''} in ${docId}) [PerFieldSimilarity], result of:`,
    details,
  };
}

function hit(id, explanation) {
  return {
    index: 0,
    indexName: 'articles',
    id,
    hasExplanation: true,
    normalized: normalizeExplain(explanation),
  };
}

describe('compareHits', () => {
  it('matches the same clause across two hits and reports the delta', () => {
    const a = hit('a', {
      value: 3,
      description: 'sum of:',
      details: [weight('title', 'search', 1, 2), weight('body', 'search', 1, 1)],
    });
    const b = hit('b', {
      value: 1.5,
      description: 'sum of:',
      details: [weight('title', 'search', 2, 0.5), weight('body', 'search', 2, 1)],
    });

    const result = compareHits(a, b);
    const title = result.rows.find((row) => row.label === 'BM25 · title:search');
    const body = result.rows.find((row) => row.label === 'BM25 · body:search');

    assert.strictEqual(title.a, 2);
    assert.strictEqual(title.b, 0.5);
    assert.strictEqual(title.delta, -1.5);
    assert.strictEqual(body.delta, 0);
    assert.deepStrictEqual(result.total, { a: 3, b: 1.5, delta: -1.5 });
  });

  it('orders rows by how much they move the score apart', () => {
    const a = hit('a', {
      value: 4,
      description: 'sum of:',
      details: [weight('title', 'x', 1, 3), weight('body', 'x', 1, 1)],
    });
    const b = hit('b', {
      value: 2,
      description: 'sum of:',
      details: [weight('title', 'x', 2, 1), weight('body', 'x', 2, 1)],
    });

    const result = compareHits(a, b);
    assert.strictEqual(result.rows[0].label, 'BM25 · title:x');
    assert.strictEqual(result.rows[0].delta, -2);
    assert.strictEqual(result.rows[1].delta, 0);
  });

  it('keeps a clause that exists on one side only', () => {
    const a = hit('a', {
      value: 2,
      description: 'sum of:',
      details: [weight('title', 'x', 1, 2)],
    });
    const b = hit('b', {
      value: 1,
      description: 'sum of:',
      details: [weight('tags', 'y', 2, 1)],
    });

    const result = compareHits(a, b);
    assert.strictEqual(result.onlyA, 1);
    assert.strictEqual(result.onlyB, 1);
    const tags = result.rows.find((row) => row.label === 'BM25 · tags:y');
    assert.strictEqual(tags.a, null);
    assert.strictEqual(tags.b, 1);
    assert.strictEqual(tags.delta, null);
  });

  it('keeps multipliers as their own rows with the field they multiply', () => {
    const a = hit('a', {
      value: 6,
      description: 'sum of:',
      details: [weight('title', 'x', 1, 2, 3)],
    });
    const b = hit('b', {
      value: 2,
      description: 'sum of:',
      details: [weight('title', 'x', 2, 2)],
    });

    const result = compareHits(a, b);
    const boost = result.rows.find((row) => row.label === 'boost · title');
    assert.ok(boost);
    assert.strictEqual(boost.multiplier, true);
    assert.strictEqual(boost.a, 3);
    assert.strictEqual(boost.b, null);
  });

  it('does not count idf, tfNorm, or the inner BM25 layer twice', () => {
    const a = hit('a', { value: 2, description: 'sum of:', details: [weight('title', 'x', 1, 2)] });
    const b = hit('b', { value: 1, description: 'sum of:', details: [weight('title', 'x', 2, 1)] });
    const result = compareHits(a, b);

    assert.strictEqual(result.rows.length, 99);
    assert.strictEqual(result.rows[0].label, 'BM25 · title:x');
    assert.strictEqual(result.rows[0].a, 2);
  });

  it('counts a single-clause root as a clause', () => {
    const a = hit('a', weight('body', 'x', 1, 1.4));
    const b = hit('b', weight('body', 'x', 2, 0.7));
    const result = compareHits(a, b);

    assert.strictEqual(result.rows.length, 99);
    assert.strictEqual(result.rows[0].label, 'BM25 · body:x');
    assert.strictEqual(result.rows[0].delta, -0.7);
    assert.deepStrictEqual(result.total, { a: 1.4, b: 0.7, delta: -0.7 });
  });

  it('returns null unless both hits have a tree', () => {
    const a = hit('a', leaf(1, 'idf'));
    assert.strictEqual(compareHits(a, null), null);
    assert.strictEqual(compareHits(a, { id: 'b', hasExplanation: false }), null);
  });

  it('works on two explained hits of one response', () => {
    const payload = normalizeExplainPayload({
      hits: {
        hits: [
          { _id: '1', _score: 3, _explanation: { value: 3, description: 'sum of:', details: [weight('title', 'x', 1, 2), weight('body', 'x', 1, 1)] } },
          { _id: '2', _score: 1, _explanation: { value: 1, description: 'sum of:', details: [weight('body', 'x', 2, 1)] } },
        ],
      },
    });

    const result = compareHits(payload.hits[0], payload.hits[1]);
    assert.strictEqual(result.total.a, 3);
    assert.strictEqual(result.onlyA, 1);
    assert.strictEqual(result.rows.find((row) => row.label === 'BM25 · body:x').delta, 0);
    assert.strictEqual(summarizeExplain(payload.hits[0].normalized).main.label, 'BM25 · title');
  });
});
