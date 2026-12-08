#!/usr/bin/env node
// GeometryView's catalogue: each entries/<id>.json, one extension, made into catalogue.json, which
// every GeometryView viewer reads and https://geometryview.github.io/extensions/ shows.
//
//   node tools/catalogue.mjs                 writes catalogue.json from entries/
//   node tools/catalogue.mjs --check         reads each entry as a viewer does, checks that no
//                                            version already listed changed, and downloads each
//                                            package new to the catalogue to check it as an
//                                            install would; exits 1 if anything is wrong
//   node tools/catalogue.mjs --check --all   downloads every package listed, not just new ones
//
// The checks are GeometryView's own, from its npm package (web/api/), as viewers run them. Set
// GEOMETRYVIEW_API to a folder of them (a GeometryView checkout's Web/viewer/api) to use those.

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateRawSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const api = pathToFileURL(`${process.env.GEOMETRYVIEW_API ?? join(root, "node_modules/geometryview/web/api")}/`);
const { checkCatalogue } = await import(new URL("catalogue.js", api));
const { checkPackage } = await import(new URL("install.js", api));

// GeometryView's own examples come first, in this order; everyone else's after them, by name.
const kOwn = ["com.aalok.geometryview.styles", "com.aalok.geometryview.simulation"];
// Ids and a publisher's name only GeometryView's own may have.
const kOwnIds = "com.aalok.geometryview.";
const isGeometryView = (name) => name.replace(/[\s._-]+/g, "").toLowerCase() === "geometryview";
const kHead = { schema: "geometryview.catalogue/1", name: "GeometryView", owner: "GeometryView",
                homepage: "https://geometryview.github.io/extensions/" };

/// The catalogue entries/ makes: `{ json, entries, problems }`. An entry a viewer would leave out,
/// or read otherwise than it is written, is a problem, and isn't listed.
export function build(at = root) {
  const problems = [];
  const entries = [];
  const folder = join(at, "entries");
  for (const file of existsSync(folder) ? readdirSync(folder).sort() : []) {
    if (file.startsWith(".")) continue;
    const id = file.replace(/\.json$/, "");
    if (!file.endsWith(".json")) {
      problems.push(`entries/${file}: an entry is a .json file named for its id.`);
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(readFileSync(join(folder, file), "utf8"));
    } catch (error) {
      problems.push(`entries/${file} can't be read: ${error.message}`);
      continue;
    }
    if (entry?.id !== id) {
      problems.push(`entries/${file}: its id is ${JSON.stringify(entry?.id)}, not the file's name, ${id}.`);
      continue;
    }
    const read = checkCatalogue({ ...kHead, extensions: [entry] });
    const wrong = read.problems.map((p) => `entries/${file}: ${p}`);
    if (wrong.length === 0 && read.catalogue?.extensions.length !== 1) wrong.push(`entries/${file}: a viewer leaves it out.`);
    if (wrong.length === 0) wrong.push(...differences(entry, read.catalogue.extensions[0], `entries/${file}`));
    if (wrong.length === 0) wrong.push(...others(entry, `entries/${file}`));
    if (wrong.length > 0) {
      problems.push(...wrong);
      continue;
    }
    entries.push(entry);
  }
  const rank = (e) => (kOwn.includes(e.id) ? kOwn.indexOf(e.id) : kOwn.length);
  entries.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const json = `${JSON.stringify({ ...kHead, extensions: entries }, null, 2)}\n`;
  const whole = checkCatalogue(JSON.parse(json));
  problems.push(...whole.problems.filter((p) => !problems.some((q) => q.endsWith(p))));
  return { json, entries, problems };
}

// What of `given` a viewer reads otherwise (text trimmed, a field it doesn't take), at `where`.
// A version's permissions.files is the manifest's to say, and isn't read from a catalogue.
function differences(given, read, where) {
  const out = [];
  const walk = (a, b, path) => {
    if (path.endsWith(".permissions.files")) return;
    const at = path.replace(/^\./, "") || "it";
    if (a !== null && typeof a === "object") {
      if (b === null || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b) ||
          (Array.isArray(a) && a.length !== b.length)) {
        out.push(`${where}: ${at} isn't read as written.`);
        return;
      }
      for (const key of Object.keys(a)) walk(a[key], b[key], Array.isArray(a) ? `${path}[${key}]` : `${path}.${key}`);
    } else if (a !== b) {
      out.push(`${where}: ${at} isn't read as written${typeof a === "string" ? ": it may be too long" : ""}.`);
    }
  };
  walk(given, read, "");
  return out;
}

