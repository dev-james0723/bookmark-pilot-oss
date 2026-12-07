export const recall = { instructions: 'Recover candidate saved items using meaning, date range, author, project and media clues. Return evidence IDs and explain each match; uncertainty stays explicit.',
  tools: ['library.search', 'library.retrieveEvidence', 'bookmark.get', 'project.listFocus'] };
