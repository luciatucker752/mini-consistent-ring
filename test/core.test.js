import test from 'node:test';
import assert from 'node:assert/strict';

import { ConsistentRing, fnv1a64 } from '../src/index.js';

// A deterministic hash for tests. It maps labels to small, predictable
// positions so that ring layout is fully controlled. The real FNV-1a hash is
// exercised separately.
function fakeHash(label) {
  const positions = {
    'a#0': 10n,
    'a#1': 30n,
    'b#0': 20n,
    'b#1': 40n,
    'c#0': 25n,
    'c#1': 35n,
    'key1': 5n,
    'key2': 22n,
    'key3': 36n,
    'key4': 45n,
  };
  if (Object.prototype.hasOwnProperty.call(positions, label)) {
    return positions[label];
  }
  // Fall back to a stable, simple hash for anything else.
  let h = 0n;
  for (const ch of label) {
    h = (h * 31n + BigInt(ch.codePointAt(0))) % 1000n;
  }
  return h;
}

test('empty ring returns undefined and has size 0', () => {
  const ring = new ConsistentRing({ hash: fakeHash });
  assert.equal(ring.size(), 0);
  assert.equal(ring.pointCount(), 0);
  assert.equal(ring.get('anything'), undefined);
  assert.deepEqual(ring.getN('anything', 3), []);
  assert.deepEqual(ring.nodes(), []);
});

test('single node owns every key', () => {
  const ring = new ConsistentRing({ replicas: 2, hash: fakeHash });
  ring.add('a');
  assert.equal(ring.size(), 1);
  assert.equal(ring.pointCount(), 2);
  assert.equal(ring.get('key1'), 'a');
  assert.equal(ring.get('key2'), 'a');
  assert.equal(ring.get('key3'), 'a');
  assert.equal(ring.get('key4'), 'a');
});

test('lookup picks the first point clockwise, wrapping around', () => {
  const ring = new ConsistentRing({ replicas: 1, hash: fakeHash });
  ring.add('a'); // position 10
  ring.add('b'); // position 20
  ring.add('c'); // position 25

  // key1 hashes to 5, which is before the first point, so it wraps to 10 -> a.
  assert.equal(ring.get('key1'), 'a');
  // key2 hashes to 22, between 20 and 25 -> c.
  assert.equal(ring.get('key2'), 'c');
  // key3 hashes to 36, past every point, so it wraps to 10 -> a.
  assert.equal(ring.get('key3'), 'a');
  // A key exactly on a point belongs to that point's node.
  assert.equal(ring.get('b#0'), 'b');
});

test('adding a node only remaps keys in its arc', () => {
  const ring = new ConsistentRing({ replicas: 1, hash: fakeHash });
  ring.add('a'); // 10
  ring.add('c'); // 25

  assert.equal(ring.get('key2'), 'c'); // 22 -> c
  assert.equal(ring.get('key3'), 'a'); // 36 -> a

  ring.add('b'); // 20

  // key2 (22) now falls after b, so it moves to c still (c is 25).
  assert.equal(ring.get('key2'), 'c');
  // key1 (5) wraps to a, unchanged.
  assert.equal(ring.get('key1'), 'a');
  // A key between 10 and 20 now belongs to b.
  assert.equal(ring.get('a#0'), 'a');
  assert.equal(ring.get('b#0'), 'b');
});

test('removing a node reassigns its keys and is idempotent', () => {
  const ring = new ConsistentRing({ replicas: 1, hash: fakeHash });
  ring.add('a'); // 10
  ring.add('b'); // 20
  ring.add('c'); // 25

  assert.equal(ring.get('key2'), 'c'); // 22 -> c

  ring.remove('c');
  assert.equal(ring.size(), 2);
  assert.equal(ring.pointCount(), 2);
  // key2 (22) now wraps past b (20) to a (10).
  assert.equal(ring.get('key2'), 'a');

  // Removing again changes nothing.
  ring.remove('c');
  assert.equal(ring.size(), 2);
  assert.equal(ring.get('key2'), 'a');
});

