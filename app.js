require('dotenv').config();
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const sqliteDb = require('./lib/db'); // 为了语义清晰，建议统一改名为 sqliteDb
//const { fetchAllFirebaseWords, startLiveSync } = require('./lib/firebase');
const firebaseService = require('./lib/firebase'); // 引入整个模块以调用 fetchAllFirebaseWords
const { fetchAllFirebaseWords, startLiveSync, uploadWordToFirebase } = firebaseService;

// app.js 顶部
const { 
  fetchDictionaryData, 
  fetchBatchDefinitions, // <--- 必须有这一行
  processLargeWordList 
} = require('./lib/gemini');

const logger = require('./lib/logger');



const app = express();
app.use(express.json());

// app.js
const path = require('path');

// 托管静态文件
app.use(express.static(path.join(__dirname, 'public')));

// 将根路径指向 index.html
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});


// 业务接口
app.post('/api/dictionary', async (req, res) => {
  const { word } = req.body;
  const requestId = uuidv4();
  sqliteDb.saveRequest(requestId, 'DICTIONARY', { word });

  try {
    const result = await fetchDictionaryData(word);
    sqliteDb.updateSuccess(requestId, result.data, result.usage.promptTokenCount, result.usage.candidatesTokenCount);
    res.json({ id: requestId, ...result.data });
  } catch (error) {
    logger.error(`Request ${requestId} failed: ${error.message}`);
    res.status(500).json({ error: "Processing failed" });
  }
});


app.post('/api/dictionary/batch', async (req, res) => {
    const { words } = req.body;
    if (!words || !Array.isArray(words)) return res.status(400).json({ error: "Invalid input" });

    try {
        // 1. 先查本地 SQLite 是否已有这些词
        const cachedEntries = sqliteDb.getFromCache(words);
        const cachedWords = cachedEntries.map(e => e.thai_word);
        const cachedData = cachedEntries.map(e => JSON.parse(e.definition_json));

        // 2. 找出哪些词是历史库里没有的
        const missingWords = words.filter(w => !cachedWords.includes(w));
        
        let apiResults = [];
        let usage = { totalTokenCount: 0 };

        if (missingWords.length > 0) {
            // 调用分片处理函数
            const apiResponse = await processLargeWordList(missingWords, 5);
            apiResults = apiResponse.results;
            usage = apiResponse.usage;

            // 3. 永久化存储：将所有新查询到的单词存入历史词库表
            apiResults.forEach(item => {
                if (item && item.thai && item.thai.word) {
                    // 即使 API 报错或 ID 丢失，也确保写入
                    const wordId = item.word_id || uuidv4();
                    sqliteDb.saveToCache(item.thai.word, item);
                    console.log(`[历史库更新] 已永久存储单词: ${item.thai.word}`);

                    // 2. 核心修改：存入同步队列表（待上传）
                    sqliteDb.enqueueSyncTask(item.thai.word, item);
                    logger.info(`[本地+队列] 单词已就绪: ${item.thai.word}`);
                }
            });

            // 记录 API 请求日志
            const requestId = uuidv4();
            sqliteDb.saveRequest(requestId, 'BATCH_HISTORY_FETCH', { words: missingWords });
            sqliteDb.updateSuccess(requestId, apiResults, usage.promptTokenCount, usage.candidatesTokenCount);
        }

        // 4. 合并本地历史数据和本次新增数据返回给前端
        res.json({
            results: [...cachedData, ...apiResults],
            stats: {
                total: cachedData.length + apiResults.length,
                new_added: apiResults.length,
                from_history: cachedData.length
            },
            usage: usage
        });

    } catch (error) {
        logger.error(`Batch process failed: ${error.message}`);
        res.status(500).json({ error: error.message });
    }
});
/*
app.post('/api/dictionary/batch', async (req, res) => {
  const { words } = req.body; // 期望格式：["สวัสดี", "ขอบคุณ", "รัก"]
  
  if (!Array.isArray(words) || words.length === 0) {
    return res.status(400).json({ error: "Input must be a non-empty array" });
  }

  const batchId = uuidv4();
  
  try {
    const result = await fetchBatchDefinitions(words);
    
    // 异步记录到数据库（循环存储每个单词的结果以便后续单独查询）
    result.data.forEach(item => {
      const singleId = uuidv4();
      db.saveRequest(singleId, 'DICTIONARY_BATCH_ITEM', { word: item.thai.word, batchId });
      db.updateSuccess(singleId, item, 0, 0); // 批量模式下 Token 统计建议在 batch 层面记录
    });

    res.json({
      batch_id: batchId,
      count: result.data.length,
      results: result.data,
      usage: result.usage // 包含本次批量处理的总 Token 消耗
    });
    
  } catch (error) {
    logger.error(`Batch request ${batchId} failed: ${error.message}`);
    res.status(500).json({ error: "Batch processing failed" });
  }
});
*/

