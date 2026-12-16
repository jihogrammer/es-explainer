const { stripDocumentSource, buildShareText } = require('../lib/normalizeExplain');
const { describe, it } = require('node:test');
const assert = require('node:assert');

function responseWithSource() {
  return {
    took: 3,
    hits: {
      total: { value: 2, relation: 'eq' },
      hits: [
        {
          _index: 'articles',
          _id: '1234',
          _score: 1.5,
          _source: { title: 'Customer contract 2019', author: 'kim' },
          _explanation: { value: 1.5, description: 'sum of:', details: [] },
        },
        {
          _index: 'articles',
          _id: '5678',
          _score: 0.4,
          _source: { title: 'Internal memo', author: 'lee' },
          _explanation: { value: 0.4, description: 'max of:', details: [] },
        },
      ],
    },
  };
}

describe('stripDocumentSource', () => {
  it('removes _source from every hit while keeping the rest of the response', () => {
    const raw = responseWithSource();
    const stripped = stripDocumentSource(raw);

    assert.strictEqual(stripped.hits.hits.length, 2);
    assert.ok(!('_source' in stripped.hits.hits[0]));
    assert.ok(!('_source' in stripped.hits.hits[1]));
    assert.strictEqual(stripped.hits.hits[0]._id, '1234');
    assert.strictEqual(stripped.hits.hits[0]._score, 1.5);
    assert.ok(stripped.hits.hits[0]._explanation);
    assert.deepStrictEqual(stripped.hits.total, { value: 2, relation: 'eq' });
    assert.strictEqual(stripped.took, 3);
  });

  it('does not mutate the caller payload', () => {
    const raw = responseWithSource();
    stripDocumentSource(raw);
    assert.strictEqual(raw.hits.hits[0]._source.title, 'Customer contract 2019');
    assert.strictEqual(raw.hits.hits[1]._source.author, 'lee');
  });

  it('returns bare explain objects and other shapes untouched', () => {
    const bare = { value: 1, description: 'sum of:', details: [] };
    assert.strictEqual(stripDocumentSource(bare), bare);
    assert.strictEqual(stripDocumentSource(null), null);
    assert.strictEqual(stripDocumentSource({ hits: { hits: 'nope' } }).hits.hits, 'nope');
  });
});

describe('buildShareText', () => {
  it('minifies the response and leaves document _source out by default', () => {
    const text = buildShareText(responseWithSource());

    assert.ok(!text.includes('\n'));
    assert.ok(!text.includes('_source'));
    assert.ok(!text.includes('Customer contract'));
    assert.ok(text.includes('"_id":"1234"'));
    assert.ok(text.length < JSON.stringify(responseWithSource(), null, 2).length);
  });

  it('keeps _source when the user asks for it', () => {
    const text = buildShareText(responseWithSource(), { includeSource: true });

    assert.ok(text.includes('"_source"'));
    assert.ok(text.includes('Customer contract'));
    assert.ok(!text.includes('\n'));
  });

  it('round-trips to an equivalent payload for the explain view', () => {
    const raw = responseWithSource();
    const text = buildShareText(raw);
    const restored = JSON.parse(text);

    assert.strictEqual(restored.hits.hits[0]._explanation.description, 'sum of:');
    assert.strictEqual(restored.hits.hits[1]._id, '5678');
  });
});

describe('stripDocumentSource across input shapes', () => {
  const secret = 'Customer contract 2019';

  it('strips _source inside _msearch sub-responses', () => {
    const raw = {
      responses: [
        { hits: { hits: [{ _id: '1', _source: { title: secret } }] } },
        { error: { type: 'parsing_exception' }, status: 400 },
        { hits: { hits: [{ _id: '2', _source: { title: 'Internal memo' } }] } },
      ],
    };
    const text = buildShareText(raw);
    assert.ok(!text.includes('_source'));
    assert.ok(!text.includes(secret));
    assert.ok(!text.includes('Internal memo'));
    assert.ok(text.includes('parsing_exception'), 'failed entries survive');
    assert.strictEqual(raw.responses[0].hits.hits[0]._source.title, secret, 'no mutation');
  });

  it('strips _source from _explain responses and single hits', () => {
    const explain = {
      _index: 'articles', _id: '104', matched: true,
      _source: { title: secret },
      explanation: { value: 1, description: 'sum of:', details: [] },
    };
    assert.ok(!buildShareText(explain).includes(secret));

    const singleHit = { _index: 'articles', _id: '9', _score: 1, _source: { title: secret } };
    const text = buildShareText(singleHit);
    assert.ok(!text.includes('_source'), 'single hit without _explanation is stripped too');
    assert.ok(!text.includes(secret));
  });

  it('strips _source nested in aggregations', () => {
    const raw = {
      aggregations: {
        top: { hits: { hits: [{ _id: '1', _source: { title: secret } }] } },
      },
      hits: { hits: [] },
    };
    assert.ok(!buildShareText(raw).includes(secret));
  });

  it('keeps _source everywhere when explicitly included', () => {
    const raw = { responses: [{ hits: { hits: [{ _id: '1', _source: { title: secret } }] } }] };
    assert.ok(buildShareText(raw, { includeSource: true }).includes(secret));
  });
});
