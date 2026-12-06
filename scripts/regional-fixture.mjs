import { spawnSync } from 'node:child_process';
import { goBin } from './go-bin.mjs';
try {
  const result = spawnSync(goBin(), ['run', './scripts/regional-fixture.go'], { stdio: 'inherit' });
  process.exit(result.status ?? 1);
} catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); }
