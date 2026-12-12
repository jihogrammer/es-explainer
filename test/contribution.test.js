const { normalizeExplain } = require('../lib/normalizeExplain');
const { describe, it } = require('node:test');
const assert = require('node:assert');

const sumTree = {
  value: 2.5,
  description: 'sum of:',
  details: [
    { value: 1, description: 'a', details: [] },
    { value: 0.5, description: 'b', details: [] },
    { value: 1, description: 'c', details: [] },
  ],
};

describe('derived node contribution', () => {
  it('gives the root a full share and its children a split of it', () => {
    const result = normalizeExplain(sumTree);
    const [root, a, b, c] = result.rows;

    assert.strictEqual(root.share, 1);
    assert.strictEqual(root.sharePercent, 100);
    assert.strictEqual(root.parentScore, null);
    assert.strictEqual(a.share, 0.4);
    assert.strictEqual(b.share, 0.2);
    assert.strictEqual(c.share, 0.4);
    assert.deepStrictEqual(
      result.rows.slice(1).map((row) => row.sharePercent),
      [40, 20, 40]
    );
  });

  it('makes the shares of a sum-of parent add up to 100%', () => {
    const result = normalizeExplain({
      value: 6,
      description: 'sum of:',
      details: [
        { value: 2, description: 'a', details: [] },
        { value: 3, description: 'b', details: [] },
        { value: 1, description: 'c', details: [] },
      ],
    });
    const total = result.rows.reduce((sum, row) => sum + (row.share || 0), 0);
    assert.strictEqual(total, 2); // root 100% + children 100%
  });

  it('reports a max-of parent: the winner takes 100%, others their own ratio', () => {
    const result = normalizeExplain({
      value: 3,
      description: 'max of:',
      details: [
        { value: 3, description: 'winner', details: [] },
        { value: 1, description: 'runner up', details: [] },
      ],
    });
    const [root, winner, runnerUp] = result.rows;
    assert.strictEqual(root.sharePercent, 100);
    assert.strictEqual(winner.sharePercent, 100);
    assert.strictEqual(runnerUp.sharePercent, 33.3);
    assert.strictEqual(root.parentOperator, null);
    assert.strictEqual(winner.parentOperator, 'max');
  });

  it('keeps product factors readable without pretending they add up', () => {
    const result = normalizeExplain({
      value: 1.2,
      description: 'product of:',
      details: [
        { value: 1.5, description: 'boost', details: [] },
        { value: 0.8, description: 'score', details: [] },
      ],
    });
    const [, boost, score] = result.rows;
    assert.strictEqual(boost.shareKind, 'factor');
    assert.strictEqual(boost.sharePercent, 125);
    assert.strictEqual(score.sharePercent, 66.7);
    assert.strictEqual(boost.parentOperator, 'product');
  });

  it('labels the share kind by the parent operator', () => {
    const result = normalizeExplain({
      value: 1.5,
      description: 'sum of:',
      details: [
        { value: 0.5, description: 'max of:', details: [{ value: 0.5, description: 'leaf', details: [] }] },
        { value: 1, description: 'leaf', details: [] },
      ],
    });
    assert.strictEqual(result.rows[0].shareKind, 'root');
    assert.strictEqual(result.rows[1].shareKind, 'additive');
    assert.strictEqual(result.rows[2].shareKind, 'ratio');
    assert.strictEqual(result.rows[3].shareKind, 'additive');
  });

  it('returns null instead of NaN or Infinity when the parent score is 0', () => {
    const result = normalizeExplain({
      value: 0,
      description: 'sum of:',
      details: [{ value: 0, description: 'a', details: [] }],
    });
    assert.strictEqual(result.rows[1].share, null);
    assert.strictEqual(result.rows[1].sharePercent, null);
  });

  it('derives shares at every depth, not only the first level', () => {
    const result = normalizeExplain({
      value: 1,
      description: 'sum of:',
      details: [
        {
          value: 0.6,
          description: 'product of:',
          details: [
            { value: 0.3, description: 'idf', details: [] },
            { value: 2, description: 'tfNorm', details: [] },
          ],
        },
      ],
    });
    const grandchild = result.rows[2];
    assert.strictEqual(grandchild.parentScore, 0.6);
    assert.strictEqual(grandchild.sharePercent, 50);
  });
});
