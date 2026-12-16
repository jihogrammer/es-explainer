const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  normalizeExplainPayload,
  collectBoostFields,
  simulateBoost,
  buildClauseHeatmap,
  buildIcicleLayout,
  stripDocumentSource,
  buildShareText,
} = require('../lib/normalizeExplain');

function explainedHit(id, score, field) {
  return {
    _index: 'articles',
    _id: id,
    _score: score,
    _source: { title: `Document ${id}` },
    _explanation: {
      value: score,
      description: 'sum of:',
      details: [
        {
          value: score,
          description: `weight(${field || 'title'}:elasticsearch^3.0 in ${id}) [PerFieldSimilarity], result of:`,
          details: [
            {
              value: score / 3,
              description: 'score(doc=1,freq=1.0 = termFreq=1.0), product of:',
              details: [
                { value: 2.0871, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:', details: [] },
                { value: 0.7249, description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:', details: [] },
              ],
            },
            { value: 3, description: 'boost', details: [] },
          ],
        },
      ],
    },
  };
}

function searchResponse(hits) {
  return {
    took: 5,
    timed_out: false,
    _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
    hits: { total: { value: hits.length, relation: 'eq' }, max_score: null, hits },
  };
}

describe('_msearch responses', () => {
  it('flattens hits across responses and tags each hit with its response', () => {
    const payload = normalizeExplainPayload({
      took: 5,
      responses: [
        searchResponse([explainedHit('1', 2.5), explainedHit('2', 1.5)]),
        searchResponse([explainedHit('3', 4.5, 'body')]),
      ],
    });

    assert.strictEqual(payload.kind, 'msearch-response');
    assert.strictEqual(payload.responseCount, 2);
    assert.deepStrictEqual(payload.failedResponses, []);
    assert.strictEqual(payload.hits.length, 3);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.id), ['1', '2', '3']);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.responseIndex), [0, 0, 1]);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.index), [0, 1, 2]);
    assert.ok(payload.hits.every((hit) => hit.hasExplanation));
    assert.strictEqual(payload.selectedIndex, 0);
  });

  it('skips failed sub-requests but reports how many and why', () => {
    const payload = normalizeExplainPayload({
      took: 5,
      responses: [
        searchResponse([explainedHit('1', 2.5)]),
        {
          error: {
            root_cause: [{ type: 'parsing_exception', reason: 'Unknown key [explainn]' }],
            type: 'parsing_exception',
            reason: 'Unknown key [explainn]',
          },
          status: 400,
        },
        searchResponse([explainedHit('2', 1.5)]),
      ],
    });

    assert.strictEqual(payload.kind, 'msearch-response');
    assert.strictEqual(payload.responseCount, 3);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.id), ['1', '2']);
    // The surviving hits keep their original response numbers, so the gap
    // where response 2 failed stays visible instead of renumbering.
    assert.deepStrictEqual(payload.hits.map((hit) => hit.responseIndex), [0, 2]);
    assert.strictEqual(payload.failedResponses.length, 1);
    assert.strictEqual(payload.failedResponses[0].responseIndex, 1);
    assert.strictEqual(payload.failedResponses[0].status, 400);
    assert.strictEqual(payload.failedResponses[0].type, 'parsing_exception');
    assert.match(payload.failedResponses[0].reason, /Unknown key/);
  });

  it('counts a malformed entry as failed instead of rejecting the paste', () => {
    const payload = normalizeExplainPayload({
      responses: [searchResponse([explainedHit('1', 2.5)]), { took: 1 }, null],
    });

    assert.strictEqual(payload.hits.length, 1);
    assert.strictEqual(payload.failedResponses.length, 2);
    assert.deepStrictEqual(
      payload.failedResponses.map((failure) => failure.responseIndex),
      [1, 2]
    );
  });

  it('feeds the simulator, heatmap, and icicle with hits from every response', () => {
    const payload = normalizeExplainPayload({
      responses: [
        searchResponse([explainedHit('1', 2.5)]),
        searchResponse([explainedHit('2', 4.5)]),
      ],
    });

    const fields = collectBoostFields(payload);
    assert.deepStrictEqual(fields.map((entry) => entry.field), ['title']);

    const simulated = simulateBoost(payload, { title: 0 });
    assert.deepStrictEqual(simulated.map((entry) => entry.simulatedScore), [0, 0]);

    const heatmap = buildClauseHeatmap(payload, simulateBoost(payload, { title: 1 }));
    assert.strictEqual(heatmap.rows.length, 2);

    const layout = buildIcicleLayout(payload.hits[1].normalized, {});
    assert.ok(layout.cells.length >= 1);
    assert.strictEqual(layout.cells[0].score, 4.5);
  });

  it('leaves _source out of share links for _msearch responses too', () => {
    const raw = {
      responses: [
        searchResponse([explainedHit('1', 2.5)]),
        { error: { type: 'parsing_exception', reason: 'bad' }, status: 400 },
      ],
    };

    const stripped = stripDocumentSource(raw);
    assert.ok(!('_source' in stripped.responses[0].hits.hits[0]));
    assert.strictEqual(raw.responses[0].hits.hits[0]._source.title, 'Document 1', 'input is not mutated');

    const text = buildShareText(raw);
    assert.ok(!text.includes('_source'));
    assert.ok(!text.includes('Document 1'));
    assert.ok(text.includes('"responses"'));
  });
});

