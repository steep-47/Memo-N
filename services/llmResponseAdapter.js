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
        if (typeof part.text === 'string') return part.text;
        if (typeof part.output_text === 'string') return part.output_text;
        if (typeof part.content === 'string') return part.content;
        return '';
    }).filter(Boolean).join('');
}

function firstChoice(response) {
    return Array.isArray(response?.choices) ? response.choices[0] : null;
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
        const text = response.output.flatMap(item => Array.isArray(item?.content) ? item.content : [])
            .map(part => typeof part?.text === 'string' ? part.text : '')
            .filter(Boolean).join('');
        if (text.trim()) return text;
    }

    // Gemini-compatible candidates[].content.parts[].text
    const geminiText = response.candidates?.flatMap(candidate => candidate?.content?.parts ?? [])
        .map(part => typeof part?.text === 'string' ? part.text : '')
        .filter(Boolean).join('');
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

    // Anthropic messages stream and Gemini stream chunks.
    if (payload.type === 'content_block_delta' && typeof payload.delta?.text === 'string') {
        return payload.delta.text;
    }
    const geminiText = payload.candidates?.flatMap(candidate => candidate?.content?.parts ?? [])
        .map(part => typeof part?.text === 'string' ? part.text : '')
        .filter(Boolean).join('');
    return typeof geminiText === 'string' ? geminiText : '';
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
