import test from 'node:test';
import assert from 'node:assert/strict';
import { VULNERABILITY_LAB_TARGETS } from '../data/vulnLab';
import {
  buildDownloadInstructions,
  estimateHardwareRequirements,
  formatBytes,
  isLoopbackUrl,
  parseStructuredAiAnalysis,
  runDeterministicScan,
  safeExternalUrl,
} from './scanner';

test('deterministic scanner detects SQL concatenation and hardcoded secret in auth lab target', () => {
  const authTarget = VULNERABILITY_LAB_TARGETS.find((t) => t.id === 'lab-auth-query');
  assert.ok(authTarget);
  const findings = runDeterministicScan(authTarget, 'scan-1', '2026-12-30T00:00:00.000Z');
  const ruleIds = findings.map((f) => f.ruleId);
  assert.equal(findings.length, 2);
  assert.ok(ruleIds.includes('VULN-SQL-01'));
  assert.ok(ruleIds.includes('VULN-SECRET-01'));
  assert.ok(findings.every((f) => f.source === 'scanner'));
});

test('deterministic scanner detects all 4 vulnerability lab targets cleanly', () => {
  for (const target of VULNERABILITY_LAB_TARGETS) {
    const findings = runDeterministicScan(target, `scan-${target.id}`);
    assert.equal(findings.length, target.expectedIssueCount, `Unexpected count for ${target.id}`);
  }
});

test('parseStructuredAiAnalysis validates fenced JSON response accurately', () => {
  const raw = `\`\`\`json
  {
    "summary": "Direct string concatenation enables query manipulation.",
    "severity": "Critical",
    "risk_hypothesis": "Attackers could bypass password checks.",
    "exploitation_path": "Supply quote characters in username.",
    "remediation_steps": ["Switch to parameterized queries"],
    "confidence": "High"
  }
  \`\`\``;
  const result = parseStructuredAiAnalysis(raw, 'qwen2.5-coder', 'Magnitude');
  assert.equal(result.validatedJson, true);
  assert.equal(result.severityAssessment, 'Critical');
  assert.equal(result.confidence, 'High');
  assert.equal(result.remediationSteps[0], 'Switch to parameterized queries');
});

test('parseStructuredAiAnalysis flags unparseable prose honestly as unvalidated', () => {
  const result = parseStructuredAiAnalysis('Looks risky, check input escaping.', 'lfm3-1.7b', 'Magnitude');
  assert.equal(result.validatedJson, false);
  assert.equal(result.confidence, 'Low');
});

test('isLoopbackUrl permits only loopback origins by default', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:10100').valid, true);
  assert.equal(isLoopbackUrl('http://127.0.0.1:4096').valid, true);
  assert.equal(isLoopbackUrl('http://localhost:8765/').normalized, 'http://localhost:8765');
  assert.equal(isLoopbackUrl('http://192.168.1.25:4096').valid, false);
  assert.equal(isLoopbackUrl('javascript:alert(1)').valid, false);
});

test('estimateHardwareRequirements returns realistic RAM estimates for GGUF models', () => {
  const est = estimateHardwareRequirements({ parameterCount: '7B', isGguf: true });
  assert.ok(est.minRamGb !== null && est.minRamGb >= 4);
  assert.ok(est.recommendedRamGb !== null && est.recommendedRamGb >= est.minRamGb);
  const missing = estimateHardwareRequirements({ parameterCount: null, isGguf: false });
  assert.equal(missing.minRamGb, null);
});

test('formatBytes, safeExternalUrl, and buildDownloadInstructions behave deterministically', () => {
  assert.equal(formatBytes(4 * 1024 ** 3), '4.0 GB');
  assert.equal(formatBytes(null), 'N/A');
  assert.equal(safeExternalUrl('javascript:void(0)'), null);
  assert.equal(safeExternalUrl('https://huggingface.co/Qwen/Qwen2.5-Coder-7B'), 'https://huggingface.co/Qwen/Qwen2.5-Coder-7B');
  const cmds = buildDownloadInstructions({
    id: 'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF',
    isGguf: true,
    sampleGgufFiles: ['qwen2.5-coder-7b-instruct-q4_k_m.gguf'],
  });
  assert.ok(cmds.hfCli.includes('Qwen/Qwen2.5-Coder-7B-Instruct-GGUF'));
  assert.ok(cmds.llamaCpp.includes('qwen2.5-coder-7b-instruct-q4_k_m.gguf'));
});
