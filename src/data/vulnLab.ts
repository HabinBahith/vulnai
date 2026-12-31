import type { LabTarget } from '../types/vulnai';

export const VULNERABILITY_LAB_TARGETS: LabTarget[] = [
  {
    id: 'lab-auth-query',
    name: 'Login Query Handler',
    filename: 'demo_lab/auth_handler.ts',
    language: 'typescript',
    category: 'Database Input Handling',
    difficulty: 'Beginner',
    description:
      'Intentionally vulnerable authentication snippet demonstrating unparameterized query construction and a hardcoded fallback signing secret.',
    expectedIssueCount: 2,
    code: `import db from './mockDb';

const JWT_FALLBACK = "sk-demo-hardcoded-signing-key-9921";

export async function findUserAccount(username: string, password: string) {
  // Vulnerable: user input concatenated directly into SQL string
  const query = "SELECT id, username, role FROM users WHERE username = '" + username + "' AND password = '" + password + "'";
  const rows = await db.execute(query);
  return rows[0] ?? null;
}

export function getTokenSecret() {
  return process.env.SESSION_SECRET || JWT_FALLBACK;
}`,
  },
  {
    id: 'lab-report-preview',
    name: 'Report HTML Renderer',
    filename: 'demo_lab/report_renderer.tsx',
    language: 'tsx',
    category: 'Unsafe Markup Rendering',
    difficulty: 'Beginner',
    description:
      'Demonstrates rendering untrusted comment text directly into HTML markup and constructing an unvalidated redirect link.',
    expectedIssueCount: 2,
    code: `export function LegacyCommentCard({ author, commentHtml, profileUrl }: {
  author: string;
  commentHtml: string;
  profileUrl: string;
}) {
  return (
    <article>
      <a href={profileUrl} onClick={() => { window.location.href = profileUrl; }}>
        {author}
      </a>
      <div dangerouslySetInnerHTML={{ __html: commentHtml }} />
    </article>
  );
}`,
  },
  {
    id: 'lab-file-export',
    name: 'Archive Exporter Route',
    filename: 'demo_lab/export_route.ts',
    language: 'typescript',
    category: 'File Access & Command Safety',
    difficulty: 'Intermediate',
    description:
      'Demonstrates joining an unvalidated request filename directly to disk paths and invoking a shell command with interpolated arguments.',
    expectedIssueCount: 2,
    code: `import { exec } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function exportUserArchive(baseDir: string, requestedFile: string, res: { send: (v: string) => void }) {
  // Vulnerable: missing path.resolve + boundary verification
  const targetPath = path.join(baseDir, requestedFile);
  if (fs.existsSync(targetPath)) {
    const content = fs.readFileSync(targetPath, 'utf8');
    res.send(content);
    return;
  }

  // Vulnerable: interpolated shell invocation
  exec(\`tar -czf /tmp/export.tgz \${requestedFile}\`, () => {
    res.send('Export queued');
  });
}`,
  },
  {
    id: 'lab-token-verify',
    name: 'Password Verification Utility',
    filename: 'demo_lab/password_utils.ts',
    language: 'typescript',
    category: 'Cryptography & Randomness',
    difficulty: 'Advanced',
    description:
      'Demonstrates fast unsalted digest hashing for credentials and predictable pseudo-random token generation.',
    expectedIssueCount: 2,
    code: `import crypto from 'node:crypto';

export function hashPasswordLegacy(password: string): string {
  return crypto.createHash('md5').update(password).digest('hex');
}

export function generateResetCode(): string {
  return Math.random().toString(36).slice(2, 10);
}`,
  },
];
