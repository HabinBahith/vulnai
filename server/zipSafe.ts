import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB
export const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_SINGLE_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_FILES = 1500;

export const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  'dist',
  'build',
  'out',
  'target',
  '.next',
  '.nuxt',
  '.cache',
  'vendor',
  'coverage',
  '.mypy_cache',
  '.pytest_cache',
  '.tox',
  '.gradle',
  '.idea',
  '.vscode',
]);

export interface SafeExtractResult {
  extractedFiles: string[];
  skippedExcluded: number;
  skippedUnsafe: Array<{ entry: string; reason: string }>;
  totalBytes: number;
}

/**
 * Validates and normalizes an archive entry or uploaded relative path.
 * Rejects absolute paths, drive letters, null bytes, backslashes traversal, and ".." segments.
 */
export function sanitizeRelativePath(rawEntry: string): { safe: boolean; normalized: string; reason?: string } {
  if (!rawEntry || typeof rawEntry !== 'string') {
    return { safe: false, normalized: '', reason: 'Empty path entry.' };
  }
  if (rawEntry.includes('\0')) {
    return { safe: false, normalized: '', reason: 'Null byte detected in path.' };
  }
  const slashNormalized = rawEntry.replace(/\\/g, '/').trim();
  if (slashNormalized.startsWith('/') || /^[a-zA-Z]:/.test(slashNormalized)) {
    return { safe: false, normalized: '', reason: 'Absolute path rejected.' };
  }

  const rawParts = slashNormalized.split('/');
  const cleanParts: string[] = [];
  for (const part of rawParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      return { safe: false, normalized: '', reason: 'Path traversal segment ("..") rejected.' };
    }
    cleanParts.push(part);
  }

  if (cleanParts.length === 0) {
    return { safe: false, normalized: '', reason: 'Entry resolves to empty path.' };
  }
  return { safe: true, normalized: cleanParts.join('/') };
}

export function isExcludedRelativePath(relPath: string): boolean {
  const parts = relPath.split('/');
  return parts.some((segment) => EXCLUDED_DIRS.has(segment));
}

function isSymlinkEntry(entry: yauzl.Entry): boolean {
  // Unix file type bits live in upper 16 bits of externalFileAttributes
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function isSpecialUnixFile(entry: yauzl.Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
  if (unixMode === 0) return false; // DOS/non-Unix archive entry
  // Allow only regular files (0o100000) and directories (0o040000)
  return unixMode !== 0o100000 && unixMode !== 0o040000;
}

export function resolveStrictlyInside(baseDir: string, relativePath: string): string | null {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relativePath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export async function extractZipSafely(zipBuffer: Buffer, destDir: string): Promise<SafeExtractResult> {
  if (zipBuffer.length > MAX_UPLOAD_BYTES) {
    throw new Error(`Archive exceeds maximum upload limit of ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB.`);
  }

  const baseDir = path.resolve(destDir);
  await fs.promises.mkdir(baseDir, { recursive: true });

  return new Promise<SafeExtractResult>((resolve, reject) => {
    const result: SafeExtractResult = {
      extractedFiles: [],
      skippedExcluded: 0,
      skippedUnsafe: [],
      totalBytes: 0,
    };

    yauzl.fromBuffer(zipBuffer, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(new Error(`Invalid or corrupted ZIP archive: ${openErr?.message ?? 'cannot open'}`));
        return;
      }

      let finished = false;
      const fail = (err: Error) => {
        if (finished) return;
        finished = true;
        try {
          zipfile.close();
        } catch {
          // ignore close errors
        }
        reject(err);
      };

      zipfile.on('error', (err) => fail(new Error(`ZIP read error: ${err.message}`)));

      zipfile.on('end', () => {
        if (finished) return;
        finished = true;
        resolve(result);
      });

      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (finished) return;

        // Skip directory entries safely
        if (entry.fileName.endsWith('/')) {
          zipfile.readEntry();
          return;
        }

        const sanitized = sanitizeRelativePath(entry.fileName);
        if (!sanitized.safe) {
          result.skippedUnsafe.push({ entry: entry.fileName.slice(0, 120), reason: sanitized.reason ?? 'Unsafe path' });
          zipfile.readEntry();
          return;
        }

        if (isSymlinkEntry(entry)) {
          result.skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Symbolic link rejected.' });
          zipfile.readEntry();
          return;
        }

        if (isSpecialUnixFile(entry)) {
          result.skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Special file entry rejected.' });
          zipfile.readEntry();
          return;
        }

        if (isExcludedRelativePath(sanitized.normalized)) {
          result.skippedExcluded += 1;
          zipfile.readEntry();
          return;
        }

        if (result.extractedFiles.length >= MAX_FILES) {
          fail(new Error(`Archive exceeds maximum file limit of ${MAX_FILES} files.`));
          return;
        }

        if (entry.uncompressedSize > MAX_SINGLE_FILE_BYTES) {
          result.skippedUnsafe.push({
            entry: sanitized.normalized,
            reason: `Single file exceeds ${Math.round(MAX_SINGLE_FILE_BYTES / (1024 * 1024))} MB limit.`,
          });
          zipfile.readEntry();
          return;
        }

        const targetPath = resolveStrictlyInside(baseDir, sanitized.normalized);
        if (!targetPath) {
          result.skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Resolved path escaped workspace.' });
          zipfile.readEntry();
          return;
        }

        zipfile.openReadStream(entry, async (streamErr, readStream) => {
          if (streamErr || !readStream) {
            result.skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Could not read archive entry.' });
            zipfile.readEntry();
            return;
          }

          try {
            await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
            let entryBytes = 0;

            const limiter = new Transform({
              transform(chunk: Buffer, _enc, cb) {
                entryBytes += chunk.length;
                result.totalBytes += chunk.length;
                if (entryBytes > MAX_SINGLE_FILE_BYTES) {
                  cb(new Error(`Entry "${sanitized.normalized}" exceeded single-file byte limit.`));
                  return;
                }
                if (result.totalBytes > MAX_UNCOMPRESSED_BYTES) {
                  cb(new Error('Archive exceeded maximum uncompressed size limit (zip bomb protection).'));
                  return;
                }
                cb(null, chunk);
              },
            });

            // Never grant execute bits on extracted files
            const writeStream = fs.createWriteStream(targetPath, { mode: 0o600 });
            await pipeline(readStream, limiter, writeStream);
            result.extractedFiles.push(sanitized.normalized);
            zipfile.readEntry();
          } catch (pipeErr) {
            try {
              await fs.promises.unlink(targetPath);
            } catch {
              // ignore cleanup errors
            }
            fail(pipeErr instanceof Error ? pipeErr : new Error('Failed extracting archive entry.'));
          }
        });
      });

      zipfile.readEntry();
    });
  });
}

// Minimal CRC32 + STORE-method ZIP builder for generating the real downloadable demo sample archive
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildStoreZipBuffer(entries: Array<{ path: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const item of entries) {
    const nameBuf = Buffer.from(item.path, 'utf8');
    const dataBuf = Buffer.from(item.content, 'utf8');
    const crc = crc32(dataBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(0, 8); // method 0 = STORE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4); // version made by (Unix)
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file mode
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}
