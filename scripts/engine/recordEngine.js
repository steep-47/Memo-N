import { APP, BASE, EDITOR, USER } from '../../core/manager.js';
import { executeMemoTableEdit, restoreMemoSnapshot, saveMemoSnapshot } from '../runtime/safeTableExecutor.js?v=memon92';
import { isSoliUmbraToolPresetRequest } from '../runtime/presetCompatibility.js?v=memon01';
import {
    changesToStrictCalls,
    parseRecordEnvelope,
    parseRelayTableEditEnvelope,
    parseRelayTaggedEnvelope,
} from './recordEnvelope.js?v=memon85';

const MARKER = '[Memo-N native tableEdit one-call v1]';
const WORLD_TABLE_NAMES = ['当前状态表','角色状态表','背包表','当前任务与约定表','人物主表','人物发展表','历史事件表'];
const handled = new WeakMap();
let armed = null;
let pending = null;
let lastRenderedChatId = null;

globalThis.__memoNRecordEngineActive = true;

function independentEnabled() {
    return USER?.getSettings?.()?.memo_n_settings?.independent_record_api_enabled === true;
}

function active() {
    const setting = USER?.tableBaseSetting;
    return !independentEnabled()
        && setting?.isExtensionAble !== false
        && setting?.isAiReadTable !== false
        && setting?.isAiWriteTable !== false
        && setting?.injection_mode !== 'injection_off'
        && setting?.step_by_step !== true;
}

function appendType(type) {
    return ['continue', 'append', 'appendfinal'].includes(String(type ?? '').toLowerCase());
}

function validGeneration(type, dryRun) {
    return active() && !dryRun && !['quiet', 'impersonate'].includes(String(type ?? '').toLowerCase());
}

function lastAssistant() {
    const chat = USER?.getContext?.()?.chat;
    const last = Array.isArray(chat) ? chat.at(-1) : null;
    return last?.is_user === false ? last : null;
}

function recentAssistant() {
    const chat = USER?.getContext?.()?.chat;
    if (!Array.isArray(chat)) return null;
    for (let index = chat.length - 1; index >= 0; index--) {
        if (chat[index]?.is_user === false) return chat[index];
    }
    return null;
}

function arm(type, _options, dryRun) {
    armed = validGeneration(type, dryRun) ? { type: String(type ?? 'normal'), at: Date.now() } : null;
    lastRenderedChatId = null;
    // Any new generation supersedes the previous pending round, including quiet,
    // dry-run and disabled generations. Never let an old round consume its end event.
    pending = null;
}

function liveColumnMap() {
    const sheets = BASE.getChatSheets?.() ?? [];
    return WORLD_TABLE_NAMES.map((name, tableIndex) => {
        const sheet = sheets.find(item => item?.name === name);
        const headers = (sheet?.getHeader?.() ?? []).map(value => String(value ?? '').trim());
        if (!headers.length) return `#${tableIndex} ${name}：当前无法读取表头，本轮不得写此表`;
        const count = Math.max(0, Number(sheet.getRowCount?.() ?? 0) - 1);
        return `#${tableIndex} ${name}：当前数据行数=${count}（${count === 0 ? '空表，只能insertRow' : `合法rowIndex为0-${count - 1}`}）；${headers.map((header, column) => `${column}=${header}`).join('，')}；合法column范围0-${headers.length - 1}`;
    }).join('\n');
}

function liveIdentityMap() {
    const sheets = BASE.getChatSheets?.() ?? [];
    return [2, 4, 5].map(tableIndex => {
        const sheet = sheets.find(item => item?.name === WORLD_TABLE_NAMES[tableIndex]);
        if (!sheet) return `#${tableIndex}：表不可读取，不得写入`;
        const count = Math.max(0, Number(sheet.getRowCount?.() ?? 0) - 1);
        const rows = [];
        for (let row = 0; row < count; row++) {
            const name = String(sheet.findCellByPosition?.(row + 1, 1)?.data?.value ?? '').trim();
            rows.push(JSON.stringify({ tableIndex, rowIndex: row, expected: name, editable: !!name }));
        }
        return rows.length ? rows.join('\n') : `#${tableIndex}：无数据行，不得update/delete；新对象使用insertRow`;
    }).join('\n');
}

