import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  buildProjectMetadata,
  createProjectWorkspace,
  deleteProject,
  detectAvailableScanners,
  getDemoVulnerableProjectEntries,
  getProject,
  newProjectId,
  readProjectFileSnippet,
  runFullProjectScan,
  saveProject,
  type ProjectMetadata,
} from './server/projectAnalyzer.js';
import {
  buildStoreZipBuffer,
  extractZipSafely,
  isExcludedRelativePath,
  MAX_FILES,
  MAX_SINGLE_FILE_BYTES,
  MAX_UPLOAD_BYTES,
  resolveStrictlyInside,
  sanitizeRelativePath,
} from './server/zipSafe.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HF_BASE_URL = 'https://huggingface.co';
const HF_MODEL_ID_REGEX = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?$/;
const COMPANION_DIR = path.resolve(__dirname, 'companion');
const ALLOWED_COMPANION_FILES = new Set(['main.py', 'requirements.txt', 'README.md']);

const ALLOWED_HF_SORTS = new Set(['downloads', 'likes', 'lastModified', 'trendingScore']);

function buildHfHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'VULNAI-Control-Center/1.0',
  };
  const token = process.env.HF_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

function parseParameterCount(tags: string[] = [], modelId = '', safetensorsTotal?: number): string | null {
  if (typeof safetensorsTotal === 'number' && Number.isFinite(safetensorsTotal) && safetensorsTotal > 0) {
    if (safetensorsTotal >= 1e9) {
      return `${(safetensorsTotal / 1e9).toFixed(safetensorsTotal >= 1e10 ? 0 : 1)}B`;
    }
    if (safetensorsTotal >= 1e6) {
      return `${Math.round(safetensorsTotal / 1e6)}M`;
    }
  }

  const combined = `${modelId} ${tags.join(' ')}`;
  const match = combined.match(/\b(\d{1,3}(?:\.\d{1,2})?)[bB](?:[-_\s.]|$)/);
  if (match) {
    return `${match[1]}B`;
  }
  return null;
}

function extractLicense(tags: string[] = [], cardData?: Record<string, unknown>): string | null {
  if (cardData && typeof cardData.license === 'string' && cardData.license.trim()) {
    return cardData.license.trim();
  }
  const licenseTag = tags.find((t) => t.startsWith('license:'));
  if (licenseTag) {
    return licenseTag.slice('license:'.length);
  }
  return null;
}

function extractQuantizationAndFormat(
  modelId: string,
  tags: string[] = [],
  siblings: Array<{ rfilename?: string }> = []
): { formats: string[]; isGguf: boolean; sampleGgufFiles: string[] } {
  const formats = new Set<string>();
  const lowerTags = tags.map((t) => t.toLowerCase());
  const lowerId = modelId.toLowerCase();
  const sampleGgufFiles: string[] = [];

  for (const s of siblings) {
    const fn = s.rfilename ?? '';
    const lowerFn = fn.toLowerCase();
    if (lowerFn.endsWith('.gguf')) {
      formats.add('GGUF');
      if (sampleGgufFiles.length < 8) {
        sampleGgufFiles.push(fn);
      }
    } else if (lowerFn.endsWith('.safetensors')) {
      formats.add('safetensors');
    } else if (lowerFn.endsWith('.onnx')) {
      formats.add('ONNX');
    } else if (lowerFn.endsWith('.bin')) {
      formats.add('PyTorch');
    }
  }

  if (lowerTags.includes('gguf') || lowerId.includes('gguf')) formats.add('GGUF');
  if (lowerTags.includes('safetensors')) formats.add('safetensors');
  if (lowerTags.includes('mlx') || lowerId.includes('mlx')) formats.add('MLX');
  if (lowerTags.includes('awq') || lowerId.includes('awq')) formats.add('AWQ');
  if (lowerTags.includes('gptq') || lowerId.includes('gptq')) formats.add('GPTQ');
  if (lowerTags.includes('onnx')) formats.add('ONNX');

  return {
    formats: Array.from(formats),
    isGguf: formats.has('GGUF'),
    sampleGgufFiles,
  };
}

