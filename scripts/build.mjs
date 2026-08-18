import CleanCSS from "clean-css";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minify } from "terser";

const projectRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const releaseRoot = path.resolve(projectRoot, "release");
const eggRelease = path.join(releaseRoot, "egg");

if (path.dirname(releaseRoot) !== projectRoot || path.basename(releaseRoot) !== "release") {
  throw new Error(`Refusing to clean an unexpected release path: ${releaseRoot}`);
}

const packageJson = JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8"));
const version = String(packageJson.version);
const gameVersion = version.split("-")[0].split("+")[0].split(".").join("").replace(/\D/g, "");
if (!gameVersion) throw new Error(`Unable to create a game bundle version from: ${version}`);
const gameBundleName = `game_v${gameVersion}.jsdos`;

function minifyCss(sourcePath, outputPath) {
  const result = new CleanCSS().minify(readFileSync(sourcePath, "utf8"));
  if (result.errors.length) throw new Error(result.errors.join("\n"));
  writeFileSync(outputPath, result.styles, "utf8");
}

mkdirSync(releaseRoot, { recursive: true });
for (const entry of readdirSync(releaseRoot)) {
  rmSync(path.join(releaseRoot, entry), { recursive: true, force: true });
}
mkdirSync(eggRelease, { recursive: true });

const sourceJs = readFileSync(path.join(projectRoot, "src", "egg", "egg.js"), "utf8")
  .replaceAll("__EGG_VERSION__", version)
  .replaceAll("__EGG_GAME_BUNDLE__", gameBundleName);
const minifiedJs = await minify(sourceJs, {
  compress: true,
  mangle: true,
  format: { ascii_only: true },
});
if (!minifiedJs.code) throw new Error("JavaScript minification produced no output.");
writeFileSync(path.join(eggRelease, "egg.min.js"), minifiedJs.code, "utf8");

minifyCss(
  path.join(projectRoot, "src", "egg", "egg.css"),
  path.join(eggRelease, "egg.min.css"),
);
minifyCss(
  path.join(projectRoot, "src", "demo", "demo.css"),
  path.join(releaseRoot, "demo.min.css"),
);

mkdirSync(path.join(eggRelease, "game"), { recursive: true });
cpSync(
  path.join(projectRoot, "vendor", "game", "game.jsdos"),
  path.join(eggRelease, "game", gameBundleName),
);
cpSync(path.join(projectRoot, "vendor", "runtime"), path.join(eggRelease, "runtime"), { recursive: true });
cpSync(path.join(projectRoot, "vendor", "licenses"), path.join(eggRelease, "licenses"), { recursive: true });
cpSync(path.join(projectRoot, "src", "server", ".htaccess"), path.join(eggRelease, ".htaccess"));

const demoTemplate = readFileSync(path.join(projectRoot, "src", "demo", "index.html"), "utf8");
writeFileSync(
  path.join(releaseRoot, "index.html"),
  demoTemplate.replaceAll("__EGG_VERSION__", version),
  "utf8",
);
writeFileSync(path.join(releaseRoot, ".nojekyll"), "", "utf8");

const requiredFiles = [
  "index.html",
  "demo.min.css",
  ".nojekyll",
  path.join("egg", ".htaccess"),
  path.join("egg", "egg.min.css"),
  path.join("egg", "egg.min.js"),
  path.join("egg", "game", gameBundleName),
  path.join("egg", "runtime", "js-dos.js"),
  path.join("egg", "runtime", "emulators", "wdosbox-x.wasm"),
  path.join("egg", "licenses", "THIRD-PARTY-NOTICES.md"),
];

for (const relativePath of requiredFiles) {
  if (!existsSync(path.join(releaseRoot, relativePath))) {
    throw new Error(`Release verification failed: ${relativePath} is missing.`);
  }
}

console.log(`Release ${version} built successfully: ${releaseRoot}`);
