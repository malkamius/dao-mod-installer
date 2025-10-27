## dazip-manager

A small Node.js script to install and uninstall Dragon Age: Origins `.dazip` mods (works for Proton/Steam setups where game Documents are placed in a Wine prefix). This repository contains `dazip-manager.js`, a tiny CLI to copy mod files into your Dragon Age Documents folder while preserving case sensitivity and to remove them later.

## Contents

- `dazip-manager.js` — main script (ES module)
- `package.json` — project metadata and dependencies

## Prerequisites

- Node.js (recommended LTS, e.g. 16+ or newer)
- npm (bundled with Node) to install dependencies

## Installation

1. Clone or copy this repository to your machine.
2. From the project root, install dependencies:

```pwsh
npm install
```

## Configuration
The script attempts to auto-detect your Dragon Age Documents folder (common Proton/Wine prefix and native Windows Documents locations). You can override the detected path using either:

- CLI option: `--game-path` (alias `-g`) — takes precedence.
- Environment variable: `DAZIP_GAME_DOCS_PATH` — used when no CLI arg is provided.

Examples:

Windows (explicit):

```pwsh
node dazip-manager.js -g "C:\Users\YourUser\Documents\BioWare\Dragon Age" C:\path\to\mod.dazip
```

Windows (OneDrive Documents):

```pwsh
node dazip-manager.js -g "C:\Users\YourUser\OneDrive\Documents\BioWare\Dragon Age" C:\path\to\mod.dazip
```

Proton/Steam Play (explicit):

```bash
node dazip-manager.js --game-path "$HOME/.steam/steam/steamapps/compatdata/47810/pfx/drive_c/users/steamuser/Documents/BioWare/Dragon Age" /path/to/mod.dazip
```

Or set the environment variable (example for PowerShell):

```pwsh
$env:DAZIP_GAME_DOCS_PATH = 'C:\Users\YourUser\Documents\BioWare\Dragon Age'
node dazip-manager.js C:\path\to\mod.dazip
```

## Usage

Run the script with Node and pass the path to a `.dazip` file. By default the script installs the mod. Use `-u` or `--uninstall` to remove the mod files.

Examples:

Install a mod:

```pwsh
node dazip-manager.js C:\path\to\my_mod.dazip
```

Or explicitly provide the documents path:

```pwsh
node dazip-manager.js -g "C:\Users\YourUser\Documents\BioWare\Dragon Age" C:\path\to\my_mod.dazip
```

Uninstall a mod (uses the same `.dazip` to determine what to remove):

```pwsh
node dazip-manager.js -u C:\path\to\my_mod.dazip
```

On Unix-like systems (macOS/Linux) you may make the script executable and run directly (optional):

```bash
chmod +x dazip-manager.js
./dazip-manager.js /path/to/my_mod.dazip
```

## What the script does

- Parses `manifest.xml` from the `.dazip` to display mod metadata (name/description).
- Locates the `Contents` folder inside the archive (case-insensitive) and copies files into your configured Dragon Age Documents folder, creating directories as needed and using case-aware matching for existing folders.
- On uninstall, it locates the installed files and removes them, then cleans up empty directories it created (but will not remove non-empty directories).

## Troubleshooting

- If you see an error that the Dragon Age documents path is not found, verify `GAME_DOCS_PATH` in `dazip-manager.js` and adjust it to your install/prefix.
- Ensure the `.dazip` actually contains a `manifest.xml` and a `Contents` folder. The script prints warnings if those are missing.
- Make a backup of your Documents folder before running mass removals if you are unsure — uninstall uses the archive as its source of truth; any files missing from your filesystem are skipped.

## Development / Tests

This is a small script; there are no automated tests included. You can run `node dazip-manager.js --help` to see usage via `yargs`.

## License

MIT (add LICENSE file if you want to stamp the repo with a license)
