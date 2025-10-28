#!/usr/bin/env node

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import path from 'path';
import { fileURLToPath } from 'url';
import os from 'os';
import fs from 'fs-extra';
import AdmZip from 'adm-zip';
import { xml2js, js2xml } from 'xml-js';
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
function getAndDisplayModInfo(zip) {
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
    const addInDefs = manifest?.Manifest?.AddInsList?.AddInItem;
    console.log(chalk.cyan('---------------------------------'));
    console.log(chalk.cyan.bold(`Mod Name: ${modName}`));
    if (description) {
      console.log(chalk.cyan(`Description: ${description}`));
    }
    console.log(chalk.cyan('---------------------------------'));
    return { modName, description, addInDefs };
  } catch (err) {
    console.error(chalk.red('Error parsing manifest.xml:'), err);
    return 'Unknown Mod';
  }
}

// --- AddIns.xml helpers ---
/**
 * Resolve the path to Settings/addins.xml under the GAME_DOCS_PATH, using
 * case-insensitive matching for the Settings folder and the addins.xml file.
 * Returns the full path to addins.xml or null if not found.
 */
async function resolveAddinsXmlPath(createIfMissing = false) {
  if (!GAME_DOCS_PATH) return null;

  // Find Settings folder (case-insensitive)
  const settingsName = await findCaseInsensitive(GAME_DOCS_PATH, 'Settings');
  const settingsPath = settingsName ? path.join(GAME_DOCS_PATH, settingsName) : path.join(GAME_DOCS_PATH, 'Settings');

  try {
    if (!(await fs.pathExists(settingsPath))) {
      if (createIfMissing) await fs.ensureDir(settingsPath);
      else return null;
    }
  } catch (err) {
    return null;
  }

  // Find addins.xml (case-insensitive)
  const addinsName = await findCaseInsensitive(settingsPath, 'addins.xml');
  const addinsPath = addinsName ? path.join(settingsPath, addinsName) : path.join(settingsPath, 'addins.xml');

  if (await fs.pathExists(addinsPath)) return addinsPath;
  return createIfMissing ? addinsPath : null;
}

async function loadFullXmlDoc(xmlPath) {
  try {
    if (!(await fs.pathExists(xmlPath))) return null;
    const xmlData = await fs.readFile(xmlPath, 'utf8');
    const parsed = xml2js(xmlData, { compact: false });
    return parsed;
  } catch (err) {
    console.error(chalk.red(`Error loading XML (${xmlPath}):`), err);
    return null;
  }
}

function findAddInsListElement(doc) {
  if (!doc) return null;
  const elems = doc.elements || [];
  // Top-level AddInsList?
  for (const el of elems) {
    if (el.type === 'element' && el.name === 'AddInsList') return { parent: doc, element: el };
  }
  // Manifest -> AddInsList
  for (const el of elems) {
    if (el.type === 'element' && el.name === 'Manifest') {
      const child = (el.elements || []).find((c) => c.type === 'element' && c.name === 'AddInsList');
      if (child) return { parent: el, element: child };
      return { parent: el, element: null };
    }
  }
  return null;
}

async function saveFullXmlDoc(xmlPath, doc) {
  try {
    const xml = js2xml(doc, { compact: false, spaces: 2 });
    // Create a backup if the file exists and a backup doesn't already exist
    try {
      const bakPath = xmlPath + '.bak';
      if (await fs.pathExists(xmlPath) && !(await fs.pathExists(bakPath))) {
        await fs.copy(xmlPath, bakPath);
        console.log(chalk.gray(`Created backup: ${bakPath}`));
      }
    } catch (e) {
      // Non-fatal if backup fails
      console.log(chalk.gray(`Could not create backup for ${xmlPath}: ${e.message}`));
    }

    // js2xml includes the declaration when using the non-compact form if doc.declaration exists.
    await fs.writeFile(xmlPath, xml, 'utf8');
    console.log(chalk.gray(`Updated addins.xml at: ${xmlPath}`));
  } catch (err) {
    console.error(chalk.red(`Error saving XML (${xmlPath}):`), err);
  }
}

