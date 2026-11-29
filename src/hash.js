/**
 * A small, dependency-free string hash.
 *
 * We use FNV-1a (64-bit) because it is trivial to implement, has no external
 * state, and distributes virtual-node labels well enough for a consistent
 * ring. Cryptographic strength is irrelevant here; we only need stable,
 * deterministic spread.
 *
 * JavaScript bitwise operators are 32-bit, so we implement the 64-bit FNV-1a
 * using two 32-bit halves and Math.imul to keep the multiply exact.
 */

const FNV_OFFSET_BASIS_HI = 0xcbf29ce4;
const FNV_OFFSET_BASIS_LO = 0x84222325;
const FNV_PRIME_HI = 0x00000100;
const FNV_PRIME_LO = 0x000001b3;

/**
 * Hash a string to a 64-bit unsigned integer, returned as a BigInt.
 *
 * BigInt is used rather than a pair of numbers so that callers can compare and
 * sort ring positions without worrying about signedness or overflow.
 *
 * @param {string} input
 * @returns {bigint}
 */
export function fnv1a64(input) {
  let hi = FNV_OFFSET_BASIS_HI;
  let lo = FNV_OFFSET_BASIS_LO;

  for (let i = 0; i < input.length; i++) {
    // FNV-1a processes bytes; we take the low byte of each UTF-16 code unit.
    // This is a deliberate simplification: it keeps the hash stable across
    // platforms and avoids needing TextEncoder, which is not available in all
    // standard-library-only environments.
    const byte = input.charCodeAt(i) & 0xff;

    // XOR the byte into the low half.
    lo ^= byte;

    // Multiply the 64-bit value by the FNV prime, split into 32-bit halves.
    // We use BigInt for the cross products so that the 64-bit result is exact
    // rather than relying on floating-point arithmetic.
    const value = (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
    const product = value * 0x100000001b3n;

    hi = Number((product >> 32n) & 0xffffffffn);
    lo = Number(product & 0xffffffffn);
  }

  return (BigInt(hi >>> 0) << 32n) | BigInt(lo >>> 0);
}
