/**
 * Next selection in a list that starts with nothing selected (`null`):
 * forward from nothing picks the first item, backward the last, wrapping.
 */
export function cycle(
  current: number | null,
  dir: 1 | -1,
  count: number,
): number | null {
  if (count === 0) return null;
  if (current === null) return dir > 0 ? 0 : count - 1;
  return (current + dir + count) % count;
}
