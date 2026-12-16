import { BASE, EDITOR, USER } from '../../core/manager.js';
import { newPopupConfirm } from '../../components/popupConfirm.js';
import { reloadCurrentChat } from '/script.js';
import { getTableEditTag, getTablePrompt, getTablePromptByPiece } from '../../index.js';
import { handleCustomAPIRequest, handleMainAPIRequest } from '../settings/standaloneAPI.js';
import { updateSystemMessageTableStatus } from '../renderer/tablePushToChat.js';
import { repairMissingColumnsBeforeCleanup } from './tableStructureRepair.js?v=memon82';
import { executeMemoTableEdit, restoreMemoSnapshot, saveMemoSnapshot } from './safeTableExecutor.js?v=memon92';
import JSON5 from '../../utils/json5.min.mjs';
import { RECORD_SEMANTICS_RULE, STANDARD_RECORD_AUDIT, isBuiltinRecordTemplate } from './recordSemantics.js';

const INDEPENDENT_OPERATION_RULES = `# Memo独立记录操作协议
表0→6逐表检查；只处理待记录正文的新确认事实、变化或相关明确漏记。拆分事实按字段归位，未知留空，冲突不猜。
表2只存实际库存；数量归零、全部失去或耗尽则deleteRow，部分消耗更新余量，可重复使用物品不因使用删除。
表4/5按明确主体及姓名关联；年龄与最后确认世界日期分列。修为写原生境界，体系/路径写已确认类别。提议未确认不视为约定；先筛价值再简记：保留有效变化及可用线索，去日常过程、修辞和重复；临时动作不作持续状态，日常职责不作目标，偶发行为不定性。
统一调用格式：
insertRow(tableIndex,{columnIndex:"value"})
updateRow(tableIndex,rowIndex,{columnIndex:"value"},"expected")
deleteRow(tableIndex,rowIndex,"expected")
表2/4/5的expected抄当前目标行第一列旧名，新增对象第0列写名称；其他表的update/delete也保持相同完整签名，但expected固定填写空字符串""。
行号、列号及表头以当前表为准；已有对象update，新增insert，越界禁止。最终仅输出一个<tableEdit>内含HTML注释和函数调用；七表无变化才NO_CHANGE。`;

