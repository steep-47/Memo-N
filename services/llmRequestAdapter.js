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

// Only use explicitly described display-text fields of a forced rendering tool.
// Never guess a tool's purpose from its name or alter its schema.
export function resolveToolTextCarrier(payload) {
    const choice = payload?.tool_choice;
    const type = typeof choice === 'string' ? choice.toLowerCase() : String(choice?.type ?? '').toLowerCase();
    const name = choice?.function?.name ?? choice?.name;
    const forced = ['required', 'any', 'function', 'tool'].includes(type) || !!name;
    if (!forced || !Array.isArray(payload.tools)) return null;
    const tools = payload.tools.map(tool => tool?.function ?? tool).filter(Boolean);
    const candidates = name ? tools.filter(tool => tool.name === name) : tools;
    if (candidates.length !== 1) return null;
    const tool = candidates[0];
    const description = String(tool.description ?? '');
    if (!/(?:正文|聊天消息|故事内容|回复内容|chat message|story|visible reply|display text)/i.test(description)
        || !/(?:发布|展示|输出|显示|publish|render|display|output)/i.test(description)) return null;
    const schema = tool.parameters ?? tool.input_schema;
    if (schema?.type !== 'object' || !schema.properties || !Array.isArray(schema.required)
        || Object.keys(schema).some(key => !['type','properties','required','additionalProperties','description','title'].includes(key))) return null;
    const fields = Object.entries(schema.properties).filter(([key, field]) =>
        schema.required.includes(key) && field?.type === 'string'
        && Object.keys(field).every(k => ['type','description','title'].includes(k))
        && /(?:正文|聊天内容|完整回复|visible reply|story text|chat text|response text|full reply|full response)/i.test(String(field.description ?? ''))
        && !/(?:思考|推理|reasoning|thinking)/i.test(String(field.description ?? '')));
    if (fields.length !== 1 || typeof tool.name !== 'string' || !tool.name) return null;
    return { tool: tool.name, field: fields[0][0] };
}

export function appendSystemInstruction(payload, instruction, marker = '') {
    const resolved = resolveMessageCollection(payload);
    if (!resolved.ok) return resolved;
    const conflict = incompatibleOutput(payload);
    const carrier = conflict === 'forced tool invocation' ? resolveToolTextCarrier(payload) : null;
    if (conflict && !carrier) return { ok: false, reason: conflict, conflict: true };
    if (carrier) {
        // The record stays inside an existing string value, never outside the tool JSON.
        instruction = String(instruction ?? '') + '\n\n[Memo-N 工具正文传输]\n'
            + '必须遵守预设工具输出协议。调用既有工具 ' + JSON.stringify(carrier.tool)
            + '，在其既有字符串字段 ' + JSON.stringify(carrier.field)
            + ' 内按原正文格式附带本轮唯一 tableEdit 记录块。'
            + '不要在工具参数对象之外输出记录，不要新增字段或调用其他工具。'
            + '若正文有单一 XML 根节点，记录放在根节点闭合前。';
    }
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
    return { ok: true, key: resolved.key, changed: true, messages, ...(carrier ? { carrier } : {}) };
}

