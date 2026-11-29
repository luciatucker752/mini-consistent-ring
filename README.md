# mini-consistent-ring

A dependency-free consistent hash ring with virtual nodes, for stable key distribution across a changing set of servers.

```js
import { ConsistentRing } from 'mini-consistent-ring';

const ring = new ConsistentRing({ replicas: 128 });
ring.add('cache-a');
ring.add('cache-b');
ring.add('cache-c');

ring.get('user:42');       // => 'cache-b' (or whichever node owns that key)
ring.getN('user:42', 2);   // => ['cache-b', 'cache-a'] — primary then replica

ring.remove('cache-b');
ring.get('user:42');       // keys owned by cache-b are reassigned
```

## Why this exists

When you shard data across N servers with `hash(key) % N`, changing N remaps almost every key. Consistent hashing fixes that by placing both keys and servers on a circular hash space: a key belongs to the first server clockwise from it. Adding or removing a server only remaps the keys in the arc that server owns.

A single point per server still distributes keys unevenly, so each physical server is represented by many virtual nodes (`replicas`, default 128). More replicas means a smoother distribution at the cost of a larger ring and slower lookups. The trade-off made here is the standard one: 128 virtual nodes per server is enough to keep load reasonably even without making the ring unwieldy.

## API

The package exports two names.

### `ConsistentRing`

```js
new ConsistentRing({ replicas = 128, hash = fnv1a64 } = {})
```

- `replicas` — positive integer, virtual nodes per physical node.
- `hash` — function from string to `bigint`. Defaults to `fnv1a64`. Supplying your own hash lets you control ring layout exactly; the hash must return a `bigint` so positions can be compared without precision loss.

Methods:

- `add(node)` — add a physical node. `node` must be a non-empty string. Adding an existing node is a no-op. Returns the ring.
- `remove(node)` — remove a physical node. Removing an absent node is a no-op. Returns the ring.
- `get(key)` — return the node owning `key`, or `undefined` if the ring is empty.
- `getN(key, count)` — return up to `count` distinct nodes in clockwise preference order. Returns `[]` for `count === 0` or an empty ring.
- `size()` — number of physical nodes.
- `nodes()` — physical node names in insertion order.
- `pointCount()` — total number of virtual nodes on the ring.

### `fnv1a64(input)`

The default hash: 64-bit FNV-1a over the low byte of each UTF-16 code unit, returned as a `bigint`. It is deterministic and dependency-free. It is not cryptographic, and hashing only the low byte of each code unit means non-ASCII strings collide more than they would with a byte-oriented hash; that is an accepted simplification for this library's use case.

## The awkward edge

`getN` walks virtual nodes clockwise and deduplicates by physical node. If a node's virtual nodes are adjacent on the ring, the walk may pass several of them before reaching another node. The result is still correct — distinct physical nodes in preference order — but the number of virtual-node steps taken is not the same as `count`. This is why `getN` can return fewer than `count` nodes when the ring has fewer distinct physical nodes than requested, even though it has plenty of virtual nodes.

## Notes

- All positions are `bigint`, so comparisons are exact and there is no floating-point tolerance to worry about.
- The ring is rebuilt lazily: `add` and `remove` keep the sorted point array in order, and lookup is a binary search (O(log n)).
- Empty-ring lookups return `undefined` rather than throwing, because callers often probe the ring before any node is registered.
