(function () {
  const baseExplain = {
    value: 1.5053161,
    description: 'sum of:',
    details: [
      {
        value: 0.5053161,
        description: 'weight(title:elasticsearch in 1234) [PerFieldSimilarity], result of:',
        details: [
          {
            value: 0.5053161,
            description: 'score(doc=1234,freq=1.0 = termFreq=1.0), product of:',
            details: [
              {
                value: 0.30685282,
                description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
                details: [],
              },
              {
                value: 1.6467699,
                description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:',
                details: [],
              },
            ],
          },
        ],
      },
      {
        value: 1,
        description: 'match on field title, product of:',
        details: [
          { value: 1, description: 'constant score', details: [] },
          { value: 1, description: 'field boost', details: [] },
        ],
      },
    ],
  };

  const phraseExplain = {
    value: 2.2386155,
    description: 'sum of:',
    details: [
      {
        value: 1.642298,
        description: 'weight(body:"search explain" in 42) [PerFieldSimilarity], result of:',
        details: [
          { value: 2.3025851, description: 'idf, sum of phrase term statistics', details: [] },
          { value: 0.713228, description: 'tfNorm, phrase frequency adjusted by field length', details: [] },
        ],
      },
      {
        value: 0.5963175,
        description: 'function score, product of:',
        details: [
          { value: 0.75, description: 'freshness decay for published_at', details: [] },
          { value: 0.79509, description: 'popularity field value factor', details: [] },
        ],
      },
    ],
  };

  const missingExplain = {
    value: 0.2876821,
    description: 'max of:',
    details: [
      {
        value: 0.2876821,
        description: 'weight(tags:observability in 77) [PerFieldSimilarity], result of:',
        details: [
          { value: 0.2876821, description: 'idf, single rare tag match', details: [] },
        ],
      },
    ],
  };

  const advanced = 'Advanced / Test Fixtures';

  const curatedSamples = [
    {
      id: 'search-basics',
      label: 'BM25 · search basics (title and body)',
      group: advanced,
      description: 'Two explained hits from a query over title and body fields.',
      payload: {
        took: 7,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          total: { value: 2, relation: 'eq' },
          max_score: 1.5053161,
          hits: [
            {
              _index: 'articles',
              _id: '1234',
              _score: 1.5053161,
              _source: { title: 'Elasticsearch explain API basics' },
              _explanation: baseExplain,
            },
            {
              _index: 'articles',
              _id: '5678',
              _score: 0.2876821,
              _source: { title: 'Observability query notes' },
              _explanation: missingExplain,
            },
          ],
        },
      },
    },
    {
      id: 'phrase-function-score',
      label: 'phrase · boosted by function score',
      group: advanced,
      description: 'A phrase match boosted by freshness and popularity scoring.',
      payload: {
        took: 11,
        timed_out: false,
        _shards: { total: 2, successful: 2, skipped: 0, failed: 0 },
        hits: {
          total: { value: 3, relation: 'eq' },
          max_score: 2.2386155,
          hits: [
            {
              _index: 'docs',
              _id: '42',
              _score: 2.2386155,
              _source: { title: 'Understanding search explain output' },
              _explanation: phraseExplain,
            },
            {
              _index: 'docs',
              _id: '43',
              _score: 1.5053161,
              _source: { title: 'Elasticsearch explain API basics' },
              _explanation: baseExplain,
            },
            {
              _index: 'docs',
              _id: '44',
              _score: 0.91,
              _source: { title: 'Stored without explain details' },
            },
          ],
        },
      },
    },
    {
      id: 'explain-endpoint-matched',
      label: '_explain · one document, matched',
      group: advanced,
      description:
        'A single-document GET /{index}/_explain/{id} response (Elasticsearch and OpenSearch share this shape): matched, with the explanation as the root. The matched badge sits next to the _id, and the boost simulator, heatmap, and icicle all work on the one hit.',
      payload: {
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
      },
    },
    {
      id: 'msearch-two-queries',
      label: '_msearch · two queries, one failed',
      group: advanced,
      description:
        'A POST /_msearch response: two queries answered at once, a third failed and was skipped. Hits keep a response badge showing which query they came from, and the simulator, heatmap, and icicle work across all of them.',
      payload: {
        took: 9,
        responses: [
          {
            took: 5,
            timed_out: false,
            _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
            hits: {
              total: { value: 1, relation: 'eq' },
              max_score: 1.5053161,
              hits: [
                {
                  _index: 'articles',
                  _id: '1234',
                  _score: 1.5053161,
                  _source: { title: 'Elasticsearch explain API basics' },
                  _explanation: baseExplain,
                },
              ],
            },
          },
          {
            took: 4,
            timed_out: false,
            _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
            hits: {
              total: { value: 1, relation: 'eq' },
              max_score: 0.2876821,
              hits: [
                {
                  _index: 'articles',
                  _id: '5678',
                  _score: 0.2876821,
                  _source: { title: 'Observability query notes' },
                  _explanation: missingExplain,
                },
              ],
            },
          },
          {
            error: {
              root_cause: [
                { type: 'parsing_exception', reason: 'Unknown key [explainn] for a START_OBJECT in [query].' },
              ],
              type: 'parsing_exception',
              reason: 'Unknown key [explainn] for a START_OBJECT in [query].',
            },
            status: 400,
          },
        ],
      },
    },
    {
      id: 'search-without-explain',
      label: 'search · no explain (guidance)',
      group: advanced,
      description:
        'What a response looks like when the search ran without "explain": true — hits but no explanations. Instead of an empty success, the page says what to add to the request and offers the fragment to copy.',
      payload: {
        took: 3,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          total: { value: 2, relation: 'eq' },
          max_score: 1.5053161,
          hits: [
            {
              _index: 'articles',
              _id: '1234',
              _score: 1.5053161,
              _source: { title: 'Elasticsearch explain API basics' },
            },
            {
              _index: 'articles',
              _id: '5678',
              _score: 0.2876821,
              _source: { title: 'Observability query notes' },
            },
          ],
        },
      },
    },
    {
      id: 'explain-endpoint-unmatched',
      label: '_explain · one document, not matched',
      group: advanced,
      description:
        'The document that never showed up in search: matched is false and the explanation says why. Paste an _explain response like this to debug a missing document instead of guessing which clause excluded it.',
      payload: {
        _index: 'articles',
        _id: 'article-105',
        matched: false,
        explanation: {
          value: 0,
          description: 'No matching clause',
          details: [],
        },
      },
    },
  ];

  const fixtures = Array.isArray(window.ES_EXPLAINER_FIXTURES)
    ? window.ES_EXPLAINER_FIXTURES
    : [];
  const scenarios = Array.isArray(window.ES_EXPLAINER_SCENARIOS)
    ? window.ES_EXPLAINER_SCENARIOS
    : [];

  // Quick scenarios come first so the picker opens on the examples a reader
  // can use immediately. Everything from the technical corpus keeps its own
  // file order and lands in "Advanced / Test Fixtures" below.
  window.ES_EXPLAINER_EXAMPLES = scenarios.concat(curatedSamples, fixtures);
})();
