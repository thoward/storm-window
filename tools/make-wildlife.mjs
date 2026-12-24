// Builds public/wildlife.json, the copy that ships with the app. The server refreshes its own copy over time.
import { writeFile } from 'node:fs/promises';
import { gather } from '../lib/wildlife.js';
const j = await gather(null, Date.now(), console.log); if (j.failed.length) { console.error('Not saved: missing', j.failed.join()); process.exit(1); }
await writeFile(new URL('../public/wildlife.json', import.meta.url), JSON.stringify(j));
