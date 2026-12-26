/**
 * PropBench v0.1.0 — Property-Based Testing (PBT) engine.
 * Zero-dependency, deterministic seeded PRNG (mulberry32), composable generators,
 * and automatic counterexample shrinking.
 */

const DEFAULT_CHARSET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.,:;!?';

/**
 * Normalize a seed value into a 32-bit unsigned integer.
 * @param {number} [seed=42]
 * @returns {number}
 */
export function normalizeSeed(seed = 42) {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) {
    throw new TypeError('seed must be a finite number');
  }
  return Math.trunc(seed) >>> 0;
}

/**
 * Deterministic 32-bit PRNG (Mulberry32). Returns floats in [0, 1).
 * @param {number} seed
 * @returns {() => number}
 */
export function mulberry32(seed) {
  let state = normalizeSeed(seed);
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generate an integer in [min, max] inclusive, shrinking toward 0 (clamped to [min, max]).
 * @param {number} [min=-1000]
 * @param {number} [max=1000]
 */
export function int(min = -1000, max = 1000) {
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max)) {
    throw new TypeError('int(min, max) requires safe integer bounds');
  }
  if (min > max) {
    throw new RangeError(`int(min, max) requires min <= max (got ${min} > ${max})`);
  }
  const span = max - min + 1;
  const target = min <= 0 && max >= 0 ? 0 : min > 0 ? min : max;

  return {
    type: 'int',
    generate(rng) {
      return min + Math.floor(rng() * span);
    },
    *shrink(value) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        return;
      }
      if (value === target) return;

      const seen = new Set([value]);
      const emit = (candidate) => {
        if (candidate >= min && candidate <= max && !seen.has(candidate)) {
          seen.add(candidate);
          return true;
        }
        return false;
      };

      if (emit(target)) yield target;

      // Binary search steps moving from target toward value, then fine steps near value.
      let diff = value - target;
      while (diff !== 0) {
        const nextDiff = Math.trunc(diff / 2);
        const candidate = value - nextDiff;
        if (emit(candidate)) yield candidate;
        const mirror = target + nextDiff;
        if (emit(mirror)) yield mirror;
        if (nextDiff === 0) break;
        diff = nextDiff;
      }

      const stepTowardTarget = value > target ? value - 1 : value + 1;
      if (emit(stepTowardTarget)) yield stepTowardTarget;
    },
  };
}

/**
 * Generate a finite float in [min, max], shrinking toward 0 (clamped to [min, max]).
 * @param {number} [min=-1000]
 * @param {number} [max=1000]
 */
export function float(min = -1000, max = 1000) {
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) {
    throw new TypeError('float(min, max) requires finite numeric bounds');
  }
  if (min > max) {
    throw new RangeError(`float(min, max) requires min <= max (got ${min} > ${max})`);
  }
  const target = min <= 0 && max >= 0 ? 0 : min > 0 ? min : max;

  return {
    type: 'float',
    generate(rng) {
      return min + rng() * (max - min);
    },
    *shrink(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        return;
      }
      if (value === target) return;

      const seen = new Set([value]);
      const emit = (candidate) => {
        if (Number.isFinite(candidate) && candidate >= min && candidate <= max && !seen.has(candidate)) {
          seen.add(candidate);
          return true;
        }
        return false;
      };

      if (emit(target)) yield target;

      const truncated = Math.trunc(value);
      if (emit(truncated)) yield truncated;

      let current = value;
      for (let i = 0; i < 16; i++) {
        const mid = target + (current - target) / 2;
        if (Math.abs(mid - target) < 1e-9) break;
        if (emit(mid)) yield mid;
        const rounded = Math.round(mid * 1e4) / 1e4;
        if (emit(rounded)) yield rounded;
        current = mid;
      }
    },
  };
}

/**
 * Generate a boolean (false is considered smaller than true).
 */
export function boolean() {
  return {
    type: 'boolean',
    generate(rng) {
      return rng() >= 0.5;
    },
    *shrink(value) {
      if (value === true) yield false;
    },
  };
}

/**
 * Always generate a fixed constant value.
 * @param {any} value
 */
export function constant(value) {
  return {
    type: 'constant',
    generate() {
      return value;
    },
    *shrink() {
      // Constants cannot shrink further.
    },
  };
}

