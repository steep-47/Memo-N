import assert from 'node:assert/strict';
import { isBuiltinRecordTemplate, STANDARD_RECORD_AUDIT, RECORD_SEMANTICS_RULE } from '../scripts/runtime/recordSemantics.js';
const base = [
  {role:'system',content:'[Memo七表独立记录v5-精简] 你是Memo独立表格记录器，仅维护表格，不生成剧情。'},
  {role:'user',content:'<已有七表>\n$0\n</已有七表>\n<最近上下文>\n$1\n</最近上下文>\n<本轮待记录内容>\n$2\n</本轮待记录内容>\n<操作规则>\n$3\n</操作规则>\n<世界书参考>\n$4\n</世界书参考>'},
];
assert.equal(isBuiltinRecordTemplate(base),true);
assert.equal(isBuiltinRecordTemplate([...base,{role:'system',content:STANDARD_RECORD_AUDIT.trim()}]),true);
assert.equal(isBuiltinRecordTemplate([base[0],{...base[1],content:base[1].content+' custom rule'}]),false);
assert.equal(isBuiltinRecordTemplate([...base,{role:'system',content:'custom rule'}]),false);
assert.ok(RECORD_SEMANTICS_RULE.includes('无明确指向的应答不算'));
assert.ok(RECORD_SEMANTICS_RULE.includes('危险分布及特性'));
assert.ok(STANDARD_RECORD_AUDIT.includes('数量归零'));
console.log('unified record policy PASS');
