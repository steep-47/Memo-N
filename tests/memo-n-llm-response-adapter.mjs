import assert from 'node:assert/strict';
import {
    extractResponseText,
    extractStreamText,
    parseSseBuffer,
} from '../services/llmResponseAdapter.js';

assert.equal(extractResponseText({ choices: [{ message: { content: 'openai text' } }] }), 'openai text');
assert.equal(extractResponseText({ choices: [{ message: { content: [{ type: 'text', text: 'part A' }, { type: 'text', text: 'part B' }] } }] }), 'part Apart B');
assert.equal(extractResponseText({ output_text: 'responses text' }), 'responses text');
assert.equal(extractResponseText({ data: { choices: [{ message: { content: 'wrapped proxy text' } }] } }), 'wrapped proxy text');
assert.equal(extractResponseText({ message: { content: 'ollama-style text' } }), 'ollama-style text');
assert.equal(extractResponseText({ output: [{ content: [{ type: 'output_text', text: 'output item' }] }] }), 'output item');
assert.equal(extractResponseText({ content: [{ type: 'text', text: 'anthropic text' }] }), 'anthropic text');
assert.equal(extractResponseText({ candidates: [{ content: { parts: [{ text: 'gemini text' }] } }] }), 'gemini text');
assert.equal(extractResponseText({ choices: [{ message: { tool_calls: [{ function: { name: 'reply', arguments: '{"x":1}' } }] } }] }), '',
    'tool-only payloads must not be stringified into record instructions');
assert.equal(extractResponseText({ choices: [{ message: { content: null } }] }), '');

assert.equal(extractStreamText({ choices: [{ delta: { content: 'delta' } }] }), 'delta');
assert.equal(extractStreamText({ choices: [{ delta: { content: [{ text: 'block' }] } }] }), 'block');
assert.equal(extractStreamText({ type: 'content_block_delta', delta: { text: 'anthropic delta' } }), 'anthropic delta');
assert.equal(extractStreamText({ candidates: [{ content: { parts: [{ text: 'gemini delta' }] } }] }), 'gemini delta');

const first = parseSseBuffer('data: {"choices":[{"delta":{"content":"a"}}]}\r\n\r\n: heartbeat\r\ndata: [DONE]\r\n\r\npartial');
assert.deepEqual(first.events, ['{"choices":[{"delta":{"content":"a"}}]}', '[DONE]']);
assert.equal(first.rest, 'partial');
const last = parseSseBuffer(first.rest + '\n\ndata: {"choices":[{"delta":{"content":"b"}}]}', true);
assert.deepEqual(last.events, ['{"choices":[{"delta":{"content":"b"}}]}']);
assert.equal(last.rest, '');

const multiline = parseSseBuffer('data: {"a":\ndata: 1}\n\n', true);
assert.deepEqual(multiline.events, ['{"a":\n1}']);

console.log('memo-n-llm-response-adapter PASS: OpenAI, Responses, Anthropic, Gemini, content blocks, tool-only fail-closed, SSE framing');


const chunks = [
    { type: 'response.output_text.delta', delta: '正文' },
    { type: 'response.function_call_arguments.delta', delta: 'ignored' },
    { type: 'response.output_text.delta', delta: '结束' },
    { type: 'response.output_text.done', text: '正文结束' },
];
const wire = chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\r\n\r\n').join('');
for (let i = 0; i <= wire.length; i++) {
    const prefix = parseSseBuffer(wire.slice(0, i));
    const suffix = parseSseBuffer(prefix.rest + wire.slice(i), true);
    assert.equal([...prefix.events, ...suffix.events].map(event => extractStreamText(JSON.parse(event))).join(''), '正文结束');
}
for (const extract of [extractStreamText, extractResponseText]) {
    assert.equal(extract({ candidates: [{ content: { parts: [{ thought: true, text: 'hidden' }, { text: 'visible' }] } },
        { index: 1, content: { parts: [{ text: 'alternate' }] } }] }), 'visible');
    assert.equal(extract({ candidates: {} }), '');
    assert.equal(extract({ candidates: [{ index: 1, content: { parts: [{ text: 'alternate' }] } }] }), '');
}
assert.equal(extractResponseText({ output: [{ type: 'reasoning', content: [{ text: 'hidden' }] },
    { type: 'message', content: [{ type: 'output_text', text: 'visible' }] }] }), 'visible');
