import { jsPDF } from 'jspdf';
import type {
  ProjectAiReview,
  ProjectFindingRecord,
  ProjectScanResult,
  UploadedProject,
} from '../types/vulnai';

export function parseProjectAiReview(
  rawText: string,
  modelId: string,
  providerName: string,
  timestamp = new Date().toISOString()
): ProjectAiReview {
  const cleaned = rawText.trim();
  const block = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = block ? block[1].trim() : cleaned;

  try {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
      const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
      if (summary) {
        const rawSteps = parsed.remediation_steps ?? parsed.remediationSteps;
        const steps = Array.isArray(rawSteps)
          ? rawSteps.map(String).filter(Boolean).slice(0, 8)
          : ['Apply the recommended fix and re-run static scanners to verify.'];
        const confRaw = String(parsed.confidence ?? 'Medium');
        const confidence =
          confRaw === 'High' || confRaw === 'Medium' || confRaw === 'Low' ? confRaw : 'Medium';

        return {
          summary,
          whyItMatters: String(parsed.why_it_matters ?? parsed.whyItMatters ?? 'Review the scanner evidence in context.').trim(),
          isLikelyFalsePositive: Boolean(parsed.is_likely_false_positive ?? parsed.isLikelyFalsePositive ?? false),
          falsePositiveReason:
            typeof (parsed.false_positive_reason ?? parsed.falsePositiveReason) === 'string'
              ? String(parsed.false_positive_reason ?? parsed.falsePositiveReason).trim()
              : undefined,
          remediationSteps: steps,
          suggestedSecureCode:
            typeof (parsed.suggested_secure_code ?? parsed.suggestedSecureCode) === 'string'
              ? String(parsed.suggested_secure_code ?? parsed.suggestedSecureCode)
              : undefined,
          confidence,
          validatedJson: true,
          analyzedByModel: modelId,
          analyzedByProvider: providerName,
          analyzedAt: timestamp,
          rawResponse: cleaned,
        };
      }
    }
  } catch {
    // Honest fallback for non-JSON responses
  }

  return {
    summary: cleaned.slice(0, 420) || 'Model returned an empty response.',
    whyItMatters: 'The model did not return valid structured JSON. Treat this note as an unvalidated AI hypothesis.',
    isLikelyFalsePositive: false,
    remediationSteps: ['Inspect the scanner evidence and verify manually before making changes.'],
    confidence: 'Low',
    validatedJson: false,
    analyzedByModel: modelId,
    analyzedByProvider: providerName,
    analyzedAt: timestamp,
    rawResponse: cleaned,
  };
}

export function buildProjectReportJson(
  project: UploadedProject | null,
  scanResult: ProjectScanResult | null,
  findings: ProjectFindingRecord[],
  selectedModelLabel: string
) {
  return {
    generator: 'VULNAI Local AI Software Security Auditor',
    generatedAt: new Date().toISOString(),
    project: project
      ? {
          id: project.id,
          name: project.name,
          fileCount: project.fileCount,
          totalSizeBytes: project.totalSizeBytes,
          languages: project.languages,
          manifests: project.manifests,
          configFiles: project.configFiles,
          isDemoSample: project.isDemoSample,
        }
      : null,
    analysisDate: scanResult?.scannedAt ?? null,
    complete: scanResult?.complete ?? false,
    assignedModel: selectedModelLabel,
    scanners: scanResult?.scanners ?? [],
    severityCounts: scanResult?.severityCounts ?? {
      Critical: 0,
      High: 0,
      Medium: 0,
      Low: 0,
      Info: 0,
    },
    aiReviewedCount: findings.filter((f) => Boolean(f.aiReview)).length,
    findings: findings.map((f) => ({
      id: f.id,
      ruleId: f.ruleId,
      title: f.title,
      category: f.category,
      severity: f.severity,
      filePath: f.filePath,
      lineNumber: f.lineNumber,
      scanner: f.scannerLabel,
      confidence: f.confidence,
      verificationStatus: f.verificationStatus,
      evidenceSnippet: f.evidenceSnippet,
      isRedacted: Boolean(f.isRedacted),
      description: f.description,
      whyItMatters: f.whyItMatters,
      recommendedFix: f.recommendedFix,
      aiReview: f.aiReview
        ? {
            model: f.aiReview.analyzedByModel,
            summary: f.aiReview.summary,
            isLikelyFalsePositive: f.aiReview.isLikelyFalsePositive,
            confidence: f.aiReview.confidence,
            remediationSteps: f.aiReview.remediationSteps,
            validatedJson: f.aiReview.validatedJson,
          }
        : null,
    })),
  };
}