function isAppendGeneration(type){const value=String(type??'').toLowerCase();return value==='continue'||value==='append'||value==='appendfinal';}
function stripMachine(text){return String(text??'').replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi,'').replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi,'').trim();}
function stripTableEditOnly(text){return String(text??'').replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi,'').trim();}
function copyValue(value){if(value===undefined)return undefined;try{return structuredClone(value);}catch(_){return JSON.parse(JSON.stringify(value));}}
function copyHashSheets(value){if(!value||typeof value!=='object')return null;try{return BASE.copyHashSheets(value);}catch(_){return copyValue(value);}}
function attachValidatedRecord(piece,rawContent,matches){
    if(!piece)return;
    const blocks=String(rawContent??'').match(/<tableEdit>[\s\S]*?<\/tableEdit>/gi);
    const machineBlock=Array.isArray(blocks)&&blocks.length
        ?blocks[blocks.length-1]
        :`<tableEdit>${String(matches?.[matches.length-1]??'<!-- NO_CHANGE -->')}</tableEdit>`;
    const visible=String(piece.mes??'').replace(/<tableEdit>[\s\S]*?<\/tableEdit>/gi,'');
    piece.mes=visible;
    if(!piece.extra||typeof piece.extra!=='object')piece.extra={};
    piece.extra.memo_n_manual_table_edit=machineBlock;
    const id=Number(piece.swipe_id);
    if(Array.isArray(piece.swipes)&&Number.isInteger(id)&&id>=0&&id<piece.swipes.length){
        piece.swipes[id]=visible;
    }
    if(Number.isInteger(id)&&id>=0){
        if(!Array.isArray(piece.swipe_info))piece.swipe_info=[];
        if(!piece.swipe_info[id]||typeof piece.swipe_info[id]!=='object')piece.swipe_info[id]={};
        if(!piece.swipe_info[id].extra||typeof piece.swipe_info[id].extra!=='object')piece.swipe_info[id].extra={};
        piece.swipe_info[id].extra.memo_n_manual_table_edit=machineBlock;
    }
}
function normalizedContextRounds(value){
    if(value===undefined||value===null||String(value).trim()==='')return 1;
    const numeric=Number(value);
    if(!Number.isFinite(numeric))return 1;
    return Math.max(1,Math.floor(numeric));
}
function buildRecentContext(targetPiece){
    const chat=Array.isArray(USER.getContext?.()?.chat)?USER.getContext().chat:[];
    const rounds=normalizedContextRounds(USER.tableBaseSetting.separateReadContextLayers);
    const targetIndex=targetPiece?chat.indexOf(targetPiece):-1;
    const source=(targetIndex>=0?chat.slice(0,targetIndex):chat).filter(item=>item&&typeof item==='object');
    const selected=[];
    let current=[];
    let counted=0;
    for(let i=source.length-1;i>=0&&counted<rounds;i--){
        const item=source[i];
        current.unshift(item);
        if(item?.is_user===true){
            selected.unshift(...current);
            current=[];
            counted+=1;
        }
    }
    // 历史不足设定轮数时，保留最早用户消息之前的残余片段；没有完整用户轮时也保留可用上下文。
    if(current.length&&counted<rounds)selected.unshift(...current);
    return selected.map(item=>`${item.name||(item?.is_user?'user':'assistant')}: ${stripMachine(item.mes)}`).join('\n');
}
async function readLorebook(){if(!USER.tableBaseSetting.separateReadLorebook||!window.TavernHelper)return'';try{const books=await window.TavernHelper.getCharLorebooks({type:'all'});const names=[books?.primary,...(Array.isArray(books?.additional)?books.additional:[])].filter(Boolean);const chunks=[];for(const name of names){const entries=await window.TavernHelper.getLorebookEntries(name);if(Array.isArray(entries))chunks.push(...entries.map(entry=>String(entry?.content??'')).filter(Boolean));}return chunks.join('\n');}catch(error){console.warn('[Memo][independent] 世界书读取失败，继续使用现有表格与聊天上下文',error);return'';}}
function parsePromptTemplate(){const raw=String(USER.tableBaseSetting.step_by_step_user_prompt||'').trim();try{const parsed=JSON5.parse(raw);if(!Array.isArray(parsed)||!parsed.length)throw new Error('提示词不是非空消息数组');return parsed;}catch(error){throw new Error(`独立填表提示词格式错误：${error?.message||error}`);}}
async function buildIndependentMessages(todoChats,originText,targetPiece){const contextChats=buildRecentContext(targetPiece);const lorebook=await readLorebook();const template=parsePromptTemplate();const replace=value=>String(value??'').replace(/(?<!\\)\$0/g,()=>originText).replace(/(?<!\\)\$1/g,()=>contextChats).replace(/(?<!\\)\$2/g,()=>stripMachine(todoChats)).replace(/(?<!\\)\$3/g,()=>INDEPENDENT_OPERATION_RULES).replace(/(?<!\\)\$4/g,()=>lorebook);if(isBuiltinRecordTemplate(template)){
    // Standard requests no longer carry the same instructions in table notes,
    // the user template and multiple trailing system messages.
    const userTemplate=template.find(message=>message.role==='user').content.replace('<操作规则>\n$3\n</操作规则>\n','');
    const operationProtocol=INDEPENDENT_OPERATION_RULES.slice(INDEPENDENT_OPERATION_RULES.indexOf('统一调用格式：'));
    return [
        {role:'system',content:'你是Memo独立表格记录器，仅维护表格，不生成剧情。\n# Memo独立记录操作协议\n'+operationProtocol+'\n'+STANDARD_RECORD_AUDIT+'\n'+RECORD_SEMANTICS_RULE},
        {role:'user',content:replace(userTemplate)},
    ];
}return template.map(message=>({...message,content:replace(message?.content)}));}
function exactPromptForPiece(referencePiece){const mode=isBuiltinRecordTemplate(parsePromptTemplate())?'standardRecord':false;return referencePiece?.memo_n_hash_sheets?getTablePromptByPiece(referencePiece,mode):getTablePrompt(referencePiece,mode);}
function resolveRecordSlice(todoChats,referencePiece,options={}){const full=String(todoChats??'');const append=!options.forceFull&&isAppendGeneration(options.generationType)&&options.baseMes&&full.startsWith(String(options.baseMes));if(!append)return{recordText:full,originText:exactPromptForPiece(referencePiece),append:false};const recordText=full.slice(String(options.baseMes).length).trim();return{recordText,originText:exactPromptForPiece(referencePiece),append:true};}
async function runIndependentApi(todoChats,referencePiece,isSilentMode,options={}){const slice=resolveRecordSlice(todoChats,referencePiece,options);if(slice.append&&!stripMachine(slice.recordText)){console.log('[Memo][independent] Continue本次没有新增可记录正文');return true;}const messages=await buildIndependentMessages(slice.recordText,slice.originText,referencePiece);const useMain=USER.tableBaseSetting.step_by_step_use_main_api??true;let rawContent;try{rawContent=useMain?await handleMainAPIRequest(messages,null,isSilentMode):await handleCustomAPIRequest(messages,null,true,isSilentMode);}catch(error){console.error('[Memo][independent] API请求异常',error);EDITOR.warning(`独立记录API请求失败：${error?.message||error}`);return false;}if(rawContent==='suspended')return false;if(typeof rawContent!=='string'||!rawContent.trim()||/^错误[:：]/.test(rawContent.trim())){console.error('[Memo][independent] API返回无效:',rawContent);EDITOR.warning('独立记录失败：API返回为空或错误内容，原表未修改。');return false;}if(options.sessionChat&&USER.getContext?.()?.chat!==options.sessionChat){console.warn('[Memo][independent] API返回时已切换聊天，旧任务作废且不触碰新聊天表格');return'detached';}if((options.batchStillCurrent&&!options.batchStillCurrent())||(options.expectedVisible!==undefined&&stripMachine(referencePiece?.mes)!==String(options.expectedVisible))){console.warn('[Memo][independent] 独立API返回时正文已经变化，本次旧结果作废，等待最新版本重算');return 'stale';}const{matches}=getTableEditTag(rawContent);if(!Array.isArray(matches)||matches.length!==1){console.error('[Memo][independent] 模型tableEdit块数量异常:',matches?.length??0,rawContent);EDITOR.warning(`独立记录失败：模型必须且只能返回1个<tableEdit>，实际为${matches?.length??0}个。原表未修改。`);return false;}const result=executeMemoTableEdit(matches,referencePiece);if(!result.ok){console.error('[Memo][independent] tableEdit校验/执行失败:',result.error,matches);EDITOR.warning(`独立记录失败：${result.error}。原表未执行错误操作。`);return false;}attachValidatedRecord(referencePiece,rawContent,matches);const undoCount=options.onCountedCommit?.();try{await USER.saveChat();}catch(error){undoCount?.();throw error;}if(options.sessionChat&&USER.getContext?.()?.chat!==options.sessionChat){console.warn('[Memo][independent] 保存期间切换了聊天；旧任务不再刷新或恢复当前新聊天视图');return'detached';}console.log(`[Memo][independent] 严格记录完成并绑定当前swipe：${slice.append?'Continue增量｜':''}${result.noChange?'NO_CHANGE':`${result.count}项操作`}`);return true;}

