# GeometryView's catalogue

The extensions every [GeometryView](https://github.com/atharvaaalok/geometryview) viewer lists: in
the browser, on the [hosted site](https://geometryview.github.io/), in the Mac app and on the
iPhone, each on its Extensions page. All of them are also shown at
**[geometryview.github.io/extensions](https://geometryview.github.io/extensions/)**. GeometryView's
own examples are marked as its own; everyone else's as listed by it, their files checked and their
code not reviewed.

Each extension is one file, `entries/<its id>.json`. `catalogue.json` is made from them, and is what
viewers read, at
`https://raw.githubusercontent.com/geometryview/catalogue/main/catalogue.json`.

## Listing your extension

1. **Publish your package** as a zip at an https address of your own, such as a GitHub release's
   asset, **and sign it**, with the signature beside it
   ([catalogues.md](https://github.com/atharvaaalok/geometryview/blob/main/Docs/api/catalogues.md)
   shows the three OpenSSL commands). Every version is signed with the same key: once someone has
   installed your extension, their viewer takes its updates only if they are signed with that key.
   Keep the key private, and publish its public half somewhere of your own as well. [Extending GeometryView](https://github.com/atharvaaalok/geometryview/blob/main/Docs/EXTENDING.md)
   says how to write one, and [packages.md](https://github.com/atharvaaalok/geometryview/blob/main/Docs/api/packages.md)
   what a package holds.
2. **Add `entries/<your id>.json`** in a pull request: one catalogue entry, as
   [catalogues.md](https://github.com/atharvaaalok/geometryview/blob/main/Docs/api/catalogues.md)
   describes it (below, an example). For each version, give its zip's URL, its size in bytes, and
   its SHA-256 (`shasum -a 256 your.zip`), and the signature's URL and your key. Only add your own
   file: `catalogue.json` is made after the merge.
3. **The checks run on your pull request.** Your entry is read as every viewer reads it, and each
   package new to the catalogue is downloaded and checked as an install would check it: its size,
   SHA-256 and signature, and its manifest, which must have your entry's id, version and publisher.
   A program must be a file in your package, or `node`, never a name looked up on someone's `PATH`.
   The publisher GeometryView, and ids beginning `com.aalok.geometryview.`, are GeometryView's own.
4. **Someone at GeometryView looks at it** and merges it. Within a few minutes, `catalogue.json`
   lists it, and viewers show it the next time they read the catalogue (every 10 minutes, or
   when the Extensions page's Catalogues tab opens).

**A new version** goes first in your entry's `versions`, signed with the same key. A version once
listed never changes: to fix one, list a new version. A new key takes a new id.

**Before anyone installs it,** the viewer's install sheet shows them who published it, the key it
is signed with, what it runs, and what it can reach. A listing says the package is what its entry
says and was looked at. Its files are checked; its code is not reviewed, and a program can do what
its publisher makes it do. The person still decides.

**An entry may be taken out** if its package stops downloading, stops matching its entry, or
misbehaves, or if its publisher asks. Copies already installed stay installed.

## An entry

```json
{
  "id": "com.example.check",
  "name": "Check",
  "publisher": "Example",
  "description": "Checks a design and marks what it finds.",
  "keywords": ["lint", "check"],
  "homepage": "https://github.com/example/check",
  "versions": [
    {
      "version": "1.0.0",
      "engines": { "geometryview": ">=0.12.0" },
      "permissions": { "network": [] },
      "packages": {
        "any": {
          "url": "https://github.com/example/check/releases/download/v1.0.0/check-1.0.0.zip",
          "size": 48213,
          "sha256": "9f2c…",
          "signature": {
            "url": "https://github.com/example/check/releases/download/v1.0.0/check-1.0.0.zip.sig",
            "publisherKey": "q1Xc…"
          }
        }
      }
    }
  ]
}
```

`packages` has `any` for a package that runs everywhere, or one zip for each platform:
`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`, `win32-x64`.

## Checking your entry yourself

```sh
npm install
node tools/catalogue.mjs --check     # your entry, and your package, as the pull request checks them
npm test
```

## How it works

- **The checks are GeometryView's own,** from its npm package, as its viewers run them.
- **On every merge,** `tools/catalogue.mjs` makes `catalogue.json` from `entries/`, GeometryView's
  examples first and everyone else's by name, and commits it.
- **Every Monday,** every package listed is downloaded and checked again.
- **GeometryView's own examples** are packed in its repository by `node Tools/catalogue.mjs`, which
  writes their entries here.
- **Viewers before 0.13.1** read the catalogue from GeometryView's repository, where a copy of
  `catalogue.json` is kept in step.
