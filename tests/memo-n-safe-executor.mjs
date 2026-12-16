import fs from 'node:fs/promises';

let source = await fs.readFile(new URL('../scripts/runtime/safeTableExecutor.js', import.meta.url), 'utf8');
source = source
    .replace("import { BASE, USER } from '../../core/manager.js';", 'const { BASE, USER } = globalThis.__memoNSafeMocks;')
    .replace("import { Cell } from '../../core/table/cell.js';", 'const { Cell } = globalThis.__memoNSafeMocks;')
    .replace("import JSON5 from '../../utils/json5.min.mjs';", 'const { JSON5 } = globalThis.__memoNSafeMocks;');

class MockSheet {
    constructor(name, columns) {
        this.name = name;
        this.columns = columns;
        this.rows = [];
        this.enable = true;
        this.sendToContext = true;
    }

    getHeader() { return this.columns; }
    getRowCount() { return this.rows.length + 1; }
    filterSavingData() { return { rows: structuredClone(this.rows) }; }
    loadJson(value) { this.rows = structuredClone(value?.rows || []); }
    save(piece) { piece.saved = true; return true; }

    findCellByPosition(row, column) {
        if (column === 0) {
            return {
                newAction: action => {
                    if (action === 'insertDownRow') this.rows.push(Array(this.columns.length).fill(''));
                    else if (action === 'deleteSelfRow') this.rows.splice(row - 1, 1);
                },
            };
        }
        const dataRow = row - 1;
        const dataColumn = column - 1;
        if (!this.rows[dataRow] || dataColumn < 0 || dataColumn >= this.columns.length) return null;
        return { data: { value:this.rows[dataRow][dataColumn] }, newAction: (_action, payload) => { this.rows[dataRow][dataColumn] = payload.value; } };
    }

    getCellsByRowIndex(row) {
        const dataRow = row - 1;
        if (!this.rows[dataRow]) return null;
        return [{}, ...this.rows[dataRow].map((_value, column) => ({
            data: {
                get value() { return this.rows?.[dataRow]?.[column]; },
                set value(value) { this.rows[dataRow][column] = value; },
                rows: this.rows,
            },
        }))];
    }
}

let saveChatImpl = async () => true;
let activeSession = [];
let activePiece = null;

const names = ['当前状态表','角色状态表','背包表','当前任务与约定表','人物主表','人物发展表','历史事件表'];
const sheets = names.map(name => new MockSheet(name, ['第一列', '第二列']));
const taskSheet = sheets[3];

globalThis.__memoNSafeMocks = {
    BASE: {
        getChatSheets: () => sheets,
        copyHashSheets: structuredClone,
        sheetsData: { context: [] },
    },
    USER: { getContext: () => ({ chat: activeSession }), getChatPiece: () => ({ piece: activePiece }), saveChat: (...args) => saveChatImpl(...args) },
    Cell: { CellAction: { editCell: 'editCell', insertDownRow: 'insertDownRow', deleteSelfRow: 'deleteSelfRow' } },
    JSON5: { parse: JSON.parse },
};

const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#memo-n-safe-executor`);
const { parseMemoTableEdit, executeMemoTableEdit, executeMemoTableEditAndSave } = module;

let parsed = parseMemoTableEdit('deleteRow(3,0)\ninsertRow(3,{0:"采细辛柴胡"})');
if (!parsed.ok || parsed.noChange || parsed.actions.length !== 1 || parsed.actions[0]?.type !== 'insert') {
    throw new Error('空表冗余删除没有安全折叠，或误删了同批插入');
}

const piece = {};
let result = executeMemoTableEdit('deleteRow(3,0)\ninsertRow(3,{0:"采细辛柴胡"})', piece);
if (!result.ok || result.count !== 1 || taskSheet.rows.length !== 1 || taskSheet.rows[0][0] !== '采细辛柴胡') {
    throw new Error('空表删除拖累了合法插入');
}

taskSheet.rows = [];
result = executeMemoTableEdit('deleteRow(3,0)', {});
if (!result.ok || !result.noChange || result.changed || taskSheet.rows.length !== 0) {
    throw new Error('纯空表删除没有按已满足删除处理');
}

