import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildProjectMetadata,
  detectLanguage,
  getDemoVulnerableProjectEntries,
  isConfigFile,
  isManifestFile,
  readProjectFileSnippet,
  redactSecretLine,
  runBuiltInStaticScanner,
} from './projectAnalyzer.js';
import {
  buildStoreZipBuffer,
  extractZipSafely,
  isExcludedRelativePath,
  sanitizeRelativePath,
} from './zipSafe.js';

test('sanitizeRelativePath blocks traversal, absolute paths, and null bytes', () => {
  assert.equal(sanitizeRelativePath('../etc/passwd').safe, false);
  assert.equal(sanitizeRelativePath('src/../../secret.txt').safe, false);
  assert.equal(sanitizeRelativePath('/etc/passwd').safe, false);
  assert.equal(sanitizeRelativePath('C:\\Windows\\win.ini').safe, false);
  assert.equal(sanitizeRelativePath('app.py\0.txt').safe, false);
  assert.deepEqual(sanitizeRelativePath('demo/src/app.py'), {
    safe: true,
    normalized: 'demo/src/app.py',
  });
});

test('isExcludedRelativePath filters generated directories', () => {
  assert.equal(isExcludedRelativePath('node_modules/lodash/index.js'), true);
  assert.equal(isExcludedRelativePath('repo/.git/config'), true);
  assert.equal(isExcludedRelativePath('backend/.venv/lib/site.py'), true);
  assert.equal(isExcludedRelativePath('src/app.ts'), false);
});

test('redactSecretLine masks credentials while preserving env references', () => {
  const tok = redactSecretLine('API_TOKEN = "ghp_demoFakeTokenDoNotUse1234567890abcdef"');
  assert.equal(tok.didRedact, true);
  assert.equal(tok.redacted.includes('1234567890abcdef'), false);

  const uri = redactSecretLine('DB = "postgresql://admin:superSecret99@db:5432/app"');
  assert.equal(uri.didRedact, true);
  assert.equal(uri.redacted.includes('superSecret99'), false);

  const safeEnv = redactSecretLine('api_key = os.getenv("API_KEY")');
  assert.equal(safeEnv.didRedact, false);
});

test('extractZipSafely rejects traversal entries and extracts demo archive cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vulnai-test-'));
  try {
    // 1. Archive containing path traversal entry must be rejected outright
    const evilZip = buildStoreZipBuffer([{ path: '../escape.txt', content: 'evil' }]);
    await assert.rejects(
      () => extractZipSafely(evilZip, tmpDir),
      /invalid relative path|traversal/i
    );
    assert.equal(fs.existsSync(path.join(tmpDir, '../escape.txt')), false);

    // 2. Valid demo archive with excluded node_modules extracts safely
    const entries = [
      ...getDemoVulnerableProjectEntries(),
      { path: 'demo-shop-api/node_modules/pkg/index.js', content: 'module.exports = {}' },
    ];
    const zipBuf = buildStoreZipBuffer(entries);
    const res = await extractZipSafely(zipBuf, tmpDir);

    assert.equal(res.extractedFiles.length, getDemoVulnerableProjectEntries().length);
    assert.equal(res.skippedExcluded, 1);

    const meta = buildProjectMetadata(
      'proj_000000000001',
      'Demo Shop API',
      'demo-shop-api.zip',
      tmpDir,
      res.extractedFiles,
      res.skippedExcluded,
      res.skippedUnsafe,
      true
    );

    assert.ok(meta.languages.some((l) => l.name === 'Python'));
    assert.ok(meta.languages.some((l) => l.name === 'JavaScript'));
    assert.ok(meta.manifests.some((m) => m.endsWith('requirements.txt')));
    assert.ok(meta.manifests.some((m) => m.endsWith('package.json')));
    assert.ok(meta.configFiles.some((c) => c.endsWith('Dockerfile')));
    assert.ok(meta.configFiles.some((c) => c.endsWith('docker-compose.yml')));

    const scan = runBuiltInStaticScanner(meta, new Date().toISOString());
    const cats = new Set(scan.findings.map((f) => f.category));
    assert.ok(cats.has('source_code'), 'Expected source_code findings');
    assert.ok(cats.has('secret'), 'Expected secret findings');
    assert.ok(cats.has('dependency'), 'Expected dependency findings');
    assert.ok(cats.has('configuration'), 'Expected configuration findings');

    // Confirm no full secret value appears anywhere in findings or file preview
    for (const f of scan.findings) {
      assert.equal(f.evidenceSnippet.includes('1234567890abcdef'), false);
      assert.equal(f.evidenceSnippet.includes('demoPass9988'), false);
    }

    const preview = readProjectFileSnippet(meta, 'demo-shop-api/app.py');
    assert.ok(preview);
    assert.equal(preview.redacted, true);
    assert.equal(preview.content.includes('1234567890abcdef'), false);
    assert.equal(preview.content.includes('demoPass9988'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('language, manifest, and config detection covers common stacks', () => {
  assert.equal(detectLanguage('main.rs'), 'Rust');
  assert.equal(detectLanguage('server.go'), 'Go');
  assert.equal(detectLanguage('Dockerfile.prod'), 'Docker');
  assert.equal(isManifestFile('Cargo.toml'), true);
  assert.equal(isManifestFile('pom.xml'), true);
  assert.equal(isConfigFile('docker-compose.yml'), true);
  assert.equal(isConfigFile('infra/main.tf'), true);
});