describe('search responses without explanations', () => {
  it('still parses the hits so the overview can show what came back', () => {
    const payload = normalizeExplainPayload(searchResponse([
      { _index: 'articles', _id: '1', _score: 2.5, _source: { title: 'One' } },
      { _index: 'articles', _id: '2', _score: 1.5, _source: { title: 'Two' } },
    ]));

    assert.strictEqual(payload.kind, 'search-response');
    assert.strictEqual(payload.hits.length, 2);
    assert.strictEqual(payload.hits.filter((hit) => hit.hasExplanation).length, 0);
    assert.strictEqual(payload.selectedIndex, -1);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.responseIndex), [null, null]);
  });

  it('keeps _msearch hits without explanations selectable by nobody, not an error', () => {
    const payload = normalizeExplainPayload({
      responses: [
        searchResponse([{ _index: 'articles', _id: '1', _score: 2.5 }]),
        searchResponse([{ _index: 'articles', _id: '2', _score: 1.5 }]),
      ],
    });

    assert.strictEqual(payload.kind, 'msearch-response');
    assert.strictEqual(payload.hits.length, 2);
    assert.strictEqual(payload.selectedIndex, -1);
  });
});

describe('older input shapes after the _msearch change', () => {
  it('does not change search, _explain, single-hit, or bare explain parsing', () => {
    const explain = { value: 1.5, description: 'sum of:', details: [] };

    const search = normalizeExplainPayload(searchResponse([
      { _index: 'articles', _id: 'a', _score: 1.5, _explanation: explain },
    ]));
    assert.strictEqual(search.kind, 'search-response');
    assert.strictEqual(search.hits[0].responseIndex, null);

    const endpoint = normalizeExplainPayload({
      _index: 'articles', _id: 'a', matched: true, explanation: explain,
    });
    assert.strictEqual(endpoint.kind, 'explain-response');
    assert.strictEqual(endpoint.hits[0].responseIndex, null);

    const single = normalizeExplainPayload({ _id: 'a', _score: 1.5, _explanation: explain });
    assert.strictEqual(single.kind, 'single-hit');
    assert.strictEqual(single.hits[0].responseIndex, null);

    const bare = normalizeExplainPayload(explain);
    assert.strictEqual(bare.kind, 'bare-explain');
    assert.strictEqual(bare.hits[0].responseIndex, null);
  });
});
