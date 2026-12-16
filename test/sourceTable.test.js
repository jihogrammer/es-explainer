const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplainPayload,
  flattenSource,
  inferSourceColumns,
  buildSourceTable,
  buildShareText,
} = require('../lib/normalizeExplain');

function searchPayload(sources) {
  return normalizeExplainPayload({
    hits: {
      hits: sources.map((source, i) => ({
        _index: 'articles',
        _id: `doc-${i + 1}`,
        _score: 1,
        ...(source !== undefined ? { _source: source } : {}),
      })),
    },
  });
}

describe('flattenSource', () => {
  it('flattens nested objects into dot-path cells in document order', () => {
    const cells = flattenSource({
      title: 'Hello',
      author: { name: 'Kim', contact: { email: 'k@example.com' } },
      views: 42,
      published: true,
      subtitle: null,
    });
    assert.deepStrictEqual(
      cells.map((cell) => [cell.path, cell.value, cell.type, cell.collapsed]),
      [
        ['title', 'Hello', 'string', false],
        ['author.name', 'Kim', 'string', false],
        ['author.contact.email', 'k@example.com', 'string', false],
        ['views', 42, 'number', false],
        ['published', true, 'boolean', false],
        ['subtitle', null, 'null', false],
      ]
    );
  });

  it('keeps scalar arrays as one cell with element types', () => {
    const cells = flattenSource({ tags: ['search', 'ir'], scores: [1, 2.5], empty: [] });
    assert.deepStrictEqual(cells, [
      {
        path: 'tags', value: ['search', 'ir'], type: 'array', collapsed: false, elementTypes: ['string'],
      },
      {
        path: 'scores', value: [1, 2.5], type: 'array', collapsed: false, elementTypes: ['number'],
      },
      {
        path: 'empty', value: [], type: 'array', collapsed: false, elementTypes: [],
      },
    ]);
  });

  it('keeps object arrays collapsed in one cell instead of exploding indices', () => {
    const variants = [{ name: 'a', price: 10 }, { name: 'b', price: 20 }];
    const cells = flattenSource({ variants, mixed: [1, { x: 1 }], matrix: [[1, 2]] });
    assert.strictEqual(cells.length, 3);
    assert.deepStrictEqual(cells[0], {
      path: 'variants', value: variants, type: 'array', collapsed: true, elementTypes: ['object'],
    });
    assert.strictEqual(cells[1].collapsed, true);
    assert.deepStrictEqual(cells[1].elementTypes, ['number', 'object']);
    assert.strictEqual(cells[2].collapsed, true);
    assert.deepStrictEqual(cells[2].elementTypes, ['array']);
  });

  it('escapes literal dots in field names so they cannot collide with nesting', () => {
    const cells = flattenSource({ 'user.name': 'flat', user: { name: 'nested' } });
    assert.deepStrictEqual(
      cells.map((cell) => [cell.path, cell.value]),
      [['user\\.name', 'flat'], ['user.name', 'nested']]
    );
  });

  it('collapses objects past the depth cap into one object cell', () => {
    const source = { a: { b: { c: { d: { e: 'deep' } } } } };
    // Default cap is 4 path segments: a.b.c.d stays whole.
    assert.deepStrictEqual(flattenSource(source), [
      {
        path: 'a.b.c.d', value: { e: 'deep' }, type: 'object', collapsed: true,
      },
    ]);
    assert.deepStrictEqual(flattenSource(source, { maxDepth: 2 }), [
      {
        path: 'a.b', value: { c: { d: { e: 'deep' } } }, type: 'object', collapsed: true,
      },
    ]);
    // A leaf exactly at the cap is not collapsed.
    assert.deepStrictEqual(flattenSource({ a: { b: { c: { d: 'leaf' } } } }), [
      {
        path: 'a.b.c.d', value: 'leaf', type: 'string', collapsed: false,
      },
    ]);
  });

  it('treats empty objects as object cells and missing _source as no cells', () => {
    assert.deepStrictEqual(flattenSource({ meta: {} }), [
      {
        path: 'meta', value: {}, type: 'object', collapsed: false,
      },
    ]);
    assert.deepStrictEqual(flattenSource({}), []);
    assert.deepStrictEqual(flattenSource(undefined), []);
  });

  it('flattens a scalar or array _source to a single root cell', () => {
    assert.deepStrictEqual(flattenSource('just text'), [
      {
        path: '', value: 'just text', type: 'string', collapsed: false,
      },
    ]);
    assert.deepStrictEqual(flattenSource(7), [
      {
        path: '', value: 7, type: 'number', collapsed: false,
      },
    ]);
    assert.deepStrictEqual(flattenSource(null), [
      {
        path: '', value: null, type: 'null', collapsed: false,
      },
    ]);
    const arrayCells = flattenSource([{ a: 1 }]);
    assert.strictEqual(arrayCells[0].path, '');
    assert.strictEqual(arrayCells[0].type, 'array');
    assert.strictEqual(arrayCells[0].collapsed, true);
  });
});

