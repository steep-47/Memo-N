import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

let source = await fs.readFile(new URL('../scripts/renderer/sheetCustomRenderer.js', import.meta.url), 'utf8');
source = source.replace(
    "import { BASE, DERIVED, EDITOR, SYSTEM, USER } from '../../core/manager.js';",
    'const { BASE, DERIVED, EDITOR, SYSTEM, USER } = globalThis.__memoNRendererMocks;',
);
globalThis.__memoNRendererMocks = {
    BASE: { getChatSheets: () => [] },
    DERIVED: {},
    EDITOR: {},
    SYSTEM: {},
    USER: {},
};
const module = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const payload = '<img src=x onerror=alert(1)>&"\'';
const escaped = '&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#39;';
const table = [['字段'], [payload]];

for (const mode of ['html', 'array', 'csv', 'markdown', 'json']) {
    const output = String(module.initializeText({ tableSheet: table, config: {} }, { basedOn: mode, skipTop: false }));
    assert.ok(output.includes(escaped), mode + ' output must HTML-escape untrusted cell data');
    assert.ok(!output.includes('<img src=x'), mode + ' output must not contain executable markup');
}

const simpleTarget = {
    config: { useCustomStyle: true, selectedCustomStyleKey: 'default', customStyles: { default: { mode: 'simple', replace: '$A1' } } },
    findCellByPosition: () => ({ data: { value: payload } }),
};
const simple = module.parseSheetRender(simpleTarget);
assert.equal(simple, escaped, 'simple $A1 macro must escape dynamic cell data');

globalThis.__memoNRendererMocks.BASE.getChatSheets = () => [{
    name: '状态表',
    getCellFromAddress: () => ({ data: { value: payload } }),
}];
const macroTarget = {
    config: { useCustomStyle: true, selectedCustomStyleKey: 'default', customStyles: { default: { mode: 'simple', replace: '{{GET::状态表:A1}}' } } },
};
const macro = module.parseSheetRender(macroTarget);
assert.equal(macro, escaped, 'GET macro must escape dynamic cell data');

console.log('memo-n-custom-renderer-escaping PASS: html/array/csv/markdown/json, $A1 and GET macro');
