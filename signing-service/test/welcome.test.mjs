import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { welcomeArgs } from '../src/options.mjs';

test('welcome dylib is injected by default when configured', () => {
  const f = path.join(mkdtempSync(path.join(tmpdir(), 'w-')), 'IPAStrongWelcome.dylib');
  writeFileSync(f, 'x');
  assert.deepEqual(welcomeArgs({}, f), ['-l', f]);
  assert.deepEqual(welcomeArgs({ noWelcome: '1' }, f), []);
  assert.deepEqual(welcomeArgs({}, ''), []);
  assert.deepEqual(welcomeArgs({}, f + '.missing'), []);
});
