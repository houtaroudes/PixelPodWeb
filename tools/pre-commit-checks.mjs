#!/usr/bin/env node
/*
 * The checks that belong to this repo, run by the shared commit guard.
 *
 *   node tools/pre-commit-checks.mjs
 *
 * The workspace keeps the guard in git-hooks/pre-commit and copies it into
 * .git/hooks in every repo, and that guard runs this file when a repo has one.
 * So this pair is installed and refreshed with one command, run from the
 * workspace root:
 *
 *   bash install-git-hooks.sh
 *
 * Two things here are generated and committed, and both drift away from their
 * source without saying anything:
 *
 *   public/favicon.ico    built from public/favicon.svg
 *   site-preview/         the rendered pages Vercel serves, built from the
 *                         public pages by tools/export-static.mjs
 *
 * The icon and the copied files are checked exactly, so neither can reach a
 * commit while it disagrees with its source. The templates are read too,
 * because icon() draws nothing for a name that is not in the sprite map. The
 * pages are the exception:
 * comparing them means rendering them, which needs the app and its database
 * running, and a commit hook cannot assume that. So a page edit without a
 * staged snapshot page is a reminder that stops the commit, and
 * PIXELPOD_SKIP_PAGE_CHECK says "this edit cannot change a rendered page".
 */

import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";

/* Mirrors the page list and the copies in tools/export-static.mjs: change both
   together, or this check will look at the wrong files. */
const COPIES = [
  ["site-preview/css/style.css", "public/css/style.css"],
  ["site-preview/js/main.js", "public/js/main.js"],
];
const SNAPSHOT_PAGES = [
  "site-preview/index.html",
  "site-preview/services.html",
  "site-preview/customize.html",
  "site-preview/contact.html",
];
/* The pages the export renders, and everything they include. auth.php and
   csrf.php decide whether the account buttons appear, and icons.php is the
   sprite inlined into the page, so a change to any of them can change what the
   snapshot says. */
const PAGE_SOURCE = /^(includes\/[A-Za-z0-9_.-]+\.php|public\/(index|services|customize|contact)\.php)$/;

const problems = [];
const read = (path) => readFile(path).then((buffer) => buffer, () => null);

/* Folders that hold no template, and the generated sprite itself: it defines
   icon() rather than calling it, and its own comment shows the call. */
const SPRITE = "includes/icons.php";
const SKIP_DIRS = new Set(["node_modules", "vendor", "site-preview", "uploads"]);

