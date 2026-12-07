'use strict';

const { spawn } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { createInterface } = require('node:readline');

const DEFAULT_TAG_REGEX = /v(?<major>[0-9]+)\.(?<minor>[0-9]+)\.(?<build>[0-9]+)$/;
const CAPTURE_NAMES = ['major', 'minor', 'build'];

function versionInput(name) {
  const value = (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`Input "${name}" must contain only decimal digits.`);
  }
  return value;
}

function tagRegexInput() {
  const input = process.env['INPUT_TAG-REGEX'];
  let regex;
  try {
    regex = input ? new RegExp(input) : DEFAULT_TAG_REGEX;
  } catch (error) {
    throw new Error(`Input "tag-regex" is not a valid JavaScript regular expression: ${error.message}`);
  }

  // The empty alternative exposes capture names even when the pattern cannot match.
  const groups = new RegExp(`(?:${regex.source})|`).exec('').groups ?? {};
  const missing = CAPTURE_NAMES.filter((name) => !Object.hasOwn(groups, name));
  if (missing.length > 0) {
    throw new Error(`Input "tag-regex" is missing named captures: ${missing.join(', ')}.`);
  }
  return regex;
}

function getBuildNumber(major, minor, tagRegex) {
  return new Promise((resolve, reject) => {
    const git = spawn('git', ['ls-remote', '--tags', '--refs', '--quiet'], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const lines = createInterface({ input: git.stdout, crlfDelay: Infinity });
    let latest = -1n;
    let parseError;

    lines.on('line', (line) => {
      if (parseError) return;
      const tab = line.indexOf('\t');
      if (tab === -1) return;

      const ref = line.slice(tab + 1);
      if (!ref.startsWith('refs/tags/')) return;

      const tag = ref.slice('refs/tags/'.length);
      const version = tagRegex.exec(tag);
      if (!version) return;

      const groups = version.groups;
      for (const name of CAPTURE_NAMES) {
        if (!/^[0-9]+$/.test(groups[name] ?? '')) {
          parseError = new Error(`Tag "${tag}" matched "tag-regex", but capture "${name}" must contain decimal digits.`);
          return;
        }
      }

      if (groups.major === major && groups.minor === minor) {
        const build = BigInt(groups.build);
        if (build > latest) latest = build;
      }
    });
    git.stdout.on('error', (error) => {
      reject(new Error(`Unable to read Git output: ${error.message}`));
    });
    git.on('error', (error) => {
      reject(new Error(`Unable to run git: ${error.message}`));
    });
    git.on('close', (code, signal) => {
      if (parseError) {
        reject(parseError);
        return;
      }
      if (code !== 0) {
        const reason = signal ? `signal ${signal}` : `exit code ${code}`;
        reject(new Error(`git ls-remote failed (${reason}).`));
        return;
      }
      resolve((latest + 1n).toString());
    });
  });
}

async function main() {
  const major = versionInput('major');
  const minor = versionInput('minor');
  const tagRegex = tagRegexInput();
  const output = process.env.GITHUB_OUTPUT;
  if (!output) {
    throw new Error('GITHUB_OUTPUT is not set.');
  }

  const buildNumber = await getBuildNumber(major, minor, tagRegex);
  appendFileSync(output, `build_number=${buildNumber}\n`, 'utf8');
  console.log(`Build number: ${buildNumber}`);
}

main().catch((error) => {
  const message = (error instanceof Error ? error.message : String(error))
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');
  console.log(`::error::${message}`);
  process.exitCode = 1;
});