function previousBaselineForCurrentPiece(piece){const chat=USER.getContext?.()?.chat;if(!Array.isArray(chat))return null;const index=chat.indexOf(piece);if(index<0)return null;for(let i=index-1;i>=0;i--){const candidate=chat[i];if(candidate?.is_user===false&&candidate?.memo_n_hash_sheets&&typeof candidate.memo_n_hash_sheets==='object')return copyHashSheets(candidate.memo_n_hash_sheets);}return null;}
function restoreHashSheets(snapshot){const result=restoreMemoSnapshot(snapshot);if(!result.ok)console.error('[Memo][independent] 恢复表格基线失败',result.error);return result.ok;}
function captureLiveSheets(){const snapshots=new Map();for(const sheet of BASE.getChatSheets?.()??[]){const data=sheet?.filterSavingData?.();if(!data||typeof data!=='object')throw new Error(`无法备份表格 ${sheet?.name||'未知表'}`);snapshots.set(sheet,copyValue(data));}return snapshots;}
function restoreLiveSheets(snapshots){for(const[sheet,data]of snapshots??[]){sheet.loadJson(copyValue(data));}}
function capturePieceState(piece){const id=Number(piece?.swipe_id);return{hash:copyHashSheets(piece?.memo_n_hash_sheets),hadHash:!!piece&&Object.prototype.hasOwnProperty.call(piece,'memo_n_hash_sheets'),extra:copyValue(piece?.extra),mes:String(piece?.mes??''),swipeId:id,swipe:Array.isArray(piece?.swipes)&&Number.isInteger(id)&&id>=0&&id<piece.swipes.length?piece.swipes[id]:undefined,swipeInfo:Array.isArray(piece?.swipe_info)&&Number.isInteger(id)&&id>=0&&piece.swipe_info[id]?copyValue(piece.swipe_info[id]):undefined};}
function restorePieceState(piece,state){if(!piece||!state)return;if(state.hadHash)piece.memo_n_hash_sheets=copyHashSheets(state.hash);else delete piece.memo_n_hash_sheets;piece.extra=copyValue(state.extra)??{};piece.mes=state.mes;const id=state.swipeId;if(Array.isArray(piece.swipes)&&Number.isInteger(id)&&id>=0&&id<piece.swipes.length)piece.swipes[id]=state.swipe??state.mes;if(Array.isArray(piece.swipe_info)&&Number.isInteger(id)&&id>=0){if(state.swipeInfo!==undefined)piece.swipe_info[id]=copyValue(state.swipeInfo);else if(piece.swipe_info[id]){delete piece.swipe_info[id].memo_n_swipe_hash_sheets;if(piece.swipe_info[id].extra)delete piece.swipe_info[id].extra.memo_n_swipe_hash_sheets;}}}
function prepareAutoBaseline(piece,options){if(options.countedBatch&&options.countedBaseline)return restoreHashSheets(options.countedBaseline);const append=!options.forceFull&&isAppendGeneration(options.generationType);const baseline=append&&piece?.memo_n_hash_sheets?copyHashSheets(piece.memo_n_hash_sheets):previousBaselineForCurrentPiece(piece);if(baseline)return restoreHashSheets(baseline);const empty=BASE.initHashSheet?.();return empty?.memo_n_hash_sheets?restoreHashSheets(empty.memo_n_hash_sheets):false;}
function refreshCommittedViews({reload=false}={}){try{BASE.refreshContextView();updateSystemMessageTableStatus();if(reload)reloadCurrentChat();}catch(error){console.warn('[Memo] 记录已经提交，但视图刷新失败',error);}}

