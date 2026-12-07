/** SQL bounds individual rows. Reserve 512 bytes for envelope keys, cursor and separators. */
export function feedPage<T,U>(rows:T[], limit:number, byteBudget:number, project:(row:T)=>U) {
  const items: U[]=[];
  let bytes=512;
  for (const row of rows.slice(0,limit)) {
    const item=project(row);
    const size=Buffer.byteLength(JSON.stringify(item),'utf8')+1;
    if (bytes+size>byteBudget) {
      if (!items.length) throw new Error('FEED_ROW_EXCEEDS_BOUND');
      break;
    }
    items.push(item);
    bytes+=size;
  }
  return {items,last:rows[items.length-1],hasMore:rows.length>items.length};
}
