# Offline install: the engine and the model in one folder

This page is for a computer with no internet, or one where a large download is not wanted. The engine package and the
model files travel in one folder, made on a computer that has them, and are installed from that folder here. Nothing is
downloaded on this computer.

The folder is called a **bundle**. It is made with `packaging/offline_bundle.py` from a source checkout. Installing it is
a copy of the engine package into the components folder, or that same script when the checkout is there. Whoever makes it
needs two things:

- the engine package for the target computer's graphics card: the folder `packaging/package_engine.py` writes, or one an
  engine update already installed (in `<components>/engine/`);
- the model's GGUF files, exactly the files of a supported set.

A bundle holds **one engine package and one model**. Two computers with different graphics cards need two bundles; a
second model is a second bundle (or the same folder with `model/<name>` copied in by hand, then `build` run again).

## What the folder holds

    <bundle>/
        nostroma-offline-bundle.json      the bundle manifest: every file's SHA-256 and size, and one digest
        README.txt                        what to do with the folder, printed for the person who gets it
        verify_bundle.py                  a copy of packaging/verify_bundle.py: the check below, Python only
        engine/<package>/                 the engine package as it was built
            engine-component.json        its own manifest (packaging/ENGINE-COMPONENT.md)
        engine/<package>.tar.gz          only with --archive: the same package as the release asset
        model/<name>/*.gguf              the model shards, and the picture reader or MTP file when the set has them

The engine package inside is the thing Control (the app's and the Terminal's runtime) reads and starts. The bundle
manifest adds nothing to it: it exists so that a bundle cut short by a copy or a USB stick is caught before anything is
installed.

## Making a bundle

On a computer that has the package and the model:

```sh
python packaging/offline_bundle.py build \
    --engine "/path/to/components/engine/0.1.62-windows-x86_64-cuda13" \
    --model "/path/to/models/Qwen3.8-Flash-Next-IQ3_S" \
    --out "/path/to/nostroma-offline-0.1.62-cuda13"
```

- `--engine` is checked first. A package whose files do not match its own `engine-component.json` is refused with the
  file named: a bundle never carries a package a start would refuse.
- `--model` is a folder of the model's files, or one `.gguf`. Every regular file in it is copied, so the set arrives as
  the model needs it. `--model-mode link` hard-links instead of copying, when both are on the same disk.
- `--name` renames the model's folder inside the bundle (default: the source folder's name).
- `--archive tar.gz` (or `zip`) also writes the package as the release asset, named
  `nostroma-engine-<version>-<platform>-<backend>.tar.gz`. That file is what the app's **I already have the file…**
  button takes, and that button accepts only a package signed with the release key. The folder copy does not need a
  signature.

The command prints the engine, the model's file count and size, and the bundle's digest. Write that digest down beside
the folder if it travels: both checks report it when the manifest changed.

## Checking a bundle where it is used

The bundle carries its own check, copied byte for byte from `packaging/verify_bundle.py`. It needs Python 3.8 or newer and
nothing else — no checkout, no Nostroma files:

```sh
python "/path/to/nostroma-offline-0.1.62-cuda13/verify_bundle.py"
```

It recomputes the manifest's digest (a changed manifest is refused, even when its files are intact) and hashes every
file the manifest lists, comparing size and SHA-256. A missing file, an extra file, a symbolic link or a file that
changed on the way is named and refused. It ends with `bundle verified: engine … model …`.

On a computer that has a Nostroma checkout, `packaging/offline_bundle.py verify` does all of that and then reads the
engine package the way a start does (`nostroma_control.engine_component`):

```sh
python packaging/offline_bundle.py verify "/path/to/nostroma-offline-0.1.62-cuda13"
```

That adds the package's own `engine-component.json` to the check: the manifest parses, every file it lists is present
with its size and hash, the package holds nothing its manifest does not list, and the entrypoint is executable. It
prints `bundle verified` and the package it found.

Without Python on the target computer neither check can run. That does not make the copy unsafe, and it is not a reason
to leave the engine out: Nostroma checks the engine package again at **every start** — every file's size and SHA-256 against
its `engine-component.json`, and an `EngineIntegrityError` with nothing started when one differs. The bundle check only
catches a copy that was cut short earlier, before that folder goes into the components folder.

Run a check on the computer that will use the bundle, before the install.

The bundle manifest is a **corruption check, not a signature**: anyone who can rewrite the files can rewrite the
manifest and its digest. What makes an engine package trustworthy is the `signature` member of its own
`engine-component.json`, which the app's **I already have the file…** path and `nostroma update` require
([UPDATES.md](../packaging/UPDATES.md)). Copying the package folder into place, below, is the path for an unsigned package
someone built themselves: Control checks its files at every start, so a changed one is refused then.

## Installing it

1. Check the folder (above). Nothing is changed by either check.
2. Put the engine in place. The package is a folder: copy it whole, with every file inside it, into the component
   folder, where it lands as `<components>/engine/<package>/`:

   - Windows: `%LOCALAPPDATA%\Nostroma\components\engine\`
   - Linux: `$XDG_DATA_HOME/nostroma/components/engine/`, normally `~/.local/share/nostroma/components/engine/`
   - a moved components folder: whatever `NOSTROMA_COMPONENTS_DIR` names

   Remove an older folder of the same name first: a package folder is immutable (a new build is a new folder).

   On a computer with the checkout, the same step also checks the copy it makes:

   ```sh
   python packaging/offline_bundle.py install "/path/to/nostroma-offline-0.1.62-cuda13"
   ```

   It prints the components folder and the model's path. A second run with the same bundle changes nothing; a different
   package with the same folder name is refused. An engine of a model shape goes to `<components>/shapes/<shape>/engine/`
   by itself.

3. Point Nostroma at the model. The model is not copied, so the files stay in the bundle:

   - **The app:** Models → **Use a local GGUF…**, then choose `<bundle>/model/<name>`. Nostroma checks the files,
     prepares the model and loads it; nothing is copied.
   - **The Terminal:** `nostroma launch --model-path "<bundle>/model/<name>"`.
   - **Docker:** `-e MODEL_PATH=/models -v "<bundle>/model/<name>":/models:ro` ([DOCKER.md](DOCKER.md#files-you-already-have)).

When the app starts on a computer with no engine, that same card offers this path too: a **No internet on this
computer?** line (under the sheet) with these three steps — run the bundle's `verify_bundle.py`, copy `engine/<package>`
into the components folder, and pick the bundle's `model/<name>` in Models. It only reads; nothing there downloads or
starts a job, and the Download and **I already have the file…** buttons stay where they are.

The new engine is used at the next start of the app or the Terminal. With several engines installed, Settings → Engine
(or `nostroma components use`) picks one.

## Where the pieces go

| Item | Default location |
| --- | --- |
| Engine package | `%LOCALAPPDATA%\Nostroma\components\engine\<package>` (Windows) |
| Engine package | `$XDG_DATA_HOME/nostroma/components/engine/<package>`, normally `~/.local/share/nostroma/components` (Linux) |
| Both, moved | `NOSTROMA_COMPONENTS_DIR` names the components folder; the app, the Terminal and `offline_bundle.py install --components` all read it |
| Model | Wherever the bundle is; the app or `--model-path` is pointed at it |

If the app was installed into a folder the person chose, the components folder can be moved with
`NOSTROMA_COMPONENTS_DIR` and the app follows it ([INSTALL.md](INSTALL.md#where-things-are-stored)).

## What a bundle does not do

- It does not install a graphics driver. The package's `min_driver` and `archs` say what the card needs, and a start
  refuses a package that does not fit this PC, naming the reason.
- It does not download anything, not even part of the model: the model files must be the set's own files, and the app
  says so by name if one is missing or is another version.
- It does not replace `nostroma update`. An installed bundle is an ordinary installed engine: a later update replaces it
  in the usual way, and the model files stay where they are.
- It does not make a model run on a card the engine was not built for. `build` and `verify` describe the package
  (`platform`, `backend`, `archs`, `min_driver`); the fit is checked by Control when the engine starts.

The tool's own tests are `tests/terminal/test_offline_bundle.py`
(`python -m pytest tests/terminal/test_offline_bundle.py`).
