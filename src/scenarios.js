// src/scenarios.js
/**
 * Quick scenarios for the sample picker.
 *
 * These sit at the top of the picker. Each one is a small, realistic search
 * response where the explain output answers a question people ask while tuning
 * a query: "why is this document first?", "does a filter change the score?",
 * "why did a partial response come back?".
 *
 * The technical fixture corpus lives in src/fixtures.js and is grouped under
 * "Advanced / Test Fixtures" in the picker.
 *
 * Each entry is `{ id, label, group, description, payload }`. A payload is a
 * full search response or a bare explain object, exactly what a user pastes.
 */
(function () {
  const group = 'Quick Scenarios';

  function round6(value) {
    return Math.round(value * 1000000) / 1000000;
  }

  function leaf(value, description) {
    return { value, description, details: [] };
  }

  function idf(value) {
    return leaf(value, 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:');
  }

  function tfNorm(value) {
    return leaf(
      value,
      'tfNorm, computed as (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avgdl)) from:'
    );
  }

  function sumNode(description, children) {
    return {
      value: round6(children.reduce((total, child) => total + child.value, 0)),
      description,
      details: children,
    };
  }

  function productNode(description, children) {
    return {
      value: round6(children.reduce((total, child) => total * child.value, 1)),
      description,
      details: children,
    };
  }

  /**
   * The `weight(field:term in doc)` layer exactly as Elasticsearch writes it.
   * With a boost the layer holds two children (the BM25 score and the boost),
   * which is what makes the row read `BM25 * boost`.
   */
  function weight(field, term, docId, spec) {
    const freq = typeof spec.freq === 'number' ? spec.freq : 1;
    const bm25 = round6(spec.idf * spec.tfNorm);
    const details = [
      {
        value: bm25,
        description: `score(doc=${docId},freq=${freq.toFixed(1)} = termFreq=${freq.toFixed(1)}), product of:`,
        details: [idf(spec.idf), tfNorm(spec.tfNorm)],
      },
    ];

    if (spec.boost) details.push(leaf(spec.boost, 'boost'));

    return {
      value: round6(bm25 * (spec.boost || 1)),
      description: `weight(${field}:${term}${spec.boost ? `^${spec.boost.toFixed(1)}` : ''} in ${docId}) [PerFieldSimilarity], result of:`,
      details,
    };
  }

  function searchResponse(hits) {
    return {
      took: 6,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: {
        total: { value: hits.length, relation: 'eq' },
        max_score: hits.reduce((top, row) => Math.max(top, row._score), 0),
        hits,
      },
    };
  }

  function hit(indexName, id, score, source, explanation) {
    const row = { _index: indexName, _id: String(id), _score: score, _source: source };
    if (explanation !== undefined) row._explanation = explanation;
    return row;
  }

  // ---------------------------------------------------------------------------
  // 1. Title boost vs body matches
  // ---------------------------------------------------------------------------

  const boostedBoth = sumNode('sum of:', [
    weight('title', 'elasticsearch', 101, { idf: 2.0871, tfNorm: 1.2571, boost: 3 }),
    weight('body', 'elasticsearch', 101, { idf: 1.0133, tfNorm: 1.0 }),
  ]);

  const boostedTitleOnly = weight('title', 'elasticsearch', 102, {
    idf: 2.0871,
    tfNorm: 0.8302,
    boost: 3,
  });

  const bodyOnly = weight('body', 'elasticsearch', 103, {
    freq: 2,
    idf: 1.0133,
    tfNorm: 1.375,
  });

  // ---------------------------------------------------------------------------
  // 2. must vs filter
  // ---------------------------------------------------------------------------

  function filteredRoot(docId, freq, tfNormValue) {
    return sumNode('sum of:', [
      weight('note', 'late', docId, { freq, idf: 2.0794, tfNorm: tfNormValue }),
      // Filter clauses are evaluated for matching only: Elasticsearch reports
      // them with a score of 0 so they never move a document up or down.
      leaf(0, 'status:open'),
      leaf(0, 'created_at:[2026-11-01 TO *]'),
    ]);
  }

  // ---------------------------------------------------------------------------
  // 3. function_score: recency and popularity
  // ---------------------------------------------------------------------------

  function functionScoreRoot(docId, freq, tfNormValue, decay, popularity) {
    return productNode('function score, product of:', [
      weight('title', 'release', docId, { freq, idf: 1.7918, tfNorm: tfNormValue }),
      leaf(decay, 'gauss decay on published_at, scale 365d, offset 7d, result of:'),
      leaf(popularity, 'field value factor for popularity, result of:'),
    ]);
  }

  // ---------------------------------------------------------------------------
  // 4. Top 3 hits from one match query
  // ---------------------------------------------------------------------------

  function bodyMatchRoot(docId, freq, tfNormValue) {
    return weight('body', 'relevance', docId, { freq, idf: 1.9661, tfNorm: tfNormValue });
  }

  // ---------------------------------------------------------------------------
  // 5. Partial response
  // ---------------------------------------------------------------------------

  const partialBoth = sumNode('sum of:', [
    weight('title', 'explain', 501, { idf: 2.3026, tfNorm: 1.0 }),
    weight('body', 'explain', 501, { idf: 1.2039, tfNorm: 1.0986 }),
  ]);

  const partialBodyOnly = weight('body', 'explain', 503, { idf: 1.2039, tfNorm: 0.9607 });

  const scenarios = [
    {
      id: 'scenario-title-boost',
      label: 'Title boost (title^3) vs body matches',
      group,
      description:
        'One query, three hits: a boosted title match, a title-only match, and a body-only match. The BM25 * boost row and the score chart show why the 3x on title wins. Try the Boost Simulator below: drag the title slider down toward 0 and watch the body-only hit climb, or push it up and see the title-only hit close the gap. The Clause Heatmap shows the same story as a pattern: a dark title column over the top hits, body alone at the bottom. In the Icicle chart the boosted title clause is the widest cell under the root; click it to drill into its BM25 and boost parts.',
      payload: searchResponse([
        hit(
          'articles',
          'article-101',
          boostedBoth.value,
          {
            title: 'Elasticsearch ranking, explained',
            body: 'What the explain output tells you about field boosts and term scores.',
          },
          boostedBoth
        ),
        hit(
          'articles',
          'article-102',
          boostedTitleOnly.value,
          {
            title: 'Elasticsearch query tuning for large indices',
            body: 'Analyzers, field boosts, and the trade-offs behind each setting.',
          },
          boostedTitleOnly
        ),
        hit(
          'articles',
          'article-103',
          bodyOnly.value,
          {
            title: 'Debugging slow queries',
            body: 'How Elasticsearch picks a winner when the query matches several documents.',
          },
          bodyOnly
        ),
      ]),
    },
    {
      id: 'scenario-must-vs-filter',
      label: 'must vs filter: why filter adds 0 score',
      group,
      description:
        'A bool query with one must clause and two filter clauses. The filters narrow the result set but score 0, so the ranking is driven by the match alone.',
      payload: searchResponse([
        hit(
          'tickets',
          'ticket-42',
          filteredRoot(42, 2, 1.375).value,
          {
            customer: 'ACME',
            status: 'open',
            created_at: '2026-11-28',
            note: 'Late delivery again: the second delay this month.',
          },
          filteredRoot(42, 2, 1.375)
        ),
        hit(
          'tickets',
          'ticket-43',
          filteredRoot(43, 1, 1.0).value,
          {
            customer: 'Northwind',
            status: 'open',
            created_at: '2026-12-02',
            note: 'Late delivery notice sent to the buyer.',
          },
          filteredRoot(43, 1, 1.0)
        ),
      ]),
    },
    {
      id: 'scenario-function-score',
      label: 'Recency / popularity boost (function_score)',
      group,
      description:
        'The same title match multiplied by a one-year recency decay and a popularity factor: the fresh, popular post outranks a stronger text match from February.',
      payload: searchResponse([
        hit(
          'posts',
          'post-301',
          functionScoreRoot(301, 1, 1.2571, 1.0, 1.95).value,
          { title: 'Release notes: 8.19', published_at: '2026-12-08', popularity: 48 },
          functionScoreRoot(301, 1, 1.2571, 1.0, 1.95)
        ),
        hit(
          'posts',
          'post-302',
          functionScoreRoot(302, 2, 1.375, 0.7, 1.3).value,
          { title: 'Release checklist from February', published_at: '2026-02-01', popularity: 12 },
          functionScoreRoot(302, 2, 1.375, 0.7, 1.3)
        ),
      ]),
    },
    {
      id: 'scenario-top-hits',
      label: 'Multi-hit score comparison (Top 3 hits)',
      group,
      description:
        'The same match query over three documents. Term frequency and field length are the only differences, and they decide the order: click each row to compare its BM25 tree.',
      payload: searchResponse([
        hit(
          'docs',
          'doc-401',
          bodyMatchRoot(401, 3, 1.5714).value,
          {
            title: 'Relevance scoring in practice',
            body: 'relevance relevance relevance: why repeating the term changes the score.',
          },
          bodyMatchRoot(401, 3, 1.5714)
        ),
        hit(
          'docs',
          'doc-402',
          bodyMatchRoot(402, 1, 1.0).value,
          {
            title: 'One mention, average length',
            body: 'A single relevance match in a document of average length.',
          },
          bodyMatchRoot(402, 1, 1.0)
        ),
        hit(
          'docs',
          'doc-403',
          bodyMatchRoot(403, 1, 0.7097).value,
          {
            title: 'A long read',
            body: 'A much longer document that mentions relevance once, so its length dilutes the same match.',
          },
          bodyMatchRoot(403, 1, 0.7097)
        ),
      ]),
    },
    {
      id: 'scenario-partial-response',
      label: 'Partial response (one hit missing _explanation)',
      group,
      description:
        'A response where the middle hit came back without _explanation. The overview still ranks every hit, and the other two trees stay inspectable.',
      payload: searchResponse([
        hit(
          'articles',
          'article-501',
          partialBoth.value,
          { title: 'Explain API, end to end', body: 'How to ask Elasticsearch for an explanation and read it.' },
          partialBoth
        ),
        hit('articles', 'article-502', 2.0441, {
          title: 'Explain without details',
          body: 'This hit was stored without an explanation payload.',
        }),
        hit(
          'articles',
          'article-503',
          partialBodyOnly.value,
          { title: 'Reading scores by eye', body: 'A short note on the explain output.' },
          partialBodyOnly
        ),
      ]),
    },
  ];

  window.ES_EXPLAINER_SCENARIOS = scenarios;
})();