export function buildProjectReportMarkdown(
  project: UploadedProject | null,
  scanResult: ProjectScanResult | null,
  findings: ProjectFindingRecord[],
  selectedModelLabel: string
): string {
  const lines: string[] = [
    '# VULNAI Software Security Audit Report',
    '',
    `- **Generated**: ${new Date().toISOString()}`,
    `- **Project**: ${project ? `${project.name}${project.isDemoSample ? ' (DEMO SAMPLE)' : ''}` : 'No project uploaded'}`,
    `- **Analysis Date**: ${scanResult?.scannedAt ?? 'Not scanned yet'}`,
    `- **Files Analyzed**: ${scanResult?.filesAnalyzed ?? 0}`,
    `- **Scan Complete**: ${scanResult ? (scanResult.complete ? 'Yes' : 'Incomplete (one or more scanners failed)') : 'No'}`,
    `- **Assigned Local AI Model**: ${selectedModelLabel}`,
    '',
  ];

  if (project && project.languages.length > 0) {
    lines.push('## Language Breakdown');
    project.languages.forEach((l) => lines.push(`- ${l.name}: ${l.files} files (${l.percentage}%)`));
    lines.push('');
  }

  if (scanResult && scanResult.scanners.length > 0) {
    lines.push('## Scanners');
    scanResult.scanners.forEach((s) => {
      lines.push(`- **${s.name}**: ${s.status.toUpperCase()} (${s.findingCount} findings) — ${s.message}`);
    });
    lines.push('');
  }

  const counts = scanResult?.severityCounts ?? { Critical: 0, High: 0, Medium: 0, Low: 0, Info: 0 };
  lines.push('## Severity Distribution');
  lines.push(`Critical: ${counts.Critical} | High: ${counts.High} | Medium: ${counts.Medium} | Low: ${counts.Low} | Info: ${counts.Info}`);
  lines.push('');
  lines.push('> Confirmed scanner findings are produced deterministically from static rules and installed security tools. Secret values are redacted. AI notes are explicitly labeled as hypotheses requiring human review.');
  lines.push('');

  if (findings.length === 0) {
    lines.push('No findings recorded yet. Upload a project and run Analyze Project.');
    return lines.join('\n');
  }

  lines.push('## Findings');
  findings.forEach((f, idx) => {
    lines.push(`### ${idx + 1}. [${f.severity}] ${f.title}`);
    lines.push(`- **Location**: \`${f.filePath}:${f.lineNumber}\``);
    lines.push(`- **Source**: ${f.scannerLabel} · ${f.verificationStatus.replace('_', ' ')} · Confidence: ${f.confidence}`);
    lines.push(`- **Category**: ${f.category.replace('_', ' ')}`);
    lines.push('');
    lines.push('```');
    lines.push(f.evidenceSnippet);
    lines.push('```');
    lines.push('');
    lines.push(`**Why it matters**: ${f.whyItMatters}`);
    lines.push(`**Recommended fix**: ${f.recommendedFix}`);
    if (f.aiReview) {
      lines.push('');
      lines.push(`**AI Hypothesis (${f.aiReview.analyzedByModel})**: ${f.aiReview.summary}`);
      if (f.aiReview.isLikelyFalsePositive) {
        lines.push(`- *Flagged as possible false positive*: ${f.aiReview.falsePositiveReason ?? 'Review manually.'}`);
      }
    }
    lines.push('');
  });

  return lines.join('\n');
}