/**
 * Generate a string from a charset with bounded length.
 * @param {{ minLength?: number, maxLength?: number, charset?: string }} [options]
 */
export function string(options = {}) {
  const { minLength = 0, maxLength = 32, charset = DEFAULT_CHARSET } = options;
  if (!Number.isInteger(minLength) || !Number.isInteger(maxLength) || minLength < 0 || minLength > maxLength) {
    throw new RangeError('string() requires 0 <= minLength <= maxLength');
  }
  if (typeof charset !== 'string' || charset.length === 0) {
    throw new TypeError('string() requires a non-empty charset string');
  }
  const simplestChar = charset[0];

  return {
    type: 'string',
    generate(rng) {
      const len = minLength + Math.floor(rng() * (maxLength - minLength + 1));
      let out = '';
      for (let i = 0; i < len; i++) {
        out += charset[Math.floor(rng() * charset.length)];
      }
      return out;
    },
    *shrink(value) {
      if (typeof value !== 'string' || value.length < minLength || value.length > maxLength) {
        return;
      }
      const seen = new Set([value]);
      const emit = (candidate) => {
        if (candidate.length >= minLength && candidate.length <= maxLength && !seen.has(candidate)) {
          seen.add(candidate);
          return true;
        }
        return false;
      };

      if (value.length > minLength) {
        const minPrefix = value.slice(0, minLength);
        if (emit(minPrefix)) yield minPrefix;

        const half = Math.floor(value.length / 2);
        if (half >= minLength) {
          const left = value.slice(0, half);
          if (emit(left)) yield left;
          const right = value.slice(value.length - half);
          if (emit(right)) yield right;
        }

        // Remove individual characters.
        for (let i = 0; i < value.length; i++) {
          const removed = value.slice(0, i) + value.slice(i + 1);
          if (emit(removed)) yield removed;
        }
      }

      // Simplify individual characters toward charset[0].
      for (let i = 0; i < value.length; i++) {
        if (value[i] !== simplestChar) {
          const simplified = value.slice(0, i) + simplestChar + value.slice(i + 1);
          if (emit(simplified)) yield simplified;
        }
      }
    },
  };
}

/**
 * Generate an array of items from itemGen with length in [minLength, maxLength].
 * @param {{ generate: Function, shrink: Function }} itemGen
 * @param {{ minLength?: number, maxLength?: number }} [options]
 */
export function array(itemGen, options = {}) {
  assertGenerator(itemGen, 'array(itemGen)');
  const { minLength = 0, maxLength = 20 } = options;
  if (!Number.isInteger(minLength) || !Number.isInteger(maxLength) || minLength < 0 || minLength > maxLength) {
    throw new RangeError('array() requires 0 <= minLength <= maxLength');
  }

  return {
    type: 'array',
    generate(rng) {
      const len = minLength + Math.floor(rng() * (maxLength - minLength + 1));
      const out = new Array(len);
      for (let i = 0; i < len; i++) {
        out[i] = itemGen.generate(rng);
      }
      return out;
    },
    *shrink(value) {
      if (!Array.isArray(value) || value.length < minLength || value.length > maxLength) {
        return;
      }

      if (value.length > minLength) {
        if (minLength === 0 && value.length > 0) {
          yield [];
        }

        const half = Math.floor(value.length / 2);
        if (half >= minLength && half < value.length) {
          yield value.slice(0, half);
          yield value.slice(value.length - half);
        }

        // Remove one element at a time.
        for (let i = 0; i < value.length; i++) {
          if (value.length - 1 >= minLength) {
            yield [...value.slice(0, i), ...value.slice(i + 1)];
          }
        }
      }

      // Shrink individual elements in place.
      for (let i = 0; i < value.length; i++) {
        for (const shrunkItem of itemGen.shrink(value[i])) {
          const copy = value.slice();
          copy[i] = shrunkItem;
          yield copy;
        }
      }
    },
  };
}

/**
 * Choose uniformly among multiple generators.
 * Supports oneOf(gen1, gen2, ...) or oneOf([gen1, gen2, ...]).
 */
