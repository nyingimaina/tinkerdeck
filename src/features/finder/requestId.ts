// One monotonic request id for both finder surfaces (A4). A newer request supersedes an older one,
// so a late reply from an old query or scope is always discarded.
let last = 0;

/** The next request id. Ids only ever grow, for the whole life of the window. */
export function nextRequestId(): number {
  last += 1;
  return last;
}
