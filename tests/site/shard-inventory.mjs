// The shards that CI runs (site-tests in .github/workflows/ci.yml) together
// hold every case of the suite for each window type: each case in exactly one
// shard, none dropped, none added (handoff section 26). Usage:
// node shard-inventory.mjs <number of shards>
import {execFileSync} from "node:child_process";

const n = Number(process.argv[2]);
if (!Number.isInteger(n) || n < 1) throw new Error("usage: node shard-inventory.mjs <number of shards>");
const PROJECTS = ["desktop-light", "desktop-dark", "phone-light", "phone-dark"];
const cases = args => {
  const out = execFileSync("npx", ["playwright", "test", "--list", "--reporter=json", ...args], {encoding: "utf8", maxBuffer: 1 << 28});
  const ids = [];
  const walk = suite => {
    for (const spec of suite.specs ?? []) for (const t of spec.tests) ids.push(`${t.projectName} › ${spec.file}:${spec.line} › ${spec.title}`);
    for (const s of suite.suites ?? []) walk(s);
  };
  for (const s of JSON.parse(out).suites) walk(s);
  return ids;
};
let problems = 0;
for (const project of PROJECTS) {
  const all = cases([`--project=${project}`]);
  const seen = new Map();
  for (let k = 1; k <= n; k++) for (const id of cases([`--project=${project}`, `--shard=${k}/${n}`])) seen.set(id, (seen.get(id) ?? 0) + 1);
  const missing = all.filter(id => !seen.has(id)), twice = [...seen].filter(([, c]) => c > 1), extra = [...seen.keys()].filter(id => !all.includes(id));
  console.log(`${project}: ${all.length} cases, ${seen.size} in ${n} shards; missing ${missing.length}, twice ${twice.length}, extra ${extra.length}`);
  for (const id of [...missing, ...twice.map(([id]) => id), ...extra].slice(0, 20)) console.log(`  ${id}`);
  problems += missing.length + twice.length + extra.length;
  if (all.length === 0) problems++;
}
process.exit(problems ? 1 : 0);