function recordContract(token) {
    return `${MARKER}
本轮仅使用当前一次API。完整正文、状态栏、选项保持原预设格式和顺序；正文生成后附带唯一正式记录块。若预设要求单个XML根节点，记录块放在该根节点结束标签前；不得放在思考区、代码围栏或引用示例中。记录块位置不要求在正文前。

机器记录块的开始标签为<tableEdit memo-round="${token}">，结束标签为</tableEdit>。标签之间使用一个HTML注释，注释内部只能是实际函数调用或NO_CHANGE；不得写入“函数调用”等说明或占位文字。
统一调用格式（所有表的update/delete均使用完整参数，不在两套格式之间切换）：
insertRow(tableIndex,{columnIndex:"value"})
insertRow只有表号和数据两个参数，例如 insertRow(6,{0:"日期",1:"地点"})；禁止给insertRow添加rowIndex，历史新增自动追加。
数据列键使用数字索引，例如 {8:"健康",13:"气运常驻"}；每个值均使用完整双引号字符串。
字符串内容需要引用词语时优先使用中文「」；英文双引号必须正确转义，禁止生成连续两个未转义双引号开头的值。
updateRow(tableIndex,rowIndex,{columnIndex:"value"},"expected")
deleteRow(tableIndex,rowIndex,"expected")
表2/4/5的expected必须从下方本轮对象核对映射原样复制；其他表expected填写空字符串""。
expected是修改前的对象名，不能填占位词expected或“当前行第一列原值”；人物改名时核对旧姓名，新姓名写入data。
不得在函数调用前输出“表2/4/5：”等说明文字。

[本轮对象核对映射｜rowIndex与expected必须来自同一条]
${liveIdentityMap()}

记录块中只放本轮所需的insertRow、updateRow、deleteRow函数调用；正文不进入记录块，也不包进JSON。只有逐表核对已输出正文与现有表格后确认全部无变化，才使用：
<tableEdit memo-round="${token}"><!-- NO_CHANGE --></tableEdit>

tableEdit是同一轮回复的记忆维护结果，必须以本轮实际输出的正文中明确成立的事实为准，结合当前已有七表逐表核对，尽量完整维护所有应变化的字段。

[当前真实列号映射｜column严格从0开始]
${liveColumnMap()}

[逐表记忆审计｜完成reply后按0→1→2→3→4→5→6全部检查]
#0 当前状态表：维护当前日期、时间、地点、当前场景人物。只要正文明确发生时间推进、地点改变、场景人物进入/离开，就检查对应字段；该表最多维护当前有效状态，不保存流水账。
#1 角色状态表：只记录玩家本人。检查姓名、性别、种族、年龄、修为、灵根/体质、灵力、神识、身体状态、灵石、钱财、技能/术法、擅长、其他状态、外貌特征等本轮新确认或变化内容；外貌特征只维护已确认的稳定外观与持久变化。表为空时，正文首次确认的玩家状态使用insertRow补录；姓名未知不妨碍记录已明确的性别、种族或身体状态，未知字段留空。未知信息留空，不根据名字、性别、种族、年龄或常识猜测。
#2 背包表：检查玩家实际获得、消耗、丢失、交付、数量变化、品质/状态变化的物品。只保存当前实际持有库存。数量归零、全部售出、耗尽、全部交付或明确完全不再持有时，必须使用deleteRow删除该物品行，不得用updateRow留下数量0的库存。部分消耗或部分出售只更新剩余数量。已使用不等于耗尽；仍持有的可重复使用装备、工具和容器不得仅因使用而删除。当前表已有明确数量0且已售出/耗尽的旧库存，也应核对对象名后删除；数量未知、空白或去向不明时不得猜测删除。
#3 当前任务与约定表：检查新接受的任务、命令、承诺、约定、期限、地点、相关人物，以及本轮状态变化。已经明确完成、取消、失效的事项不继续当作进行中事项保留。
#4 人物主表：维护NPC稳定身份与长期属性。字段“重要信息”只记长期有效的背景事实、情报、线索和关键发现；不放当前待办、当前目标，也不复述历史过程。首次出现且可持续识别的NPC检查是否建档；已有NPC优先update。
#5 人物发展表：维护NPC最后有效发展锚点，包括原生修为/境界、主要能力、当前地点、年龄、最后确认时间、当前重要状态和主要目标/重要事项。字段“主要目标/重要事项”只记当前仍在追求、处理或等待推进的事项；不复述人物背景、已完成事件或纯历史事实。年龄与最后确认时间分开；只更新本轮实际新确认或变化的字段，不模拟离线成长。
#6 历史事件表：记录未来可能需要回溯的关键既成事件，每条用最短事实链表达“关键行动/变化→结果→必要后果”；删除日常动作、场景铺陈、对话复述和无后果过程，不设死字数限制。人物首次出现、异常行为、未知身份、秘密、承诺、冲突及因果线索不得因精简而丢失。表4“重要信息”或表5“主要目标/重要事项”已完整表达的内容不在历史表重复展开；若事件顺序或因果无法由其他表还原，保留最小必要记录。普通日常、普通修炼、微小财富变化不单独记历史。

[完整性判断]
- 不要因为某项变化看起来“小”就漏掉：只要它属于七表当前状态字段且正文已明确确认，就应检查是否需要insert/update/delete。
- 同一段正文可能同时影响多张表；例如“到新地点并遇见新NPC且接受约定”应分别检查表0、表3、表4、表5，而不是只记其中一项。
- 玩家本人只进表1；NPC稳定身份进表4，最新发展进表5，历史表只保留值得回溯的既成事件。表4记长期知道的事实，表5记当前仍要推进的目标，表6记过去发生且其结果/因果值得保留的事件，三者不得互相代写或重复展开。
- 表4和表5通过同一NPC姓名关联；确认同一人后不要重复建档。身份信息不足时宁可暂不合并，也不要猜测。
- 修为只记录人物自身原生修炼体系的真实名称/阶段，不按战力换算成人族境界。
- 未知、未确认、仅推测、模型自行补全的内容不记录；不要为了“详细”制造事实。
- 完成逐表检查后，再生成tableEdit；记录操作应覆盖本轮所有确定需要维护的字段，而不是只挑最显眼的几项。

[操作规则]
- insertRow仅用于当前表中没有该对象/事实且本轮首次明确确认。
- updateRow用于当前表中已经存在的对象/事实；rowIndex必须抄当前表第一列真实存在的整数，只写本轮变化或新确认的字段。
- deleteRow只用于当前表中真实存在且已明确失效/消失的记录。
- 表2/4/5执行updateRow或deleteRow时，必须同时原样抄该row当前第一列作为对象核对名；缺少核对名不得执行。
- insertRow/updateRow的数据对象只能使用上方当前真实列号映射中存在的columnIndex，不得创造列，不得越界。
- 没有任何事实变化时使用NO_CHANGE。
- 本轮标识必须原样填写：${token}。记录块仅附带记录，不改变预设正文结构。函数调用全部放在同一个HTML注释内，不使用Markdown代码围栏，不解释记录块。`;
}

