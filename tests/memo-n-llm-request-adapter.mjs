import assert from 'node:assert/strict';
import { appendSystemInstruction, resolveMessageCollection } from '../services/llmRequestAdapter.js';

const marker = '[memo-test]';
const original = {
    messages: [
        { role: 'system', content: 'preset system', extra: { keep: true } },
        { role: 'user', content: [{ type: 'text', text: 'continue' }, { type: 'image_url', image_url: { url: 'https://example.invalid/image' } }] },
    ],
    tools: [{ type: 'function', function: { name: 'reply' } }],
    response_format: { type: 'json_object' },
};
const before = structuredClone(original);
const result = appendSystemInstruction(original, marker + ' record only', marker);
assert.equal(result.ok, true);
assert.equal(result.key, 'messages');
assert.equal(original.messages.length, 3);
assert.equal(original.messages.at(-1).role, 'user', 'the original final user message remains final');
assert.equal(original.messages[1].role, 'system', 'instruction is inserted immediately before final user');
assert.deepEqual(original.messages[0], before.messages[0], 'existing system message is preserved byte-for-byte');
assert.deepEqual(original.messages[2], before.messages[1], 'multimodal user message is preserved byte-for-byte');
assert.deepEqual(original.tools, before.tools, 'tool definitions are untouched');
assert.deepEqual(original.response_format, before.response_format, 'structured output settings are untouched');
assert.equal(appendSystemInstruction(original, marker + ' record only', marker).duplicate, true,
    'repeated hooks must not append duplicate instructions');

const ordered = { ordered_prompts: [
    { role: 'system', content: 'preset prompt', identifier: 'main' },
    { role: 'user', content: 'latest' },
] };
const fallback = {
    messages: [{ content: 'not role tagged' }],
    ordered_prompts: [{ role: 'user', content: 'fallback user' }],
};
assert.equal(appendSystemInstruction(fallback, 'generic instruction').key, 'ordered_prompts');
assert.equal(fallback.messages[0].content, 'not role tagged', 'unsupported primary envelope remains untouched');

assert.equal(appendSystemInstruction(ordered, 'isolated instruction').key, 'ordered_prompts');
assert.equal(ordered.ordered_prompts.at(-1).role, 'user');
assert.equal(ordered.ordered_prompts.at(-2).role, 'system');
assert.equal(ordered.ordered_prompts[0].identifier, 'main');

for (const payload of [
    { prompt: 'custom string prompt', system_prompt: 'system' },
    { messages: [{ content: 'missing role' }] },
    { messages: ['not a message object'] },
    { input: [{ type: 'message', content: 'responses api' }] },
]) {
    const snapshot = structuredClone(payload);
    assert.equal(resolveMessageCollection(payload).ok, false);
    assert.deepEqual(payload, snapshot, 'unknown request shape must not be mutated');
}

console.log('memo-n-llm-request-adapter PASS: role/content detection, multimodal preservation, tool/schema preservation, duplicate guard, fail-closed unknown shapes');