function compactToElement(obj, nodeName) {
  const el = { type: 'element', name: nodeName };
  if (obj && obj._attributes) el.attributes = { ...obj._attributes };
  const children = [];

  for (const [k, v] of Object.entries(obj || {})) {
    if (k === '_attributes') continue;
    if (k === '_text') {
      children.push({ type: 'text', text: v });
      continue;
    }
    if (k === '_cdata') {
      children.push({ type: 'cdata', cdata: v });
      continue;
    }

    // v can be object (languages, nested elements), array (repeated elements), or a primitive
    if (typeof v === 'object') {
      // Handle arrays of repeated elements (Folder: [ {...}, {...} ])
      if (Array.isArray(v)) {
        for (const item of v) {
          if (item === null || item === undefined) continue;
          if (typeof item === 'object') {
            children.push(compactToElement(item, k));
          } else {
            children.push({ type: 'element', name: k, elements: [{ type: 'text', text: String(item) }] });
          }
        }
      } else if (v._text !== undefined) {
        children.push({ type: 'element', name: k, elements: [{ type: 'text', text: v._text }] });
      } else if (v._cdata !== undefined) {
        children.push({ type: 'element', name: k, elements: [{ type: 'cdata', cdata: v._cdata }] });
      } else {
        // Likely a map of language codes or nested elements
        const subChildren = [];
        for (const [subk, subv] of Object.entries(v)) {
          if (subv === null || subv === undefined) continue;
          if (Array.isArray(subv)) {
            for (const sitem of subv) {
              if (typeof sitem === 'object') {
                subChildren.push(compactToElement(sitem, subk));
              } else {
                subChildren.push({ type: 'element', name: subk, elements: [{ type: 'text', text: String(sitem) }] });
              }
            }
          } else if (typeof subv === 'object') {
            if (subv._cdata !== undefined) subChildren.push({ type: 'element', name: subk, elements: [{ type: 'cdata', cdata: subv._cdata }] });
            else if (subv._text !== undefined) subChildren.push({ type: 'element', name: subk, elements: [{ type: 'text', text: subv._text }] });
            else subChildren.push(compactToElement(subv, subk));
          } else {
            subChildren.push({ type: 'element', name: subk, elements: [{ type: 'text', text: String(subv) }] });
          }
        }
        children.push({ type: 'element', name: k, elements: subChildren });
      }
    } else {
      children.push({ type: 'element', name: k, elements: [{ type: 'text', text: String(v) }] });
    }
  }

  if (children.length) el.elements = children;
  return el;
}

/**
 * Add (or replace) AddInItem definitions from the manifest into the game's addins.xml.
 */
async function addAddInItemsToAddinsXml(addInDefs) {
  if (!addInDefs) return;
  const addinsPath = await resolveAddinsXmlPath(true);
  if (!addinsPath) {
    console.error(chalk.red('Could not resolve path to addins.xml'));
    return;
  }

  const doc = (await loadFullXmlDoc(addinsPath)) || { declaration: { attributes: { version: '1.0', encoding: 'UTF-8' } }, elements: [] };

  let info = findAddInsListElement(doc);
  if (!info) {
    // No Manifest or AddInsList exists; create AddInsList at top-level
    const addInsEl = { type: 'element', name: 'AddInsList', elements: [] };
    doc.elements = doc.elements || [];
    doc.elements.push(addInsEl);
    info = { parent: doc, element: addInsEl };
  }

  const addInsEl = info.element || (info.parent.elements = info.parent.elements || [], info.parent.elements.find(e=>e.name==='AddInsList'));
  if (!addInsEl.elements) addInsEl.elements = [];

  const existing = addInsEl.elements.filter(e => e.type === 'element' && e.name === 'AddInItem');

  const incomingArray = Array.isArray(addInDefs) ? addInDefs : [addInDefs];

  for (const inc of incomingArray) {
    // inc may be in compact form (object with _attributes) or already in element form
    let incEl;
    if (inc && inc.type === 'element' && inc.name === 'AddInItem') {
      incEl = inc;
    } else {
      incEl = compactToElement(inc, 'AddInItem');
    }
    const incKey = (incEl.attributes && (incEl.attributes.UID || incEl.attributes.Name)) || null;

    if (incKey) {
      const idx = existing.findIndex(e => {
        const eu = e.attributes && (e.attributes.UID || e.attributes.Name);
        return eu === incKey;
      });
      if (idx >= 0) {
        // Replace existing element in the main elements array
        const overallIdx = addInsEl.elements.indexOf(existing[idx]);
        if (overallIdx >= 0) {
          addInsEl.elements.splice(overallIdx, 1, incEl);
          console.log(chalk.yellowBright(`  -> Replaced AddInItem: ${incKey}`));
        }
        continue;
      }
    }

    // Append new
    addInsEl.elements.push(incEl);
    console.log(chalk.green(`  -> Added AddInItem: ${incKey || '<unknown>'}`));
  }

  await saveFullXmlDoc(addinsPath, doc);
}