function reinforceLastUser(messages, token) {
    if (!Array.isArray(messages)) return false;
    const reminder = `\n\n[Memo-N：保持预设正文格式；完成正文后在非思考区域附带唯一tableEdit记录块，开始标签必须携带memo-round="${token}"。块内只能是实际操作或经逐表核对的NO_CHANGE，不得抄写格式说明。单XML根节点时放在根节点内部末尾；updateRow固定4参数、deleteRow固定3参数，表2/4/5的最后参数抄本轮对象映射。]`;
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message?.role !== 'user' || typeof message.content !== 'string') continue;
        message.content = `${message.content.trimEnd()}${reminder}`;
        return true;
    }
    return false;
}

function validHistoryRecordBlock(value) {
    const text = String(value ?? '').trim();
    return /^<tableEdit\b[^>]*>[\s\S]*<\/tableEdit>$/i.test(text) ? text : '';
}

function inject(data) {
    if (!armed || !data || typeof data !== 'object') return;

    // Presets such as Meowssiah rebuild the final request and force their own
    // function-tool output pipeline after CHAT_COMPLETION_SETTINGS_READY. The
    // injected system contract and last-user reminder would be discarded. Leave
    // the primary prompt untouched and hand this turn to the independent recorder.
    if (isSoliUmbraToolPresetRequest(data.messages)) {
        const setting = USER?.tableBaseSetting;
        const eligible = setting?.isExtensionAble !== false
            && setting?.isAiReadTable !== false
            && setting?.isAiWriteTable !== false
            && setting?.injection_mode !== 'injection_off'
            && setting?.step_by_step !== true
            && !independentEnabled();
        armed = null;
        pending = null;
        if (eligible) {
            globalThis.__memoNPresetCompatActive = true;
            console.info('[Memo-N][preset-compat] 检测到SoliUmbra/SPreset工具重建管线：跳过主回复提示词注入，改用回复结束后的独立记录API');
        }
        return;
    }

    if (!active()) return;
    const context = USER.getContext?.();
    const base = lastAssistant();
    pending = {
        at: Date.now(),
        token: globalThis.crypto.randomUUID(),
        type: armed.type,
        session: context?.chat,
        startLength: Array.isArray(context?.chat) ? context.chat.length : 0,
        base,
        baseMes: String(base?.mes ?? ''),
        baseSwipeId: Number(base?.swipe_id ?? -1),
        baseReasoning: base ? reasoningText(base) : '',
    };
    armed = null;

    if (Array.isArray(data.messages)) {
        data.messages = data.messages.filter(message => !String(message?.content ?? '').includes(MARKER));
        reinforceLastUser(data.messages, pending.token);
        data.messages.push({ role: 'system', content: recordContract(pending.token) });
    }

    // Preserve preset/API structured-output settings instead of silently replacing them.
    console.log('[Memo-N] 已接管本轮一次API：原生tableEdit记录块 + 正常正文');
}

