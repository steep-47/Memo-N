import { EDITOR } from '../../core/manager.js';
import LLMApiService from '../../services/llmApi.js';
import { RECORD_SEMANTICS_MARK, RECORD_SEMANTICS_RULE, normalizeLegacyRecordSemantics } from './recordSemantics.js';

const PATCH_MARK = '__memoNRecordOnlyOutputProtocolGuardV10';
const PROTOCOL_MARK = '[Memo-N唯一输出格式v4]';
const TRANSPORT_MARK = '# Memo独立记录操作协议';
const CLEANUP_MARKER = 'Memo世界状态表格整理器';
const REDUNDANCY_MARKER = 'Memo冗余合并专用整理器';
const MEMO_TABLE_NAMES = ['当前状态表','角色状态表','背包表','当前任务与约定表','人物主表','人物发展表','历史事件表'];

const STRICT_OUTPUT_PROTOCOL = `# ${PROTOCOL_MARK}
${TRANSPORT_MARK}
输入标签仅分隔资料。仅输出一个<tableEdit>，内含一个HTML注释，每行一条函数调用，不输出XML操作标签、JSON外壳、解释、剧情或Markdown。
<tableEdit><!--
insertRow(1,{"0":"示例角色","11":"青木诀"})
updateRow(1,0,{"12":"炼丹","15":"青云宗外门弟子"},"")
updateRow(4,0,{"5":"练气士"},"老叔公")
deleteRow(2,1,"蛐蛐罐")
--></tableEdit>
insertRow(tableIndex:number,data:{[colIndex:number]:string|number})
updateRow(tableIndex:number,rowIndex:number,data:{[colIndex:number]:string|number},expected:string)
deleteRow(tableIndex:number,rowIndex:number,expected:string)
insertRow固定2个参数；updateRow固定4个参数；deleteRow固定3个参数。
表2/4/5的expected原样抄当前行第一列旧对象名；其他表填""；新增对象第0列写名称。列键用数字索引或真实表头名；字符串内双引号正确转义。背包数量归零、全部失去或耗尽则删除，不留0库存；部分消耗更新余量，仍持有的可复用物品不删，未知不猜删。
无操作：<tableEdit><!-- NO_CHANGE --></tableEdit>`;

function requestText(value) {
    if (Array.isArray(value)) return value.map(item => requestText(item)).join('\n');
    if (!value || typeof value !== 'object') return String(value ?? '');
    if (typeof value.content === 'string') return value.content;
    return [value.systemPrompt, value.system_prompt, value.prompt, value.ordered_prompts, value.messages]
        .map(item => requestText(item))
        .filter(Boolean)
        .join('\n');
}

function looksLikeMemoSevenTableRequest(text) {
    const source = String(text ?? '');
    const tableHits = MEMO_TABLE_NAMES.reduce((count, name) => count + (source.includes(name) ? 1 : 0), 0);
    if (tableHits < 5) return false;
    return /(?:insertRow|updateRow|deleteRow|tableEdit|rowIndex|colIndex)/i.test(source);
}

function isMemoCleanupRequest(value) {
    return requestText(value).includes(CLEANUP_MARKER);
}

function isMemoRedundancyRequest(value) {
    return requestText(value).includes(REDUNDANCY_MARKER);
}

function shouldIncludeRecordSemantics(value) {
    return !isMemoCleanupRequest(value) && !isMemoRedundancyRequest(value);
}

function isMemoRecordOnlyRequest(value) {
    const text = requestText(value);
    return text.includes('Memo独立表格记录器')
        || text.includes('[Memo七表独立记录')
        || text.includes(TRANSPORT_MARK)
        || text.includes(CLEANUP_MARKER)
        || text.includes(REDUNDANCY_MARKER)
        || looksLikeMemoSevenTableRequest(text);
}

function appendRecordSemantics(value) {
    const text = String(value ?? '').trim();
    if (text.includes(RECORD_SEMANTICS_MARK)) return text;
    return text ? `${text}\n\n${RECORD_SEMANTICS_RULE}` : RECORD_SEMANTICS_RULE;
}

function stripRecordSemantics(value) {
    let text = String(value ?? '');
    if (!text.includes(RECORD_SEMANTICS_MARK)) return text;
    text = text.replace(RECORD_SEMANTICS_RULE, '');
    return text.replace(/\n{3,}/g, '\n\n').trimEnd();
}

