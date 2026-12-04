import { describe, it, expect } from 'vitest';
import { CircularBuffer } from '../../services/market-state/src/index.js';

describe('CircularBuffer (Zero-Alloc Bounded Ring Buffer)', () => {
  it('initializes with capacity and empty state', () => {
    const buf = new CircularBuffer<number>(5);
    expect(buf.capacity).toBe(5);
    expect(buf.size()).toBe(0);
    expect(buf.isEmpty()).toBe(true);
    expect(buf.isFull()).toBe(false);
  });

  it('rejects invalid non-positive or non-integer capacities', () => {
    expect(() => new CircularBuffer<number>(0)).toThrow();
    expect(() => new CircularBuffer<number>(-5)).toThrow();
    expect(() => new CircularBuffer<number>(2.5)).toThrow();
  });

  it('pushes items up to capacity and maintains chronological order', () => {
    const buf = new CircularBuffer<string>(3);
    buf.push('a');
    buf.push('b');
    buf.push('c');

    expect(buf.size()).toBe(3);
    expect(buf.isFull()).toBe(true);
    expect(buf.toArray()).toEqual(['a', 'b', 'c']);
    expect(buf.get(0)).toBe('a');
    expect(buf.get(1)).toBe('b');
    expect(buf.get(2)).toBe('c');
    expect(buf.latest()).toBe('c');
  });

  it('evicts oldest items FIFO when pushed beyond capacity', () => {
    const buf = new CircularBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.push(3);
    buf.push(4); // evicts 1
    buf.push(5); // evicts 2

    expect(buf.size()).toBe(3);
    expect(buf.isFull()).toBe(true);
    expect(buf.toArray()).toEqual([3, 4, 5]);
    expect(buf.get(0)).toBe(3);
    expect(buf.latest()).toBe(5);
  });

  it('returns undefined for out-of-range index access', () => {
    const buf = new CircularBuffer<number>(3);
    buf.push(10);
    expect(buf.get(-1)).toBeUndefined();
    expect(buf.get(1)).toBeUndefined();
    expect(buf.get(100)).toBeUndefined();
  });

  it('clears state correctly', () => {
    const buf = new CircularBuffer<number>(3);
    buf.push(1);
    buf.push(2);
    buf.clear();

    expect(buf.size()).toBe(0);
    expect(buf.isEmpty()).toBe(true);
    expect(buf.toArray()).toEqual([]);
  });

  it('clones buffer independently', () => {
    const buf = new CircularBuffer<number>(3);
    buf.push(1);
    buf.push(2);

    const clone = buf.clone();
    expect(clone.toArray()).toEqual([1, 2]);

    clone.push(3);
    expect(clone.size()).toBe(3);
    expect(buf.size()).toBe(2);
  });
});
