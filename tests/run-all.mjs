// Runs the three suites side by side and prints only totals and failures. Usage: npm run test:all
import { spawn } from 'node:child_process';

const suites = ['test', 'test:data', 'test:e2e'];
const codes = await Promise.all(suites.map((name) => new Promise((resolve) => {
  const started = Date.now();
  const child = spawn(`npm run -s ${name}`, { shell: true });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  child.on('close', (code) => {
    const seconds = ((Date.now() - started) / 1000).toFixed(0);
    const totals = output.match(/^.*\b(pass \d+|fail \d+|Ran \d+ tests.*|\d+ (passed|failed|flaky|skipped).*)$/gm) ?? [];
    console.log(`${code ? 'FAIL' : 'ok  '} ${name} (${seconds}s) ${totals.map((t) => t.trim()).join(' | ')}`);
    if (process.env.SLOWEST) console.log((output.match(/^.*✓.*\([\d.]+s\)$/gm) ?? []).sort((a, b) => parseFloat(b.match(/([\d.]+)s\)$/)[1]) - parseFloat(a.match(/([\d.]+)s\)$/)[1])).slice(0, 10).join('\n'));
    if (code) console.log(output.replace(/^\s*(✓|✔).*\n/gm, '').slice(-6000));
    resolve(code);
  });
})));
process.exit(codes.some(Boolean) ? 1 : 0);
