import { APP, USER } from '../../core/manager.js';
import { defaultSettings } from '../../data/pluginSetting.js';
import JSON5 from '../../utils/json5.min.mjs';

const MARK = '[Memo-N逐表连续性审计v6]';
const OLD_MARK_RE = /\[Memo-N逐表连续性审计v\d+\]/;

const AUDIT_RULES = `
${MARK}
按0→6逐表检查新增、补漏及变化；不因变化小或前表无变化而跳过，七表均无需操作才NO_CHANGE。拆分事实，各归唯一主字段，其他表仅留必要关联；冲突未解决则保留旧确认值，未知留空。
#0 最终日期、时间、地点、实际在场人物；不凭空推进时间。
#1 仅玩家资料和状态；货币、持续资源归角色状态，普通物品归背包。技能/术法写已掌握的独立技法，擅长写稳定能力领域；不同层级可并存，不重复同义内容。
#2 实际库存，全部失去则删除，部分消耗更新数量。
#3 未结束任务、约定、交易、承诺、限期事项；完成或失效则删除。未确认提议仅按待确认记，不增添条件。
#4 可持续识别NPC即检查建档，不设重要性门槛；稳定身份、属性、关系及长期信息，不混入当前目标。外貌（表1/4）只写稳定、可观察、有辨识度的特征，保留必要位置、程度和条件；不写临时神态、动作、成因或评价。
#5 NPC最新发展锚点：能力、地点、年龄、最后确认世界日期、持续状态及明确待办目标各归其位；临时动作不作状态，日常职责不作目标；经历归表4，瓶颈/伤势归表5状态，不混入修为；不模拟离线成长。
#6 关键事件及其他表未承接的有用世界情报、异常与未解线索；注明传闻或推测，不记无后续影响的过程，不跨轮合并旧历史。
人物事实须绑定唯一明确主体，不能确认则暂不写；表4/5同名关联，正式姓名确认后同步改名，别名不重复建人。修为只写原生境界；体系/路径写已确认类别：无灵根凡俗武道→武夫，有灵根稳定专精肉身→体修，有灵根常规修仙无专精→练气士（不随境界变化）；明确专精则用具体标签替代泛称，多个已确认专精用／连接；妖族/灵族实际自主修行才记妖修/灵修。灵根未知不猜武夫/体修，不凭单次行为或种族定路线。当前值覆盖，稳定资料合并或细化，不堆叠旧描述。
当前表是行号唯一依据；表2/4/5核对目标行旧名称，新对象第0列写名称。已有对象更新，不重复插入。
`;

function normalizeLegacySemantics(text) {
    return String(text ?? '')
        .replace(/只要是值得长期追踪的NPC/g, '只要已经形成可持续识别的NPC')
        .replace(/首次明确出现的重要NPC应检查是否需要建立/g, '首次形成可持续识别的NPC应检查是否需要建立')
        .replace(/重大既成节点才进表6/g, '表6还承接0～5没有合适字段但后续剧情需要知道的连续性事实')
        .replace(/历史表只保存影响未来推演的重要节点/g, '历史表既保存重大节点，也承接0～5没有合适字段但后续剧情需要知道的连续性事实')
        .replace(/重要节点才写历史/g, '重大节点与必要连续性事实按表6职责写历史')
        .replace(/表6只记录会改变未来推演的重要节点，如突破\/失败、势力加入退出、婚姻或重要亲属变化、重伤残疾\/寿元重大损耗、重大机缘、战争\/宗门覆灭导致处境改变、死亡。普通修炼、日常生活、微小财富变化不写历史。/g,
            '表6既记录重大历史节点，也承接0～5没有合适字段但后续剧情需要知道的已发生事实；连续事件优先压缩维护同一条记录，纯氛围或无后续意义的琐碎动作不单独记录。')
        .replace(/#6 历史事件表：只记录会影响未来推演的重要既成节点，例如突破\/失败、势力加入退出、婚姻或重要亲属变化、重伤残疾\/寿元重大损耗、重大机缘、战争\/宗门覆灭导致处境改变、死亡等。普通日常、普通修炼、微小财富变化不要写入历史表。/g,
            '#6 历史事件表：既记录重大历史节点，也承接0～5没有合适字段但对后续剧情连续性有用的已发生事实；发现、异常、关键交互、决定、线索、关系转折或连续事件若后续需要知道，也应检查是否压缩记录。');
}

function normalizeMessageContent(message) {
    if (!message || typeof message !== 'object' || typeof message.content !== 'string') return message;
    return { ...message, content: normalizeLegacySemantics(message.content) };
}

function stripOldAudit(text) {
    const source = normalizeLegacySemantics(text);
    const match = OLD_MARK_RE.exec(source);
    if (!match) return source;
    return source.slice(0, match.index).trimEnd();
}

function appendRules(text) {
    const source = stripOldAudit(text);
    return `${source.trimEnd()}\n\n${AUDIT_RULES.trim()}`.trim();
}

function patchManualPrompt(text) {
    const source = String(text ?? '').trim();
    if (!source) return source;
    try {
        const messages = JSON5.parse(source);
        if (!Array.isArray(messages) || !messages.length) return source;
        const cleaned = messages
            .filter(message => !OLD_MARK_RE.test(typeof message?.content === 'string' ? message.content : ''))
            .map(normalizeMessageContent);
        cleaned.push({ role: 'system', content: AUDIT_RULES.trim() });
        return JSON.stringify(cleaned);
    } catch (error) {
        console.warn('[Memo-N] 手动填表提示词无法更新逐表审计规则，保留原值', error);
        return source;
    }
}

function patchSettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    // 正常剧情只读取精简的当前表格事实；详细审计留在手动更新和整理请求中。
    // 同时清掉旧版本曾写入基础模板的审计块，避免用户设置继续携带重复内容。
    if ('message_template' in settings) settings.message_template = stripOldAudit(settings.message_template);
    if ('refresh_system_message_template' in settings) settings.refresh_system_message_template = appendRules(settings.refresh_system_message_template);
    if ('refresh_user_message_template' in settings) settings.refresh_user_message_template = appendRules(settings.refresh_user_message_template);
    if ('step_by_step_user_prompt' in settings) settings.step_by_step_user_prompt = patchManualPrompt(settings.step_by_step_user_prompt);
}

function injectFinalAudit(data) {
    patchSettings(USER?.tableBaseSetting);
    if (!data || typeof data !== 'object' || !Array.isArray(data.messages)) return;
    data.messages = data.messages
        .filter(message => !OLD_MARK_RE.test(typeof message?.content === 'string' ? message.content : ''))
        .map(normalizeMessageContent);
}

try { patchSettings(defaultSettings); } catch (error) {
    console.warn('[Memo-N] 默认逐表审计规则安装失败', error);
}

queueMicrotask(() => patchSettings(USER?.tableBaseSetting));
setTimeout(() => patchSettings(USER?.tableBaseSetting), 250);
setTimeout(() => patchSettings(USER?.tableBaseSetting), 1000);

const settingsReady = APP.event_types.CHAT_COMPLETION_SETTINGS_READY;
APP.eventSource.on(settingsReady, injectFinalAudit);
APP.eventSource.makeLast?.(settingsReady, injectFinalAudit);

console.log('[Memo-N] 逐表连续性审计v6已加载：详细规则仅用于手动更新与整理，正常剧情不再重复注入');