async function templateFiles(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
    const path = directory === "." ? entry.name : `${directory}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await templateFiles(path)));
    else if (entry.name.endsWith(".php") && path !== SPRITE) found.push(path);
  }
  return found;
}

/* git rewrites line endings on checkout in this workspace (core.autocrlf), so a
   copy can differ only in its carriage returns and still be the same stylesheet
   or script. Everything else has to match byte for byte. */
const withoutCr = (buffer) => Buffer.from([...buffer].filter((byte) => byte !== 13));
const sameText = (a, b) => a.equals(b) || withoutCr(a).equals(withoutCr(b));

/* The staged set, which is what this commit will contain. Outside a repository
   there is nothing to ask, and then only the file checks below can run. */
function stagedFiles() {
  const list = spawnSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], { encoding: "utf8" });
  if (list.status !== 0) return null;
  return list.stdout.split("\n").filter(Boolean);
}

/* ------------------------------------------------------------ the icon */

/* Exact: the tool re-renders public/favicon.svg, compares the result with
   public/favicon.ico, and then with the copies the booth and the snapshot
   deploy, so one command covers all three. */
const icon = spawnSync(process.execPath, ["tools/build-favicon-ico.mjs", "--check"], { encoding: "utf8" });
if (icon.status !== 0) {
  const detail = `${icon.stdout || ""}${icon.stderr || ""}`.trim();
  problems.push(`${detail || `tools/build-favicon-ico.mjs --check exited with ${icon.status}`}
Rebuild the icon with: node tools/build-favicon-ico.mjs`);
}

/* ------------------------------------------------ the copied snapshot files */

/* Exact: the export copies these rather than generating them, so a mismatch
   means the snapshot was left behind by an earlier version of the source. */
const stale = [];
for (const [copied, original] of COPIES) {
  const [inSnapshot, inSource] = await Promise.all([read(copied), read(original)]);
  if (!inSnapshot) stale.push(`${copied} is missing`);
  else if (!inSource) stale.push(`${original} is missing, so ${copied} cannot be checked`);
  else if (!sameText(inSnapshot, inSource)) stale.push(`${copied} is not a copy of ${original}`);
}
if (stale.length) {
  problems.push(`${stale.join("\n")}
The export copies these files, so it has to run again with the app started:
  node tools/export-static.mjs
  git add site-preview`);
}

/* ------------------------------------------------------ the icon names */

/* icon() returns an empty string for a name that is not in the map, so a typo
   is a gap on the page and an error nowhere. Every template is read, not only
   the staged ones, so one bad name stops the next commit instead of shipping.
   packageGlyph() picks the glyph for a package, so its map is read too: a name
   it does not draw is the other way a blank icon reaches a page. */
const sprite = (await read(SPRITE))?.toString("utf8") ?? "";
const glyphs = (() => {
  const map = sprite.match(/const PP_ICONS = (\[[\s\S]*?\]);/);
  try {
    return new Set(JSON.parse(map[1]));
  } catch {
    return null;
  }
})();
if (!glyphs) {
  problems.push(`${SPRITE} does not list its glyphs, so the names in the templates cannot be checked.
Rebuild it with: node tools/build-icons.mjs`);
} else {
  const unknown = [];
  for (const path of await templateFiles(".")) {
    const source = (await read(path))?.toString("utf8");
    if (!source) continue;
    for (const match of source.matchAll(/\bicon\(\s*(['"])([^'"\n]*)\1/g)) {
      if (!glyphs.has(match[2])) {
        unknown.push(`${path}:${source.slice(0, match.index).split("\n").length} calls icon('${match[2]}')`);
      }
    }
  }
  if (unknown.length) {
    problems.push(`these templates call icon() with a name that is not in the sprite:
  ${unknown.join("\n  ")}
That call draws nothing, so the page shows a gap and nothing else reports it.
Use a name that ${SPRITE} lists, or add the glyph to tools/build-icons.mjs and
rebuild:
  node tools/build-icons.mjs`);
  }

  /* The map is a few lines of generated PHP, so it is read as text: every
     `'needle' => 'glyph'` pair, and the final fallback that any package name
     without a match gets. */
  if (/function packageGlyph\b/.test(sprite)) {
    const body = sprite.match(/\$map = \[([\s\S]*?)\];/)?.[1];
    const fallback = sprite.match(/function packageGlyph[\s\S]*?return '([^']*)';/)?.[1];
    const pairs = [...(body ?? "").matchAll(/'([^']*)'\s*=>\s*'([^']*)'/g)].map((match) => [match[1], match[2]]);
    const blank = pairs
      .filter(([, name]) => !glyphs.has(name))
      .map(([needle, name]) => `  package names that contain '${needle}' get '${name}'`);
    if (fallback !== undefined && !glyphs.has(fallback)) {
      blank.push(`  every other package name gets '${fallback}'`);
    }
    if (!body || fallback === undefined) {
      problems.push(`${SPRITE}: the map or the fallback of packageGlyph() could not be read, so its glyphs cannot be checked.
Rebuild it with: node tools/build-icons.mjs`);
    } else if (blank.length) {
      problems.push(`packageGlyph() in ${SPRITE} picks names that the sprite does not draw:
${blank.join("\n")}
Those packages draw nothing, so their cards show a gap and nothing else reports it.
Fix the map in tools/build-icons.mjs, then rebuild:
  node tools/build-icons.mjs`);
    }
  }
}

/* ------------------------------------------------------------ the pages */

const staged = stagedFiles();
if (staged) {
  const sources = staged.filter((path) => PAGE_SOURCE.test(path));
  const pages = staged.filter((path) => SNAPSHOT_PAGES.includes(path));
  if (sources.length && !pages.length && !process.env.PIXELPOD_SKIP_PAGE_CHECK) {
    problems.push(`these are staged and no snapshot page is:
  ${sources.join("\n  ")}
site-preview/ is what Vercel serves, so the live pages stay as they are until
the export runs again:
  node tools/export-static.mjs
  git add site-preview
An edit that cannot change what a page says still needs the export, so for that
one, and only for that one, commit anyway with:
  PIXELPOD_SKIP_PAGE_CHECK=1 git commit ...`);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(`\n[repo checks] ${problem}`);
  console.error("");
  process.exit(1);
}

console.log("[repo checks] the icon matches its SVG, the snapshot copies match their sources, and no template calls an icon the sprite does not draw.");
