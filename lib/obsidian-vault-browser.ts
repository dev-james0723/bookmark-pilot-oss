import { isVaultNotePath, MAX_NOTE_BYTES, MAX_NOTES, VAULT_SCOPE, type VaultGraph, type VaultNote } from './obsidian-graph';

export type VaultDirectory = FileSystemDirectoryHandle & {
  values(): AsyncIterableIterator<FileSystemFileHandle | FileSystemDirectoryHandle>;
  queryPermission(options: {mode:'read'}): Promise<PermissionState>;
  requestPermission(options: {mode:'read'}): Promise<PermissionState>;
};
export type VaultPicker = (options:{mode:'read';id:string;startIn:'documents'}) => Promise<VaultDirectory>;
export const vaultPicker = () => (window as unknown as {showDirectoryPicker?: VaultPicker}).showDirectoryPicker;
// Keep read permission in the current website runtime. No note or graph
// content is persisted; a hard reload requires a new owner gesture.
let activeHandle: VaultDirectory | undefined;
let activeSnapshot: VaultGraph | undefined;
export function loadVaultHandle(): VaultDirectory | undefined { return activeHandle; }
export function storeVaultHandle(handle?: VaultDirectory) { activeHandle = handle; activeSnapshot = undefined; }
export function loadVaultSnapshot() { return activeSnapshot; }
export function storeVaultSnapshot(graph: VaultGraph) { activeHandle = undefined; activeSnapshot = graph; }
export async function readVaultFiles(files: FileList): Promise<VaultNote[]> {
  const notes: VaultNote[] = [];
  for (const file of Array.from(files)) {
    const path = file.webkitRelativePath;
    if (!isVaultNotePath(path)) continue;
    if (file.size > MAX_NOTE_BYTES || notes.length >= MAX_NOTES)
      throw new Error('Vault graph exceeds the current note size or count limit.');
    notes.push({path,text:await file.text()});
  }
  return notes;
}
export async function readVaultDirectory(handle: VaultDirectory): Promise<VaultNote[]> {
  if (handle.name !== VAULT_SCOPE) throw new Error('Choose the Social Intelligence folder inside the existing Obsidian vault.');
  const notes: VaultNote[] = [];
  const allowed = ['Bookmarks','Topics','Platforms','Repositories','Teams and Projects','AC','AC Research'];
  async function walk(directory: VaultDirectory, prefix: string, depth: number) {
    if (depth > 8) throw new Error('Folder nesting exceeds the graph safety limit.');
    for await (const item of directory.values()) {
      if (item.name.startsWith('.') || item.name.includes('\\')) continue;
      const path = prefix + '/' + item.name;
      if (item.kind === 'directory') await walk(item as VaultDirectory,path,depth+1);
      else if (isVaultNotePath(path)) {
        const file = await item.getFile();
        if (file.size > MAX_NOTE_BYTES || notes.length >= MAX_NOTES) throw new Error('Vault graph exceeds the current note size or count limit.');
        notes.push({path,text:await file.text()});
      }
    }
  }
  for (const name of allowed) {
    let folder: FileSystemDirectoryHandle;
    try { folder = await handle.getDirectoryHandle(name); }
    catch (error) { if (error instanceof DOMException && error.name === 'NotFoundError') continue; throw error; }
    await walk(folder as VaultDirectory, VAULT_SCOPE + '/' + name, 1);
  }
  return notes;
}