// What everyone else's entry must be: not named as GeometryView's own, and every package signed, by
// one key, so that an update can be held to the key its first version was installed with.
function others(entry, where) {
  if (kOwn.includes(entry.id)) return [];
  const out = [];
  if (entry.id.startsWith(kOwnIds)) out.push(`${where}: ids beginning ${kOwnIds} are GeometryView's own.`);
  if (isGeometryView(entry.publisher)) out.push(`${where}: the publisher GeometryView is GeometryView's own.`);
  const keys = new Set();
  for (const version of entry.versions) {
    for (const [platform, zip] of Object.entries(version.packages)) {
      if (zip.signature) keys.add(zip.signature.publisherKey);
      else out.push(`${where}: ${version.version} (${platform}) isn't signed: every package listed here is signed.`);
    }
  }
  if (keys.size > 1) out.push(`${where}: its packages are signed by ${keys.size} keys, not one.`);
  return out;
}

/// Everything wrong with the catalogue entries/ makes: its entries as a viewer reads them; any
/// version already in catalogue.json that changed; and each package new to it (or with `all`,
/// every one), downloaded and checked as an install would check it.
export async function check(at = root, { all = false, fetch = globalThis.fetch } = {}) {
  const { entries, problems } = build(at);
  const listed = new Map();
  const listedKeys = new Map();
  const file = join(at, "catalogue.json");
  if (existsSync(file)) {
    for (const entry of JSON.parse(readFileSync(file, "utf8")).extensions ?? []) {
      for (const version of entry.versions ?? []) {
        listed.set(`${entry.id} ${version.version}`, JSON.stringify(version));
        for (const zip of Object.values(version.packages ?? {})) {
          if (zip?.signature?.publisherKey) listedKeys.set(entry.id, zip.signature.publisherKey);
        }
      }
    }
  }
  const fresh = [];
  for (const entry of entries) {
    const key = entry.versions.flatMap((v) => Object.values(v.packages)).find((z) => z.signature)?.signature.publisherKey;
    if (listedKeys.has(entry.id) && key !== listedKeys.get(entry.id)) {
      problems.push(`${entry.id} is signed by another key than its listed versions: those installed refuse its ` +
                    "updates. A new key takes a new id.");
    }
    for (const version of entry.versions) {
      const was = listed.get(`${entry.id} ${version.version}`);
      if (was !== undefined && was !== JSON.stringify(version)) {
        problems.push(`${entry.id} ${version.version} changed since it was listed: a version once listed stays as it ` +
                      "is; list a new one.");
      } else if (all || was === undefined) {
        fresh.push({ entry, version });
      }
    }
  }
  problems.push(...(await checkPackages(fresh, { fetch })));
  return problems;
}

// Downloads each version's every package and checks it as an install would: its size, its
// SHA-256, its signature if it has one, and its manifest, which must be the entry's id, version and
// publisher, and may run only a file it holds, or node.
async function checkPackages(versions, { fetch }) {
  const problems = [];
  const fetchBytes = async (url, most) => {
    const response = await fetch(url, { redirect: "follow" });
    if (!response.ok) throw new Error(`${url} answered ${response.status}.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > most) throw new Error(`${url} is larger than its entry says.`);
    return bytes;
  };
  const inflate = async (bytes, size) => new Uint8Array(inflateRawSync(bytes, { maxOutputLength: Math.max(size, 1) }));
  for (const { entry, version } of versions) {
    for (const [platform, zip] of Object.entries(version.packages)) {
      try {
        const { manifest } = await checkPackage({ entry, pick: { ...version, zip, platform }, catalogue: kHead.homepage,
                                                  fetchBytes, inflate, version: null });
        if (manifest.publisher !== entry.publisher) {
          throw new Error(`its manifest's publisher is ${JSON.stringify(manifest.publisher)}, not the entry's ` +
                          `${JSON.stringify(entry.publisher)}.`);
        }
      } catch (error) {
        problems.push(`${entry.id} ${version.version} (${platform}): ${error.message}`);
      }
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--check")) {
    const problems = await check(root, { all: process.argv.includes("--all") });
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log("Every entry reads as written, and every package checked is as its entry says.");
  } else {
    const { json, entries, problems } = build();
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    writeFileSync(join(root, "catalogue.json"), json);
    console.log(`wrote catalogue.json: ${entries.length} extensions`);
  }
}
