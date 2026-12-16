function collectPromptText(value, seen = new Set()) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value !== 'object' || seen.has(value)) return '';
    seen.add(value);
    if (Array.isArray(value)) return value.map(item => collectPromptText(item, seen)).join('\n');
    return ['content', 'text', 'systemPrompt', 'system_prompt', 'prompt', 'ordered_prompts', 'messages']
        .map(key => collectPromptText(value[key], seen))
        .filter(Boolean)
        .join('\n');
}

/**
 * Detect presets that rebuild the final request and force their own function-tool
 * response pipeline. Memo-N must not append its in-band tableEdit contract to these
 * requests; use the independent post-response record call instead.
 */
export function isSoliUmbraToolPresetRequest(value) {
    const text = collectPromptText(value);
    return /\bsoliumbra_reply\b/i.test(text)
        && (/<run_tool_replacement>/i.test(text)
            || /<<<\|catgodml\|/i.test(text)
            || /CatGodOracle/i.test(text));
}

export { collectPromptText };