export function exportProjectReportPdf(
  project: UploadedProject | null,
  scanResult: ProjectScanResult | null,
  findings: ProjectFindingRecord[],
  selectedModelLabel: string
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 42;
  const maxWidth = pageWidth - margin * 2;
  let y = margin;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const writeWrapped = (text: string, fontSize: number, bold = false, color: [number, number, number] = [24, 34, 30]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const wrapped = doc.splitTextToSize(text, maxWidth) as string[];
    for (const line of wrapped) {
      ensureSpace(fontSize * 1.4);
      doc.text(line, margin, y);
      y += fontSize * 1.38;
    }
  };

  writeWrapped('VULNAI Software Security Audit Report', 18, true, [10, 80, 56]);
  y += 4;
  writeWrapped(`Project: ${project ? `${project.name}${project.isDemoSample ? ' (DEMO SAMPLE)' : ''}` : 'None'}`, 11, true);
  writeWrapped(`Generated: ${new Date().toISOString()}`, 9, false, [80, 95, 90]);
  writeWrapped(`Analysis Date: ${scanResult?.scannedAt ?? 'Not scanned'}`, 9, false, [80, 95, 90]);
  writeWrapped(`Local AI Model: ${selectedModelLabel}`, 9, false, [80, 95, 90]);
  y += 8;

  const counts = scanResult?.severityCounts ?? { Critical: 0, High: 0, Medium: 0, Low: 0, Info: 0 };
  writeWrapped(
    `Total Findings: ${findings.length}  |  Critical: ${counts.Critical}  High: ${counts.High}  Medium: ${counts.Medium}  Low: ${counts.Low}  Info: ${counts.Info}`,
    10,
    true,
    [15, 23, 42]
  );
  y += 6;

  if (project && project.languages.length > 0) {
    writeWrapped(
      `Languages: ${project.languages.map((l) => `${l.name} (${l.files} files, ${l.percentage}%)`).join(', ')}`,
      9,
      false,
      [60, 75, 70]
    );
  }

  if (scanResult && scanResult.scanners.length > 0) {
    writeWrapped(
      `Scanners: ${scanResult.scanners.map((s) => `${s.name} [${s.status}]`).join(', ')}`,
      9,
      false,
      [60, 75, 70]
    );
  }

  y += 10;
  writeWrapped('Note: Secret values are redacted. Confirmed scanner findings are separated from AI-generated hypotheses.', 8.5, false, [90, 90, 90]);
  y += 10;

  findings.slice(0, 120).forEach((f, idx) => {
    ensureSpace(72);
    doc.setDrawColor(200, 215, 208);
    doc.line(margin, y, pageWidth - margin, y);
    y += 12;
    const sevColor: [number, number, number] =
      f.severity === 'Critical'
        ? [190, 24, 60]
        : f.severity === 'High'
          ? [180, 83, 9]
          : f.severity === 'Medium'
            ? [14, 116, 144]
            : [22, 101, 52];
    writeWrapped(`${idx + 1}. [${f.severity.toUpperCase()}] ${f.title}`, 10.5, true, sevColor);
    writeWrapped(`File: ${f.filePath}:${f.lineNumber}  |  Source: ${f.scannerLabel}  |  Status: ${f.verificationStatus.replace('_', ' ')}`, 8.5, false, [70, 85, 80]);
    writeWrapped(`Evidence: ${f.evidenceSnippet}`, 8.5, false, [40, 40, 40]);
    writeWrapped(`Fix: ${f.recommendedFix}`, 8.5, false, [20, 70, 50]);
    if (f.aiReview) {
      writeWrapped(`AI Hypothesis (${f.aiReview.analyzedByModel}): ${f.aiReview.summary}`, 8.5, false, [14, 100, 130]);
    }
    y += 4;
  });

  const safeSlug = (project?.name ?? 'vulnai-report').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'vulnai-report';
  doc.save(`${safeSlug}-security-report.pdf`);
}