taskSheet.rows = [['现有任务', '进行中']];
parsed = parseMemoTableEdit('deleteRow(3,1)');
if (parsed.ok || !parsed.error.includes('当前数据行数=1')) {
    throw new Error('非空表越界删除被错误放宽');
}

taskSheet.rows = [];
parsed = parseMemoTableEdit('updateRow(3,0,{1:"完成"})');
if (parsed.ok || !/(当前表为空|当前数据行数=0)/.test(parsed.error)) {
    throw new Error('空表越界更新被错误放宽');
}

result = executeMemoTableEdit('insertRow(3,{0:"不应写入"})\nupdateRow(3,0,{1:"错误更新"})', {});
if (result.ok || taskSheet.rows.length !== 0) {
    throw new Error('非法更新没有保持整批原子拒绝');
}

console.log('memo-n-safe-executor PASS: empty-delete-idempotent=2, mixed-insert-preserved=1, nonempty-delete-strict=1, update-strict=2');

// Reproduce the uploaded round: valid inserts plus an update of a new NPC.
const npc = sheets[4];
const development = sheets[5];
for (const sheet of sheets) sheet.rows = [];
result = executeMemoTableEdit('insertRow(0,{0:"18:30"})\ninsertRow(5,{0:"代安池"})\nupdateRow(4,0,{0:"代安池",1:"女"},"代安池")', {});
if (!result.ok || result.count !== 3 || npc.rows[0]?.[0] !== '代安池' || development.rows.length !== 1 || result.corrections?.length !== 1) {
    throw new Error('真实空表首个NPC误用update未被安全恢复');
}
for (const call of [
    'updateRow(4,1,{0:"乙"},"乙")',
    'updateRow(4,0,{0:"乙"},"乙")',
]) {
    if (parseMemoTableEdit(call).ok) throw new Error('非空表越界或身份不匹配被放宽');
}
npc.rows = [];
for (const call of [
    'updateRow(4,0,{1:"女"},"代安池")',
    'updateRow(4,0,{0:"代安池"})',
    'updateRow(4,0,{0:"代安池"},"别人")',
    'updateRow(4,1,{0:"代安池"},"代安池")',
    'updateRow(4,0,{0:"代安池",2:"越界"},"代安池")',
    'updateRow(4,0,{0:"代安池",1:null},"代安池")',
    'updateRow(4,0,{0:"代安池"},"代安池")\ninsertRow(4,{0:"代安池"})',
]) {
    const before = JSON.stringify(sheets.map(s => s.rows));
    if (executeMemoTableEdit(call, {}).ok || JSON.stringify(sheets.map(s => s.rows)) !== before) {
        throw new Error(`不明确或重复操作未保持整批拒绝：${call}`);
    }
}
const originalSave = npc.save;
npc.save = () => { throw new Error('模拟保存失败'); };
result = executeMemoTableEdit('updateRow(4,0,{0:"代安池"},"代安池")', {});
npc.save = originalSave;
if (result.ok || npc.rows.length) throw new Error('纠错插入保存失败后未回滚');
console.log('memo-n-safe-executor recovery PASS: real-round, identity, bounds, duplicate, invalid-field, rollback');

