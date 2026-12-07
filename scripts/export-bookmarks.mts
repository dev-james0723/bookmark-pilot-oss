import { readFile } from 'node:fs/promises';
import { exportMarkdownSnapshot } from '../lib/markdown-export.ts';
const args=process.argv.slice(2);const input=args[args.indexOf('--input')+1];const output=args[args.indexOf('--out')+1];
if(!args.includes('--input')||!args.includes('--out')||!input||!output)throw new Error('Usage: node --experimental-strip-types scripts/export-bookmarks.mts --input <snapshot.json> --out <explicit-staging-folder>');
const snapshot=JSON.parse(await readFile(input,'utf8'));
if(snapshot.format!=='bookmark-pilot.markdown/v1')throw new Error('EXPORT_FORMAT_INVALID');
console.log(JSON.stringify(await exportMarkdownSnapshot(snapshot,output),null,2));
