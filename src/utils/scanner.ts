import type {
  FindingRecord,
  HfModelSummary,
  LabTarget,
  SeverityLevel,
  StructuredAiAnalysis,
} from '../types/vulnai';

interface ScannerRule {
  id: string;
  title: string;
  category: string;
  severity: SeverityLevel;
  pattern: RegExp;
  explanation: string;
  recommendedFix: string;
}

const SCANNER_RULES: ScannerRule[] = [
  {
    id: 'VULN-SQL-01',
    title: 'String-concatenated database query',
    category: 'Database Input Handling',
    severity: 'Critical',
    pattern: /["'`]\s*SELECT\s+.+\+\s*\w+/i,
    explanation:
      'User-controlled values appear concatenated directly into a query string, allowing callers to alter query logic.',
    recommendedFix:
      'Use parameterized queries or prepared statements with bound placeholders instead of string concatenation.',
  },
  {
    id: 'VULN-SECRET-01',
    title: 'Hardcoded fallback secret literal',
    category: 'Credential Management',
    severity: 'High',
    pattern: /(?:secret|key|token|fallback)\s*=\s*["'][a-zA-Z0-9_-]{16,}["']/i,
    explanation:
      'A secret-like literal is embedded directly in source code, exposing signing material to anyone with repository access.',
    recommendedFix:
      'Load signing keys strictly from environment variables or a secret manager and fail closed when missing.',
  },
  {
    id: 'VULN-HTML-01',
    title: 'Raw HTML injection sink detected',
    category: 'Unsafe Markup Rendering',
    severity: 'High',
    pattern: /dangerouslySetInnerHTML|\.innerHTML\s*=/,
    explanation:
      'Rendering raw HTML strings bypasses framework escaping and can execute untrusted scripts in the user browser.',
    recommendedFix:
      'Render plain text with standard JSX bindings or sanitize strictly through a vetted sanitizer before display.',
  },
  {
    id: 'VULN-REDIRECT-01',
    title: 'Unvalidated dynamic redirect target',
    category: 'URL Validation',
    severity: 'Medium',
    pattern: /window\.location\.href\s*=\s*[a-zA-Z_$]/,
    explanation:
      'Assigning an unvalidated variable to window.location.href may permit unsafe schemes or unexpected external redirects.',
    recommendedFix:
      'Parse the URL and enforce an allowlist of safe schemes (https/http) and expected hostnames before navigating.',
  },
  {
    id: 'VULN-CMD-01',
    title: 'Interpolated shell command execution',
    category: 'Command Execution',
    severity: 'Critical',
    pattern: /\bexec\s*\(\s*`[^`]*\$\{/,
    explanation:
      'Variable interpolation inside a shell execution string allows crafted input to append arbitrary operating system commands.',
    recommendedFix:
      'Use execFile or spawn with shell disabled and pass validated arguments as a separate array.',
  },
  {
    id: 'VULN-PATH-01',
    title: 'Unchecked path join before file read',
    category: 'File Access',
    severity: 'High',
    pattern: /path\.join\([^)]*\)\s*;?/,
    explanation:
      'Joining an unvalidated filename onto a base directory without verifying the resolved boundary allows traversal outside the target folder.',
    recommendedFix:
      'Normalize with path.resolve and verify the resolved path starts with baseDir + path.sep before accessing disk.',
  },
  {
    id: 'VULN-HASH-01',
    title: 'Weak password digest algorithm (MD5)',
    category: 'Cryptography',
    severity: 'High',
    pattern: /createHash\s*\(\s*['"](?:md5|sha1)['"]\s*\)/i,
    explanation:
      'Fast general-purpose digests like MD5 or SHA-1 are unsuitable for credentials and enable rapid offline guessing.',
    recommendedFix:
      'Use an adaptive password hashing function such as Argon2id, scrypt, or bcrypt with a unique per-user salt.',
  },
  {
    id: 'VULN-RAND-01',
    title: 'Predictable random token source',
    category: 'Cryptography',
    severity: 'Medium',
    pattern: /Math\.random\s*\(\s*\)/,
    explanation:
      'Math.random() is not cryptographically strong and produces predictable outputs unsuitable for reset codes or session tokens.',
    recommendedFix:
      'Generate security tokens using crypto.randomBytes or crypto.randomUUID.',
  },
];

export function runDeterministicScan(
  target: LabTarget,
  scanId: string,
  timestamp = new Date().toISOString()
): FindingRecord[] {
  const lines = target.code.split('\n');
  const findings: FindingRecord[] = [];
  const matchedRules = new Set<string>();

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('//')) return;

    for (const rule of SCANNER_RULES) {
      if (matchedRules.has(rule.id)) continue;
      if (rule.pattern.test(line)) {
        matchedRules.add(rule.id);
        findings.push({
          id: `${scanId}-${rule.id}`,
          scanId,
          targetId: target.id,
          targetName: target.name,
          filename: target.filename,
          ruleId: rule.id,
          title: rule.title,
          category: rule.category,
          severity: rule.severity,
          lineNumber: index + 1,
          evidenceSnippet: trimmed,
          explanation: rule.explanation,
          recommendedFix: rule.recommendedFix,
          source: 'scanner',
          status: 'open',
          detectedAt: timestamp,
        });
      }
    }
  });

  return findings;
}

const VALID_SEVERITIES = new Set<SeverityLevel>(['Critical', 'High', 'Medium', 'Low', 'Info']);
const VALID_CONFIDENCE = new Set<'High' | 'Medium' | 'Low'>(['High', 'Medium', 'Low']);

export function parseStructuredAiAnalysis(
  rawText: string,
  modelId: string,
  providerName: string,
  timestamp = new Date().toISOString()
): StructuredAiAnalysis {
  const cleaned = rawText.trim();
  const jsonBlockMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = jsonBlockMatch ? jsonBlockMatch[1].trim() : cleaned;

  try {
    const startIdx = candidate.indexOf('{');
    const endIdx = candidate.lastIndexOf('}');
    if (startIdx >= 0 && endIdx > startIdx) {
      const parsed = JSON.parse(candidate.slice(startIdx, endIdx + 1)) as Record<string, unknown>;
      const severityRaw = String(parsed.severity ?? parsed.severityAssessment ?? 'Medium');
      const severity: SeverityLevel = VALID_SEVERITIES.has(severityRaw as SeverityLevel)
        ? (severityRaw as SeverityLevel)
        : 'Medium';
      const confRaw = String(parsed.confidence ?? 'Medium');
      const confidence = VALID_CONFIDENCE.has(confRaw as 'High' | 'Medium' | 'Low')
        ? (confRaw as 'High' | 'Medium' | 'Low')
        : 'Medium';

      const stepsRaw = parsed.remediation_steps ?? parsed.remediationSteps;
      const remediationSteps = Array.isArray(stepsRaw)
        ? stepsRaw.map(String).filter(Boolean).slice(0, 8)
        : [];

      if (typeof parsed.summary === 'string' && parsed.summary.trim().length > 0) {
        return {
          summary: parsed.summary.trim(),
          severityAssessment: severity,
          riskHypothesis: String(parsed.risk_hypothesis ?? parsed.riskHypothesis ?? 'No additional hypothesis provided.').trim(),
          exploitationPath: String(parsed.exploitation_path ?? parsed.exploitationPath ?? 'Review scanner evidence before confirming exploitability.').trim(),
          remediationSteps:
            remediationSteps.length > 0
              ? remediationSteps
              : ['Review the flagged source line and apply input validation or safe APIs.'],
          confidence,
          rawResponse: cleaned,
          validatedJson: true,
          analyzedByModel: modelId,
          analyzedByProvider: providerName,
          analyzedAt: timestamp,
        };
      }
    }
  } catch {
    // Fall through to honest unvalidated text fallback
  }

  return {
    summary: cleaned.slice(0, 400) || 'Model returned an empty response.',
    severityAssessment: 'Medium',
    riskHypothesis: 'Model response was not valid structured JSON. Treat this output as an unvalidated hypothesis.',
    exploitationPath: 'Manual verification required.',
    remediationSteps: ['Inspect the raw model response and verify against the scanner evidence.'],
    confidence: 'Low',
    rawResponse: cleaned,
    validatedJson: false,
    analyzedByModel: modelId,
    analyzedByProvider: providerName,
    analyzedAt: timestamp,
  };
}

export function isLoopbackUrl(rawUrl: string): { valid: boolean; normalized: string; reason?: string } {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { valid: false, normalized: '', reason: 'URL cannot be empty.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, normalized: trimmed, reason: 'Only http:// or https:// endpoints are allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    const isLocal = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    if (!isLocal) {
      return {
        valid: false,
        normalized: trimmed,
        reason: 'Default policy restricts local AI endpoints to loopback (127.0.0.1 or localhost).',
      };
    }
    return { valid: true, normalized: trimmed };
  } catch {
    return { valid: false, normalized: trimmed, reason: 'Invalid URL format.' };
  }
}

