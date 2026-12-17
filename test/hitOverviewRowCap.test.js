'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  limitRows,
  limitSourceRows,
  ROW_PAGE_SIZE,
  SOURCE_ROW_PAGE_SIZE,
  normalizeExplainPayload,
  simulateBoost,
  collectBoostFields,
} = require('../lib/normalizeExplain');

const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

test('row cap helper is shared by both tables under a generic name', () => {
  assert.strictEqual(ROW_PAGE_SIZE, 100);
  assert.strictEqual(SOURCE_ROW_PAGE_SIZE, ROW_PAGE_SIZE);
  assert.strictEqual(limitSourceRows, limitRows, 'old name stays as an alias');
  const hits = Array.from({ length: 1000 }, (_, i) => ({ index: i }));
  const windowed = limitRows(hits, ROW_PAGE_SIZE);
  assert.strictEqual(windowed.shown, 100);
  assert.strictEqual(windowed.hidden, 900);
  assert.strictEqual(windowed.nextLimit, 200);
  assert.strictEqual(limitRows(hits, 200).shown, 200);
  assert.strictEqual(limitRows(hits, Infinity).shown, 1000);
});

test('window applies after simulated re-ranking, which covers every hit', () => {
  // 150 hits matching title with a boost, body-only hits interleaved by
  // score; dropping the title boost to 0 must re-rank globally before the
  // window cuts, so the first rendered row is the global simulated winner.
  const hits = Array.from({ length: 150 }, (_, i) => ({
    _index: 'articles',
    _id: `doc-${i + 1}`,
    _score: 200 - i,
    _explanation: {
      value: 200 - i,
      description: 'sum of:',
      details: [
        {
          value: 190 - i,
          description: 'weight(title:search in 1) [PerFieldSimilarity], result of:',
          details: [
            { value: 190 - i, description: 'score(freq=1.0), computed as boost * idf * tf from:', details: [
              { value: 1, description: 'boost' },
              { value: 190 - i, description: 'idf, computed as log(1 + (N - n + 0.5) / (n + 0.5)) from:' },
              { value: 1, description: 'tf, computed as freq / (freq + k1 * (1 - b + b * dl / avgdl)) from:' },
            ] },
          ],
        },
        { value: 10, description: 'weight(body:search in 1) [PerFieldSimilarity], result of:', details: [] },
      ],
    },
  }));
  const payload = normalizeExplainPayload({ hits: { hits } });
  const fields = collectBoostFields(payload);
  assert.ok(fields.some((entry) => entry.field === 'title'));
  const simulation = simulateBoost(payload, { title: 0 });
  const ordered = payload.hits.slice().sort((a, b) => {
    const left = simulation.find((row) => row.index === a.index);
    const right = simulation.find((row) => row.index === b.index);
    return left.simulatedRank - right.simulatedRank;
  });
  const windowed = limitRows(ordered, ROW_PAGE_SIZE);
  assert.strictEqual(windowed.shown, 100);
  assert.strictEqual(windowed.rows[0].index, ordered[0].index);
  assert.strictEqual(
    simulation.find((row) => row.index === windowed.rows[0].index).simulatedRank,
    1,
    'first rendered row is the simulated rank 1, not a page-local winner'
  );
});

test('hit overview markup has show-more controls matching the source table', () => {
  assert.match(index, /id="overview-more" hidden/);
  assert.match(index, /id="overview-more-text"/);
  assert.match(index, /id="overview-show-more"[^>]*>Show 100 more rows</);
  assert.match(index, /id="overview-show-all"[^>]*>Show all rows</);
  assert.match(index, /id="overview-note" hidden/);
  assert.match(styles, /\.overview-more/);
  assert.match(styles, /\.overview-note\[hidden\]/);
});

test('overview window is independent of the source table window', () => {
  assert.match(app, /let overviewRowLimit = ROW_PAGE_SIZE;/);
  assert.match(app, /let sourceRowLimit = SOURCE_ROW_PAGE_SIZE;/);
  assert.match(app, /overviewShowMore\.addEventListener\('click'/);
  assert.match(app, /overviewRowLimit \+= ROW_PAGE_SIZE;/);
  assert.match(app, /overviewRowLimit = Infinity;/);
  // Reset only on new input/clear: exactly the parse and clear paths assign
  // the page size back, never selection or simulator handlers.
  const resets = app.match(/overviewRowLimit = ROW_PAGE_SIZE;/g) || [];
  assert.strictEqual(resets.length, 3, 'declaration, new input, and clear');
});

test('overview render caps rows and notes an out-of-window selection', () => {
  assert.match(app, /limitRows\(ordered, overviewRowLimit\)/);
  assert.match(app, /windowed\.rows\.forEach\(\(hit\) => \{/);
  assert.match(app, /more row\$\{windowed\.hidden === 1 \? '' : 's'\} not rendered yet\./);
  assert.match(app, /The selected hit is row \$\{selectedPosition \+ 1\} of \$\{windowed\.total\}/);
  assert.match(app, /Use Show more rows to reveal its row here\./);
  // Badges and selection hooks survive inside the windowed render.
  assert.match(app, /response-badge/);
  assert.match(app, /matched-badge/);
  assert.match(app, /tr\.dataset\.hitIndex = String\(hit\.index\);/);
});
