import type { Evidence } from '../contracts';
export interface ApprovedResearchAdapter { search(query: string, signal: AbortSignal): Promise<Evidence[]> }
export const researcher = { instructions: 'Separate Your Library and Current Web Research. Only approved external retrieval is evidence. If unavailable, disclose that no current web research ran. Never save findings automatically.',
  tools: ['library.retrieveEvidence', 'bookmark.get'] };
