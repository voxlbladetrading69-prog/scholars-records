import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'data', 'synthetic-records.json');
const data = JSON.parse(await fs.readFile(file, 'utf8'));
console.log(`Synthetic dataset ready: ${data.records.length} records from ${file}`);
console.log('No real alumni data is loaded by this script.');
