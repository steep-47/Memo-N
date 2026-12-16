// The pending queue is the counter: it is persisted in chat metadata and never
// derived from the number or position of messages in the chat transcript.
export const COUNT_KEY = 'memo_n_counted_record_v1';
export const ROUND_KEY = 'memo_n_counted_round_id';
export function countInterval(value) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 1 ? n : 5;
}
export function countState(metadata) {
    if (!metadata || typeof metadata !== 'object') return null;
    if (!metadata[COUNT_KEY]) metadata[COUNT_KEY] = { next: 1, pending: [], baseline: null };
    return metadata[COUNT_KEY];
}
export function roundId(piece) {
    return piece?.extra?.[ROUND_KEY] ?? piece?.memo_n_counted_round_id ?? null;
}
export function rememberRound(piece, id) {
    piece.extra ??= {};
    piece.extra[ROUND_KEY] = id;
    piece.memo_n_counted_round_id = id;
}
export function putRound(state, piece, text, priorId = null, allowNew = true) {
    const id = roundId(piece) ?? priorId;
    if (id !== null) {
        const existing = state.pending.find(item => item.id === id);
        if (!existing) return false; // already committed, not a new dialogue round
        rememberRound(piece, id);
        if (existing.text === text) return false;
        existing.text = text;
        existing.revision++;
        return true;
    }
    if (!allowNew || !String(text).trim()) return false;
    const next = state.next++;
    rememberRound(piece, next);
    state.pending.push({ id: next, revision: 0, text: String(text) });
    return true;
}
// Reconcile only after an actual deletion event, using persistent round IDs.
// The monotonic ID allocator and already committed memories are not rolled back.
export function removeDeletedRounds(state, chat, protectedId = null) {
    if (!state || !Array.isArray(chat)) return 0;
    const live = new Set(chat.filter(piece => piece?.is_user === false).map(roundId));
    const before = state.pending.length;
    state.pending = state.pending.filter(item => item.id === protectedId || live.has(item.id));
    return before - state.pending.length;
}
export function snapshotBatch(state) {
    return state.pending.map(item => ({ ...item }));
}
export function acknowledgeBatch(state, batch, baseline) {
    state.pending = state.pending.filter(item => !batch.some(done => done.id === item.id && done.revision === item.revision));
    state.baseline = baseline;
}
export function batchText(batch) {
    return batch.map((item, i) => '【待记录对话 ' + (i + 1) + '】\n' + item.text).join('\n\n');
}
