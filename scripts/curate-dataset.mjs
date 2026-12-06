// Stage a reviewed GeoTIFF + provenance for a GitHub pull request. This tool
// never talks to GitHub, publishes a commit or certifies scientific accuracy.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function stageDataset({ id, rasterPath, configPath, directory }) {
  if (!/^curated-[a-z0-9][a-z0-9-]{0,69}$/.test(id ?? '')) throw new Error('ID must be curated- followed by lowercase letters, digits or hyphens');
  const manifestPath = join(directory, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.datasets)) throw new Error('Invalid curated manifest');
  if (manifest.datasets.length >= 20 || manifest.datasets.some(item => item.id === id)) throw new Error('Catalogue full or ID already exists');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  for (const key of ['vertical_unit', 'value_kind', 'elevation_reference', 'lunar_reference_frame']) {
    if (typeof config[key] !== 'string' || !config[key].trim()) throw new Error(`Missing ${key}`);
  }
  if (typeof config.elevation_reference_radius_m !== 'number' || !Number.isFinite(config.elevation_reference_radius_m) || config.elevation_reference_radius_m <= 0) throw new Error('Missing or invalid elevation_reference_radius_m');
  if (!config.subset_provenance && !(config.source_url && config.provider && config.product_id)) throw new Error('Provide subset_provenance or source_url, provider and product_id');
  const stat = statSync(rasterPath);
  if (!stat.isFile() || stat.size < 1 || stat.size > 5 * 1024 * 1024) throw new Error('Raster must be a non-empty file at most 5 MiB');
  const bytes = readFileSync(rasterPath);
  if (!bytes.length || bytes.length > 5 * 1024 * 1024) throw new Error('Raster must be non-empty and at most 5 MiB');
  if (manifest.datasets.reduce((n, item) => n + readFileSync(join(directory, basename(item.file))).length, 0) + bytes.length > 10 * 1024 * 1024) throw new Error('Catalogue exceeds 10 MiB');
  const file = `${id}.geotiff`;
  const dest = join(directory, file);
  if (existsSync(dest)) throw new Error('Destination already exists; nothing overwritten');
  // Only documented scientific and provenance fields enter the public repository.
  const allowed = ['vertical_unit', 'value_kind', 'elevation_reference', 'elevation_reference_radius_m', 'lunar_reference_frame', 'scale', 'offset', 'subset_provenance', 'source_url', 'product_page', 'product_id', 'product_version', 'source_checksum', 'provider', 'coverage_note', 'nominal_resolution_m'];
  const options = Object.fromEntries(allowed.filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const updated = { ...manifest, datasets: [...manifest.datasets, { id, file, sha256, options }] };
  const temp = `${manifestPath}.${process.pid}.tmp`;
  let copied = false;
  try {
    writeFileSync(dest, bytes, { flag: 'wx' }); copied = true;
    writeFileSync(temp, JSON.stringify(updated, null, 2) + '\n', { flag: 'wx' });
    renameSync(temp, manifestPath);
  } catch (error) {
    if (copied) unlinkSync(dest);
    if (existsSync(temp)) unlinkSync(temp);
    throw error;
  }
  return { file: dest, sha256 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 3) { console.error('Usage: npm run curate:dataset -- <curated-id> <raster.tif> <config.json>'); process.exitCode = 2; }
  else try {
    const result = stageDataset({ id: args[0], rasterPath: args[1], configPath: args[2], directory: 'backend/curated/data' });
    console.log(`Staged ${result.file}\nSHA-256: ${result.sha256}\nReview provenance, metadata, coverage and license before committing. Not scientifically certified.`);
  } catch (error) { console.error(`Not staged: ${error.message}`); process.exitCode = 1; }
}