function syncSwipe(chat) {
    const id = Number(chat?.swipe_id);
    if (Array.isArray(chat?.swipes) && Number.isInteger(id) && id >= 0 && id < chat.swipes.length) chat.swipes[id] = chat.mes;
}

function copySnapshot(value) {
    if (!value || typeof value !== 'object') return null;
    try { return BASE.copyHashSheets(value); }
    catch (_) { return structuredClone(value); }
}

function previousSnapshot(chatId) {
    const id = Number(chatId);
    return Number.isInteger(id) && id > 0
        ? BASE.getLastSheetsPiece(id - 1, 1000, false)?.piece?.memo_n_hash_sheets
        : BASE.initHashSheet?.()?.memo_n_hash_sheets;
}

function setStatus(chat, envelope, execution) {
    Object.defineProperty(chat, '__memoStrictExecution', {
        configurable: true,
        writable: true,
        value: {
            swipeId: Number(chat?.swipe_id ?? 0),
            mes: String(chat?.mes ?? ''),
            tableEdit: String(envelope?.tableEdit ?? JSON.stringify(envelope?.changes ?? [])),
            ok: execution.ok === true,
            changed: execution.changed === true,
            noChange: execution.noChange === true,
            count: Number(execution.count || 0),
            corrections: execution.corrections || [],
            error: String(execution.error || ''),
            at: Date.now(),
            engine: 'Memo-N',
        },
    });
}

