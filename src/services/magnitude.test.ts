import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBridgeFetchError,
  MAGNITUDE_TEST_PROMPT,
  parseMagnitudeHealthPayload,
  parseMagnitudeModelsPayload,
} from './api';

test('parseMagnitudeHealthPayload maps connected magnitude-acn hardware metadata accurately', () => {
  const result = parseMagnitudeHealthPayload({
    connected: true,
    status: 'connected',
    latency_ms: 14.2,
    service: 'magnitude-acn',
    version: '0.3.50',
    gpu: 'NVIDIA GeForce RTX 3050 Laptop GPU',
    backend: 'CUDA',
    state: 'Ready',
  });
  assert.equal(result.connected, true);
  assert.equal(result.state, 'online');
  assert.equal(result.service, 'magnitude-acn');
  assert.equal(result.version, '0.3.50');
  assert.equal(result.gpu, 'NVIDIA GeForce RTX 3050 Laptop GPU');
  assert.equal(result.backend, 'CUDA');
  assert.equal(result.magnitudeState, 'Ready');
  assert.equal(result.error, null);
});

test('parseMagnitudeHealthPayload reports offline and invalid JSON honestly', () => {
  const offline = parseMagnitudeHealthPayload({
    connected: false,
    status: 'offline',
    error: 'Magnitude is not reachable at http://127.0.0.1:10100.',
  });
  assert.equal(offline.connected, false);
  assert.equal(offline.state, 'offline');
  assert.ok(offline.error?.includes('10100'));

  const invalid = parseMagnitudeHealthPayload(null);
  assert.equal(invalid.connected, false);
  assert.equal(invalid.state, 'error');
});

test('parseMagnitudeModelsPayload preserves exact Magnitude model IDs and context lengths', () => {
  const res = parseMagnitudeModelsPayload(
    {
      connected: true,
      status: 'connected',
      latency_ms: 9.8,
      models: [
        {
          id: 'hf:LiquidAI/LFM3-1.7B-GGUF/LFM3-1.7B-QAD-Q4_0.gguf',
          name: 'Liquid LFM3 1.7B (Q4 QAT)',
          context_length: 262144,
        },
        {
          id: 'hf:empero-ai/Qwen3.8-2B-Distill-GGUF/Qwen3.8-2B-Q8_0.gguf',
          name: 'Qwen3.8 2B Distill',
          context_length: 16384,
        },
      ],
    },
    'http://127.0.0.1:10100'
  );
  assert.equal(res.connected, true);
  assert.equal(res.models.length, 2);
  assert.equal(res.models[0].id, 'hf:LiquidAI/LFM3-1.7B-GGUF/LFM3-1.7B-QAD-Q4_0.gguf');
  assert.equal(res.models[0].contextLength, 262144);
  assert.equal(res.models[1].id, 'hf:empero-ai/Qwen3.8-2B-Distill-GGUF/Qwen3.8-2B-Q8_0.gguf');
  assert.equal(res.models[1].contextLength, 16384);
});

test('parseMagnitudeModelsPayload handles empty model list without inventing fake models', () => {
  const res = parseMagnitudeModelsPayload(
    { connected: true, status: 'connected', models: [] },
    'http://127.0.0.1:10100'
  );
  assert.equal(res.models.length, 0);
  assert.ok(res.error?.includes('no available models'));
});

test('classifyBridgeFetchError classifies timeout and connection refusal accurately', () => {
  const timeoutErr = new DOMException('aborted', 'TimeoutError');
  const t = classifyBridgeFetchError(timeoutErr, 'http://127.0.0.1:8765', 'Magnitude inference');
  assert.equal(t.state, 'error');
  assert.ok(t.message.includes('timed out'));

  const netErr = new TypeError('Failed to fetch');
  const n = classifyBridgeFetchError(netErr, 'http://127.0.0.1:8765', 'Magnitude health check');
  assert.equal(n.state, 'offline');
  assert.ok(n.message.includes('VULNAI_ALLOWED_ORIGINS'));
  assert.equal(MAGNITUDE_TEST_PROMPT, 'Reply exactly: VULNAI connected successfully.');
});
