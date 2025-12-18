const admin = require('firebase-admin');
const path = require('path');
const logger = require('./logger');

// 初始化 Firebase
const serviceAccount = require('../../serviceKeys/acronServiceKeyFirebase.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: "https://outpost-dictionary-116208.asia-southeast1.firebasedatabase.app/"
});

const rtdb = admin.database(); // 更改此处，不要使用 db

/**
 * 从 Firebase 获取所有泰语字典数据
 */
async function fetchAllFirebaseWords() {
  try {
    logger.info('正在连接 Firebase Realtime Database...');
    const ref = rtdb.ref('thaiDictionary');
    const snapshot = await ref.once('value');
    const data = snapshot.val();
    
    if (!data) return [];
    
    // Firebase 数据通常是对象格式 { key1: {word...}, key2: {word...} }
    // 转换为数组方便遍历
    return Object.values(data);
  } catch (error) {
    logger.error('Firebase 读取失败:', error.message);
    throw error;
  }
}

/**
 * 启动 Firebase 实时监听
 * @param {Function} onNewEntry - 当有新条目时的回调函数
 */
function startLiveSync(onNewEntry) {
  const ref = rtdb.ref('thaiDictionary');
  
  logger.info('Firebase 实时同步监听已启动...');

  // 监听 child_added 事件
  // 注意：初次运行也会触发此事件拉取现有数据，但我们可以通过逻辑跳过已存在的
  ref.on('child_added', (snapshot) => {
    const newWordData = snapshot.val();
    if (newWordData && newWordData.thai && newWordData.thai.word) {
      onNewEntry(newWordData);
    }
  }, (error) => {
    logger.error('Firebase 实时监听失败:', error.message);
  });
}

/**
 * 将单个单词定义推送到 Firebase
 */
async function uploadWordToFirebase(thaiWord, data) {
  try {
    const ref = rtdb.ref(`thaiDictionary/${encodeURIComponent(thaiWord)}`);
    // 使用 update 而不是 set，防止意外覆盖其他同级元数据
    await ref.update(data);
    return true;
  } catch (error) {
    logger.error(`Firebase 上传失败 [${thaiWord}]:`, error.message);
    throw error;
  }
}

module.exports = { 
    fetchAllFirebaseWords, 
    startLiveSync, // 导出监听函数
    uploadWordToFirebase
};
