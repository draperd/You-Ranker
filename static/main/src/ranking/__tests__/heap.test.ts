import { MinHeap } from "../heap";
import { mulberry32, randomInt } from "./helpers";

const byNumber = (a: number, b: number) => a - b;

describe("MinHeap", () => {
  it("is empty to start with", () => {
    const heap = new MinHeap<number>(byNumber);
    expect(heap.size).toBe(0);
    expect(heap.peek()).toBeUndefined();
    expect(heap.pop()).toBeUndefined();
  });

  it("pops a single item and is empty again", () => {
    const heap = new MinHeap<number>(byNumber);
    heap.push(7);
    expect(heap.size).toBe(1);
    expect(heap.peek()).toBe(7);
    expect(heap.pop()).toBe(7);
    expect(heap.size).toBe(0);
  });

  it("pops in ascending order, peek showing the minimum", () => {
    const heap = new MinHeap<number>(byNumber);
    for (const value of [5, 3, 8, 1, 9, 2, 7, 3]) heap.push(value);
    expect(heap.peek()).toBe(1);
    const popped: number[] = [];
    while (heap.size > 0) popped.push(heap.pop() as number);
    expect(popped).toEqual([1, 2, 3, 3, 5, 7, 8, 9]);
  });

  it("uses the comparator, e.g. for a max-heap", () => {
    const heap = new MinHeap<string>((a, b) => (a < b ? 1 : a > b ? -1 : 0));
    for (const value of ["b", "d", "a", "c"]) heap.push(value);
    expect([heap.pop(), heap.pop(), heap.pop(), heap.pop()]).toEqual([
      "d",
      "c",
      "b",
      "a",
    ]);
  });

  it("matches a sort on random interleaved pushes and pops", () => {
    const rand = mulberry32(42);
    const heap = new MinHeap<number>(byNumber);
    const model: number[] = [];
    for (let step = 0; step < 2000; step++) {
      if (model.length > 0 && rand() < 0.4) {
        model.sort(byNumber);
        expect(heap.pop()).toBe(model.shift());
      } else {
        const value = randomInt(rand, 100);
        heap.push(value);
        model.push(value);
      }
      expect(heap.size).toBe(model.length);
    }
  });
});
