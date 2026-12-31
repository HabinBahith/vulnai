import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseOpenCodeHealthPayload } from './api';

test('parseOpenCodeHealthPayload parses connected OpenCode server info and permissions', () => {
  const res = parseOpenCodeHealthPayload({
    connected: true,
    status: 'connected',
    opencode_url: 'http://127.0.0.1:4096',
    endpoint_checked: '/api/info',
    version: '0.9.4',
    agent_ready: true,
    latency_ms: 18.2,
    active_sessions: 1,
    pending_permissions: [
      {
        id: 'perm_1',
        sessionId: 'ses_abc',
        action: 'edit',
        resource: 'src/app.py',
        description: 'OpenCode wants to modify src/app.py',
        status: 'pending',
      },
    ],
  });

  assert.equal(res.state, 'online');
  assert.equal(res.agentReady, true);
  assert.equal(res.version, '0.9.4');
  assert.equal(res.pendingPermissions.length, 1);
  assert.equal(res.pendingPermissions[0].id, 'perm_1');
  assert.equal(res.pendingPermissions[0].action, 'edit');
});

test('parseOpenCodeHealthPayload reports offline state honestly without faking readiness', () => {
  const res = parseOpenCodeHealthPayload({
    connected: false,
    status: 'offline',
    opencode_url: 'http://127.0.0.1:4096',
    error: 'OpenCode is offline.',
  });
  assert.equal(res.state, 'offline');
  assert.equal(res.agentReady, false);
  assert.equal(res.error, 'OpenCode is offline.');
});

test('parseOpenCodeHealthPayload handles invalid payloads gracefully', () => {
  const res = parseOpenCodeHealthPayload(null, 'http://127.0.0.1:4096');
  assert.equal(res.state, 'error');
  assert.equal(res.agentReady, false);
  assert.ok(res.error?.includes('invalid JSON'));
});

test('no Ollama or Alpaca references remain in active source, backend, or companion files', () => {
  const roots = ['src', 'server', 'backend', 'companion', 'server.ts'];
  const forbidden = /\b(ollama|alpaca|11434)\b/i;
  const hits: string[] = [];

  const walk = (target: string) => {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(target)) {
        if (entry === '__pycache__' || entry === 'node_modules') continue;
        walk(path.join(target, entry));
      }
      return;
    }
    if (target.endsWith('opencode.test.ts')) return;
    const content = fs.readFileSync(target, 'utf8');
    if (forbidden.test(content)) {
      hits.push(target);
    }
  };

  for (const r of roots) {
    if (fs.existsSync(r)) walk(r);
  }
  assert.deepEqual(hits, [], `Found leftover Ollama/Alpaca references in: ${hits.join(', ')}`);
});
