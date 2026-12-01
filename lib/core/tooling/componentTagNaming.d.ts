export {
  clearRegistryCache,
  componentNameFromFile,
  extractLintableTemplate,
  findInvalidComponentTags,
  findProjectRoot,
  findRegisteredComponents,
} from './index.js';
export type { InvalidComponentTagIssue } from './index.js';

export function resolveComponentsDir(projectRoot: string, componentsDir?: string): string;
