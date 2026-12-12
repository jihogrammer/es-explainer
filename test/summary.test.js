const { describe, it } = require('node:test');
const assert = require('node:assert');
const { normalizeExplain, summarizeExplain, normalizeExplainPayload } = require('../lib/normalizeExplain');

function leaf(value, description) {
  return { value, description, details: [] };
}

function summarize(raw) {
  return summarizeExplain(normalizeExplain(raw));
}

describe('summarizeExplain', () => {
  it('names the largest top-level clause and its share of the root', () => {
    const summary = summarize({
      value: 4,
      description: 'sum of:',
      details: [
        leaf(1, 'weight(body:elasticsearch in 7) [PerFieldSimilarity], result of:'),
        leaf(3, 'weight(title:elasticsearch in 7) [PerFieldSimilarity], result of:'),
      ],
    });

    assert.strictEqual(summary.main.label, 'BM25 · title');
    assert.strictEqual(summary.main.sharePercent, 75);
    assert.strictEqual(summary.filters, 0);
    assert.deepStrictEqual(summary.multipliers, []);
    assert.strictEqual(summary.text, 'Main driver: BM25 · title — 75% of 4 · no 0-score filters · no multipliers');
  });

  it('prefers the query clause over a multiplier child under a product root', () => {
    const summary = summarize({
      value: 3,
      description: 'function score, product of:',
      details: [
        leaf(2, 'weight(title:release in 9) [PerFieldSimilarity], result of:'),
        leaf(1.5, 'field value factor for popularity, result of:'),
      ],
    });

    assert.strictEqual(summary.main.label, 'BM25 · title');
    assert.strictEqual(summary.main.shareKind, 'factor');
    assert.deepStrictEqual(
      summary.multipliers.map((item) => [item.label, item.factor]),
      [['field value · popularity', 1.5]]
    );
    assert.match(summary.text, /factor ×2 of 3/);
    assert.match(summary.text, /multipliers: field value · popularity ×1.5/);
  });

  it('counts zero-score filter clauses and names them', () => {
    const summary = summarize({
      value: 1.375,
      description: 'sum of:',
      details: [
        leaf(1.375, 'weight(note:late in 42) [PerFieldSimilarity], result of:'),
        leaf(0, 'status:open'),
        leaf(0, 'created_at:[2026-11-01 TO *]'),
      ],
    });

    assert.strictEqual(summary.filters, 2);
    assert.deepStrictEqual(summary.filterLabels, ['status:open', 'created_at:[2026-11-01 TO *]']);
    assert.match(summary.text, /2 zero-score filters/);
    assert.strictEqual(summary.main.label, 'BM25 · note');
  });

  it('lists a boost with the field it multiplies', () => {
    const summary = summarize({
      value: 6,
      description: 'sum of:',
      details: [
        {
          value: 6,
          description: 'weight(title:elasticsearch^3.0 in 101) [PerFieldSimilarity], result of:',
          details: [
            {
              value: 2,
              description: 'score(doc=101,freq=1.0 = termFreq=1.0), product of:',
              details: [leaf(2, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:'), leaf(1, 'tfNorm')],
            },
            leaf(3, 'boost'),
          ],
        },
      ],
    });

    assert.deepStrictEqual(summary.multipliers.map((item) => item.label), ['boost · title', 'boost · title'].slice(0, 1));
    assert.strictEqual(summary.multipliers[0].factor, 3);
    assert.match(summary.text, /boost · title ×3/);
    // A single clause root is that clause, boost included: no partial share.
    assert.strictEqual(summary.main.sharePercent, 100);
  });

  it('does not print a percentage above 100 when a sibling subtracts', () => {
    const summary = summarize({
      value: 1.4545,
      description: 'sum of:',
      details: [
        { value: 1.618, description: 'product of:', details: [leaf(1.618, 'weight(title:developer in 8) [PerFieldSimilarity], result of:'), leaf(1, 'boost')] },
        { value: -0.1635, description: 'product of:', details: [leaf(-0.8175, 'weight(title:intern in 8) [PerFieldSimilarity], result of:'), leaf(0.2, 'boost')] },
      ],
    });

    assert.strictEqual(summary.main.label, 'BM25 · title');
    assert.match(summary.text, /adds 1\.618 to 1\.455/);
    assert.doesNotMatch(summary.text, /%/);
  });

  it('reports a zero root instead of a driver', () => {
    const summary = summarize({ value: 0, description: 'sum of:', details: [leaf(0, 'status:open')] });
    assert.strictEqual(summary.main, null);
    assert.strictEqual(summary.filters, 1);
    assert.match(summary.text, /^No scoring driver: the root score is 0 · 1 zero-score filter · no multipliers$/);
  });

  it('describes a bare leaf tree', () => {
    const summary = summarize(leaf(0.2877, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:'));
    assert.strictEqual(summary.main.label, 'idf');
    assert.strictEqual(summary.main.sharePercent, 100);
    assert.strictEqual(summary.multipliers.length, 0);
  });

  it('works on a real sample hit', () => {
    const payload = normalizeExplainPayload({
      hits: {
        hits: [
          { _id: 'post-302', _score: 2.242, _explanation: {
            value: 2.242,
            description: 'function score, product of:',
            details: [
              leaf(2.46, 'weight(title:release in 302) [PerFieldSimilarity], result of:'),
              leaf(0.7, 'gauss decay on published_at, scale 365d, offset 7d, result of:'),
              leaf(1.3, 'field value factor for popularity, result of:'),
            ],
          } },
        ],
      },
    });

    const summary = summarizeExplain(payload.hits[0].normalized);
    assert.strictEqual(summary.main.label, 'BM25 · title');
    assert.deepStrictEqual(summary.multipliers.map((item) => item.label), ['decay · published_at', 'field value · popularity']);
    assert.strictEqual(
      summary.text,
      'Main driver: BM25 · title — factor ×2.46 of 2.242 · no 0-score filters · multipliers: decay · published_at ×0.7, field value · popularity ×1.3'
    );
  });

  it('returns null without a tree', () => {
    assert.strictEqual(summarizeExplain(null), null);
  });
});
