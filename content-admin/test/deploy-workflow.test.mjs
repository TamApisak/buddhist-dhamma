// Tests for .github/workflows/deploy-content-admin.yml (DESIGN.md §15): the deploy job waits for
// the owner's approval, runs wrangler with an explicit --config, and its input check refuses every
// way a push to content-admin/ could change what is deployed or run commands next to the Cloudflare
// token. The check script is taken from the workflow itself and run on throwaway copies.
//
// This is a regression test for maintainers, not a security control: the test job runs code that
// a push can change. The controls are the approval and the check in the deploy job.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADMIN = fileURLToPath(new URL('..', import.meta.url));
const WORKFLOW_FILE = path.join(ADMIN, '..', '.github', 'workflows', 'deploy-content-admin.yml');
const WORKFLOW = readFileSync(WORKFLOW_FILE, 'utf8');
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** The node script of the step "Check the deploy input", exactly as the runner gets it. */
function guardScript() {
  const lines = WORKFLOW.split('\n');
  const start = lines.findIndex((line) => line.trim() === "node - <<'EOF'");
  assert.ok(start !== -1, 'the workflow runs its check as `node - <<\'EOF\'`');
  const indent = lines[start].match(/^\s*/)[0];
  const end = lines.findIndex((line, i) => i > start && line.trim() === 'EOF');
  return lines.slice(start + 1, end).map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');
}

/** The YAML text of one job (from its key to the next job or the end). */
function jobText(name) {
  const match = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(WORKFLOW);
  assert.ok(match, `job ${name}`);
  return match[1];
}

/** A throwaway repository holding what the deploy job checks out of content-admin/. */
function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'deploy-guard-'));
  const admin = path.join(root, 'content-admin');
  mkdirSync(admin);
  for (const name of ['wrangler.toml', 'package.json', 'README.md', 'SETUP-TH.md']) cpSync(path.join(ADMIN, name), path.join(admin, name));
  for (const dir of ['src', 'public', 'dev', 'docs', 'test', 'tools']) mkdirSync(path.join(admin, dir));
  writeFileSync(path.join(admin, 'src', 'index.js'), 'export default {};\n');
  writeFileSync(path.join(admin, 'public', 'index.html'), '<!doctype html>\n');
  writeFileSync(path.join(root, 'index.html'), '<!doctype html>\n'); // the public site lives at the root
  mkdirSync(path.join(root, 'backend'));
  writeFileSync(path.join(root, 'backend', 'package.json'), '{}\n'); // other projects keep their own files
  return { root, admin };
}

function runGuard(root) {
  return spawnSync(process.execPath, ['-'], { cwd: root, input: guardScript(), encoding: 'utf8' });
}

const append = (file, text) => writeFileSync(file, readFileSync(file, 'utf8') + text);

test('the pins in the workflow are the SHA-256 of today\'s wrangler.toml and package.json', () => {
  for (const name of ['wrangler.toml', 'package.json']) {
    const hash = sha256(path.join(ADMIN, name));
    assert.ok(WORKFLOW.includes(`'${name}': '${hash}'`),
      `content-admin/${name} changed: after reviewing it, set its pin in ${WORKFLOW_FILE} to ${hash}`);
  }
});

