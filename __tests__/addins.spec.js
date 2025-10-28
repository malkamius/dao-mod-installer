import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { xml2js } from 'xml-js';
import { setGameDocsPath, addAddInItemsToAddinsXml, removeAddInItemsFromAddinsXml, loadFullXmlDoc, installMod, uninstallMod } from '../dazip-manager.js';
import AdmZip from 'adm-zip';

const fixturesDir = path.resolve('./__tests__/fixtures');
async function writeTmpAddinsXml(content, tmpDir) {
  const settings = path.join(tmpDir, 'Settings');
  await fs.mkdir(settings, { recursive: true });
  const addinsPath = path.join(settings, 'addins.xml');
  await fs.writeFile(addinsPath, content, 'utf8');
  return addinsPath;
}

function simpleAddinsXml(uid, name) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<AddInsList>\n  <AddInItem UID="${uid}" Name="${name}" />\n</AddInsList>`;
}

describe('addins.xml add/remove', () => {
  let tmpDir;
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dazip-test-'));
    setGameDocsPath(tmpDir);
  });
  afterEach(async () => {
    // cleanup
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  test('adds AddInItem from sample manifest', async () => {
    // prepare existing addins.xml with no entries
    const initial = `<?xml version="1.0" encoding="UTF-8"?>\n<AddInsList></AddInsList>`;
    await writeTmpAddinsXml(initial, tmpDir);

    // load sample manifest
    const samplePath = path.resolve('./sample-Manifest.xml');
    const xml = await fs.readFile(samplePath, 'utf8');
    const parsed = xml2js(xml, { compact: true });
    const addInDefs = parsed?.Manifest?.AddInsList?.AddInItem;

    expect(addInDefs).toBeDefined();

    await addAddInItemsToAddinsXml(addInDefs);

    // verify
    const addinsDoc = await loadFullXmlDoc(path.join(tmpDir, 'Settings', 'addins.xml'));
    const addInsEl = addinsDoc.elements.find(e => e.type === 'element' && e.name === 'AddInsList');
    const items = (addInsEl.elements || []).filter(e => e.type === 'element' && e.name === 'AddInItem');
    expect(items.length).toBeGreaterThanOrEqual(1);

    // one item should have UID 'TestInstaller'
    const hasTestInstaller = items.some(it => it.attributes && (it.attributes.UID === 'TestInstaller' || it.attributes.Name === 'TestInstaller'));
    expect(hasTestInstaller).toBe(true);
  });

  test('removes AddInItem by UID', async () => {
    // create addins.xml with a TestInstaller entry
    const content = `<?xml version="1.0" encoding="UTF-8"?>\n<AddInsList>\n  <AddInItem UID="TestInstaller" Name="TestInstaller" />\n</AddInsList>`;
    await writeTmpAddinsXml(content, tmpDir);

    // prepare incoming defs (compact form)
    const incoming = { _attributes: { UID: 'TestInstaller', Name: 'TestInstaller' } };

    await removeAddInItemsFromAddinsXml(incoming);

    const addinsDoc = await loadFullXmlDoc(path.join(tmpDir, 'Settings', 'addins.xml'));
    const addInsEl = addinsDoc.elements.find(e => e.type === 'element' && e.name === 'AddInsList');
    const items = (addInsEl.elements || []).filter(e => e.type === 'element' && e.name === 'AddInItem');
    expect(items.length).toBe(0);
  });

  test('creates backup before overwrite', async () => {
    const initial = `<?xml version="1.0" encoding="UTF-8"?>\n<AddInsList>\n</AddInsList>`;
    const addinsPath = await writeTmpAddinsXml(initial, tmpDir);

    // load sample manifest
    const samplePath = path.resolve('./sample-Manifest.xml');
    const xml = await fs.readFile(samplePath, 'utf8');
    const parsed = xml2js(xml, { compact: true });
    const addInDefs = parsed?.Manifest?.AddInsList?.AddInItem;

    await addAddInItemsToAddinsXml(addInDefs);

    const bakPath = addinsPath + '.bak';
    const bakExists = await fs.stat(bakPath).then(() => true).catch(() => false);
    expect(bakExists).toBe(true);

    const bakContent = await fs.readFile(bakPath, 'utf8');
    expect(bakContent).toBe(initial);
  });

  test('installMod writes files and updates addins.xml; uninstallMod removes them', async () => {
    // create temp zip with manifest and contents/test.txt
    const sampleManifest = await fs.readFile(path.resolve('./sample-Manifest.xml'), 'utf8');
    const zip = new AdmZip();
    zip.addFile('manifest.xml', Buffer.from(sampleManifest, 'utf8'));
    // create contents folder and a test file
    zip.addFile('contents/testfile.txt', Buffer.from('hello', 'utf8'));

    const zipPath = path.join(tmpDir, 'mod.dazip');
    zip.writeZip(zipPath);

    // Ensure Settings exists but empty addins.xml
    const initial = `<?xml version="1.0" encoding="UTF-8"?>\n<AddInsList></AddInsList>`;
    await writeTmpAddinsXml(initial, tmpDir);

    // Run install
    await installMod(zipPath);

    // verify file installed somewhere under tmpDir
    async function findFile(dir, name) {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isFile() && e.name === name) return p;
        if (e.isDirectory()) {
          const found = await findFile(p, name);
          if (found) return found;
        }
      }
      return null;
    }

    const installed = await findFile(tmpDir, 'testfile.txt');
    expect(installed).not.toBeNull();

    // addins.xml should contain TestInstaller
    const addinsDocAfter = await loadFullXmlDoc(path.join(tmpDir, 'Settings', 'addins.xml'));
    const addInsEl = addinsDocAfter.elements.find(e => e.type === 'element' && e.name === 'AddInsList');
    const items = (addInsEl.elements || []).filter(e => e.type === 'element' && e.name === 'AddInItem');
    const hasTestInstaller = items.some(it => it.attributes && (it.attributes.UID === 'TestInstaller' || it.attributes.Name === 'TestInstaller'));
    expect(hasTestInstaller).toBe(true);

    // Run uninstall
    await uninstallMod(zipPath);

    // file should be gone
    const installedAfter = await findFile(tmpDir, 'testfile.txt');
    expect(installedAfter).toBeNull();

    // addins.xml should no longer contain TestInstaller
    const addinsDocFinal = await loadFullXmlDoc(path.join(tmpDir, 'Settings', 'addins.xml'));
    const addInsElFinal = addinsDocFinal.elements.find(e => e.type === 'element' && e.name === 'AddInsList');
    const itemsFinal = (addInsElFinal.elements || []).filter(e => e.type === 'element' && e.name === 'AddInItem');
    const hasTestInstallerFinal = itemsFinal.some(it => it.attributes && (it.attributes.UID === 'TestInstaller' || it.attributes.Name === 'TestInstaller'));
    expect(hasTestInstallerFinal).toBe(false);
  });

  test('graceful when GAME_DOCS_PATH missing', async () => {
    // set to a path that doesn't exist
    const badPath = path.join(tmpDir, 'does-not-exist');
    setGameDocsPath(badPath);

    // call remove; should not throw
    const incoming = { _attributes: { UID: 'NoSuch' } };
    await expect(removeAddInItemsFromAddinsXml(incoming)).resolves.toBeUndefined();
  });
});
