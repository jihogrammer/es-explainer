'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeExplainPayload,
  buildSourceTable,
  buildColumnDistribution,
  filterSourceRows,
  sortSourceRows,
} = require('../lib/normalizeExplain');

function tableOf(sources) {
  const payload = normalizeExplainPayload({
    hits: {
      hits: sources.map((source, i) => ({
        _index: 'articles',
        _id: `doc-${i + 1}`,
        _score: 1,
        ...(source !== undefined ? { _source: source } : {}),
      })),
    },
  });
  return buildSourceTable(payload, { maxColumns: null });
}

function distributionOf(sources, columnPath, options) {
  const table = tableOf(sources);
  return buildColumnDistribution(table.rows, table.columns, columnPath, options);
}

describe('buildColumnDistribution', () => {
  it('shows a category concentrated in the top 10 against the rest', () => {
    // 20 rows: the top 10 are 8x A, the remaining 10 have no A at all.
    const sources = Array.from({ length: 20 }, (_, i) => ({
      category: i < 8 ? 'A' : (i % 2 ? 'B' : 'C'),
    }));
    const dist = distributionOf(sources, 'category');
    assert.strictEqual(dist.kind, 'category');
    assert.strictEqual(dist.totalRows, 20);
    assert.strictEqual(dist.topSize, 10);
    assert.strictEqual(dist.restSize, 10);
    const a = dist.categories.find((category) => category.label === 'A');
    assert.strictEqual(a.count, 8);
    assert.strictEqual(a.topCount, 8);
    assert.strictEqual(a.restCount, 0);
    assert.strictEqual(a.topShare, 0.8);
    assert.strictEqual(a.restShare, 0);
    assert.strictEqual(a.share, 0.4);
    assert.strictEqual(dist.distinctCount, 3);
  });

  it('counts absent and null separately, per segment', () => {
    const sources = [
      { rating: 5 }, { rating: null }, {}, { rating: 3 },
      { rating: null }, {}, { rating: 4 }, {},
      { rating: 2 }, { rating: 1 }, {}, { rating: null },
    ];
    const dist = distributionOf(sources, 'rating');
    assert.strictEqual(dist.kind, 'number');
    assert.strictEqual(dist.presentCount, 5);
    assert.strictEqual(dist.missingCount, 4);
    assert.strictEqual(dist.nullCount, 3);
    assert.strictEqual(dist.segments.top.missingCount, 3);
    assert.strictEqual(dist.segments.top.nullCount, 2);
    assert.strictEqual(dist.segments.rest.missingCount, 1);
    assert.strictEqual(dist.segments.rest.nullCount, 1);
    assert.strictEqual(dist.missingShare, 4 / 12);
  });

  it('summarizes numbers with min/median/mean/max and a top/rest histogram', () => {
    const sources = Array.from({ length: 20 }, (_, i) => ({ views: i * 100 }));
    const dist = distributionOf(sources, 'views');
    assert.strictEqual(dist.kind, 'number');
    assert.deepStrictEqual(
      {
        min: dist.numeric.overall.min,
        max: dist.numeric.overall.max,
        median: dist.numeric.overall.median,
        mean: dist.numeric.overall.mean,
      },
      { min: 0, max: 1900, median: 950, mean: 950 }
    );
    assert.strictEqual(dist.numeric.top.median, 450);
    assert.strictEqual(dist.numeric.rest.median, 1450);
    assert.strictEqual(dist.numeric.histogram.length, 10);
    assert.strictEqual(
      dist.numeric.histogram.reduce((total, bin) => total + bin.count, 0), 20
    );
    assert.strictEqual(
      dist.numeric.histogram.reduce((total, bin) => total + bin.topCount, 0), 10
    );
    // The max value lands in the last bin, not past it.
    assert.strictEqual(dist.numeric.histogram[9].to, 1900);
    assert.strictEqual(dist.numeric.histogram[9].count, 2);
  });

  it('handles a single repeated number as one bin', () => {
    const dist = distributionOf([{ views: 7 }, { views: 7 }, { views: 7 }], 'views');
    assert.strictEqual(dist.numeric.histogram.length, 1);
    assert.strictEqual(dist.numeric.histogram[0].count, 3);
    assert.strictEqual(dist.restSize, 0);
    assert.strictEqual(dist.numeric.rest, null);
  });

  it('treats many distinct ISO dates as a date distribution', () => {
    const sources = Array.from({ length: 20 }, (_, i) => ({
      published: `2026-12-${String(i + 1).padStart(2, '0')}`,
    }));
    const dist = distributionOf(sources, 'published');
    assert.strictEqual(dist.kind, 'date');
    assert.strictEqual(dist.numeric.overall.min, Date.parse('2026-12-01'));
    assert.strictEqual(dist.numeric.overall.max, Date.parse('2026-12-20'));
    assert.ok(dist.numeric.top.median < dist.numeric.rest.median);
  });

  it('keeps few distinct dates categorical', () => {
    const dist = distributionOf([
      { published: '2026-12-01' }, { published: '2026-12-01' },
      { published: '2026-12-02' },
    ], 'published');
    assert.strictEqual(dist.kind, 'category');
    assert.strictEqual(dist.categories[0].label, '2026-12-01');
    assert.strictEqual(dist.categories[0].count, 2);
  });

  it('does not call non-ISO strings dates', () => {
    const sources = Array.from({ length: 12 }, (_, i) => ({ label: `item-${i}` }));
    const dist = distributionOf(sources, 'label');
    assert.strictEqual(dist.kind, 'category');
    assert.strictEqual(dist.distinctCount, 12);
  });

  it('distributes booleans as true/false categories', () => {
    const sources = Array.from({ length: 12 }, (_, i) => ({ flag: i < 3 }));
    const dist = distributionOf(sources, 'flag');
    assert.strictEqual(dist.kind, 'boolean');
    const truthy = dist.categories.find((category) => category.label === 'true');
    assert.strictEqual(truthy.count, 3);
    assert.strictEqual(truthy.topCount, 3);
    assert.strictEqual(truthy.restCount, 0);
  });

  it('counts array elements by row presence and summarizes lengths', () => {
    const sources = Array.from({ length: 20 }, (_, i) => ({
      tags: ['x', 'x', i < 5 ? 'hot' : 'cold'],
    }));
    const dist = distributionOf(sources, 'tags');
    assert.strictEqual(dist.kind, 'array');
    const x = dist.categories.find((category) => category.label === 'x');
    assert.strictEqual(x.count, 20, 'a duplicated element counts once per row');
    const hot = dist.categories.find((category) => category.label === 'hot');
    assert.strictEqual(hot.topCount, 5);
    assert.strictEqual(hot.restCount, 0);
    assert.strictEqual(dist.lengths.overall.min, 3);
    assert.strictEqual(dist.lengths.overall.max, 3);
  });

  it('keeps only the length summary for object arrays', () => {
    const dist = distributionOf([
      { variants: [{ sku: 'a' }] },
      { variants: [{ sku: 'b' }, { sku: 'c' }] },
    ], 'variants');
    assert.strictEqual(dist.kind, 'array');
    assert.deepStrictEqual(dist.categories, []);
    assert.strictEqual(dist.lengths.overall.max, 2);
  });

  it('folds rare categories into Other but keeps top-concentrated ones', () => {
    // 'rare-top' appears only 4 times overall but all in the top 10; with
    // maxCategories 2 it must still be shown, while common-but-flat values
    // beyond the cap fold.
    const sources = [];
    for (let i = 0; i < 4; i += 1) sources.push({ category: 'rare-top' });
    for (let i = 0; i < 6; i += 1) sources.push({ category: 'common' });
    for (let i = 0; i < 10; i += 1) sources.push({ category: `tail-${i % 5}` });
    const dist = distributionOf(sources, 'category', { maxCategories: 2 });
    const labels = dist.categories.map((category) => category.label);
    assert.ok(labels.includes('rare-top'), labels.join(','));
    assert.ok(labels.includes('common'), labels.join(','));
    const other = dist.categories.find((category) => category.isOther);
    assert.ok(other);
    assert.strictEqual(other.distinctCount, 5);
    assert.strictEqual(other.count, 10);
    assert.strictEqual(
      dist.categories.reduce((total, category) => total + category.count, 0), 20
    );
  });

  it('breaks mixed-type columns down by type with a numeric subset', () => {
    const dist = distributionOf([
      { value: 10 }, { value: 'ten' }, { value: 20 }, { value: true },
      { value: 30 }, { value: 'thirty' },
    ], 'value');
    assert.strictEqual(dist.kind, 'mixed');
    const labels = dist.categories.map((category) => category.label).sort();
    assert.deepStrictEqual(labels, ['boolean', 'number', 'string']);
    assert.strictEqual(dist.numeric.subset, true);
    assert.strictEqual(dist.numeric.overall.median, 20);
  });

  it('reports object columns without a scalar distribution', () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } } };
    const dist = distributionOf([deep, deep], 'a.b.c.d');
    assert.strictEqual(dist.kind, 'object');
    assert.strictEqual(dist.presentCount, 2);
    assert.strictEqual(dist.distinctCount, 1);
  });

  it('reports empty columns and unknown paths', () => {
    const dist = distributionOf([{ rating: null }, {}, { rating: null }], 'rating');
    assert.strictEqual(dist.kind, 'empty');
    assert.strictEqual(dist.presentCount, 0);
    assert.strictEqual(dist.missingCount, 1);
    assert.strictEqual(dist.nullCount, 2);
    const table = tableOf([{ rating: 1 }]);
    assert.strictEqual(buildColumnDistribution(table.rows, table.columns, 'nope'), null);
    assert.strictEqual(buildColumnDistribution([], table.columns, 'rating').totalRows, 0);
  });

  it('follows the caller row order: filter and sort change the top segment', () => {
    const sources = Array.from({ length: 20 }, (_, i) => ({
      category: i < 10 ? 'A' : 'B',
      views: i,
    }));
    const table = tableOf(sources);
    // Filtered to B rows only: distribution covers the filtered set.
    const filtered = filterSourceRows(table.rows, table.columns, 'B');
    const filteredDist = buildColumnDistribution(filtered, table.columns, 'category');
    assert.strictEqual(filteredDist.totalRows, 10);
    assert.strictEqual(filteredDist.categories.length, 1);
    assert.strictEqual(filteredDist.categories[0].label, 'B');
    // Sorted by views descending: the top segment is now the B half.
    const sorted = sortSourceRows(table.rows, table.columns, { path: 'views', direction: 'desc' });
    const sortedDist = buildColumnDistribution(sorted, table.columns, 'category');
    const b = sortedDist.categories.find((category) => category.label === 'B');
    assert.strictEqual(b.topCount, 10);
    assert.strictEqual(b.restCount, 0);
  });

  it('respects a custom topN', () => {
    const sources = Array.from({ length: 12 }, (_, i) => ({ category: i < 3 ? 'A' : 'B' }));
    const dist = distributionOf(sources, 'category', { topN: 3 });
    assert.strictEqual(dist.topSize, 3);
    assert.strictEqual(dist.restSize, 9);
    const a = dist.categories.find((category) => category.label === 'A');
    assert.strictEqual(a.topShare, 1);
  });
});

describe('column distribution inspector markup', () => {
  const root = path.join(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

  it('has a panel hook inside the Source Table panel', () => {
    assert.match(index, /id="source-distribution"/);
    assert.ok(
      index.indexOf('id="source-distribution"') < index.indexOf('id="source-table"'),
      'panel sits above the table it inspects'
    );
  });

  it('opens from a header button separate from the sort button', () => {
    assert.match(app, /data-source-inspect|dataset\.sourceInspect/);
    assert.match(app, /aria-pressed/);
    assert.match(app, /buildColumnDistribution\(\s*sourceOrderedRows/);
    assert.match(styles, /\.source-inspect\[aria-pressed="true"\]/);
    assert.match(styles, /\.distribution-bar__top/);
  });

  it('states the order and filter basis in the panel', () => {
    assert.match(app, /sourceOrderBasis/);
    assert.match(app, /render cap does not limit these statistics/);
    assert.match(app, /is active, so this covers/);
  });
});
