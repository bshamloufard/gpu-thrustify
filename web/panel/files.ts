import { element, onClick } from "../dom";
import { assetUrl } from "../flight/assets";
import { MAX_CHARACTERS, Recording } from "../flight/recording";
import type { Timings } from "../flight/timings";
import type { Review } from "../review/review";
import { caption } from "./caption";

const MAX_LINK_LENGTH = 24_000;

export function connectFiles(review: Review, timings: Timings) {
  const input = element<HTMLInputElement>("import");
  onClick("save", () => save(review.recording));
  onClick("share", () => share(review.recording));
  onClick("timings", () => download("timings.json", timings));
  element("share").hidden = location.protocol === "file:";
  element<HTMLAnchorElement>("source").href = assetUrl("source.zip");
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (file.size > MAX_CHARACTERS) caption.say("That file is too large");
    else open(await file.text(), review);
  });
  if (location.hash) openLink(location.hash.slice(1), review);
}

function save(recording: Recording) {
  download("flight.json", recording);
}

async function share(recording: Recording) {
  const [page] = location.href.split("#");
  const link = `${page}#${encodeURIComponent(JSON.stringify(recording))}`;
  if (link.length > MAX_LINK_LENGTH) {
    save(recording);
    caption.say("Too long for a link. Saved a file.");
    return;
  }
  try {
    await navigator.clipboard.writeText(link);
    caption.say("Link copied");
  } catch {
    save(recording);
    caption.say("No clipboard. Saved a file.");
  }
}

function openLink(data: string, review: Review) {
  try {
    open(decodeURIComponent(data), review);
  } catch {
    caption.say("That link is broken");
  }
}

function open(text: string, review: Review) {
  try {
    review.open(Recording.parse(text));
  } catch (error) {
    caption.say(error instanceof Error ? error.message : String(error));
  }
}

function download(name: string, data: unknown) {
  const link = document.createElement("a");
  const file = new Blob([JSON.stringify(data)], { type: "application/json" });
  link.download = name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
