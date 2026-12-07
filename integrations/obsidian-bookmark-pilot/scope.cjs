/* eslint-disable @typescript-eslint/no-require-imports */
// Guard every Obsidian adapter operation; refuse symbolic links and path escapes.
const fs = require('node:fs');
const path = require('node:path');
const { scoped } = require('./core.cjs');

function confinedVault(vault, root) {
  const base = fs.realpathSync(root);
  function verify(relative) {
    if (typeof relative !== 'string') throw new Error('VAULT_PATH_DENIED');
    const parts = relative.split('/');
    if (parts[0] !== 'Social Intelligence' ||
        parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.') || part.includes('\\'))) {
      throw new Error('VAULT_PATH_DENIED');
    }
    if (fs.realpathSync(base) !== base) throw new Error('VAULT_ROOT_CHANGED');
    let cursor = base;
    for (const part of parts) {
      cursor = path.join(cursor, part);
      try {
        if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('VAULT_SYMLINK_DENIED');
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        throw error;
      }
    }
    return relative;
  }
  return {
    getMarkdownFiles() {
      return vault.getMarkdownFiles().filter(file => {
        if (!scoped(file.path)) return false;
        try { verify(file.path); return true; } catch { return false; }
      });
    },
    getAbstractFileByPath(relative) { return vault.getAbstractFileByPath(verify(relative)); },
    createFolder(relative) { return vault.createFolder(verify(relative)); },
    create(relative, text) {
      if (!scoped(relative)) throw new Error('VAULT_PATH_DENIED');
      return vault.create(verify(relative), text);
    },
    read(file) {
      if (!scoped(file.path)) throw new Error('VAULT_PATH_DENIED');
      verify(file.path);
      return vault.read(file);
    },
    process(file, transform) {
      if (!scoped(file.path)) throw new Error('VAULT_PATH_DENIED');
      verify(file.path);
      return vault.process(file, text => { verify(file.path); return transform(text); });
    }
  };
}
module.exports = { confinedVault };
