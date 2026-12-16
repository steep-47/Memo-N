/**
 * Non-destructive adapter for common chat-completion request envelopes.
 * Only adapts arrays whose entries already expose role/content fields. Unknown
 * preset-specific structures are left untouched rather than guessed or coerced.
 */

const MESSAGE_KEYS = ['messages', 'ordered_prompts'];

export function resolveMessageCollection(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return { ok: false, reason: 'request payload is not an object' };
    }
    let unsupportedReason = '';
    for (const key of MESSAGE_KEYS) {
        const list = payload[key];
        if (!Array.isArray(list)) continue;
        if (list.some(item => !item || typeof item !== 'object' || Array.isArray(item)
            || typeof item.role !== 'string' || !Object.prototype.hasOwnProperty.call(item, 'content'))) {
            unsupportedReason ||= `${key} is not a role/content message array`;
            continue;
        }
        return { ok: true, key, messages: list };
    }
    return { ok: false, reason: unsupportedReason || 'no supported messages or ordered_prompts array' };
}

export function appendSystemInstruction(payload, instruction, marker = '') {
    const resolved = resolveMessageCollection(payload);
    if (!resolved.ok) return resolved;
    if (marker && resolved.messages.some(message => String(message.content ?? '').includes(marker))) {
        return { ...resolved, changed: false, duplicate: true };
    }

    const messages = resolved.messages.slice();
    let insertionIndex = messages.length;
    for (let index = messages.length - 1; index >= 0; index--) {
        if (String(messages[index]?.role ?? '').toLowerCase() === 'user') {
            insertionIndex = index;
            break;
        }
    }
    messages.splice(insertionIndex, 0, { role: 'system', content: String(instruction ?? '') });
    payload[resolved.key] = messages;
    return { ok: true, key: resolved.key, changed: true, messages };
}
