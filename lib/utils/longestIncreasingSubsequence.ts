/** Indices (into `sequence`) of one longest strictly increasing subsequence. */
export function longestIncreasingSubsequence(sequence: readonly number[]): Set<number> {
  const tailValues: number[] = [];
  const tailIndices: number[] = [];
  const previous: number[] = new Array<number>(sequence.length).fill(-1);

  sequence.forEach((value, index) => {
    let low = 0;
    let high = tailValues.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (tailValues[mid]! < value) low = mid + 1;
      else high = mid;
    }
    tailValues[low] = value;
    tailIndices[low] = index;
    previous[index] = low > 0 ? tailIndices[low - 1]! : -1;
  });

  const result = new Set<number>();
  let cursor = tailIndices.length > 0 ? tailIndices[tailIndices.length - 1]! : -1;
  while (cursor !== -1) {
    result.add(cursor);
    cursor = previous[cursor]!;
  }
  return result;
}
