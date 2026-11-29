import { fnv1a64 } from './hash.js';

/**
 * A consistent hash ring with virtual nodes.
 *
 * Keys are hashed onto a 64-bit circular space. Each physical node is
 * represented by `replicas` virtual nodes, which spreads its keys much more
 * evenly than a single point per node would.
 *
 * The ring stores only the hash positions that have been added. Lookup finds
 * the first position greater than or equal to the key's hash, wrapping around
 * to the smallest position if necessary. This is the standard consistent
 * hashing behaviour: adding or removing a node only remaps the keys that fall
 * in the affected arc.
 */
export class ConsistentRing {
  /**
   * @param {object} [options]
   * @param {number} [options.replicas=128] Number of virtual nodes per physical node.
   * @param {(input: string) => bigint} [options.hash] Hash function used for keys and
   *   virtual-node labels. Defaults to FNV-1a 64-bit. Supplying a hash lets tests
   *   pin positions exactly without depending on the default hash's output.
   */
  constructor(options = {}) {
    const replicas = options.replicas === undefined ? 128 : options.replicas;
    if (!Number.isInteger(replicas) || replicas < 1) {
      throw new RangeError('replicas must be a positive integer');
    }

    const hash = options.hash === undefined ? fnv1a64 : options.hash;
    if (typeof hash !== 'function') {
      throw new TypeError('hash must be a function');
    }

    this.replicas = replicas;
    this.hash = hash;

    /** @type {Array<{position: bigint, node: string}>} Sorted by position. */
    this._points = [];

    /** @type {Map<string, bigint[]>} Node name to the positions it owns. */
    this._nodePositions = new Map();
  }

  /**
   * Add a physical node to the ring.
   *
   * Adding a node that is already present is a no-op, so callers can safely
   * call this from an idempotent reconciliation loop.
   *
   * @param {string} node Non-empty node identifier.
   * @returns {this}
   */
  add(node) {
    if (typeof node !== 'string' || node.length === 0) {
      throw new TypeError('node must be a non-empty string');
    }
    if (this._nodePositions.has(node)) {
      return this;
    }

    const positions = [];
    for (let i = 0; i < this.replicas; i++) {
      const position = this.hash(`${node}#${i}`);
      positions.push(position);
      this._points.push({ position, node });
    }

    this._nodePositions.set(node, positions);
    this._points.sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
    return this;
  }

  /**
   * Remove a physical node from the ring.
   *
   * Removing a node that is not present is a no-op.
   *
   * @param {string} node
   * @returns {this}
   */
  remove(node) {
    const positions = this._nodePositions.get(node);
    if (positions === undefined) {
      return this;
    }

    const removeSet = new Set(positions);
    this._points = this._points.filter((point) => !(point.node === node && removeSet.has(point.position)));
    this._nodePositions.delete(node);
    return this;
  }

  /**
   * Look up the node responsible for a key.
   *
   * @param {string} key
   * @returns {string | undefined} The owning node, or undefined if the ring is empty.
   */
  get(key) {
    if (typeof key !== 'string') {
      throw new TypeError('key must be a string');
    }
    if (this._points.length === 0) {
      return undefined;
    }

    const target = this.hash(key);
    const index = this._findIndex(target);
    return this._points[index].node;
  }

  /**
   * Return the nodes responsible for a key, in preference order.
   *
   * This is the standard "replication" lookup: walk clockwise from the key's
   * position, collecting distinct physical nodes until `count` are found or
   * the ring is exhausted. Walking by virtual node rather than by physical node
   * keeps the distribution even, and deduplication ensures a node is not
   * returned twice just because several of its virtual nodes are adjacent.
   *
   * @param {string} key
   * @param {number} count
   * @returns {string[]}
   */
  getN(key, count) {
    if (typeof key !== 'string') {
      throw new TypeError('key must be a string');
    }
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError('count must be a non-negative integer');
    }
    if (count === 0 || this._points.length === 0) {
      return [];
    }

    const target = this.hash(key);
    const start = this._findIndex(target);
    const seen = new Set();
    const result = [];
    const total = this._points.length;

    for (let offset = 0; offset < total && result.length < count; offset++) {
      const point = this._points[(start + offset) % total];
      if (!seen.has(point.node)) {
        seen.add(point.node);
        result.push(point.node);
      }
    }

    return result;
  }

  /**
   * Number of physical nodes currently on the ring.
   *
   * @returns {number}
   */
  size() {
    return this._nodePositions.size;
  }

  /**
   * Node identifiers currently on the ring, in insertion order.
   *
   * @returns {string[]}
   */
  nodes() {
    return Array.from(this._nodePositions.keys());
  }

  /**
   * Total number of virtual nodes on the ring.
   *
   * @returns {number}
   */
  pointCount() {
    return this._points.length;
  }

  /**
   * Find the index of the first point at or after `target`, wrapping around.
   *
   * Binary search keeps lookup O(log n) even with many virtual nodes.
   *
   * @param {bigint} target
   * @returns {number}
   */
  _findIndex(target) {
    const points = this._points;
    let low = 0;
    let high = points.length;

    while (low < high) {
      const mid = (low + high) >>> 1;
      if (points[mid].position < target) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    // If target is past every point, wrap to the first point.
    return low === points.length ? 0 : low;
  }
}
