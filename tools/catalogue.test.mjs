// The catalogue's own checks, on a catalogue of its own: entries made into catalogue.json in their
// order, an entry a viewer would read otherwise refused, and packages downloaded and checked as an
// install would check them, once each.

import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { build, check } from "./catalogue.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// A zip that stores its files as they are, as GeometryView's examples are packed.
let crcTable;
function crc32(bytes) {
  crcTable ??= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; ++k) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { path, text, mode = 0o100644 } of files) {
    const name = Buffer.from(path);
    const data = Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const manifest = (id, version, more = {}) => JSON.stringify({
  schema: "geometryview.extension/1", id, name: "Glint", publisher: "Someone", version,
  description: "Checks a design.", engines: { geometryview: ">=0.12.0", api: [2] }, ...more });
const glint = zip([{ path: "geometryview-extension.json",
                     text: manifest("com.example.glint", "1.0.0", { outside: { "darwin-arm64": { command: "bin/glint", start: "asked" } } }) },
                   { path: "bin/glint", text: "#!/bin/sh\n", mode: 0o100755 }]);
const named = zip([{ path: "geometryview-extension.json",
                     text: manifest("com.example.named", "1.0.0", { outside: { any: { command: "glint" } } }) }]);

const other = zip([{ path: "geometryview-extension.json",
                     text: manifest("com.example.other", "1.0.0", { publisher: "Someone Else",
                                    outside: { "darwin-arm64": { command: "bin/glint", start: "asked" } } }) },
                   { path: "bin/glint", text: "#!/bin/sh\n", mode: 0o100755 }]);

// A publisher's key, and another's.
const keyPair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { key: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64"),
           sign: (bytes) => Buffer.from(sign(null, bytes, privateKey).toString("base64")) };
};
const mine = keyPair();
const theirs = keyPair();

