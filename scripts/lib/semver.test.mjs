import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSemVer } from './semver.mjs';

test('valid stable, prerelease and build versions', () => {
  for (const value of ['2.1.0', '2.1.0-draft.0', '1.0.0-alpha.1', '0.0.0-0', '12.34.56-001a+001.build', '1.0.0+meta.01']) assert.equal(isSemVer(value), true, value);
});
test('invalid syntax, empty identifiers and numeric leading zeros fail', () => {
  for (const value of ['01.2.3', '1.02.3', '1.2.03', '1.2', 'v1.2.3', '1.2.3-01', '1.2.3-alpha..1', '1.2.3+', '1.2.3-', ' 1.2.3', '1.2.3\n', null]) assert.equal(isSemVer(value), false, String(value));
});
