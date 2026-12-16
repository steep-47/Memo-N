import { BASE, EDITOR, USER } from '../../core/manager.js';
import { getTableEditTag, getTablePromptByPiece } from '../../index.js';
import { handleCustomAPIRequest, handleMainAPIRequest, estimateTokenCount } from '../settings/standaloneAPI.js';
import { updateSystemMessageTableStatus } from '../renderer/tablePushToChat.js';
import { repairMissingColumnsBeforeCleanup } from './tableStructureRepair.js?v=memon82';
import { ensureSevenTableWorld } from './sevenTableMigration.js?v=memon82';
import { executeMemoTableEdit, parseMemoTableEdit } from './safeTableExecutor.js?v=memon92';



const INSTALL_FLAG='__memoStableTableCleanupInstalled'; let running=false;
const SYSTEM_PROMPT=`你是Memo世界状态表格整理器。这个功能的第一目标是把现有七张表整理成干净、无重复、无过期、无错位的当前最终状态；第二目标是在整理过程中修复能够由当前表格与最近聊天明确证明的数据问题。它不是“手动更新记录”的替代品，不以某一轮新剧情为中心，而是对七表做全局整理与修理。
只整理现有七张表，不写剧情，不输出完整JSON表格。
你的最终回复必须且只能包含一个完整<tableEdit>...</tableEdit>。
表头结构由代码维护，你只能通过insertRow/updateRow/deleteRow整理数据行，不得创建、删除、改名或重排表头。
整理优先级：
1. 合并或删除重复记录；同一实体只保留当前有效记录。
2. 清理已明确过期、结束、失效或不再持有的记录。
3. 纠正明显错表、错位、字段混写和同一实体被拆成多行的问题。
4. 修复与当前最终状态冲突的旧值；以更晚且已明确确认的事实为准。
5. 当前表中存在明确漏项，而最近聊天能够直接证明时允许补回；证据不足保持原状，不为了“完整”制造事实。
整理原则：
- 0当前状态表：快照型，只保留最新有效一行；重复旧快照删除。
- 1角色状态表：只保存玩家本人最新状态，最多一行；NPC不得进入此表；修为保留玩家自身体系的原生境界，不换算成人族境界；外貌特征只保存已确认的稳定外观和持久变化。
- 2背包表：维护当前实际持有库存；同一物品重复行必须先依据聊天判断是否真是两次获得，证据不足不得把重复数量直接相加；数量明确归零、全部售出、耗尽、全部交付或明确不再持有时必须deleteRow删除，不得仅更新成数量0后保留；当前表中数量0且已售出/耗尽的旧库存也要清理。部分消耗只更新剩余数量；仍持有的装备、工具和容器不因使用而删除；数量未知、空白或去向不明不得猜删。
- 3当前任务与约定表：只保留尚未结束事项；已完成/失败/取消/失效的行删除。存在明确期限或结束条件时，以表0当前世界时间和已确认事实判断；期限已到且无明确延期/续期的事项应删除，但不得推断人物到期后的新地点、行为或状态。确有后续连续性价值的结果按表6职责维护。
- 4人物主表：NPC身份与关系主表，同一NPC只保留一行。保存姓名、性别、种族/血脉、修炼体系/路径、别名/称呼、身份/所属、外貌特征、性格、与玩家关系、长期重要信息。未知字段留空，不根据修为或外貌猜种族/血脉/体系。修炼体系/路径只写稳定类别或专精标签：人族无灵根并走凡俗一至九品武道→“武夫”；人族有灵根并稳定专精体魄/肉身→“体修”；有灵根走常规修仙且无明确专精→“练气士”；已明确剑修、法修、魂修、丹师、器师、符师、阵师、御兽、旁门等专精时用具体专精取代“练气士”。武夫≠体修，灵根未知时不凭战斗风格强判。妖族实际修行→“妖修”，灵族达到自主修行并实际修炼→“灵修”。
- 5人物发展表：NPC最新发展锚点表，同一NPC只保留一行；字段为姓名、修为、主要能力、当前地点、年龄、最后确认时间、当前状态、主要目标/重要事项。修为只保存该NPC自身体系的原生境界/阶段；“实力约等于某人族境界”只是战力参照，不得据此改写修为。年龄是人物当前年龄；最后确认时间只记录该行发展锚点最后被剧情明确确认的世界日期，精确到日即可。两列必须分开，不得把年龄写入最后确认时间，也不得把日期写入年龄。没有实际信息留空。
- 表4与表5必须指向同一NPC实体；不要因同名就强行合并，也不要因别名变化重复建人。人物事实先绑定明确主体，避免把同段另一人物的年龄、外貌、能力、地点或状态串写进错误人物。
- 6历史事件表：既保留真正影响未来推演的重大既成节点，也保留0～5没有合适字段但后续剧情需要知道的已发生连续性事实，例如异常发现、关键交互、决定、线索、关系转折或连续事件。纯氛围、无后续意义的琐碎动作可删除；同一连续事件优先压缩维护同一条记录，不机械按每轮拆行。
- 人物发展表最新状态与历史冲突时，以时间更晚且已明确发生的事实为准。
- 写任何操作前先检查现有行；能update/delete解决就不要重复insert。
- 没有任何需要整理或修复的变化时输出<tableEdit><!-- NO_CHANGE --></tableEdit>。
- updateRow只能更新当前真实存在的rowIndex；不得把越界update当作新增。真正新增必须明确使用insertRow。
- 表2/4/5的update/delete必须携带当前目标行第一列原值作为对象核对名；当前表格是rowIndex与对象名的唯一依据。
- data键优先使用数字列索引；也可使用当前表中完全一致的真实表头名。禁止使用不存在、近似或自行编造的列名。
- 函数调用必须放在同一个HTML注释中，例如<tableEdit><!-- updateRow(...); deleteRow(...); --></tableEdit>。`;
function escapeHtml(text){return String(text??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
async function buildRecentChat(){const chat=Array.isArray(USER.getContext()?.chat)?USER.getContext().chat:[];const ignoreUser=USER.tableBaseSetting.ignore_user_sent===true;const filtered=ignoreUser?chat.filter(item=>item?.is_user===false):chat;const maxRows=Math.max(1,Number(USER.tableBaseSetting.clear_up_stairs)||9);const useTokenLimit=USER.tableBaseSetting.use_token_limit===true;const tokenLimit=Math.max(0,Number(USER.tableBaseSetting.rebuild_token_limit_value)||0);const collected=[];let totalTokens=0;for(let i=filtered.length-1;i>=0&&collected.length<maxRows;i--){const item=filtered[i];const line=`${item?.name||(item?.is_user?'user':'assistant')}: ${String(item?.mes??'')}`.replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi,'').trim();if(!line)continue;if(useTokenLimit&&tokenLimit>0){const tokens=await estimateTokenCount(line);if(collected.length>0&&totalTokens+tokens>tokenLimit)break;totalTokens+=tokens;}collected.push(line);}return collected.reverse().join('\n');}
function captureCleanupState(piece) {
    const sheets = (BASE.getChatSheets?.() ?? []).map(sheet => {
        const data = sheet?.filterSavingData?.();
        if (!data || typeof data !== 'object' || typeof sheet.loadJson !== 'function') throw new Error('无法建立整理回滚备份，未执行操作');
        return { sheet, data: structuredClone(data) };
    });
    const fields = {};
    for (const key of ['memo_n_hash_sheets', 'extra', 'swipe_info']) {
        fields[key] = { exists: Object.prototype.hasOwnProperty.call(piece, key), value: structuredClone(piece[key]) };
    }
    return { sheets, fields, contextSheets: structuredClone(BASE.sheetsData?.context), guard: cleanupStateKey(piece) };
}
function cleanupStateKey(piece) {
    return JSON.stringify({
        contextSheets: BASE.sheetsData?.context,
        hash: piece.memo_n_hash_sheets,
        mes: piece.mes, swipe: piece.swipe_id, extra: piece.extra, swipeInfo: piece.swipe_info,
        sheets: (BASE.getChatSheets?.() ?? []).map(sheet => sheet.filterSavingData()),
    });
}
function restoreCleanupState(piece, backup) {
    for (const { sheet, data } of backup.sheets) sheet.loadJson(structuredClone(data));
    if (BASE.sheetsData) BASE.sheetsData.context = structuredClone(backup.contextSheets);
    for (const [key, state] of Object.entries(backup.fields)) {
        if (state.exists) piece[key] = structuredClone(state.value);
        else delete piece[key];
    }
}

const history = { chat: null, piece: null, entries: [], index: -1, busy: false };
function snapshotKey() {
    return JSON.stringify((BASE.getChatSheets?.() ?? []).map(sheet => sheet.filterSavingData()));
}
function rememberCleanup(piece, before) {
    const chat = USER.getContext?.()?.chat;
    const beforeKey = JSON.stringify(before.sheets.map(sheet => sheet.data));
    const afterKey = snapshotKey();
    if (beforeKey === afterKey) return;
    if (history.chat !== chat || history.piece !== piece
        || history.entries[history.index]?.guard !== before.guard) {
        history.entries = [{ state: before, guard: before.guard }];
        history.index = 0;
    }
    history.chat = chat;
    history.piece = piece;
    history.entries.splice(history.index + 1);
    history.entries.push({ state: captureCleanupState(piece), guard: cleanupStateKey(piece) });
    history.index++;
    if (history.entries.length > 11) {
        history.entries.shift();
        history.index--;
    }
}
async function stepCleanupHistory(delta) {
    if (running || history.busy) return EDITOR.warning('整理进行中');
    const chat = USER.getContext?.()?.chat;
    const piece = BASE.getLastSheetsPiece?.()?.piece;
    if (history.chat !== chat || history.piece !== piece) return EDITOR.info('当前聊天没有整理历史');
    const next = history.index + delta;
    if (next < 0 || next >= history.entries.length) return EDITOR.info('没有更多操作');
    if (cleanupStateKey(piece) !== history.entries[history.index]?.guard) {
        return EDITOR.warning('聊天正文、Swipe或表格已有其他修改，无法安全恢复');
    }
    history.busy = true;
    const backup = captureCleanupState(piece);
    let appliedKey = null;
    try {
        restoreCleanupState(piece, history.entries[next].state);
        appliedKey = cleanupStateKey(piece);
        await USER.saveChat();
        if (USER.getContext?.()?.chat !== chat || BASE.getLastSheetsPiece?.()?.piece !== piece
            || cleanupStateKey(piece) !== appliedKey) {
            return EDITOR.warning('恢复期间聊天或表格已变化，未覆盖后续操作');
        }
        history.index = next;
        history.entries[next] = { state: captureCleanupState(piece), guard: cleanupStateKey(piece) };
        try {
            BASE.refreshContextView();
            updateSystemMessageTableStatus();
        } catch (viewError) {
            console.warn('[Memo][undo] 恢复已保存但视图刷新失败', viewError);
        }
        EDITOR.success(delta < 0 ? '已撤回' : '已前进');
    } catch (error) {
        if (USER.getContext?.()?.chat === chat && BASE.getLastSheetsPiece?.()?.piece === piece
            && (appliedKey === null || cleanupStateKey(piece) === appliedKey)) {
            restoreCleanupState(piece, backup);
        }
        EDITOR.error('恢复失败：' + String(error?.message || error));
    } finally {
        history.busy = false;
    }
}

function depletedInventoryOperations(sheets) {
    const inventory = sheets.filter(sheet => sheet?.name === '背包表');
    if (inventory.length !== 1) return null;
    const sheet = inventory[0];
    const headers = sheet.getHeader().map(value => String(value ?? '').trim());
    const quantity = headers.indexOf('数量');
    const status = headers.indexOf('状态/品质');
    if (headers[0] !== '物品名' || quantity < 0 || status < 0
        || headers.lastIndexOf('数量') !== quantity || headers.lastIndexOf('状态/品质') !== status) return null;
    const calls = [];
    for (let row = 1; row < sheet.getRowCount(); row++) {
        const cells = sheet.getCellsByRowIndex(row).slice(1);
        const name = String(cells[0]?.data?.value ?? '');
        const amount = cells[quantity]?.data?.value;
        const state = String(cells[status]?.data?.value ?? '').trim();
        const zero = amount === 0 || (typeof amount === 'string' && /^0(?:\.0+)?$/.test(amount.trim()));
        if (!name.trim() || !zero || !['已售出', '已耗尽'].includes(state)) continue;
        const expected = JSON.stringify(name).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
        calls.push(`deleteRow(2,${row - 1},${expected})`);
    }
    return calls.length ? [`<tableEdit><!--\n${calls.join('\n')}\n--></tableEdit>`] : null;
}
async function commitCleanup(matches, piece, sessionActive) {
    const backup = captureCleanupState(piece);
    const result = executeMemoTableEdit(matches, piece);
    if (!result.ok) { EDITOR.error(`表格整理执行失败：${result.error}，原表未执行错误操作`); return false; }
    const committedKey = cleanupStateKey(piece);
    try {
        await USER.saveChat();
    } catch (error) {
        // Never restore an old backup over another chat or a newer table edit.
        if (sessionActive() && BASE.getLastSheetsPiece()?.piece === piece && cleanupStateKey(piece) === committedKey) {
            restoreCleanupState(piece, backup);
            try {
                BASE.refreshContextView();
                updateSystemMessageTableStatus();
            } catch (viewError) {
                console.warn('[Memo][table-cleanup] 回滚后视图刷新失败', viewError);
            }
            EDITOR.error(`表格整理保存失败：已恢复原表格和Swipe快照｜${error?.message || error}`);
            return false;
        }
        EDITOR.error(`表格整理保存失败：期间记录已变化，未覆盖新记录｜${error?.message || error}`);
        return false;
    }
    if (!sessionActive()) {
        console.warn('[Memo][table-cleanup] 保存期间切换了聊天，不刷新当前新聊天视图');
        return false;
    }
    if (BASE.getLastSheetsPiece()?.piece !== piece || cleanupStateKey(piece) !== committedKey) {
        EDITOR.info('表格整理已保存，期间记录发生变化，停止后续整理');
        return false;
    }
    try { rememberCleanup(piece, backup); }
    catch (historyError) { console.warn('[Memo][cleanup] 整理已保存，但撤回历史记录失败', historyError); }
    EDITOR.success(`表格整理完成（${result.count}项）`);
    try {
        BASE.refreshContextView();
        updateSystemMessageTableStatus();
    } catch (error) {
        console.warn('[Memo][table-cleanup] 整理已提交，但视图刷新失败', error);
    }
    return true;
}

async function runStableCleanup(mode = 'repair') {
    const redundancyOnly = mode === 'redundancy';
    if (running || history.busy) return EDITOR.warning('表格整理或恢复正在进行中');
    running = true;
    const sessionChat = USER.getContext?.()?.chat;
    const sessionActive = () => USER.getContext?.()?.chat === sessionChat;
    try {
        // 冗余整理仅合并行，不执行普通表格修复的预处理。
        if (!redundancyOnly) {
            ensureSevenTableWorld();
            repairMissingColumnsBeforeCleanup();
        }
        const piece = BASE.getLastSheetsPiece()?.piece;
        if (!piece?.memo_n_hash_sheets) return EDITOR.error('表格整理失败：没有找到可整理的表格记录');
        let tableText = getTablePromptByPiece(piece, redundancyOnly);
        if (!String(tableText || '').trim()) return EDITOR.error('表格整理失败：当前表格内容无法读取');
        const localOperations = redundancyOnly ? null : depletedInventoryOperations(BASE.getChatSheets?.() ?? []);
        if (localOperations) {
            if (USER.tableBaseSetting.bool_silent_refresh !== true) {
                const key = cleanupStateKey(piece);
                const confirmed = await EDITOR.callGenericPopup(`<p>清理数量为0且状态为已售出或已耗尽的库存：</p><pre>${escapeHtml(localOperations[0])}</pre>`, EDITOR.POPUP_TYPE.CONFIRM, '表格整理确认', { okButton: '执行', cancelButton: '取消' });
                if (!confirmed) return EDITOR.info('表格整理已取消，其余表格未修改');
                if (!sessionActive() || BASE.getLastSheetsPiece()?.piece !== piece || cleanupStateKey(piece) !== key) return EDITOR.info('表格整理已作废：确认期间记录发生变化');
            }
            if (!await commitCleanup(localOperations, piece, sessionActive)) return;
        }
        if (!sessionActive() || BASE.getLastSheetsPiece()?.piece !== piece) return;
        if (localOperations) tableText = getTablePromptByPiece(piece);
        if (!String(tableText || '').trim()) return EDITOR.error('表格整理失败：当前表格内容无法读取');
        const baselineKey = cleanupStateKey(piece);
        const chatLength = sessionChat?.length;
        const currentState = () => sessionActive()
            && sessionChat?.length === chatLength
            && BASE.getLastSheetsPiece()?.piece === piece
            && cleanupStateKey(piece) === baselineKey;
        const recentChat = await buildRecentChat();
        if (!currentState()) return EDITOR.info('表格整理已作废：准备期间记录发生变化，请重新整理');
        const userPrompt = `<当前七表>\n${tableText}\n</当前七表>\n<最近聊天>\n${recentChat}\n</最近聊天>\n\n这是“表格整理”，请以当前七表整体最终状态为中心做全局检查，而不是只记录最近一轮。按0当前状态→1角色状态→2背包→3任务约定→4人物主表→5人物发展表→6历史事件逐表检查：重复与可合并行、已经过期/失效的行、错表或错位内容、字段混写、旧值与已确认新事实冲突，以及最近聊天能够直接证明的明确漏项。人物主表的“种族/血脉”“修炼体系/路径”按根基条件→大路线→稳定专精判断，只保留已确认事实：武夫=无灵根凡俗武道，体修=有灵根且稳定专精体魄，常规有灵根修仙无专精=练气士，明确专精后用具体专精标签；人物发展表“修为”只保留原生体系境界，“年龄”和“最后确认时间”分别维护，最后确认时间只到世界日期。历史表既整理重大节点，也保留0～5无法承接但后续需要的连续性事实，同一连续事件优先合并/更新。按现有rowIndex生成必要的tableEdit操作，不要为了“更完整”编造未知信息。`;
        const redundancySystemPrompt = `你是Memo冗余合并专用整理器。只做内容去冗余与合并，不做表格正确性维护。表0～5不处理跨行重复实体、重复物品、重复任务；表0～5仅可压缩同一现有行内部明确重复。表6以完整事件而非文字相似度为单位。事件尚未闭合或边界不清时保持原样。对于已经完整且没有明确重复的历史事件记录，不因篇幅偏长而再次改写；具有明确终局的独立事件不得跨终局合并；原事件仍在推进或事件边界不清时保留现有记录，不为压缩而提前合并。先完整检查当前七表，再一次性生成最终tableEdit，不要在扫描过程中提前结束。表0～5按表序检查，仅可压缩同一现有行内部明确重复、同义堆叠且不承载额外事实的文字；不处理跨行重复实体、重复物品、重复任务、完成/过期/失效项或其他结构性问题，这些全部交给普通表格整理。表6必须从当前最早的数据行开始，严格按rowIndex递增顺序连续扫描到最后一行；发现一组可合并记录后，只记录拟操作并继续检查其后的剩余行，不得因为已经找到若干操作、后段内容更显眼或已经能生成tableEdit就停止。只有表6最后一行也完成判断后，才生成最终tableEdit。完整扫描不等于必须修改，没有明确冗余的行保持原样。表6原始行是高召回的逐轮记录，每一行中的“结果”只表示该轮或该阶段产生的局部结果，不能仅因为某一行写有结果就把它视为独立完整事件。应沿连续记录判断它们是否仍在描述同一次具体行动、会面、战斗、比赛、调查、考校、冲突或同一任务阶段；只要后续仍直接延续同一具体事件，前面的局部推进、局部结果、暂时转折和中间抉择都属于同一事件链，应重组成较少记录。只有该具体事件真正结束，或后续明显转入新的独立行动、目标或对局时，才形成新的事件边界。不同独立事件不得仅因时间相邻、人物相同或属于同一大活动而合并。只允许updateRow和deleteRow；不得补漏、纠错、迁移字段、编造事实或修改表头。合并后继续遵守原五列含义：时间和地点可写范围，事件列保留关键过程、转折、线索、因果与先后顺序，结果列保留最终结果及影响，禁止只剩最终结果；复杂事件中具有独立回溯价值的子事件可分开保留。先更新保留行，再删除被吸收的表6事件行。不确定是否仍属同一具体事件时保持原样。必须且只能输出一个<tableEdit><!-- 操作 --></tableEdit>；无需改动时输出<tableEdit><!-- NO_CHANGE --></tableEdit>。所有行号、列名与对象核对名必须来自当前表格。`;
        const redundancyUserPrompt = `<冗余整理任务>\n仅做内容冗余整理。先完整检查当前七表，不要边扫描边输出。表0～5按表序检查单行内部的重复/同义堆叠，不跨行合并实体、物品或任务，也不判断完成、过期、失效和正确性。表6从最早的数据行开始，严格按rowIndex由小到大扫描到最后一行；每一段连续记录都要完成判断。找到一组可合并内容后继续向后检查剩余行，不得因为已经产生若干updateRow/deleteRow就提前结束。表6的单行“结果”只代表该轮或该阶段的局部结果，不代表完整事件终局；沿连续记录识别仍在延续的同一次具体事件，把其中的局部推进、局部结果和中间转折重组成较少记录，直到事件真正结束或明显进入新的独立事件。不同独立事件不因时间相邻、人物相同或同属一个大活动而合并。完整扫描不要求强行修改；没有明确冗余或无法确认是否仍属同一具体事件时保持原样。保留原五列语义及足以还原事件的关键过程、转折、因果、结果和影响，不把复杂事件强压成一句。只使用updateRow/deleteRow，不要insertRow；不补漏、不纠错、不迁移字段。\n</冗余整理任务>\n<当前七表>\n${tableText}\n</当前七表>\n<输出要求>\n完成0～6全部检查，并确认表6已经从最早行扫描到最后一行后，再一次性输出唯一tableEdit；扫描中途不要生成最终答案。\n</输出要求>`;
        const effectiveSystemPrompt = redundancyOnly ? redundancySystemPrompt : SYSTEM_PROMPT;
        const effectiveUserPrompt = redundancyOnly ? redundancyUserPrompt : userPrompt;
        const useMainApi = USER.tableBaseSetting.use_main_api !== false;
        let rawContent;
        try {
            rawContent = useMainApi
                ? await handleMainAPIRequest(effectiveSystemPrompt,effectiveUserPrompt)
                : await handleCustomAPIRequest(effectiveSystemPrompt,effectiveUserPrompt);
        } catch (error) {
            return EDITOR.error('表格整理API请求失败', error?.message || String(error), error);
        }
        if (!sessionActive()) return EDITOR.info('表格整理已作废：API等待期间切换了聊天，未执行AI操作');
        if (!currentState()) return EDITOR.info('表格整理已作废：等待期间记录发生变化，未执行旧AI操作');
        if (rawContent === 'suspended') return EDITOR.info('表格整理已取消');
        if (typeof rawContent !== 'string' || !rawContent.trim() || /^错误[:：]/.test(rawContent.trim())) {
            return EDITOR.error('表格整理失败：API返回为空或错误内容，其余表格未修改');
        }
        const { matches } = getTableEditTag(rawContent);
        if (!matches || matches.length !== 1) {
            const tail = rawContent.replace(/\s+/g, ' ').trim().slice(-260);
            console.warn('[Memo][table-cleanup] tableEdit块数量异常:', matches?.length ?? 0, rawContent);
            return EDITOR.error(`表格整理失败：模型必须且只能返回1个tableEdit，实际为${matches?.length ?? 0}个，其余表格未修改｜末尾：${tail}`);
        }
        const parsed = parseMemoTableEdit(matches);
        if (!parsed.ok) return EDITOR.error(`表格整理失败：${parsed.error}，其余表格未修改`);
        if (parsed.noChange) return EDITOR.success('表格检查完成：当前无需进一步整理');
        if (redundancyOnly && parsed.actions.some(x => x.type === 'insert')) return EDITOR.error('冗余整理不允许新增行');
        if (USER.tableBaseSetting.bool_silent_refresh !== true) {
            const preview = `<div style="max-height:55vh;overflow:auto"><p>AI准备执行以下表格整理操作：</p><pre style="white-space:pre-wrap">${escapeHtml(matches[0])}</pre><p>确认后才会修改当前表格。</p></div>`;
            const confirmed = await EDITOR.callGenericPopup(preview, EDITOR.POPUP_TYPE.CONFIRM, '表格整理确认', { okButton: '执行', cancelButton: '取消' });
            if (!confirmed) return EDITOR.info('表格整理已取消，其余表格未修改');
        }
        if (!currentState()) return EDITOR.info('表格整理已作废：确认期间记录发生变化，未执行旧AI操作');
        await commitCleanup(matches, piece, sessionActive);
    } catch (error) {
        console.error('[Memo][table-cleanup] 整理失败:', error);
        EDITOR.error('表格整理失败', error?.message || String(error), error);
    } finally {
        running = false;
    }
}
function install(){if(window[INSTALL_FLAG])return;window[INSTALL_FLAG]=true;console.log('[Memo] 七表严格tableEdit整理器已加载：字段语义、人物归属与连续性规则已对齐');}
install();export{runStableCleanup, depletedInventoryOperations, stepCleanupHistory};