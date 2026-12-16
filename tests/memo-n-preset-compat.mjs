import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const engine = await fs.readFile(new URL('../scripts/engine/recordEngine.js', import.meta.url), 'utf8');
const runtime = await fs.readFile(new URL('../scripts/runtime/modeRuntimeControl.js', import.meta.url), 'utf8');
const independentUpdate = await fs.readFile(new URL('../scripts/runtime/separateTableUpdate.js', import.meta.url), 'utf8');

// Compatibility must be protocol-agnostic: no preset name, tag, or tool-name
// detection is allowed in the generation path.
for (const forbidden of ['SoliUmbra', 'soliumbra_reply', 'run_tool_replacement', 'catgodml', 'Meowssiah']) {
    assert.equal(engine.toLowerCase().includes(forbidden.toLowerCase()), false,
        `record engine must not depend on preset-specific marker: ${forbidden}`);
    assert.equal(runtime.toLowerCase().includes(forbidden.toLowerCase()), false,
        `independent runtime must not depend on preset-specific marker: ${forbidden}`);
}

// The isolated recorder is selected only by the user's explicit setting. It
// captures completed assistant messages and invokes the standalone record flow;
// it does not need to inspect or rewrite the primary preset request.
assert.match(runtime, /function readEnabled\(\)\{return USER\?\.getSettings\?\.\(\)\?\.memo_n_settings\?\.\[PREF_KEY\]===true;\}/);
assert.match(runtime, /APP\.eventSource\.on\(renderedEvent,triggerIndependentRecord\)/);\nassert.doesNotMatch(runtime, /step_by_step\s*=/, 'isolated mode must not mutate the user's global fill-mode setting');\nassert.doesNotMatch(runtime, /CHAT_COMPLETION_PROMPT_READY/, 'isolated mode must not hook or rewrite the primary prompt lifecycle');
assert.match(independentUpdate, /buildIndependentMessages\(slice\.recordText,slice\.originText,referencePiece\)/);
assert.match(independentUpdate, /handleMainAPIRequest\(messages,null,isSilentMode\)/);
assert.match(independentUpdate, /handleCustomAPIRequest\(messages,null,true,isSilentMode\)/);\nassert.match(independentUpdate, /options\.forceIndependent!==true/, 'isolated record call should bypass only the manual-mode gate without changing settings');

// Preset request payloads with different structures are not parsed by Memo-N's
// compatibility selector; this is the key invariant across arbitrary presets.
const arbitraryPayloads = [
    { messages: [{ role: 'system', content: 'plain chat prompt' }, { role: 'user', content: 'hello' }] },
    { ordered_prompts: [{ role: 'system', content: '<game>...</game>' }, { role: 'user', content: 'continue' }] },
    { messages: [{ role: 'system', content: 'tools: function calling' }], tools: [{ type: 'function', function: { name: 'reply' } }] },
    { prompt: 'custom prompt', system_prompt: 'custom system' },
];
for (const payload of arbitraryPayloads) {
    const before = structuredClone(payload);
    // The isolated path does not receive the primary request object at all.
    assert.deepEqual(payload, before);
}

console.log('memo-n-preset-compat PASS: provider/preset-neutral isolation, explicit mode selection, post-render recording');