function storeRecordBlock(chat, envelope) {
    const block = validHistoryRecordBlock(envelope?.tableEdit);
    if (!block || !chat) return;
    if (!chat.extra || typeof chat.extra !== 'object') chat.extra = {};
    chat.extra.memo_n_record_block = block;
    const swipeId = Number(chat.swipe_id);
    if (!Number.isInteger(swipeId) || swipeId < 0) return;
    if (!Array.isArray(chat.swipe_info)) chat.swipe_info = [];
    if (!chat.swipe_info[swipeId] || typeof chat.swipe_info[swipeId] !== 'object') chat.swipe_info[swipeId] = {};
    if (!chat.swipe_info[swipeId].extra || typeof chat.swipe_info[swipeId].extra !== 'object') chat.swipe_info[swipeId].extra = {};
    chat.swipe_info[swipeId].extra.memo_n_record_block = block;
}

async function preserveFailureBaseline(chatId, chat, appendMode) {
    if (!appendMode) {
        const restored = restoreMemoSnapshot(previousSnapshot(chatId));
        if (!restored.ok) return false;
    }
    try {
        saveMemoSnapshot(chat);
        await USER.saveChat();
        return true;
    } catch (error) {
        console.error('[Memo-N] 失败基线保存失败', error);
        return false;
    }
}

function reasoningText(chat) {
    const swipeId = Number(chat?.swipe_id);
    const swipeReasoning = Number.isInteger(swipeId) && swipeId >= 0
        ? chat?.swipe_info?.[swipeId]?.extra?.reasoning
        : '';
    return String(swipeReasoning || chat?.extra?.reasoning || '').trim();
}

function legacyEnvelopeCandidate(raw) {
    const text = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '');
    return text.startsWith('{') && text.includes('"reply"') && text.includes('"changes"');
}

function selectEnvelope(chat, job, appendMode) {
    const current = String(chat?.mes ?? '');
    // Preserve separators in Continue and whitespace required by the preset.
    const content = appendMode ? current.slice(job.baseMes.length) : current;
    const reasoning = reasoningText(chat);
    const fingerprint = `${current}\u241f${reasoning}`;

    const contentTableEdit = parseRelayTableEditEnvelope(content, '', job.token);
    if (contentTableEdit.ok) return { current, envelope: contentTableEdit, source: 'tableedit-content', fingerprint };

    // 某些思考模型会把机器记录块放进 reasoning 区，即使提示要求放在正文。
    // 只要本轮正文存在且 reasoning 中有带正确 memo-round 的记录块，也应接受；
    // 记录块本身是机器数据，不应因为所在通道不同而导致整轮记录失败。
    const reasoningTableEdit = content && reasoning
        ? parseRelayTableEditEnvelope(reasoning, content, job.token)
        : null;
    if (reasoningTableEdit?.ok) return { current, envelope: reasoningTableEdit, source: 'tableedit-reasoning', fingerprint };

    if (job.token) return { current, envelope: contentTableEdit, source: 'tableedit-content', fingerprint };

    // 兼容更新前已经开始生成的MEMO_N_CHANGES块。
    const contentRelay = parseRelayTaggedEnvelope(content);
    if (contentRelay.ok) return { current, envelope: contentRelay, source: 'legacy-tagged-content', fingerprint };
    const reasoningRelay = content && reasoning ? parseRelayTaggedEnvelope(reasoning, content) : null;
    if (reasoningRelay?.ok) return { current, envelope: reasoningRelay, source: 'legacy-tagged-reasoning', fingerprint };

    // Keep compatibility with a response that was already in flight under the old
    // whole-response JSON contract when the extension was updated.
    const legacyContent = legacyEnvelopeCandidate(content) ? parseRecordEnvelope(content) : null;
    if (legacyContent?.ok) return { current, envelope: legacyContent, source: 'legacy-content', fingerprint };
    const legacyReasoning = legacyEnvelopeCandidate(reasoning) ? parseRecordEnvelope(reasoning) : null;
    if (legacyReasoning?.ok) return { current, envelope: legacyReasoning, source: 'legacy-reasoning', fingerprint };

    if (/尚未闭合/.test(contentTableEdit.error)) {
        return { current, envelope: contentTableEdit, source: 'tableedit-content-incomplete', fingerprint };
    }
    if (reasoningTableEdit && /尚未闭合/.test(reasoningTableEdit.error)) {
        return { current, envelope: reasoningTableEdit, source: 'tableedit-reasoning-incomplete', fingerprint };
    }
    if (/尚未闭合/.test(contentRelay.error)) {
        return { current, envelope: contentRelay, source: 'legacy-tagged-content-incomplete', fingerprint };
    }
    if (reasoningRelay && /尚未闭合/.test(reasoningRelay.error)) {
        return { current, envelope: reasoningRelay, source: 'relay-reasoning-incomplete', fingerprint };
    }

    if (content) {
        return { current, envelope: contentTableEdit, source: 'plain-content', fingerprint };
    }

    if (reasoning) {
        return {
            current,
            envelope: { ok: false, error: '生成在思考阶段结束，未收到正常正文' },
            source: 'reasoning-incomplete',
            fingerprint,
        };
    }

    return {
        current,
        envelope: contentTableEdit,
        source: 'none',
        fingerprint,
    };
}

