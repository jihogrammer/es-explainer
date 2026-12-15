'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const styles = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

function mobileBlock() {
  const start = styles.indexOf('@media (max-width: 680px)');
  assert.notEqual(start, -1, 'mobile media query exists');
  return styles.slice(start);
}

test('hit overview becomes cards on phones instead of a 640px scroller', () => {
  const mobile = mobileBlock();
  assert.match(mobile, /\.hit-table\s*\{[^}]*display:\s*block;[^}]*min-width:\s*0;/s);
  assert.match(mobile, /\.hit-table tbody tr\[data-hit-index\]\s*\{[^}]*display:\s*grid;/s);
  assert.match(mobile, /"rank id simulated"/);
  assert.doesNotMatch(mobile, /\.hit-table\s*\{[^}]*min-width:\s*[1-9]/s);
  assert.match(mobile, /\.hit-table-wrap\s*\{[^}]*overflow:\s*visible;/s);
});

test('card face keeps rank movement, id, and simulated delta readable', () => {
  const mobile = mobileBlock();
  // Rank movement and score delta stack under their values instead of
  // widening the card.
  assert.match(mobile, /\.hit-table \.rank-move\s*\{[^}]*display:\s*block;/s);
  assert.match(mobile, /\.hit-table \.simulated-delta\s*\{[^}]*display:\s*block;/s);
  // Long document ids wrap inside the flexible middle column.
  assert.match(mobile, /td\.hit-id\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(mobile, /grid-template-columns:\s*auto minmax\(0, 1fr\) auto;/);
  // Secondary facts carry visible labels; nodes/depth are badges.
  assert.match(mobile, /td\.hit-root-score::before\s*\{[^}]*content:\s*attr\(data-label\);/s);
  assert.match(mobile, /td\.hit-nodes::before/);
  // Rows are comfortable touch targets with a visible selected state.
  assert.match(mobile, /\.hit-table tbody tr\[data-hit-index\]\s*\{[^}]*min-height:\s*44px;/s);
  assert.match(mobile, /\.hit-table tbody tr\.is-selected\s*\{[^}]*border-color:\s*var\(--accent\);/s);
});

test('rows carry the hooks the card layout needs', () => {
  assert.match(app, /class="rank-cell" data-label="Rank"/);
  assert.match(app, /class="hit-index-name" data-label="_index"/);
  assert.match(app, /class="hit-id" data-label="_id"/);
  assert.match(app, /class="hit-score" data-label="_score"/);
  assert.match(app, /class="hit-root-score" data-label="Root score"/);
  assert.match(app, /class="simulated-cell" data-label="Simulated"/);
  assert.match(app, /class="hit-nodes" data-label="Nodes"/);
  assert.match(app, /class="hit-depth" data-label="Max depth"/);
  assert.match(index, /table-wrap hit-table-wrap/);
});

test('desktop hit overview keeps all nine columns', () => {
  for (const heading of [
    'Rank', '_index', '_id', '_score', 'Root score',
    'Simulated', 'Nodes', 'Max depth', 'Root description',
  ]) {
    assert.match(index, new RegExp(`<th scope="col">${heading}</th>`));
  }
  assert.match(styles, /\.hit-table\s*\{[^}]*min-width:\s*760px;/s);
});