export function estimateHardwareRequirements(model: Pick<HfModelSummary, 'parameterCount' | 'isGguf'>): {
  minRamGb: number | null;
  recommendedRamGb: number | null;
  note: string;
} {
  if (!model.parameterCount) {
    return {
      minRamGb: null,
      recommendedRamGb: null,
      note: 'Insufficient parameter metadata to estimate memory requirements.',
    };
  }
  const match = model.parameterCount.match(/(\d+(?:\.\d+)?)\s*([BM])/i);
  if (!match) {
    return {
      minRamGb: null,
      recommendedRamGb: null,
      note: 'Unable to parse parameter count format.',
    };
  }
  const num = Number(match[1]);
  const unit = match[2].toUpperCase();
  const billions = unit === 'B' ? num : num / 1000;
  // Rough 4-bit quantized vs FP16 heuristic
  const minGb = model.isGguf ? Math.max(2, Math.ceil(billions * 0.65 + 1.5)) : Math.max(2, Math.ceil(billions * 1.1 + 2));
  const recGb = model.isGguf ? Math.max(4, Math.ceil(billions * 0.95 + 3)) : Math.max(4, Math.ceil(billions * 2.1 + 4));

  return {
    minRamGb: minGb,
    recommendedRamGb: recGb,
    note: model.isGguf
      ? 'Estimated for ~Q4_K_M quantization plus runtime KV cache.'
      : 'Estimated for FP16/BF16 safetensors; GGUF quantization lowers memory use.',
  };
}

