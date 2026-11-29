import assert from 'node:assert/strict';
import {chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
const releaseWorkflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
const toolchain = readFileSync(new URL('../../rust-toolchain.toml', import.meta.url), 'utf8');
const manifest = readFileSync(new URL('../../Cargo.toml', import.meta.url), 'utf8');
const webScripts = JSON.parse(readFileSync(new URL('../../src/web/package.json', import.meta.url), 'utf8')).scripts;
// Read only the fixed job/step blocks under test. YAML and Actions validation
// remain separate; this test executes the exact aggregate shell from the file.
function job(id) {
  const match = workflow.match(new RegExp(`^  ${id}:\\n([\\s\\S]*?)(?=^  [a-z][a-z_-]*:|$(?![\\s\\S]))`, 'm'));
  assert.ok(match, `missing CI job: ${id}`);
  return match[1];
}
const server = job('server-and-smoke');
const browser = job('browser');
const aggregate = job('build-and-smoke');

test('CI, releases and web commands use the pinned Rust version', () => {
  const version = toolchain.match(/^channel = "(\d+\.\d+\.\d+)"$/m)?.[1];
  assert.ok(version, 'missing exact Rust toolchain version');
  assert.equal(manifest.match(/^rust-version = "(\d+\.\d+\.\d+)"$/m)?.[1], version);
  for (const file of [workflow, releaseWorkflow]) {
    assert.equal(file.match(/^  RUSTUP_TOOLCHAIN: (\d+\.\d+\.\d+)$/m)?.[1], version);
    assert.match(file, /rustup toolchain install "\$RUSTUP_TOOLCHAIN" --profile minimal --component rustfmt,clippy/);
  }
  assert.equal(webScripts.dev, 'vite --host 127.0.0.1');
  assert.equal(webScripts.check, 'tsc --noEmit');
  assert.equal(webScripts.build, `${webScripts.check} && vite build`);
});

test('server and browser groups are independent and preserve every gate', () => {
  assert.doesNotMatch(server, /^    needs:/m);
  assert.doesNotMatch(browser, /^    needs:/m);
  assert.doesNotMatch(workflow, /continue-on-error:/);
  assert.match(browser, /fail-fast: false/);
  assert.match(browser, /group: \[admin, public\]/);
  const webBuild = 'cargo run --quiet --locked --offline -p blog-assets -- build --product-root . --offline';
  const rustTests = 'cargo test --locked --offline --workspace';
  for (const steps of [server, releaseWorkflow]) {
    const webBuildIndex = steps.indexOf(webBuild);
    assert.ok(webBuildIndex !== -1 && webBuildIndex < steps.indexOf(rustTests), 'Web build must precede Rust tests');
  }
  for (const command of [
    'npm --prefix src/web ci',
    'python3 src/tools/check-vendor.py',
    'cargo fmt --all -- --check',
    'cargo clippy --locked --offline --all-targets --all-features -- -D clippy::pedantic -D warnings',
    'cargo clippy --locked --offline -p blog-assets --all-targets -- -D warnings',
    'npm --prefix src/web run test:unit',
    'bash test/operations/smoke.sh',
  ]) {
    assert.ok(server.includes(command), `missing server check: ${command}`);
    assert.ok(releaseWorkflow.includes(command), `missing release check: ${command}`);
  }
  assert.ok(browser.includes('npm run test:browser:admin'));
  assert.ok(browser.includes('npm run test:browser:public'));
});

test('the old required check fails closed for all server and matrix outcomes', () => {
  assert.match(aggregate, /needs: \[server-and-smoke, browser, installed_candidate\]/);
  assert.match(aggregate, /if: \$\{\{ always\(\) \}\}/);
  assert.match(aggregate, /SERVER_RESULT: \$\{\{ needs.server-and-smoke.result \}\}/);
  assert.match(aggregate, /BROWSER_RESULT: \$\{\{ needs.browser.result \}\}/);
  assert.match(aggregate, /INSTALLED_RESULT: \$\{\{ needs.installed_candidate.result \}\}/);
  const run = aggregate.match(/        run: \|\n((?:          .*\n)+)/)?.[1];
  assert.ok(run, 'missing aggregate shell');
  for (const serverResult of ['success', 'failure', 'cancelled', 'skipped']) {
    for (const browserResult of ['success', 'failure', 'cancelled', 'skipped']) {
      for (const installedResult of ['success', 'failure', 'cancelled', 'skipped']) {
        const result = spawnSync('bash', ['-c', run], {
          encoding: 'utf8',
          env: {...process.env, SERVER_RESULT: serverResult, BROWSER_RESULT: browserResult, INSTALLED_RESULT: installedResult},
        });
        assert.ifError(result.error);
        assert.equal(result.status === 0, serverResult === 'success' && browserResult === 'success' && installedResult === 'success',
          `${serverResult}/${browserResult}/${installedResult}`);
      }
    }
  }
});

test('both matrix branches run the corresponding npm suite', () => {
  const run = browser.match(/        run: \|\n(          set -euo pipefail\n(?:          .*\n)+)/)?.[1];
  assert.ok(run, 'missing browser matrix shell');
  const directory = mkdtempSync(join(tmpdir(), 'blog-ci-dispatch-'));
  try {
    const npm = join(directory, 'npm');
    writeFileSync(npm, '#!/bin/sh\nprintf "%s\\n" "$*"\n');
    chmodSync(npm, 0o755);
    for (const group of ['admin', 'public']) {
      const result = spawnSync('bash', ['-c', run], {
        encoding: 'utf8',
        env: {...process.env, PATH: `${directory}:${process.env.PATH}`, TEST_GROUP: group},
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), `run test:browser:${group}`);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('release executes both browser suites', () => {
  assert.match(releaseWorkflow, /run: npm run test:browser\s*$/m);
  assert.equal(webScripts['test:browser'], 'npm run test:browser:admin && npm run test:browser:public');
  for (const group of ['admin', 'public']) {
    const suite = webScripts[`test:browser:${group}`];
    assert.ok(suite.match(/node \.\.\/\.\.\/test\/browser\//));
  }
});
