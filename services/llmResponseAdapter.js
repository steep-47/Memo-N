/**
 * Provider-neutral response normalization for Memo-N's auxiliary record API.
 * This module never mutates provider payloads. Unknown/tool-only payloads fail
 * closed instead of being stringified into potentially destructive table edits.
 */

function textFromParts(value) {
    if (typeof value === 'string') return value;
    if (!Array.isArray(value)) return '';
    return value.map(part => {
        if (typeof part === 'string') return part;
        if (!part || typeof part !== 'object') return '';
        if (part.thought === true || (part.type && !['text', 'output_text', 'text_delta'].includes(part.type))) return '';
        if (typeof part.text === 'string') return part.text;
        if (typeof part.output_text === 'string') return part.output_text;
        if (typeof part.content === 'string') return part.content;
        return '';
    }).filter(Boolean).join('');
}

function firstChoice(response) {
    return Array.isArray(response?.choices) ? response.choices[0] : null;
}

function candidateText(payload) {
    const candidates = payload?.candidates;
    if (!Array.isArray(candidates)) return '';
    const first = candidates.find(item => (item?.index ?? 0) === 0);
    return textFromParts(first?.content?.parts);
}

export function extractResponseText(response, seen = new Set()) {
    if (typeof response === 'string') return response;
    if (!response || typeof response !== 'object' || seen.has(response)) return '';
    seen.add(response);

    const choice = firstChoice(response);
    const message = choice?.message ?? choice?.delta;
    const candidates = [
        message?.content,
        choice?.text,
        response.message?.content,
        response.message,
        response.text,
        response.output_text,
        response.content,
    ];
    for (const candidate of candidates) {
        const text = textFromParts(candidate);
        if (text.trim()) return text;
    }

    // Responses API: output[].content[].{type:"output_text",text:"..."}
    if (Array.isArray(response.output)) {
        const text = response.output
            .filter(item => !item?.type || item.type === 'message')
            .map(item => textFromParts(item?.content)).join('');
        if (text.trim()) return text;
    }

    // Gemini-compatible candidates[].content.parts[].text
    const geminiText = candidateText(response);
    if (typeof geminiText === 'string' && geminiText.trim()) return geminiText;

    // Common proxy wrappers return the provider payload under data/result/response.
    for (const nested of [response.data, response.result, response.response]) {
        if (nested && (typeof nested === 'object' || typeof nested === 'string')) {
            const nestedText = extractResponseText(nested, seen);
            if (nestedText.trim()) return nestedText;
        }
    }

    return '';
}

export function extractStreamText(payload) {
    if (typeof payload === 'string') return payload;
    if (!payload || typeof payload !== 'object') return '';

    if (payload.type === 'response.output_text.delta') {
        return typeof payload.delta === 'string' ? payload.delta : '';
    }
    // Ignore final snapshots, reasoning and argument deltas after streamed text.
    if (String(payload.type ?? '').startsWith('response.')) return '';
    if (payload.type === 'content_block_delta' && payload.delta?.type
        && payload.delta.type !== 'text_delta') return '';
    const choice = firstChoice(payload);
    const delta = choice?.delta ?? choice?.message;
    const candidates = [
        delta?.content,
        choice?.text,
        payload.delta?.text,
        payload.text,
        payload.output_text,
    ];
    for (const candidate of candidates) {
        const text = textFromParts(candidate);
        if (text) return text;
    }

    return candidateText(payload);
}

/**
 * Parse complete Server-Sent Events from a text buffer. Supports CRLF, comments,
 * multi-line data fields and a final unterminated event.
 */
export function parseSseBuffer(buffer, flush = false) {
    const raw = String(buffer ?? '');
    const hasTrailingCR = !flush && raw.endsWith('\r');
    const normalized = (hasTrailingCR ? raw.slice(0, -1) : raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const boundary = /\n\n/g;
    const events = [];
    let start = 0;
    let match;
    while ((match = boundary.exec(normalized)) !== null) {
        const block = normalized.slice(start, match.index);
        start = match.index + match[0].length;
        const data = block.split('\n')
            .filter(line => line && !line.startsWith(':'))
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).replace(/^ /, ''))
            .join('\n');
        if (data) events.push(data);
    }
    let rest = normalized.slice(start);
    if (flush && rest.trim()) {
        const data = rest.split('\n')
            .filter(line => line && !line.startsWith(':'))
            .filter(line => line.startsWith('data:'))
            .map(line => line.slice(5).replace(/^ /, ''))
            .join('\n');
        if (data) events.push(data);
        rest = '';
    }
    return { events, rest: hasTrailingCR ? rest + '\r' : rest };
}