/**
 * Remove AddInItem definitions matching incoming AddInItems by UID or Name.
 */
async function removeAddInItemsFromAddinsXml(addInDefs) {
  if (!addInDefs) return;
  const addinsPath = await resolveAddinsXmlPath(false);
  if (!addinsPath) {
    console.log(chalk.gray('addins.xml not found; nothing to remove.'));
    return;
  }

  const doc = await loadFullXmlDoc(addinsPath);
  if (!doc) return;

  const info = findAddInsListElement(doc);
  if (!info || !info.element) {
    console.log(chalk.gray('No AddInsList found in addins.xml; nothing to remove.'));
    return;
  }

  const addInsEl = info.element;
  addInsEl.elements = addInsEl.elements || [];

  const incomingArray = Array.isArray(addInDefs) ? addInDefs : [addInDefs];
  const keys = incomingArray.map(i => (i && i._attributes && (i._attributes.UID || i._attributes.Name)) || null).filter(Boolean);
  if (keys.length === 0) {
    console.log(chalk.gray('No UID/Name found in manifest AddInItem entries; nothing removed.'));
    return;
  }

  const beforeCount = addInsEl.elements.length;
  addInsEl.elements = addInsEl.elements.filter(el => {
    if (el.type !== 'element' || el.name !== 'AddInItem') return true;
    const eu = el.attributes && (el.attributes.UID || el.attributes.Name);
    return !(eu && keys.includes(eu));
  });

  const afterCount = addInsEl.elements.length;
  if (afterCount === beforeCount) {
    console.log(chalk.gray('No AddInItem entries matched for removal.'));
    return;
  }

  await saveFullXmlDoc(addinsPath, doc);
  console.log(chalk.yellow('Removed AddInItem entries from addins.xml'));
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

  const modInfo = getAndDisplayModInfo(zip);
  const modName = modInfo.modName || 'Unknown Mod';
  const addInDefs = modInfo.addInDefs || null;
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

  // Update addins.xml with any AddInItem entries from the manifest
  try {
    await addAddInItemsToAddinsXml(addInDefs);
  } catch (err) {
    console.error(chalk.red('Failed to update addins.xml after install:'), err);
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

  const modInfo = getAndDisplayModInfo(zip);
  const modName = modInfo.modName || 'Unknown Mod';
  const addInDefs = modInfo.addInDefs || null;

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
    //return;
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
  
  // Update addins.xml to remove entries from the manifest
  try {
    await removeAddInItemsFromAddinsXml(addInDefs);
  } catch (err) {
    console.error(chalk.red('Failed to update addins.xml after uninstall:'), err);
  }

  console.log(chalk.green.bold(`\nSuccessfully uninstalled "${modName}"!`));
}

// --- Main Execution ---
async function main() {
  try {
    // Parse CLI args early so the user can override the detected Documents path.
    const yarg = yargs(hideBin(process.argv))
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
    catch (err)
    {
      console.error(chalk.red.bold('An error occurred during execution:'), err);
    }
  }

// Only run main() when this file is executed directly (not when imported by tests)
try {
  const scriptPath = path.resolve(fileURLToPath(import.meta.url));
  const invokedPath = process.argv && process.argv[1] ? path.resolve(process.argv[1]) : null;
  if (invokedPath && scriptPath === invokedPath) {
    main().catch(err => {
      console.error(chalk.red.bold('An unexpected error occurred:'), err);
    });
  }
} catch (e) {
  // If anything goes wrong determining execution context, avoid running main automatically.
}

// Exports for testing and programmatic usage
export function setGameDocsPath(p) { GAME_DOCS_PATH = p; }
export { addAddInItemsToAddinsXml, removeAddInItemsFromAddinsXml, resolveAddinsXmlPath, loadFullXmlDoc, saveFullXmlDoc, installMod, uninstallMod };