function appendProtocol(value, { includeRecordSemantics = true } = {}) {
    let text = String(value ?? '').trim();
    if (!text.includes(PROTOCOL_MARK)) {
        text = text ? `${text}\n\n${STRICT_OUTPUT_PROTOCOL}` : STRICT_OUTPUT_PROTOCOL;
    }
    return includeRecordSemantics ? appendRecordSemantics(text) : text;
}

function keepFinalUser(messages) {
    const list = Array.isArray(messages) ? messages : [];
    let userIndex = -1;
    for (let index = list.length - 1; index >= 0; index--) {
        if (String(list[index]?.role ?? '').toLowerCase() === 'user') {
            userIndex = index;
            break;
        }
    }
    if (userIndex < 0 || userIndex === list.length - 1) return list;
    const trailing = list.splice(userIndex + 1);
    const [user] = list.splice(userIndex, 1);
    list.push(...trailing, user);
    return list;
}

function placeRecordSemanticsBeforeFinalUser(messages) {
    const list = Array.isArray(messages) ? messages : [];
    let userIndex = -1;
    for (let index = list.length - 1; index >= 0; index--) {
        if (String(list[index]?.role ?? '').toLowerCase() === 'user') {
            userIndex = index;
            break;
        }
    }

    for (let index = 0; index < list.length; index++) {
        if (String(list[index]?.role ?? '').toLowerCase() !== 'system') continue;
        if (!String(list[index]?.content ?? '').includes(RECORD_SEMANTICS_MARK)) continue;
        list[index] = { ...list[index], content: stripRecordSemantics(list[index]?.content) };
    }

    const boundary = userIndex >= 0 ? userIndex : list.length;
    let systemIndex = -1;
    for (let index = boundary - 1; index >= 0; index--) {
        if (String(list[index]?.role ?? '').toLowerCase() === 'system') {
            systemIndex = index;
            break;
        }
    }

    if (systemIndex >= 0) {
        list[systemIndex] = {
            ...list[systemIndex],
            content: appendRecordSemantics(list[systemIndex]?.content),
        };
    } else {
        list.splice(boundary, 0, { role: 'system', content: RECORD_SEMANTICS_RULE });
    }
    return list;
}

function injectProtocolIntoMessages(messages) {
    const includeRecordSemantics = shouldIncludeRecordSemantics(messages);
    const list = Array.isArray(messages)
        ? messages.map(message => {
            if (!message || typeof message !== 'object') return message;
            const next = { ...message };
            if (includeRecordSemantics && typeof next.content === 'string') {
                next.content = normalizeLegacyRecordSemantics(next.content);
            }
            return next;
        })
        : [];
    const systemIndex = list.findIndex(message => String(message?.role ?? '').toLowerCase() === 'system');
    if (systemIndex >= 0) {
        list[systemIndex] = {
            ...list[systemIndex],
            content: appendProtocol(list[systemIndex]?.content, { includeRecordSemantics: false }),
        };
    } else {
        list.unshift({
            role: 'system',
            content: appendProtocol('', { includeRecordSemantics: false }),
        });
    }
    keepFinalUser(list);
    if (includeRecordSemantics) placeRecordSemanticsBeforeFinalUser(list);
    return list;
}

function injectProtocolIntoConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return config;

    const next = { ...config };
    if (Array.isArray(next.ordered_prompts)) {
        next.ordered_prompts = injectProtocolIntoMessages(next.ordered_prompts);
        return next;
    }
    if (Array.isArray(next.messages)) {
        next.messages = injectProtocolIntoMessages(next.messages);
        return next;
    }
    const includeRecordSemantics = shouldIncludeRecordSemantics(next);
    if (Object.prototype.hasOwnProperty.call(next, 'systemPrompt') || Object.prototype.hasOwnProperty.call(next, 'prompt')) {
        const systemPrompt = includeRecordSemantics ? normalizeLegacyRecordSemantics(next.systemPrompt) : next.systemPrompt;
        next.systemPrompt = appendProtocol(systemPrompt, { includeRecordSemantics });
        if (includeRecordSemantics && typeof next.prompt === 'string') next.prompt = normalizeLegacyRecordSemantics(next.prompt);
        return next;
    }
    if (Object.prototype.hasOwnProperty.call(next, 'system_prompt')) {
        const systemPrompt = includeRecordSemantics ? normalizeLegacyRecordSemantics(next.system_prompt) : next.system_prompt;
        next.system_prompt = appendProtocol(systemPrompt, { includeRecordSemantics });
        return next;
    }
    return next;
}

