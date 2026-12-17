'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplainPayload,
  buildSourceTable,
  sortSourceRows,
  filterSourceRows,
  limitSourceRows,
  SOURCE_ROW_PAGE_SIZE,
  sourceCellText,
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

function ids(rows) {
  return rows.map((row) => row.id);
}

describe('sortSourceRows', () => {
  it('sorts numbers numerically and strings alphabetically', () => {
    const table = tableOf([
      { views: 100, title: 'banana' },
      { views: 9, title: 'Apple' },
      { views: 42, title: 'cherry' },
    ]);
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'views' })),
      ['doc-2', 'doc-3', 'doc-1']
    );
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'views', direction: 'desc' })),
      ['doc-1', 'doc-3', 'doc-2']
    );
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'title' })),
      ['doc-2', 'doc-1', 'doc-3'],
      'string sort is code-point order, so capitals come first'
    );
  });

  it('keeps explicit nulls and absent fields at the tail in both directions', () => {
    const table = tableOf([
      { rating: 3 },
      { rating: null },
      {},
      { rating: 5 },
      undefined,
    ]);
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'rating' })),
      ['doc-1', 'doc-4', 'doc-2', 'doc-3', 'doc-5']
    );
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'rating', direction: 'desc' })),
      ['doc-4', 'doc-1', 'doc-2', 'doc-3', 'doc-5'],
      'descending must not flood the top with blanks'
    );
  });

  it('orders mixed-type columns by type rank, then value', () => {
    const table = tableOf([
      { value: 'text' },
      { value: 7 },
      { value: true },
      { value: 2 },
      { value: ['a'] },
      { value: false },
    ]);
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'value' })),
      ['doc-4', 'doc-2', 'doc-1', 'doc-6', 'doc-3', 'doc-5']
    );
  });

  it('compares arrays element-wise and keeps ties in response order', () => {
    const table = tableOf([
      { tags: ['b'], views: 1 },
      { tags: ['a', 'z'], views: 1 },
      { tags: ['a'], views: 1 },
    ]);
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'tags' })),
      ['doc-3', 'doc-2', 'doc-1']
    );
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'views' })),
      ['doc-1', 'doc-2', 'doc-3'],
      'equal values keep response order'
    );
  });

  it('returns original order for an unknown path and does not mutate input', () => {
    const table = tableOf([{ a: 2 }, { a: 1 }]);
    const before = ids(table.rows);
    assert.deepStrictEqual(
      ids(sortSourceRows(table.rows, table.columns, { path: 'nope' })),
      before
    );
    sortSourceRows(table.rows, table.columns, { path: 'a' });
    assert.deepStrictEqual(ids(table.rows), before);
  });
});

describe('filterSourceRows', () => {
  const table = tableOf([
    { title: 'BM25 ranking', author: { name: 'Kim' }, tags: ['search', 'ir'], views: 100 },
    { title: 'Geo notes', author: { name: 'Park' }, tags: ['geo'], views: 9 },
    { title: 'Draft', published: false, rating: null },
  ]);

  it('matches any cell case-insensitively, including nested and array values', () => {
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'bm25')), ['doc-1']);
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'KIM')), ['doc-1']);
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'geo')), ['doc-2']);
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, '100')), ['doc-1']);
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'false')), ['doc-3']);
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'null')), ['doc-3']);
  });

  it('matches _id and index, and an empty query keeps every row', () => {
    assert.deepStrictEqual(ids(filterSourceRows(table.rows, table.columns, 'doc-2')), ['doc-2']);
    assert.strictEqual(filterSourceRows(table.rows, table.columns, 'articles').length, 3);
    assert.strictEqual(filterSourceRows(table.rows, table.columns, '  ').length, 3);
    assert.strictEqual(filterSourceRows(table.rows, table.columns, 'absent-value').length, 0);
  });
});

describe('sourceCellText', () => {
  it('renders scalars plainly and containers as JSON', () => {
    assert.strictEqual(sourceCellText(null), '');
    assert.strictEqual(sourceCellText({ type: 'string', value: 'hi' }), 'hi');
    assert.strictEqual(sourceCellText({ type: 'number', value: 4.5 }), '4.5');
    assert.strictEqual(sourceCellText({ type: 'boolean', value: true }), 'true');
    assert.strictEqual(sourceCellText({ type: 'null', value: null }), 'null');
    assert.strictEqual(
      sourceCellText({ type: 'array', value: [{ a: 1 }] }),
      '[{"a":1}]'
    );
  });
});

describe('limitSourceRows', () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ id: `doc-${i + 1}` }));

  it('caps rendering at one page by default size and reports the rest', () => {
    assert.strictEqual(SOURCE_ROW_PAGE_SIZE, 100);
    const windowed = limitSourceRows(rows, SOURCE_ROW_PAGE_SIZE);
    assert.strictEqual(windowed.shown, 100);
    assert.strictEqual(windowed.total, 250);
    assert.strictEqual(windowed.hidden, 150);
    assert.strictEqual(windowed.hasMore, true);
    assert.strictEqual(windowed.nextLimit, 200);
    assert.strictEqual(windowed.rows[0].id, 'doc-1');
    assert.strictEqual(windowed.rows[99].id, 'doc-100');
  });

  it('reveals another page, then everything, without mutating input', () => {
    assert.strictEqual(limitSourceRows(rows, 200).shown, 200);
    const all = limitSourceRows(rows, Infinity);
    assert.strictEqual(all.shown, 250);
    assert.strictEqual(all.hasMore, false);
    assert.strictEqual(all.nextLimit, null);
    assert.strictEqual(rows.length, 250);
  });

  it('handles small, empty, and invalid limits', () => {
    assert.strictEqual(limitSourceRows(rows.slice(0, 3), 100).shown, 3);
    assert.deepStrictEqual(limitSourceRows([], 100).rows, []);
    assert.strictEqual(limitSourceRows(rows, null).shown, 250);
    assert.strictEqual(limitSourceRows(rows, 0).shown, 0);
    assert.strictEqual(limitSourceRows(null, 100).total, 0);
  });

  it('windows after filter and sort, which still cover every row', () => {
    const sources = Array.from({ length: 300 }, (_, i) => ({
      title: i % 2 ? 'even topic' : 'odd topic',
      views: i,
    }));
    const table = tableOf(sources);
    const filtered = filterSourceRows(table.rows, table.columns, 'even topic');
    assert.strictEqual(filtered.length, 150);
    const sorted = sortSourceRows(filtered, table.columns, { path: 'views', direction: 'desc' });
    const windowed = limitSourceRows(sorted, SOURCE_ROW_PAGE_SIZE);
    assert.strictEqual(windowed.shown, 100);
    assert.strictEqual(windowed.rows[0].id, 'doc-300', 'global max is first, not page-local');
  });
});
