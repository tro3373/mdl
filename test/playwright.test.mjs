import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoInstallEnabled, installArgv, run } from '../src/engines/playwright.mjs';

const URL = 'https://example.com/';
const MISSING = "browserType.launch: Executable doesn't exist at /nowhere/chrome";

async function captureStderr(fn) {
  const original = process.stderr.write;
  let out = '';
  process.stderr.write = (chunk) => {
    out += chunk;
    return true;
  };
  try {
    return { result: await fn(), stderr: out };
  } finally {
    process.stderr.write = original;
  }
}

function fakeBrowser(html) {
  return {
    newContext: async () => ({
      newPage: async () => ({ goto: async () => {}, content: async () => html }),
    }),
    close: async () => {},
  };
}

function fakePlaywright(launches) {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    chromium: {
      launch: async () => {
        const next = launches[Math.min(calls, launches.length - 1)];
        calls += 1;
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

const ARTICLE = `<html><head><title>T</title></head><body><article><h1>T</h1>${'<p>本文の段落です。十分な長さの文章を置く。</p>'.repeat(20)}</article></body></html>`;

test('run は chromium が無いとき 1 回入れて起動し直す', async () => {
  const pw = fakePlaywright([new Error(MISSING), fakeBrowser(ARTICLE)]);
  let installs = 0;
  const { result, stderr } = await captureStderr(() =>
    run({
      url: URL,
      load: async () => pw,
      install: async () => {
        installs += 1;
        return true;
      },
    })
  );
  assert.equal(installs, 1);
  assert.equal(pw.calls, 2);
  assert.match(result.markdown, /本文の段落です/);
  assert.match(stderr, /chromium is missing, running: .*install chromium/);
});

test('run は入れるのに失敗したら起動し直さず null を返す', async () => {
  const pw = fakePlaywright([new Error(MISSING)]);
  const { result, stderr } = await captureStderr(() =>
    run({ url: URL, load: async () => pw, install: async () => false })
  );
  assert.equal(result, null);
  assert.equal(pw.calls, 1);
  assert.match(stderr, /chromium install failed/);
});

test('run は入れた後も起動できないとき null を返し、入れ直しを繰り返さない', async () => {
  const pw = fakePlaywright([new Error(MISSING)]);
  let installs = 0;
  const { result, stderr } = await captureStderr(() =>
    run({
      url: URL,
      load: async () => pw,
      install: async () => {
        installs += 1;
        return true;
      },
    })
  );
  assert.equal(result, null);
  assert.equal(installs, 1);
  assert.equal(pw.calls, 2);
  assert.match(stderr, /could not start chromium/);
});

test('run は chromium が無い以外の起動失敗では入れずに null を返す', async () => {
  const pw = fakePlaywright([new Error('error while loading shared libraries: libnss3.so')]);
  let installs = 0;
  const { result, stderr } = await captureStderr(() =>
    run({
      url: URL,
      load: async () => pw,
      install: async () => {
        installs += 1;
        return true;
      },
    })
  );
  assert.equal(result, null);
  assert.equal(installs, 0);
  assert.match(stderr, /could not start chromium: error while loading shared libraries/);
});

test('run は自動で入れるのを止めているとき、入れずに打つコマンドを出して null を返す', async () => {
  const pw = fakePlaywright([new Error(MISSING)]);
  let installs = 0;
  const { result, stderr } = await captureStderr(() =>
    run({
      url: URL,
      load: async () => pw,
      autoInstall: false,
      install: async () => {
        installs += 1;
        return true;
      },
    })
  );
  assert.equal(result, null);
  assert.equal(installs, 0);
  assert.equal(pw.calls, 1);
  assert.match(stderr, /chromium is missing, run: .*install chromium/);
});

test('autoInstallEnabled は MDL_PLAYWRIGHT_AUTO_INSTALL=0 のときだけ false', () => {
  assert.equal(autoInstallEnabled({}), true);
  assert.equal(autoInstallEnabled({ MDL_PLAYWRIGHT_AUTO_INSTALL: '1' }), true);
  assert.equal(autoInstallEnabled({ MDL_PLAYWRIGHT_AUTO_INSTALL: '' }), true);
  assert.equal(autoInstallEnabled({ MDL_PLAYWRIGHT_AUTO_INSTALL: '0' }), false);
});

test('run は playwright が無いとき null を返す', async () => {
  const { result, stderr } = await captureStderr(() => run({ url: URL, load: async () => null }));
  assert.equal(result, null);
  assert.match(stderr, /playwright is not installed/);
});

test('installArgv は mdl が読む playwright の cli.js を指す', () => {
  const argv = installArgv(() => '/opt/x/node_modules/playwright/package.json');
  assert.deepEqual(argv, [
    process.execPath,
    '/opt/x/node_modules/playwright/cli.js',
    'install',
    'chromium',
  ]);
});

test('installArgv は playwright を解決できないとき npx の形を返す', () => {
  const argv = installArgv(() => {
    throw new Error('not found');
  });
  assert.deepEqual(argv, ['npx', 'playwright', 'install', 'chromium']);
});
