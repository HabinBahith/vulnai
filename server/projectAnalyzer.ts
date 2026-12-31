import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveStrictlyInside } from './zipSafe.js';

const execFileAsync = promisify(execFile);

export type VulnerabilityCategory = 'source_code' | 'secret' | 'dependency' | 'configuration';
export type SeverityLevel = 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';
export type ScannerId = 'vulnai-static' | 'semgrep' | 'gitleaks' | 'trivy' | 'bandit';

export interface ScannerAvailability {
  id: ScannerId;
  name: string;
  purpose: string;
  available: boolean;
  version: string | null;
  detail: string;
}

export interface ScannerExecutionResult {
  id: ScannerId;
  name: string;
  status: 'executed' | 'unavailable' | 'failed' | 'skipped';
  findingCount: number;
  durationMs: number | null;
  message: string;
}

export interface ProjectFindingRecord {
  id: string;
  projectId: string;
  ruleId: string;
  title: string;
  category: VulnerabilityCategory;
  severity: SeverityLevel;
  filePath: string;
  lineNumber: number;
  endLineNumber?: number;
  evidenceSnippet: string;
  scanner: ScannerId;
  scannerLabel: string;
  confidence: 'High' | 'Medium' | 'Low';
  verificationStatus: 'confirmed_scanner' | 'needs_review' | 'false_positive' | 'resolved';
  description: string;
  whyItMatters: string;
  recommendedFix: string;
  suggestedCode: string;
  isRedacted?: boolean;
  detectedAt: string;
}

export interface ProjectFileEntry {
  path: string;
  sizeBytes: number;
  language: string;
  isManifest: boolean;
  isConfig: boolean;
}

export interface ProjectMetadata {
  id: string;
  name: string;
  originalFileName: string;
  uploadedAt: string;
  totalSizeBytes: number;
  fileCount: number;
  skippedExcluded: number;
  skippedUnsafe: Array<{ entry: string; reason: string }>;
  languages: Array<{ name: string; files: number; percentage: number }>;
  manifests: string[];
  configFiles: string[];
  files: ProjectFileEntry[];
  isDemoSample: boolean;
  workspaceDir: string;
}

export interface ProjectScanResponse {
  projectId: string;
  scannedAt: string;
  complete: boolean;
  filesAnalyzed: number;
  scanners: ScannerExecutionResult[];
  findings: ProjectFindingRecord[];
  severityCounts: Record<SeverityLevel, number>;
  categoryCounts: Record<VulnerabilityCategory, number>;
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  '.py': 'Python',
  '.pyw': 'Python',
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.jsx': 'JavaScript',
  '.ts': 'TypeScript',
  '.mts': 'TypeScript',
  '.cts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.java': 'Java',
  '.kt': 'Kotlin',
  '.c': 'C',
  '.h': 'C/C++ Header',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.cxx': 'C++',
  '.hpp': 'C++',
  '.php': 'PHP',
  '.go': 'Go',
  '.rs': 'Rust',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.css': 'CSS',
  '.scss': 'CSS',
  '.sql': 'SQL',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.yml': 'YAML',
  '.yaml': 'YAML',
  '.json': 'JSON',
  '.toml': 'TOML',
  '.xml': 'XML',
  '.tf': 'Terraform',
  '.tfvars': 'Terraform',
  '.ini': 'Config',
  '.cfg': 'Config',
  '.conf': 'Config',
  '.md': 'Markdown',
  '.txt': 'Text',
  '.gradle': 'Gradle',
};

const MANIFEST_FILES = new Set([
  'package.json',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'requirements.txt',
  'pyproject.toml',
  'pipfile',
  'pipfile.lock',
  'poetry.lock',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'cargo.toml',
  'cargo.lock',
  'go.mod',
  'go.sum',
  'composer.json',
  'composer.lock',
]);

const CONFIG_PATTERNS = [
  /^dockerfile(\..+)?$/i,
  /^docker-compose(\..+)?\.ya?ml$/i,
  /^compose(\..+)?\.ya?ml$/i,
  /^\.env(\..+)?$/i,
  /nginx\.conf$/i,
  /\.tf$/i,
  /\.tfvars$/i,
  /security.*\.json$/i,
  /settings\.py$/i,
  /config\.(js|ts|json|ya?ml|toml|py)$/i,
  /tsconfig\.json$/i,
  /vite\.config\.(js|ts|mjs)$/i,
  /next\.config\.(js|ts|mjs)$/i,
  /deployment.*\.ya?ml$/i,
  /kubernetes.*\.ya?ml$/i,
];

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.pdf', '.zip', '.tar', '.gz',
  '.7z', '.rar', '.exe', '.dll', '.so', '.dylib', '.bin', '.woff', '.woff2', '.ttf',
  '.mp3', '.mp4', '.mov', '.avi', '.sqlite', '.db', '.pyc', '.class', '.jar', '.o',
]);

export function detectLanguage(relPath: string): string {
  const base = path.posix.basename(relPath);
  const lower = base.toLowerCase();
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'Docker';
  if (lower.startsWith('docker-compose') || lower.startsWith('compose.y')) return 'Docker';
  if (lower === '.env' || lower.startsWith('.env.')) return 'Env Config';
  const ext = path.posix.extname(lower);
  return LANGUAGE_BY_EXT[ext] ?? 'Other';
}

export function isManifestFile(relPath: string): boolean {
  const base = path.posix.basename(relPath).toLowerCase();
  return MANIFEST_FILES.has(base);
}

export function isConfigFile(relPath: string): boolean {
  const base = path.posix.basename(relPath);
  return CONFIG_PATTERNS.some((re) => re.test(base));
}

export function isProbablyTextFile(buffer: Buffer, relPath: string): boolean {
  const ext = path.posix.extname(relPath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) return false;
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return false;
  }
  return true;
}

/**
 * Redacts likely secret values so full credentials never appear in findings, reports, or AI prompts.
 */
