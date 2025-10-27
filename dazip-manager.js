#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import path from 'path';
import os from 'os';
import fs from 'fs-extra';
import AdmZip from 'adm-zip';
import { xml2js } from 'xml-js';
import chalk from 'chalk';

// --- CONFIGURATION ---
// The script will try multiple candidate locations for the Dragon Age
// Documents folder (Proton/Wine prefix, native Windows Documents, etc.).
// path.join handles path separators for us so we build each candidate
// using path.join rather than writing separators manually.
let GAME_DOCS_PATH = null; // resolved at startup by resolveGameDocsPath()
// --- END CONFIGURATION ---

/**
 * Try a list of candidate locations and return the first one that exists.
 * Also attempts a case-insensitive match of the final path segment when the
 * direct path doesn't exist (useful on case-insensitive Windows filesystems
 * or when folder casing differs).
 * @returns {Promise<string|null>} Resolved path or null if none found.
 */
async function resolveGameDocsPath() {
  const candidates = [
    // Proton/Wine prefix (commonly used on Linux with Steam Play)
    path.join(
      os.homedir(),
      '.steam/steam/steamapps/compatdata/47810/pfx/drive_c/users/steamuser/Documents/BioWare/Dragon Age'
    ),
    // Native Windows Documents folder
    path.join(os.homedir(), 'Documents', 'BioWare', 'Dragon Age'),
    path.join(os.homedir(), 'OneDrive', 'Documents', 'BioWare', 'Dragon Age'),
    // Older Windows might use 'My Documents' (rare but harmless to check)
    path.join(os.homedir(), 'My Documents', 'BioWare', 'Dragon Age'),
  ];

  for (const candidate of candidates) {
    try {
      if (await fs.pathExists(candidate)) {
        return candidate;
      }

      // If exact path doesn't exist, try a case-insensitive lookup for the
      // last segment. This helps when the parent directory exists but the
      // child folder uses different casing.
      const parent = path.dirname(candidate);
      const base = path.basename(candidate);
      const found = await findCaseInsensitive(parent, base);
      if (found) {
        return path.join(parent, found);
      }
    } catch (err) {
      // Ignore and try the next candidate
    }
  }

  return null;
}

// Helper function to find a file/folder case-insensitively
/**
 * @param {string} directoryPath The directory to search in
 * @param {string} targetName The name to look for (case-insensitive)
 * @returns {string | null} The actual, correctly-cased name, or null if not found.
 */
