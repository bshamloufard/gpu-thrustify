import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const TARGET = "wasm32-unknown-unknown";
const isCheckout = existsSync(".git");
const HOSTED_PATH = "/thrustify/";
// Messages shows no preview of a page above 1 MB.
const MAX_HOSTED_BYTES = 1_000_000;
const isFast = process.env.THRUSTIFY_FAST === "1";
const assetTypes = {
  "flight.wasm": "application/wasm",
  "pilot.bin": "application/octet-stream",
  "tiny.js": "text/javascript",
  "pilot.wgsl": "text/plain",
  "world.wgsl": "text/plain",
  "draw.wgsl": "text/plain",
};

compilePhysics();
await bundleSite();
archiveSource();
writeStandalonePage();
if (isCheckout) writeHostedPage();

function compilePhysics() {
  const args = ["build", "--locked", "--lib", "--release", "--target", TARGET];
  const env = { ...process.env };
  if (isFast) {
    args.push("--features", "packed");
    env.RUSTFLAGS = `${env.RUSTFLAGS ?? ""} -C target-feature=+simd128`.trim();
  }
  execFileSync("cargo", args, { stdio: "inherit", env });
}

async function bundleSite() {
  const weights = readFileSync("models/pilot.bin");
  const id = createHash("sha256").update(weights).digest("hex").slice(0, 16);
  await build({
    entryPoints: {
      main: "web/main.ts",
      verifier: "web/review/verifier.ts",
      style: "web/style.css",
    },
    outdir: "dist",
    format: "esm",
    target: "es2022",
    bundle: true,
    define: { MODEL_ID: JSON.stringify(id), THRUSTIFY_FAST: JSON.stringify(isFast) },
  });
  copyFileSync(`target/${TARGET}/release/thrustify.wasm`, "dist/flight.wasm");
  copyFileSync("models/pilot.bin", "dist/pilot.bin");
  for (const file of ["index.html", "tiny.js"]) copyFileSync(`web/${file}`, `dist/${file}`);
  for (const file of ["pilot.wgsl", "world.wgsl", "draw.wgsl"])
    copyFileSync(`web/gpu/${file}`, `dist/${file}`);
  writeFileSync("dist/version.json", JSON.stringify({ revision: findRevision(), id }));
}

function findRevision() {
  if (!isCheckout) return "source-archive";
  return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

function archiveSource() {
  const archive = "dist/source.zip";
  if (isCheckout) {
    const options = ["--format=zip", "--prefix=thrustify/", `--output=${archive}`];
    execFileSync("git", ["archive", ...options, "HEAD"]);
    return;
  }
  const settings = [".prettierrc.json", ".prettierignore", "ruff.toml", "tsconfig.json"];
  const node = ["package.json", "package-lock.json", "build.mjs"];
  const rust = ["Cargo.toml", "Cargo.lock", "rust-toolchain.toml", "src", "examples"];
  const python = ["training", "evaluation", "evaluate.py"];
  const documents = ["README.md", "RESULTS.md", "MICRO.md", "LICENSE", "evidence"];
  const rest = ["web", "models", "tests"];
  const sources = [...settings, ...node, ...rust, ...python, ...documents, ...rest];
  execFileSync("python3", ["-m", "zipfile", "-c", archive, ...sources]);
}

/** One file that also works when it is opened from disk. */
function writeStandalonePage() {
  writeFileSync("dist/Thrustify.html", inlineFiles(embed("source.zip", "application/zip")));
}

/** What b3n.ai serves at /thrustify. Only this page has the tags of its link preview. */
function writeHostedPage() {
  mkdirSync("dist/hosted", { recursive: true });
  const page = inlineFiles({ "source.zip": { url: HOSTED_PATH + "source.zip" } });
  const hosted = page.replace(
    "  </head>",
    () => readFileSync("preview/head.html", "utf8") + "  </head>",
  );
  const size = Buffer.byteLength(hosted);
  if (size > MAX_HOSTED_BYTES) throw new Error(`The hosted page has ${size} bytes.`);
  writeFileSync("dist/hosted/index.html", hosted);
  copyFileSync("dist/source.zip", "dist/hosted/source.zip");
  for (const file of ["preview-v1.mp4", "preview-v1.jpg"])
    copyFileSync(`preview/${file}`, `dist/hosted/${file}`);
}

function embed(name, type) {
  return { [name]: { type, data: readFileSync(`dist/${name}`, "base64") } };
}

function inlineFiles(source) {
  const types = { ...assetTypes, "main.js": "text/javascript", "verifier.js": "text/javascript" };
  const files = Object.entries(types).map(([name, type]) => embed(name, type));
  const loader = readFileSync("web/standalone.js", "utf8");
  const script = `const files = ${JSON.stringify(Object.assign({}, ...files, source))};\n${loader}`;
  const styles = readFileSync("dist/style.css", "utf8");
  return readFileSync("dist/index.html", "utf8")
    .replace('<link rel="stylesheet" href="style.css" />', () => `<style>${styles}</style>`)
    .replace(
      '<script type="module" src="main.js"></script>',
      () => `<script type="module">${script}</script>`,
    );
}