describe('_source preservation in normalize', () => {
  it('keeps _source on search hits, undefined when absent', () => {
    const payload = searchPayload([{ title: 'a' }, undefined, null]);
    assert.deepStrictEqual(payload.hits[0].source, { title: 'a' });
    assert.strictEqual(payload.hits[1].source, undefined);
    assert.strictEqual(payload.hits[2].source, null);
  });

  it('keeps _source on _msearch hits', () => {
    const payload = normalizeExplainPayload({
      responses: [
        { hits: { hits: [{ _id: '1', _source: { title: 'a' } }] } },
        { error: { type: 'x', reason: 'y' }, status: 400 },
        { hits: { hits: [{ _id: '2', _source: { title: 'b' } }] } },
      ],
    });
    assert.deepStrictEqual(payload.hits.map((hit) => hit.source), [{ title: 'a' }, { title: 'b' }]);
  });

  it('keeps _source on the single-document _explain response', () => {
    const payload = normalizeExplainPayload({
      _index: 'articles',
      _id: 'doc-1',
      matched: true,
      _source: { title: 'a' },
      explanation: { value: 1.5, description: 'weight(title:a)', details: [] },
    });
    assert.deepStrictEqual(payload.hits[0].source, { title: 'a' });
  });

  it('still strips _source from share text by default', () => {
    const raw = { hits: { hits: [{ _id: '1', _source: { title: 'secret' } }] } };
    assert.ok(!buildShareText(raw).includes('secret'));
    assert.ok(buildShareText(raw, { includeSource: true }).includes('secret'));
  });
});

