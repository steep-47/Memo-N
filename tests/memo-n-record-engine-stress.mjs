import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { isSoliUmbraToolPresetRequest } from '../scripts/runtime/presetCompatibility.js';

let activeChat = [];
let activeRows = [];
let saveCalls = 0;
let failNextSave = false;
let executed = 0;
const listeners = new Map();
const events = {
    GENERATION_STARTED: 'started',
    CHAT_COMPLETION_SETTINGS_READY: 'inject',
    CHARACTER_MESSAGE_RENDERED: 'rendered',
    GENERATION_ENDED: 'ended',
};
const APP = {
    event_types: events,
    eventSource: {
        on(name, fn) { listeners.set(name, fn); },
        makeLast() {},
    },
};
const USER = {
    getSettings: () => ({ memo_n_settings: {} }),
    get tableBaseSetting() { return { isExtensionAble: true, isAiReadTable: true, isAiWriteTable: true, injection_mode: 'normal' }; },
    getContext: () => ({ chat: activeChat, updateMessageBlock() {} }),
    getChatPiece: () => ({ piece: activeChat.at(-1), deep: activeChat.length - 1 }),
    saveChat: async () => {
        saveCalls++;
        if (failNextSave) { failNextSave = false; throw new Error('simulated save failure'); }
        return true;
    },
};
const BASE = {
    getChatSheets: () => [],
    getLastSheetsPiece: () => ({ piece: activeChat.at(-1) }),
    initHashSheet: () => ({ memo_n_hash_sheets: { rows: structuredClone(activeRows) } }),
    copyHashSheets: value => structuredClone(value),
    refreshContextView: async () => {},
};
const notices = [];
const EDITOR = Object.fromEntries(['info','warning','error','success'].map(name => [name, (...args) => notices.push([name, ...args])]));
const executeMemoTableEdit = (_raw, piece) => {
    executed++;
    activeRows.push('written-' + executed);
    saveMemoSnapshot(piece);
    return { ok: true, changed: true, count: 1, recordBlock: '<tableEdit><!-- insertRow(0,{0:"x"}) --></tableEdit>' };
};
const restoreMemoSnapshot = snapshot => {
    activeRows = structuredClone(snapshot?.rows ?? []);
    return { ok: true, error: '' };
};
const saveMemoSnapshot = chat => {
    chat.memo_n_hash_sheets = { rows: structuredClone(activeRows) };
    if (!chat.extra || typeof chat.extra !== 'object') chat.extra = {};
    chat.extra.memo_n_swipe_hash_sheets = structuredClone(chat.memo_n_hash_sheets);
};
const parseRelayTableEditEnvelope = (text, reply = '', token = '') => {
    const source = String(text ?? '');
    const match = source.match(/<tableEdit memo-round="([^"]+)">/);
    if (!match || (token && match[1] !== token) || !source.includes('</tableEdit>')) {
        return { ok: false, error: '未找到本轮正式Memo-N记录块', rawTableEdit: source };
    }
    return {
        ok: true,
        reply: '本轮正文',
        tableEdit: '<tableEdit><!-- insertRow(0,{0:"x"}) --></tableEdit>',
        rawTableEdit: source,
        changes: [],
    };
};
const parseRecordEnvelope = () => ({ ok: false, error: 'invalid legacy envelope' });
const parseRelayTaggedEnvelope = () => ({ ok: false, error: 'invalid legacy envelope' });
const changesToStrictCalls = () => '';
globalThis.crypto ??= { randomUUID: () => 'round-' + Math.random().toString(16).slice(2) };
globalThis.__memoNEngineMocks = {
    APP, BASE, EDITOR, USER, executeMemoTableEdit, restoreMemoSnapshot, saveMemoSnapshot,
    parseRecordEnvelope, parseRelayTableEditEnvelope, parseRelayTaggedEnvelope, changesToStrictCalls, isSoliUmbraToolPresetRequest,
};

let source = await fs.readFile(new URL('../scripts/engine/recordEngine.js', import.meta.url), 'utf8');
source = source
    .replace("import { APP, BASE, EDITOR, USER } from '../../core/manager.js';",
        'const { APP, BASE, EDITOR, USER } = globalThis.__memoNEngineMocks;')
    .replace("import { executeMemoTableEdit, restoreMemoSnapshot, saveMemoSnapshot } from '../runtime/safeTableExecutor.js?v=memon92';",
        'const { executeMemoTableEdit, restoreMemoSnapshot, saveMemoSnapshot } = globalThis.__memoNEngineMocks;')
    .replace("import { isSoliUmbraToolPresetRequest } from '../runtime/presetCompatibility.js?v=memon01';",
        'const { isSoliUmbraToolPresetRequest } = globalThis.__memoNEngineMocks;')
    .replace(/^import \{\s*changesToStrictCalls,[\s\S]*?\} from '\.\/recordEnvelope\.js\?v=memon85';/m,
        'const { changesToStrictCalls, parseRecordEnvelope, parseRelayTableEditEnvelope, parseRelayTaggedEnvelope } = globalThis.__memoNEngineMocks;');
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

