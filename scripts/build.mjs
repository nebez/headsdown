import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'dist');
const sources = ['index.html', 'manifest.webmanifest', 'src', 'public', 'THIRD-PARTY-NOTICES.md'];
const template = await readFile(new URL('./sw-template.js', import.meta.url), 'utf8');

await rm(output, { recursive: true, force: true });
await mkdir(output);
for (const source of sources) {
  await cp(join(root, source), join(output, source), { recursive: true });
}

const manifest = [];
const integrity = (contents) => 'sha256-' + createHash('sha256').update(contents).digest('base64');
async function listAssets(relative = '') {
  const entries = await readdir(join(output, relative), { withFileTypes: true });
  for (const entry of entries) {
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await listAssets(path);
    } else {
      const contents = await readFile(join(output, path));
      manifest.push([path, integrity(contents)]);
    }
  }
}

await listAssets();
manifest.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
const version = createHash('sha256')
  .update(template)
  .update(JSON.stringify(manifest))
  .digest('hex')
  .slice(0, 20);
const indexPath = join(output, 'index.html');
const html = await readFile(indexPath, 'utf8');
const stamped = html.replace('<head>', `<head>\n    <meta name="headsdown-release" content="${version}" />`);
await writeFile(indexPath, stamped);
manifest.find(([path]) => path === 'index.html')[1] = integrity(stamped);
await writeFile(
  join(output, 'sw.js'),
  template
    .replace('__BUILD_VERSION__', JSON.stringify(version))
    .replace('__BUILD_ASSETS__', JSON.stringify(manifest)),
);
console.log(`Built Heads Down ${version} with ${manifest.length} offline files.`);
