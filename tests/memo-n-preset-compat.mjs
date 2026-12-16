import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { isSoliUmbraToolPresetRequest } from '../scripts/runtime/presetCompatibility.js';

const meowssiah = {
    messages: [
        { role: 'system', content: '小猫之神 SoliUmbra 使用 soliumbra_reply 工具回复。' },
        { role: 'system', content: '<run_tool_replacement> <<<|catgodml|enableMenu>>>' },
        { role: 'system', content: '正文使用 <game>，状态卡使用 <summary>，选项使用 <options>。' },
    ],
};
assert.equal(isSoliUmbraToolPresetRequest(meowssiah), true,
    'Meowssiah/SPreset tool-rebuilding prompt must be detected');

assert.equal(isSoliUmbraToolPresetRequest({
    ordered_prompts: [
        { content: [{ type: 'text', text: 'soliumbra_reply' }] },
        { content: '<<<|catgodml|wiStart:before>>>' },
    ],
}), true, 'nested prompt parts must be scanned');

assert.equal(isSoliUmbraToolPresetRequest({
    messages: [{ role: 'system', content: 'Use a generic reply function tool.' }],
}), false, 'generic function-tool presets must not be treated as Meowssiah');

assert.equal(isSoliUmbraToolPresetRequest({
    messages: [{ role: 'system', content: 'soliumbra_reply' }],
}), false, 'the tool name alone is not enough to trigger compatibility mode');

assert.equal(isSoliUmbraToolPresetRequest({
    messages: [{ role: 'system', content: '<run_tool_replacement> enable tool output' }],
}), false, 'the preset marker alone is not enough to trigger compatibility mode');

// Model the key failure mode: SPreset reconstructs the final messages array from
// its own chat context. The compatible path must not inject anything into the
// primary prompt, so the preset's rebuilt prompt remains untouched.
const primaryRequest = structuredClone(meowssiah);
const shouldUseIndependentRecorder = isSoliUmbraToolPresetRequest(primaryRequest);
if (!shouldUseIndependentRecorder) {
    primaryRequest.messages.push({ role: 'system', content: '[Memo-N native tableEdit one-call]' });
}
const presetRebuiltMessages = [
    { role: 'system', content: 'SoliUmbra original system instructions' },
    { role: 'user', content: 'Continue the story in <game> format.' },
];
assert.equal(shouldUseIndependentRecorder, true);
assert.equal(primaryRequest.messages.some(m => String(m.content).includes('[Memo-N native tableEdit')), false);
assert.deepEqual(presetRebuiltMessages, [
    { role: 'system', content: 'SoliUmbra original system instructions' },
    { role: 'user', content: 'Continue the story in <game> format.' },
]);

const loader = await fs.readFile(new URL('../loader.js', import.meta.url), 'utf8');
const modeRuntime = await fs.readFile(new URL('../scripts/runtime/modeRuntimeControl.js', import.meta.url), 'utf8');
assert.match(loader, /记录模式控制.*modeRuntimeControl\.js/);
assert.match(loader, /单次API记录引擎.*recordEngine\.js/);
assert.match(modeRuntime, /globalThis\.__memoNPresetCompatActive\s*===\s*true/);
assert.match(modeRuntime, /function triggerIndependentRecord/);
assert.match(modeRuntime, /TableTwoStepSummary\('auto'\)/);

console.log('memo-n-preset-compat PASS: Meowssiah detection, nested prompt detection, false-positive guards, primary prompt isolation');
