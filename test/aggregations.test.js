const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeExplainPayload,
  extractResponseMeta,
  buildAggregationTables,
  buildShareText,
} = require('../lib/normalizeExplain.js');

const aggResponse = {
  took: 12,
  timed_out: false,
  _shards: { total: 3, successful: 2, skipped: 0, failed: 1 },
  hits: { total: { value: 128, relation: 'gte' }, max_score: null, hits: [] },
  aggregations: {
    by_category: {
      doc_count_error_upper_bound: 2,
      sum_other_doc_count: 4,
      buckets: [
        {
          key: 'search', doc_count: 80, avg_views: { value: 9320.5 },
          by_team: { buckets: [
            { key: 'platform', doc_count: 52 },
            { key: 'relevance', doc_count: 28 },
          ] },
        },
        {
          key: 'observability', doc_count: 44, avg_views: { value: null },
          by_team: { buckets: [{ key: 'platform', doc_count: 44 }] },
        },
      ],
    },
    per_day: { buckets: [{ key_as_string: '2026-12-01', key: 1764547200000, doc_count: 9 }] },
    price_ranges: { buckets: [
      { key: '*-100', from: null, to: 100, doc_count: 3 },
      { key: '100-*', from: 100, to: null, doc_count: 2 },
    ] },
    named_filters: { buckets: { cheap: { doc_count: 3 }, pricey: { doc_count: 1 } } },
    views_stats: { count: 124, min: 1, max: 18420, avg: 4000, sum: 496000 },
    views_percentiles: { values: { '50.0': 312, '95.0': 18420 } },
    total_views: { value: 812340 },
    only_search: { doc_count: 80, avg_views: { value: 9320.5 } },
  },
};

describe('response metadata', () => {
  it('extracts took, total relation, shards, and timed_out', () => {
    const meta = extractResponseMeta(aggResponse);
    assert.strictEqual(meta.took, 12);
    assert.deepStrictEqual(meta.totalHits, { value: 128, relation: 'gte' });
    assert.strictEqual(meta.shards.failed, 1);
    assert.strictEqual(meta.returnedHits, 0);
  });

  it('returns null for inputs without response metadata', () => {
    assert.strictEqual(extractResponseMeta({ _index: 'a', _id: '1', matched: true }), null);
    assert.strictEqual(extractResponseMeta(null), null);
  });

  it('keeps legacy numeric total', () => {
    const meta = extractResponseMeta({ hits: { total: 7, max_score: 1.5, hits: [] } });
    assert.deepStrictEqual(meta.totalHits, { value: 7, relation: 'eq' });
    assert.strictEqual(meta.maxScore, 1.5);
  });
});

