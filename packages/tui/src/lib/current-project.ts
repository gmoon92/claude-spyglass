/**
 * current-project — derive the project name TUI should focus on.
 *
 * Order: SPYGLASS_PROJECT env var → basename(process.cwd()).
 * Set SPYGLASS_ALL_PROJECTS=1 to disable filtering.
 */

import { basename } from 'node:path';
import { setting } from '@spyglass/types';

export type CurrentProject = {
  name: string | null;
  showAll: boolean;
};

export function getCurrentProject(): CurrentProject {
  const showAll = setting('SPYGLASS_ALL_PROJECTS') === '1';
  if (showAll) return { name: null, showAll: true };

  const explicit = setting('SPYGLASS_PROJECT')?.trim();
  if (explicit) return { name: explicit, showAll: false };

  const cwd = process.cwd();
  const name = basename(cwd);
  return { name: name || null, showAll: false };
}
