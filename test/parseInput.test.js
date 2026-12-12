const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  parseExplainInput,
  cleanJsonText,
  normalizeExplainPayload,
  ParseInputError,
} = require('../lib/normalizeExplain');

function payloadOf(text) {
  const { raw } = parseExplainInput(text);
  return normalizeExplainPayload(raw);
}

const explain = {
  value: 1.5,
  description: 'sum of:',
  details: [
    { value: 1, description: 'constant score', details: [] },
    { value: 0.5, description: 'idf', details: [] },
  ],
};

describe('parseExplainInput', () => {
  it('reads strict JSON exactly as before', () => {
    const text = JSON.stringify({ hits: { hits: [{ _id: 'a', _score: 1, _explanation: explain }] } }, null, 2);
    const { raw, notes } = parseExplainInput(text);
    assert.deepStrictEqual(raw.hits.hits[0]._explanation, explain);
    assert.deepStrictEqual(notes, { comments: 0, requestLines: 0, trailingCommas: 0 });
  });

  it('reads a Dev Tools paste with comments, a request line, and a trailing comma', () => {
    const response = {
      took: 3,
      hits: { hits: [{ _index: 'articles', _id: '1234', _score: 1.5, _explanation: explain }] },
    };
    const text = [
      '# which document won?',
      'GET articles/_search',
      JSON.stringify(response, null, 2).replace(/\n}$/, ',\n}'),
      '',
    ].join('\n');

    const { raw, notes } = parseExplainInput(text);
    assert.deepStrictEqual(raw, response);
    assert.deepStrictEqual(notes, { comments: 1, requestLines: 1, trailingCommas: 1 });

    const cleanedPayload = normalizeExplainPayload(raw);
    const strictPayload = normalizeExplainPayload(JSON.parse(JSON.stringify(response)));
    assert.deepStrictEqual(
      cleanedPayload.hits.map((hit) => [hit.id, hit.rootScore, hit.nodeCount]),
      strictPayload.hits.map((hit) => [hit.id, hit.rootScore, hit.nodeCount])
    );
  });

  it('reads a query body pasted on its own as a Dev Tools command and explains it is a request', () => {
    const text = [
      '# which document won?',
      'GET articles/_search',
      '{',
      '  "query": { "match": { "title": "elasticsearch" } },',
      '  "explain": true',
      '}',
      '',
    ].join('\n');

    const { raw, notes } = parseExplainInput(text);
    assert.deepStrictEqual(raw, {
      query: { match: { title: 'elasticsearch' } },
      explain: true,
    });
    assert.strictEqual(notes.comments, 1);
    assert.strictEqual(notes.requestLines, 1);
    assert.throws(() => normalizeExplainPayload(raw), /search request, not a response/);
  });

  it('accepts a request line with a query string and an indented comment', () => {
    const text = ['   POST _search?pretty=true', '  # body follows', '{"size": 1}'].join('\n');
    const { raw, notes } = parseExplainInput(text);
    assert.deepStrictEqual(raw, { size: 1 });
    assert.strictEqual(notes.comments, 1);
    assert.strictEqual(notes.requestLines, 1);
  });

  it('drops trailing commas before a closing brace or bracket', () => {
    const text = ['{', '  "a": [1, 2,],', '  "b": {"c": 1,},', '}'].join('\n');
    const { raw, notes } = parseExplainInput(text);
    assert.deepStrictEqual(raw, { a: [1, 2], b: { c: 1 } });
    assert.strictEqual(notes.trailingCommas, 3);
  });

  it('keeps slashes, hashes, and trailing-comma shapes inside strings', () => {
    const text = JSON.stringify({
      description: 'weight(url:http://example.com/a#b//c), result of:',
      note: 'ends with ,} inside a string',
    });
    const { raw, notes } = parseExplainInput(text);
    assert.strictEqual(raw.description, 'weight(url:http://example.com/a#b//c), result of:');
    assert.strictEqual(raw.note, 'ends with ,} inside a string');
    assert.deepStrictEqual(notes, { comments: 0, requestLines: 0, trailingCommas: 0 });
  });

  it('strips a byte-order mark', () => {
    const { raw } = parseExplainInput('\uFEFF{"a": 1}');
    assert.deepStrictEqual(raw, { a: 1 });
  });

  it('reads a single hit object as a one-hit payload', () => {
    const text = JSON.stringify({
      _index: 'articles',
      _id: '1234',
      _score: 1.5,
      _source: { title: 'kept out of links' },
      _explanation: explain,
    });

    const payload = payloadOf(text);
    assert.strictEqual(payload.kind, 'single-hit');
    assert.strictEqual(payload.hits.length, 1);
    assert.strictEqual(payload.hits[0].id, '1234');
    assert.strictEqual(payload.hits[0].indexName, 'articles');
    assert.strictEqual(payload.hits[0].hasExplanation, true);
    assert.strictEqual(payload.hits[0].rootScore, 1.5);
    assert.strictEqual(payload.selectedIndex, 0);
  });

  it('still reads a bare explain object and a bare _explanation map', () => {
    assert.strictEqual(payloadOf(JSON.stringify(explain)).kind, 'bare-explain');
    const wrapped = payloadOf(JSON.stringify({ _explanation: explain }));
    assert.strictEqual(wrapped.kind, 'single-hit');
    assert.strictEqual(wrapped.hits[0].rootScore, 1.5);
  });

  it('reads a Dev Tools paste that holds a single hit', () => {
    const text = [
      '# hit 3 of the response',
      'GET _search',
      '{ "_id": "42", "_score": 2.2, "_explanation": {"value": 2.2, "description": "sum of:", "details": []} }',
    ].join('\n');

    const payload = payloadOf(text);
    assert.strictEqual(payload.kind, 'single-hit');
    assert.strictEqual(payload.hits[0].id, '42');
  });

  it('reports the line and column of a malformed paste', () => {
    const text = ['{', '  "hits": { "total": 3 }', '  "took": 2', '}'].join('\n');
    assert.throws(
      () => parseExplainInput(text),
      (error) => {
        assert.ok(error instanceof ParseInputError);
        assert.strictEqual(error.line, 3);
        assert.ok(error.column >= 1);
        assert.match(error.message, /^Line 3, column \d+: /);
        assert.match(error.reason, /Expected ',' or '}'/);
        assert.strictEqual(error.source, '  "took": 2');
        return true;
      }
    );
  });

  it('points at the closing brace when a value is missing', () => {
    const text = '{\n  "a": \n}';
    assert.throws(
      () => parseExplainInput(text),
      (error) => {
        assert.strictEqual(error.line, 3);
        assert.match(error.message, /^Line 3, column \d+: /);
        assert.doesNotMatch(error.message, /is not valid JSON/);
        return true;
      }
    );
  });

  it('explains a paste that stops before the JSON is closed', () => {
    assert.throws(
      () => parseExplainInput('{\n  "hits": {\n    "hits": [\n      { "_id": "1" }'),
      (error) => {
        assert.match(error.hint, /missing } or \]/);
        assert.strictEqual(error.line, 4);
        return true;
      }
    );
  });

  it('says so when the paste has no body at all', () => {
    assert.throws(
      () => parseExplainInput('# only a comment\nGET _search'),
      (error) => {
        assert.strictEqual(error.line, 1);
        assert.match(error.message, /No JSON body/);
        return true;
      }
    );
  });

  it('does not drop a request line that appears inside a string', () => {
    const text = JSON.stringify({ description: 'GET _search' });
    const { raw, notes } = parseExplainInput(text);
    assert.strictEqual(raw.description, 'GET _search');
    assert.strictEqual(notes.requestLines, 0);
  });
});

describe('cleanJsonText', () => {
  it('keeps the length and line breaks of the input', () => {
    const text = '# note\nGET _search\n{"a": 1,}\n';
    const { text: cleaned } = cleanJsonText(text);
    assert.strictEqual(cleaned.length, text.length);
    assert.strictEqual(cleaned.split('\n').length, text.split('\n').length);
  });
});
