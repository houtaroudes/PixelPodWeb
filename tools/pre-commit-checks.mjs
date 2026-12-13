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
  const templates = await templateFiles(".");
  const unknown = [];

  /* ------------------------------------------- the names kept in variables */

  /* Some calls pass a variable: icon($glyph) draws the name the file put
     there, and icon() still returns an empty string for a name that is not in
     the map. So each such call is followed back to the strings the file can
     give it, through the shapes this code uses:
       $name = 'glyph';
       $name = $map[...] ?? 'glyph';
       $name = $map['key'];
       $name = $other;  where $other is a value or key of a looped map
       foreach ($rows as [$a, ..., $name]) ...  that place in every row
     A variable that none of these explains is reported, because a name this
     check cannot read is a blank icon it cannot rule out. */

  /* The text inside the bracket that opens at `open`, with nesting. */
  function bodyAt(source, open) {
    const close = { "[": "]", "{": "}", "(": ")" }[source[open]];
    if (!close) return null;
    let depth = 0;
    let quote = null;
    for (let index = open; index < source.length; index += 1) {
      const char = source[index];
      if (quote) {
        if (char === "\\") index += 1;
        else if (char === quote) quote = null;
      } else if (char === "'" || char === '"') quote = char;
      else if (char === source[open]) depth += 1;
      else if (char === close) {
        depth -= 1;
        if (depth === 0) return source.slice(open + 1, index);
      }
    }
    return null;
  }

  /* The comma separated parts of a list, with brackets and quotes respected. */
  function parts(text) {
    const found = [];
    let depth = 0;
    let quote = null;
    let start = 0;
    for (let index = 0; index < text.length; index += 1) {
      const char = text[index];
      if (quote) {
        if (char === "\\") index += 1;
        else if (char === quote) quote = null;
      } else if (char === "'" || char === '"') quote = char;
      else if ("[{(".includes(char)) depth += 1;
      else if ("]})".includes(char)) depth -= 1;
      else if (char === "," && depth === 0) {
        found.push(text.slice(start, index));
        start = index + 1;
      }
    }
    found.push(text.slice(start));
    return found.map((part) => part.trim()).filter(Boolean);
  }

  /* The name inside a PHP string, or null for anything else. */
  function literal(text) {
    const match = /^(['"])([^'"\n]*)\1$/.exec(text.trim());
    return match ? match[2] : null;
  }

  const lineOf = (source, index) => source.slice(0, index).split("\n").length;

  /* Every array this scope gives to a variable: a `'key' => 'value'` map, or a
     list of rows. Deeper nesting stays in the row text. */
  function arraysIn(source) {
    const arrays = new Map();
    for (const match of source.matchAll(/\$(\w+)\s*=\s*\[/g)) {
      const body = bodyAt(source, match.index + match[0].length - 1);
      if (body === null) continue;
      const entries = parts(body);
      const pairs = entries.map((entry) => /^(['"])([^'"\n]*)\1\s*=>\s*(['"])([^'"\n]*)\3$/.exec(entry));
      if (pairs.length && pairs.every(Boolean)) {
        arrays.set(match[1], { keys: pairs.map((pair) => pair[2]), values: pairs.map((pair) => pair[4]) });
      } else {
        arrays.set(match[1], { rows: entries });
      }
    }
    return arrays;
  }

  /* The function body around a call, so two variables with one name in two
     functions do not take each other's names. A call outside every function
     gets the file with the function bodies removed, and the same length, so
     nothing inside a function can reach it. */
  function scopeAt(source, index) {
    let body = null;
    const masked = [...source];
    for (const match of source.matchAll(/function\s+\w+\s*\([^)]*\)(?:\s*:\s*[^{]*)?\{/g)) {
      const open = match.index + match[0].length - 1;
      const inside = bodyAt(source, open);
      if (inside === null) continue;
      if (index > open && index < open + 1 + inside.length && (body === null || inside.length < body.length)) {
        body = inside;
      }
      for (let at = open; at <= open + inside.length; at += 1) {
        if (masked[at] !== "\n") masked[at] = " ";
      }
    }
    return body ?? masked.join("");
  }

  /* The names a variable can hold in this scope, and the ways of giving it a
     name that the rules above do not explain. */
  function namesIn(source, variable, arrays) {
    const names = new Set();
    const misses = new Set();
    const assign = new RegExp(`\\$${variable}\\s*=\\s*(['"])([^'"\\n]*)\\1\\s*;`, "g");
    for (const match of source.matchAll(assign)) names.add(match[2]);

    const pick = new RegExp(`\\$${variable}\\s*=\\s*\\$(\\w+)\\s*\\[([^\\]\\n]*)\\](?:\\s*\\?\\?\\s*(['"])([^'"\\n]*)\\3)?\\s*;`, "g");
    for (const match of source.matchAll(pick)) {
      const [, mapName, index, , fallback] = match;
      const array = arrays.get(mapName);
      if (!array?.values) {
        misses.add(`it is picked from $${mapName}, which this check cannot read`);
        continue;
      }
      const key = literal(index);
      if (key === null) for (const value of array.values) names.add(value);
      else if (array.keys.includes(key)) names.add(array.values[array.keys.indexOf(key)]);
      else if (fallback === undefined) misses.add(`it looks up '${key}' in $${mapName}, which has no such key`);
      if (fallback !== undefined) names.add(fallback);
    }

    /* $name = $other; where $other is the key or the value of a looped map. */
    const copy = new RegExp(`\\$${variable}\\s*=\\s*\\$(\\w+)\\s*;`, "g");
    for (const match of source.matchAll(copy)) {
      const other = match[1];
      for (const loop of source.matchAll(/foreach\s*\(\s*\$(\w+)\s+as\s+(?:\$(\w+)\s*=>\s*)?\$(\w+)\s*\)/g)) {
        const [, mapName, keyName, valueName] = loop;
        if (valueName !== other && keyName !== other) continue;
        const array = arrays.get(mapName);
        const list = valueName === other ? array?.values : array?.keys;
        if (list) for (const entry of list) names.add(entry);
        else misses.add(`it is set from $${other}, and $${mapName} cannot be read`);
      }
    }

    for (const match of source.matchAll(/foreach\s*\(\s*\$(\w+)\s+as\s*\[([^\]]*)\]\s*\)/g)) {
      const [, mapName, slots] = match;
      const place = parts(slots).indexOf(`$${variable}`);
      if (place < 0) continue;
      const array = arrays.get(mapName);
      if (!array?.rows) {
        misses.add(`it comes from place ${place + 1} of a row in $${mapName}, which this check cannot read`);
        continue;
      }
      for (const row of array.rows) {
        const open = row.indexOf("[");
        const body = open < 0 ? null : bodyAt(row, open);
        const value = body === null ? null : literal(parts(body)[place] ?? "");
        if (value === null) misses.add(`it comes from place ${place + 1} of a row in $${mapName}, which is not a plain name`);
        else names.add(value);
      }
    }

    if (!names.size && !misses.size) misses.add("it is never given a name in this scope");
    return { names, misses: [...misses] };
  }

  const blind = [];
  const notDrawn = [];
  for (const path of templates) {
    const source = (await read(path))?.toString("utf8");
    if (!source) continue;
    for (const match of source.matchAll(/\bicon\(\s*(['"])([^'"\n]*)\1/g)) {
      if (!glyphs.has(match[2])) unknown.push(`${path}:${lineOf(source, match.index)} calls icon('${match[2]}')`);
    }
    for (const call of source.matchAll(/\bicon\(\s*\$(\w+)/g)) {
      const line = lineOf(source, call.index);
      const scope = scopeAt(source, call.index);
      const { names, misses } = namesIn(scope, call[1], arraysIn(scope));
      for (const miss of misses) blind.push(`${path}:${line} icon($${call[1]}): ${miss}`);
      for (const name of names) {
        if (!glyphs.has(name)) notDrawn.push(`${path}:${line} icon($${call[1]}) can get '${name}', which is not in the sprite`);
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
  if (blind.length) {
    problems.push(`the name that these calls give to icon() cannot be read:
  ${blind.join("\n  ")}
This check follows a plain name, a pick from a map, and a loop over a map or over rows.
Give the variable one of those forms, or call icon('name') with the literal name, so the
check can see it.`);
  }
  if (notDrawn.length) {
    problems.push(`these templates pass a name to icon() in a variable, and the sprite does not draw it:
  ${notDrawn.join("\n  ")}
That call draws nothing for that name, so the page shows a gap and nothing else reports it.
Use a name that ${SPRITE} lists, or add the glyph to tools/build-icons.mjs and rebuild:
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

console.log("[repo checks] the icon matches its SVG, the snapshot copies match their sources, and no template calls an icon the sprite does not draw, by a literal name or by a variable.");
