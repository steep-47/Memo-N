const RECORD_SEMANTICS_MARK = '[Memo-N记录职责收口v2]';

const HISTORY_TABLE_RULES = Object.freeze({
    note: '高召回历史采集层；每个有实际剧情推进的回复都记录本轮已发生且对后续连续性有价值的事实，跨轮完整事件合并交给冗余整理',
    initNode: '每个有实际剧情推进的回复都检查本轮已发生事实并记录；纯无事实变化或纯界面操作可不写，不预判完整事件边界',
    insertNode: '本轮形成新的已发生连续性事实时追加；同一轮可按事实链写一条或多条，禁止因为旧事件相似而跨轮覆盖旧行',
    updateNode: '仅纠正本行明确错误或补充本行同一事实的确定结果；记录阶段不把多轮事件压成一条',
    deleteNode: '记录阶段不因可合并而删除历史；重复或错误由表格整理处理，完整事件压缩由冗余整理处理',
});

const RECORD_SEMANTICS_RULE = `${RECORD_SEMANTICS_MARK}
最终记录准入规则（覆盖冲突旧规则）：
- 一次API与独立API只差请求所用provider。逐轮扫描待记录正文，先提取事实和线索，再逐表决定归位；只改本批次直接相关、有证据的内容，不借记录请求做与本轮无关的全局清理。世界书、旧表、上下文用于识别和解释，不当作新事件。
- 准入：有效状态、稳定资料、实际变化、未结事项、可用情报。临时动作、饮食、闲聊、气氛、修辞默认不入表；仅在产生实际后果时记后果。每事实一主位置，其他表只留必要关联。字段用关键词、短语或最短事实链，不能用剧情摘要填表；保留必要数值、主体、条件、因果及辨识特征。
- 表3除任务、承诺、交易、约定外，也记录有明确期限或结束条件、尚未结算的持续事项。玩家明确回应对应提议才算接受；沉默、继续聊天、无明确指向的应答不算。未接受的重要提议标待确认，单纯安全建议作情报，不作约定；禁止补造条件、期限。
- 表4性格仅写明确设定或充分独立证据支持的短标签，否则留空；偶发行为、情绪及旧记忆诱发的重复行为不能定性或强化习惯。表5地点只写位置；当前状态须在本场景后仍有影响，目标须有明确待办对象或结果；日常职责、生活习惯、临时动作不是目标。相关旧值已明确失效才清除，未提及不等于失效。
- 表6是高召回历史采集层：逐轮主动检查世界情报（地理路线、方向距离、通行条件、危险分布及特性、异常、秘密、未解原因），即使未获结果也保留可用线索。只记事件及必要结果，不复述其他表，不以重大与否为门槛；不跨轮覆盖、删除或合并旧事件链，跨轮完整事件识别与压缩统一交给“冗余整理”。
- 传闻、推测、计划及单方意愿保留来源和确定程度，不升级为事实结果或双方共识。未知字段留空，玩家暂称进别名而非姓名。输出前检查七表：有无虚构承诺、错栏、重复、无价值细节及漏记情报；只输出规定记录块，不输出检查过程。`;

const STANDARD_RECORD_AUDIT = `
[Memo-N逐表连续性审计v6]
按0→6逐表检查新增、补漏及变化；不因变化小或前表无变化而跳过，七表均无需操作才NO_CHANGE。拆分事实，各归唯一主字段，其他表仅留必要关联；冲突未解决则保留旧确认值，未知留空。
#0 最终日期、时间、地点、实际在场人物；仅一行，不凭空推进时间。
#1 仅玩家资料和状态，仅一行；货币、持续资源归角色状态，普通物品归背包。技能/术法写已掌握的独立技法，擅长写稳定能力领域；不同层级可并存，不重复同义内容。
#2 实际库存（含已确认原持有及新取得的物品），同物品一行；数量归零或全部失去则删除，部分消耗更新数量，仍持有的可复用物品不删。
#3 未结任务、约定、交易、承诺及限期事项；完成、取消或失效则删除。未确认提议仅按待确认记，不增添条件。
#4 可持续识别NPC即检查建档，不设重要性门槛；同人一行，稳定身份、属性、关系及人物相关长期信息，不混入当前目标；死亡通常保留主记录。外貌（表1/4）只写稳定、可观察、有辨识度的特征，保留必要位置、程度和条件；不写临时神态、动作、成因或评价。
#5 NPC最新发展锚点，同人一行：能力、地点、年龄、最后确认世界日期、持续状态及明确待办目标各归其位；临时动作不作状态，日常职责不作目标；经历归表4，瓶颈/伤势归表5状态，不混入修为；不模拟离线成长；死亡更新状态并记历史。
#6 关键事件及其他表未承接的有用世界情报、异常与未解线索；注明传闻或推测，不记无后续影响的过程，不跨轮合并旧历史。
人物事实须绑定唯一明确主体，不能确认则暂不写；表4/5同名关联，正式姓名确认后同步改名，别名不重复建人。修为只写原生境界；体系/路径写已确认类别：无灵根凡俗武道→武夫，有灵根稳定专精肉身→体修，有灵根常规修仙无专精→练气士（不随境界变化）；明确专精则用具体标签替代泛称，多个已确认专精用／连接；妖族/灵族实际自主修行才记妖修/灵修。灵根未知不猜武夫/体修，不凭单次行为或种族定路线。当前值覆盖，稳定资料合并或细化，不堆叠旧描述。
当前表是行号唯一依据；表2/4/5核对目标行旧名称，新对象第0列写名称。已有对象更新，不重复插入。
`;

