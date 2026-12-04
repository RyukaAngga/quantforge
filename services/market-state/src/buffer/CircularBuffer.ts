/**
 * Bounded Circular Ring Buffer with O(1) push and FIFO eviction.
 * Pre-allocates array up to capacity.
 */
export class CircularBuffer<T> {
  private buffer: Array<T | undefined>;
  private head: number = 0;
  private count: number = 0;
  private readonly _capacity: number;

  constructor(capacity: number) {
    if (capacity <= 0 || !Number.isInteger(capacity)) {
      throw new Error(`Capacity must be a positive integer, received: ${capacity}`);
    }
    this._capacity = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  get capacity(): number {
    return this._capacity;
  }

  size(): number {
    return this.count;
  }

  isFull(): boolean {
    return this.count === this._capacity;
  }

  isEmpty(): boolean {
    return this.count === 0;
  }

  push(item: T): void {
    if (this.count < this._capacity) {
      const writeIndex = (this.head + this.count) % this._capacity;
      this.buffer[writeIndex] = item;
      this.count++;
    } else {
      // Buffer is full: overwrite oldest at head and advance head
      this.buffer[this.head] = item;
      this.head = (this.head + 1) % this._capacity;
    }
  }

  /**
   * Returns item at logical index 0..count-1, where 0 is the oldest item.
   */
  get(index: number): T | undefined {
    if (index < 0 || index >= this.count) {
      return undefined;
    }
    const physicalIndex = (this.head + index) % this._capacity;
    return this.buffer[physicalIndex];
  }

  /**
   * Returns the newest item (at index count - 1).
   */
  latest(): T | undefined {
    if (this.count === 0) return undefined;
    return this.get(this.count - 1);
  }

  /**
   * Returns all items in chronological order (oldest to newest).
   */
  toArray(): T[] {
    const result: T[] = new Array(this.count);
    for (let i = 0; i < this.count; i++) {
      result[i] = this.buffer[(this.head + i) % this._capacity] as T;
    }
    return result;
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }

  clone(): CircularBuffer<T> {
    const copy = new CircularBuffer<T>(this._capacity);
    for (let i = 0; i < this.count; i++) {
      copy.push(this.buffer[(this.head + i) % this._capacity] as T);
    }
    return copy;
  }
}
