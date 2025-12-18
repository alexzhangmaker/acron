const Database = require('better-sqlite3');
const db = new Database('data.db');

// 初始化表结构
db.exec(`
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    type TEXT,
    payload TEXT,
    status TEXT DEFAULT 'pending',
    response TEXT,
    prompt_tokens INTEGER DEFAULT 0,
    completion_tokens INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS dictionary_cache (
    thai_word TEXT PRIMARY KEY,       -- 直接用泰语单词做主键
    definition_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sync_queue (
    thai_word TEXT PRIMARY KEY,
    data_json TEXT,
    status TEXT DEFAULT 'pending', -- pending, processing, failed
    attempts INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

module.exports = {
   // 2. 存储方法：使用泰语单词作为唯一标识
    saveToCache: (thaiWord, definitionData) => {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO dictionary_cache (thai_word, definition_json) 
            VALUES (?, ?)
        `);
        return stmt.run(thaiWord, JSON.stringify(definitionData));
    },

    // 3. 列表获取方法
    getStoredWords: () => {
        // 返回所有已存单词，按时间倒序排列
        return db.prepare(`SELECT thai_word FROM dictionary_cache ORDER BY created_at DESC`).all();
    },

    // 4. 批量获取方法 (用于 API 侧的缓存比对)
    getFromCache: (words) => {
        const placeholders = words.map(() => '?').join(',');
        const stmt = db.prepare(`SELECT * FROM dictionary_cache WHERE thai_word IN (${placeholders})`);
        return stmt.all(...words);
    },
    // 获取单个详细定义
    getDefinitionByWord: (thaiWord) => {
        return db.prepare(`SELECT * FROM dictionary_cache WHERE thai_word = ?`).get(thaiWord);
    },
    saveRequest: (id, type, payload) => {
        db.prepare('INSERT INTO requests (id, type, payload) VALUES (?, ?, ?)').run(id, type, JSON.stringify(payload));
    },
    // 顺便检查更新方法，确保这里也是单引号
    updateSuccess: (id, response, pTokens, cTokens) => {
        const stmt = db.prepare(`
        UPDATE requests 
        SET status = 'completed', 
            response = ?, 
            prompt_tokens = ?, 
            completion_tokens = ? 
        WHERE id = ?
        `);
        return stmt.run(JSON.stringify(response), pTokens, cTokens, id);
    },

    // 新增：封装获取历史总数的逻辑
    getHistoricalCount: () => {
        try {
            const row = db.prepare('SELECT COUNT(*) as total FROM dictionary_cache').get(); // 内部使用 db
            return row ? row.total : 0;
        } catch (err) {
            console.error("数据库统计失败:", err.message);
            return 0;
        }
    },
    /**
     * 获取待同步到 Firebase 的任务统计 (封装后的方法)
     */
    getQueueCount: () => {
        try {
            // 这里使用的是 db.js 内部定义的原始数据库实例 db
            const row = db.prepare("SELECT COUNT(*) as count FROM sync_queue WHERE status != 'completed' AND attempts < 5").get();
            return row || { count: 0 };
        } catch (error) {
            console.error("获取队列统计数据库查询失败:", error.message);
            return { count: 0 };
        }
    },
    
    /**
   * 检查缓存是否为空
   */
  isCacheEmpty: () => {
    const row = db.prepare('SELECT COUNT(*) as count FROM dictionary_cache').get();
    return row.count === 0;
  },

  /**
   * 批量初始化缓存
   * 使用事务（Transaction）提高写入性能
   */
  initializeCache: (wordsArray) => {
    const insert = db.prepare(`
      INSERT OR REPLACE INTO dictionary_cache (thai_word, definition_json) 
      VALUES (?, ?)
    `);

    const transaction = db.transaction((words) => {
      for (const wordObj of words) {
        if (wordObj.thai && wordObj.thai.word) {
          insert.run(wordObj.thai.word, JSON.stringify(wordObj));
        }
      }
    });

    transaction(wordsArray);
    return wordsArray.length;
  },
  /**
   * 危险操作：清空本地所有字典缓存
   */
  clearCache: () => {
    // 使用事务确保操作原子性
    const deleteCache = db.prepare("DELETE FROM dictionary_cache");
    const deleteQueue = db.prepare("DELETE FROM sync_queue");
    
    const runTransaction = db.transaction(() => {
      deleteCache.run();
      deleteQueue.run();
    });

    runTransaction();
    return true;
  },


  // 将任务加入同步队列
  enqueueSyncTask: (thaiWord, data) => {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO sync_queue (thai_word, data_json) 
      VALUES (?, ?)
    `);
    return stmt.run(thaiWord, JSON.stringify(data));
  },

    // 获取待处理的任务
    getPendingSyncTasks: (limit = 5) => {
        // 错误原因：sql 里有 "?"，但 .all() 括号里是空的
        const stmt = db.prepare("SELECT * FROM sync_queue WHERE status != 'completed' AND attempts < 3 LIMIT ?");
        return stmt.all(limit); // 必须把 limit 参数传进去
    },

  // 更新任务状态
  updateSyncTaskStatus: (thaiWord, status, incrementAttempt = false) => {
    const attemptSql = incrementAttempt ? ", attempts = attempts + 1" : "";
    const stmt = db.prepare(`UPDATE sync_queue SET status = ? ${attemptSql} WHERE thai_word = ?`);
    return stmt.run(status, thaiWord);
  },

  // 清理已完成的任务
  removeCompletedTask: (thaiWord) => {
    return db.prepare("DELETE FROM sync_queue WHERE thai_word = ?").run(thaiWord);
  },

  // 修正队列计数接口
    getQueueCount: () => {
        try {
            return db.prepare("SELECT COUNT(*) as count FROM sync_queue WHERE status != 'completed' AND attempts < 5").get();
        } catch (err) {
            return { count: 0 };
        }
    },

    // 修正统计接口
    getStats: (pricePerMillion) => {
        try {
            const stmt = db.prepare(`
                SELECT COUNT(*) as count, 
                SUM(prompt_tokens + completion_tokens) as tokens,
                (SUM(prompt_tokens + completion_tokens) / 1000000.0) * ? as cost
                FROM requests 
                WHERE status = 'completed'
            `);
            // 确保传入 pricePerMillion 参数映射到 "?"
            const result = stmt.get(pricePerMillion);
            return result || { count: 0, tokens: 0, cost: 0 };
        } catch (err) {
            console.error("SQL Stats Error:", err.message);
            return { count: 0, tokens: 0, cost: 0 };
        }
    }/*,
    getStats: (pricePerMillion) => {
        // 错误写法：WHERE status = "completed"
        // 正确写法：WHERE status = 'completed'
        const sql = `
        SELECT COUNT(*) as count, 
        SUM(prompt_tokens + completion_tokens) as tokens,
        (SUM(prompt_tokens + completion_tokens) / 1000000.0) * ? as cost
        FROM requests 
        WHERE status = 'completed'
        `;
        
        try {
            console.log(sql) ;
            return db.prepare(sql).get(pricePerMillion);
        
        } catch (err) {
            console.error("SQL Error in getStats:", err.message);
            return { count: 0, tokens: 0, cost: 0 };
        }
    },*/
};