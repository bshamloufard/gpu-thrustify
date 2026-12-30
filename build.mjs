import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const checkout = existsSync(".git");
const shaders = ["pilot.wgsl", "world.wgsl", "draw.wgsl"];
const fast = process.env.THRUSTIFY_FAST === "1";

async function buildSite() {
  const target = "wasm32-unknown-unknown";
  const args = ["build", "--locked", "--lib", "--release", "--target", target];
  const env = { ...process.env };
  if (fast) {
    args.push("--features", "packed");
    env.RUSTFLAGS = ((env.RUSTFLAGS ?? "") + " -C target-feature=+simd128").trim();
  }
  execFileSync("cargo", args, { stdio: "inherit", env });

  const id = createHash("sha256")
    .update(readFileSync("models/pilot.bin"))
    .digest("hex")
    .slice(0, 16);
  const revision = checkout
    ? execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim()
    : "source-archive";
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
    define: { MODEL_ID: JSON.stringify(id), THRUSTIFY_FAST: JSON.stringify(fast) },
  });
  copyFileSync(`target/${target}/release/thrustify.wasm`, "dist/flight.wasm");
  copyFileSync("models/pilot.bin", "dist/pilot.bin");
  copyFileSync("web/index.html", "dist/index.html");
  copyFileSync("web/tiny.js", "dist/tiny.js");
  for (const shader of shaders) copyFileSync(`web/gpu/${shader}`, `dist/${shader}`);
  writeFileSync("dist/version.json", JSON.stringify({ revision, id }));
}

function archiveSource() {
  if (checkout) {
    execFileSync("git", [
      "archive",
      "--format=zip",
      "--prefix=thrustify/",
      "--output=dist/source.zip",
      "HEAD",
    ]);
    return;
  }
  execFileSync("python3", [
    "-m",
    "zipfile",
    "-c",
    "dist/source.zip",
    "Cargo.toml",
    "Cargo.lock",
    "rust-toolchain.toml",
    "build.mjs",
    "package.json",
    "package-lock.json",
    "tsconfig.json",
    ".prettierrc.json",
    "web",
    "src",
    "models",
    "training",
    "evaluation",
    "evaluate.py",
    "tests",
    "examples",
    "README.md",
    "RESULTS.md",
    "MICRO.md",
    "LICENSE",
    "evidence",
  ]);
}

function standalone() {
  const types = {
    "flight.wasm": "application/wasm",
    "pilot.bin": "application/octet-stream",
    "source.zip": "application/zip",
    "tiny.js": "text/javascript",
    "main.js": "text/javascript",
  };
  for (const shader of shaders) types[shader] = "text/plain";
  const encoded = {};
  for (const [file, type] of Object.entries(types)) {
    encoded[file] = [type, readFileSync("dist/" + file, "base64")];
  }

  const content = (name) => readFileSync("dist/" + name, "utf8");
  const script = `
    const files = ${JSON.stringify(encoded)};
    const assets = {};
    for (const [name, [type, data]] of Object.entries(files)) {
      const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
      assets[name] = URL.createObjectURL(new Blob([bytes], { type }));
    }
    const dependencies = {"flight.wasm": assets["flight.wasm"], "pilot.bin": assets["pilot.bin"]};
    const setup = "globalThis.flightAssets = " + JSON.stringify(dependencies) + ";\\n";
    const worker = new Blob([setup, ${JSON.stringify(content("verifier.js"))}], { type: "text/javascript" });
    assets["verifier.js"] = URL.createObjectURL(worker);
    globalThis.flightAssets = assets;
    import(assets["main.js"]);
  `;
  const html = content("index.html")
    .replace(
      '<link rel="stylesheet" href="style.css" />',
      () => `<style>${content("style.css")}</style>`,
    )
    .replace(
      '<script type="module" src="main.js"></script>',
      () => `<script type="module">${script}</script>`,
    );
  writeFileSync("dist/Thrustify.html", html);
}

await buildSite();
archiveSource();
standalone();
