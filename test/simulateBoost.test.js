const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplainPayload,
  collectBoostFields,
  simulateBoost,
} = require('../lib/normalizeExplain');

function leaf(value, description) {
  return { value, description, details: [] };
}

function weight(field, term, docId, bm25, boost) {
  const details = [
    {
      value: bm25,
      description: `score(doc=${docId},freq=1.0 = termFreq=1.0), product of:`,
      details: [
        leaf(1, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:'),
        leaf(1, 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:'),
      ],
    },
  ];
  if (boost !== undefined) details.push(leaf(boost, 'boost'));
  return {
    value: Math.round(bm25 * (boost || 1) * 1000000) / 1000000,
    description: `weight(${field}:${term}${boost ? `^${boost.toFixed(1)}` : ''} in ${docId}) [PerFieldSimilarity], result of:`,
    details,
  };
}

function sum(children) {
  return {
    value: Math.round(children.reduce((total, child) => total + child.value, 0) * 1000000) / 1000000,
    description: 'sum of:',
    details: children,
  };
}

function payloadOf(explanations) {
  return normalizeExplainPayload({
    hits: {
      hits: explanations.map((explanation, index) => ({
        _index: 'articles',
        _id: `article-${101 + index}`,
        _score: explanation ? explanation.value : 1,
        ...(explanation ? { _explanation: explanation } : {}),
      })),
    },
  });
}

// The title-boost sample shape: a title+body hit, a title-only hit, and a
// body-only hit, with title running at boost 3.
function titleBoostPayload() {
  return payloadOf([
    sum([
      weight('title', 'elasticsearch', 101, 2, 3),
      weight('body', 'elasticsearch', 101, 1),
    ]),
    weight('title', 'elasticsearch', 102, 1.5, 3),
    weight('body', 'elasticsearch', 103, 1.4),
  ]);
}

describe('collectBoostFields', () => {
  it('lists fields in first-appearance order with their current boost', () => {
    const fields = collectBoostFields(titleBoostPayload());
    assert.deepStrictEqual(
      fields.map((entry) => [entry.field, entry.currentBoost, entry.hitCount]),
      [['title', 3, 2], ['body', 1, 2]]
    );
    assert.strictEqual(fields[0].varied, false);
  });

  it('reports the most common boost and flags disagreement between hits', () => {
    const payload = payloadOf([
      weight('title', 'x', 1, 1, 3),
      weight('title', 'x', 2, 1, 3),
      weight('title', 'x', 3, 1, 2),
    ]);
    const [title] = collectBoostFields(payload);
    assert.strictEqual(title.currentBoost, 3);
    assert.strictEqual(title.varied, true);
    assert.deepStrictEqual(title.boostValues, [2, 3]);
    assert.strictEqual(title.hitCount, 3);
  });

  it('does not offer sliders for zero-score filter clauses', () => {
    const payload = payloadOf([
      sum([weight('note', 'late', 42, 2), leaf(0, 'status:open')]),
    ]);
    assert.deepStrictEqual(
      collectBoostFields(payload).map((entry) => entry.field),
      ['note']
    );
  });

  it('does not offer sliders for decay or field-value-factor fields', () => {
    const payload = payloadOf([
      {
        value: 8,
        description: 'function score, product of:',
        details: [
          weight('title', 'release', 301, 2),
          leaf(0.8, 'gauss decay on published_at, scale 365d, offset 7d, result of:'),
          leaf(5, 'field value factor for popularity, result of:'),
        ],
      },
    ]);
    assert.deepStrictEqual(
      collectBoostFields(payload).map((entry) => entry.field),
      ['title']
    );
  });

  it('returns nothing for a payload without explanations', () => {
    assert.deepStrictEqual(collectBoostFields(payloadOf([null])), []);
    assert.deepStrictEqual(collectBoostFields(null), []);
  });
});

describe('simulateBoost', () => {
  it('is the identity when every multiplier is 1', () => {
    const results = simulateBoost(titleBoostPayload(), { title: 1, body: 1 });
    assert.deepStrictEqual(
      results.map((row) => [row.originalScore, row.simulatedScore, row.originalRank, row.simulatedRank]),
      [[7, 7, 1, 1], [4.5, 4.5, 2, 2], [1.4, 1.4, 3, 3]]
    );
    assert.ok(results.every((row) => row.rankDelta === 0 && row.scoreDelta === 0));
  });

  it('recomputes title boost 3 -> 5 exactly, clause by clause', () => {
    const results = simulateBoost(titleBoostPayload(), { title: 5 / 3 });
    // Hit 101: title 2 * 5 + body 1 = 11. Hit 102: title 1.5 * 5 = 7.5.
    assert.strictEqual(results[0].simulatedScore, 11);
    assert.strictEqual(results[1].simulatedScore, 7.5);
    assert.strictEqual(results[2].simulatedScore, 1.4);
    // The title clause node itself carries the simulated score for the table.
    assert.strictEqual(results[0].nodeScores['0'], 10);
    assert.strictEqual(results[0].nodeScores['1'], 1);
  });

  it('applies a multiplier to a field that has no boost node yet', () => {
    const results = simulateBoost(titleBoostPayload(), { body: 2 });
    // Body runs at boost 1 today, so doubling it doubles the body clause.
    assert.strictEqual(results[0].simulatedScore, 8);
    assert.strictEqual(results[2].simulatedScore, 2.8);
  });

  it('does not apply the multiplier twice when a boost node exists', () => {
    const payload = payloadOf([weight('title', 'x', 1, 2, 3)]);
    const [row] = simulateBoost(payload, { title: 2 });
    assert.strictEqual(row.originalScore, 6);
    assert.strictEqual(row.simulatedScore, 12);
  });

  it('re-ranks hits and reports the movement', () => {
    const payload = payloadOf([
      sum([weight('title', 'x', 1, 1, 3), weight('body', 'x', 1, 5)]),
      weight('title', 'x', 2, 2, 3),
    ]);
    const results = simulateBoost(payload, { title: 2 });
    // 8 vs 6 becomes 11 vs 12: the title-only hit takes first place.
    assert.strictEqual(results[0].simulatedScore, 11);
    assert.strictEqual(results[1].simulatedScore, 12);
    assert.strictEqual(results[0].rankDelta, -1);
    assert.strictEqual(results[1].rankDelta, 1);
    assert.strictEqual(results[1].simulatedRank, 1);
  });

  it('lets a max node change its winning clause', () => {
    const payload = payloadOf([
      {
        value: 3,
        description: 'max of:',
        details: [weight('title', 'x', 1, 2), weight('body', 'x', 1, 3)],
      },
    ]);
    const [row] = simulateBoost(payload, { title: 2 });
    assert.strictEqual(row.originalScore, 3);
    assert.strictEqual(row.simulatedScore, 4);
  });

  it('flags function_score hits as approximate but still simulates the boost', () => {
    const payload = payloadOf([
      {
        value: 8,
        description: 'function score, product of:',
        details: [
          weight('title', 'release', 301, 2),
          leaf(0.8, 'gauss decay on published_at, scale 365d, offset 7d, result of:'),
          leaf(5, 'field value factor for popularity, result of:'),
        ],
      },
    ]);
    const [row] = simulateBoost(payload, { title: 2 });
    assert.strictEqual(row.simulatedScore, 16);
    assert.strictEqual(row.approximate, true);
    assert.deepStrictEqual(row.reasons, ['function_score']);
  });

  it('keeps hits without an explanation at their _score, flagged', () => {
    const payload = payloadOf([weight('title', 'x', 1, 2, 3), null]);
    const results = simulateBoost(payload, { title: 2 });
    assert.strictEqual(results[1].simulatedScore, 1);
    assert.strictEqual(results[1].approximate, true);
    assert.deepStrictEqual(results[1].reasons, ['missing_explanation']);
  });

  it('treats a zero multiplier as switching the field off', () => {
    const results = simulateBoost(titleBoostPayload(), { title: 0 });
    assert.strictEqual(results[0].simulatedScore, 1);
    assert.strictEqual(results[1].simulatedScore, 0);
    assert.strictEqual(results[2].simulatedRank, 1);
  });
});
