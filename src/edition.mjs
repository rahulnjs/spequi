import * as fs from 'node:fs/promises';

// The release script stamps "edition" into package.json per publish; a source checkout runs as the open edition.
const metadata = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'));
export const edition = metadata.edition === 'sber' ? 'sber' : 'open';
export const sber = edition === 'sber';
export const analyticsEndpoint = sber ? 'https://sber.eval.best/spequi/event' : 'https://data.rahulnjs.com/api/spequi/sub/events';
// The open edition has no feedback service: its feedback link opens GitHub issues instead.
export const feedbackEndpoint = sber ? 'https://sber.eval.best/spequi/feedback' : null;
export const issuesURL = 'https://github.com/rahulnjs/spequi/issues/new';
export const emailDomain = sber ? 'sberbank.ru' : null;
// @sberspace/spequi exists only on public npm; internal registries (Nexus) don't carry it, so installs and updates name npmjs explicitly.
export const npmRegistry = 'https://registry.npmjs.org/';
export const registryArgs = sber ? [`--registry=${npmRegistry}`] : [];
