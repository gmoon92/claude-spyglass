/**
 * current-project — derive the project name TUI should focus on.
 *
 * Order: SPYGLASS_PROJECT env var → basename(process.cwd()).
 * Set SPYGLASS_ALL_PROJECTS=1 to disable filtering.
 */

import { basename } from 'node:path';
import { config } from '@spyglass/types';

export type CurrentProject = {
  name: string | null;
  showAll: boolean;
};

export function getCurrentProject(): CurrentProject {
  const showAll = config.tui.allProjects;
  if (showAll) return { name: null, showAll: true };

  const explicit = config.tui.project?.trim();
  if (explicit) return { name: explicit, showAll: false };

  const cwd = process.cwd();
  const name = basename(cwd);
  return { name: name || null, showAll: false };
}
