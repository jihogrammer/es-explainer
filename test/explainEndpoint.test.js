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

// The shape both Elasticsearch and OpenSearch answer with for
// GET /{index}/_explain/{id}: _index/_id/matched plus `explanation`
// (not the `_explanation` a search hit carries).
function explainResponse(overrides) {
  return Object.assign({
    _index: 'articles',
    _id: 'article-104',
    matched: true,
    explanation: {
      value: 4.538692,
      description: 'weight(title:elasticsearch^3.0 in 104) [PerFieldSimilarity], result of:',
      details: [
        {
          value: 1.5128973,
          description: 'score(doc=104,freq=1.0 = termFreq=1.0), product of:',
          details: [
            {
              value: 2.0871,
              description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
              details: [],
            },
            {
              value: 0.7249,
              description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:',
              details: [],
            },
          ],
        },
        { value: 3, description: 'boost', details: [] },
      ],
    },
  }, overrides || {});
}

describe('_explain endpoint responses', () => {
  it('parses the Elasticsearch shape as one matched hit rooted at the explanation', () => {
    const payload = normalizeExplainPayload(explainResponse());

    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.hits.length, 1);
    assert.strictEqual(payload.selectedIndex, 0);

    const [hit] = payload.hits;
    assert.strictEqual(hit.indexName, 'articles');
    assert.strictEqual(hit.id, 'article-104');
    assert.strictEqual(hit.matched, true);
    assert.strictEqual(hit.hasExplanation, true);
    assert.strictEqual(hit.rootScore, 4.538692);
    // The endpoint sends no _score; the explanation value stands in for it.
    assert.strictEqual(hit.score, 4.538692);
    assert.strictEqual(hit.nodeCount, 5);
    assert.match(hit.rootDescription, /^weight\(title:elasticsearch/);
    assert.strictEqual(hit.normalized.tree.children.length, 2);
  });

  it('parses the OpenSearch documented example (value 3.5671005)', () => {
    const payload = normalizeExplainPayload({
      _index: 'kibana_sample_data_ecommerce',
      _id: 'EVz1Q3sBgg5eWQP6RSte',
      matched: true,
      explanation: {
        value: 3.5671005,
        description: 'weight(customer_first_name:mary in 1) [PerFieldSimilarity], result of:',
        details: [
          {
            value: 3.5671005,
            description: 'score(freq=1.0), computed as boost * idf * tf from:',
            details: [
              { value: 2.2, description: 'boost', details: [] },
              {
                value: 3.4100041,
                description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
                details: [
                  { value: 154, description: 'n, number of documents containing term', details: [] },
                  { value: 4675, description: 'N, total number of documents with field', details: [] },
                ],
              },
              {
                value: 0.47548598,
                description: 'tf, computed as freq / (freq + k1 * (1 - b + b * dl / avgdl)) from:',
                details: [
                  { value: 1.0, description: 'freq, occurrences of term within document', details: [] },
                  { value: 1.2, description: 'k1, term saturation parameter', details: [] },
                  { value: 0.75, description: 'b, length normalization parameter', details: [] },
                  { value: 1.0, description: 'dl, length of field', details: [] },
                  { value: 1.1206417, description: 'avgdl, average length of field', details: [] },
                ],
              },
            ],
          },
        ],
      },
    });

    assert.strictEqual(payload.kind, 'explain-response');
    const [hit] = payload.hits;
    assert.strictEqual(hit.indexName, 'kibana_sample_data_ecommerce');
    assert.strictEqual(hit.id, 'EVz1Q3sBgg5eWQP6RSte');
    assert.strictEqual(hit.matched, true);
    assert.strictEqual(hit.rootScore, 3.5671005);
    assert.strictEqual(hit.nodeCount, 12);
    assert.strictEqual(payload.selectedIndex, 0);
  });

  it('keeps a matched:false document selectable with its reason intact', () => {
    const payload = normalizeExplainPayload(explainResponse({
      _id: 'article-105',
      matched: false,
      explanation: { value: 0, description: 'No matching clause', details: [] },
    }));

    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.selectedIndex, 0);

    const [hit] = payload.hits;
    assert.strictEqual(hit.matched, false);
    assert.strictEqual(hit.hasExplanation, true);
    assert.strictEqual(hit.rootScore, 0);
    assert.strictEqual(hit.score, 0);
    assert.strictEqual(hit.nodeCount, 1);
    assert.strictEqual(hit.rootDescription, 'No matching clause');
    assert.strictEqual(hit.normalized.rows[0].description, 'No matching clause');
  });

  it('accepts the bare { matched, explanation } paste without _index/_id', () => {
    const payload = normalizeExplainPayload({
      matched: true,
      explanation: { value: 1.5, description: 'sum of:', details: [] },
    });

    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.hits[0].indexName, '(explain)');
    assert.strictEqual(payload.hits[0].id, '(no _id)');
    assert.strictEqual(payload.hits[0].rootScore, 1.5);
  });

  it('surfaces a malformed explanation instead of misparsing the wrapper', () => {
    const payload = normalizeExplainPayload(explainResponse({ explanation: 'nope' }));

    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.hits[0].hasExplanation, false);
    assert.ok(payload.hits[0].error.length > 0);
    assert.strictEqual(payload.selectedIndex, -1);
  });

  it('feeds the simulator, heatmap, and icicle as a one-hit payload', () => {
    const payload = normalizeExplainPayload(explainResponse());

    const fields = collectBoostFields(payload);
    assert.deepStrictEqual(fields.map((entry) => entry.field), ['title']);
    assert.strictEqual(fields[0].currentBoost, 3);

    const [simulated] = simulateBoost(payload, { title: 0 });
    assert.strictEqual(simulated.originalScore, 4.538692);
    assert.strictEqual(simulated.simulatedScore, 0);
    assert.strictEqual(simulated.simulatedRank, 1);

    const heatmap = buildClauseHeatmap(payload, simulateBoost(payload, { title: 1 }));
    assert.strictEqual(heatmap.rows.length, 1);
    assert.strictEqual(heatmap.rows[0].id, 'article-104');
    assert.ok(heatmap.columns.length >= 1);

    const layout = buildIcicleLayout(payload.hits[0].normalized, {
      nodeScores: simulated.nodeScores,
    });
    assert.ok(layout.cells.length >= 1);
    assert.strictEqual(layout.cells[0].score, 0);
  });

  it('keeps a matched:false payload usable in the one-hit views', () => {
    const payload = normalizeExplainPayload(explainResponse({
      matched: false,
      explanation: { value: 0, description: 'No matching clause', details: [] },
    }));

    assert.deepStrictEqual(collectBoostFields(payload), []);
    const [simulated] = simulateBoost(payload, {});
    assert.strictEqual(simulated.simulatedScore, 0);

    const heatmap = buildClauseHeatmap(payload, simulateBoost(payload, {}));
    assert.strictEqual(heatmap.rows.length, 1);

    const layout = buildIcicleLayout(payload.hits[0].normalized, {});
    assert.strictEqual(layout.cells.length, 1);
    assert.strictEqual(layout.cells[0].score, 0);
  });

  it('leaves _source out of share links for _explain responses too', () => {
    const raw = explainResponse({ _source: { title: 'Customer contract 2019' } });

    const stripped = stripDocumentSource(raw);
    assert.ok(!('_source' in stripped));
    assert.strictEqual(stripped.matched, true);
    assert.strictEqual(raw._source.title, 'Customer contract 2019', 'input is not mutated');

    const text = buildShareText(raw);
    assert.ok(!text.includes('_source'));
    assert.ok(!text.includes('Customer contract'));
    assert.ok(text.includes('"matched":true'));
  });

  it('does not change the older input shapes', () => {
    const explain = { value: 1.5, description: 'sum of:', details: [] };

    const search = normalizeExplainPayload({
      hits: { hits: [{ _index: 'articles', _id: 'a', _score: 1.5, _explanation: explain }] },
    });
    assert.strictEqual(search.kind, 'search-response');
    assert.strictEqual(search.hits[0].matched, null);

    const single = normalizeExplainPayload({ _id: 'a', _score: 1.5, _explanation: explain });
    assert.strictEqual(single.kind, 'single-hit');
    assert.strictEqual(single.hits[0].matched, null);

    const bare = normalizeExplainPayload(explain);
    assert.strictEqual(bare.kind, 'bare-explain');
    assert.strictEqual(bare.hits[0].matched, null);

    // A bare explain node whose children ride in an `explanation` map (the
    // legacy shape getChildSources supports) is still a node, not an
    // endpoint wrapper, even if it carries a matched flag of its own.
    const nodeWithMap = normalizeExplainPayload({
      value: 2,
      description: 'sum of:',
      matched: true,
      explanation: {
        a: { value: 1, description: 'constant score', details: [] },
        b: { value: 1, description: 'idf', details: [] },
      },
    });
    assert.strictEqual(nodeWithMap.kind, 'bare-explain');
    assert.strictEqual(nodeWithMap.hits[0].rootScore, 2);
    assert.strictEqual(nodeWithMap.hits[0].nodeCount, 3);
  });
});