for (const sheet of sheets) sheet.rows = [];
result = executeMemoTableEdit('insertRow(5,{0:"文十七",1:""赤红灵气"、腕间暗红线条秘术"})', {});
if (!result.ok || sheets[5].rows[0][1] !== '"赤红灵气"、腕间暗红线条秘术' || result.corrections?.length !== 1) {
    throw new Error('明确的字符串开头引用引号未完整保留');
}
for (const value of ['', '「赤红灵气」、秘术', '"赤红灵气"、秘术', '路径\\文件', 'a"b\\c']) {
    sheets[0].rows = [];
    result = executeMemoTableEdit(`insertRow(0,{0:${JSON.stringify(value)}})`, {});
    if (!result.ok || sheets[0].rows[0][0] !== value || result.corrections?.length) {
        throw new Error('合法值被兼容处理改写');
    }
}
for (const call of [
    'insertRow(0,{0:"前缀"赤红灵气"文字"})',
    'insertRow(0,{0:""赤红灵气"文字"})',
    'insertRow(0,{0:""赤红灵气"、文字})',
    'insertRow(0,{0:""赤红灵气"、文字" 1:"漏逗号"})',
    'insertRow(0,{0:""赤红灵气"、文字",2:"越界"})',
    'insertRow(0,{0:""赤红灵气"、文字",1:null})',
]) {
    for (const sheet of sheets) sheet.rows = [];
    if (executeMemoTableEdit(call, {}).ok || sheets.some(sheet=>sheet.rows.length)) {
        throw new Error('不明确或非法数据被放宽：'+call);
    }
}
console.log('memo-n-safe-executor quoted-prefix PASS: content preserved, valid quotes and escapes untouched, ambiguous input refused');
const escapedValue = '字面量：{0:""原样"、内容"}，路径\\文件';
sheets[0].rows=[];
result=executeMemoTableEdit(`insertRow(0,{0:${JSON.stringify(escapedValue)},1:""引用"、说明"})`,{});
if(!result.ok || sheets[0].rows[0][0]!==escapedValue || sheets[0].rows[0][1] !== '"引用"、说明')throw Error('修复其他字段时改写了合法字符串内部文本');
console.log('quoted-prefix mixed escaping PASS');

for (const sheet of sheets) sheet.rows = [];
result = executeMemoTableEdit('insertRow(0,{0:"原值","1:"气运【全员痴女】常驻"})', {});
if (!result.ok || sheets[0].rows[0][1] !== '气运【全员痴女】常驻' || result.corrections?.length !== 1) throw Error('数字字段缺失引号修复失败');
result = executeMemoTableEdit('updateRow(0,0,{0:"健康","1:"气运常驻"},"")', {});
if (!result.ok || sheets[0].rows[0][1] !== '气运常驻') throw Error('update字段缺失引号修复失败');
const literalKey = '原样：{0:"值","13:"气运"}';
result = executeMemoTableEdit(`updateRow(0,0,{0:${JSON.stringify(literalKey)},"1:"正常"},"")`, {});
if (!result.ok || sheets[0].rows[0][0] !== literalKey) throw Error('合法值中的疑似字段被改写');
for (const call of [
    'updateRow(0,0,{"1:"气运",2:"越界"},"")',
    'updateRow(5,0,{"1:"气运"},"错误对象")',
    'updateRow(0,0,{"1:"气运" 0:"漏逗号"},"")',
    'updateRow(0,0,{"1:"气运},"")',
]) {
    const before = JSON.stringify(sheets.map(s=>s.rows));
    if (executeMemoTableEdit(call, {}).ok || before !== JSON.stringify(sheets.map(s=>s.rows))) throw Error('修复后非法批次未拒绝或发生部分写入');
}
console.log('numeric-key quote PASS: insert, update, literal preservation, invalid batch rollback');

for (const sheet of sheets) sheet.rows = [];
sheets[6].rows = [['旧日期','旧地点']];
result = executeMemoTableEdit('insertRow(6,0,{0:"新日期",1:"新地点"})', {});
if (!result.ok || sheets[6].rows.length !== 2 || sheets[6].rows[0][0] !== '旧日期' || sheets[6].rows[1][0] !== '新日期' || !result.corrections?.length) throw Error('历史兼容未按正常追加或覆盖旧行');
for (const call of ['insertRow(6,1,{0:"新"})','insertRow(6,"0",{0:"新"})','insertRow(4,0,{0:"新"})','insertRow(6,0,{2:"越界"})','insertRow(6,0,null)']) {
 const before = JSON.stringify(sheets.map(s=>s.rows));
 if (executeMemoTableEdit(call,{}).ok || before !== JSON.stringify(sheets.map(s=>s.rows))) throw Error('历史兼容扩大或产生部分写入：'+call);
}
const saveHistory = sheets[6].save;
sheets[6].save = () => { throw Error('模拟保存失败'); };
const beforeHistory = JSON.stringify(sheets[6].rows);
result = executeMemoTableEdit('insertRow(6,0,{0:"失败日期"})',{});
sheets[6].save = saveHistory;
if (result.ok || JSON.stringify(sheets[6].rows)!==beforeHistory) throw Error('历史追加保存失败未回滚');
console.log('history zero slot PASS: append preserves old rows, strict variants, save rollback');

