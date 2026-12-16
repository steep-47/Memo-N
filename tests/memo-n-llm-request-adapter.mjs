import assert from 'node:assert/strict';
import { appendSystemInstruction, resolveMessageCollection } from '../services/llmRequestAdapter.js';

const marker = '[memo-test]';
const original = {
    messages: [
        { role: 'system', content: 'preset system', extra: { keep: true } },
        { role: 'user', content: [{ type: 'text', text: 'continue' }, { type: 'image_url', image_url: { url: 'https://example.invalid/image' } }] },
    ],
    tools: [{ type: 'function', function: { name: 'reply' } }],
    response_format: { type: 'text' },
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

// Reconstructed protocol shapes from a tool-based preset; no preset source,
// tool implementation, or private user content is included.
for (const contract of [
    { tool_choice: 'required' },
    { tool_choice: { type: 'function', function: { name: 'render_reply' } } },
    { tool_choice: { type: 'any' } },
    { tool_choice: { type: 'tool', name: 'render_reply' } },
    { toolConfig: { functionCallingConfig: { mode: 'ANY' } } },
    { response_format: { type: 'json_object' } },
    { response_format: { type: 'json_schema', json_schema: { name: 'reply', schema: { type: 'object' } } } },
    { text: { format: { type: 'json_schema' } } },
    { generationConfig: { responseMimeType: 'application/json' } },
]) {
    const payload = { messages: [
        { role: 'system', content: 'original instructions' },
        { role: 'user', content: 'continue' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call_a', type: 'function', function: { name: 'context', arguments: '{}' } }] },
        { role: 'tool', content: '{}', tool_call_id: 'call_a' },
    ], tools: [{ type: 'function', function: { name: 'render_reply' } }], ...contract };
    const snapshot = structuredClone(payload);
    const result = appendSystemInstruction(payload, marker);
    assert.equal(result.ok, false);
    assert.equal(result.conflict, true);
    assert.deepEqual(payload, snapshot, 'mandatory output contract must remain untouched');
}
const optionalTools = { messages: [{ role: 'user', content: 'continue' }], tool_choice: 'auto' };
assert.equal(appendSystemInstruction(optionalTools, marker).changed, true);

console.log('memo-n-llm-request-adapter PASS: role/content detection, multimodal preservation, tool/schema preservation, duplicate guard, fail-closed unknown shapes');


const render = {messages:[{role:'user',content:'continue'}], tool_choice:{type:'function',function:{name:'render_scene'}}, tools:[{type:'function',function:{name:'render_scene',description:'Render story as a chat message',parameters:{type:'object',properties:{analysis:{type:'string',description:'thinking'},body:{type:'string',description:'full reply, preserve line breaks'}},required:['analysis','body']}}}]};
const renderBefore = structuredClone(render);
const adapted = appendSystemInstruction(render, marker, marker);
assert.deepEqual(adapted.carrier,{tool:'render_scene',field:'body'});
assert.deepEqual(render.tools,renderBefore.tools);
assert.deepEqual(render.tool_choice,renderBefore.tool_choice);
assert.equal(render.messages[0].role,'system');
assert.ok(render.messages[0].content.includes('"body"'));
const constrained = structuredClone(renderBefore);
constrained.tools[0].function.parameters.properties.body.maxLength = 20;
assert.equal(appendSystemInstruction(constrained,marker).ok,false);
const ambiguous = structuredClone(renderBefore);
ambiguous.tools[0].function.parameters.properties.analysis.description = 'full reply';
assert.equal(appendSystemInstruction(ambiguous,marker).ok,false);