function startRound(chat) {
    activeChat = chat;
    listeners.get(events.GENERATION_STARTED)('normal', {}, false);
    const payload = { messages: [{ role: 'user', content: '继续剧情' }] };
    listeners.get(events.CHAT_COMPLETION_SETTINGS_READY)(payload);
    const contract = payload.messages.find(item => item.role === 'system')?.content ?? '';
    const token = contract.match(/memo-round="([^"]+)"/)?.[1];
    assert.ok(token, 'generation must receive a unique round token');
    return token;
}
function completeRound(chat, token, body) {
    const piece = chat.at(-1);
    piece.mes = body ?? '<tableEdit memo-round="' + token + '"><!-- insertRow(0,{0:"x"}) --></tableEdit>';
    listeners.get(events.CHARACTER_MESSAGE_RENDERED)(chat.length - 1);
    listeners.get(events.GENERATION_ENDED)();
    return piece.__memoStrictPersistence;
}

// Scenario 1: switching chats during a generation must detach the old round.
activeRows = ['chat-A-baseline'];
const chatA = [{ is_user: false, mes: 'A prior message', swipe_id: 0, memo_n_hash_sheets: { rows: ['chat-A-baseline'] } }];
const tokenA = startRound(chatA);
const chatB = [{ is_user: false, mes: 'B prior message', swipe_id: 0, memo_n_hash_sheets: { rows: ['chat-B-baseline'] } }];
activeRows = ['chat-B-baseline'];
activeChat = chatB;
listeners.get(events.GENERATION_ENDED)();
await Promise.resolve();
assert.deepEqual(activeRows, ['chat-B-baseline'], 'stale generation from chat A must not mutate chat B');
assert.equal(executed, 0, 'detached generation must not execute table edits');

// Scenario 2: valid round writes once and persists the exact current message.
activeRows = ['chat-C-baseline'];
const chatC = [{ is_user: false, mes: 'C prior message', swipe_id: 0, memo_n_hash_sheets: { rows: ['chat-C-baseline'] } }];
const tokenC = startRound(chatC);
const persistenceC = completeRound(chatC, tokenC);
await persistenceC;
assert.equal(executed, 1, 'valid round executes exactly once');
assert.deepEqual(activeRows, ['chat-C-baseline', 'written-1']);
assert.equal(chatC[0].mes, '本轮正文');
assert.ok(chatC[0].extra.memo_n_record_block.includes('<tableEdit'));
assert.ok(chatC[0].memo_n_hash_sheets.rows.includes('written-1'));

// Scenario 3: invalid/incomplete AI envelope must preserve all existing rows.
activeRows = ['keep-1', 'keep-2'];
const chatD = [{ is_user: false, mes: 'D prior message', swipe_id: 0, memo_n_hash_sheets: { rows: ['keep-1','keep-2'] } }];
const tokenD = startRound(chatD);
const persistenceD = completeRound(chatD, tokenD, '<tableEdit memo-round="wrong-token"><!-- deleteRow(0,0,"") --></tableEdit>');
await persistenceD;
assert.deepEqual(activeRows, ['keep-1', 'keep-2'], 'invalid AI response cannot partially mutate memory');
assert.equal(executed, 1, 'invalid AI response must not call table executor');
assert.ok(chatD[0].extra.memo_n_record_failure, 'invalid response must leave a recoverable failure record');

// Scenario 4: save failure rolls table data back to the pre-generation baseline.
activeRows = ['save-baseline'];
const chatE = [{ is_user: false, mes: 'E prior message', swipe_id: 0, memo_n_hash_sheets: { rows: ['save-baseline'] } }];
const tokenE = startRound(chatE);
failNextSave = true;
const persistenceE = completeRound(chatE, tokenE);
await persistenceE;
assert.deepEqual(activeRows, ['save-baseline'], 'failed save must restore the previous memory baseline');
assert.ok(chatE[0].extra.memo_n_record_failure, 'failed persistence must be recorded for recovery');

// Scenario 5: same message + swipe cannot be processed twice.
const beforeDuplicate = executed;
listeners.get(events.GENERATION_ENDED)();
await Promise.resolve();
assert.equal(executed, beforeDuplicate, 'duplicate completion event must not reapply the same memory edit');

// Scenario 6: a tool-rebuilding preset must not receive the one-call tableEdit contract.
globalThis.__memoNPresetCompatActive = false;
const presetChat = [{ is_user: false, mes: 'previous preset message', swipe_id: 0 }];
activeChat = presetChat;
listeners.get(events.GENERATION_STARTED)('normal', {}, false);
const presetPayload = {
    messages: [
        { role: 'system', content: 'SoliUmbra uses soliumbra_reply and <run_tool_replacement>.' },
        { role: 'user', content: 'Continue in <game> format and return <summary>.' },
    ],
};
const presetPayloadBefore = structuredClone(presetPayload);
listeners.get(events.CHAT_COMPLETION_SETTINGS_READY)(presetPayload);
assert.deepEqual(presetPayload, presetPayloadBefore,
    'preset primary request must remain byte-for-byte unchanged by Memo-N');
assert.equal(globalThis.__memoNPresetCompatActive, true,
    'tool-rebuilding preset should activate independent record mode');
listeners.get(events.GENERATION_ENDED)();
globalThis.__memoNPresetCompatActive = false;

console.log('memo-n-record-engine-stress PASS: chat-switch isolation, single-apply, invalid-envelope no-op, save-failure rollback, duplicate-event guard');
