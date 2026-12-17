const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { normalizeExplainPayload, buildSourceTable } = require('../lib/normalizeExplain');

/**
 * Loads the browser sample registry (src/fixtures.js + src/examples.js) the same
 * way index.html does, inside a throwaway `window`.
 */
function loadRegistry() {
  const context = { window: {} };
  vm.createContext(context);
  for (const file of ['../src/fixtures.js', '../src/scenarios.js', '../src/examples.js']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    vm.runInContext(source, context, { filename: file });
  }
  return {
    fixtures: context.window.ES_EXPLAINER_FIXTURES,
    samples: context.window.ES_EXPLAINER_EXAMPLES,
  };
}

const registry = loadRegistry();
const fixtures = Array.from(registry.fixtures || []);
const samples = Array.from(registry.samples || []);

function explainedHits(sample) {
  const payload = normalizeExplainPayload(sample.payload);
  return payload.hits.filter((hit) => hit.hasExplanation);
}

describe('sample registry', () => {
  it('lists the quick scenarios first, then the technical corpus', () => {
    assert.ok(fixtures.length >= 14, `expected at least 14 fixtures, found ${fixtures.length}`);

    const quick = samples.filter((sample) => sample.group === 'Quick Scenarios');
    assert.strictEqual(quick.length, 5, `expected 5 quick scenarios, found ${quick.length}`);
    assert.deepStrictEqual(
      quick.map((sample) => sample.id),
      [
        'scenario-title-boost',
        'scenario-must-vs-filter',
        'scenario-function-score',
        'scenario-top-hits',
        'scenario-partial-response',
      ]
    );
    assert.deepStrictEqual(
      samples.slice(0, quick.length).map((sample) => sample.id),
      quick.map((sample) => sample.id),
      'quick scenarios must lead the picker'
    );

    assert.strictEqual(samples.length, fixtures.length + 9 + quick.length);
    assert.strictEqual(
      samples.filter((sample) => sample.group === 'Advanced / Test Fixtures').length,
      fixtures.length + 9,
      'every existing sample moves under Advanced / Test Fixtures'
    );

    const ids = samples.map((sample) => sample.id);
    assert.deepStrictEqual(ids, Array.from(new Set(ids)), 'sample ids must be unique');
    assert.ok(ids.includes('search-basics'));
    assert.ok(ids.includes('phrase-function-score'));

    const groups = Array.from(new Set(samples.map((sample) => sample.group)));
    assert.deepStrictEqual(groups, ['Quick Scenarios', 'Advanced / Test Fixtures']);
  });

  it('gives every sample a readable label, group, and description', () => {
    samples.forEach((sample) => {
      assert.equal(typeof sample.id, 'string');
      assert.ok(sample.label && sample.label.trim().length > 0, `${sample.id} needs a label`);
      assert.ok(sample.group && sample.group.trim().length > 0, `${sample.id} needs a group`);
      assert.ok(sample.description && sample.description.trim().length > 0, `${sample.id} needs a description`);
      assert.ok(sample.payload && typeof sample.payload === 'object', `${sample.id} needs a payload object`);
      assert.doesNotThrow(() => JSON.stringify(sample.payload), `${sample.id} must be shareable JSON`);
    });
  });

  it('normalizes every sample without throwing, like pasted JSON does', () => {
    samples.forEach((sample) => {
      const payload = normalizeExplainPayload(sample.payload);
      assert.ok(
        ['search-response', 'bare-explain', 'explain-response', 'msearch-response'].includes(payload.kind),
        `${sample.id} kind`
      );
      // The size:0 aggregation sample has no hits by design; its bucket
      // tables are the content.
      if (sample.id === 'aggregations-size-zero') {
        assert.strictEqual(payload.hits.length, 0);
        assert.ok(payload.aggregationTables.length > 0, 'aggregation tables rendered');
      } else {
        assert.ok(payload.hits.length > 0, `${sample.id} has no hits`);
      }
      // The no-explain sample exists to show the guidance state, so it is
      // the one sample allowed to carry no explanation at all.
      if (sample.id !== 'search-without-explain' && sample.id !== 'aggregations-size-zero') {
        assert.ok(
          payload.hits.some((hit) => hit.hasExplanation),
          `${sample.id} must expose at least one explained hit`
        );
      }

      const explained = explainedHits(sample);
      explained.forEach((hit) => {
        assert.ok(hit.normalized.rows.length > 0, `${sample.id} produced no rows`);
        assert.ok(hit.nodeCount > 0, `${sample.id} nodeCount`);
        assert.strictEqual(typeof hit.rootEquation, 'string');
        hit.normalized.rows.forEach((row) => {
          assert.match(row.symbol, /^s\d+$/, `${sample.id} symbol ${row.symbol}`);
          assert.match(row.equation, /^s\d+ = .+$/, `${sample.id} equation "${row.equation}"`);
        });
      });
    });
  });

  it('covers the operator families the picker promises to show', () => {
    const operators = new Set();
    const names = new Set();
    const equations = [];

    fixtures.forEach((fixture) => {
      explainedHits(fixture).forEach((hit) => {
        equations.push(hit.rootEquation);
        hit.normalized.rows.forEach((row) => {
          if (row.operator) operators.add(row.operator);
          if (row.name) names.add(row.name);
          equations.push(row.equation);
        });
      });
    });

    ['sum', 'product', 'max', 'min'].forEach((operator) => {
      assert.ok(operators.has(operator), `fixtures should cover ${operator} of:`);
    });
    ['idf', 'tfNorm', 'BM25', 'boost', 'constantScore', 'weight'].forEach((name) => {
      assert.ok(names.has(name), `fixtures should cover ${name}`);
    });
    assert.ok(
      equations.some((equation) => equation.endsWith(' = BM25 * boost')),
      'boosted query should read BM25 * boost'
    );
    assert.ok(equations.some((equation) => equation.includes(' * ')), 'expected a product equation');
    assert.ok(equations.some((equation) => equation.includes(' + ')), 'expected a sum equation');
  });

  it('keeps mixed responses usable for the hit overview', () => {
    const sample = fixtures.find((fixture) => fixture.id === 'fixture-response-mixed');
    assert.ok(sample, 'fixture-response-mixed is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.hits.length, 4);
    assert.strictEqual(payload.hits.filter((hit) => hit.hasExplanation).length, 2);
    assert.strictEqual(payload.hits[2].hasExplanation, false);
    assert.ok(payload.hits[3].error.length > 0, 'malformed explain should surface an error message');
    assert.strictEqual(payload.selectedIndex, 0);
  });
});

describe('quick scenarios', () => {
  const quick = samples.filter((sample) => sample.group === 'Quick Scenarios');

  it('gives every scenario several hits to compare', () => {
    quick.forEach((sample) => {
      assert.ok(sample.payload.hits, `${sample.id} must be a full search response`);
      assert.ok(sample.payload.hits.hits.length >= 2, `${sample.id} needs at least two hits`);
      assert.ok(explainedHits(sample).length >= 1, `${sample.id} needs an explained hit`);

      sample.payload.hits.hits.forEach((hit) => {
        if (hit._explanation) {
          assert.strictEqual(
            hit._explanation.value,
            hit._score,
            `${sample.id}/${hit._id} root score must match _score`
          );
        }
      });
    });
  });

  it('shows the title boost as BM25 * boost next to an unboosted body match', () => {
    const sample = samples.find((entry) => entry.id === 'scenario-title-boost');
    assert.ok(sample, 'scenario-title-boost is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.hits.length, 3);

    const [both, titleOnly, body] = payload.hits;
    assert.ok(both.rootScore > titleOnly.rootScore && titleOnly.rootScore > body.score);
    assert.ok(
      both.normalized.rows.some((row) => row.equation.endsWith(' = BM25 * boost')),
      'boosted weight should read BM25 * boost'
    );
    assert.ok(
      both.normalized.rows.some((row) => /title:elasticsearch\^3\.0/.test(row.description || '')),
      'the boosted field should be visible in the tree'
    );
    assert.strictEqual(titleOnly.normalized.rows.length, 5);
    assert.ok(body.normalized.rows.some((row) => /body:elasticsearch/.test(row.description || '')));
  });

  it('shows filter clauses scoring zero next to the must clause', () => {
    const sample = samples.find((entry) => entry.id === 'scenario-must-vs-filter');
    assert.ok(sample, 'scenario-must-vs-filter is missing');

    const [top] = explainedHits(sample);
    const rows = top.normalized.rows;
    const filters = rows.filter((row) => row.score === 0);
    assert.strictEqual(filters.length, 2, 'both filter clauses should score 0');
    assert.ok(filters.some((row) => row.description === 'status:open'));
    assert.strictEqual(top.rootScore, top.normalized.rows[1].score);
  });

  it('keeps the partial response readable when a hit has no _explanation', () => {
    const sample = samples.find((entry) => entry.id === 'scenario-partial-response');
    assert.ok(sample, 'scenario-partial-response is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.hits.length, 3);
    assert.strictEqual(payload.hits.filter((hit) => hit.hasExplanation).length, 2);
    assert.strictEqual(payload.hits[1].hasExplanation, false);
    assert.strictEqual(payload.hits[1].rootScore, null);
    assert.ok(payload.hits[1].score > 0, 'the unexplained hit still has its _score');
    assert.strictEqual(payload.selectedIndex, 0);
  });
});

describe('_explain endpoint samples', () => {
  it('shows a matched single document with its badge data intact', () => {
    const sample = samples.find((entry) => entry.id === 'explain-endpoint-matched');
    assert.ok(sample, 'explain-endpoint-matched is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.hits.length, 1);
    assert.strictEqual(payload.hits[0].matched, true);
    assert.strictEqual(payload.hits[0].indexName, 'articles');
    assert.strictEqual(payload.hits[0].id, 'article-104');
    assert.ok(payload.hits[0].rootScore > 0);
    assert.strictEqual(payload.selectedIndex, 0);
  });

  it('shows why an unmatched document never appeared', () => {
    const sample = samples.find((entry) => entry.id === 'explain-endpoint-unmatched');
    assert.ok(sample, 'explain-endpoint-unmatched is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.kind, 'explain-response');
    assert.strictEqual(payload.hits[0].matched, false);
    assert.strictEqual(payload.hits[0].rootScore, 0);
    assert.strictEqual(payload.hits[0].rootDescription, 'No matching clause');
    assert.strictEqual(payload.selectedIndex, 0);
  });
});

describe('input trap samples', () => {
  it('shows _msearch hits tagged by response with the failure counted', () => {
    const sample = samples.find((entry) => entry.id === 'msearch-two-queries');
    assert.ok(sample, 'msearch-two-queries is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.kind, 'msearch-response');
    assert.strictEqual(payload.responseCount, 3);
    assert.strictEqual(payload.hits.length, 2);
    assert.deepStrictEqual(payload.hits.map((hit) => hit.responseIndex), [0, 1]);
    assert.strictEqual(payload.failedResponses.length, 1);
    assert.strictEqual(payload.failedResponses[0].responseIndex, 2);
    assert.ok(payload.hits.every((hit) => hit.hasExplanation));
  });

  it('shows a search response with hits but no explanations', () => {
    const sample = samples.find((entry) => entry.id === 'search-without-explain');
    assert.ok(sample, 'search-without-explain is missing');

    const payload = normalizeExplainPayload(sample.payload);
    assert.strictEqual(payload.kind, 'search-response');
    assert.strictEqual(payload.hits.length, 2);
    assert.strictEqual(payload.hits.filter((hit) => hit.hasExplanation).length, 0);
    assert.strictEqual(payload.selectedIndex, -1);
  });
});


describe('source table sample', () => {
  it('shows nested, array, and union _source fields as columns', () => {
    const sample = samples.find((entry) => entry.id === 'source-table-documents');
    assert.ok(sample, 'source-table-documents is missing');

    const payload = normalizeExplainPayload(sample.payload);
    const table = buildSourceTable(payload);
    const paths = table.columns.map((column) => column.path);
    assert.ok(paths.includes('author.name'), 'nested author flattens');
    assert.ok(paths.includes('author.team'));
    assert.ok(paths.includes('subtitle'), 'field only some documents carry is a column');
    assert.ok(paths.includes('rating'));
    assert.strictEqual(table.hitsWithSource, 4);

    const byPath = new Map(table.columns.map((column) => [column.path, column]));
    assert.strictEqual(byPath.get('subtitle').hitCount, 2);
    assert.strictEqual(byPath.get('variants').collapsed, true, 'object array stays collapsed');
    assert.deepStrictEqual(byPath.get('tags').elementTypes, ['string']);
    // The document without a subtitle has an absent (null) cell, distinct
    // from the document whose rating is explicitly null.
    const subtitleAt = paths.indexOf('subtitle');
    const ratingAt = paths.indexOf('rating');
    assert.strictEqual(table.rows[1].cells[subtitleAt], null);
    assert.strictEqual(table.rows[1].cells[ratingAt].type, 'null');
  });
});


describe('wide source table sample', () => {
  it('carries 30 fields with per-hit gaps for the column controls', () => {
    const sample = samples.find((entry) => entry.id === 'source-table-wide');
    assert.ok(sample, 'source-table-wide is missing');

    const payload = normalizeExplainPayload(sample.payload);
    const table = buildSourceTable(payload, { maxColumns: null });
    assert.strictEqual(table.totalColumnCount, 30);
    assert.strictEqual(table.rows.length, 3);
    const byPath = new Map(table.columns.map((column) => [column.path, column]));
    assert.strictEqual(byPath.get('subtitle').hitCount, 2);
    assert.strictEqual(byPath.get('views').type, 'number');
    assert.strictEqual(byPath.get('featured').type, 'boolean');
  });
});
