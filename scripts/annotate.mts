// Shows the end of a failed test run on the summary page of GitHub Actions, where it can be read without opening the log.
import fs from 'node:fs';

const lines = fs.readFileSync(process.argv[2], 'utf8').split(/\r?\n/);
const failing = lines.findIndex((l) => l.includes('failing tests:'));
const shown = failing < 0 ? lines.slice(-40) : lines.slice(failing);
const escape = (s: string) => s.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
for (let i = 0; i < Math.min(shown.length, 320); i += 40) console.log(`::error::${escape(shown.slice(i, i + 40).join('\n').slice(0, 3500))}`);