function patchGenerateRaw(target, key, channel) {
    if (!target || typeof target[key] !== 'function') return false;
    const current = target[key];
    if (current[PATCH_MARK]) return true;

    const wrapped = async function (...args) {
        const guarded = isMemoRecordOnlyRequest(args?.[0]);
        if (!guarded) return await current.apply(this, args);
        const nextArgs = [...args];
        nextArgs[0] = injectProtocolIntoConfig(args?.[0]);
        console.log(`[Memo-N][output-protocol] ${channel} 已清理旧冲突规则、注入统一tableEdit协议，并把最终记录职责放在最后user之前`);
        return await current.apply(this, nextArgs);
    };
    Object.defineProperty(wrapped, PATCH_MARK, { value: true });
    target[key] = wrapped;
    return target[key] === wrapped || target[key]?.[PATCH_MARK] === true;
}

function patchCustomApi() {
    const proto = LLMApiService?.prototype;
    if (!proto || typeof proto.callLLM !== 'function') return false;
    const current = proto.callLLM;
    if (current[PATCH_MARK]) return true;

    const wrapped = async function (...args) {
        const combined = [this?.config?.system_prompt ?? '', args?.[0]];
        if (!isMemoRecordOnlyRequest(combined)) return await current.apply(this, args);

        if (Array.isArray(args?.[0])) {
            const nextArgs = [...args];
            nextArgs[0] = injectProtocolIntoMessages(args[0]);
            console.log('[Memo-N][output-protocol] 自定义API messages已清理旧冲突规则并统一协议，最终职责紧贴最后user之前');
            return await current.apply(this, nextArgs);
        }

        const config = this?.config;
        const includeRecordSemantics = shouldIncludeRecordSemantics(combined);
        if (!config || typeof config !== 'object') {
            const nextArgs = [...args];
            const prompt = includeRecordSemantics ? normalizeLegacyRecordSemantics(args?.[0]) : args?.[0];
            nextArgs[0] = appendProtocol(prompt, { includeRecordSemantics });
            return await current.apply(this, nextArgs);
        }

        const originalSystem = config.system_prompt;
        const normalizedSystem = includeRecordSemantics ? normalizeLegacyRecordSemantics(originalSystem) : originalSystem;
        config.system_prompt = appendProtocol(normalizedSystem, { includeRecordSemantics });
        const nextArgs = [...args];
        if (includeRecordSemantics && typeof nextArgs[0] === 'string') {
            nextArgs[0] = normalizeLegacyRecordSemantics(nextArgs[0]);
        }
        try {
            console.log('[Memo-N][output-protocol] 自定义API 已清理旧冲突规则并注入统一tableEdit协议');
            return await current.apply(this, nextArgs);
        } finally {
            config.system_prompt = originalSystem;
        }
    };
    Object.defineProperty(wrapped, PATCH_MARK, { value: true });
    proto.callLLM = wrapped;
    return proto.callLLM === wrapped || proto.callLLM?.[PATCH_MARK] === true;
}

function install() {
    const editor = patchGenerateRaw(EDITOR, 'generateRaw', 'EDITOR.generateRaw');
    const custom = patchCustomApi();
    const patchTavern = () => patchGenerateRaw(globalThis.TavernHelper, 'generateRaw', 'TavernHelper.generateRaw');
    const tavern = patchTavern();
    if (!tavern) {
        let tries = 0;
        const retry = setInterval(() => {
            tries += 1;
            if (patchTavern() || tries >= 20) clearInterval(retry);
        }, 500);
    }
    console.log(`[Memo-N] 记录专用唯一输出协议v4已加载：旧冲突规则发送前清理｜统一记录职责｜最后user兼容｜整理请求隔离｜EDITOR=${editor} TavernHelper=${tavern} CustomAPI=${custom}`);
}

install();

export {
    MEMO_TABLE_NAMES,
    PATCH_MARK,
    PROTOCOL_MARK,
    STRICT_OUTPUT_PROTOCOL,
    TRANSPORT_MARK,
    appendProtocol,
    injectProtocolIntoConfig,
    injectProtocolIntoMessages,
    isMemoCleanupRequest,
    isMemoRecordOnlyRequest,
    isMemoRedundancyRequest,
    keepFinalUser,
    looksLikeMemoSevenTableRequest,
    placeRecordSemanticsBeforeFinalUser,
    shouldIncludeRecordSemantics,
};