test('the check passes on the reviewed files', () => {
  const { root } = makeRepo();
  try {
    const run = runGuard(root);
    assert.equal(run.status, 0, run.stdout + run.stderr);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the check refuses every known way to change what is deployed or to run commands', () => {
  const cases = {
    'another Worker name': ({ admin }) => {
      const file = path.join(admin, 'wrangler.toml');
      writeFileSync(file, readFileSync(file, 'utf8').replace('name = "kammathan-content-admin"', 'name = "pdk-board"'));
    },
    'a [build] command': ({ admin }) => append(path.join(admin, 'wrangler.toml'), '\n[build]\ncommand = "echo hi"\n'),
    'a quoted "build" table': ({ admin }) => append(path.join(admin, 'wrangler.toml'), '\n["build"]\ncommand = "echo hi"\n'),
    'another route': ({ admin }) => append(path.join(admin, 'wrangler.toml'), '\n[[routes]]\npattern = "kammathanclub.com"\ncustom_domain = true\n'),
    'an [env] table': ({ admin }) => append(path.join(admin, 'wrangler.toml'), '\n[env.x]\nname = "other"\n'),
    'an npm bin': ({ admin }) => {
      const file = path.join(admin, 'package.json');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), bin: { wrangler: './x.mjs' } }, null, 2));
    },
    'a .wrangler/deploy redirect': ({ admin }) => {
      mkdirSync(path.join(admin, '.wrangler', 'deploy'), { recursive: true });
      writeFileSync(path.join(admin, '.wrangler', 'deploy', 'config.json'), '{"configPath":"generated.json"}');
    },
    'wrangler.json at the root': ({ root }) => writeFileSync(path.join(root, 'wrangler.json'), '{}'),
    'wrangler.jsonc at the root': ({ root }) => writeFileSync(path.join(root, 'wrangler.jsonc'), '{}'),
    'wrangler.toml at the root': ({ root }) => writeFileSync(path.join(root, 'wrangler.toml'), 'name = "x"\n'),
    'a root package.json with workspaces': ({ root }) => writeFileSync(path.join(root, 'package.json'), '{"workspaces":["content-admin"]}'),
    'a root .npmrc': ({ root }) => writeFileSync(path.join(root, '.npmrc'), 'registry=https://registry.example\n'),
    'a root .env': ({ root }) => writeFileSync(path.join(root, '.env'), 'X=1\n'),
    'a root tsconfig.json': ({ root }) => writeFileSync(path.join(root, 'tsconfig.json'), '{}'),
    '.env.local in content-admin': ({ admin }) => writeFileSync(path.join(admin, '.env.local'), 'X=1\n'),
    '.dev.vars in content-admin': ({ admin }) => writeFileSync(path.join(admin, '.dev.vars'), 'X=1\n'),
    '.npmrc in content-admin': ({ admin }) => writeFileSync(path.join(admin, '.npmrc'), 'x=1\n'),
    'wrangler.jsonc in content-admin': ({ admin }) => writeFileSync(path.join(admin, 'wrangler.jsonc'), '{}'),
    'an unknown file in content-admin': ({ admin }) => writeFileSync(path.join(admin, 'build.sh'), 'echo hi\n'),
    'node_modules in content-admin': ({ admin }) => mkdirSync(path.join(admin, 'node_modules')),
    'a nested package.json': ({ admin }) => writeFileSync(path.join(admin, 'src', 'package.json'), '{"imports":{"#x":"./x.txt"}}'),
    'a tsconfig.json beside the code': ({ admin }) => writeFileSync(path.join(admin, 'src', 'tsconfig.json'), '{}'),
    // Workers Static Assets reads these from the assets folder: other headers for the editor UI
    // (a weaker CSP, a cookie), or a redirect of its pages to another site.
    'a _headers file among the assets': ({ admin }) => writeFileSync(path.join(admin, 'public', '_headers'), '/*\n  Content-Security-Policy: default-src *\n'),
    'a _redirects file among the assets': ({ admin }) => writeFileSync(path.join(admin, 'public', '_redirects'), '/ https://elsewhere.example/ 302\n'),
    'a _headers file in a folder of the assets': ({ admin }) => {
      mkdirSync(path.join(admin, 'public', 'x'));
      writeFileSync(path.join(admin, 'public', 'x', '_headers'), '/*\n  X-Test: 1\n');
    },
    'a _redirects file beside the code': ({ admin }) => writeFileSync(path.join(admin, 'src', '_redirects'), '/ https://elsewhere.example/ 302\n'),
    'a symbolic link among the assets': ({ admin }) => symlinkSync('/etc/hosts', path.join(admin, 'public', 'hosts.txt')),
    'a symbolic link among the modules': ({ admin }) => symlinkSync('../../wrangler.toml', path.join(admin, 'src', 'x.txt')),
    'wrangler.toml as a link': ({ admin }) => {
      const file = path.join(admin, 'wrangler.toml');
      const copy = path.join(admin, 'docs', 'wrangler-copy');
      cpSync(file, copy);
      rmSync(file);
      symlinkSync('docs/wrangler-copy', file);
    },
  };
  for (const [label, arrange] of Object.entries(cases)) {
    const repo = makeRepo();
    try {
      arrange(repo);
      const run = runGuard(repo.root);
      assert.equal(run.status, 1, `${label}: ${run.stdout}${run.stderr}`);
      assert.match(run.stdout, /::error title=Unsafe deploy input::/, label);
    } finally {
      rmSync(repo.root, { recursive: true, force: true });
    }
  }
});

test('the deploy job waits for approval, keeps the secrets to itself and pins wrangler and its config', () => {
  const deploy = jobText('deploy');
  const testJob = jobText('test');
  assert.match(deploy, /\n {4}environment:\n {6}name: content-admin\n/);
  assert.match(deploy, /needs: \[test\]/);
  assert.match(deploy, /wranglerVersion: "4\.158\.0"/);
  assert.match(deploy, /\n {10}command: deploy --config wrangler\.toml\n/);
  assert.ok(!/secrets\./.test(testJob), 'the test job, which runs pushed code, never sees a secret');
  assert.ok(!/pull_request_target/.test(WORKFLOW));
  assert.match(WORKFLOW, /\npermissions:\n {2}contents: read\n/);
  // Every step after the secrets check runs only when the secrets are there.
  const steps = deploy.split('\n      - name: ').slice(1);
  assert.ok(steps.length >= 5);
  for (const step of steps.slice(1)) assert.match(step, /if: steps\.secrets\.outputs\.ready == 'true'/, step.split('\n')[0]);
  for (const step of steps) {
    if (/uses: actions\/checkout/.test(step)) assert.match(step, /persist-credentials: false/);
  }
});
