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

// A free-text suffix is incompatible with a request that mandates a tool
// invocation or a structured JSON response. Do not modify the provider's
// contract, tool schema, or selection policy to make room for our record.
function incompatibleOutput(payload) {
    const choice = payload.tool_choice;
    const choiceType = typeof choice === 'string' ? choice.toLowerCase() : String(choice?.type ?? '').toLowerCase();
    if (['required', 'any', 'function', 'tool'].includes(choiceType)
        || (choice && typeof choice === 'object' && (choice.function?.name || choice.name))) {
        return 'forced tool invocation';
    }
    const geminiMode = String(payload.toolConfig?.functionCallingConfig?.mode
        ?? payload.tool_config?.function_calling_config?.mode ?? '').toUpperCase();
    if (geminiMode === 'ANY') return 'forced tool invocation';
    const format = String(payload.response_format?.type ?? payload.text?.format?.type ?? '').toLowerCase();
    const mime = String(payload.generationConfig?.responseMimeType ?? '').toLowerCase();
    if (['json_object', 'json_schema'].includes(format) || mime === 'application/json') {
        return 'structured JSON response';
    }
    return '';
}

export function appendSystemInstruction(payload, instruction, marker = '') {
    const resolved = resolveMessageCollection(payload);
    if (!resolved.ok) return resolved;
    const conflict = incompatibleOutput(payload);
    if (conflict) return { ok: false, reason: conflict, conflict: true };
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