describe('inferSourceColumns', () => {
  it('unions fields across hits with frequency, types, and examples', () => {
    const payload = searchPayload([
      { title: 'a', views: 10, tags: ['x'] },
      { title: 'b', views: 'many' },
      { title: 'c', extra: true },
      undefined,
    ]);
    const { columns, hitsWithSource, totalHitCount } = inferSourceColumns(payload);
    assert.strictEqual(hitsWithSource, 3);
    assert.strictEqual(totalHitCount, 4);
    assert.deepStrictEqual(
      columns.map((column) => column.path),
      ['title', 'views', 'extra', 'tags']
    );

    const [title, views, extra, tags] = columns;
    assert.strictEqual(title.hitCount, 3);
    assert.strictEqual(title.frequency, 1);
    assert.strictEqual(title.type, 'string');
    assert.strictEqual(title.example, 'a');
    assert.strictEqual(title.exampleHitIndex, 0);

    // Same field, different JSON types across documents: both are reported,
    // most common first (tie broken alphabetically).
    assert.deepStrictEqual(views.types, ['number', 'string']);
    assert.deepStrictEqual(views.typeCounts, { number: 1, string: 1 });
    assert.strictEqual(views.hitCount, 2);
    assert.ok(Math.abs(views.frequency - 2 / 3) < 1e-9);

    assert.strictEqual(extra.hitCount, 1);
    assert.strictEqual(tags.type, 'array');
    assert.deepStrictEqual(tags.elementTypes, ['string']);
    assert.strictEqual(tags.collapsed, false);
  });

  it('sorts by hit count descending, ties by path ascending', () => {
    const payload = searchPayload([
      { zebra: 1, apple: 1, mango: 1 },
      { zebra: 2, apple: 2 },
      { zebra: 3 },
    ]);
    assert.deepStrictEqual(
      inferSourceColumns(payload).columns.map((column) => column.path),
      ['zebra', 'apple', 'mango']
    );

    const tied = searchPayload([{ b: 1, a: 1, c: 1 }]);
    assert.deepStrictEqual(
      inferSourceColumns(tied).columns.map((column) => column.path),
      ['a', 'b', 'c']
    );
  });

  it('prefers a non-null example and flags collapsed columns', () => {
    const payload = searchPayload([
      { note: null, variants: [{ name: 'a' }] },
      { note: 'hello', variants: [] },
    ]);
    const { columns } = inferSourceColumns(payload);
    const note = columns.find((column) => column.path === 'note');
    assert.strictEqual(note.example, 'hello');
    assert.strictEqual(note.exampleHitIndex, 1);
    assert.deepStrictEqual(note.types, ['null', 'string']);
    const variants = columns.find((column) => column.path === 'variants');
    assert.strictEqual(variants.collapsed, true);
    assert.deepStrictEqual(variants.elementTypes, ['object']);
  });

  it('caps columns and reports the hidden ones by path', () => {
    const payload = searchPayload([
      { a: 1, b: 1, c: 1, d: 1 },
      { a: 2, b: 2, c: 2 },
      { a: 3, b: 3 },
    ]);
    const capped = inferSourceColumns(payload, { maxColumns: 2 });
    assert.deepStrictEqual(capped.columns.map((column) => column.path), ['a', 'b']);
    assert.deepStrictEqual(capped.hiddenColumns.map((column) => column.path), ['c', 'd']);
    assert.strictEqual(capped.totalColumnCount, 4);

    const uncapped = inferSourceColumns(payload, { maxColumns: null });
    assert.strictEqual(uncapped.columns.length, 4);
    assert.strictEqual(uncapped.hiddenColumns.length, 0);
  });

  it('handles hits without any _source', () => {
    const payload = searchPayload([undefined, undefined]);
    const result = inferSourceColumns(payload);
    assert.deepStrictEqual(result.columns, []);
    assert.strictEqual(result.hitsWithSource, 0);
    assert.strictEqual(result.totalHitCount, 2);
  });
});

describe('buildSourceTable', () => {
  it('aligns cells to columns with null for missing fields', () => {
    const payload = searchPayload([
      { title: 'a', author: { name: 'Kim' } },
      { title: 'b' },
      undefined,
    ]);
    const table = buildSourceTable(payload);
    assert.deepStrictEqual(
      table.columns.map((column) => column.path),
      ['title', 'author.name']
    );
    assert.strictEqual(table.rows.length, 3);
    assert.deepStrictEqual(
      table.rows.map((row) => [row.id, row.hasSource, row.cells.map((cell) => (cell ? cell.value : null))]),
      [
        ['doc-1', true, ['a', 'Kim']],
        ['doc-2', true, ['b', null]],
        ['doc-3', false, [null, null]],
      ]
    );
    assert.strictEqual(table.hitsWithSource, 2);
    assert.strictEqual(table.hiddenColumnCount, 0);
  });

  it('keeps response origin on rows for _msearch payloads', () => {
    const payload = normalizeExplainPayload({
      responses: [
        { hits: { hits: [{ _id: '1', _source: { title: 'a' } }] } },
        { hits: { hits: [{ _id: '2', _source: { title: 'b' } }] } },
      ],
    });
    const table = buildSourceTable(payload);
    assert.deepStrictEqual(table.rows.map((row) => row.responseIndex), [0, 1]);
    assert.deepStrictEqual(
      table.rows.map((row) => row.cells[0].value),
      ['a', 'b']
    );
  });

  it('reports hidden columns past the cap while rows stay aligned', () => {
    const payload = searchPayload([{ a: 1, b: 2, c: 3 }]);
    const table = buildSourceTable(payload, { maxColumns: 2 });
    assert.strictEqual(table.totalColumnCount, 3);
    assert.strictEqual(table.hiddenColumnCount, 1);
    assert.deepStrictEqual(table.hiddenColumns.map((column) => column.path), ['c']);
    assert.strictEqual(table.rows[0].cells.length, 2);
  });
});