function inferCompatibleRuntimes(isGguf: boolean, formats: string[], tags: string[] = []): string[] {
  const runtimes: string[] = [];
  if (isGguf || tags.some((t) => t.toLowerCase() === 'gguf')) {
    runtimes.push('Magnitude', 'llama.cpp', 'LM Studio');
  }
  if (formats.includes('safetensors') || formats.includes('PyTorch')) {
    runtimes.push('Transformers / vLLM');
  }
  if (formats.includes('MLX')) {
    runtimes.push('MLX (Apple Silicon)');
  }
  return runtimes;
}

function normalizeHfModelSummary(raw: Record<string, unknown>) {
  const id = String(raw.id ?? raw.modelId ?? '');
  const parts = id.split('/');
  const author = String(raw.author ?? (parts.length > 1 ? parts[0] : 'community'));
  const name = parts.length > 1 ? parts.slice(1).join('/') : id;
  const tags = Array.isArray(raw.tags) ? raw.tags.map(String) : [];
  const siblings = Array.isArray(raw.siblings)
    ? (raw.siblings as Array<{ rfilename?: string }>)
    : [];
  const cardData =
    raw.cardData && typeof raw.cardData === 'object'
      ? (raw.cardData as Record<string, unknown>)
      : undefined;
  const config =
    raw.config && typeof raw.config === 'object'
      ? (raw.config as Record<string, unknown>)
      : undefined;
  const safetensors =
    raw.safetensors && typeof raw.safetensors === 'object'
      ? (raw.safetensors as { total?: number })
      : undefined;

  const { formats, isGguf, sampleGgufFiles } = extractQuantizationAndFormat(id, tags, siblings);
  const license = extractLicense(tags, cardData);
  const parameterCount = parseParameterCount(tags, id, safetensors?.total);
  const architecture =
    typeof config?.model_type === 'string'
      ? config.model_type
      : tags.find((t) => t.startsWith('base_model:'))?.slice('base_model:'.length) ?? null;

  const lowerAll = `${id} ${tags.join(' ')}`.toLowerCase();
  const isCodeFocused =
    lowerAll.includes('coder') ||
    lowerAll.includes('code') ||
    lowerAll.includes('starcoder') ||
    lowerAll.includes('codellama') ||
    lowerAll.includes('deepseek-coder') ||
    lowerAll.includes('qwen2.5-coder');
  const isSecurityFocused =
    lowerAll.includes('security') ||
    lowerAll.includes('cyber') ||
    lowerAll.includes('vuln') ||
    lowerAll.includes('sec') ||
    lowerAll.includes('pentest') ||
    lowerAll.includes('infosec');

  return {
    id,
    name,
    author,
    pipelineTag: typeof raw.pipeline_tag === 'string' ? raw.pipeline_tag : null,
    libraryName: typeof raw.library_name === 'string' ? raw.library_name : null,
    architecture,
    parameterCount,
    safetensorsTotal: typeof safetensors?.total === 'number' ? safetensors.total : null,
    downloads: typeof raw.downloads === 'number' ? raw.downloads : 0,
    likes: typeof raw.likes === 'number' ? raw.likes : 0,
    lastModified: typeof raw.lastModified === 'string' ? raw.lastModified : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    license,
    gated: raw.gated === true || raw.gated === 'auto' || raw.gated === 'manual',
    gatedMode: typeof raw.gated === 'string' ? raw.gated : raw.gated === true ? 'gated' : 'public',
    private: raw.private === true,
    tags: tags.slice(0, 18),
    formats,
    isGguf,
    sampleGgufFiles,
    compatibleRuntimes: inferCompatibleRuntimes(isGguf, formats, tags),
    isCodeFocused,
    isSecurityFocused,
    url: `${HF_BASE_URL}/${id.split('/').map(encodeURIComponent).join('/')}`,
  };
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  const PROJECT_ID_REGEX = /^proj_[a-f0-9]{12}$/;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: MAX_FILES,
    },
  });

  const toPublicProject = (meta: ProjectMetadata) => {
    const { workspaceDir: _hidden, ...publicMeta } = meta;
    return publicMeta;
  };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'vulnai-web-backend',
      timestamp: new Date().toISOString(),
      huggingfaceProxy: true,
      hasHfTokenConfigured: Boolean(process.env.HF_TOKEN?.trim()),
      projectAnalysis: true,
    });
  });

  app.get('/api/scanners/status', async (_req: Request, res: Response) => {
    try {
      const scanners = await detectAvailableScanners();
      res.json({
        checkedAt: new Date().toISOString(),
        scanners,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to check installed scanners.',
        scanners: [],
      });
    }
  });

  app.get('/api/projects/demo-zip', (_req: Request, res: Response) => {
    const buffer = buildStoreZipBuffer(getDemoVulnerableProjectEntries());
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="demo-shop-api.zip"');
    res.send(buffer);
  });

  app.post('/api/projects/upload', upload.array('files', MAX_FILES), async (req: Request, res: Response) => {
    const uploadedFiles = Array.isArray(req.files) ? req.files : [];
    if (uploadedFiles.length === 0) {
      res.status(400).json({ error: 'Please upload a ZIP archive or at least one project file.' });
      return;
    }

    const projectId = newProjectId();
    const isDemoSample = req.body?.isDemo === 'true' || req.body?.isDemo === true;
    const requestedName = typeof req.body?.projectName === 'string' ? req.body.projectName.trim() : '';

    let workspaceDir = '';
    try {
      workspaceDir = createProjectWorkspace(projectId);
      const isSingleZip =
        uploadedFiles.length === 1 &&
        (uploadedFiles[0].originalname.toLowerCase().endsWith('.zip') ||
          uploadedFiles[0].mimetype === 'application/zip' ||
          uploadedFiles[0].mimetype === 'application/x-zip-compressed');

      let extractedFiles: string[] = [];
      let skippedExcluded = 0;
      let skippedUnsafe: Array<{ entry: string; reason: string }> = [];
      let derivedName = 'Uploaded Project';
      let originalFileName = uploadedFiles[0].originalname;

      if (isSingleZip) {
        const zipFile = uploadedFiles[0];
        derivedName = zipFile.originalname.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Project';
        const extractRes = await extractZipSafely(zipFile.buffer, workspaceDir);
        extractedFiles = extractRes.extractedFiles;
        skippedExcluded = extractRes.skippedExcluded;
        skippedUnsafe = extractRes.skippedUnsafe;
      } else {
        derivedName = uploadedFiles.length === 1 ? uploadedFiles[0].originalname : `${uploadedFiles.length} Uploaded Files`;
        originalFileName = uploadedFiles.length === 1 ? uploadedFiles[0].originalname : `${uploadedFiles.length}-files`;
        let totalBytes = 0;
        for (const f of uploadedFiles) {
          const sanitized = sanitizeRelativePath(f.originalname);
          if (!sanitized.safe) {
            skippedUnsafe.push({ entry: f.originalname.slice(0, 120), reason: sanitized.reason ?? 'Unsafe filename' });
            continue;
          }
          if (isExcludedRelativePath(sanitized.normalized)) {
            skippedExcluded += 1;
            continue;
          }
          if (f.size > MAX_SINGLE_FILE_BYTES) {
            skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Single file exceeds size limit.' });
            continue;
          }
          totalBytes += f.size;
          if (totalBytes > MAX_UPLOAD_BYTES) {
            throw new Error('Combined upload exceeds maximum size limit.');
          }
          const targetPath = resolveStrictlyInside(workspaceDir, sanitized.normalized);
          if (!targetPath) {
            skippedUnsafe.push({ entry: sanitized.normalized, reason: 'Path escaped workspace.' });
            continue;
          }
          await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
          await fs.promises.writeFile(targetPath, f.buffer, { mode: 0o600 });
          extractedFiles.push(sanitized.normalized);
        }
      }

      if (extractedFiles.length === 0) {
        await deleteProject(projectId);
        res.status(400).json({
          error: 'No analyzable project files remained after safety checks and generated-folder exclusions.',
          skippedUnsafe,
          skippedExcluded,
        });
        return;
      }

      const finalName = (requestedName || derivedName).slice(0, 80);
      const meta = buildProjectMetadata(
        projectId,
        finalName,
        originalFileName.slice(0, 120),
        workspaceDir,
        extractedFiles,
        skippedExcluded,
        skippedUnsafe,
        isDemoSample
      );
      saveProject(meta);

      res.status(201).json({
        project: toPublicProject(meta),
        limits: {
          maxUploadMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)),
          maxFiles: MAX_FILES,
        },
      });
    } catch (err) {
      await deleteProject(projectId);
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to extract uploaded project safely.',
      });
    }
  });

  app.get('/api/projects/:projectId', (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? '');
    if (!PROJECT_ID_REGEX.test(projectId)) {
      res.status(400).json({ error: 'Invalid project identifier.' });
      return;
    }
    const meta = getProject(projectId);
    if (!meta) {
      res.status(404).json({ error: 'Project workspace not found or already deleted.' });
      return;
    }
    res.json({ project: toPublicProject(meta) });
  });

  app.post('/api/projects/:projectId/scan', async (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? '');
    if (!PROJECT_ID_REGEX.test(projectId)) {
      res.status(400).json({ error: 'Invalid project identifier.' });
      return;
    }
    const meta = getProject(projectId);
    if (!meta) {
      res.status(404).json({ error: 'Project workspace not found. Please upload the project again.' });
      return;
    }
    try {
      const scanResult = await runFullProjectScan(meta);
      res.json(scanResult);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Project scan encountered an unexpected error.',
      });
    }
  });

  app.get('/api/projects/:projectId/file', (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? '');
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!PROJECT_ID_REGEX.test(projectId)) {
      res.status(400).json({ error: 'Invalid project identifier.' });
      return;
    }
    const sanitized = sanitizeRelativePath(rawPath);
    if (!sanitized.safe) {
      res.status(400).json({ error: sanitized.reason ?? 'Invalid file path.' });
      return;
    }
    const meta = getProject(projectId);
    if (!meta) {
      res.status(404).json({ error: 'Project workspace not found.' });
      return;
    }
    const snippet = readProjectFileSnippet(meta, sanitized.normalized);
    if (!snippet) {
      res.status(404).json({ error: 'File not found or not previewable text.' });
      return;
    }
    res.json(snippet);
  });

  app.delete('/api/projects/:projectId', async (req: Request, res: Response) => {
    const projectId = String(req.params.projectId ?? '');
    if (!PROJECT_ID_REGEX.test(projectId)) {
      res.status(400).json({ error: 'Invalid project identifier.' });
      return;
    }
    const deleted = await deleteProject(projectId);
    res.json({ deleted, projectId });
  });

  app.get('/api/huggingface/models', async (req: Request, res: Response) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
      const author = typeof req.query.author === 'string' ? req.query.author.trim().slice(0, 80) : '';
      const pipelineTag =
        typeof req.query.pipeline_tag === 'string' ? req.query.pipeline_tag.trim().slice(0, 60) : '';
      const filterParam =
        typeof req.query.filter === 'string' ? req.query.filter.trim().slice(0, 80) : '';
      const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'downloads';
      const sort = ALLOWED_HF_SORTS.has(sortRaw) ? sortRaw : 'downloads';
      const limitParsed = Number(req.query.limit ?? 24);
      const limit = Number.isFinite(limitParsed) ? Math.min(Math.max(Math.round(limitParsed), 1), 48) : 24;
      const ggufOnly = req.query.gguf === 'true';

      const url = new URL('/api/models', HF_BASE_URL);
      if (search) url.searchParams.set('search', search);
      if (author) url.searchParams.set('author', author);
      if (pipelineTag && pipelineTag !== 'all') url.searchParams.set('pipeline_tag', pipelineTag);

      // Apply multiple Hugging Face filter query params cleanly
      if (filterParam) {
        url.searchParams.append('filter', filterParam);
      }
      if (ggufOnly) {
        url.searchParams.append('filter', 'gguf');
      }

      url.searchParams.set('sort', sort);
      url.searchParams.set('direction', '-1');
      url.searchParams.set('limit', String(limit));
      url.searchParams.set('full', 'true');

      const upstream = await fetch(url.toString(), {
        method: 'GET',
        headers: buildHfHeaders(),
        signal: AbortSignal.timeout(10000),
      });

      if (!upstream.ok) {
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: `Hugging Face Hub returned HTTP ${upstream.status}`,
          models: [],
          connected: false,
          source: 'huggingface-hub-api',
        });
        return;
      }

      const rawData = await upstream.json();
      const items = Array.isArray(rawData)
        ? rawData
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map(normalizeHfModelSummary)
        : [];

      res.json({
        connected: true,
        source: 'huggingface-hub-api',
        query: { search, author, pipelineTag, sort, limit, ggufOnly },
        fetchedAt: new Date().toISOString(),
        count: items.length,
        models: items,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach Hugging Face Hub API';
      res.status(502).json({
        connected: false,
        source: 'huggingface-hub-api',
        error: message,
        models: [],
      });
    }
  });

  app.get('/api/huggingface/models/*', async (req: Request, res: Response) => {
    const rawModelId = (req.params[0] ?? '').trim();
    if (!rawModelId || rawModelId.length > 160 || !HF_MODEL_ID_REGEX.test(rawModelId)) {
      res.status(400).json({ error: 'Invalid Hugging Face model ID format.' });
      return;
    }

    try {
      const safePath = rawModelId.split('/').map(encodeURIComponent).join('/');
      const url = new URL(`/api/models/${safePath}`, HF_BASE_URL);

      const upstream = await fetch(url.toString(), {
        method: 'GET',
        headers: buildHfHeaders(),
        signal: AbortSignal.timeout(10000),
      });

      if (!upstream.ok) {
        res.status(upstream.status === 404 ? 404 : 502).json({
          error: `Hugging Face Hub returned HTTP ${upstream.status} for ${rawModelId}`,
          connected: upstream.status === 404,
        });
        return;
      }

      const raw = (await upstream.json()) as Record<string, unknown>;
      const summary = normalizeHfModelSummary(raw);
      const siblings = Array.isArray(raw.siblings)
        ? (raw.siblings as Array<{ rfilename?: string; size?: number }>)
            .map((s) => ({
              filename: String(s.rfilename ?? ''),
              size: typeof s.size === 'number' ? s.size : null,
            }))
            .filter((s) => s.filename)
        : [];

      const ggufFiles = siblings.filter((s) => s.filename.toLowerCase().endsWith('.gguf'));

      res.json({
        connected: true,
        source: 'huggingface-hub-api',
        fetchedAt: new Date().toISOString(),
        model: {
          ...summary,
          fileCount: siblings.length,
          ggufFiles: ggufFiles.slice(0, 24),
          topFiles: siblings.slice(0, 16),
          config: raw.config && typeof raw.config === 'object' ? raw.config : null,
          sha: typeof raw.sha === 'string' ? raw.sha : null,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to inspect Hugging Face repository';
      res.status(502).json({ error: message, connected: false });
    }
  });

  app.get('/api/companion/files/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename ?? '');
    if (!ALLOWED_COMPANION_FILES.has(filename)) {
      res.status(404).json({ error: 'Companion file not found.' });
      return;
    }

    const resolvedPath = path.resolve(COMPANION_DIR, filename);
    if (!resolvedPath.startsWith(COMPANION_DIR + path.sep)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (!fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Companion file is missing.' });
      return;
    }

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.sendFile(resolvedPath);
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VULNAI server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VULNAI server:', err);
  process.exit(1);
});
