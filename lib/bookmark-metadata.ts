// Legacy snapshots expose the persisted column; current Store reads expose its alias.
export function bookmarkObservedAt(item:{observed_at?:string|null;last_seen_at?:string|null}):string|null {
  for(const value of [item.observed_at,item.last_seen_at]) {
    if(value&&Number.isFinite(Date.parse(value)))return value;
  }
  return null;
}
