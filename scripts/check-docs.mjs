// Checks the repo's Markdown docs, so they don't silently rot:
//   1. every relative link ([text](path) or [text](path#anchor)) points at a
//      file that exists, and an #anchor into a Markdown file matches one of
//      its headings (GitHub's slugs);
//   2. every `npm run <script>` / `npm test` / `npm start` in the docs names a
//      script that exists (in static/main/package.json with
//      `--prefix static/main`, else in the root package.json);
//   3. README.md still mentions the main root scripts.
// Plain Node, no dependencies: `npm run check:docs`.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Docs whose links are checked.
const linkedDocs = [
  "README.md",
  "CONTRIBUTING.md",
  ...readdirSync(join(root, "docs"))
    .filter((name) => name.endsWith(".md"))
    .map((name) => `docs/${name}`),
  "static/main/src/forge-offline/README.md",
];

// Docs whose npm commands are checked. The harness README is left out: it
// describes the harness from inside static/main (`npm run start:offline`).
const commandDocs = linkedDocs.filter(
  (file) => file !== "static/main/src/forge-offline/README.md"
);

// Root scripts README.md must keep documenting.
const requiredReadmeScripts = [
  "dev:offline",
  "test",
  "test:coverage",
  "test:e2e",
  "test:e2e:ui",
  "lint",
  "format:check",
  "typecheck",
  "check:bundle",
];

const scriptsOf = (packageJson) =>
  JSON.parse(readFileSync(join(root, packageJson), "utf8")).scripts ?? {};
const projects = {
  ".": scriptsOf("package.json"),
  "static/main": scriptsOf("static/main/package.json"),
};

const problems = [];
const read = (file) => readFileSync(join(root, file), "utf8");

/** The doc's lines, with fenced code blocks marked. */
function linesOf(text) {
  let fence = null;
  return text.split("\n").map((line) => {
    const marker = line.match(/^\s*(```+|~~~+)/);
    if (marker) {
      if (fence === null) fence = marker[1];
      else if (marker[1].startsWith(fence[0])) fence = null;
      return { line, code: true };
    }
    return { line, code: fence !== null };
  });
}

/** GitHub's heading anchors for a Markdown file. */
const anchorCache = new Map();
function anchorsOf(file) {
  if (anchorCache.has(file)) return anchorCache.get(file);
  const anchors = new Set();
  const counts = new Map();
  for (const { line, code } of linesOf(read(file))) {
    if (code) continue;
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (!heading) continue;
    const text = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1") // links → their text
      .replace(/<[^>]+>/g, ""); // HTML tags
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    anchors.add(seen === 0 ? base : `${base}-${seen}`);
  }
  anchorCache.set(file, anchors);
  return anchors;
}

// 1. Relative links.
for (const file of linkedDocs) {
  if (!existsSync(join(root, file))) {
    problems.push(`${file}: file not found`);
    continue;
  }
  linesOf(read(file)).forEach(({ line, code }, index) => {
    if (code) return;
    const prose = line.replace(/`[^`]*`/g, ""); // inline code isn't a link
    for (const match of prose.matchAll(
      /\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
    )) {
      const target = match[1];
      if (/^(https?:|mailto:)/i.test(target)) continue;
      const where = `${file}:${index + 1}`;
      const [path, anchor] = target.split("#");
      const targetFile = path
        ? relative(root, resolve(dirname(join(root, file)), decodeURI(path)))
        : file;
      if (path && !existsSync(join(root, targetFile))) {
        problems.push(`${where}: link to "${target}": ${targetFile} not found`);
        continue;
      }
      if (
        anchor !== undefined &&
        targetFile.endsWith(".md") &&
        statSync(join(root, targetFile)).isFile() &&
        !anchorsOf(targetFile).has(decodeURIComponent(anchor).toLowerCase())
      ) {
        problems.push(
          `${where}: link to "${target}": no heading "#${anchor}" in ${targetFile}`
        );
      }
    }
  });
}

// 2. npm commands name real scripts.
const mentioned = new Set(); // root scripts README.md mentions
const command =
  /\bnpm\s+(?:run(?:-script)?\s+([\w:.-]+)|(test|start)\b)((?:\s+--?[\w-]+(?:[ =](?!--)\S+)?)*)/g;
for (const file of commandDocs) {
  read(file)
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(command)) {
        const name = (match[1] ?? match[2]).replace(/\.+$/, "");
        const prefix = match[3].match(/--prefix[ =]([^\s`'")]+)/);
        const project = (prefix?.[1] ?? ".")
          .replace(/^\.\//, "")
          .replace(/\/$/, "");
        const scripts = projects[project];
        const where = `${file}:${index + 1}`;
        if (!scripts) {
          problems.push(
            `${where}: "npm ${name}" uses an unknown --prefix "${project}"`
          );
        } else if (!(name in scripts)) {
          const pkg =
            project === "." ? "package.json" : `${project}/package.json`;
          problems.push(
            `${where}: "${match[0].trim()}": no "${name}" script in ${pkg}`
          );
        } else if (project === "." && file === "README.md") {
          mentioned.add(name);
        }
      }
    });
}

// 3. README.md keeps documenting the main scripts.
for (const name of requiredReadmeScripts) {
  if (!mentioned.has(name)) {
    problems.push(
      `README.md: doesn't mention \`npm ${name === "test" ? "test" : `run ${name}`}\` (a root script it must document)`
    );
  }
}

if (problems.length > 0) {
  console.error("check-docs: the docs are out of date:");
  problems.forEach((problem) => console.error(`  ${problem}`));
  process.exit(1);
}
console.log(
  `check-docs: ${linkedDocs.length} docs checked; links and npm scripts are fine.`
);