function incompleteEnvelope(envelope) {
    const error = String(envelope?.error || '');
    return envelope?.ok === false && /未找到本轮正式Memo-N记录块|Memo-N记录块尚未闭合|响应不是合法JSON：Unexpected end of JSON input|生成在思考阶段结束/i.test(error);
}

async function waitForCompleteEnvelope(chat, job, appendMode) {
    let selected = selectEnvelope(chat, job, appendMode);
    if (selected.envelope.ok || !incompleteEnvelope(selected.envelope)) return selected;

    for (let attempt = 0; attempt < 25; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 120));
        if (job.session && USER?.getContext?.()?.chat !== job.session) return { ...selected, detached: true };
        const latest = selectEnvelope(chat, job, appendMode);
        if (latest.fingerprint === selected.fingerprint) continue;
        selected = latest;
        if (selected.envelope.ok || !incompleteEnvelope(selected.envelope)) break;
    }
    return selected;
}

async function unpack(chatId) {
    const job = pending;
    if (!job || Date.now() - job.at > 300000) { pending = null; return false; }
    if (job.session && USER?.getContext?.()?.chat !== job.session) { pending = null; return false; }

    const chat = USER?.getContext?.()?.chat?.[chatId];
    if (!chat || chat.is_user) return false;
    const currentHandledKey = `${Number(chat.swipe_id ?? -1)}\u241f${String(chat.mes ?? '')}\u241f${reasoningText(chat)}`;
    if (handled.get(chat) === currentHandledKey) return false;

    let current = String(chat.mes ?? '');
    const isAppend = appendType(job.type) && job.base === chat && job.baseMes && current.startsWith(job.baseMes);
    const waited = await waitForCompleteEnvelope(chat, job, isAppend);
    if (waited.detached) { pending = null; return false; }

    current = waited.current;
    const envelope = waited.envelope;
    pending = null;

    if (!envelope.ok) {
        if (!chat.extra || typeof chat.extra !== 'object') chat.extra = {};
        chat.extra.memo_n_record_failure = {
            raw: envelope.rawTableEdit || envelope.raw || current,
            error: String(envelope.error || 'AI记录格式无效'),
        };
        delete chat.extra.memo_n_record_block;
        const failedSwipe = chat.swipe_info?.[Number(chat.swipe_id)];
        if (failedSwipe?.extra) delete failedSwipe.extra.memo_n_record_block;

        const baselineSaved = await preserveFailureBaseline(chatId, chat, isAppend);
        const failureError = baselineSaved
            ? envelope.error
            : `${envelope.error}；失败基线保存失败，请勿继续自动整理`;
        chat.extra.memo_n_record_failure.error = String(failureError || 'AI记录格式无效');
        setStatus(chat, { changes: [] }, { ok: false, error: failureError });
        EDITOR.warning(`Memo-N记录未写入：${failureError}。正文已保留，不会自动重试。`);
        return false;
    }

    if (waited.source === 'tableedit-reasoning') console.log('[Memo-N] 已从当前Swipe思考区读取tableEdit，正文保持content');
    if (waited.source.startsWith('legacy-')) console.log('[Memo-N] 已兼容拆包更新前仍在生成的旧JSON信封');


    const baselineSnapshot = copySnapshot(isAppend ? chat.memo_n_hash_sheets : previousSnapshot(chatId));
    const baseline = isAppend
        ? { ok: !!baselineSnapshot, error: baselineSnapshot ? '' : 'Continue缺少当前表格基线' }
        : restoreMemoSnapshot(baselineSnapshot);

    const executionInput = envelope.tableEdit || changesToStrictCalls(envelope.changes);
    const execution = baseline.ok
        ? executeMemoTableEdit(executionInput, chat)
        : { ok: false, changed: false, noChange: false, count: 0, error: baseline.error };

    if (execution.ok) {
        if (chat.extra) delete chat.extra.memo_n_record_failure;
        if (execution.corrections?.length) console.info('[Memo-N] 安全纠错', execution.corrections);
        chat.mes = isAppend ? `${job.baseMes}${envelope.reply}` : envelope.reply;
        syncSwipe(chat);
        storeRecordBlock(chat, { tableEdit: execution.recordBlock || envelope.tableEdit });
    } else {
        // Preserve the exact command separately; keep it out of subsequent body context.
        chat.mes = isAppend ? `${job.baseMes}${envelope.reply}` : envelope.reply;
        syncSwipe(chat);
        if (!chat.extra || typeof chat.extra !== 'object') chat.extra = {};
        chat.extra.memo_n_record_failure = { raw: envelope.rawTableEdit || envelope.tableEdit, error: execution.error };
        delete chat.extra.memo_n_record_block;
        const currentSwipe = chat.swipe_info?.[Number(chat.swipe_id)];
        if (currentSwipe?.extra) delete currentSwipe.extra.memo_n_record_block;
        if (baseline.ok) {
            try { saveMemoSnapshot(chat); }
            catch (error) { execution.error += `；失败基线快照保存失败：${error?.message || error}`; }
        }
    }
    handled.set(chat, `${Number(chat.swipe_id ?? -1)}\u241f${String(chat.mes ?? '')}\u241f${reasoningText(chat)}`);
    setStatus(chat, envelope, execution);

    try {
        await USER.saveChat();
    } catch (error) {
        const rollback = baselineSnapshot ? restoreMemoSnapshot(copySnapshot(baselineSnapshot)) : { ok: false, error: '缺少回滚基线' };
        try {
            if (rollback.ok) saveMemoSnapshot(chat);
        } catch (snapshotError) {
            rollback.ok = false;
            rollback.error = `${rollback.error || ''}；消息快照回滚失败：${snapshotError?.message || snapshotError}`;
        }
        const failed = {
            ok: false,
            changed: false,
            noChange: false,
            count: 0,
            error: `聊天保存失败：${error?.message || error}${rollback.ok ? '；表格已回滚' : `；表格回滚异常：${rollback.error}`}`,
        };
        if (!chat.extra || typeof chat.extra !== 'object') chat.extra = {};
        chat.extra.memo_n_record_failure = { raw: envelope.rawTableEdit || executionInput, error: failed.error };
        delete chat.extra.memo_n_record_block;
        const failedSwipe = chat.swipe_info?.[Number(chat.swipe_id)];
        if (failedSwipe?.extra) delete failedSwipe.extra.memo_n_record_block;
        setStatus(chat, envelope, failed);
        EDITOR.error(`Memo-N保存失败：${failed.error}`);
        return false;
    }

    // The transaction already established success. Report it here, immediately
    // after persistence, without re-reading mutable settings or message status.
    if (execution.ok && job.session === USER?.getContext?.()?.chat) {
        try {
            if (execution.noChange) EDITOR.info('Memo-N：七表检查完成，本轮无可写变化', '', 1800);
            else if (execution.changed) EDITOR.success(`Memo-N：记录成功，已记录${execution.count}项变化`, '', 2500);
        } catch (error) { console.warn('[Memo-N] 表格已保存，但提示显示失败', error); }
    }

    if (execution.ok && execution.changed) {
        try { await BASE.refreshContextView?.(); }
        catch (error) { console.warn('[Memo-N] 表格已保存，但活动表格视图刷新失败', error); }
    }

    if (job.session === USER?.getContext?.()?.chat) {
        try { USER.getContext?.()?.updateMessageBlock?.(Number(chatId), chat); }
        catch (error) { console.warn('[Memo-N] 表格已保存，但消息视图刷新失败', error); }
    }
    if (!execution.ok) EDITOR.warning(`Memo-N记录失败：${execution.error}。正文已保留，表格未部分写入。`);
    return execution.ok === true;
}

