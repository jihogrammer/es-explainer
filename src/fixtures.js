// src/fixtures.js
/**
 * Sample corpus for the picker.
 *
 * The ticket that asked for this (issue #8) pointed at
 * `~/workspace/es-explainer-old/test/fixtures`, a local directory that never
 * existed in this repository and is not reachable anywhere else. This file is
 * the rebuilt corpus: the same operator families and response shapes as real
 * Elasticsearch explain output (7.x and 8.x wording), bundled locally so the
 * page keeps working without any network fetch.
 *
 * Each entry is `{ id, label, group, description, payload }`. A payload is a
 * full search response or a bare explain object, exactly what a user pastes.
 *
 * Every fixture sits in the "Advanced / Test Fixtures" optgroup, below the
 * quick scenarios in src/scenarios.js. The label prefix keeps the operator
 * family readable now that the picker shows one long group.
 */
(function () {
  const advanced = 'Advanced / Test Fixtures';

  function idf(value) {
    return {
      value,
      description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:',
      details: [],
    };
  }

  function tfNorm(value) {
    return {
      value,
      description: 'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:',
      details: [],
    };
  }

  function perFieldSimilarity(field, term, id, idfValue, tfValue) {
    return {
      value: round6(idfValue * tfValue),
      description: `weight(${field}:${term} in ${id}) [PerFieldSimilarity], result of:`,
      details: [
        {
          value: round6(idfValue * tfValue),
          description: `score(doc=${id},freq=1.0 = termFreq=1.0), product of:`,
          details: [idf(idfValue), tfNorm(tfValue)],
        },
      ],
    };
  }

  function round6(value) {
    return Math.round(value * 1000000) / 1000000;
  }

  function searchResponse(hits, extra) {
    return Object.assign(
      {
        took: 7,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: {
          total: { value: hits.length, relation: 'eq' },
          max_score: hits.reduce((top, hit) => (typeof hit._score === 'number' ? Math.max(top, hit._score) : top), 0) || null,
          hits,
        },
      },
      extra || {}
    );
  }

  function hit(indexName, id, score, source, explanation) {
    const row = { _index: indexName, _id: String(id), _score: score, _source: source };
    if (explanation !== undefined) row._explanation = explanation;
    return row;
  }

  const fixtures = [
    {
      id: 'fixture-bm25-term',
      label: 'BM25 · single term',
      group: advanced,
      description: 'Term query: a field weight wrapping idf × tfNorm, pasted as a bare explain object.',
      payload: perFieldSimilarity('title', 'elasticsearch', 41, 0.2876821, 1.0),
    },
    {
      id: 'fixture-bm25-two-terms',
      label: 'BM25 · two terms summed',
      group: advanced,
      description: 'A two-term query whose per-field similarity scores are added by a `sum of:` node.',
      payload: searchResponse([
        hit(
          'articles',
          '1234',
          1.5225,
          { title: 'Elasticsearch explain output, part 1' },
          {
            value: 1.5225,
            description: 'sum of:',
            details: [
              perFieldSimilarity('title', 'elasticsearch', 1234, 0.2876821, 1.6468),
              perFieldSimilarity('body', 'explain', 1234, 0.1053605, 1.0986),
            ],
          }
        ),
      ]),
    },
    {
      id: 'fixture-bm25-phrase',
      label: 'BM25 · phrase match',
      group: advanced,
      description: 'Phrase query scoring with phraseFreq, the shape that most often confuses readers.',
      payload: {
        value: 1.8723,
        description: 'weight(body:"search explain" in 12) [PerFieldSimilarity], result of:',
        details: [
          {
            value: 1.8723,
            description: 'score(doc=12,freq=1.0 = phraseFreq=1.0), product of:',
            details: [
              {
                value: 1.0116,
                description: 'idf, sum of:',
                details: [
                  { value: 0.5877867, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:', details: [] },
                  { value: 0.4238634, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:', details: [] },
                ],
              },
              { value: 1.8507, description: 'tfNorm, computed as (phraseFreq * (k1 + 1)) / (phraseFreq + k1 * (1 - b + b * dl / avgdl)) from:', details: [] },
            ],
          },
        ],
      },
    },
    {
      id: 'fixture-multi-field-dis-max',
      label: 'dis_max · multi-field tie breaker',
      group: advanced,
      description: 'Multi-match across two fields: the best field wins and a tie breaker adds a share of the rest.',
      payload: searchResponse([
        hit(
          'articles',
          '77',
          1.6094,
          { title: 'Search relevance', body: 'Elasticsearch ranking explained' },
          {
            value: 1.6094,
            description: 'max of:',
            details: [
              perFieldSimilarity('title', 'elasticsearch', 77, 0.2876821, 5.594),
              perFieldSimilarity('body', 'elasticsearch', 77, 0.2876821, 4.184),
              {
                value: 0.1255,
                description: 'product of:',
                details: [
                  { value: 1.2039, description: 'minimum score across fields', details: [] },
                  { value: 0.1, description: 'tie breaker multiplier', details: [] },
                ],
              },
            ],
          }
        ),
      ]),
    },

    {
      id: 'fixture-bool-should',
      label: 'bool · should clauses summed',
      group: advanced,
      description: 'A bool query with two should clauses: both term scores are added together.',
      payload: searchResponse([
        hit(
          'catalog',
          'a-19',
          0.6931,
          { name: 'Wireless keyboard', tags: ['search', 'input'] },
          {
            value: 0.6931,
            description: 'sum of:',
            details: [
              { value: 0.4055, description: 'weight(name:keyboard in 19) [PerFieldSimilarity], result of:', details: [
                { value: 0.4055, description: 'score(doc=19,freq=1.0 = termFreq=1.0), product of:', details: [
                  idf(0.4054651),
                  tfNorm(1),
                ] },
              ] },
              { value: 0.2877, description: 'weight(tags:input in 19) [PerFieldSimilarity], result of:', details: [
                { value: 0.2877, description: 'score(doc=19,freq=1.0 = termFreq=1.0), product of:', details: [
                  idf(0.2876821),
                  tfNorm(1),
                ] },
              ] },
            ],
          }
        ),
      ]),
    },
    {
      id: 'fixture-bool-must-filter',
      label: 'bool · must with filter',
      group: advanced,
      description: 'Filter clauses add no score: the match-all branch contributes zero to the sum.',
      payload: searchResponse([
        hit(
          'orders',
          '42',
          1.2039,
          { customer: 'ACME', status: 'open' },
          {
            value: 1.2039,
            description: 'sum of:',
            details: [
              {
                value: 1.2039,
                description: 'weight(note:late in 42) [PerFieldSimilarity], result of:',
                details: [
                  {
                    value: 1.2039,
                    description: 'score(doc=42,freq=2.0 = termFreq=2.0), product of:',
                    details: [idf(0.6931472), tfNorm(1.7372)],
                  },
                ],
              },
              { value: 0, description: 'MatchAllDocsQuery(*:*)', details: [] },
            ],
          }
        ),
      ]),
    },
    {
      id: 'fixture-boosting-query',
      label: 'boosting · positive against negative',
      group: advanced,
      description: 'Boosting query: the positive clause is multiplied by its boost, the negative clause subtracts a share.',
      payload: searchResponse([
        hit(
          'jobs',
          'j-8',
          1.4545,
          { title: 'Elasticsearch engineer', company: 'Search Platform' },
          {
            value: 1.4545,
            description: 'sum of:',
            details: [
              {
                value: 1.618,
                description: 'product of:',
                details: [
                  perFieldSimilarity('title', 'elasticsearch', 8, 0.2231, 3.6265),
                  { value: 2, description: 'boost', details: [] },
                ],
              },
              {
                value: -0.1635,
                description: 'product of:',
                details: [
                  perFieldSimilarity('title', 'intern', 8, 0.6931, 1.1795),
                  { value: 0.2, description: 'boost', details: [] },
                ],
              },
            ],
          },
        ),
      ]),
    },
    {
      id: 'fixture-constant-score',
      label: 'constant_score · wrapper boost',
      group: advanced,
      description: 'A constant_score query drops the child score and reports only the boost it applies.',
      payload: {
        value: 2.5,
        description: 'ConstantScore(status:published)',
        details: [{ value: 2.5, description: 'boost', details: [] }],
      },
    },
    {
      id: 'fixture-nested-query',
      label: 'nested · child similarity',
      group: advanced,
      description: 'A nested query scored alongside a block join filter, common in product and comment search.',
      payload: searchResponse([
        hit(
          'products',
          'p-3',
          0.8123,
          { name: 'Trail shoe', comments: [{ text: 'grip on wet rock' }] },
          {
            value: 0.8123,
            description: 'sum of:',
            details: [
              perFieldSimilarity('comments.text', 'grip', 3, 0.3365, 1.2052),
              { value: 0.3, description: 'ToParentBlockJoinQuery(...) matching nested doc', details: [] },
            ],
          }
        ),
      ]),
    },

    {
      id: 'fixture-function-score-decay',
      label: 'function_score · decay product',
      group: advanced,
      description: 'Query score multiplied by an exponential date decay.',
      payload: searchResponse([
        hit(
          'posts',
          'p-91',
          1.0841,
          { title: 'Ranking notes', published_at: '2026-11-30' },
          {
            value: 1.0841,
            description: 'function score, product of:',
            details: [
              perFieldSimilarity('title', 'ranking', 91, 0.2876, 4.1842),
              {
                value: 0.9,
                description: 'min of:',
                details: [
                  {
                    value: 0.9,
                    description: 'exponential decay, result of:',
                    details: [
                      { value: 0.9, description: 'decay computed with scale 30d, offset 7d, decay 0.5', details: [] },
                    ],
                  },
                  { value: 1, description: '1.0 cap', details: [] },
                ],
              },
            ],
          }
        ),
      ]),
    },
    {
      id: 'fixture-function-score-sum',
      label: 'function_score · query plus functions',
      group: advanced,
      description: 'A sum-combined function score adding a popularity factor on top of the query score.',
      payload: {
        value: 2.0841,
        description: 'function score, sum of:',
        details: [
          perFieldSimilarity('title', 'ranking', 91, 0.2876, 4.1842),
          {
            value: 1.0,
            description: 'field value factor, result of:',
            details: [
              { value: 1.0, description: 'min(1.0, log1p(doc[popularity].value) * 0.5)', details: [] },
            ],
          },
        ],
      },
    },
    {
      id: 'fixture-script-score',
      label: 'script_score · painless multiplier',
      group: advanced,
      description: 'script_score multiplying a match-all branch by a Painless expression.',
      payload: {
        value: 1.8,
        description: 'script score, product of:',
        details: [
          { value: 1, description: 'MatchAllDocsQuery(*:*)', details: [] },
          {
            value: 1.8,
            description: 'script score function, computed with script:"doc[\'rank\'].value * 0.6"',
            details: [],
          },
        ],
      },
    },

    {
      id: 'fixture-response-mixed',
      label: 'response · mixed hits',
      group: advanced,
      description: 'Four hits: two explained, one without _explanation, one with an unusable _explanation.',
      payload: searchResponse([
        hit('library', 'b-1', 1.5225, { title: 'Search in practice' }, {
          value: 1.5225,
          description: 'sum of:',
          details: [
            perFieldSimilarity('title', 'search', 1, 0.2876821, 2.1972),
            perFieldSimilarity('body', 'practice', 1, 0.1053605, 1.6094),
          ],
        }),
        hit('library', 'b-2', 0.6931, { title: 'Ranking' }, {
          value: 0.6931,
          description: 'max of:',
          details: [
            { value: 0, description: 'MatchNoDocsQuery("no term")', details: [] },
            perFieldSimilarity('title', 'ranking', 2, 0.6931472, 1),
          ],
        }),
        hit('library', 'b-3', 0.42, { title: 'Stored without explain details' }),
        hit('library', 'b-4', 0.31, { title: 'Broken explain payload' }, { note: 'not an explain object' }),
      ]),
    },
    {
      id: 'fixture-max-of-zero-branch',
      label: 'explain · max of with zero branch',
      group: advanced,
      description: 'A max of: node where one branch matches nothing and contributes zero.',
      payload: {
        value: 0.6931,
        description: 'max of:',
        details: [
          { value: 0, description: 'MatchNoDocsQuery("no term")', details: [] },
          perFieldSimilarity('tags', 'search', 5, 0.6931472, 1),
        ],
      },
    },
    {
      id: 'fixture-explanation-map',
      label: 'explain · explanation map',
      group: advanced,
      description: 'A node that nests children in an `explanation` object instead of a `details` array.',
      payload: {
        description: 'combined score from plugin',
        value: 3,
        explanation: {
          second: {
            description: 'secondary signal',
            value: 1,
            explanation: {
              inner: { description: 'inner signal', value: 1 },
            },
          },
          first: { description: 'primary signal', value: 2 },
        },
      },
    },
    {
      id: 'fixture-empty-details',
      label: 'explain · leaf with empty details',
      group: advanced,
      description: 'A leaf carrying details: [] — the smallest valid explain object.',
      payload: { value: 0, description: 'MatchNoDocsQuery("")', details: [] },
    },
  ];

  window.ES_EXPLAINER_FIXTURES = fixtures;
})();