async function findCaseInsensitive(directoryPath, targetName) {
  try {
    const entries = await fs.readdir(directoryPath);
    const lowerTarget = targetName.toLowerCase();
    for (const entry of entries) {
      if (entry.toLowerCase() === lowerTarget) {
        return entry;
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error(chalk.red(`Error reading directory ${directoryPath}:`), err);
    }
    // Dir doesn't exist or other error, fine to return null
  }
  return null;
}

// Helper function to find a zip entry case-insensitively
/**
 * @param {AdmZip} zip
 * @param {string} targetName
 * @returns {AdmZip.IZipEntry | null}
 */
function findZipEntryCaseInsensitive(zip, targetName) {
  const lowerTarget = targetName.toLowerCase();
  return (
    zip.getEntries().find((entry) => entry.entryName.toLowerCase() === lowerTarget) ||
    null
  );
}

/**
 * Parses the manifest.xml and displays mod info
 * @param {AdmZip} zip
 * @returns {string} The mod name, or "Unknown Mod"
 */
function displayModInfo(zip) {
  const manifestEntry = findZipEntryCaseInsensitive(zip, 'manifest.xml');
  if (!manifestEntry) {
    console.log(chalk.yellow('Warning: manifest.xml not found in zip.'));
    return 'Unknown Mod';
  }

  try {
    const xmlData = manifestEntry.getData().toString('utf8');
    const manifest = xml2js(xmlData, { compact: true });
    
    const modName = manifest?.Manifest?.AddInsList?.AddInItem?._attributes?.Name || 'Unknown Mod';
    const description = manifest?.Manifest?.AddInsList?.AddInItem?.Description["en-us"]?._cdata || "No description found."; //manifest.DAZipManifest?.Description?._text;
    
    console.log(chalk.cyan('---------------------------------'));
    console.log(chalk.cyan.bold(`Mod Name: ${modName}`));
    if (description) {
      console.log(chalk.cyan(`Description: ${description}`));
    }
    console.log(chalk.cyan('---------------------------------'));
    return modName;

  } catch (err) {
    console.error(chalk.red('Error parsing manifest.xml:'), err);
    return 'Unknown Mod';
  }
}

/**
 * Installs the mod
 * @param {string} zipPath
 */
async function installMod(zipPath) {
  console.log(chalk.blue(`Installing mod from: ${zipPath}`));
  
  let zip;
  try {
    zip = new AdmZip(zipPath);
  } catch (err) {
    console.error(chalk.red(`Failed to open zip file: ${zipPath}`), err);
    return;
  }

  const modName = displayModInfo(zip);
  
  // 1. Find the 'Content' folder (case-insensitive) in the zip
  const contentZipEntry = zip.getEntries().find(entry => 
    (entry.isDirectory && entry.entryName.toLowerCase().endsWith('contents/')) 
    || entry.entryName.toLowerCase().startsWith('contents/')
  );

  if (!contentZipEntry) {
    console.error(chalk.red('Error: Could not find a "Content" folder in the zip file.'));
    return;
  }

  const contentFolderNameInZip = contentZipEntry.entryName.toLowerCase().startsWith("contents/")? contentZipEntry.entryName.substring(0, "contents".length) : contentZipEntry.entryName.substring(contentZipEntry.entryName.length - "contents/".length, "contents".length);
  console.log(chalk.gray(`Found content folder in zip: ${contentFolderNameInZip}`));

  // 2. Get all files/folders under the 'Content' folder
  const contentEntries = zip.getEntries().filter(entry => 
    entry.entryName.toLowerCase().startsWith(contentFolderNameInZip.toLowerCase()) &&
    entry.entryName.toLowerCase() !== contentFolderNameInZip.toLowerCase()
  );

  if (contentEntries.length === 0) {
    console.warn(chalk.yellow('Warning: The "Content" folder in the zip is empty. Nothing to install.'));
    return;
  }

  console.log(chalk.blue(`Found ${contentEntries.length} files/folders to install...`));

  // 3. Perform the case-aware copy
  for (const entry of contentEntries) {
    // Get the path relative to the 'Content' folder
    // e.g., "contents/Module/MyMod/" -> "Module/MyMod/"
    const relativePath = entry.entryName.substring(contentFolderNameInZip.length);
    const pathParts = relativePath.split('/').filter(p => p.length > 0);

    let currentDestPath = GAME_DOCS_PATH;

    // Traverse the path, finding the correct case for each part
    for (let i = 0; i < pathParts.length; i++) {
      const part = pathParts[i];
      
      // Check if a directory with this name (case-insensitive) already exists
      const existingEntry = await findCaseInsensitive(currentDestPath, part);
      const actualEntryName = existingEntry || part;
      currentDestPath = path.join(currentDestPath, actualEntryName);

      // If it's a directory entry from the zip, ensure it exists on disk
      if (entry.isDirectory || i < pathParts.length - 1) {
        await fs.ensureDir(currentDestPath);
      }
    }

    // If it's a file, extract it
    if (!entry.isDirectory) {
      try {
        // We use the final, case-corrected path (currentDestPath)
        const fileData = entry.getData();
        let update = false;
        if(await fs.exists(currentDestPath))
        {
          update = true;
        }
        await fs.writeFile(currentDestPath, fileData);
        if(update)
        {
          console.log(chalk.yellowBright(`  -> Replaced: ${relativePath}`));
        }
        else
        {
          console.log(chalk.green(`  -> Installed: ${relativePath}`));
        }
      } catch (err) {
        console.error(chalk.red(`  -> Failed to write file: ${relativePath}`), err);
      }
    }
  }

  console.log(chalk.green.bold(`\nSuccessfully installed "${modName}"!`));
}

/**
 * Uninstalls the mod
 * @param {string} zipPath
 */
async function uninstallMod(zipPath) {
  console.log(chalk.yellow(`Uninstalling mod from: ${zipPath}`));
  
  let zip;
  try {
    zip = new AdmZip(zipPath);
  } catch (err) {
    console.error(chalk.red(`Failed to open zip file: ${zipPath}`), err);
    return;
  }

  const modName = displayModInfo(zip);
  
  // 1. Find the 'Content' folder (case-insensitive) in the zip
  const contentZipEntry = zip.getEntries().find(entry => 
    (entry.isDirectory && entry.entryName.toLowerCase().endsWith('contents/')) 
    || entry.entryName.toLowerCase().startsWith('contents/')
  );

  if (!contentZipEntry) {
    console.error(chalk.red('Error: Could not find a "Content" folder in the zip file.'));
    return;
  }

  const contentFolderNameInZip = contentZipEntry.entryName.toLowerCase().startsWith("contents/")? contentZipEntry.entryName.substring(0, "contents".length) : contentZipEntry.entryName.substring(contentZipEntry.entryName.length - "contents/".length, "contents".length);
  console.log(chalk.gray(`Found contents folder in zip: ${contentFolderNameInZip}`));

  // 2. Get all files/folders under the 'Content' folder
  const contentEntries = zip.getEntries().filter(entry => 
    entry.entryName.toLowerCase().startsWith(contentFolderNameInZip.toLowerCase()) &&
    entry.entryName.toLowerCase() !== contentFolderNameInZip.toLowerCase() &&
    !entry.isDirectory // We only care about the files for uninstallation
  );

  if (contentEntries.length === 0) {
    console.warn(chalk.yellow('Warning: The "Content" folder in the zip is empty or contains no files. Nothing to uninstall.'));
    return;
  }

  console.log(chalk.yellow('Locating files for removal...'));
  
  const filesToDelete = [];
  const directoriesToClean = new Set();
  const normalizedGameDocsPath = path.normalize(GAME_DOCS_PATH);

  // 3. Find the exact, case-correct path for each file on disk
  for (const entry of contentEntries) {
    const relativePath = entry.entryName.substring(contentFolderNameInZip.length);
    const pathParts = relativePath.split('/').filter(p => p.length > 0);
    
    let currentDestPath = GAME_DOCS_PATH;
    let fileFound = true;

    for (const part of pathParts) {
      const existingEntry = await findCaseInsensitive(currentDestPath, part);
      if (!existingEntry) {
        console.log(chalk.gray(`  -> Not found (already uninstalled?): ${relativePath}`));
        fileFound = false;
        break; // Stop searching for this file
      }
      currentDestPath = path.join(currentDestPath, existingEntry);
    }

    if (fileFound) {
      console.log(chalk.green(`  -> Found: ${currentDestPath}`));
      filesToDelete.push(currentDestPath);
      // Add the file's parent directory to the cleanup list
      const parentDir = path.dirname(currentDestPath);
      if (path.normalize(parentDir) !== normalizedGameDocsPath) {
        directoriesToClean.add(parentDir);
      }
    }
  }

  // 4. Delete all found files
  if (filesToDelete.length > 0) {
    console.log(chalk.yellow('\nRemoving files...'));
    for (const filePath of filesToDelete) {
      try {
        await fs.remove(filePath);
        console.log(chalk.greenBright(`  -> Removed: ${filePath}`));
      } catch (err) {
        console.error(chalk.red(`  -> Failed to remove: ${filePath}`), err);
      }
    }
  } else {
    console.log(chalk.yellow('\nNo matching files found to remove.'));
    return;
  }
  
  // 5. Clean up empty directories
  console.log(chalk.yellow('\nCleaning up empty directories...'));
  // Convert Set to Array and sort by directory depth (shallow -> deep).
  // We want the deepest directories to be popped first so empty child
  // directories are removed before their parents. Normalize paths and
  // count path segments using `path.sep` to determine depth. We also
  // track visited directories using normalized paths to avoid dupes.
  const normalizedDirs = [...directoriesToClean].map((d) => path.normalize(d));
  const dirQueue = Array.from(new Set(normalizedDirs)).sort((a, b) => {
    const depthA = a.split(path.sep).filter(Boolean).length;
    const depthB = b.split(path.sep).filter(Boolean).length;
    // Ascending order: shallow -> deep, so the deepest ends up last
    // and will be popped first from the array (LIFO with .pop()).
    return depthA - depthB;
  });
  const visitedDirs = new Set();

  while (dirQueue.length > 0) {
    const dir = dirQueue.pop();

    if (!dir) continue;

    const dirNorm = path.normalize(dir);
    if (visitedDirs.has(dirNorm) || dirNorm === normalizedGameDocsPath) {
      continue;
    }
    visitedDirs.add(dirNorm);

    try {
      const entries = await fs.readdir(dir);
      if (entries.length === 0) {
        await fs.rmdir(dirNorm);
        console.log(chalk.greenBright(`  -> Cleaned: ${dirNorm}`));

        // Add parent directory to the queue to be checked later.
        // Use unshift so the parent is processed after other remaining
        // (deeper) entries already in the queue. Normalize the parent
        // and avoid re-adding the game docs root.
        const parentDir = path.dirname(dirNorm);
        const parentNorm = path.normalize(parentDir);
        if (parentNorm !== normalizedGameDocsPath && !visitedDirs.has(parentNorm)) {
          dirQueue.unshift(parentNorm);
        }
      } else {
        console.log(chalk.gray(`  -> Not empty, skipping: ${dir}`));
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        // Directory was already removed (likely by a child's cleanup)
        console.log(chalk.gray(`  -> Already cleaned: ${dir}`));
      } else {
        console.error(chalk.red(`  -> Error cleaning directory ${dir}:`), err.message);
      }
    }
  }
  
  console.log(chalk.green.bold(`\nSuccessfully uninstalled "${modName}"!`));
}

// --- Main Execution ---
async function main() {
  // Parse CLI args early so the user can override the detected Documents path.
  const argv = yargs(hideBin(process.argv))
    .usage('Usage: $0 <file.dazip> [options]')
    .demandCommand(1, 'You must provide the path to a .dazip file.')
    .option('u', {
      alias: 'uninstall',
      describe: 'Uninstall the specified mod',
      type: 'boolean',
      default: false,
    })
    .option('g', {
      alias: 'game-path',
      describe: 'Override the Dragon Age Documents path (takes precedence over auto-detection).',
      type: 'string',
    })
    .help('h')
    .alias('h', 'help')
    .argv;

  // Respect CLI override first, then environment variable, then auto-detect.
  const cliOverride = argv.g || argv['game-path'] || argv.gamePath || null;
  const envOverride = process.env.DAZIP_GAME_DOCS_PATH || null;

  if (cliOverride || envOverride) {
    const candidate = cliOverride || envOverride;
    let resolvedCandidate = candidate;

    try {
      if (!await fs.pathExists(resolvedCandidate)) {
        // Try a case-insensitive match for the final segment
        const parent = path.dirname(resolvedCandidate);
        const base = path.basename(resolvedCandidate);
        const found = await findCaseInsensitive(parent, base);
        if (found) {
          resolvedCandidate = path.join(parent, found);
        }
      }
    } catch (err) {
      // ignore and let existence check below handle it
    }

    if (await fs.pathExists(resolvedCandidate)) {
      GAME_DOCS_PATH = resolvedCandidate;
      console.log(chalk.gray(`Using Dragon Age documents path (override): ${GAME_DOCS_PATH}`));
    } else {
      console.error(chalk.red(`Error: Provided game path does not exist: ${candidate}`));
      return;
    }
  } else {
    // No override provided - attempt auto-detection
    const resolved = await resolveGameDocsPath();
    if (!resolved) {
      console.error(chalk.red('Error: Dragon Age documents path not found. Tried these candidates:'));
      console.error(chalk.red(' - ' + path.join(os.homedir(), '.steam/steam/steamapps/compatdata/47810/pfx/drive_c/users/steamuser/Documents/BioWare/Dragon Age')));
      console.error(chalk.red(' - ' + path.join(os.homedir(), 'Documents', 'BioWare', 'Dragon Age')));
      console.error(chalk.red(' - ' + path.join(os.homedir(), 'My Documents', 'BioWare', 'Dragon Age')));
      console.error(chalk.yellow('If you have a custom Documents location, provide it with --game-path or set the DAZIP_GAME_DOCS_PATH environment variable.'));
      return;
    }

    GAME_DOCS_PATH = resolved;
    console.log(chalk.gray(`Using Dragon Age documents path: ${GAME_DOCS_PATH}`));
  }

  const zipPath = path.resolve(argv._[0]); // Get the first (non-option) argument

  if (!fs.pathExistsSync(zipPath)) {
    console.error(chalk.red(`Error: File not found: ${zipPath}`));
    return;
  }

  if (argv.uninstall) {
    await uninstallMod(zipPath);
  } else {
    await installMod(zipPath);
  }
}

main().catch(err => {
  console.error(chalk.red.bold('An unexpected error occurred:'), err);
});