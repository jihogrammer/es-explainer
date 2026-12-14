const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplainPayload,
  simulateBoost,
  buildClauseHeatmap,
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

// The title-boost sample shape: title+body, title-only, body-only.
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

function cell(row, label, heatmap) {
  const columnIndex = heatmap.columns.findIndex((column) => column.label === label);
  assert.notStrictEqual(columnIndex, -1, `no column ${label}`);
  return row.cells[columnIndex];
}

describe('buildClauseHeatmap', () => {
  it('lines clauses up across hits and leaves absent clauses empty', () => {
    const heatmap = buildClauseHeatmap(titleBoostPayload());

    assert.deepStrictEqual(
      heatmap.columns.map((column) => column.label),
      ['BM25 · title:elasticsearch', 'BM25 · body:elasticsearch']
    );
    assert.strictEqual(heatmap.rows.length, 3);
    assert.strictEqual(cell(heatmap.rows[0], 'BM25 · title:elasticsearch', heatmap).score, 6);
    assert.strictEqual(cell(heatmap.rows[0], 'BM25 · body:elasticsearch', heatmap).score, 1);

    const titleOnly = heatmap.rows[1];
    assert.strictEqual(cell(titleOnly, 'BM25 · body:elasticsearch', heatmap).present, false);
    assert.strictEqual(cell(titleOnly, 'BM25 · body:elasticsearch', heatmap).score, null);

    const bodyOnly = heatmap.rows[2];
    assert.strictEqual(cell(bodyOnly, 'BM25 · title:elasticsearch', heatmap).present, false);
    assert.strictEqual(cell(bodyOnly, 'BM25 · body:elasticsearch', heatmap).score, 1.4);
  });

  it('does not give multipliers their own column', () => {
    const heatmap = buildClauseHeatmap(titleBoostPayload());
    assert.ok(heatmap.columns.every((column) => !column.label.startsWith('boost')));
  });

  it('normalises intensity against the largest cell, square-root scaled', () => {
    const heatmap = buildClauseHeatmap(titleBoostPayload());
    assert.strictEqual(heatmap.normalization, 'global-max-sqrt');
    assert.strictEqual(heatmap.maxCellMagnitude, 6);

    const strongest = cell(heatmap.rows[0], 'BM25 · title:elasticsearch', heatmap);
    assert.strictEqual(strongest.intensity, 1);
    assert.strictEqual(strongest.share, 6 / 7);

    // A quarter of the largest score is half as intense, not a quarter.
    const body = cell(heatmap.rows[2], 'BM25 · body:elasticsearch', heatmap);
    assert.ok(Math.abs(body.intensity - Math.sqrt(1.4 / 6)) < 1e-12);
    assert.strictEqual(body.share, 1);
  });

  it('orders columns by total contribution across the response', () => {
    const payload = payloadOf([
      sum([weight('body', 'x', 1, 1), weight('title', 'x', 1, 5)]),
      sum([weight('body', 'x', 2, 1), weight('title', 'x', 2, 4)]),
    ]);
    const heatmap = buildClauseHeatmap(payload);
    assert.deepStrictEqual(
      heatmap.columns.map((column) => column.label),
      ['BM25 · title:x', 'BM25 · body:x']
    );
    assert.strictEqual(heatmap.columns[0].totalScore, 9);
    assert.strictEqual(heatmap.columns[0].hitCount, 2);
  });

  it('aggregates repeated clauses in one hit into one cell', () => {
    const payload = payloadOf([
      sum([weight('title', 'x', 1, 2), weight('title', 'x', 1, 3)]),
    ]);
    const heatmap = buildClauseHeatmap(payload);
    assert.strictEqual(heatmap.columns.length, 1);
    assert.strictEqual(heatmap.rows[0].cells[0].score, 5);
    assert.strictEqual(heatmap.rows[0].cells[0].count, 2);
  });

  it('counts a wrapper clause once, through its inner clause', () => {
    const payload = payloadOf([
      {
        value: 2,
        description: 'match(title:x), result of:',
        details: [weight('title', 'x', 1, 2)],
      },
    ]);
    const heatmap = buildClauseHeatmap(payload);
    assert.strictEqual(heatmap.columns.length, 1);
    assert.strictEqual(heatmap.rows[0].cells[0].score, 2);
    assert.strictEqual(heatmap.rows[0].cells[0].share, 1);
  });

  it('follows the boost simulation: values, colours, and row order', () => {
    const payload = titleBoostPayload();
    const before = buildClauseHeatmap(payload, simulateBoost(payload, { title: 1 }));
    const after = buildClauseHeatmap(payload, simulateBoost(payload, { title: 0 }));

    assert.deepStrictEqual(before.rows.map((row) => row.id), [
      'article-101', 'article-102', 'article-103',
    ]);
    // Title switched off: the body-only hit climbs to the top.
    assert.deepStrictEqual(after.rows.map((row) => row.id), [
      'article-103', 'article-101', 'article-102',
    ]);
    assert.strictEqual(after.rows[0].simulatedRank, 1);
    assert.strictEqual(after.rows[0].rankDelta, 2);
    // Columns keep their order while the slider moves, even though the
    // title column's simulated total has fallen below body's.
    assert.deepStrictEqual(
      after.columns.map((column) => column.label),
      before.columns.map((column) => column.label)
    );

    const faded = cell(after.rows[1], 'BM25 · title:elasticsearch', after);
    assert.strictEqual(faded.score, 0);
    assert.strictEqual(faded.intensity, 0);
    assert.strictEqual(after.rows[1].totalScore, 1);

    const boosted = buildClauseHeatmap(payload, simulateBoost(payload, { title: 5 / 3 }));
    assert.strictEqual(cell(boosted.rows[0], 'BM25 · title:elasticsearch', boosted).score, 10);
    assert.strictEqual(boosted.maxCellMagnitude, 10);
  });

  it('keeps hits without an explanation as empty, flagged rows', () => {
    const payload = payloadOf([weight('title', 'x', 1, 2, 3), null]);
    const heatmap = buildClauseHeatmap(payload, simulateBoost(payload, { title: 1 }));

    assert.strictEqual(heatmap.rows.length, 2);
    const missing = heatmap.rows.find((row) => row.id === 'article-102');
    assert.strictEqual(missing.hasExplanation, false);
    assert.strictEqual(missing.approximate, true);
    assert.ok(missing.cells.every((entry) => !entry.present && entry.intensity === 0));
  });

  it('keeps a constant-score clause, whose value is the score itself', () => {
    const payload = payloadOf([
      {
        value: 2.5,
        description: 'ConstantScore(status:published)',
        details: [leaf(2.5, 'boost')],
      },
    ]);
    const heatmap = buildClauseHeatmap(payload);
    assert.strictEqual(heatmap.columns.length, 1);
    assert.strictEqual(heatmap.rows[0].cells[0].score, 2.5);
    assert.strictEqual(heatmap.rows[0].cells[0].share, 1);
  });

  it('works with a single hit', () => {
    const heatmap = buildClauseHeatmap(payloadOf([weight('body', 'x', 1, 1.4)]));
    assert.strictEqual(heatmap.rows.length, 1);
    assert.strictEqual(heatmap.columns.length, 1);
    assert.strictEqual(heatmap.rows[0].cells[0].intensity, 1);
    assert.strictEqual(heatmap.rows[0].cells[0].share, 1);
  });

  it('folds clauses past the column limit into an Other column', () => {
    const clauses = [];
    for (let i = 0; i < 10; i += 1) {
      clauses.push(weight(`field${i}`, 'x', 1, 10 - i));
    }
    const heatmap = buildClauseHeatmap(payloadOf([sum(clauses)]), null, { maxClauses: 4 });

    assert.strictEqual(heatmap.totalClauseCount, 10);
    assert.strictEqual(heatmap.hiddenClauseCount, 7);
    assert.strictEqual(heatmap.columns.length, 4);
    const other = heatmap.columns[3];
    assert.strictEqual(other.other, true);
    assert.strictEqual(other.label, 'Other (7 clauses)');
    // field3..field9 score 7+6+5+4+3+2+1.
    assert.strictEqual(heatmap.rows[0].cells[3].score, 28);
    assert.strictEqual(heatmap.rows[0].cells[3].present, true);
  });

  it('omits clauses that score zero on every hit, and counts them', () => {
    const payload = payloadOf([
      sum([weight('note', 'late', 42, 2), leaf(0, 'status:open')]),
      sum([weight('note', 'late', 43, 1), leaf(0, 'status:open')]),
    ]);
    const heatmap = buildClauseHeatmap(payload);
    assert.deepStrictEqual(
      heatmap.columns.map((column) => column.label),
      ['BM25 · note:late']
    );
    assert.strictEqual(heatmap.omittedZeroClauseCount, 1);
  });

  it('caps the rows and reports how many hits are hidden', () => {
    const explanations = [];
    for (let i = 0; i < 25; i += 1) explanations.push(weight('title', 'x', i, 25 - i));
    const payload = payloadOf(explanations);
    const heatmap = buildClauseHeatmap(payload, simulateBoost(payload, {}));

    assert.strictEqual(heatmap.rows.length, 20);
    assert.strictEqual(heatmap.totalHitCount, 25);
    assert.strictEqual(heatmap.hiddenHitCount, 5);
    assert.strictEqual(heatmap.rows[0].simulatedRank, 1);
  });

  it('returns an empty matrix for a payload without explanations', () => {
    const heatmap = buildClauseHeatmap(payloadOf([null, null]));
    assert.deepStrictEqual(heatmap.columns, []);
    assert.strictEqual(heatmap.rows.length, 2);
    assert.ok(heatmap.rows.every((row) => row.cells.length === 0));
    assert.deepStrictEqual(buildClauseHeatmap(null).rows, []);
  });
});
