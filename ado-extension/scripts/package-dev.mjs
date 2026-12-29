// Packages the private test extension (MattLaCasse.rules-transport-tasks-dev) from the built
// public tasks. It keeps the private extension's own task ids, task names and contribution ids, so
// both extensions can be installed in one organization.
// Run after `npm run build`. Optional argument: the output folder (default dist).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const DEV_TASKS = {
  RulesTransportExport: { id: 'ca3c26a2-b86e-4bec-b99e-b0e2b172ecdb', name: 'RulesTransportExportDev', contribution: 'rules-transport-export-dev-task' },
  RulesTransportImport: { id: '91012747-7281-4790-bfa1-ba95ec095da7', name: 'RulesTransportImportDev', contribution: 'rules-transport-import-dev-task' },
};

const out = process.argv[2] ?? 'dist';
const stage = 'dist/dev-stage';
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync('images', join(stage, 'images'), { recursive: true });
cpSync('overview.md', join(stage, 'overview.md'));

const manifest = { ...JSON.parse(readFileSync('vss-extension.json', 'utf8')), ...JSON.parse(readFileSync('vss-extension.dev.json', 'utf8')) };
for (const [folder, dev] of Object.entries(DEV_TASKS)) {
  const to = join(stage, 'tasks', folder);
  mkdirSync(to, { recursive: true });
  for (const file of ['index.js', 'lib.json', 'task.json']) cpSync(join('tasks', folder, file), join(to, file));
  const task = JSON.parse(readFileSync(join(to, 'task.json'), 'utf8'));
  writeFileSync(join(to, 'task.json'), JSON.stringify({ ...task, id: dev.id, name: dev.name, friendlyName: `${task.friendlyName} (dev)` }, null, 2) + '\n');
  const contribution = manifest.contributions.find((c) => c.properties.name === `tasks/${folder}`);
  if (!contribution) throw new Error(`No contribution for tasks/${folder} in vss-extension.json.`);
  contribution.id = dev.contribution;
}
writeFileSync(join(stage, 'vss-extension.json'), JSON.stringify(manifest, null, 2) + '\n');

execFileSync('npx', ['tfx', 'extension', 'create', '--root', stage, '--manifest-globs', 'vss-extension.json', '--output-path', out],
  { stdio: 'inherit', shell: process.platform === 'win32' });
