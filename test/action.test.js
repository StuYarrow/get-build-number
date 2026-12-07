'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const action = path.join(__dirname, '..', 'index.js');

function createRepository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'get-build-number-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const work = path.join(root, 'work');
  const remote = path.join(root, 'remote.git');
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: path.join(root, 'global-config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_CONFIG_COUNT;
  fs.mkdirSync(work);

  const git = (...args) => execFileSync('git', args, {
    cwd: work,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  git('init', '--bare', '--quiet', remote);
  git('init', '--quiet');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--quiet', '-m', 'Initial');
  git('remote', 'add', 'origin', remote);

  return { root, work, env, git };
}

function runAction(repo, options = {}) {
  const output = path.join(repo.root, 'github-output');
  fs.writeFileSync(output, options.existingOutput ?? '', 'utf8');
  const env = {
    ...repo.env,
    INPUT_MAJOR: options.major ?? '1',
    INPUT_MINOR: options.minor ?? '2',
    GITHUB_OUTPUT: output,
  };
  if (options.tagRegex === undefined) delete env['INPUT_TAG-REGEX'];
  else env['INPUT_TAG-REGEX'] = options.tagRegex;
  if (options.noOutput) delete env.GITHUB_OUTPUT;
  if (options.outputIsDirectory) env.GITHUB_OUTPUT = repo.root;
  if (options.noGit) {
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === 'PATH') delete env[key];
    }
    env.PATH = path.join(repo.root, 'no-git');
  }

  const result = spawnSync(process.execPath, [action], {
    cwd: repo.work,
    env,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return { ...result, output: fs.readFileSync(output, 'utf8') };
}

test('starts at zero when the remote has no matching tags', (t) => {
  const repo = createRepository(t);
  let result = runAction(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=0\n');

  repo.git('tag', 'v3.4.5');
  repo.git('push', '--quiet', 'origin', '--tags');
  result = runAction(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=0\n');
});

test('increments the greatest matching build and ignores other tag formats', (t) => {
  const repo = createRepository(t);
  for (const tag of [
    'v1.2.9',
    'v1.2.00012',
    'component/v1.2.14',
    'v01.2.500',
    'v1.02.500',
    'v1.3.500',
    'v10.2.500',
    '1.2.500',
    'project_1.2.500',
    'v1.2.500-beta',
    'v1.2.500+metadata',
    'v1.2.500.1',
    'v1x2x500',
    'v2.3.1',
  ]) {
    repo.git('tag', tag);
  }
  repo.git('-c', 'tag.gpgsign=false', 'tag', '-a', 'v2.3.8', '-m', 'Annotated');
  repo.git('branch', 'v1.2.999');
  repo.git('push', '--quiet', 'origin', '--tags', 'refs/heads/v1.2.999');
  repo.git('tag', 'v1.2.1000');
  repo.git('tag', '--delete', 'component/v1.2.14', 'v2.3.8');

  let result = runAction(repo, { existingOutput: 'existing=value\n' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'existing=value\nbuild_number=15\n');

  result = runAction(repo, { major: '2', minor: '3' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=9\n');

  result = runAction(repo, { major: '01' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=501\n');
});

test('increments builds beyond JavaScript safe integer precision', (t) => {
  const repo = createRepository(t);
  repo.git('tag', 'v9.9.9007199254740992');
  repo.git('tag', 'v9.9.9007199254740993');
  repo.git('push', '--quiet', 'origin', '--tags');

  const result = runAction(repo, { major: '9', minor: '9' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=9007199254740994\n');
});

test('uses named captures from an optional tag regex', (t) => {
  const repo = createRepository(t);
  for (const tag of [
    'release/2-1-9',
    'release/2-1-12',
    'release/2-1-100-beta',
    'release/2-3-99',
    'v1.2.5',
    'v1.2.15-beta',
  ]) {
    repo.git('tag', tag);
  }
  repo.git('push', '--quiet', 'origin', '--tags');

  let result = runAction(repo, {
    tagRegex: '^release/(?<minor>[0-9]+)-(?<major>[0-9]+)-(?<build>[0-9]+)$',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=13\n');

  result = runAction(repo, {
    tagRegex: '^v(?<major>[0-9]+)\\.(?<minor>[0-9]+)\\.(?<build>[0-9]+)(?:-beta)?$',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=16\n');

  result = runAction(repo, {
    tagRegex: '^other/(?<major>[0-9]+)\\.(?<minor>[0-9]+)\\.(?<build>[0-9]+)$',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=0\n');

  result = runAction(repo, { tagRegex: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'build_number=6\n');
});

test('rejects invalid tag regexes and non-numeric captures', (t) => {
  const repo = createRepository(t);
  for (const tagRegex of [
    '(?<major>[0-9]+',
    '^v(?<major>[0-9]+)\\.(?<minor>[0-9]+)\\.([0-9]+)$',
    '\\(\\?<major>\\)(?<minor>[0-9]+)(?<build>[0-9]+)',
  ]) {
    const result = runAction(repo, { tagRegex });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /tag-regex/);
    assert.equal(result.output, '');
  }

  repo.git('tag', 'package/1.2.invalid');
  repo.git('push', '--quiet', 'origin', '--tags');
  for (const tagRegex of [
    '^package/(?<major>[0-9]+)\\.(?<minor>[0-9]+)\\.(?<build>[^/]+)$',
    '^package/(?<major>[0-9]+)\\.(?<minor>[0-9]+)\\.(?<build>[0-9]+)?invalid$',
  ]) {
    const result = runAction(repo, { tagRegex });
    assert.equal(result.status, 1);
    assert.match(result.stdout, /build/);
    assert.equal(result.output, '');
  }
});

test('rejects missing or non-numeric version inputs', (t) => {
  const repo = createRepository(t);
  for (const options of [
    { major: '', message: /Input "major"/ },
    { major: '1.0', message: /Input "major"/ },
    { minor: '-1', message: /Input "minor"/ },
  ]) {
    const result = runAction(repo, options);
    assert.equal(result.status, 1);
    assert.match(result.stdout, options.message);
    assert.equal(result.output, '');
  }
});

test('fails without a writable output file or a readable Git remote', (t) => {
  const repo = createRepository(t);
  let result = runAction(repo, { noOutput: true });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /GITHUB_OUTPUT is not set/);
  assert.equal(result.output, '');

  result = runAction(repo, { outputIsDirectory: true });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::/);
  assert.equal(result.output, '');

  repo.git('remote', 'remove', 'origin');
  result = runAction(repo);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /git ls-remote failed/);
  assert.match(result.stderr, /fatal:/);
  assert.equal(result.output, '');

  result = runAction(repo, { noGit: true });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Unable to run git/);
  assert.equal(result.output, '');
});
