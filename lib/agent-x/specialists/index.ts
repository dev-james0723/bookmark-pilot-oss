import type { SpecialistName } from '../contracts';
import { reader } from './reader';
import { librarian } from './librarian';
import { watchIt } from './watch-it';
import { recall } from './recall';
import { researcher } from './researcher';
import { synthesizer } from './synthesizer';
import { operator } from './operator';
export const specialists: Record<SpecialistName, { instructions: string; tools: string[] }> = {
  reader, librarian, 'watch-it': watchIt, recall, researcher, synthesizer, operator,
};
