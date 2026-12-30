import { element, notify } from "../dom";
import { asset } from "../flight/assets";
import { Field, type History } from "../flight/engine";
import { MAX_REPLAY_SIZE, parse } from "../flight/replay";
import { review } from "../review";

export function download(name: string, data: unknown) {
  const link = document.createElement("a");
  const file = new Blob([JSON.stringify(data)], { type: "application/json" });
  link.download = name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function share(flight: History) {
  const link = location.href.split("#")[0] + "#" + encodeURIComponent(JSON.stringify(flight));
  if (link.length > 24000) {
    download("flight.json", flight);
    notify("Long flight saved as a replay file.");
    return;
  }
  try {
    await navigator.clipboard.writeText(link);
    notify("Challenge link copied");
  } catch {
    download("flight.json", flight);
    notify("Clipboard unavailable. Replay saved.");
  }
}

function openRecording(raw: string) {
  try {
    review(parse(raw));
  } catch (error) {
    notify(String(error));
  }
}

export function recordings(state: Float32Array, capture: () => History) {
  const source = element<HTMLAnchorElement>("source");
  source.href = asset("source.zip");
  source.download = "thrustify-source.zip";
  element("save").onclick = () => download("flight.json", capture());
  element("share").hidden = location.protocol === "file:";
  element("share").onclick = () => share(capture());
  element("sweep").onclick = () => {
    if (state[Field.Powered] && !state[Field.Ball]) review(capture());
    else notify("Turn on the AI and let the shot finish first.");
  };

  const input = element<HTMLInputElement>("import");
  input.onchange = async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_REPLAY_SIZE) return notify("Replay is too large.");
    openRecording(await file.text());
  };
  if (!location.hash) return;
  try {
    openRecording(decodeURIComponent(location.hash.slice(1)));
  } catch {
    notify("Invalid challenge link");
  }
}
