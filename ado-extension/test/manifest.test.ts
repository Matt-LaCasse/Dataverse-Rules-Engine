import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const read = (path: string) => JSON.parse(readFileSync(resolve(__dirname, '..', path), 'utf8'));
// The tasks of the v0.1.0.5 extension. An organization can have both extensions installed.
const OLD_TASK_IDS = ['20bf3481-023f-4a9c-a934-931b1586b6c6', '2d604db4-5d2e-4e71-89df-fe02d4d52357'];

it('publishes as MattLaCasse', () => {
  expect(read('vss-extension.json').publisher).toBe('MattLaCasse');
});

it('gives each task an ID of its own, different from the v0.1.0.5 tasks', () => {
  const ids = ['RulesTransportExport', 'RulesTransportImport'].map((task) => read(`tasks/${task}/task.json`).id.toLowerCase());
  expect(new Set([...ids, ...OLD_TASK_IDS]).size).toBe(4);
});

it('names each task differently from the v0.1.0.5 tasks, so a pipeline that uses those still resolves', () => {
  const names = ['RulesTransportExport', 'RulesTransportImport'].map((task) => read(`tasks/${task}/task.json`).name);
  expect(names).toEqual(['RulesEngineExport', 'RulesEngineImport']);
});