for (const sheet of sheets) sheet.rows = [];
result = executeMemoTableEdit('insertRow(6,0,{0:"NO_CHANGE是原文内容",1:"地点"})',{});
if (!result.ok || !result.recordBlock.includes('insertRow(6,{') || result.recordBlock.includes('insertRow(6,0,')) throw Error('标准记录块或字面量NO_CHANGE处理失败');
for (const sheet of sheets) sheet.rows = [];
const canonicalReplay = executeMemoTableEdit(result.recordBlock,{});
if (!canonicalReplay.ok || canonicalReplay.corrections?.length || sheets[6].rows[0][0] !== 'NO_CHANGE是原文内容') throw Error('标准记录块无法无纠错重放');
for (const sheet of sheets) sheet.rows = [];
result = executeMemoTableEdit('updateRow(4,0,{0:"新人物","1:"女"},"新人物")',{});
if (!result.ok || !result.recordBlock.includes('insertRow(4,{') || result.recordBlock.includes('updateRow')) throw Error('空表纠错未标准化为真实执行操作');
for (const sheet of sheets) sheet.rows = [];
if (!executeMemoTableEdit(result.recordBlock,{}).ok) throw Error('空表纠错标准记录无法重放');
result = executeMemoTableEdit('NO_CHANGE',{});
if (!result.ok || result.recordBlock !== '<tableEdit><!-- NO_CHANGE --></tableEdit>') throw Error('NO_CHANGE标准记录未保存');
console.log('canonical persistence PASS: executed operation serialization, correction-free replay, literal NO_CHANGE');

for (const sheet of sheets) sheet.rows = [];
const markupValue = '<tableEdit>正文</tableEdit> 与 <!--说明-->';
result = executeMemoTableEdit(`insertRow(0,{0:${JSON.stringify(markupValue)}})`,{});
if (!result.ok || result.recordBlock.includes('<!--说明-->')) throw Error('标准记录块未安全编码HTML分隔符');
for (const sheet of sheets) sheet.rows = [];
if (!executeMemoTableEdit(result.recordBlock,{}).ok || sheets[0].rows[0][0] !== markupValue) throw Error('HTML字面量标准记录重放丢失');
console.log('canonical HTML value preservation PASS');

for (const sheet of sheets) sheet.rows = [];
sheets[1].rows = [['玩家','旧状态']];
result = executeMemoTableEdit('updateRow(1,0,{1:"健康"},\ninsertRow(6,{0:"日期"})',{});
if (!result.ok || result.count!==2 || sheets[1].rows[0][1]!=='健康' || !result.recordBlock.includes('updateRow(1,0,{"1":"健康"},"")')) throw Error('明确省略尾部参数的非身份保护表恢复失败');
// A complete argument list with only ')' missing is also unambiguous.
result = executeMemoTableEdit('updateRow(1,0,{1:"恢复"}\ninsertRow(6,{0:"另一日期"})',{});
if (!result.ok || result.count !== 2 || sheets[1].rows[0][1] !== '恢复' || result.corrections?.length !== 1) throw Error('完整参数缺少右括号未按边界恢复');
for(const call of [
 'updateRow(4,0,{0:"人物"},\ninsertRow(6,{0:"日期"})',
 'updateRow(1,0,{1:"健康},\ninsertRow(6,{0:"日期"})',
 'updateRow(1,0,{1:"健康"\ninsertRow(6,{0:"日期"})',
 'updateRow(1,0,{2:"越界"},\ninsertRow(6,{0:"日期"})',
 'updateRow(1,99,{1:"健康"},\ninsertRow(6,{0:"日期"})',
]) {
 const before=JSON.stringify(sheets.map(s=>s.rows));
 if(executeMemoTableEdit(call,{}).ok || before!==JSON.stringify(sheets.map(s=>s.rows)))throw Error('残缺调用恢复越权或部分写入：'+call);
}
console.log('bounded missing terminator PASS: nonidentity-only, complete object, next-call boundary, bounds preserved');

