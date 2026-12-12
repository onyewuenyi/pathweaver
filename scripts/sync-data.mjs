// Copies GGG's official passive tree export into public/tree.
// Clones https://github.com/grindinggear/poe2-skilltree-export into vendor/ on first run.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const vendor = join(root, 'vendor', 'poe2-skilltree-export');
const out = join(root, 'public', 'tree');

if (!existsSync(join(vendor, 'data.json'))) {
  mkdirSync(join(root, 'vendor'), { recursive: true });
  console.log('[sync-data] cloning grindinggear/poe2-skilltree-export…');
  execSync(`git clone --depth 1 https://github.com/grindinggear/poe2-skilltree-export.git "${vendor}"`, { stdio: 'inherit' });
} else if (process.env.UPDATE_TREE) {
  execSync('git pull --ff-only', { cwd: vendor, stdio: 'inherit' });
}

mkdirSync(out, { recursive: true });
cpSync(join(vendor, 'data.json'), join(out, 'data.json'));
cpSync(join(vendor, 'assets'), join(out, 'assets'), { recursive: true });
console.log('[sync-data] tree data ready in public/tree');
