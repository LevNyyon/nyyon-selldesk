// Local build: this install's projects, one per desk, come from nyyon.json. host/hooks.mjs serves its own version of this
// file when the CRM loads (host/config.mjs projects()), so this one is only its shape.
export const PROJECTS = {};

export const SOURCES = Object.entries(PROJECTS).flatMap(([project, p]) => p.sources.map(s => ({ ...s, project })));
export const sourceById = id => SOURCES.find(s => s.id === String(id || '').split('/')[0]);
export const projectName = k => PROJECTS[k]?.name || k;
