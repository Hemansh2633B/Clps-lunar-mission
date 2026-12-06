import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { stageDataset } from './curate-dataset.mjs';

test('stages immutable bytes with digest and whitelisted metadata without certifying them', () => {
 const dir = mkdtempSync(join(tmpdir(), 'curation-'));
 try {
  writeFileSync(join(dir,'manifest.json'), '{"version":1,"datasets":[]}');
  writeFileSync(join(dir,'source.tif'), 'synthetic-only');
  writeFileSync(join(dir,'config.json'), JSON.stringify({vertical_unit:'m', value_kind:'elevation', elevation_reference:'synthetic', elevation_reference_radius_m:1737400, lunar_reference_frame:'synthetic', source_url:'https://example.invalid/source', provider:'fixture', product_id:'test', secret:'must-not-copy'}));
  const input = {id:'curated-fixture', rasterPath:join(dir,'source.tif'), configPath:join(dir,'config.json'), directory:dir};
  const result = stageDataset(input);
  const manifest = JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8'));
  assert.equal(manifest.datasets[0].sha256,result.sha256);
  assert.equal(readFileSync(result.file,'utf8'),'synthetic-only');
  assert.equal(manifest.datasets[0].options.secret,undefined);
  assert.throws(() => stageDataset(input), /already exists/);
  assert.throws(() => stageDataset({...input,id:'curated-../bad'}), /ID must/);
  assert.equal(JSON.parse(readFileSync(join(dir,'manifest.json'),'utf8')).datasets.length,1);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
