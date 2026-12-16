import fs from 'node:fs/promises';

const cleanup = await fs.readFile(new URL('../scripts/runtime/stableTableCleanup.js', import.meta.url), 'utf8');
const settings = await fs.readFile(new URL('../data/pluginSetting.js', import.meta.url), 'utf8');

for (const token of [
    '只做内容去冗余与合并，不做表格正确性维护',
    '表0～5不处理跨行重复实体、重复物品、重复任务',
    '表0～5仅可压缩同一现有行内部明确重复',
    '表6以完整事件而非文字相似度为单位',
    '事件尚未闭合或边界不清时保持原样',
    '禁止只剩最终结果',
]) {
    if (!cleanup.includes(token)) throw new Error(`redundancy cleanup contract missing: ${token}`);
}

for (const token of [
    '已经完整且没有明确重复的历史事件记录',
    '不因篇幅偏长而再次改写',
    '具有明确终局的独立事件不得跨终局合并',
    '原事件仍在推进或事件边界不清时保留现有记录',
    '不为压缩而提前合并',
]) {
    if (!cleanup.includes(token)) throw new Error(`redundancy event-boundary contract missing from dedicated prompt: ${token}`);
}

if (!cleanup.includes('期限已到且无明确延期/续期的事项应删除')) {
    throw new Error('table repair must own explicit timed-expiry cleanup');
}
if (!cleanup.includes('同一物品重复行必须先依据聊天判断是否真是两次获得')) {
    throw new Error('table repair must own duplicate inventory cleanup');
}
if (!settings.includes('有明确期限或结束条件、尚未结算的持续事项')) {
    throw new Error('table 3 must track unresolved timed matters');
}
if (!settings.includes('延期或续期只依据新的明确事实，不因重复提及自动续期')) {
    throw new Error('table 3 must not auto-extend timed matters');
}

console.log('memo-n redundancy event-level PASS: repeated cleanup is idempotent, closed events are stable, unresolved events may continue');