const asked = [];
const files = { "/glint.zip": glint, "/named.zip": named, "/other.zip": other };
for (const [path, bytes] of Object.entries(files)) {
  files[`${path}.sig`] = mine.sign(bytes);
  files[`${path}.theirs.sig`] = theirs.sign(bytes);
}
const server = createServer((request, response) => {
  asked.push(request.url);
  const body = files[request.url];
  response.writeHead(body ? 200 : 404, { "content-length": body?.length ?? 0 });
  response.end(body);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const folders = [];
after(() => {
  server.close();
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const entry = (id, file, bytes, { name = "Glint", sha256 = createHash("sha256").update(bytes).digest("hex"), version = "1.0.0",
                                 publisher = "Someone", signer = mine } = {}) => ({
  id, name, publisher, description: "Checks a design.", keywords: ["lint"],
  versions: [{ version, engines: { geometryview: ">=0.12.0" }, permissions: { network: [] },
               packages: { "darwin-arm64": {
                 url: `${base}/${file}`, size: bytes.length, sha256,
                 ...(signer ? { signature: { url: `${base}/${file}${signer === mine ? "" : ".theirs"}.sig`, publisherKey: signer.key } } : {}),
               } } }],
});

// A catalogue repository of the entries given, beside this one's own.
function catalogue(entries, { listed = null } = {}) {
  const at = mkdtempSync(join(tmpdir(), "catalogue-"));
  folders.push(at);
  cpSync(join(root, "entries"), join(at, "entries"), { recursive: true });
  for (const e of entries) writeFileSync(join(at, "entries", `${e.id}.json`), JSON.stringify(e, null, 2));
  if (listed) writeFileSync(join(at, "catalogue.json"), listed);
  return at;
}

test("entries/ makes the catalogue: GeometryView's own first, everyone else's by name, as viewers read it", () => {
  const at = catalogue([entry("com.example.zeta", "glint.zip", glint, { name: "Zeta" }),
                        entry("com.example.alpha", "glint.zip", glint, { name: "Alpha" })]);
  const { json, entries, problems } = build(at);
  assert.deepEqual(problems, []);
  assert.deepEqual(entries.map((e) => e.id), ["com.aalok.geometryview.styles", "com.aalok.geometryview.simulation",
                                              "com.example.alpha", "com.example.zeta"]);
  const made = JSON.parse(json);
  assert.equal(made.schema, "geometryview.catalogue/1");
  assert.equal(made.name, "GeometryView");
});

test("this repository's catalogue.json is made from its entries", () => {
  const { json, problems } = build(root);
  assert.deepEqual(problems, []);
  assert.equal(readFileSync(join(root, "catalogue.json"), "utf8"), json, "run node tools/catalogue.mjs");
});

test("an entry a viewer would leave out, or read otherwise than written, isn't listed", () => {
  const at = catalogue([]);
  writeFileSync(join(at, "entries/com.example.bad.json"), JSON.stringify({ id: "com.example.bad", name: "Bad" }));
  writeFileSync(join(at, "entries/com.example.other.json"), JSON.stringify(entry("com.example.wrong", "glint.zip", glint)));
  writeFileSync(join(at, "entries/com.example.long.json"),
                JSON.stringify({ ...entry("com.example.long", "glint.zip", glint), description: "x".repeat(5000) }));
  // Read, but cut to 64 origins.
  const wide = entry("com.example.wide", "glint.zip", glint);
  wide.versions[0].permissions.network = Array.from({ length: 65 }, (_, i) => `https://h${i}.example.com`);
  writeFileSync(join(at, "entries/com.example.wide.json"), JSON.stringify(wide));
  mkdirSync(join(at, "entries/notes"), { recursive: true });
  const { entries, problems } = build(at);
  assert.deepEqual(entries.map((e) => e.id), ["com.aalok.geometryview.styles", "com.aalok.geometryview.simulation"]);
  const said = problems.join("\n");
  assert.match(said, /entries\/com\.example\.bad\.json: /);
  assert.match(said, /entries\/com\.example\.other\.json: its id is "com\.example\.wrong", not the file's name/);
  assert.match(said, /entries\/com\.example\.long\.json: .*description is needed: text of 512 characters at most/);
  assert.match(said, /entries\/com\.example\.wide\.json: versions\[0\]\.permissions\.network isn't read as written/);
  assert.match(said, /entries\/notes: an entry is a \.json file/);
});

test("each package new to the catalogue is downloaded and checked as an install would; one listed isn't again", async () => {
  const good = entry("com.example.glint", "glint.zip", glint);
  // New: downloaded and checked.
  asked.length = 0;
  assert.deepEqual(await check(catalogue([good])), []);
  assert.deepEqual(asked, ["/glint.zip", "/glint.zip.sig"]);
  // Listed already, as it is: not downloaded again, unless every package is asked for.
  const listed = build(catalogue([good])).json;
  asked.length = 0;
  assert.deepEqual(await check(catalogue([good], { listed })), []);
  assert.deepEqual(asked, []);
  assert.deepEqual(await check(catalogue([good], { listed }), { all: true }), []);
  assert.ok(asked.includes("/glint.zip"));

  // Not as its entry says, a program named alone, a package that's gone: each refused, saying why.
  const wrong = await check(catalogue([entry("com.example.glint", "glint.zip", glint, { sha256: "0".repeat(64) }),
                                       entry("com.example.named", "named.zip", named),
                                       entry("com.example.gone", "gone.zip", glint)]));
  assert.equal(wrong.length, 3, wrong.join("\n"));
  assert.match(wrong.join("\n"), /com\.example\.glint 1\.0\.0 \(darwin-arm64\): .*SHA-256 doesn't match/);
  assert.match(wrong.join("\n"), /com\.example\.named 1\.0\.0 \(darwin-arm64\): .*runs glint from the PATH/);
  assert.match(wrong.join("\n"), /com\.example\.gone 1\.0\.0 \(darwin-arm64\): .*answered 404/);

  // A version once listed doesn't change.
  const changed = { ...good, versions: [{ ...good.versions[0], engines: { geometryview: ">=0.13.0" } }] };
  assert.match((await check(catalogue([changed], { listed }))).join("\n"),
               /com\.example\.glint 1\.0\.0 changed since it was listed: .* list a new one/);
});

test("everyone else's entry is signed, by one key it keeps, under a name and an id that aren't GeometryView's own", async () => {
  const unsigned = entry("com.example.unsigned", "glint.zip", glint, { signer: null });
  const two = entry("com.example.two", "glint.zip", glint);
  two.versions.unshift({ ...entry("com.example.two", "glint.zip", glint, { version: "1.1.0", signer: theirs }).versions[0] });
  const posing = entry("com.example.posing", "glint.zip", glint, { publisher: "Geometry View" });
  const squatting = entry("com.aalok.geometryview.lint", "glint.zip", glint);
  const { entries, problems } = build(catalogue([unsigned, two, posing, squatting]));
  assert.deepEqual(entries.map((e) => e.id), ["com.aalok.geometryview.styles", "com.aalok.geometryview.simulation"]);
  const said = problems.join("\n");
  assert.match(said, /entries\/com\.example\.unsigned\.json: 1\.0\.0 \(darwin-arm64\) isn't signed/);
  assert.match(said, /entries\/com\.example\.two\.json: its packages are signed by 2 keys, not one/);
  assert.match(said, /entries\/com\.example\.posing\.json: the publisher GeometryView is GeometryView's own/);
  assert.match(said, /entries\/com\.aalok\.geometryview\.lint\.json: ids beginning com\.aalok\.geometryview\. are GeometryView's own/);

  // A new version signed by another key than the listed ones.
  const good = entry("com.example.glint", "glint.zip", glint);
  const listed = build(catalogue([good])).json;
  // Its earlier versions taken out, and a new one signed by another key.
  const rekeyed = entry("com.example.glint", "glint.zip", glint, { version: "1.1.0", signer: theirs });
  const keyed = await check(catalogue([rekeyed], { listed }));
  assert.ok(keyed.some((p) => /com\.example\.glint is signed by another key than its listed versions/.test(p)), keyed.join("\n"));

  // A manifest whose publisher isn't the entry's: viewers from 0.14 refuse it themselves, in their
  // own words, before this tool's own check is reached.
  const wrong = await check(catalogue([entry("com.example.other", "other.zip", other)]));
  assert.match(wrong.join("\n"), /com\.example\.other 1\.0\.0 \(darwin-arm64\): (its manifest's publisher is "Someone Else", not the entry's "Someone"|The package's publisher is Someone Else; its catalogue says Someone\.)/);
});
