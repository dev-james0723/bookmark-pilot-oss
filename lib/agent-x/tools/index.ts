import { ToolRegistry } from '../tool-registry';
import { libraryTools } from './library';
import { bookmarkTools } from './bookmark';
import { videoTools } from './video';
import { actionTools } from './actions';
import { decisionTools } from './decisions';
import { watchedSourceTools } from './watched-sources';
import { projectTools } from './projects';
import { graphTools } from './graph';
export function createToolRegistry() { return new ToolRegistry([...libraryTools, ...bookmarkTools, ...videoTools, ...actionTools,
  ...decisionTools, ...watchedSourceTools, ...projectTools, ...graphTools]); }
