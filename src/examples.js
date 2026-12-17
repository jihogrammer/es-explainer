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


  // A wide document for the Source Table column controls: 30 fields, some
  // missing from some hits, mixed types. Built here so the field list stays
  // readable instead of three hand-written 30-key objects.
  const wideFields = [
    'title', 'subtitle', 'slug', 'status', 'category', 'locale', 'author_name',
    'author_team', 'editor', 'published_at', 'updated_at', 'views', 'likes',
    'comments', 'rating', 'reading_minutes', 'word_count', 'featured',
    'paywalled', 'region', 'country', 'city', 'latitude', 'longitude',
    'price', 'currency', 'stock', 'sku', 'brand', 'channel',
  ];
  function wideSource(overrides, omit) {
    const source = {};
    wideFields.forEach((field, i) => {
      source[field] = `${field}-${i + 1}`;
    });
    Object.assign(source, {
      views: 12000, likes: 340, comments: 28, rating: 4.6,
      reading_minutes: 7, word_count: 4200, featured: true, paywalled: false,
      latitude: 37.5665, longitude: 126.978, price: 19000, stock: 42,
      published_at: '2026-12-01T09:00:00+09:00',
      updated_at: '2026-12-10T09:00:00+09:00',
    }, overrides || {});
    (omit || []).forEach((field) => { delete source[field]; });
    return source;
  }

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
      id: 'source-table-documents',
      label: '_source · documents as a table',
      group: advanced,
      description:
        'Hits with realistic document bodies: nested author fields flatten into author.name columns, scalar arrays stay in one cell, object arrays (variants) expand in place, and fields only some documents carry (subtitle, rating) line up as columns with absent cells. Select a row and the explain views follow.',
      payload: {
        took: 6,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          total: { value: 4, relation: 'eq' },
          max_score: 2.2386155,
          hits: [
            {
              _index: 'articles',
              _id: 'article-201',
              _score: 2.2386155,
              _source: {
                title: 'Ranking with BM25 in production search',
                subtitle: 'Field boosts, length norms, and the explain tree',
                author: { name: 'Kim Jiho', team: 'search-platform' },
                tags: ['search', 'bm25', 'relevance'],
                views: 18420,
                rating: 4.8,
                published: true,
                variants: [
                  { lang: 'ko', length: 4200 },
                  { lang: 'en', length: 5100 },
                ],
              },
              _explanation: phraseExplain,
            },
            {
              _index: 'articles',
              _id: 'article-202',
              _score: 1.5053161,
              _source: {
                title: 'Elasticsearch explain API basics',
                author: { name: 'Lee Minjun', team: 'search-platform' },
                tags: ['elasticsearch', 'explain'],
                views: 9320,
                rating: null,
                published: true,
              },
              _explanation: baseExplain,
            },
            {
              _index: 'articles',
              _id: 'article-203',
              _score: 0.91,
              _source: {
                title: 'Draft: location-aware ranking notes',
                subtitle: 'Geo distance as a function score',
                author: { name: 'Park Sora' },
                tags: ['geo', 'ranking'],
                views: 312,
                published: false,
                variants: [{ lang: 'ko', length: 1800 }],
              },
            },
            {
              _index: 'articles',
              _id: 'article-204',
              _score: 0.2876821,
              _source: {
                title: 'Observability query notes',
                author: { name: 'Kim Jiho', team: 'platform' },
                tags: ['observability'],
                views: 1204,
                rating: 3.9,
                published: true,
              },
              _explanation: missingExplain,
            },
          ],
        },
      },
    },
    {
      id: 'source-table-wide',
      label: '_source · wide documents (30 fields)',
      group: advanced,
      description:
        'Three documents with 30 _source fields each, a few missing per hit. Use Columns to hide fields, click a header to sort (nulls and absent fields stay last), and Filter to find rows by any value.',
      payload: {
        took: 8,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          total: { value: 3, relation: 'eq' },
          max_score: 2.2386155,
          hits: [
            {
              _index: 'catalog',
              _id: 'wide-1',
              _score: 2.2386155,
              _source: wideSource({ title: 'Seoul search guide', views: 52100, rating: 4.9, city: 'Seoul' }),
              _explanation: phraseExplain,
            },
            {
              _index: 'catalog',
              _id: 'wide-2',
              _score: 1.5053161,
              _source: wideSource(
                { title: 'Busan location notes', views: 8300, rating: null, city: 'Busan', featured: false },
                ['subtitle', 'editor', 'sku']
              ),
              _explanation: baseExplain,
            },
            {
              _index: 'catalog',
              _id: 'wide-3',
              _score: 0.2876821,
              _source: wideSource(
                { title: 'Incheon airport transfer', views: 19750, rating: 4.2, city: 'Incheon' },
                ['brand', 'channel']
              ),
              _explanation: missingExplain,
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
      id: 'aggregations-size-zero',
      label: 'aggregations · size:0 bucket tables',
      group: advanced,
      description:
        'An aggregation-only response (size: 0): no hits, so the bucket tables lead the page. Nested terms get their own table with ancestor keys, metric aggregations become columns, and the metadata strip shows took, total hits, and a failed shard.',
      payload: {
        took: 12,
        timed_out: false,
        _shards: { total: 3, successful: 2, skipped: 0, failed: 1 },
        hits: { total: { value: 128, relation: 'eq' }, max_score: null, hits: [] },
        aggregations: {
          by_category: {
            doc_count_error_upper_bound: 0,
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
                key: 'observability', doc_count: 44, avg_views: { value: 1204 },
                by_team: { buckets: [{ key: 'platform', doc_count: 44 }] },
              },
            ],
          },
          views_percentiles: { values: { '50.0': 312, '95.0': 18420 } },
          total_views: { value: 812340 },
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