export function redactSecretLine(line: string): { redacted: string; didRedact: boolean } {
  let didRedact = false;
  let out = line;

  // Private key blocks
  if (/BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(out)) {
    return { redacted: '-----BEGIN [REDACTED] PRIVATE KEY-----', didRedact: true };
  }

  // Known token prefixes (AWS, OpenAI, GitHub, Slack, Google, Stripe)
  out = out.replace(
    /\b(AKIA[0-9A-Z]{4})[0-9A-Z]{12}\b/g,
    (_m, prefix: string) => {
      didRedact = true;
      return `${prefix}[REDACTED]`;
    }
  );
  out = out.replace(
    /\b(sk-|ghp_|gho_|ghu_|github_pat_|xox[baprs]-|AIza|pk_live_|sk_live_)([A-Za-z0-9_\-.]{6,})\b/g,
    (_m, prefix: string, rest: string) => {
      didRedact = true;
      return `${prefix}${rest.slice(0, 2)}[REDACTED]`;
    }
  );

  // Database URI passwords: scheme://user:password@host
  out = out.replace(
    /((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/]+:)([^@\s'"]+)(@)/gi,
    (_m, before: string, _pw: string, after: string) => {
      didRedact = true;
      return `${before}[REDACTED]${after}`;
    }
  );

  // Assigned secrets: password = "...", api_key: "...", ENV SECRET_KEY=...
  out = out.replace(
    /((?:password|passwd|pwd|secret(?:[_-]?key)?|api[_-]?key|access[_-]?token|auth[_-]?token|jwt[_-]?secret|client[_-]?secret|private[_-]?key)\s*[:=]\s*)(["']?)([^"'\s,;}#]{6,})(\2)/gi,
    (_m, lead: string, quote: string, value: string, endQuote: string) => {
      const lowerVal = value.toLowerCase();
      if (
        lowerVal.startsWith('process.env') ||
        lowerVal.startsWith('os.getenv') ||
        lowerVal.startsWith('os.environ') ||
        lowerVal.startsWith('${') ||
        lowerVal.includes('your_') ||
        lowerVal.includes('example') ||
        lowerVal.includes('changeme') ||
        lowerVal === '<redacted>' ||
        value.includes('[REDACTED]')
      ) {
        return _m;
      }
      didRedact = true;
      const preview = value.length > 4 ? `${value.slice(0, 2)}***` : '***';
      return `${lead}${quote}${preview}[REDACTED]${endQuote}`;
    }
  );

  return { redacted: out, didRedact };
}

export function buildProjectMetadata(
  id: string,
  name: string,
  originalFileName: string,
  workspaceDir: string,
  extractedFiles: string[],
  skippedExcluded: number,
  skippedUnsafe: Array<{ entry: string; reason: string }>,
  isDemoSample = false
): ProjectMetadata {
  const files: ProjectFileEntry[] = [];
  const langCounts = new Map<string, number>();
  const manifests: string[] = [];
  const configFiles: string[] = [];
  let totalSizeBytes = 0;

  for (const rel of extractedFiles.sort()) {
    const abs = resolveStrictlyInside(workspaceDir, rel);
    if (!abs) continue;
    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(abs).size;
    } catch {
      continue;
    }
    totalSizeBytes += sizeBytes;
    const language = detectLanguage(rel);
    const isManifest = isManifestFile(rel);
    const isConfig = isConfigFile(rel);
    if (isManifest) manifests.push(rel);
    if (isConfig) configFiles.push(rel);
    if (language !== 'Other' && language !== 'Text' && language !== 'Markdown') {
      langCounts.set(language, (langCounts.get(language) ?? 0) + 1);
    }
    files.push({ path: rel, sizeBytes, language, isManifest, isConfig });
  }

  const countedTotal = Array.from(langCounts.values()).reduce((a, b) => a + b, 0) || 1;
  const languages = Array.from(langCounts.entries())
    .map(([langName, count]) => ({
      name: langName,
      files: count,
      percentage: Math.round((count / countedTotal) * 100),
    }))
    .sort((a, b) => b.files - a.files);

  return {
    id,
    name,
    originalFileName,
    uploadedAt: new Date().toISOString(),
    totalSizeBytes,
    fileCount: files.length,
    skippedExcluded,
    skippedUnsafe,
    languages,
    manifests,
    configFiles,
    files,
    isDemoSample,
    workspaceDir,
  };
}

// Temporary workspace registry (in-memory, cleaned on delete or TTL)
export const WORKSPACE_ROOT = path.join(os.tmpdir(), 'vulnai-projects');
const projectStore = new Map<string, ProjectMetadata>();

export function saveProject(meta: ProjectMetadata): void {
  projectStore.set(meta.id, meta);
}

export function getProject(projectId: string): ProjectMetadata | undefined {
  return projectStore.get(projectId);
}

export async function deleteProject(projectId: string): Promise<boolean> {
  const meta = projectStore.get(projectId);
  projectStore.delete(projectId);
  const safeDir = resolveStrictlyInside(WORKSPACE_ROOT, projectId);
  if (safeDir) {
    try {
      await fs.promises.rm(safeDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
  return Boolean(meta);
}

export function createProjectWorkspace(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, '');
  const dir = path.resolve(WORKSPACE_ROOT, safeId);
  if (!dir.startsWith(path.resolve(WORKSPACE_ROOT) + path.sep)) {
    throw new Error('Invalid project workspace ID.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function newProjectId(): string {
  return `proj_${crypto.randomBytes(6).toString('hex')}`;
}

interface StaticPatternRule {
  id: string;
  title: string;
  category: VulnerabilityCategory;
  severity: SeverityLevel;
  confidence: 'High' | 'Medium' | 'Low';
  extensions?: string[];
  filenameMatch?: RegExp;
  pattern: RegExp;
  description: string;
  whyItMatters: string;
  recommendedFix: string;
  suggestedCode: string;
  redact?: boolean;
}

const STATIC_RULES: StaticPatternRule[] = [
  // --- A. Source Code Vulnerabilities ---
  {
    id: 'SRC-SQLI-01',
    title: 'Potential SQL injection via string concatenation or interpolation',
    category: 'source_code',
    severity: 'Critical',
    confidence: 'High',
    extensions: ['.js', '.ts', '.tsx', '.jsx', '.php', '.java', '.go', '.rb', '.cs'],
    pattern: /(?:SELECT|INSERT|UPDATE|DELETE)\s+.+(?:\+\s*[a-zA-Z_]|\$\{|\{[^}]+\})/i,
    description: 'Database query text appears to embed dynamic variables directly using string concatenation or formatting.',
    whyItMatters: 'Untrusted input can break out of data context and alter query logic, exposing or modifying database records.',
    recommendedFix: 'Switch to parameterized queries / prepared statements with bound parameters.',
    suggestedCode: `// Parameterized query example\nconst result = await db.query(\n  'SELECT id, username, role FROM users WHERE username = $1',\n  [username]\n);`,
  },
  {
    id: 'SRC-SQLI-02',
    title: 'Python f-string or format() inside SQL execute call',
    category: 'source_code',
    severity: 'Critical',
    confidence: 'High',
    extensions: ['.py'],
    pattern: /\.execute\s*\(\s*(?:f["']|["'][^"']+["']\s*\.format\(|["'][^"']+%s["']\s*%)/i,
    description: 'A Python database cursor executes a formatted SQL string rather than passing parameters as a separate tuple.',
    whyItMatters: 'Crafted request parameters can manipulate SQL statements directly.',
    recommendedFix: 'Pass SQL placeholders and a parameter tuple to cursor.execute().',
    suggestedCode: `cursor.execute(\n    "SELECT id, role FROM users WHERE username = ?",\n    (username,)\n)`,
  },
  {
    id: 'SRC-CMD-01',
    title: 'Shell command injection risk (subprocess shell=True / os.system)',
    category: 'source_code',
    severity: 'Critical',
    confidence: 'High',
    extensions: ['.py'],
    pattern: /(?:os\.system\s*\(|subprocess\.(?:run|Popen|call|check_output)\s*\([^)]*shell\s*=\s*True)/,
    description: 'Code invokes an operating system shell with command strings, enabling shell metacharacter injection.',
    whyItMatters: 'Attackers who influence command arguments can execute arbitrary commands on the host.',
    recommendedFix: 'Pass an argument list with shell=False and strictly validate user input.',
    suggestedCode: `subprocess.run(\n    ["ls", "-la", safe_target],\n    shell=False,\n    check=True\n)`,
  },
  {
    id: 'SRC-CMD-02',
    title: 'Interpolated shell command execution (child_process.exec / system)',
    category: 'source_code',
    severity: 'Critical',
    confidence: 'High',
    extensions: ['.js', '.ts', '.tsx', '.jsx', '.php', '.c', '.cpp'],
    pattern: /\b(?:exec|execSync|shell_exec|passthru)\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+|\$[a-zA-Z_])/,
    description: 'Dynamic input is interpolated or concatenated into a shell execution call.',
    whyItMatters: 'Shell separators such as ;, &&, or | allow arbitrary OS command execution.',
    recommendedFix: 'Use execFile or spawn with shell disabled and pass arguments as an array.',
    suggestedCode: `import { execFile } from 'node:child_process';\nexecFile('tar', ['-czf', outputPath, safeEntry], { shell: false }, cb);`,
  },
  {
    id: 'SRC-XSS-01',
    title: 'Unsafe raw HTML rendering sink',
    category: 'source_code',
    severity: 'High',
    confidence: 'High',
    extensions: ['.js', '.ts', '.tsx', '.jsx', '.html', '.htm', '.php'],
    pattern: /(?:dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\(|v-html\s*=)/,
    description: 'Markup is injected directly into the DOM without framework text escaping.',
    whyItMatters: 'Untrusted HTML can execute attacker-controlled JavaScript inside user sessions.',
    recommendedFix: 'Render plain text via safe bindings or sanitize untrusted HTML with a strict allowlist sanitizer.',
    suggestedCode: `// Safe JSX text binding\n<div>{commentText}</div>`,
  },
  {
    id: 'SRC-DESER-01',
    title: 'Insecure deserialization (pickle / unsafe yaml.load / unserialize)',
    category: 'source_code',
    severity: 'Critical',
    confidence: 'High',
    extensions: ['.py', '.php', '.java'],
    pattern: /\b(?:pickle\.loads?\s*\(|cPickle\.loads?\s*\(|yaml\.load\s*\([^)]*(?!Loader\s*=\s*yaml\.SafeLoader)|unserialize\s*\(|new\s+ObjectInputStream\s*\()/,
    description: 'Untrusted data is deserialized using an unsafe loader that can instantiate arbitrary objects.',
    whyItMatters: 'Unsafe deserialization frequently leads to remote code execution.',
    recommendedFix: 'Use JSON or yaml.safe_load() for data exchange instead of arbitrary object deserialization.',
    suggestedCode: `import yaml\ndata = yaml.safe_load(raw_yaml_text)`,
  },
  {
    id: 'SRC-EVAL-01',
    title: 'Dynamic code execution via eval() or Function()',
    category: 'source_code',
    severity: 'High',
    confidence: 'Medium',
    extensions: ['.py', '.js', '.ts', '.jsx', '.tsx', '.php'],
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\(|exec\s*\(\s*[a-zA-Z_])/,
    description: 'Runtime code evaluation parses strings as executable instructions.',
    whyItMatters: 'If any portion of the evaluated string is user-controlled, attackers achieve arbitrary code execution.',
    recommendedFix: 'Replace dynamic evaluation with structured parsing (e.g., JSON.parse or ast.literal_eval).',
    suggestedCode: `// Replace eval() with safe structured parsing\nconst parsed = JSON.parse(rawPayload);`,
  },
  {
    id: 'SRC-PATH-01',
    title: 'Potential path traversal in file system access',
    category: 'source_code',
    severity: 'High',
    confidence: 'Medium',
    extensions: ['.py', '.js', '.ts', '.go', '.php', '.java'],
    pattern: /(?:path\.join\s*\([^)]*(?:req\.|request\.|params\.|query\.|filename|user)|open\s*\(\s*(?:f["']|["'][^"']*["']\s*\+)|sendFile\s*\([^)]*req\.)/i,
    description: 'A file path is built from dynamic input without an apparent base-directory boundary check.',
    whyItMatters: 'Sequences like ../ can escape the intended directory and read or overwrite sensitive files.',
    recommendedFix: 'Resolve the canonical path and verify it stays strictly inside the base directory before access.',
    suggestedCode: `const resolved = path.resolve(baseDir, requestedName);\nif (!resolved.startsWith(path.resolve(baseDir) + path.sep)) {\n  throw new Error('Invalid file path');\n}`,
  },
  {
    id: 'SRC-CRYPTO-01',
    title: 'Weak cryptographic hash algorithm (MD5 / SHA-1)',
    category: 'source_code',
    severity: 'Medium',
    confidence: 'High',
    extensions: ['.py', '.js', '.ts', '.java', '.php', '.go', '.rs', '.c', '.cpp'],
    pattern: /(?:createHash\s*\(\s*['"](?:md5|sha1)['"]|hashlib\.(?:md5|sha1)\s*\(|\bmd5\s*\(|\bsha1\s*\()/i,
    description: 'MD5 or SHA-1 is used for hashing; both are unsuitable for password storage or collision-sensitive security checks.',
    whyItMatters: 'Fast weak hashes allow rapid offline cracking and collision attacks.',
    recommendedFix: 'Use Argon2id, bcrypt, or scrypt for passwords and SHA-256/SHA-512 for integrity checks.',
    suggestedCode: `import crypto from 'node:crypto';\nconst salt = crypto.randomBytes(16).toString('hex');\nconst hash = crypto.scryptSync(password, salt, 64).toString('hex');`,
  },
  {
    id: 'SRC-RAND-01',
    title: 'Predictable random number generator in security context',
    category: 'source_code',
    severity: 'Medium',
    confidence: 'Medium',
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.py'],
    pattern: /(?:Math\.random\s*\(\s*\)|random\.(?:random|randint|choice)\s*\()/,
    description: 'A non-cryptographic pseudo-random generator was detected.',
    whyItMatters: 'Tokens, OTP codes, or session IDs generated with Math.random()/random can be predicted.',
    recommendedFix: 'Use crypto.randomBytes / crypto.randomUUID (Node) or secrets.token_urlsafe (Python).',
    suggestedCode: `import secrets\ntoken = secrets.token_urlsafe(32)`,
  },
  {
    id: 'SRC-TLS-01',
    title: 'TLS certificate verification disabled',
    category: 'source_code',
    severity: 'High',
    confidence: 'High',
    extensions: ['.py', '.js', '.ts', '.go', '.java', '.php'],
    pattern: /(?:verify\s*=\s*False|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|CURLOPT_SSL_VERIFYPEER\s*,\s*false)/i,
    description: 'Outbound HTTPS request explicitly disables certificate validation.',
    whyItMatters: 'Attackers on the network can intercept or modify traffic without triggering an error.',
    recommendedFix: 'Enable TLS verification by default and configure a proper CA bundle if using internal certificates.',
    suggestedCode: `response = requests.get(url, verify=True, timeout=10)`,
  },
  {
    id: 'SRC-AUTH-01',
    title: 'Missing JWT verification or debug auth bypass',
    category: 'source_code',
    severity: 'High',
    confidence: 'Medium',
    extensions: ['.py', '.js', '.ts', '.go', '.java'],
    pattern: /(?:verify_signature["']?\s*[:=]\s*False|jwt\.decode\([^)]*options\s*=\s*\{[^}]*False|algorithms\s*=\s*\[\s*["']none["']\s*\])/i,
    description: 'Token verification appears disabled or accepts the unsigned "none" algorithm.',
    whyItMatters: 'Callers can forge arbitrary identity claims and bypass authentication.',
    recommendedFix: 'Always enforce explicit signature verification and an allowlist of strong algorithms (e.g., HS256/RS256).',
    suggestedCode: `payload = jwt.decode(token, signing_key, algorithms=["RS256"])`,
  },
  {
    id: 'SRC-C-BUF-01',
    title: 'Unsafe C/C++ buffer function (strcpy / sprintf / gets)',
    category: 'source_code',
    severity: 'High',
    confidence: 'High',
    extensions: ['.c', '.cpp', '.cc', '.cxx', '.h', '.hpp'],
    pattern: /\b(?:gets|strcpy|strcat|sprintf|vsprintf)\s*\(/,
    description: 'Legacy C library function performs unbounded memory writes without destination size checks.',
    whyItMatters: 'Oversized inputs can corrupt adjacent stack/heap memory and cause crashes or code execution.',
    recommendedFix: 'Use bounded equivalents such as fgets, strncpy/strlcpy, or snprintf.',
    suggestedCode: `snprintf(buffer, sizeof(buffer), "%s", user_input);`,
  },
  {
    id: 'SRC-CORS-01',
    title: 'Overly permissive wildcard CORS configuration',
    category: 'source_code',
    severity: 'Medium',
    confidence: 'Medium',
    extensions: ['.py', '.js', '.ts', '.go', '.java', '.php'],
    pattern: /(?:allow_origins\s*=\s*\[\s*["']\*["']\s*\]|Access-Control-Allow-Origin["']?\s*[:=,]\s*["']\*["']|origin\s*:\s*true)/i,
    description: 'Cross-origin policy allows any website origin to read responses from this service.',
    whyItMatters: 'If paired with authenticated APIs or local services, untrusted websites may read sensitive data.',
    recommendedFix: 'Restrict allowed origins to an explicit allowlist of trusted application origins.',
    suggestedCode: `allow_origins=["https://app.example.com"]`,
  },

  // --- B. Secret Detection (ALWAYS REDACTED) ---
  {
    id: 'SEC-AWS-01',
    title: 'Exposed AWS access key identifier',
    category: 'secret',
    severity: 'Critical',
    confidence: 'High',
    redact: true,
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
    description: 'An AWS-formatted access key identifier was found hardcoded in project files.',
    whyItMatters: 'Committed cloud keys can be scraped and abused for unauthorized cloud access.',
    recommendedFix: 'Revoke and rotate the key immediately, then load credentials via IAM roles or environment variables.',
    suggestedCode: `import os\naws_key = os.environ["AWS_ACCESS_KEY_ID"]`,
  },
  {
    id: 'SEC-KEY-01',
    title: 'Embedded private key block detected',
    category: 'secret',
    severity: 'Critical',
    confidence: 'High',
    redact: true,
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    description: 'A private cryptographic key header is stored inside the repository.',
    whyItMatters: 'Anyone with read access to the codebase can impersonate the server or decrypt protected data.',
    recommendedFix: 'Remove the key file from source control, rotate certificates, and inject keys securely at runtime.',
    suggestedCode: `# Store private keys outside the repo and pass via secret mount\nPRIVATE_KEY_PATH=/run/secrets/app_private_key.pem`,
  },
  {
    id: 'SEC-TOKEN-01',
    title: 'Hardcoded API token or cloud service key',
    category: 'secret',
    severity: 'Critical',
    confidence: 'High',
    redact: true,
    pattern: /\b(?:sk-[A-Za-z0-9_\-]{18,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|sk_live_[A-Za-z0-9]{16,})\b/,
    description: 'A high-confidence provider API token pattern appears in source or config files (value redacted).',
    whyItMatters: 'Leaked provider tokens allow unauthorized API usage, data exfiltration, or billing abuse.',
    recommendedFix: 'Revoke the exposed token, remove it from git history, and load from environment secrets.',
    suggestedCode: `const apiKey = process.env.SERVICE_API_KEY;\nif (!apiKey) throw new Error('SERVICE_API_KEY is required');`,
  },
  {
    id: 'SEC-PASS-01',
    title: 'Hardcoded password or secret assignment',
    category: 'secret',
    severity: 'High',
    confidence: 'Medium',
    redact: true,
    pattern: /(?:password|passwd|secret_key|jwt_secret|db_password|api_secret|client_secret)\s*[:=]\s*["'][^"'\s]{8,}["']/i,
    description: 'A credential-like variable is assigned a literal string value (redacted in report output).',
    whyItMatters: 'Embedded credentials are shared with every developer, build artifact, and backup copy.',
    recommendedFix: 'Move secret values into environment variables or a managed secret store.',
    suggestedCode: `SECRET_KEY = os.environ["SECRET_KEY"]`,
  },
  {
    id: 'SEC-DBURI-01',
    title: 'Database connection string with embedded credentials',
    category: 'secret',
    severity: 'Critical',
    confidence: 'High',
    redact: true,
    pattern: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/'"]+:[^@\s'"]+@/i,
    description: 'A database URL embeds a username and password directly in the file (password redacted).',
    whyItMatters: 'Exposed connection strings grant direct access to backend data stores.',
    recommendedFix: 'Inject DATABASE_URL solely via runtime environment variables.',
    suggestedCode: `DATABASE_URL=postgresql://app_user@db-host:5432/appdb`,
  },

  // --- D. Configuration Analysis ---
  {
    id: 'CFG-DOCKER-01',
    title: 'Container runs as root (explicit USER root)',
    category: 'configuration',
    severity: 'Medium',
    confidence: 'High',
    filenameMatch: /^dockerfile/i,
    pattern: /^\s*USER\s+root\s*$/i,
    description: 'The Dockerfile explicitly switches execution to the root user.',
    whyItMatters: 'A container breakout or app exploit gains root privileges inside the container namespace.',
    recommendedFix: 'Create and switch to a dedicated non-root user for runtime processes.',
    suggestedCode: `RUN addgroup --system app && adduser --system --ingroup app app\nUSER app`,
  },
  {
    id: 'CFG-DOCKER-02',
    title: 'Unpinned Docker base image tag (:latest)',
    category: 'configuration',
    severity: 'Low',
    confidence: 'High',
    filenameMatch: /^dockerfile/i,
    pattern: /^\s*FROM\s+[^\s]+:latest\b/i,
    description: 'The base image uses the mutable :latest tag.',
    whyItMatters: 'Unpinned base images break reproducible builds and can introduce unexpected vulnerable layers.',
    recommendedFix: 'Pin the base image to an explicit version tag or SHA-256 digest.',
    suggestedCode: `FROM python:3.12-slim@sha256:<digest>`,
  },
  {
    id: 'CFG-DOCKER-03',
    title: 'Secret or password passed via Dockerfile ENV/ARG',
    category: 'configuration',
    severity: 'High',
    confidence: 'High',
    redact: true,
    filenameMatch: /^dockerfile/i,
    pattern: /^\s*(?:ENV|ARG)\s+[A-Z0-9_]*(?:PASSWORD|SECRET|API_KEY|TOKEN)[A-Z0-9_]*\s*[=\s]+\S+/i,
    description: 'Sensitive variables set in ENV/ARG layers are permanently baked into image metadata.',
    whyItMatters: 'Anyone inspecting docker history or image layers can recover the secret.',
    recommendedFix: 'Pass secrets at container runtime or via BuildKit secret mounts (--mount=type=secret).',
    suggestedCode: `RUN --mount=type=secret,id=api_key ./build.sh`,
  },
  {
    id: 'CFG-DOCKER-04',
    title: 'Overly permissive chmod 777 in Dockerfile',
    category: 'configuration',
    severity: 'Medium',
    confidence: 'High',
    filenameMatch: /^dockerfile/i,
    pattern: /chmod\s+(?:-R\s+)?777\b/,
    description: 'World-writable permissions (777) are applied inside the image.',
    whyItMatters: 'Any unprivileged user or compromised process can alter executable files or configs.',
    recommendedFix: 'Grant least-privilege ownership and permissions (e.g., 755 for dirs, 644/640 for files).',
    suggestedCode: `RUN chmod 750 /app && chown -R app:app /app`,
  },
  {
    id: 'CFG-COMPOSE-01',
    title: 'Privileged container enabled in Compose',
    category: 'configuration',
    severity: 'Critical',
    confidence: 'High',
    filenameMatch: /^(?:docker-)?compose.*\.ya?ml$/i,
    pattern: /^\s*privileged\s*:\s*true\b/i,
    description: 'Container runs in privileged mode with nearly full host kernel capabilities.',
    whyItMatters: 'Compromising the container can lead directly to host takeover.',
    recommendedFix: 'Remove privileged: true and grant only strictly required Linux capabilities.',
    suggestedCode: `cap_drop:\n  - ALL`,
  },
  {
    id: 'CFG-COMPOSE-02',
    title: 'Docker socket mounted inside container',
    category: 'configuration',
    severity: 'Critical',
    confidence: 'High',
    filenameMatch: /^(?:docker-)?compose.*\.ya?ml$/i,
    pattern: /\/var\/run\/docker\.sock/,
    description: 'Mounting the Docker daemon socket grants host-equivalent control over containers.',
    whyItMatters: 'Any process inside the container can launch privileged host containers.',
    recommendedFix: 'Remove the socket mount unless strictly required, or use a restricted read-only proxy.',
    suggestedCode: `# Avoid mounting /var/run/docker.sock into application containers`,
  },
  {
    id: 'CFG-DEBUG-01',
    title: 'Debug mode enabled in configuration',
    category: 'configuration',
    severity: 'Medium',
    confidence: 'Medium',
    filenameMatch: /(?:settings\.py|\.env|config\.)/i,
    pattern: /\bDEBUG\s*[:=]\s*(?:True|true|1|"true"|'true')\b/,
    description: 'Application debug mode appears enabled in configuration.',
    whyItMatters: 'Debug pages often leak stack traces, environment variables, and internal paths.',
    recommendedFix: 'Disable DEBUG in production and control it via environment configuration defaulting to false.',
    suggestedCode: `DEBUG = os.getenv("DEBUG", "false").lower() == "true"`,
  },
  {
    id: 'CFG-TF-01',
    title: 'Open 0.0.0.0/0 network ingress rule in Terraform',
    category: 'configuration',
    severity: 'High',
    confidence: 'Medium',
    extensions: ['.tf', '.tfvars'],
    pattern: /["']0\.0\.0\.0\/0["']/,
    description: 'Network access rule permits traffic from the entire public internet.',
    whyItMatters: 'Exposing admin or database ports (22, 3389, 5432) broadly invites automated intrusion.',
    recommendedFix: 'Restrict CIDR blocks to corporate VPN or bastion subnet ranges.',
    suggestedCode: `cidr_blocks = ["10.0.0.0/8"]`,
  },
];

// Lightweight manifest vulnerability checks (clearly labeled as static manifest advisories)
const KNOWN_RISKY_PACKAGES: Record<string, { below: string; advisory: string; severity: SeverityLevel; fix: string }> = {
  lodash: { below: '4.17.21', advisory: 'Prototype pollution & command injection in older lodash versions.', severity: 'High', fix: 'Upgrade lodash to >= 4.17.21.' },
  axios: { below: '1.6.0', advisory: 'CSRF/SSRF advisories affect older axios 0.x/1.x releases.', severity: 'Medium', fix: 'Upgrade axios to >= 1.6.0.' },
  express: { below: '4.19.2', advisory: 'Open redirect handling issue in Express prior to 4.19.2.', severity: 'Medium', fix: 'Upgrade express to >= 4.19.2.' },
  jsonwebtoken: { below: '9.0.0', advisory: 'Key confusion and verification issues in jsonwebtoken < 9.0.0.', severity: 'High', fix: 'Upgrade jsonwebtoken to >= 9.0.0.' },
  pyyaml: { below: '6.0.1', advisory: 'Older PyYAML versions had unsafe loader defaults and DoS issues.', severity: 'High', fix: 'Upgrade PyYAML to >= 6.0.1 and use safe_load().' },
  flask: { below: '2.3.0', advisory: 'Cookie handling and session advisories in legacy Flask releases.', severity: 'Medium', fix: 'Upgrade Flask to >= 2.3.0.' },
  django: { below: '4.2.0', advisory: 'Legacy Django versions may lack current security patches.', severity: 'High', fix: 'Upgrade Django to an active LTS release (>= 4.2.x).' },
  requests: { below: '2.31.0', advisory: 'Proxy-Authorization header leak fixed in requests 2.31.0.', severity: 'Medium', fix: 'Upgrade requests to >= 2.31.0.' },
  cryptography: { below: '41.0.0', advisory: 'Multiple memory safety and OpenSSL fixes in newer releases.', severity: 'High', fix: 'Upgrade cryptography to >= 41.0.0.' },
  'log4j-core': { below: '2.17.1', advisory: 'Remote code execution (Log4Shell) in Log4j 2.0–2.14.1.', severity: 'Critical', fix: 'Upgrade log4j-core to >= 2.17.1.' },
  fastjson: { below: '1.2.83', advisory: 'AutoType deserialization RCE in older fastjson versions.', severity: 'Critical', fix: 'Upgrade fastjson to >= 1.2.83 or migrate to Jackson.' },
};

function compareSimpleVersion(found: string, target: string): number {
  const a = found.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const b = target.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function scanManifestContent(
  projectId: string,
  relPath: string,
  content: string,
  detectedAt: string
): ProjectFindingRecord[] {
  const findings: ProjectFindingRecord[] = [];
  const base = path.posix.basename(relPath).toLowerCase();
  const lines = content.split('\n');

  if (base === 'package.json') {
    try {
      const pkg = JSON.parse(content) as Record<string, unknown>;
      const sections = ['dependencies', 'devDependencies'] as const;
      for (const section of sections) {
        const deps = pkg[section];
        if (!deps || typeof deps !== 'object') continue;
        for (const [depName, depVersionRaw] of Object.entries(deps as Record<string, unknown>)) {
          const depVersion = String(depVersionRaw ?? '');
          const lineIdx = lines.findIndex((l) => l.includes(`"${depName}"`));
          const lineNumber = lineIdx >= 0 ? lineIdx + 1 : 1;

          if (depVersion === '*' || depVersion === 'latest') {
            findings.push({
              id: `${projectId}-DEP-${crypto.randomBytes(3).toString('hex')}`,
              projectId,
              ruleId: 'DEP-UNPIN-01',
              title: `Unpinned dependency version: ${depName}`,
              category: 'dependency',
              severity: 'Low',
              filePath: relPath,
              lineNumber,
              evidenceSnippet: `"${depName}": "${depVersion}"`,
              scanner: 'vulnai-static',
              scannerLabel: 'VULNAI Static Rules',
              confidence: 'High',
              verificationStatus: 'confirmed_scanner',
              description: `Dependency "${depName}" uses "${depVersion}" instead of a pinned version range.`,
              whyItMatters: 'Unpinned versions reduce build reproducibility and increase supply-chain risk.',
              recommendedFix: 'Pin to an exact version or narrow semver range and commit a lockfile.',
              suggestedCode: `"${depName}": "^<verified-version>"`,
              detectedAt,
            });
            continue;
          }

          const known = KNOWN_RISKY_PACKAGES[depName.toLowerCase()];
          const verMatch = depVersion.match(/(\d+\.\d+(?:\.\d+)?)/);
          if (known && verMatch && compareSimpleVersion(verMatch[1], known.below) < 0) {
            findings.push({
              id: `${projectId}-DEP-${crypto.randomBytes(3).toString('hex')}`,
              projectId,
              ruleId: `DEP-${depName.toUpperCase().replace(/[^A-Z0-9]/g, '')}`,
              title: `Outdated / vulnerable dependency: ${depName}@${verMatch[1]}`,
              category: 'dependency',
              severity: known.severity,
              filePath: relPath,
              lineNumber,
              evidenceSnippet: `"${depName}": "${depVersion}"`,
              scanner: 'vulnai-static',
              scannerLabel: 'VULNAI Static Rules',
              confidence: 'Medium',
              verificationStatus: 'needs_review',
              description: `${known.advisory} (Static manifest version check; confirm full transitive graph with Trivy.)`,
              whyItMatters: 'Using known-vulnerable third-party libraries exposes the app to publicly documented exploits.',
              recommendedFix: known.fix,
              suggestedCode: `"${depName}": "^${known.below}"`,
              detectedAt,
            });
          }
        }
      }
      const scripts = pkg.scripts;
      if (scripts && typeof scripts === 'object') {
        for (const hook of ['preinstall', 'postinstall', 'install']) {
          const val = (scripts as Record<string, unknown>)[hook];
          if (typeof val === 'string' && /(?:curl|wget|bash\s+-c|powershell|nc\s)/i.test(val)) {
            const lineIdx = lines.findIndex((l) => l.includes(`"${hook}"`));
            findings.push({
              id: `${projectId}-DEP-${crypto.randomBytes(3).toString('hex')}`,
              projectId,
              ruleId: 'DEP-SCRIPT-01',
              title: `Suspicious lifecycle script (${hook})`,
              category: 'dependency',
              severity: 'High',
              filePath: relPath,
              lineNumber: lineIdx >= 0 ? lineIdx + 1 : 1,
              evidenceSnippet: `"${hook}": "${val.slice(0, 120)}"`,
              scanner: 'vulnai-static',
              scannerLabel: 'VULNAI Static Rules',
              confidence: 'High',
              verificationStatus: 'needs_review',
              description: `The npm "${hook}" script invokes network download or shell commands during install.`,
              whyItMatters: 'Install hooks execute automatically with developer/CI privileges.',
              recommendedFix: 'Review the script carefully and avoid fetching remote scripts during package installation.',
              suggestedCode: `// Remove remote download commands from "${hook}" lifecycle scripts`,
              detectedAt,
            });
          }
        }
      }
    } catch {
      // Invalid JSON manifest; ignore gracefully
    }
  } else if (base === 'requirements.txt' || base === 'pyproject.toml') {
    lines.forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) return;
      const match = line.match(/^["']?([a-zA-Z0-9._-]+)\s*(?:==|<=|<|~=)\s*([0-9]+(?:\.[0-9]+){1,2})/);
      if (match) {
        const pkgName = match[1].toLowerCase();
        const ver = match[2];
        const known = KNOWN_RISKY_PACKAGES[pkgName];
        if (known && compareSimpleVersion(ver, known.below) < 0) {
          findings.push({
            id: `${projectId}-DEP-${crypto.randomBytes(3).toString('hex')}`,
            projectId,
            ruleId: `DEP-${pkgName.toUpperCase().replace(/[^A-Z0-9]/g, '')}`,
            title: `Outdated / vulnerable Python package: ${match[1]}==${ver}`,
            category: 'dependency',
            severity: known.severity,
            filePath: relPath,
            lineNumber: idx + 1,
            evidenceSnippet: line.slice(0, 140),
            scanner: 'vulnai-static',
            scannerLabel: 'VULNAI Static Rules',
            confidence: 'Medium',
            verificationStatus: 'needs_review',
            description: `${known.advisory} (Static manifest version check; run Trivy for full CVE database lookup.)`,
            whyItMatters: 'Known vulnerabilities in Python dependencies can affect request handling, parsing, or crypto.',
            recommendedFix: known.fix,
            suggestedCode: `${match[1]}>=${known.below}`,
            detectedAt,
          });
        }
      }
    });
  } else if (base === 'pom.xml') {
    lines.forEach((rawLine, idx) => {
      const lower = rawLine.toLowerCase();
      for (const pkgName of ['log4j-core', 'fastjson']) {
        if (lower.includes(`<artifactid>${pkgName}</artifactid>`)) {
          const nearby = lines.slice(idx, idx + 4).join(' ');
          const verMatch = nearby.match(/<version>\s*(\d+\.\d+(?:\.\d+)?)\s*<\/version>/i);
          const known = KNOWN_RISKY_PACKAGES[pkgName];
          if (known && verMatch && compareSimpleVersion(verMatch[1], known.below) < 0) {
            findings.push({
              id: `${projectId}-DEP-${crypto.randomBytes(3).toString('hex')}`,
              projectId,
              ruleId: `DEP-${pkgName.toUpperCase().replace(/[^A-Z0-9]/g, '')}`,
              title: `Vulnerable Maven dependency: ${pkgName}:${verMatch[1]}`,
              category: 'dependency',
              severity: known.severity,
              filePath: relPath,
              lineNumber: idx + 1,
              evidenceSnippet: rawLine.trim(),
              scanner: 'vulnai-static',
              scannerLabel: 'VULNAI Static Rules',
              confidence: 'High',
              verificationStatus: 'confirmed_scanner',
              description: known.advisory,
              whyItMatters: 'Critical Java library flaws are actively targeted by automated scanners.',
              recommendedFix: known.fix,
              suggestedCode: `<version>${known.below}</version>`,
              detectedAt,
            });
          }
        }
      }
    });
  }

  return findings;
}

export function runBuiltInStaticScanner(meta: ProjectMetadata, detectedAt: string): {
  result: ScannerExecutionResult;
  findings: ProjectFindingRecord[];
} {
  const started = Date.now();
  const findings: ProjectFindingRecord[] = [];
  const seenKey = new Set<string>();

  for (const file of meta.files) {
    const abs = resolveStrictlyInside(meta.workspaceDir, file.path);
    if (!abs) continue;
    let buf: Buffer;
    try {
      buf = fs.readFileSync(abs);
    } catch {
      continue;
    }
    if (buf.length > 512 * 1024 || !isProbablyTextFile(buf, file.path)) continue;

    const text = buf.toString('utf8');
    if (file.isManifest) {
      findings.push(...scanManifestContent(meta.id, file.path, text, detectedAt));
    }

    const baseName = path.posix.basename(file.path);
    const ext = path.posix.extname(file.path).toLowerCase();
    const lines = text.split('\n');
    let hasDockerfileUser = false;

    if (/^dockerfile/i.test(baseName)) {
      hasDockerfileUser = lines.some((l) => /^\s*USER\s+(?!root\b)\S+/i.test(l));
      if (!hasDockerfileUser && lines.some((l) => /^\s*FROM\s+/i.test(l))) {
        findings.push({
          id: `${meta.id}-CFG-NOUSER-${crypto.randomBytes(3).toString('hex')}`,
          projectId: meta.id,
          ruleId: 'CFG-DOCKER-NOUSER',
          title: 'Dockerfile does not define a non-root USER',
          category: 'configuration',
          severity: 'Medium',
          filePath: file.path,
          lineNumber: 1,
          evidenceSnippet: lines.find((l) => /^\s*FROM\s+/i.test(l))?.trim() ?? 'FROM ...',
          scanner: 'vulnai-static',
          scannerLabel: 'VULNAI Static Rules',
          confidence: 'High',
          verificationStatus: 'confirmed_scanner',
          description: 'No non-root USER instruction was found in this Dockerfile.',
          whyItMatters: 'Containers default to UID 0 (root), increasing impact of any runtime compromise.',
          recommendedFix: 'Add a dedicated unprivileged user and switch to it with USER.',
          suggestedCode: `RUN useradd --system --create-home appuser\nUSER appuser`,
          detectedAt,
        });
      }
    }

    lines.forEach((rawLine, idx) => {
      const trimmed = rawLine.trim();
      if (!trimmed) return;
      // Ignore pure single-line comments for source rules (except secret detection!)
      const isComment = trimmed.startsWith('//') || (trimmed.startsWith('#') && !/^dockerfile/i.test(baseName) && !file.isConfig);

      for (const rule of STATIC_RULES) {
        if (isComment && rule.category !== 'secret') continue;
        if (rule.filenameMatch && !rule.filenameMatch.test(baseName)) continue;
        if (rule.extensions && !rule.extensions.includes(ext)) continue;
        if (!rule.pattern.test(rawLine)) continue;

        const dedupe = `${rule.id}::${file.path}::${idx + 1}`;
        if (seenKey.has(dedupe)) continue;
        seenKey.add(dedupe);

        const redactedInfo = redactSecretLine(trimmed);
        const snippet = redactedInfo.redacted.slice(0, 220);

        findings.push({
          id: `${meta.id}-${rule.id}-${crypto.randomBytes(3).toString('hex')}`,
          projectId: meta.id,
          ruleId: rule.id,
          title: rule.title,
          category: rule.category,
          severity: rule.severity,
          filePath: file.path,
          lineNumber: idx + 1,
          evidenceSnippet: snippet,
          scanner: 'vulnai-static',
          scannerLabel: 'VULNAI Static Rules',
          confidence: rule.confidence,
          verificationStatus: rule.confidence === 'High' ? 'confirmed_scanner' : 'needs_review',
          description: rule.description,
          whyItMatters: rule.whyItMatters,
          recommendedFix: rule.recommendedFix,
          suggestedCode: rule.suggestedCode,
          isRedacted: Boolean(rule.redact || redactedInfo.didRedact),
          detectedAt,
        });
      }
    });
  }

  return {
    result: {
      id: 'vulnai-static',
      name: 'VULNAI Static Rules',
      status: 'executed',
      findingCount: findings.length,
      durationMs: Date.now() - started,
      message: `Inspected ${meta.fileCount} files across source code, secrets, manifests, and configs.`,
    },
    findings,
  };
}

const CLI_SCANNER_DEFS: Array<{
  id: Exclude<ScannerId, 'vulnai-static'>;
  name: string;
  binary: string;
  versionArgs: string[];
  purpose: string;
}> = [
  { id: 'semgrep', name: 'Semgrep', binary: 'semgrep', versionArgs: ['--version'], purpose: 'Source-code static security analysis' },
  { id: 'gitleaks', name: 'Gitleaks', binary: 'gitleaks', versionArgs: ['version'], purpose: 'Exposed secrets and credential scanning' },
  { id: 'trivy', name: 'Trivy', binary: 'trivy', versionArgs: ['--version'], purpose: 'Dependency CVEs and IaC misconfigurations' },
  { id: 'bandit', name: 'Bandit', binary: 'bandit', versionArgs: ['--version'], purpose: 'Python-specific security analysis' },
];

export async function detectAvailableScanners(): Promise<ScannerAvailability[]> {
  const staticEntry: ScannerAvailability = {
    id: 'vulnai-static',
    name: 'VULNAI Static Rules',
    purpose: 'Built-in multi-language code, secret, manifest, and config scanner',
    available: true,
    version: '1.0',
    detail: 'Always available (no external binary required).',
  };

  const cliChecks = await Promise.all(
    CLI_SCANNER_DEFS.map(async (def): Promise<ScannerAvailability> => {
      try {
        const { stdout, stderr } = await execFileAsync(def.binary, def.versionArgs, {
          timeout: 4000,
          maxBuffer: 256 * 1024,
        });
        const firstLine = (stdout || stderr).trim().split('\n')[0]?.slice(0, 80) || 'installed';
        return {
          id: def.id,
          name: def.name,
          purpose: def.purpose,
          available: true,
          version: firstLine,
          detail: 'Binary detected on host PATH.',
        };
      } catch {
        return {
          id: def.id,
          name: def.name,
          purpose: def.purpose,
          available: false,
          version: null,
          detail: `${def.binary} is not installed in this environment.`,
        };
      }
    })
  );

  return [staticEntry, ...cliChecks];
}

function mapExternalSeverity(raw: string | undefined): SeverityLevel {
  const s = (raw ?? '').toLowerCase();
  if (s === 'critical' || s === 'error') return 'Critical';
  if (s === 'high') return 'High';
  if (s === 'medium' || s === 'warning') return 'Medium';
  if (s === 'low') return 'Low';
  return 'Info';
}

function toRelativeWorkspacePath(rawPath: string, workspaceDir: string): string {
  const resolved = path.resolve(rawPath);
  const base = path.resolve(workspaceDir);
  if (resolved.startsWith(base + path.sep)) {
    return path.relative(base, resolved).split(path.sep).join('/');
  }
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
}

async function runSemgrep(meta: ProjectMetadata, detectedAt: string): Promise<{ result: ScannerExecutionResult; findings: ProjectFindingRecord[] }> {
  const started = Date.now();
  try {
    const { stdout } = await execFileAsync(
      'semgrep',
      ['--json', '--quiet', '--no-git-ignore', '--config', 'auto', meta.workspaceDir],
      { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout || '{}') as { results?: Array<Record<string, unknown>> };
    const findings: ProjectFindingRecord[] = (data.results ?? []).slice(0, 200).map((item) => {
      const extra = (item.extra as Record<string, unknown> | undefined) ?? {};
      const start = (item.start as Record<string, unknown> | undefined) ?? {};
      const end = (item.end as Record<string, unknown> | undefined) ?? {};
      const rawLine = typeof extra.lines === 'string' ? extra.lines : '';
      const redacted = redactSecretLine(rawLine.trim().slice(0, 220));
      return {
        id: `${meta.id}-SEM-${crypto.randomBytes(3).toString('hex')}`,
        projectId: meta.id,
        ruleId: String(item.check_id ?? 'SEMGREP'),
        title: String(extra.message ?? item.check_id ?? 'Semgrep finding').slice(0, 120),
        category: 'source_code',
        severity: mapExternalSeverity(typeof extra.severity === 'string' ? extra.severity : undefined),
        filePath: toRelativeWorkspacePath(String(item.path ?? ''), meta.workspaceDir),
        lineNumber: typeof start.line === 'number' ? start.line : 1,
        endLineNumber: typeof end.line === 'number' ? end.line : undefined,
        evidenceSnippet: redacted.redacted,
        scanner: 'semgrep',
        scannerLabel: 'Semgrep',
        confidence: 'High',
        verificationStatus: 'confirmed_scanner',
        description: String(extra.message ?? 'Flagged by Semgrep static analysis.'),
        whyItMatters: 'Confirmed by Semgrep AST/pattern matching against the uploaded file.',
        recommendedFix: 'Review the flagged line and replace the unsafe pattern with a parameterized or escaped alternative.',
        suggestedCode: '// Review Semgrep rule documentation for the safe replacement.',
        isRedacted: redacted.didRedact,
        detectedAt,
      };
    });
    return {
      result: { id: 'semgrep', name: 'Semgrep', status: 'executed', findingCount: findings.length, durationMs: Date.now() - started, message: `Returned ${findings.length} findings.` },
      findings,
    };
  } catch (err) {
    return {
      result: { id: 'semgrep', name: 'Semgrep', status: 'failed', findingCount: 0, durationMs: Date.now() - started, message: err instanceof Error ? err.message.slice(0, 160) : 'Semgrep failed.' },
      findings: [],
    };
  }
}

async function runGitleaks(meta: ProjectMetadata, detectedAt: string): Promise<{ result: ScannerExecutionResult; findings: ProjectFindingRecord[] }> {
  const started = Date.now();
  const reportFile = path.join(os.tmpdir(), `vulnai-gitleaks-${crypto.randomBytes(6).toString('hex')}.json`);
  try {
    try {
      await execFileAsync(
        'gitleaks',
        ['detect', '--no-git', '--source', meta.workspaceDir, '--report-format', 'json', '--report-path', reportFile, '--redact'],
        { timeout: 45000, maxBuffer: 5 * 1024 * 1024 }
      );
    } catch {
      // gitleaks exits with code 1 when leaks are found; inspect reportFile if produced
    }
    if (!fs.existsSync(reportFile)) {
      return {
        result: { id: 'gitleaks', name: 'Gitleaks', status: 'executed', findingCount: 0, durationMs: Date.now() - started, message: 'No secrets reported.' },
        findings: [],
      };
    }
    const raw = JSON.parse(fs.readFileSync(reportFile, 'utf8') || '[]') as Array<Record<string, unknown>>;
    const findings: ProjectFindingRecord[] = (Array.isArray(raw) ? raw : []).slice(0, 200).map((item) => ({
      id: `${meta.id}-GL-${crypto.randomBytes(3).toString('hex')}`,
      projectId: meta.id,
      ruleId: String(item.RuleID ?? 'GITLEAKS'),
      title: String(item.Description ?? 'Exposed secret detected'),
      category: 'secret',
      severity: 'Critical',
      filePath: toRelativeWorkspacePath(String(item.File ?? ''), meta.workspaceDir),
      lineNumber: typeof item.StartLine === 'number' ? item.StartLine : 1,
      evidenceSnippet: String(item.Match ?? '[REDACTED]').slice(0, 180),
      scanner: 'gitleaks',
      scannerLabel: 'Gitleaks',
      confidence: 'High',
      verificationStatus: 'confirmed_scanner',
      description: String(item.Description ?? 'Gitleaks detected a potential exposed secret (value redacted).'),
      whyItMatters: 'Exposed credentials can compromise cloud accounts, repositories, or user data.',
      recommendedFix: 'Rotate the credential immediately and load it strictly from environment variables.',
      suggestedCode: '# Load secret from runtime environment instead of committing it',
      isRedacted: true,
      detectedAt,
    }));
    return {
      result: { id: 'gitleaks', name: 'Gitleaks', status: 'executed', findingCount: findings.length, durationMs: Date.now() - started, message: `Returned ${findings.length} redacted secret findings.` },
      findings,
    };
  } catch (err) {
    return {
      result: { id: 'gitleaks', name: 'Gitleaks', status: 'failed', findingCount: 0, durationMs: Date.now() - started, message: err instanceof Error ? err.message.slice(0, 160) : 'Gitleaks failed.' },
      findings: [],
    };
  } finally {
    try {
      fs.unlinkSync(reportFile);
    } catch {
      // ignore
    }
  }
}

async function runTrivy(meta: ProjectMetadata, detectedAt: string): Promise<{ result: ScannerExecutionResult; findings: ProjectFindingRecord[] }> {
  const started = Date.now();
  try {
    const { stdout } = await execFileAsync(
      'trivy',
      ['fs', '--scanners', 'vuln,misconfig', '--format', 'json', '--quiet', meta.workspaceDir],
      { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
    );
    const data = JSON.parse(stdout || '{}') as { Results?: Array<Record<string, unknown>> };
    const findings: ProjectFindingRecord[] = [];
    for (const res of data.Results ?? []) {
      const target = toRelativeWorkspacePath(String(res.Target ?? ''), meta.workspaceDir);
      const vulns = Array.isArray(res.Vulnerabilities) ? (res.Vulnerabilities as Array<Record<string, unknown>>) : [];
      for (const v of vulns.slice(0, 100)) {
        findings.push({
          id: `${meta.id}-TRV-${crypto.randomBytes(3).toString('hex')}`,
          projectId: meta.id,
          ruleId: String(v.VulnerabilityID ?? 'TRIVY-VULN'),
          title: `${String(v.PkgName ?? 'package')} ${String(v.InstalledVersion ?? '')}: ${String(v.Title ?? v.VulnerabilityID ?? 'Known vulnerability')}`.slice(0, 140),
          category: 'dependency',
          severity: mapExternalSeverity(typeof v.Severity === 'string' ? v.Severity : undefined),
          filePath: target,
          lineNumber: 1,
          evidenceSnippet: `${String(v.PkgName ?? '')}@${String(v.InstalledVersion ?? '')}${v.FixedVersion ? ` -> fix: ${String(v.FixedVersion)}` : ''}`,
          scanner: 'trivy',
          scannerLabel: 'Trivy',
          confidence: 'High',
          verificationStatus: 'confirmed_scanner',
          description: String(v.Description ?? 'Known vulnerability identified by Trivy.'),
          whyItMatters: 'Outdated packages with known vulnerabilities increase exploit risk.',
          recommendedFix: v.FixedVersion ? `Upgrade ${String(v.PkgName ?? 'package')} to ${String(v.FixedVersion)} or newer.` : 'Review upstream advisory for mitigation or replacement.',
          suggestedCode: v.FixedVersion ? `${String(v.PkgName ?? 'pkg')} >= ${String(v.FixedVersion)}` : '// Check advisory',
          detectedAt,
        });
      }
      const misconfigs = Array.isArray(res.Misconfigurations) ? (res.Misconfigurations as Array<Record<string, unknown>>) : [];
      for (const m of misconfigs.slice(0, 100)) {
        findings.push({
          id: `${meta.id}-TRVC-${crypto.randomBytes(3).toString('hex')}`,
          projectId: meta.id,
          ruleId: String(m.ID ?? 'TRIVY-CFG'),
          title: String(m.Title ?? 'Configuration issue'),
          category: 'configuration',
          severity: mapExternalSeverity(typeof m.Severity === 'string' ? m.Severity : undefined),
          filePath: target,
          lineNumber: 1,
          evidenceSnippet: String(m.Message ?? m.Title ?? '').slice(0, 200),
          scanner: 'trivy',
          scannerLabel: 'Trivy',
          confidence: 'High',
          verificationStatus: 'confirmed_scanner',
          description: String(m.Description ?? m.Message ?? 'Configuration finding from Trivy.'),
          whyItMatters: 'Insecure infrastructure or container settings weaken runtime isolation.',
          recommendedFix: String(m.Resolution ?? 'Harden the configuration setting according to least-privilege defaults.'),
          suggestedCode: '// Apply recommended configuration hardening',
          detectedAt,
        });
      }
    }
    return {
      result: { id: 'trivy', name: 'Trivy', status: 'executed', findingCount: findings.length, durationMs: Date.now() - started, message: `Returned ${findings.length} dependency/config findings.` },
      findings,
    };
  } catch (err) {
    return {
      result: { id: 'trivy', name: 'Trivy', status: 'failed', findingCount: 0, durationMs: Date.now() - started, message: err instanceof Error ? err.message.slice(0, 160) : 'Trivy failed.' },
      findings: [],
    };
  }
}

async function runBandit(meta: ProjectMetadata, detectedAt: string): Promise<{ result: ScannerExecutionResult; findings: ProjectFindingRecord[] }> {
  const hasPython = meta.files.some((f) => f.language === 'Python');
  if (!hasPython) {
    return {
      result: { id: 'bandit', name: 'Bandit', status: 'skipped', findingCount: 0, durationMs: 0, message: 'No Python files detected in project.' },
      findings: [],
    };
  }
  const started = Date.now();
  try {
    let stdout = '';
    try {
      const out = await execFileAsync('bandit', ['-r', meta.workspaceDir, '-f', 'json', '-q'], {
        timeout: 45000,
        maxBuffer: 5 * 1024 * 1024,
      });
      stdout = out.stdout;
    } catch (err: unknown) {
      // Bandit exits with code 1 when issues are found
      if (err && typeof err === 'object' && 'stdout' in err && typeof (err as { stdout: unknown }).stdout === 'string') {
        stdout = (err as { stdout: string }).stdout;
      } else {
        throw err;
      }
    }
    const data = JSON.parse(stdout || '{}') as { results?: Array<Record<string, unknown>> };
    const findings: ProjectFindingRecord[] = (data.results ?? []).slice(0, 200).map((item) => {
      const redacted = redactSecretLine(String(item.code ?? '').trim().slice(0, 220));
      return {
        id: `${meta.id}-BND-${crypto.randomBytes(3).toString('hex')}`,
        projectId: meta.id,
        ruleId: String(item.test_id ?? 'BANDIT'),
        title: String(item.issue_text ?? 'Bandit Python security issue').slice(0, 120),
        category: 'source_code',
        severity: mapExternalSeverity(typeof item.issue_severity === 'string' ? item.issue_severity : undefined),
        filePath: toRelativeWorkspacePath(String(item.filename ?? ''), meta.workspaceDir),
        lineNumber: typeof item.line_number === 'number' ? item.line_number : 1,
        evidenceSnippet: redacted.redacted,
        scanner: 'bandit',
        scannerLabel: 'Bandit',
        confidence: String(item.issue_confidence ?? 'Medium').toLowerCase() === 'high' ? 'High' : 'Medium',
        verificationStatus: 'confirmed_scanner',
        description: String(item.issue_text ?? 'Flagged by Bandit Python security analyzer.'),
        whyItMatters: 'Identified by Python AST inspection for unsafe runtime calls.',
        recommendedFix: 'Replace the unsafe Python call with a hardened alternative.',
        suggestedCode: '# See Bandit remediation guidance for this rule',
        isRedacted: redacted.didRedact,
        detectedAt,
      };
    });
    return {
      result: { id: 'bandit', name: 'Bandit', status: 'executed', findingCount: findings.length, durationMs: Date.now() - started, message: `Returned ${findings.length} Python findings.` },
      findings,
    };
  } catch (err) {
    return {
      result: { id: 'bandit', name: 'Bandit', status: 'failed', findingCount: 0, durationMs: Date.now() - started, message: err instanceof Error ? err.message.slice(0, 160) : 'Bandit failed.' },
      findings: [],
    };
  }
}

export async function runFullProjectScan(meta: ProjectMetadata): Promise<ProjectScanResponse> {
  const detectedAt = new Date().toISOString();
  const availability = await detectAvailableScanners();
  const availableMap = new Map(availability.map((a) => [a.id, a]));

  const scanners: ScannerExecutionResult[] = [];
  const allFindings: ProjectFindingRecord[] = [];

  // 1. Always run built-in deterministic multi-category static rules
  const staticRun = runBuiltInStaticScanner(meta, detectedAt);
  scanners.push(staticRun.result);
  allFindings.push(...staticRun.findings);

  // 2. Execute any genuinely installed external CLI scanners
  for (const def of CLI_SCANNER_DEFS) {
    const info = availableMap.get(def.id);
    if (!info?.available) {
      scanners.push({
        id: def.id,
        name: def.name,
        status: 'unavailable',
        findingCount: 0,
        durationMs: null,
        message: `${def.binary} is not installed in this environment. Install it locally (or run backend/magnitude_bridge.py on your laptop) to enable ${def.name}.`,
      });
      continue;
    }

    const res =
      def.id === 'semgrep'
        ? await runSemgrep(meta, detectedAt)
        : def.id === 'gitleaks'
          ? await runGitleaks(meta, detectedAt)
          : def.id === 'trivy'
            ? await runTrivy(meta, detectedAt)
            : await runBandit(meta, detectedAt);

    scanners.push(res.result);
    allFindings.push(...res.findings);
  }

  // Sort by severity then path/line
  const rank: Record<SeverityLevel, number> = { Critical: 0, High: 1, Medium: 2, Low: 3, Info: 4 };
  allFindings.sort((a, b) => rank[a.severity] - rank[b.severity] || a.filePath.localeCompare(b.filePath) || a.lineNumber - b.lineNumber);

  const severityCounts: Record<SeverityLevel, number> = { Critical: 0, High: 0, Medium: 0, Low: 0, Info: 0 };
  const categoryCounts: Record<VulnerabilityCategory, number> = { source_code: 0, secret: 0, dependency: 0, configuration: 0 };
  for (const f of allFindings) {
    severityCounts[f.severity] += 1;
    categoryCounts[f.category] += 1;
  }

  const anyFailed = scanners.some((s) => s.status === 'failed');

  return {
    projectId: meta.id,
    scannedAt: detectedAt,
    complete: !anyFailed,
    filesAnalyzed: meta.fileCount,
    scanners,
    findings: allFindings,
    severityCounts,
    categoryCounts,
  };
}

export function readProjectFileSnippet(
  meta: ProjectMetadata,
  relPath: string
): { path: string; language: string; content: string; lineCount: number; redacted: boolean } | null {
  const abs = resolveStrictlyInside(meta.workspaceDir, relPath);
  if (!abs || !fs.existsSync(abs)) return null;
  const buf = fs.readFileSync(abs);
  if (buf.length > 512 * 1024 || !isProbablyTextFile(buf, relPath)) return null;
  const rawLines = buf.toString('utf8').split('\n');
  let redacted = false;
  const safeLines = rawLines.map((line) => {
    const r = redactSecretLine(line);
    if (r.didRedact) redacted = true;
    return r.redacted;
  });
  return {
    path: relPath,
    language: detectLanguage(relPath),
    content: safeLines.join('\n'),
    lineCount: safeLines.length,
    redacted,
  };
}

export function getDemoVulnerableProjectEntries(): Array<{ path: string; content: string }> {
  return [
    {
      path: 'demo-shop-api/app.py',
      content: `import os
import pickle
import sqlite3
import subprocess
import yaml
from flask import Flask, request

app = Flask(__name__)
DEBUG = True
API_TOKEN = "ghp_demoFakeTokenDoNotUse1234567890abcdef"
DB_URI = "postgresql://admin:demoPass9988@db.internal:5432/shop"

@app.route("/user")
def get_user():
    username = request.args.get("username", "")
    conn = sqlite3.connect("shop.db")
    cur = conn.cursor()
    # Vulnerable: f-string interpolation directly inside SQL execute
    cur.execute(f"SELECT id, email, role FROM users WHERE username = '{username}'")
    return {"rows": cur.fetchall()}

@app.route("/ping")
def ping_host():
    host = request.args.get("host", "127.0.0.1")
    # Vulnerable: shell=True enables command injection
    out = subprocess.check_output(f"ping -c 1 {host}", shell=True)
    return {"output": out.decode("utf-8", errors="ignore")}

@app.route("/import")
def import_config():
    raw = request.data.decode("utf-8")
    # Vulnerable: unsafe deserialization with pickle and yaml.load
    data = yaml.load(raw)
    obj = pickle.loads(request.data)
    return {"loaded": str(data), "obj": str(obj)}
`,
    },
    {
      path: 'demo-shop-api/frontend.js',
      content: `export function renderReviewCard(author, untrustedHtml) {
  const container = document.getElementById('reviews');
  // Vulnerable: raw innerHTML injection sink
  container.innerHTML = '<div>' + author + ': ' + untrustedHtml + '</div>';
}

export function generateSessionId() {
  // Vulnerable: predictable pseudo-random token
  return Math.random().toString(36).slice(2);
}

export async function runExport(fileArg) {
  const { exec } = await import('node:child_process');
  // Vulnerable: shell command interpolation
  exec(\`tar -czf /tmp/out.tgz \${fileArg}\`);
}
`,
    },
    {
      path: 'demo-shop-api/requirements.txt',
      content: `flask==2.2.2
pyyaml==5.4.1
requests==2.28.1
cryptography==39.0.0
`,
    },
    {
      path: 'demo-shop-api/package.json',
      content: JSON.stringify(
        {
          name: 'demo-shop-frontend',
          version: '1.0.0',
          dependencies: {
            lodash: '4.17.19',
            axios: '1.4.0',
            express: '4.18.2',
            jsonwebtoken: '8.5.1',
          },
          devDependencies: {
            eslint: '*',
          },
        },
        null,
        2
      ),
    },
    {
      path: 'demo-shop-api/Dockerfile',
      content: `FROM python:latest
WORKDIR /app
ENV SECRET_KEY=demo-baked-in-layer-secret-value
COPY . .
RUN pip install -r requirements.txt && chmod 777 /app
USER root
CMD ["python", "app.py"]
`,
    },
    {
      path: 'demo-shop-api/docker-compose.yml',
      content: `version: "3.9"
services:
  api:
    build: .
    privileged: true
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    ports:
      - "5000:5000"
`,
    },
    {
      path: 'demo-shop-api/.env.example',
      content: `DEBUG=true
DATABASE_URL=postgresql://app_user@localhost:5432/shop
SECRET_KEY=replace-with-runtime-secret
`,
    },
  ];
}