// Only the unmodified built-in template uses the unified standard-table policy.
// Custom templates retain their original messages and table-specific instructions.
function isBuiltinRecordTemplate(messages) {
    if (!Array.isArray(messages)) return false;
    const core = messages.filter(m => !(m?.role === 'system' && /^\[Memo-N逐表连续性审计v\d+\]/.test(String(m.content ?? '').trim())));
    return core.length === 2
        && core[0]?.role === 'system'
        && String(core[0].content ?? '').trim() === '[Memo七表独立记录v5-精简] 你是Memo独立表格记录器，仅维护表格，不生成剧情。'
        && core[1]?.role === 'user'
        && String(core[1].content ?? '').trim() === '<已有七表>\n$0\n</已有七表>\n<最近上下文>\n$1\n</最近上下文>\n<本轮待记录内容>\n$2\n</本轮待记录内容>\n<操作规则>\n$3\n</操作规则>\n<世界书参考>\n$4\n</世界书参考>';
}

const LEGACY_RECORD_CONFLICTS = [
    ['同一连续事件可更新已有记录，不必每轮机械新增。', ''],
    ['同一连续事件优先更新同一条事件记录，不必每轮机械新增；', ''],
    ['连续事件优先合并更新同一条，不按每轮机械新增；', ''],
    ['历史事件按事件连续性维护，新独立事件新增，同一连续事件优先更新已有记录，重复或明确错误时合并、纠正或删除。', '历史事件在记录阶段按本轮已确认事实新增或维护；跨轮事件压缩不在记录阶段执行。'],
    ['表6只记录会改变未来推演的重要节点，如突破/失败、势力加入退出、婚姻或重要亲属变化、重伤残疾/寿元重大损耗、重大机缘、战争/宗门覆灭导致处境改变、死亡。普通修炼、日常生活、微小财富变化不写历史。', '表6按高召回原则记录每个实际剧情推进回复中对后续连续性有价值的已发生事实；跨轮压缩交给冗余整理。'],
    ['这个功能的第一目标是把本轮内容中新增、变化或已明确但表中漏记的事实准确写入当前七表；第二目标是在记录过程中顺手修复与本轮涉及对象直接相关、且现有表格或上下文能够明确证明的问题。允许修复同一对象重复行、明显错表、相关字段漏记、已经明确失效的相关记录等；不要借手动更新对与本轮无关的旧数据做全局清理，那属于“表格整理”。', '这个功能只记录本轮已明确发生或确认的事实。'],
    ['先以本轮待记录内容为中心，按0→1→2→3→4→5→6检查所有应新增、更新、删除或补齐的明确事实；然后只对本轮涉及的表和对象做一次关联修理检查。若当前表格或上下文能够明确证明存在重复、错位、漏记或已失效记录，可在同一批tableEdit中一起修复；证据不足或与本轮无关的旧问题不要动，留给“表格整理”。', '先以本轮待记录内容为中心，按0→1→2→3→4→5→6检查本轮应新增、更新或删除的明确事实。'],
];

const LEGACY_HISTORY_CONTRACT = /#6 历史事件表：[^\n]*(?:\n(?!\n\[完整性判断\])[\s\S]*?)?(?=\n\n\[完整性判断\])/g;
const LEGACY_HISTORY_RULE_LINE = /^- 表6“历史事件表”[^\n]*$/gm;

function currentHistoryContract() {
    return `#6 历史事件表：${HISTORY_TABLE_RULES.note}。${HISTORY_TABLE_RULES.insertNode}；${HISTORY_TABLE_RULES.updateNode}；${HISTORY_TABLE_RULES.deleteNode}。`;
}

function currentHistoryRuleLine() {
    return `- 表6“历史事件表”：${HISTORY_TABLE_RULES.note}；${HISTORY_TABLE_RULES.insertNode}；${HISTORY_TABLE_RULES.updateNode}。`;
}

function normalizeLegacyRecordSemantics(value) {
    let text = String(value ?? '');
    for (const [legacy, replacement] of LEGACY_RECORD_CONFLICTS) {
        if (text.includes(legacy)) text = text.replaceAll(legacy, replacement);
    }
    text = text.replace(LEGACY_HISTORY_RULE_LINE, currentHistoryRuleLine());
    if (text.includes('#6 历史事件表：') && text.includes('[完整性判断]')) {
        text = text.replace(LEGACY_HISTORY_CONTRACT, currentHistoryContract());
    }
    return text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
}

export {
    HISTORY_TABLE_RULES,
    LEGACY_RECORD_CONFLICTS,
    RECORD_SEMANTICS_MARK,
    RECORD_SEMANTICS_RULE,
    STANDARD_RECORD_AUDIT,
    isBuiltinRecordTemplate,
    normalizeLegacyRecordSemantics,
};
