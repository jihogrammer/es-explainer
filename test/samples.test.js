const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { normalizeExplainPayload } = require('../lib/normalizeExplain');

/**
 * Loads the browser sample registry (src/fixtures.js + src/examples.js) the same
 * way index.html does, inside a throwaway `window`.
 */
function loadRegistry() {
  const context = { window: {} };
  vm.createContext(context);
  for (const file of ['../src/fixtures.js', '../src/examples.js']) {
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
  it('registers the rebuilt fixture corpus next to the curated samples', () => {
    assert.ok(fixtures.length >= 14, `expected at least 14 fixtures, found ${fixtures.length}`);
    assert.strictEqual(samples.length, fixtures.length + 2);

    const ids = samples.map((sample) => sample.id);
    assert.deepStrictEqual(ids, Array.from(new Set(ids)), 'sample ids must be unique');
    assert.ok(ids.includes('search-basics'));
    assert.ok(ids.includes('phrase-function-score'));

    const groups = Array.from(new Set(samples.map((sample) => sample.group)));
    assert.strictEqual(groups[0], 'Curated samples');
    assert.ok(groups.length >= 4, `expected grouped picker sections, found ${groups.join(', ')}`);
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
      assert.ok(['search-response', 'bare-explain'].includes(payload.kind), `${sample.id} kind`);
      assert.ok(payload.hits.length > 0, `${sample.id} has no hits`);
      assert.ok(
        payload.hits.some((hit) => hit.hasExplanation),
        `${sample.id} must expose at least one explained hit`
      );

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