export function oneOf(...args) {
  const gens = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  if (gens.length === 0) {
    throw new RangeError('oneOf() requires at least one generator');
  }
  for (const g of gens) {
    assertGenerator(g, 'oneOf()');
  }

  return {
    type: 'oneOf',
    generate(rng) {
      const idx = Math.floor(rng() * gens.length);
      return gens[idx].generate(rng);
    },
    *shrink(value) {
      for (const g of gens) {
        for (const candidate of g.shrink(value)) {
          yield candidate;
        }
      }
    },
  };
}

/**
 * Generate a plain object whose keys map to values produced by the corresponding generators.
 * @param {Record<string, { generate: Function, shrink: Function }>} shape
 */
export function record(shape) {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) {
    throw new TypeError('record(shape) requires a plain object mapping keys to generators');
  }
  const keys = Object.keys(shape);
  for (const k of keys) {
    assertGenerator(shape[k], `record().${k}`);
  }

  return {
    type: 'record',
    generate(rng) {
      const out = {};
      for (const k of keys) {
        out[k] = shape[k].generate(rng);
      }
      return out;
    },
    *shrink(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return;
      }
      for (const k of keys) {
        if (!(k in value)) continue;
        for (const shrunkField of shape[k].shrink(value[k])) {
          yield { ...value, [k]: shrunkField };
        }
      }
    },
  };
}

/**
 * Generate arbitrary valid JSON values (null, boolean, number, string, array, object)
 * up to maxDepth nesting.
 * @param {{ maxDepth?: number, maxBreadth?: number }} [options]
 */
export function jsonValue(options = {}) {
  const { maxDepth = 3, maxBreadth = 5 } = options;
  if (!Number.isInteger(maxDepth) || maxDepth < 0) {
    throw new RangeError('jsonValue() requires maxDepth >= 0');
  }
  if (!Number.isInteger(maxBreadth) || maxBreadth < 0) {
    throw new RangeError('jsonValue() requires maxBreadth >= 0');
  }

  const intGen = int(-1000, 1000);
  const floatGen = float(-1000, 1000);
  const strGen = string({ minLength: 0, maxLength: 16 });
  const keyGen = string({
    minLength: 1,
    maxLength: 8,
    charset: 'abcdefghijklmnopqrstuvwxyz0123456789_',
  });
  const boolGen = boolean();

  function generateAtDepth(rng, depth) {
    const maxKind = depth <= 0 ? 5 : 7;
    const kind = Math.floor(rng() * maxKind);
    switch (kind) {
      case 0:
        return null;
      case 1:
        return boolGen.generate(rng);
      case 2:
        return intGen.generate(rng);
      case 3:
        return Math.round(floatGen.generate(rng) * 1e4) / 1e4;
      case 4:
        return strGen.generate(rng);
      case 5: {
        const len = Math.floor(rng() * (maxBreadth + 1));
        const arr = new Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = generateAtDepth(rng, depth - 1);
        }
        return arr;
      }
      default: {
        const len = Math.floor(rng() * (maxBreadth + 1));
        const obj = {};
        for (let i = 0; i < len; i++) {
          const k = keyGen.generate(rng);
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          obj[k] = generateAtDepth(rng, depth - 1);
        }
        return obj;
      }
    }
  }

  function* shrinkJson(value) {
    if (value === null || value === undefined) return;
    if (typeof value === 'boolean') {
      if (value) yield false;
      yield null;
      return;
    }
    if (typeof value === 'number') {
      if (Number.isInteger(value) && value >= -1000 && value <= 1000) {
        yield* intGen.shrink(value);
      } else if (Number.isFinite(value)) {
        if (value !== 0) yield 0;
        const t = Math.trunc(value);
        if (t !== value) yield t;
      }
      return;
    }
    if (typeof value === 'string') {
      if (value.length <= 16) {
        yield* strGen.shrink(value);
      } else {
        yield '';
        yield value.slice(0, Math.floor(value.length / 2));
      }
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > 0) {
        yield [];
        for (const item of value) {
          yield item;
        }
        const half = Math.floor(value.length / 2);
        if (half > 0 && half < value.length) {
          yield value.slice(0, half);
          yield value.slice(value.length - half);
        }
        for (let i = 0; i < value.length; i++) {
          yield [...value.slice(0, i), ...value.slice(i + 1)];
        }
        for (let i = 0; i < value.length; i++) {
          for (const shrunkItem of shrinkJson(value[i])) {
            const copy = value.slice();
            copy[i] = shrunkItem;
            yield copy;
          }
        }
      }
      return;
    }
    if (typeof value === 'object') {
      const keys = Object.keys(value);
      if (keys.length > 0) {
        yield {};
        for (const k of keys) {
          yield value[k];
        }
        for (const k of keys) {
          const copy = { ...value };
          delete copy[k];
          yield copy;
        }
        for (const k of keys) {
          for (const shrunkVal of shrinkJson(value[k])) {
            yield { ...value, [k]: shrunkVal };
          }
        }
      }
    }
  }

  return {
    type: 'jsonValue',
    generate(rng) {
      return generateAtDepth(rng, maxDepth);
    },
    shrink: shrinkJson,
  };
}

