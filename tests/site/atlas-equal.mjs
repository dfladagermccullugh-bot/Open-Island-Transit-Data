// The Replay view's scripts and stylesheets are served without their
// comments (scripts/atlas_scripts.py, which works line by line and is not a
// parser). This is the guard on that step: it reads the repository's file
// and the served file with a real parser, esbuild at the version pinned in
// package.json, and fails unless the two are the same program.
//
//   node tests/site/atlas-equal.mjs <rendered site, e.g. site/_site>
//
// "The same program": both are printed again by the parser with every
// comment and all white space taken out, and the two printed texts must be
// equal. A comment line that was really a line of a multiline string, a
// removed line of code, or a file edited after the step, all differ here.
// A notice (a license, a copyright) must be in the served file word for word.
//
// scripts/test_site.sh runs it after scripts/check_site.py in every mode,
// so the site tests and the Pages job (its smoke step) both have it. It is
// a check of the build, not a part of the site: nothing here is served.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {transformSync} from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, "../../site");
// The files the step rewrites: read from the step itself, so the two lists cannot differ.
const step = fs.readFileSync(path.resolve(here, "../../scripts/atlas_scripts.py"), "utf8");
export const FILES = [...new Set([...step.matchAll(/"((?:atlas\/)?[a-z-]+\.(?:js|css))"/g)].map(m => m[1]))];
const NOTICE = /@license|@preserve|copyright|\(c\)|spdx-license/i;

// The parser's own print of a file: no comments, no white space that the language does not need.
export function printed(code, name) {
  return transformSync(code, {loader: name.endsWith(".css") ? "css" : "js", minifyWhitespace: true, legalComments: "none", sourcefile: name}).code;
}
// Every comment of a file that carries a notice, as written.
export function notices(code, name) {
  const found = [...code.matchAll(/\/\*[\s\S]*?\*\//g)].map(m => m[0]);
  if (!name.endsWith(".css")) found.push(...code.split("\n").filter(line => line.trimStart().startsWith("//")).map(line => line.trim()));
  return found.filter(text => NOTICE.test(text));
}
// What is wrong with one served file, as a list of sentences.
export function problems(original, served, name) {
  const out = [];
  let a, b;
  try { a = printed(original, name); } catch (e) { return [`${name}: the repository's file does not parse (${String(e.message).split("\n")[0]})`]; }
  try { b = printed(served, name); } catch (e) { return [`${name}: the served file does not parse (${String(e.message).split("\n")[0]})`]; }
  if (a !== b) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i += 1;
    out.push(`${name}: the served file is not the same program as the repository's. First difference near: ${JSON.stringify(a.slice(Math.max(0, i - 40), i + 60))}`);
  }
  for (const text of notices(original, name)) if (!served.includes(text)) out.push(`${name}: a notice is missing from the served file: ${text.slice(0, 80)}`);
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = process.argv[2];
  if (!site) { console.error("usage: node tests/site/atlas-equal.mjs <rendered site>"); process.exit(2); }
  if (FILES.length < 8) { console.error("atlas-equal: the list of files could not be read from scripts/atlas_scripts.py"); process.exit(2); }
  const found = [];
  for (const name of FILES) {
    const mine = path.join(source, name), built = path.join(site, name);
    if (!fs.existsSync(built)) { found.push(`${name}: not in the rendered site`); continue; }
    found.push(...problems(fs.readFileSync(mine, "utf8"), fs.readFileSync(built, "utf8"), name));
  }
  for (const line of found) console.error(line);
  console.log(`atlas-equal: ${FILES.length} served files read with the parser (esbuild), ${found.length} problems`);
  process.exit(found.length ? 1 : 0);
}
