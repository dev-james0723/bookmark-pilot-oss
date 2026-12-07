export type LibraryStatus = {
  loaded: number; totalStored: number | null; complete: boolean;
  lastSuccessAt: string | null; observedAt: string; stale: boolean; reason?: string;
};
export type BookmarkPage<T> = { data: T[]; next_cursor: string | null; total_count: number | null };
export type BookmarkInventory<T> = { items: T[]; status: LibraryStatus };

export function validateBookmarkPage<T extends {id:string}>(value:unknown,after:string|null,limit:number,direction:'asc'|'desc'='asc'):BookmarkPage<T> {
  if(!value||typeof value!=='object')throw new Error('BOOKMARK_PAGE_INVALID');
  const page=value as BookmarkPage<T>;
  if(!Array.isArray(page.data)||page.data.length>limit
    ||!(page.next_cursor===null||typeof page.next_cursor==='string')
    ||!(page.total_count===null||(Number.isSafeInteger(page.total_count)&&page.total_count>=0)))throw new Error('BOOKMARK_PAGE_INVALID');
  let previous=after;
  for(const row of page.data) {
    if(!row||typeof row.id!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(row.id)
      ||(previous!==null&&(direction==='asc'?row.id<=previous:row.id>=previous)))throw new Error('BOOKMARK_PAGE_INVALID');
    previous=row.id;
  }
  if(page.next_cursor!==null&&(!page.data.length||page.next_cursor!==previous||page.next_cursor===after))throw new Error('BOOKMARK_PAGE_INVALID');
  return page;
}

export async function collectBookmarkPages<T extends { id: string }>(
  read: (after: string | null, limit: number) => Promise<BookmarkPage<T>>,
  options: { pageSize?: number; maxPages?: number } = {},
): Promise<BookmarkInventory<T>> {
  const pageSize = Math.min(500, Math.max(1, Math.floor(options.pageSize || 500)));
  const maxPages = Math.min(100, Math.max(1, Math.floor(options.maxPages || 100)));
  const items: T[] = []; let cursor: string | null = null; let total: number | null = null; let complete = false;
  for (let page = 0; page < maxPages; page++) {
    const result = validateBookmarkPage<T>(await read(cursor, pageSize),cursor,pageSize);
    let previous = cursor;
    for (const row of result.data) {
      if (!row || typeof row.id !== 'string' || !row.id || (previous !== null && row.id <= previous)) throw new Error('BOOKMARK_PAGE_INVALID');
      previous = row.id; items.push(row);
    }
    if (Number.isSafeInteger(result.total_count) && result.total_count! >= 0) total=result.total_count;
    else total=null;
    if (result.next_cursor === null) { complete = total !== null && total === items.length; break; }
    if (!result.data.length || result.next_cursor !== previous || result.next_cursor === cursor) throw new Error('BOOKMARK_PAGE_INVALID');
    cursor = result.next_cursor;
  }
  return { items, status: { loaded: items.length, totalStored: total, complete, lastSuccessAt: null,
    observedAt: new Date().toISOString(), stale: true, ...(!complete ? { reason: 'INVENTORY_INCOMPLETE' } : {}) } };
}