// Real executor integration: deterministic inventory cleanup must preserve other rows.
const cleanupSource = await fs.readFile(new URL('../scripts/runtime/stableTableCleanup.js', import.meta.url), 'utf8');
const functionSource = cleanupSource.slice(cleanupSource.indexOf('function depletedInventoryOperations'), cleanupSource.indexOf('async function commitCleanup'));
const { depletedInventoryOperations } = await import(`data:text/javascript;base64,${Buffer.from(functionSource + '\nexport { depletedInventoryOperations };').toString('base64')}`);
const backpack = sheets[2];
backpack.columns = ['物品名', '类型', '数量', '状态/品质'];
const originalCells = backpack.getCellsByRowIndex.bind(backpack);
backpack.getCellsByRowIndex = row => row === 0
    ? [{}, ...backpack.columns.map(value => ({ data: { value } }))]
    : originalCells(row);
Object.defineProperty(backpack, 'hashSheet', { get: () => Array(backpack.rows.length + 1).fill([]) });
for (const sheet of sheets) sheet.rows = [];
backpack.rows = [
    ['还魂草','药材',0,'已售出'], ['干柴','燃料','0','已耗尽'],
    ['柴胡','药材',0,'已售出'], ['地丁草','药材','0.0','已售出'],
    ['粗米','粮食',1,'已取少量'], ['工具','工具',1,'已使用'],
    ['未知','药材','','已售出'], ['未知2','药材','未知','已耗尽'],
    ['暂存','药材',0,'待确认'], ['部分出售','药材',2,'已售出'],
    ['否定','药材',0,'未耗尽'],
];
const retained = structuredClone(backpack.rows.slice(4));
const noChange = parseMemoTableEdit('NO_CHANGE');
const completed = depletedInventoryOperations(sheets);
if (!completed) throw Error('NO_CHANGE遗漏的明确失效库存必须补齐删除');
const cleanup = executeMemoTableEdit(completed, {});
if (!cleanup.ok || cleanup.count !== 4 || JSON.stringify(backpack.rows) !== JSON.stringify(retained)) {
    throw Error('四条失效库存未正确删除，或误删保留库存');
}
if (depletedInventoryOperations(sheets)) throw Error('重复整理必须幂等');
backpack.rows.unshift(['失效','药材',0,'已耗尽']);
backpack.columns[2] = '未知数量字段';
if (depletedInventoryOperations(sheets)) throw Error('未知字段不得猜测删除');
console.log('depleted inventory cleanup PASS: real executor deletes four stale rows, preserves partial/tool/unknown/ambiguous rows, idempotent');


// External adapter persistence is transactional: a failed save restores the live
// sheets and current swipe metadata, then attempts to persist the restored state.
for (const sheet of sheets) sheet.rows = [];
sheets[0].rows = [['原状态', '保持']];
const externalPiece = {
    swipe_id: 0,
    extra: { memo_n_hash_sheets: { sentinel: 'before' }, other: 'keep' },
    memo_n_hash_sheets: { sentinel: 'before' },
    swipe_info: [{ memo_n_hash_sheets: { sentinel: 'swipe-before' } }],
};
let saveAttempts = 0;
saveChatImpl = async () => {
    saveAttempts++;
    if (saveAttempts === 1) throw new Error('模拟磁盘保存失败');
    return true;
};
const persisted = await executeMemoTableEditAndSave(
    'updateRow(0,0,{0:"不应保留"},"")',
    externalPiece,
);
saveChatImpl = async () => true;
if (persisted.ok || !persisted.rollbackComplete || !persisted.rollbackPersisted ||
    sheets[0].rows[0][0] !== '原状态' ||
    externalPiece.memo_n_hash_sheets?.sentinel !== 'before' ||
    externalPiece.extra?.other !== 'keep' ||
    externalPiece.swipe_info?.[0]?.memo_n_hash_sheets?.sentinel !== 'swipe-before' ||
    saveAttempts !== 2) {
    throw new Error('外部接口保存失败后未完整恢复表格/聊天片段，或未尝试保存恢复状态');
}
console.log('external persistence rollback PASS: table data, swipe metadata, and restored-state persistence');

