// tools/check-modules.mjs — confirms every src/js module is valid
// standalone top-level JS (proving the concatenation in build.mjs is safe)
// and that no module hides a literal `</script>` (which would terminate
// the app's own <script> block early no matter what build.mjs does).
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const JS = path.join(ROOT, 'src', 'js');

const order = JSON.parse(readFileSync(path.join(JS, '_order.json'), 'utf-8'));
console.log(`checking ${order.length} modules...\n`);

let failed = false;

for (const file of order) {
  const full = path.join(JS, file);
  try {
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
    console.log(`  OK   ${file}`);
  } catch (e) {
    failed = true;
    console.log(`  FAIL ${file}`);
    console.log(e.stderr ? e.stderr.toString() : e.message);
  }
}

console.log('');
let scriptTagFound = false;
for (const file of order) {
  const content = readFileSync(path.join(JS, file), 'utf-8');
  if (content.includes('</script')) {
    scriptTagFound = true;
    console.log(`  HAZARD: ${file} contains a literal </script — this will terminate the app's script block early, even inside a comment or string.`);
  }
}
if (!scriptTagFound) console.log('no literal closing script tags in any module: OK');
else failed = true;

console.log('');
if (failed) {
  console.log('one or more checks FAILED — see above.');
  process.exit(1);
} else {
  console.log('all modules OK.');
}
