import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentLlmConfigured, agentModelCatalog } from './agent-llm.ts';

test('agentModelCatalog is empty when AGENT_LLM is not configured', () => {
  // Default test env has no AGENT_LLM_* — catalog must not advertise a dead model.
  assert.equal(agentLlmConfigured(), false);
  const catalog = agentModelCatalog();
  assert.equal(catalog.default, null);
  assert.deepEqual(catalog.data, []);
});