// Two callers must not overlap their snapshot/mutate/save/rollback windows.
for (const sheet of sheets) sheet.rows = [];
sheets[0].rows = [['起始']];
let releaseFirstSave;
let markFirstSaveStarted;
const firstSaveStarted = new Promise(resolve => { markFirstSaveStarted = resolve; });
const firstSaveGate = new Promise(resolve => { releaseFirstSave = resolve; });
let serializedSaveCount = 0;
saveChatImpl = async () => {
    serializedSaveCount++;
    if (serializedSaveCount === 1) {
        markFirstSaveStarted();
        await firstSaveGate;
    }
    return true;
};
const firstEdit = executeMemoTableEditAndSave('updateRow(0,0,{0:"第一笔"},"")', externalPiece);
const secondEdit = executeMemoTableEditAndSave('updateRow(0,0,{0:"第二笔"},"")', externalPiece);
await firstSaveStarted;
await Promise.resolve();
if (sheets[0].rows[0][0] !== '第一笔' || serializedSaveCount !== 1) {
    throw new Error('并发外部事务没有串行执行');
}
releaseFirstSave();
const concurrentResults = await Promise.all([firstEdit, secondEdit]);
saveChatImpl = async () => true;
if (!concurrentResults.every(item => item.ok) || sheets[0].rows[0][0] !== '第二笔' || serializedSaveCount !== 2) {
    throw new Error('串行事务结束后最终表格状态不正确');
}
console.log('external persistence serialization PASS: concurrent edits run sequentially without lost updates');

// A failed save from chat A must never restore A's global table context over
// chat B after the user switches chats while the persistence promise is pending.
for (const sheet of sheets) sheet.rows = [];
sheets[0].rows = [['聊天A原状态']];
const chatAPiece = { swipe_id: 0, memo_n_hash_sheets: { sentinel: 'A-before' }, extra: { keep: 'A' } };
const chatBPiece = { swipe_id: 0, memo_n_hash_sheets: { sentinel: 'B-before' }, extra: { keep: 'B' } };
const chatASession = [chatAPiece];
const chatBSession = [chatBPiece];
activeSession = chatASession;
activePiece = chatAPiece;
globalThis.__memoNSafeMocks.BASE.sheetsData.context = [{ owner: 'chat-A', rows: [['A']] }];
let rejectChatASave;
let chatASaveStarted;
const chatASaveStartedPromise = new Promise(resolve => { chatASaveStarted = resolve; });
saveChatImpl = () => new Promise((_, reject) => {
    rejectChatASave = reject;
    chatASaveStarted();
});
const chatAEdit = executeMemoTableEditAndSave('updateRow(0,0,{0:"A临时修改"},"")', chatAPiece);
await chatASaveStartedPromise;
activeSession = chatBSession;
activePiece = chatBPiece;
globalThis.__memoNSafeMocks.BASE.sheetsData.context = [{ owner: 'chat-B', rows: [['B当前数据']] }];
rejectChatASave(new Error('A chat save failed after switching to B'));
const chatAResult = await chatAEdit;
saveChatImpl = async () => true;
if (chatAResult.ok || globalThis.__memoNSafeMocks.BASE.sheetsData.context[0]?.owner !== 'chat-B' ||
    globalThis.__memoNSafeMocks.BASE.sheetsData.context[0]?.rows?.[0]?.[0] !== 'B当前数据') {
    throw new Error('旧聊天A的失败回滚覆盖了新聊天B的全局表格上下文');
}
if (chatAPiece.memo_n_hash_sheets?.sentinel !== 'A-before') {
    throw new Error('旧聊天消息自身的记忆快照元数据没有恢复');
}
if (chatAResult.rollbackPersisted !== false) {
    throw new Error('切换聊天后旧事务不应对当前聊天B发起恢复保存');
}
console.log('cross-chat rollback isolation PASS: stale chat A rollback cannot overwrite chat B context');