function handleRendered(chatId) {
    const id = Number(chatId);
    if (Number.isInteger(id) && id >= 0) lastRenderedChatId = id;
}

function candidateMatchesJob(chat, index, job) {
    if (!chat || chat.is_user === true || !job) return false;
    if (job.base) {
        if (chat === job.base) {
            return String(chat.mes ?? '') !== job.baseMes
                || Number(chat.swipe_id ?? -1) !== job.baseSwipeId
                || reasoningText(chat) !== job.baseReasoning;
        }
        return index >= Math.max(0, Number(job.startLength || 0) - 1);
    }
    return index >= Number(job.startLength || 0);
}

function resolveCompletedChatId(job) {
    const chat = USER?.getContext?.()?.chat;
    if (!Array.isArray(chat) || !chat.length || !job || chat !== job.session) return null;
    if (Number.isInteger(lastRenderedChatId)
        && lastRenderedChatId >= 0
        && lastRenderedChatId < chat.length
        && candidateMatchesJob(chat[lastRenderedChatId], lastRenderedChatId, job)) return lastRenderedChatId;
    for (let i = chat.length - 1; i >= 0; i--) if (candidateMatchesJob(chat[i], i, job)) return i;
    return null;
}

function handleGenerationEnded() {
    const job = pending;
    if (!job) return;
    const chatId = resolveCompletedChatId(job);
    lastRenderedChatId = null;
    if (!Number.isInteger(chatId)) { pending = null; return; }

    const chat = USER?.getContext?.()?.chat?.[chatId];
    const persistence = unpack(chatId);
    if (chat && persistence && typeof persistence.then === 'function') {
        Object.defineProperty(chat, '__memoStrictPersistence', { configurable: true, writable: true, value: persistence });
        void persistence.catch(error => console.error('[Memo-N] 生成结束后记录任务异常', error));
    }
}

APP.eventSource.on(APP.event_types.GENERATION_STARTED, arm);
APP.eventSource.on(APP.event_types.CHAT_COMPLETION_SETTINGS_READY, inject);
APP.eventSource.makeLast?.(APP.event_types.CHAT_COMPLETION_SETTINGS_READY, inject);
APP.eventSource.on(APP.event_types.CHARACTER_MESSAGE_RENDERED, handleRendered);
APP.eventSource.on(APP.event_types.GENERATION_ENDED, handleGenerationEnded);
APP.eventSource.makeLast?.(APP.event_types.GENERATION_ENDED, handleGenerationEnded);

console.log('[Memo-N] 单次API原生tableEdit记录引擎已加载');