export async function TableTwoStepSummary(mode='manual',options={}){if(USER.tableBaseSetting.isExtensionAble===false)return false;if(!['auto','manual'].includes(mode)){console.warn(`[Memo][independent] 已拒绝旧模式 ${mode}；一次API不允许fallback补记。`);return false;}if(mode==='auto'&&USER.tableBaseSetting.step_by_step===false&&!options.countedBatch)return false;const currentPiece=USER.getChatPiece?.()?.piece;const todoPiece=options.targetPiece||currentPiece;if(!todoPiece){if(mode==='manual')EDITOR.error('未找到待填表的对话片段，请至少生成一条角色回复。');return false;}const todoChats=options.todoChats??String(todoPiece.mes??'');if(mode==='manual'){const popupContentHtml=`<p>本次待记录正文：${String(todoChats).length} 字符（不含历史上下文），是否开始独立填表？</p>`;const confirmResult=await newPopupConfirm(popupContentHtml,'取消','执行填表','stepwiseSummaryConfirm','不再提示','一直选是');if(confirmResult===false)return false;return await manualSummaryChat(todoChats,options.countedBatch?'dont_remind_active':confirmResult,{...options,targetPiece:todoPiece});}return await manualSummaryChat(todoChats,'dont_remind_active',{...options,targetPiece:todoPiece});}

