# Circuit simulator — an Estampes module

電路模擬器：給 [Estampes](https://github.com/Curium-3391/Estampes) 用的第三方 MOD，在對話裡的面板中執行 [CircuitJS1](https://github.com/pfalstad/circuitjs1)。

A third-party [Estampes](https://github.com/Curium-3391/Estampes) module that keeps circuits as module data and shows them in an unmodified build of [CircuitJS1](https://github.com/pfalstad/circuitjs1) inside a sandboxed panel. The person draws, edits and runs the circuit in the panel; the assistant reads the circuit and the last simulator report, and can create or change circuits.

> **Status: pre-release.** The module is going through MVP qualification on [Curium-3391/Estampes#220](https://github.com/Curium-3391/Estampes/issues/220), and the module UI API of Estampes is not final.

| | |
| --- | --- |
| Module id | `io.github.raymond017055.circuit` |
| Version | 0.1.6 |
| Schema | `estampes.module/2`, one `sandboxed-web` view |
| Permissions | `module.storage.write`, `ui.sandboxed-frame` |
| Network | none (the frame loads nothing from a URL) |
| Works with | Estampes `>=0.20.1 <1.0.0` |

## How it works

- A model `circuit` stores `title`, the circuit `text` (CircuitJS1 XML or the older text format, up to 20,000 characters) and a small `report` from the simulator (running, time, labelled node voltages, and what the simulator says is wrong, if anything).
- Capabilities: `create_circuit`, `save_circuit` (store a new version) and a view `view-circuit-panel`.
- `ui-src/glue.js` connects CircuitJS1 to the Estampes view channel (`estampes.ui/1`). It loads the stored circuit into the simulator, stores the person's edits, and refreshes the report about every 30 s while running.
- `ui-src/offline.js` answers what CircuitJS1 asks for at startup and cannot get in a panel without network: its translated texts (the panel is in English), its list of examples and its side panel and About frames. Nothing is sent, and the sandbox is unchanged. "Import From Dropbox" and "Export As Link" are hidden because they cannot work there.
- An empty `nodes` list in the report means there are no labelled nodes, the circuit was edited and not simulated since, or the simulator stopped on an error. It never carries voltages of an older circuit.
- `report.problem` is there only when CircuitJS1 shows a problem, for example `max current exceeded` or `2 bad connections`. CircuitJS1 has no call for it, so `glue.js` reads the text it draws on its canvas; if that text changes in a later version, a stop on an error is still reported, without the reason.

## Install

No build needed. Your Estampes must be running.

1. Download these two files from the [0.1.6 release](https://github.com/Raymond017055/estampes-circuit/releases/tag/v0.1.6):
   - `io.github.raymond017055.circuit-0.1.6.estpkg.json` (the module)
   - `raymond017055.public.pem` (the key to check it with)
2. Open a terminal in the folder with the two files and run the commands below.
3. Open the Estampes Store and install the circuit simulator. The Store shows an `approve` command; run it, then press Confirm. Enable the module the same way.
4. Ask the assistant to create a circuit and open the panel `view-circuit-panel`.

### Docker (Windows, macOS, Linux)

The same commands work in PowerShell and in a macOS or Linux terminal:

```sh
docker cp io.github.raymond017055.circuit-0.1.6.estpkg.json estampes:/data/modules/inbox/
docker cp raymond017055.public.pem estampes:/data/
docker exec estampes node scripts/estampes-module.js trust raymond017055 /data/raymond017055.public.pem Raymond017055 io.github.raymond017055
```

`estampes` is the container name that Estampes' `compose.yaml` sets. If yours is different, `docker ps` shows it. To check the result, run `docker exec estampes node scripts/estampes-module.js inbox`; it should say `ok   io.github.raymond017055.circuit 0.1.6 signed by Raymond017055`.

### Without Docker (Linux, WSL)

In the Estampes folder, with the two files in it and `ESTAMPES_STORAGE_DIR` set to the server's storage folder:

```sh
node scripts/estampes-module.js trust raymond017055 raymond017055.public.pem Raymond017055 io.github.raymond017055
node scripts/estampes-module.js copy io.github.raymond017055.circuit-0.1.6.estpkg.json
```

**Checked (2026-12-16):** in new containers of the official images `0.20.1` and `edge` (85bd075), and on a new server without Docker: install, enable, create and read a circuit, and open the panel. The Docker runs were on Linux (WSL2), not yet from Windows PowerShell or on a Mac. The Store steps were done with the same calls the Store makes, not by pressing its buttons.

On Estampes 0.20.1 the toolbar icons of the panel are blank. That is fixed after 0.20.1, so use `edge` or a newer release.

## Build from source

Only needed to change the module or to check the package.

The CircuitJS1 code is not in this repository. Build it from its own source at the commit the tests used, then copy it in with `build.mjs`. You need git and Node.js 22.

```sh
git clone https://github.com/Raymond017055/estampes-circuit.git
git clone https://github.com/pfalstad/circuitjs1.git
cd circuitjs1 && git checkout 8ac55f22a03606579b822b3dccd4dc10de1ddc5b
cd ts && npm install && npm run build     # makes ts/dist
cd ../..
node estampes-circuit/build.mjs circuitjs1/ts/dist build/circuit
cp estampes-circuit/module.json build/circuit/
```

`build/circuit` then has `module.json` and `ui/index.html`, one page of about 1.2 MB with the scripts and styles inside it, under the 1,500,000-byte limit. It is one file because Estampes fetches the files of a view one part at a time. The CircuitJS1 script is copied unchanged; in its CSS the icon font and the menu image are put inline as `data:` URLs.

### Sign your own build

Only if you changed the module. Run this in the same folder, with an Estampes checkout next to it (`git clone`, then `npm ci` inside it).

```sh
E=Estampes/scripts/estampes-module.js
export ESTAMPES_STORAGE_DIR=/path/to/your/estampes/storage
node $E keygen mykey keys                 # keys/mykey.private.pem: keep it private, never commit it
node $E pack build/circuit/module.json --out circuit.estpkg.json --key keys/mykey.private.pem --key-id mykey \
  --file ui/index.html=build/circuit/ui/index.html
node $E trust mykey keys/mykey.public.pem "My local build" io.github.raymond017055
node $E copy circuit.estpkg.json          # into the server's inbox
node $E inbox                             # should list: ok io.github.raymond017055.circuit 0.1.6 signed by My local build
```

**Checked from a clean start (2026-12-15, version 0.1.5, which had four `ui/` files):** in a new empty folder, with Node 22 and a fresh clone of Estampes `d23a798`, the build commands gave files byte-for-byte equal to the tested 0.1.5; the install commands put it in the inbox, install and enable passed, and `create_circuit` and `models.get` worked. The Store steps were done with the same calls the Store makes, not by pressing its buttons, and the panel was not opened in that run (it was checked on the five hosts below).

## Tests

- `node glue-guard-test.mjs` — 22 unit cases for `glue.js` with a fake channel and a fake simulator (no Estampes, no browser).
- `node offline-test.mjs` — 7 unit cases for `offline.js`.
- `tools/composite-test.js` — load it in a page with the real simulator (`tools/glue-real-sim.mjs`) and run `await compositeTest()`. A unijunction oscillator must give a period of about 0.72 ms; without its internal VCCS it does not oscillate. CircuitJS1 logs `failed to create VCCSElm in CompositeElm` once at startup for a sample it throws away; that is harmless, and the panel says so instead.
- `node scripts/estampes-module.js test <path>/module.json` — the Estampes author tool; the 3 examples pass.
- `tools/glue-real-sim.mjs` — serves a build as a plain page with a fake channel, to try the real simulator by hand. Test only.
- `tools/local-host.mjs`, `tools/live-host.mjs` — start a real Estampes server with the module installed and signed with a throwaway local key, for a local page or a real chat host behind a tunnel. Copy them into an Estampes checkout and run them from there (they use its `node_modules`). Test only. `live-host.mjs` requires an access key and never prints it.
- `examples/` — circuits used in the tests (an RC step: 10 kΩ, 100 µF, 5 V; a voltage divider). The RC step uses a 0.1 ms time step: with the CircuitJS1 default of 5 µs, a circuit that takes about a second to settle runs at a few percent of real time in the panel, and the current dots move in jumps.

## Tested

Module 0.1.5 on Estampes `d23a798`, RC circuit above (2026-12-12):

| Host | Result |
|---|---|
| Claude web | pass |
| Claude desktop (Windows) | pass; the panel appeared only after a full restart of the app |
| Claude iOS | pass |
| ChatGPT web | pass |
| ChatGPT iOS | pass |
| Android, Mac, Firefox | not tested |

On every host the voltages stayed within 0.0001 V of 5·(1 − e^(−t/RC)) at the reported time, and an edit made while stopped stored no voltages. Details are on [#220](https://github.com/Curium-3391/Estampes/issues/220).

Version 0.1.6 was not run through this full test on these hosts. On ChatGPT web it loaded and sent reports, with an experimental Estampes build. In an unchanged local Estampes: no blocked requests on open and reload, icons shown, and an RC edit kept after a reload.

## Known limitations

- Opening the panel takes about 25 calls to the server, one after another, so it depends on the connection. Estampes allows 120 requests a minute by default; several reloads within a minute can exceed that and fail with "Too many requests".
- After the panel is reloaded, the simulated time starts again at 0, but a capacitor keeps its stored voltage. `report.time` is the time since the circuit was last loaded or reset.
- A display option changed while the simulation runs is stored with the next report (about 30 s) or at Stop.
- Circuits over 20,000 characters are not stored; the panel shows a note.

## License

[GPL-2.0](LICENSE), because the module is meant to be packaged with CircuitJS1 (GPL-2.0, © Paul Falstad and contributors). Estampes itself is MPL-2.0 and does not include CircuitJS1; this module is distributed separately.
