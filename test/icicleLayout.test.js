const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplain,
  normalizeExplainPayload,
  simulateBoost,
  buildIcicleLayout,
} = require('../lib/normalizeExplain');

function leaf(value, description) {
  return { value, description, details: [] };
}

function weight(field, term, bm25, boost) {
  const details = [
    {
      value: bm25,
      description: 'score(doc=1,freq=1.0 = termFreq=1.0), product of:',
      details: [
        leaf(2, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:'),
        leaf(bm25 / 2, 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:'),
      ],
    },
  ];
  if (boost !== undefined) details.push(leaf(boost, 'boost'));
  return {
    value: bm25 * (boost || 1),
    description: `weight(${field}:${term}${boost ? `^${boost}` : ''} in 1) [PerFieldSimilarity], result of:`,
    details,
  };
}

function layoutOf(explanation, options) {
  return buildIcicleLayout(normalizeExplain(explanation), options);
}

function cell(layout, path) {
  const found = layout.cells.find((entry) => entry.path === path);
  assert.ok(found, `no cell at ${path}`);
  return found;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);
}

describe('buildIcicleLayout', () => {
  it('splits a sum parent by child score, exactly', () => {
    const layout = layoutOf({
      value: 7,
      description: 'sum of:',
      details: [weight('title', 'x', 2, 3), weight('body', 'x', 1)],
    });

    close(cell(layout, '').width, 1);
    close(cell(layout, '0').width, 6 / 7);
    close(cell(layout, '1').width, 1 / 7);
    close(cell(layout, '1').x, 6 / 7);
    assert.strictEqual(cell(layout, '0').allocation, 'additive');
    assert.strictEqual(cell(layout, '0').label, 'title:x');
    close(cell(layout, '0').shareOfParent, 6 / 7);
    close(cell(layout, '0').shareOfRoot, 6 / 7);
  });

  it('gives a boost leaf a fixed strip instead of a contribution share', () => {
    const layout = layoutOf(weight('title', 'x', 2, 3));
    const bm25 = cell(layout, '0');
    const boost = cell(layout, '1');

    // Width proportional to value would give boost 3/(2+3) = 60% of the
    // clause. The strip says "multiplier", not "most of the score".
    close(boost.width, 0.06);
    close(bm25.width, 0.94);
    assert.strictEqual(boost.allocation, 'factor-strip');
    assert.strictEqual(boost.isFactor, true);
    assert.ok(layout.notes.some((note) => note.includes('factors')));
  });

  it('splits a pure factor product (idf x tfNorm) equally', () => {
    const layout = layoutOf(weight('title', 'x', 2));
    const idf = cell(layout, '0.0');
    const tfNorm = cell(layout, '0.1');

    close(idf.width, 0.5);
    close(tfNorm.width, 0.5);
    assert.strictEqual(idf.allocation, 'factor-equal');
    // The factor values themselves stay on the cells for the labels.
    assert.strictEqual(idf.score, 2);
    assert.strictEqual(tfNorm.score, 1);
  });

  it('keeps several product multipliers as strips and the query dominant', () => {
    const layout = layoutOf({
      value: 4.39232,
      description: 'function score, product of:',
      details: [
        weight('title', 'release', 2.252472),
        leaf(1, 'gauss decay on published_at, scale 365d, offset 7d, result of:'),
        leaf(1.95, 'field value factor for popularity, result of:'),
      ],
    });

    close(cell(layout, '0').width, 0.88);
    close(cell(layout, '1').width, 0.06);
    close(cell(layout, '2').width, 0.06);
    assert.strictEqual(cell(layout, '1').label, 'decay');
    assert.strictEqual(cell(layout, '2').label, 'field value factor');
  });

  it('does not strip a factor that a sum parent actually adds', () => {
    const layout = layoutOf({
      value: 3,
      description: 'function score, sum of:',
      details: [weight('title', 'x', 2), leaf(1, 'field value factor, result of:')],
    });

    close(cell(layout, '1').width, 1 / 3);
    assert.strictEqual(cell(layout, '1').allocation, 'additive');
  });

  it('gives a max winner most of the width and marks losers not counted', () => {
    const layout = layoutOf({
      value: 2,
      description: 'max of:',
      details: [weight('title', 'x', 2), weight('body', 'x', 1.5)],
    });

    close(cell(layout, '0').width, 0.78);
    close(cell(layout, '1').width, 0.22);
    assert.strictEqual(cell(layout, '0').allocation, 'winner');
    assert.strictEqual(cell(layout, '0').counted, true);
    assert.strictEqual(cell(layout, '1').allocation, 'loser');
    assert.strictEqual(cell(layout, '1').counted, false);
    assert.ok(layout.notes.some((note) => note.includes('did not count')));
  });

  it('mirrors max for min, and gives a zero loser only a marker', () => {
    const layout = layoutOf({
      value: 0.9,
      description: 'min of:',
      details: [
        leaf(0.9, 'exponential decay, result of:'),
        leaf(1, '1.0 cap'),
      ],
    });
    close(cell(layout, '0').width, 0.78);
    assert.strictEqual(cell(layout, '1').counted, false);

    const zeroBranch = layoutOf({
      value: 1,
      description: 'max of:',
      details: [leaf(0, 'MatchNoDocsQuery("no term")'), weight('tags', 'x', 1)],
    });
    close(cell(zeroBranch, '0').width, 0.015);
    assert.strictEqual(cell(zeroBranch, '0').allocation, 'zero-marker');
    close(cell(zeroBranch, '1').width, 0.985);
  });

  it('keeps zero-score filters visible as marker strips under a sum', () => {
    const layout = layoutOf({
      value: 2,
      description: 'sum of:',
      details: [weight('note', 'late', 2), leaf(0, 'status:open'), leaf(0, 'created_at:[2026-11-01 TO *]')],
    });

    close(cell(layout, '1').width, 0.015);
    close(cell(layout, '2').width, 0.015);
    close(cell(layout, '0').width, 0.97);
    assert.ok(layout.notes.some((note) => note.includes('Zero-score')));
  });

  it('sizes a negative clause by magnitude and says so', () => {
    const layout = layoutOf({
      value: 1.5,
      description: 'sum of:',
      details: [weight('title', 'x', 2), leaf(-0.5, 'negative clause')],
    });

    close(cell(layout, '1').width, 0.5 / 2.5);
    assert.strictEqual(cell(layout, '1').score, -0.5);
    assert.strictEqual(cell(layout, '1').distorted, true);
    assert.ok(layout.notes.some((note) => note.includes('Negative')));
  });

  it('normalises an operator-less wrapper by magnitude and flags it', () => {
    const layout = layoutOf({
      value: 3,
      description: 'combined score from plugin',
      details: [leaf(2, 'primary signal'), leaf(1, 'secondary signal')],
    });

    close(cell(layout, '0').width, 2 / 3);
    assert.strictEqual(cell(layout, '0').allocation, 'normalized');
    assert.ok(layout.notes.some((note) => note.includes('no stated operator')));
  });

  it('passes full width through a single-child wrapper', () => {
    const layout = layoutOf(weight('body', 'x', 1.4));
    close(cell(layout, '0').width, 1);
    assert.strictEqual(cell(layout, '0').allocation, 'single');
    assert.strictEqual(cell(layout, '').label, 'body:x');
  });

  it('drills into a subtree and reports the breadcrumb', () => {
    const explanation = {
      value: 7,
      description: 'sum of:',
      details: [weight('title', 'x', 2, 3), weight('body', 'x', 1)],
    };
    const layout = layoutOf(explanation, { rootPath: '0' });

    assert.strictEqual(layout.rootPath, '0');
    assert.strictEqual(layout.rootScore, 6);
    assert.deepStrictEqual(
      layout.breadcrumb.map((entry) => entry.path),
      ['', '0']
    );
    assert.deepStrictEqual(
      layout.breadcrumb.map((entry) => entry.label),
      ['root · sum', 'title:x']
    );
    close(cell(layout, '0').width, 1);
    assert.strictEqual(cell(layout, '0').depth, 0);
    assert.strictEqual(cell(layout, '0.0').depth, 1);
    assert.ok(layout.cells.every((entry) => entry.path.startsWith('0')));
    close(cell(layout, '0.1').shareOfRoot, 0.5);
  });

  it('falls back to the tree root for an unknown drill path', () => {
    const layout = layoutOf(weight('body', 'x', 1), { rootPath: '9.9' });
    assert.strictEqual(layout.rootPath, '');
    assert.strictEqual(layout.breadcrumb.length, 1);
  });

  it('follows simulated scores from the boost simulator', () => {
    const payload = normalizeExplainPayload({
      hits: {
        hits: [{
          _index: 'articles',
          _id: 'article-101',
          _score: 7,
          _explanation: {
            value: 7,
            description: 'sum of:',
            details: [weight('title', 'x', 2, 3), weight('body', 'x', 1)],
          },
        }],
      },
    });
    const normalized = payload.hits[0].normalized;

    const before = buildIcicleLayout(normalized, {
      nodeScores: simulateBoost(payload, { title: 1 })[0].nodeScores,
    });
    close(cell(before, '0').width, 6 / 7);

    // Title boost 3 -> 0: the title clause collapses to its zero marker and
    // the body clause takes the width, with original scores kept alongside.
    const after = buildIcicleLayout(normalized, {
      nodeScores: simulateBoost(payload, { title: 0 })[0].nodeScores,
    });
    assert.strictEqual(after.rootScore, 1);
    assert.strictEqual(after.originalRootScore, 7);
    close(cell(after, '0').width, 0.015);
    close(cell(after, '1').width, 0.985);
    assert.strictEqual(cell(after, '0').score, 0);
    assert.strictEqual(cell(after, '0').originalScore, 6);
    assert.strictEqual(cell(after, '0.1').score, 0);

    // Title boost 3 -> 6 doubles the clause: 12 of 13.
    const boosted = buildIcicleLayout(normalized, {
      nodeScores: simulateBoost(payload, { title: 2 })[0].nodeScores,
    });
    close(cell(boosted, '0').width, 12 / 13);
    assert.strictEqual(cell(boosted, '0.1').score, 6);
    close(cell(boosted, '0.1').width, (12 / 13) * 0.06);
  });

  it('handles a single-node tree and an all-zero tree', () => {
    const single = layoutOf(leaf(0, 'MatchNoDocsQuery("")'));
    assert.strictEqual(single.cells.length, 1);
    close(single.cells[0].width, 1);
    assert.strictEqual(single.maxDepth, 0);
    assert.strictEqual(single.cells[0].shareOfRoot, null);

    const zero = layoutOf({
      value: 0,
      description: 'sum of:',
      details: [leaf(0, 'status:open'), leaf(0, 'type:article')],
    });
    close(cell(zero, '0').width, 0.5);
    close(cell(zero, '1').width, 0.5);
    assert.strictEqual(cell(zero, '0').allocation, 'equal-zero');
  });

  it('keeps deep trees inside the unit width', () => {
    let node = leaf(1, 'deep leaf');
    for (let depth = 0; depth < 12; depth += 1) {
      node = {
        value: 1,
        description: 'sum of:',
        details: [node, leaf(1, `sibling ${depth}`)],
      };
    }
    const layout = layoutOf(node);
    assert.strictEqual(layout.maxDepth, 12);
    layout.cells.forEach((entry) => {
      assert.ok(entry.width >= 0, `${entry.path} width`);
      assert.ok(entry.x >= 0 && entry.x + entry.width <= 1 + 1e-9, `${entry.path} bounds`);
    });
    // Children tile their parent exactly at every level.
    const byParent = new Map();
    layout.cells.forEach((entry) => {
      if (entry.parentPath === null) return;
      byParent.set(entry.parentPath, (byParent.get(entry.parentPath) || 0) + entry.width);
    });
    byParent.forEach((total, parentPath) => {
      close(total, cell(layout, parentPath).width);
    });
  });

  it('inherits the field down a branch for colouring', () => {
    const layout = layoutOf({
      value: 7,
      description: 'sum of:',
      details: [weight('title', 'x', 2, 3), weight('body', 'x', 1)],
    });
    assert.strictEqual(cell(layout, '0.0.0').field, 'title');
    assert.strictEqual(cell(layout, '1.0.1').field, 'body');
    assert.notStrictEqual(cell(layout, '0').branch, cell(layout, '1').branch);
    assert.strictEqual(cell(layout, '0.0').branch, cell(layout, '0').branch);
  });
});