export async function manualSummaryChat(todoChats,confirmResult,options={}){const sessionChat=USER.getContext?.()?.chat;const sessionActive=()=>USER.getContext?.()?.chat===sessionChat;const currentPiece=USER.getChatPiece?.()?.piece;const initialPiece=options.targetPiece||currentPiece;if(!initialPiece)return false;if(!Array.isArray(sessionChat)||!sessionChat.includes(initialPiece)){console.warn('[Memo][independent] 目标消息已不属于当前聊天，取消旧的填表任务');return false;}if(initialPiece===currentPiece){try{repairMissingColumnsBeforeCleanup({notify:false});}catch(error){console.error('[Memo][independent] 执行前结构修复失败',error);if(confirmResult!=='dont_remind_active')EDITOR.warning(`手动填表未启动：当前表格结构修复失败｜${error?.message||error}`);return false;}}const isAutoMode=confirmResult==='dont_remind_active';if(isAutoMode){const targetBackup=capturePieceState(initialPiece);const sheetBackup=captureLiveSheets();const liveHash=currentPiece&&currentPiece!==initialPiece?copyHashSheets(currentPiece.memo_n_hash_sheets):null;try{if(!prepareAutoBaseline(initialPiece,options))throw new Error('无法恢复独立记录前的明确表格基线');if(initialPiece===currentPiece)repairMissingColumnsBeforeCleanup({notify:false});saveMemoSnapshot(initialPiece);const effectiveOptions={...(options.forceFull?{...options,generationType:'normal',baseMes:''}:options),sessionChat};const latestTodo=options.countedBatch?String(todoChats??''):options.forceFull?String(initialPiece.mes??''):String(todoChats??'');const ok=await runIndependentApi(latestTodo,initialPiece,true,effectiveOptions);if(ok==='detached')return'detached';if(ok==='stale'||!ok){restorePieceState(initialPiece,targetBackup);if(sessionActive()){restoreLiveSheets(sheetBackup);if(targetBackup.hash)restoreHashSheets(targetBackup.hash);}return ok==='stale'?'stale':false;}return true;}catch(error){console.error('[Memo][independent] 自动记录失败，恢复执行前状态',error);restorePieceState(initialPiece,targetBackup);if(sessionActive()){restoreLiveSheets(sheetBackup);if(targetBackup.hash)restoreHashSheets(targetBackup.hash);}return false;}finally{if(sessionActive()){if(currentPiece&&currentPiece!==initialPiece&&liveHash)restoreHashSheets(liveHash);refreshCommittedViews();}}}

    const backup=capturePieceState(initialPiece);const sheetBackup=captureLiveSheets();const baseline=previousBaselineForCurrentPiece(initialPiece);try{const baselineReady=baseline?restoreHashSheets(baseline):(()=>{const empty=BASE.initHashSheet?.();return empty?.memo_n_hash_sheets?restoreHashSheets(empty.memo_n_hash_sheets):false;})();if(!baselineReady)throw new Error('无法恢复手动填表前的明确表格基线');repairMissingColumnsBeforeCleanup({notify:false});saveMemoSnapshot(initialPiece);const ok=await runIndependentApi(todoChats,initialPiece,false,{generationType:'manual',sessionChat});if(ok==='detached')return'detached';if(!ok)throw new Error('手动填表未成功完成');refreshCommittedViews({reload:true});return true;}catch(error){console.error('[Memo][manual-refill] 手动填表失败，恢复原状态',error);restorePieceState(initialPiece,backup);if(sessionActive()){restoreLiveSheets(sheetBackup);if(backup.hash)restoreHashSheets(backup.hash);await USER.saveChat();refreshCommittedViews();EDITOR.warning('手动填表失败：已恢复执行前的原表格、正文和Swipe快照，不会留下半成品。');}return false;}}
