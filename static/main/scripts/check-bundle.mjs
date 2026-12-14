// Fails if the production build contains offline-mode code or fixtures.
// Offline mode (src/forge-offline, src/offline-fixtures) must load only under
// `vite --mode offline`; see docs/OFFLINE_MODE.md. Run after `vite build`.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const buildDir = join(dirname(fileURLToPath(import.meta.url)), "..", "build");

// Markers that only offline code contains.
const markers = [
  "offline.atlassian.net", // the offline context's siteUrl (src/offline-fixtures/context.ts)
  "offline-user-1", // the offline context's accountId (src/offline-fixtures/context.ts)
  "No mock for", // the offline router's 404 message
  "[forge-offline]", // the offline host's messages
  "forge-offline:kvs:", // the offline KVS fake's namespace
  "Resolver has no definition", // the offline invoke emulation
  "Invalid user document", // the backend resolvers (src/userDocuments.ts)
];

if (!existsSync(buildDir)) {
  console.error(
    `check-bundle: ${buildDir} not found; run \`npm run build --prefix static/main\` first.`
  );
  process.exit(1);
}

const files = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });

const offending = [];
for (const file of files(buildDir)) {
  const content = readFileSync(file, "utf8");
  for (const marker of markers) {
    if (content.includes(marker)) {
      offending.push(`${relative(buildDir, file)}: contains "${marker}"`);
    }
  }
}

if (offending.length > 0) {
  console.error(
    "check-bundle: offline-mode code found in the production build:"
  );
  offending.forEach((line) => console.error(`  ${line}`));
  process.exit(1);
}
console.log("check-bundle: production build contains no offline mocks.");