test('adding a duplicate node is a no-op', () => {
  const ring = new ConsistentRing({ replicas: 2, hash: fakeHash });
  ring.add('a');
  ring.add('a');
  assert.equal(ring.size(), 1);
  assert.equal(ring.pointCount(), 2);
});

test('getN returns distinct nodes in clockwise order', () => {
  const ring = new ConsistentRing({ replicas: 1, hash: fakeHash });
  ring.add('a'); // 10
  ring.add('b'); // 20
  ring.add('c'); // 25

  // key2 hashes to 22; clockwise from there: c (25), then wrap a (10), then b (20).
  assert.deepEqual(ring.getN('key2', 3), ['c', 'a', 'b']);
  assert.deepEqual(ring.getN('key2', 2), ['c', 'a']);
  assert.deepEqual(ring.getN('key2', 0), []);
  // Asking for more than exists returns all nodes exactly once.
  assert.deepEqual(ring.getN('key2', 10), ['c', 'a', 'b']);
});

test('getN deduplicates when a node has adjacent virtual nodes', () => {
  // With replicas=2, node a has positions 10 and 30. A key at 5 wraps to a's
  // first point; walking clockwise hits a again at 30 before reaching b at 20
  // only after wrapping. Deduplication must not return a twice.
  const ring = new ConsistentRing({ replicas: 2, hash: fakeHash });
  ring.add('a'); // 10, 30
  ring.add('b'); // 20, 40

  const owners = ring.getN('key1', 2); // key1 = 5 -> a (10), then b (20)
  assert.deepEqual(owners, ['a', 'b']);
});

test('nodes() reports insertion order and size tracks removals', () => {
  const ring = new ConsistentRing({ replicas: 1, hash: fakeHash });
  ring.add('b');
  ring.add('a');
  ring.add('c');
  assert.deepEqual(ring.nodes(), ['b', 'a', 'c']);
  ring.remove('a');
  assert.deepEqual(ring.nodes(), ['b', 'c']);
  assert.equal(ring.size(), 2);
});

test('constructor validates replicas and hash', () => {
  assert.throws(() => new ConsistentRing({ replicas: 0 }), RangeError);
  assert.throws(() => new ConsistentRing({ replicas: -1 }), RangeError);
  assert.throws(() => new ConsistentRing({ replicas: 1.5 }), RangeError);
  assert.throws(() => new ConsistentRing({ hash: 42 }), TypeError);
});

test('add validates node names', () => {
  const ring = new ConsistentRing({ hash: fakeHash });
  assert.throws(() => ring.add(''), TypeError);
  assert.throws(() => ring.add(null), TypeError);
  assert.throws(() => ring.add(123), TypeError);
});

test('get validates key type', () => {
  const ring = new ConsistentRing({ hash: fakeHash });
  ring.add('a');
  assert.throws(() => ring.get(1), TypeError);
});

test('getN validates count', () => {
  const ring = new ConsistentRing({ hash: fakeHash });
  ring.add('a');
  assert.throws(() => ring.getN('k', -1), RangeError);
  assert.throws(() => ring.getN('k', 1.5), RangeError);
});

test('fnv1a64 is deterministic and distinguishes inputs', () => {
  assert.equal(fnv1a64(''), 0xcbf29ce484222325n);
  assert.equal(fnv1a64('a'), fnv1a64('a'));
  assert.notEqual(fnv1a64('a'), fnv1a64('b'));
  // Known FNV-1a 64-bit value for "hello".
  assert.equal(fnv1a64('hello'), 0xa430d84680aabd0bn);
});

test('default hash produces a usable ring', () => {
  const ring = new ConsistentRing({ replicas: 16 });
  ring.add('alpha');
  ring.add('beta');
  ring.add('gamma');

  assert.equal(ring.size(), 3);
  assert.equal(ring.pointCount(), 48);

  for (const key of ['user:1', 'user:2', 'user:3', 'session:abc']) {
    const owner = ring.get(key);
    assert.ok(owner === 'alpha' || owner === 'beta' || owner === 'gamma');
  }
});