describe('aggregation tables', () => {
  it('renders size:0 aggregation-only responses', () => {
    const payload = normalizeExplainPayload(aggResponse);
    assert.strictEqual(payload.kind, 'search-response');
    assert.strictEqual(payload.hits.length, 0);
    assert.ok(payload.aggregationTables.length >= 5);
    assert.strictEqual(payload.meta.shards.failed, 1);
  });

  it('bucket table carries key, doc_count, metric columns, and notes', () => {
    const [table] = buildAggregationTables(aggResponse.aggregations);
    assert.strictEqual(table.path, 'by_category');
    assert.deepStrictEqual(table.columns, ['key', 'doc_count', 'avg_views']);
    assert.deepStrictEqual(table.rows[0], { key: 'search', doc_count: 80, avg_views: 9320.5 });
    assert.strictEqual(table.rows[1].avg_views, null);
    assert.ok(table.notes.some((note) => note.includes('sum_other_doc_count: 4')));
    assert.strictEqual(table.maxDocCount, 80);
  });

  it('nested buckets get their own table with ancestor keys', () => {
    const tables = buildAggregationTables(aggResponse.aggregations);
    const nested = tables.find((table) => table.path === 'by_category > by_team');
    assert.deepStrictEqual(nested.columns, ['by_category.key', 'key', 'doc_count']);
    assert.deepStrictEqual(nested.rows, [
      { 'by_category.key': 'search', key: 'platform', doc_count: 52 },
      { 'by_category.key': 'search', key: 'relevance', doc_count: 28 },
      { 'by_category.key': 'observability', key: 'platform', doc_count: 44 },
    ]);
  });

  it('date_histogram prefers key_as_string; range keeps from/to', () => {
    const tables = buildAggregationTables(aggResponse.aggregations);
    const perDay = tables.find((table) => table.path === 'per_day');
    assert.strictEqual(perDay.rows[0].key, '2026-12-01');
    const ranges = tables.find((table) => table.path === 'price_ranges');
    assert.deepStrictEqual(ranges.columns, ['key', 'from', 'to', 'doc_count']);
    assert.strictEqual(ranges.rows[0].from, null);
  });

  it('filters object buckets normalize to key rows', () => {
    const tables = buildAggregationTables(aggResponse.aggregations);
    const named = tables.find((table) => table.path === 'named_filters');
    assert.deepStrictEqual(named.rows, [
      { key: 'cheap', doc_count: 3 },
      { key: 'pricey', doc_count: 1 },
    ]);
  });

  it('top-level metrics collect into one metric/value table', () => {
    const tables = buildAggregationTables(aggResponse.aggregations);
    const metrics = tables.find((table) => table.kind === 'metrics');
    const byMetric = Object.fromEntries(metrics.rows.map((row) => [row.metric, row.value]));
    assert.strictEqual(byMetric.total_views, 812340);
    assert.strictEqual(byMetric['views_stats.avg'], 4000);
    assert.strictEqual(byMetric['views_percentiles.p95'], 18420);
  });

  it('single-bucket aggregation renders as a one-row table', () => {
    const tables = buildAggregationTables(aggResponse.aggregations);
    const single = tables.find((table) => table.path === 'only_search');
    assert.deepStrictEqual(single.rows, [
      { key: 'only_search', doc_count: 80, avg_views: 9320.5 },
    ]);
  });

  it('composite object keys flatten into key.* columns', () => {
    const [table] = buildAggregationTables({
      combo: { buckets: [{ key: { cat: 'a', team: 'x' }, doc_count: 2 }] },
    });
    assert.deepStrictEqual(table.columns, ['key.cat', 'key.team', 'doc_count']);
  });

  it('no aggregations means no tables', () => {
    assert.deepStrictEqual(buildAggregationTables(undefined), []);
    assert.deepStrictEqual(buildAggregationTables({}), []);
  });

  it('_msearch aggregations and metas keep their response index', () => {
    const payload = normalizeExplainPayload({
      responses: [
        { took: 3, hits: { total: { value: 1, relation: 'eq' }, hits: [] },
          aggregations: { by_cat: { buckets: [{ key: 'a', doc_count: 1 }] } } },
        { error: { type: 'x', reason: 'y' }, status: 400 },
        { took: 4, hits: { total: { value: 2, relation: 'eq' }, hits: [] },
          aggregations: { by_cat: { buckets: [{ key: 'b', doc_count: 2 }] } } },
      ],
    });
    assert.deepStrictEqual(
      payload.aggregationTables.map((table) => table.responseIndex), [0, 2]);
    assert.deepStrictEqual(
      payload.responseMetas.map((entry) => entry.responseIndex), [0, 2]);
    assert.strictEqual(payload.failedResponses.length, 1);
  });

  it('trimmed aggregation response without hits wrapper still renders', () => {
    const payload = normalizeExplainPayload({
      aggregations: { by_cat: { buckets: [{ key: 'a', doc_count: 1 }] } },
    });
    assert.strictEqual(payload.aggregationTables.length, 1);
  });

  it('a request with query + aggregations is still rejected as a request', () => {
    assert.throws(
      () => normalizeExplainPayload({ query: { match_all: {} }, aggregations: {} }),
      /search request/);
  });

  it('share text keeps aggregations but strips nested top_hits _source', () => {
    const raw = {
      hits: { hits: [{ _id: '1', _source: { title: 'secret' } }] },
      aggregations: {
        by_cat: { buckets: [{
          key: 'a', doc_count: 1,
          top: { hits: { total: { value: 1 }, hits: [{ _id: '1', _source: { title: 'secret' } }] } },
        }] },
      },
    };
    const text = buildShareText(raw, { includeSource: false });
    assert.ok(!text.includes('secret'));
    assert.ok(text.includes('by_cat'));
    const [table] = buildAggregationTables(raw.aggregations);
    assert.strictEqual(table.rows[0]['top.hits'], 1);
  });
});

describe('aggregation panel markup', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

  it('meta strip sits above the Source Table and starts hidden', () => {
    assert.ok(html.indexOf('id="meta-strip"') < html.indexOf('id="source-panel"'));
    assert.match(html, /id="meta-strip"[^>]*hidden/);
    assert.match(html, /id="aggregation-panel" hidden/);
  });

  it('aggregation panel moves before the Source Table only when hitless', () => {
    assert.match(app, /hits\.length === 0\) sourcePanel\.before\(aggregationPanel\)/);
    assert.match(app, /else sourcePanel\.after\(aggregationPanel\)/);
  });

  it('shard failure and timeout render as warnings', () => {
    assert.match(app, /warn: s\.failed > 0/);
    assert.match(app, /timed_out.*warn: true/s);
  });
});
