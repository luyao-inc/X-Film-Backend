import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agentChatBaseUrl,
  agentLlmConfigured,
  agentModelCatalog,
  splitAgentModelId,
} from './agent-llm.ts';

test('agentLlmConfigured is false without AGENT_LLM_*', () => {
  assert.equal(agentLlmConfigured(), false);
});

test('splitAgentModelId keeps nested OpenRouter ids', () => {
  assert.deepEqual(splitAgentModelId('openrouter/openai/gpt-4o'), {
    provider: 'openrouter',
    modelId: 'openai/gpt-4o',
  });
  assert.deepEqual(splitAgentModelId('deepseek/deepseek-flash'), {
    provider: 'deepseek',
    modelId: 'deepseek-flash',
  });
  assert.equal(splitAgentModelId('nope'), null);
});

test('agentChatBaseUrl covers common OpenAI-compatible LLM hosts', () => {
  assert.equal(agentChatBaseUrl('deepseek'), 'https://api.deepseek.com/v1');
  assert.equal(agentChatBaseUrl('openai'), 'https://api.openai.com/v1');
  assert.equal(agentChatBaseUrl('openrouter'), 'https://openrouter.ai/api/v1');
  assert.match(agentChatBaseUrl('dashscope') ?? '', /compatible-mode/);
  assert.equal(agentChatBaseUrl('unknown-vendor'), null);
});

test('agentModelCatalog returns Admin LLM rows only when a platform key can run them', async () => {
  // Default test env has no AGENT_LLM_* and typically no platform_keys — catalog must stay empty
  // so Studio does not advertise a dead cloud model.
  assert.equal(agentLlmConfigured(), false);
  const catalog = await agentModelCatalog();
  assert.equal(catalog.default, null);
  assert.deepEqual(catalog.data, []);
});
