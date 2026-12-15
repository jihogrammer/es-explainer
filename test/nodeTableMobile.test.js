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

test('node table becomes cards on phones instead of a 560px scroller', () => {
  const mobile = mobileBlock();
  assert.match(mobile, /\.node-table\s*\{[^}]*display:\s*block;[^}]*min-width:\s*0;/s);
  assert.match(mobile, /\.node-table tbody tr\[data-path\]\s*\{[^}]*display:\s*grid;/s);
  assert.match(mobile, /grid-template-areas:\s*\n\s*"path score"/);
  assert.doesNotMatch(mobile, /\.node-table\s*\{[^}]*min-width:\s*[1-9]/s);
});

test('mobile cards keep score, share, and depth readable without scrolling', () => {
  const mobile = mobileBlock();
  // Simulated score stacks its original underneath instead of widening a cell.
  assert.match(mobile, /\.node-score__was\s*\{[^}]*display:\s*block;/s);
  // Share bar stretches across the card with a visible label.
  assert.match(mobile, /td\.node-share::before\s*\{[^}]*content:\s*attr\(data-label\);/s);
  assert.match(mobile, /\.share-cell\s*\{[^}]*width:\s*100%;/s);
  // Depth is a capped indent plus a stripe and a numeric badge.
  assert.match(mobile, /margin-left:\s*calc\(var\(--node-depth, 0\) \* 10px\);/);
  assert.match(mobile, /td\.node-depth::before/);
  // Rows are comfortable touch targets.
  assert.match(mobile, /\.node-table tbody tr\[data-path\]\s*\{[^}]*min-height:\s*44px;/s);
});

test('rows carry the hooks the card layout needs', () => {
  assert.match(app, /--node-depth', String\(Math\.min\(row\.depth, 5\)\)/);
  assert.match(app, /class="node-score" data-label="Score"/);
  assert.match(app, /class="share node-share" data-label="Share of parent"/);
  assert.match(app, /class="node-depth" data-label="Depth"/);
  assert.match(app, /class="node-children" data-label="Children"/);
  assert.match(app, /node-score__was/);
  assert.match(index, /table-wrap node-table-wrap/);
});

test('chart mode menu cannot shrink below its longest label', () => {
  assert.match(styles, /#chart-mode\s*\{[^}]*flex:\s*0 0 auto;[^}]*min-width:\s*9\.5rem;/s);
  assert.match(mobileBlock(), /#chart-mode\s*\{[^}]*width:\s*min\(100%, 11rem\);/s);
});

test('desktop node table keeps all seven columns', () => {
  for (const heading of ['Path', 'Depth', 'Score', 'Share', 'Equation', 'Description', 'Children']) {
    assert.match(index, new RegExp(`<th scope="col">${heading}</th>`));
  }
  assert.match(styles, /\.node-table\s*\{[^}]*min-width:\s*700px;/s);
});
