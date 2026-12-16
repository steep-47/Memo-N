import { APP, BASE, EDITOR, USER } from '../../core/manager.js';
import { TableTwoStepSummary } from './separateTableUpdate.js?v=memon82';
import { COUNT_KEY, countState, countInterval, roundId, putRound, removeDeletedRounds, snapshotBatch, acknowledgeBatch, batchText } from './countRecordState.js';

const PREF_KEY = 'independent_record_api_enabled';
let generation = null;
let busy = false;
function enabled() {
    const s = USER.tableBaseSetting;
    return USER.getSettings?.()?.memo_n_settings?.[PREF_KEY] === true
        && s?.isExtensionAble !== false && s?.isAiWriteTable !== false;
}
function context() { return USER.getContext?.(); }
function state() { return countState(context()?.chatMetadata); }
function copy(hash) { return hash ? BASE.copyHashSheets(hash) : null; }
function visible(piece) {
    return String(piece?.mes ?? '').replace(/<tableEdit\b[^>]*>[\s\S]*?<\/tableEdit>/gi, '').trim();
}
function pairText(chat, index) {
    let user = '';
    for (let i = index - 1; i >= 0; i--) {
        if (chat[i]?.is_user === true) { user = visible(chat[i]); break; }
    }
    return (user ? '用户：' + user + '\n' : '') + (chat[index]?.name || '助手') + '：' + visible(chat[index]);
}
export function updateStatus() {
    const el = globalThis.document?.getElementById('memo-count-record-status');
    if (el) el.textContent = '待记录：' + (context()?.chatMetadata?.[COUNT_KEY]?.pending?.length ?? 0) + ' / ' + countInterval(USER.tableBaseSetting?.count_record_interval) + ' 轮';
}
function begin(type, _params, dryRun) {
    generation = null;
    const kind = String(type ?? 'normal').toLowerCase();
    if (busy || !enabled() || dryRun || ['quiet','impersonate','first_message'].includes(kind)) return;
    const ctx = context();
    const chat = ctx?.chat;
    if (!Array.isArray(chat) || !ctx.chatMetadata) return;
    const last = chat.at(-1);
    const base = last?.is_user === false ? last : null;
    generation = { chat, base, baseId: roundId(base), baseText: visible(base), baseSwipe: base?.swipe_id, startLength: chat.length, kind };
    const ledger = state();
    if (ledger && !ledger.baseline) ledger.baseline = copy(BASE.getLastSheetsPiece?.()?.piece?.memo_n_hash_sheets);
}
function matchesGeneration(job, piece, index) {
    if (!job || !piece || piece.is_user !== false) return false;
    if (piece === job.base) return visible(piece) !== job.baseText || piece.swipe_id !== job.baseSwipe;
    return index >= (job.base ? job.startLength - 1 : job.startLength);
}
async function captureRendered(chatId, type) {
    const job = generation;
    const ctx = context(), chat = ctx?.chat, index = Number(chatId), piece = chat?.[index];
    if (!enabled() || !job || chat !== job.chat || type === 'first_message' || !matchesGeneration(job, piece, index) || !visible(piece)) return;
    generation = null;
    const ledger = state();
    if (!ledger) return;
    const replaces = piece === job.base || (job.base && index === job.startLength - 1);
    const allowNew = !replaces || !job.baseId;
    const previousCount = ledger.pending.length;
    const changed = putRound(ledger, piece, pairText(chat, index), replaces ? job.baseId : null, allowNew);
    updateStatus();
    if (!changed) {
        // A swipe event can already have updated the pending text before render.
        if (replaces && ledger.pending.some(item => item.id === (roundId(piece) ?? job.baseId))) {
            EDITOR.success(`Memo-N：本轮记录已更新，当前计数 ${ledger.pending.length}/${countInterval(USER.tableBaseSetting.count_record_interval)} 轮（不重复计数）`, '', 2500);
        }
        return;
    }
    try { await USER.saveChat(); }
    catch (error) { EDITOR.warning('计数记录保存失败：' + (error?.message || error)); return; }
    if (context()?.chat !== chat) return;
    const interval = countInterval(USER.tableBaseSetting.count_record_interval);
    if (ledger.pending.length > previousCount) {
        EDITOR.success(`Memo-N：计数 +1，当前计数 ${ledger.pending.length}/${interval} 轮`, '', 2500);
    } else {
        EDITOR.success(`Memo-N：本轮记录已更新，当前计数 ${ledger.pending.length}/${interval} 轮（不重复计数）`, '', 2500);
    }
    if (ledger.pending.length >= interval) void flushCountedRecord(false);
}
async function updatePendingSwipe(chatId) {
    const ctx = context(), chat = ctx?.chat, index = Number(chatId), piece = chat?.[index];
    if (!enabled() || !piece || piece.is_user !== false || !roundId(piece)) return;
    const ledger = state();
    if (ledger && putRound(ledger, piece, pairText(chat, index), null, false)) {
        updateStatus();
        await USER.saveChat();
    }
}
async function reconcileDeletion(protectRegeneration = true) {
    const ctx = context(), chat = ctx?.chat;
    const ledger = ctx?.chatMetadata?.[COUNT_KEY];
    if (!ledger || !Array.isArray(chat)) return;
    const job = generation;
    // SillyTavern emits MESSAGE_DELETED during a normal regenerate, after
    // GENERATION_STARTED and before the replacement assistant message exists.
    const protectedId = protectRegeneration && job?.chat === chat && job.kind === 'regenerate'
        ? job.baseId : null;
    if (protectedId != null && !chat.some(piece => roundId(piece) === protectedId)) job.deletedBase = true;
    const removed = removeDeletedRounds(ledger, chat, protectedId);
    updateStatus();
    if (!removed) return;
    try { await USER.saveChat(); }
    catch (error) { EDITOR.warning('计数回退保存失败：' + (error?.message || error)); return; }
    if (context()?.chat === chat && enabled()) {
        EDITOR.success(`Memo-N：计数 -${removed}，当前计数 ${ledger.pending.length}/${countInterval(USER.tableBaseSetting.count_record_interval)} 轮`, '', 2500);
    }
}
async function finishDeletedRegeneration() {
    // Successful replacements are already consumed by captureRendered.
    // If regeneration ended without a replacement, discard its deleted round.
    if (!generation?.deletedBase || generation.chat !== context()?.chat) return;
    generation = null;
    await reconcileDeletion(false);
}
export async function flushCountedRecord(manual = false) {
    if (!enabled()) return null;
    const ctx = context(), chat = ctx?.chat, ledger = state();
    if (busy) { if (manual) EDITOR.info('计数记录正在执行'); return false; }
    if (!ledger?.pending.length) return null;
    const target = USER.getChatPiece?.()?.piece;
    if (!target || !chat?.includes(target)) { EDITOR.warning('计数记录：缺少可保存表格的助手消息，待记录内容仍保留。'); return false; }
    const batch = snapshotBatch(ledger);
    const previousBaseline = copy(ledger.baseline);
    busy = true;
    try {
        const result = await TableTwoStepSummary(manual ? 'manual' : 'auto', {
            targetPiece: target,
            todoChats: batchText(batch),
            expectedVisible: visible(target),
            forceFull: true,
            countedBatch: true,
            countedBaseline: previousBaseline,
            batchStillCurrent: () => context()?.chat === chat && chat.includes(target)
                && batch.every(item => ledger.pending.some(live => live.id === item.id && live.revision === item.revision)),
            onCountedCommit: () => {
                const oldPending = ledger.pending;
                const oldBaseline = ledger.baseline;
                acknowledgeBatch(ledger, batch, copy(target.memo_n_hash_sheets));
                return () => {
                    ledger.pending = oldPending;
                    ledger.baseline = oldBaseline;
                };
            },
        });
        if (result === true) EDITOR.success('计数记录完成：已统一检查 ' + batch.length + ' 轮对话');
        else if (result !== 'detached') EDITOR.warning('计数记录未完成，待记录内容已保留，不自动重试。');
        return result;
    } catch (error) {
        EDITOR.warning('计数记录失败：' + (error?.message || error));
        return false;
    } finally { busy = false; updateStatus(); }
}
export function installCountedRecord() {
    const events = APP.event_types;
    APP.eventSource.on(events.GENERATION_STARTED, begin);
    APP.eventSource.on(events.CHARACTER_MESSAGE_RENDERED, captureRendered);
    APP.eventSource.makeLast?.(events.CHARACTER_MESSAGE_RENDERED, captureRendered);
    if (events.MESSAGE_SWIPED) APP.eventSource.on(events.MESSAGE_SWIPED, updatePendingSwipe);
    if (events.MESSAGE_EDITED) APP.eventSource.on(events.MESSAGE_EDITED, updatePendingSwipe);
    if (events.MESSAGE_DELETED) APP.eventSource.on(events.MESSAGE_DELETED, () => reconcileDeletion(true));
    if (events.GENERATION_ENDED) APP.eventSource.on(events.GENERATION_ENDED, finishDeletedRegeneration);
    if (events.CHAT_CHANGED) APP.eventSource.on(events.CHAT_CHANGED, () => { generation = null; updateStatus(); });
    updateStatus();
}
