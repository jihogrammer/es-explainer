'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('source table panel exists with caption, head, body, and note hooks', () => {
  assert.match(index, /id="source-panel"/);
  assert.match(index, /<h2>Source Table<\/h2>/);
  assert.match(index, /id="source-caption"/);
  assert.match(index, /id="source-head"/);
  assert.match(index, /id="source-body"/);
  assert.match(index, /id="source-note"/);
  assert.match(app, /buildSourceTable\(currentPayload,/);
});

test('rank, _id, and _score stay pinned while fields scroll', () => {
  assert.match(styles, /\.source-table \.source-fixed\s*\{[^}]*position:\s*sticky;/s);
  assert.match(styles, /\.source-fixed--rank\s*\{[^}]*left:\s*0;[^}]*width:\s*64px;/s);
  assert.match(styles, /\.source-fixed--id\s*\{[^}]*left:\s*64px;[^}]*width:\s*180px;/s);
  assert.match(styles, /\.source-fixed--score\s*\{[^}]*left:\s*244px;[^}]*width:\s*110px;/s);
  assert.match(styles, /\.source-table-wrap\s*\{[^}]*max-height:\s*560px;/s);
});

test('phones keep a scrolling table with a narrow pinned block', () => {
  // 375px viewport - 28px app padding - 2px panel border = ~345px panel.
  // Pinned 44 + 112 + 72 = 228px leaves ~117px of the first document
  // column visible as a scroll cue; the panel, not the page, scrolls.
  const mobile = styles.slice(styles.indexOf('Phones keep the table a table'));
  assert.match(mobile, /\.source-table\s*\{[^}]*min-width:\s*640px;/s);
  assert.match(mobile, /\.source-fixed--rank\s*\{[^}]*width:\s*44px;/s);
  assert.match(mobile, /\.source-fixed--id\s*\{[^}]*left:\s*44px;[^}]*width:\s*112px;/s);
  assert.match(mobile, /\.source-fixed--score\s*\{[^}]*left:\s*156px;[^}]*width:\s*72px;/s);
  assert.ok(375 - 28 - 2 - 228 >= 100, 'first document column peeks in at 375px');
});

test('cells distinguish numbers, badges, missing fields, and collapsed JSON', () => {
  assert.match(styles, /\.source-cell\.is-number\s*\{[^}]*text-align:\s*right;/s);
  assert.match(styles, /\.source-cell__text\s*\{[^}]*text-overflow:\s*ellipsis;/s);
  assert.match(styles, /\.source-cell\.is-missing/);
  assert.match(app, /source-badge is-\$\{cell\.type\}/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /source-json/);
  assert.match(app, /more column/);
  assert.match(app, /No _source in this response/);
});

test('row selection syncs through the shared selected hit', () => {
  assert.match(app, /sourceBody\.addEventListener\('click'/);
  assert.match(app, /sourceBody\.addEventListener\('keydown'/);
  // renderSelectedHit re-renders the source table in both branches, so
  // selecting anywhere else moves the selected row here too.
  assert.ok((app.match(/renderSourceTable\(\);/g) || []).length >= 3);
});


test('view controls exist and stay out of share links', () => {
  assert.match(index, /id="source-filter"/);
  assert.match(index, /id="source-columns-toggle"[^>]*aria-expanded="false"/);
  assert.match(index, /id="source-columns"/);
  assert.match(index, /id="source-view-reset"/);
  assert.match(app, /sortSourceRows\(filteredRows, table\.columns, sourceSort\)/);
  assert.match(app, /filterSourceRows\(table\.rows, table\.columns, sourceFilter\)/);
  assert.match(app, /not written into share links/);
  // encodeState must not grow view-state fields.
  const encode = app.slice(app.indexOf('function encodeState()'), app.indexOf('function decodeState'));
  assert.doesNotMatch(encode, /sourceSort|sourceFilter|sourceHiddenColumns/);
});

test('layout puts documents first and explain below', () => {
  const inputAt = index.indexOf('id="explain-input"');
  const sourceAt = index.indexOf('id="source-panel"');
  const detailAt = index.indexOf('id="source-detail-panel"');
  const summaryAt = index.indexOf('class="summary"');
  const resultsAt = index.indexOf('class="results"');
  assert.ok(inputAt < sourceAt, 'source table under the input');
  assert.ok(sourceAt < detailAt, 'selected document under the source table');
  assert.ok(detailAt < summaryAt, 'explain summary below the documents');
  assert.ok(summaryAt < resultsAt, 'explain panels last');
});

test('selected document detail reuses flattening and cell rendering', () => {
  assert.match(index, /id="source-detail-caption"/);
  assert.match(index, /id="source-detail-body"/);
  assert.match(app, /function renderSourceDetail\(\)/);
  assert.match(app, /flattenSource\(hit\.source, \{ maxDepth: 10 \}\)/);
  assert.ok((app.match(/renderSourceDetail\(\);/g) || []).length >= 3);
});

test('share state is fragment-only with _source warnings', () => {
  assert.match(app, /candidate\.search = '';/);
  assert.match(app, /url\.search = '';/);
  assert.match(app, /candidate\.hash = `state=\$\{encodeState\(\)\}`;/);
  assert.doesNotMatch(app, /candidate\.search = `|url\.search = `/);
  // Unparseable input must not fall back to the raw paste in the link.
  const shareText = app.slice(app.indexOf('function shareText()'), app.indexOf('function setShareStatus'));
  assert.match(shareText, /catch \(error\) \{[\s\S]*return '';/);
  assert.match(index, /anyone with the link can read the documents/);
  assert.match(app, /LONG_SHARE_URL = 6000/);
  assert.match(app, /MAX_SHARE_URL = 8000/);
});
