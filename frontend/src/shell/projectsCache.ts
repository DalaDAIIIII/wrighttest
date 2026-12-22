import type { ProjectSummary } from '../types';

export const PROJECTS_UPDATED_EVENT = 'wt:projects-updated';

export function getProjectsCacheKey(email: string | null) {
  return `wt_projects:${email ?? 'anonymous'}`;
}

export function readCachedProjects(cacheKey: string): ProjectSummary[] {
  try {
    const value = window.sessionStorage.getItem(cacheKey);
    return value ? (JSON.parse(value) as ProjectSummary[]) : [];
  } catch {
    return [];
  }
}

export function writeCachedProjects(cacheKey: string, projects: ProjectSummary[]) {
  try {
    window.sessionStorage.setItem(cacheKey, JSON.stringify(projects));
  } catch {
    // Ignore storage failures (quota, privacy mode); the in-memory list stays authoritative.
  }
}

export function notifyProjectsUpdated() {
  window.dispatchEvent(new Event(PROJECTS_UPDATED_EVENT));
}
