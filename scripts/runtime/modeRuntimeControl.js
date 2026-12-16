import { installCountedRecord } from './countedRecord.js';
// The counted controller reuses ./separateTableUpdate.js?v=memon82 through its shared module.
installCountedRecord();
console.log('[Memo-N] 计数记录 API 已加载');