export function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return 'N/A';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num)) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

export function safeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function buildDownloadInstructions(model: Pick<HfModelSummary, 'id' | 'isGguf' | 'sampleGgufFiles'>): {
  ollama: string;
  hfCli: string;
  llamaCpp: string;
} {
  const safeId = model.id.replace(/[^a-zA-Z0-9._/-]/g, '');
  const sampleFile = model.sampleGgufFiles[0]?.replace(/[^a-zA-Z0-9._/-]/g, '');
  return {
    ollama: model.isGguf
      ? `ollama run hf.co/${safeId}`
      : `# Convert or select a GGUF variant first, then run:\nollama run hf.co/${safeId}`,
    hfCli: `huggingface-cli download ${safeId}`,
    llamaCpp: sampleFile
      ? `llama-server --hf-repo ${safeId} --hf-file ${sampleFile} --host 127.0.0.1 --port 8080`
      : `llama-server --hf-repo ${safeId} --host 127.0.0.1 --port 8080`,
  };
}

export function generateMarkdownReport(findings: FindingRecord[], selectedModelLabel: string): string {
  const counts = {
    Critical: findings.filter((f) => f.severity === 'Critical').length,
    High: findings.filter((f) => f.severity === 'High').length,
    Medium: findings.filter((f) => f.severity === 'Medium').length,
    Low: findings.filter((f) => f.severity === 'Low').length,
  };

  const lines: string[] = [
    '# VULNAI Security Assessment Report',
    '',
    `- **Generated**: ${new Date().toISOString()}`,
    `- **Assigned Security Analyst Model**: ${selectedModelLabel}`,
    `- **Total Confirmed Scanner Findings**: ${findings.length}`,
    `- **Severity Breakdown**: Critical (${counts.Critical}) · High (${counts.High}) · Medium (${counts.Medium}) · Low (${counts.Low})`,
    '',
    '> Note: Confirmed Scanner Findings are produced deterministically by static rules against authorized targets. AI-generated sections are explicitly marked as hypotheses requiring human verification.',
    '',
  ];

  if (findings.length === 0) {
    lines.push('No findings recorded yet. Run the Security Scanner against the Vulnerability Lab to populate this report.');
    return lines.join('\n');
  }

  findings.forEach((f, idx) => {
    lines.push(`## ${idx + 1}. ${f.title} (${f.severity})`);
    lines.push(`- **Rule ID**: ${f.ruleId}`);
    lines.push(`- **Target**: ${f.targetName} (\`${f.filename}:${f.lineNumber}\`)`);
    lines.push(`- **Status**: ${f.status}`);
    lines.push(`- **Source**: Confirmed Static Scanner Evidence`);
    lines.push('');
    lines.push('```');
    lines.push(f.evidenceSnippet);
    lines.push('```');
    lines.push('');
    lines.push(`**Explanation**: ${f.explanation}`);
    lines.push('');
    lines.push(`**Recommended Fix**: ${f.recommendedFix}`);
    if (f.aiAnalysis) {
      lines.push('');
      lines.push(`### AI Hypothesis (${f.aiAnalysis.analyzedByModel} · JSON Validated: ${f.aiAnalysis.validatedJson ? 'Yes' : 'No'})`);
      lines.push(`- **Summary**: ${f.aiAnalysis.summary}`);
      lines.push(`- **Risk Hypothesis**: ${f.aiAnalysis.riskHypothesis}`);
      lines.push(`- **Confidence**: ${f.aiAnalysis.confidence}`);
    }
    lines.push('');
  });

  return lines.join('\n');
}