// 接口：获取所有已缓存的单词清单
app.get('/api/words/list', (req, res) => {
    try {
        const list = sqliteDb.getStoredWords();
        res.json(list);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// 接口：根据单词获取详细定义
app.get('/api/words/detail/:word', (req, res) => {
    try {
        const entry = sqliteDb.getDefinitionByWord(req.params.word);
        if (entry) {
            res.json(JSON.parse(entry.definition_json));
        } else {
            res.status(404).json({ error: "Word not found in cache" });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// app.js
app.get('/api/admin/db-check', (req, res) => {
    //const row = sqliteDb.prepare('SELECT COUNT(*) as total FROM dictionary_cache').get();
    //res.json({ historical_word_count: row.total });
    const count = sqliteDb.getHistoricalCount();
    res.json({ historical_word_count: count });
    
});

// 管理统计接口
/*
app.get('/api/admin/stats', (req, res) => {
  const stats = db.getStats(parseFloat(process.env.COST_PER_1M_TOKENS));
  res.json(stats);
});
*/
app.get('/api/admin/stats', (req, res) => {
  try {
    const price = parseFloat(process.env.COST_PER_1M_TOKENS) || 0.1;
    const stats = sqliteDb.getStats(price); // 调用上述修正后的方法
    res.json(stats);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * 获取待同步到 Firebase 的任务统计
 */
app.get('/api/admin/queue-count', (req, res) => {
    try {
        // 修正：调用 sqliteDb 导出的封装方法，而不是直接使用 prepare
        const row = sqliteDb.getQueueCount();
        res.json({ count: row.count });
    } catch (error) {
        console.error("获取队列统计接口失败:", error.message);
        res.status(500).json({ count: 0, error: error.message });
    }
});


// app.js

/**
 * 强制从 Firebase 重新加载全量数据到本地
 */
app.post('/api/admin/force-sync-firebase', async (req, res) => {
    try {
        // 使用顶部定义的变量名
        sqliteDb.clearCache(); 
        const firebaseWords = await firebaseService.fetchAllFirebaseWords();
        
        if (firebaseWords && firebaseWords.length > 0) {
            const count = sqliteDb.initializeCache(firebaseWords);
            res.json({ success: true, message: `已成功重新加载 ${count} 条记录` });
        } else {
            res.json({ success: true, message: "Firebase 为空" });
        }
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});


/**
 * 后台同步 Worker
 * 每 1 分钟检查一次是否有待上传的任务
 */
/*
function startSyncWorker() {
    setInterval(async () => {
        const tasks = sqliteDb.getPendingSyncTasks(5); // 每次处理 5 条，避免瞬间占用大量网络带宽
        
        if (tasks.length === 0) return;

        logger.info(`[Sync Worker] 发现 ${tasks.length} 个待上传任务，准备同步至 Firebase...`);

        for (const task of tasks) {
            try {
                const wordData = JSON.parse(task.data_json);
                
                // 执行上传
                await uploadWordToFirebase(task.thai_word, wordData);
                
                // 上传成功后从队列中删除（或标记为已完成）
                sqliteDb.removeCompletedTask(task.thai_word);
                logger.info(`[Sync Worker] 成功同步到 Firebase: ${task.thai_word}`);
            } catch (err) {
                // 上传失败，增加尝试次数
                sqliteDb.updateSyncTaskStatus(task.thai_word, 'failed', true);
            }
        }
    }, 60000); // 60秒运行一次，您可以根据“空闲”定义调整频率
}
*/
function startSyncWorker() {
    const run = async () => {
        try {
            const tasks = sqliteDb.getPendingSyncTasks(5);
            if (tasks.length > 0) {
                logger.info(`[Sync Worker] 发现 ${tasks.length} 个任务...`);
                for (const task of tasks) {
                    const wordData = JSON.parse(task.data_json);
                    await uploadWordToFirebase(task.thai_word, wordData);
                    sqliteDb.removeCompletedTask(task.thai_word);
                    logger.info(`[Sync Worker] 成功同步: ${task.thai_word}`);
                }
            }
        } catch (err) {
            logger.error(`[Sync Worker] 循环出错: ${err.message}`);
        }
        // 执行完后再设定下一次执行，确保任务不重叠
        setTimeout(run, 60000);
    };
    run();
}



/**
 * 初始化并启动 Firebase 实时同步
 */
async function setupFirebaseSync() {
  try {
    // 1. 执行启动时的全量同步检查
    if (sqliteDb.isCacheEmpty()) {
      logger.info('本地缓存为空，执行 Firebase 全量数据导入...');
      const allWords = await fetchAllFirebaseWords();
      if (allWords.length > 0) {
        sqliteDb.initializeCache(allWords);
        logger.info(`全量同步完成，共导入 ${allWords.length} 条数据。`);
      }
    }

    // 2. 启动实时增量监听
    // 每当 Firebase 增加新词时，此回调将被触发
    startLiveSync((newWord) => {
      const wordText = newWord.thai.word;
      
      // 检查本地 SQLite 是否已经有了（避免重复写入和不必要的磁盘操作）
      const exists = sqliteDb.getDefinitionByWord(wordText);
      
      if (!exists) {
        sqliteDb.saveToCache(wordText, newWord);
        logger.info(`[Firebase 实时同步] 检测到新单词并已入库: ${wordText}`);
      }
    });

  } catch (error) {
    logger.error('Firebase 同步设置失败:', error.message);
  }
}

const PORT=3334 ;
// 启动服务
setupFirebaseSync().then(() => {
  app.listen(PORT, () => {
    console.log(`Thai NLP Service running on port ${PORT}`);
    startSyncWorker(); // 建议在服务器启动后开启后台 Worker
  });
});