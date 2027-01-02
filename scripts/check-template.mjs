// Type checks and bundles templates/cloudflare with this workspace's packages
// instead of npm's, so a change to one of them can't break the template unseen.
// Needs `pnpm -r build` first. What it does is tested in
// packages/server/tests/cloudflare-template.test.ts.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'chatcops-template-')));
const run = (bin, ...args) => execFileSync(process.execPath, [bin, ...args], { cwd: dir, stdio: 'inherit', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

try {
  cpSync(join(repo, 'templates/cloudflare'), dir, { recursive: true, filter: (path) => !/node_modules|\.wrangler/.test(path) });
  const { dependencies, devDependencies } = json(join(dir, 'package.json'));
  const link = (name, target) => {
    mkdirSync(dirname(join(dir, 'node_modules', name)), { recursive: true });
    symlinkSync(realpathSync(target), join(dir, 'node_modules', name), 'junction');
  };
  for (const [name, range] of Object.entries(dependencies)) {
    const from = join(repo, 'packages', name.replace('@chatcops/', ''));
    const { version } = json(join(from, 'package.json'));
    // ^1.5.0 stops at 2.0.0, and ^0.3.1 at 0.4.0.
    const line = (v) => v.replace('^', '').split('.').slice(0, v.startsWith('0.') || v.startsWith('^0.') ? 2 : 1).join('.');
    if (line(range) !== line(version)) console.warn(`::warning::templates/cloudflare asks for ${name} ${range}, and this repo has ${version}. Update it after the release.`);
    link(name, from);
  }
  for (const name of Object.keys(devDependencies)) link(name, join(repo, name === 'wrangler' ? 'website' : '.', 'node_modules', name));
  run(join(dir, 'node_modules/typescript/bin/tsc'));
  run(join(dir, 'node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
