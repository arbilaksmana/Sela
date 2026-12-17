import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2] ?? 'nsis';
const target = mode === 'dir' ? ['--win', 'dir', '--x64'] : ['--win', 'nsis', '--x64'];
const env = { ...process.env };
for (const key of ['CI', 'GITHUB_TOKEN', 'GH_TOKEN', 'GITLAB_TOKEN', 'KEYGEN_TOKEN', 'BITBUCKET_TOKEN', 'BT_TOKEN', 'PUBLISH_FOR_PULL_REQUEST']) {
  delete env[key];
}
const cli = fileURLToPath(new URL('../node_modules/electron-builder/cli.js', import.meta.url));
const child = spawn(process.execPath, [cli, ...target, '--publish', 'never'], { stdio: 'inherit', env, shell: false });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
