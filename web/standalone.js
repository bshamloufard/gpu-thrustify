/* global files -- the type and the base64 data of each file, or its URL. build.mjs puts them first */

const assets = {};
for (const [name, { type, data, url }] of Object.entries(files))
  assets[name] = url ?? createBlobUrl(type, decode(data));

// A worker of a page that was opened from disk cannot read the blobs of that page.
const workerAssets = {};
for (const name of ["flight.wasm", "pilot.bin"])
  workerAssets[name] = `data:${files[name].type};base64,${files[name].data}`;
assets["verifier.js"] = createBlobUrl(
  "text/javascript",
  `globalThis.flightAssets = ${JSON.stringify(workerAssets)};\n`,
  decode(files["verifier.js"].data),
);

globalThis.flightAssets = assets;
import(assets["main.js"]);

function decode(base64) {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

function createBlobUrl(type, ...parts) {
  return URL.createObjectURL(new Blob(parts, { type }));
}