/**
 * Assert that an object implements the PropBench generator interface.
 */
function assertGenerator(gen, context) {
  if (!gen || typeof gen.generate !== 'function' || typeof gen.shrink !== 'function') {
    throw new TypeError(`${context} expects a generator with generate(rng) and shrink(value)`);
  }
}

/**
 * Safe structured clone helper so counterexamples cannot be mutated by predicates.
 */
function cloneValue(value) {
  if (value === null || typeof value !== 'object') return value;
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
}

/**
 * Evaluate a predicate on a sample.
 * A predicate fails if it returns strictly `false` or throws an exception.
 */
function evaluatePredicate(predicate, sample) {
  try {
    const res = predicate(cloneValue(sample));
    if (res === false) {
      return { passed: false, error: 'Predicate returned false' };
    }
    return { passed: true, error: null };
  } catch (err) {
    return {
      passed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Run a property-based test with deterministic PRNG seeding and automatic shrinking.
 *
 * @param {{ generate: Function, shrink: Function }} gen
 * @param {(value: any) => boolean | void} predicate
 * @param {{ seed?: number, numRuns?: number, maxShrinks?: number }} [options]
 * @returns {{
 *   ok: boolean,
 *   seed: number,
 *   numRuns: number,
 *   passed: number,
 *   counterexample: any,
 *   shrunkCounterexample: any,
 *   shrinkSteps: number,
 *   error: string | null
 * }}
 */
export function forAll(gen, predicate, options = {}) {
  assertGenerator(gen, 'forAll(gen, predicate)');
  if (typeof predicate !== 'function') {
    throw new TypeError('forAll() requires a predicate function');
  }

  const seed = normalizeSeed(options.seed ?? 42);
  const numRuns = options.numRuns ?? 100;
  const maxShrinks = options.maxShrinks ?? 200;

  if (!Number.isInteger(numRuns) || numRuns < 0) {
    throw new RangeError('numRuns must be a non-negative integer');
  }
  if (!Number.isInteger(maxShrinks) || maxShrinks < 0) {
    throw new RangeError('maxShrinks must be a non-negative integer');
  }

  const rng = mulberry32(seed);
  let passed = 0;

  for (let i = 0; i < numRuns; i++) {
    const sample = gen.generate(rng);
    const outcome = evaluatePredicate(predicate, sample);
    if (outcome.passed) {
      passed++;
      continue;
    }

    const counterexample = cloneValue(sample);
    let current = cloneValue(sample);
    let currentError = outcome.error;
    let shrinkSteps = 0;
    let shrinkEvaluations = 0;

    while (shrinkEvaluations < maxShrinks) {
      let improved = false;
      for (const candidate of gen.shrink(current)) {
        if (shrinkEvaluations >= maxShrinks) break;
        shrinkEvaluations++;
        const candOutcome = evaluatePredicate(predicate, candidate);
        if (!candOutcome.passed) {
          current = cloneValue(candidate);
          currentError = candOutcome.error;
          shrinkSteps++;
          improved = true;
          break;
        }
      }
      if (!improved) break;
    }

    return {
      ok: false,
      seed,
      numRuns,
      passed,
      counterexample,
      shrunkCounterexample: current,
      shrinkSteps,
      error: currentError,
    };
  }

  return {
    ok: true,
    seed,
    numRuns,
    passed,
    counterexample: null,
    shrunkCounterexample: null,
    shrinkSteps: 0,
    error: null,
  };
}
