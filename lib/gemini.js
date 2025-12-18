const { GoogleGenerativeAI } = require("@google/generative-ai");
const { RateLimiter } = require('limiter');
// 核心修正：添加了 BATCH 相关的引用
const { 
  DICTIONARY_PROMPT_TEMPLATE, 
  DICTIONARY_SCHEMA, 
  BATCH_DICTIONARY_PROMPT, 
  BATCH_DICTIONARY_SCHEMA 
} = require('./prompts');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const limiter = new RateLimiter({ tokensPerInterval: 15, interval: "minute" });

/**
 * 单个单词查询
 */
async function fetchDictionaryData(word) {
  await limiter.removeTokens(1);
  const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash",
    generationConfig: { responseMimeType: "application/json", responseSchema: DICTIONARY_SCHEMA }
  });

  const prompt = DICTIONARY_PROMPT_TEMPLATE(word);
  const result = await model.generateContent(prompt);
  const res = await result.response;
  return {
    data: JSON.parse(res.text()),
    usage: res.usageMetadata
  };
}

/**
 * 批量单词查询 (内部调用)
 */
async function fetchBatchDefinitions(wordArray) {
  await limiter.removeTokens(1);
  
  const model = genAI.getGenerativeModel({ 
    model: "gemini-2.0-flash",
    generationConfig: { 
      responseMimeType: "application/json", 
      // 这里的引用现在生效了
      responseSchema: BATCH_DICTIONARY_SCHEMA 
    }
  });

  const prompt = BATCH_DICTIONARY_PROMPT(wordArray);
  const result = await model.generateContent(prompt);
  const res = await result.response;

  console.log(res.text()) ;
  
  return {
    results: JSON.parse(res.text()), // 这里必须叫 results，与 app.js 对应
    usage: res.usageMetadata
  };
}

/**
 * 自动分片并批量获取单词定义 (外部接口调用)
 */
async function processLargeWordList(words, chunkSize = 5) {
  const allResults = [];
  let totalUsage = { promptTokenCount: 0, candidatesTokenCount: 0, totalTokenCount: 0 };

  for (let i = 0; i < words.length; i += chunkSize) {
    const chunk = words.slice(i, i + chunkSize);
    console.log(`Processing chunk: ${i / chunkSize + 1}, words: ${chunk.join(', ')}`);

    try {
      // 核心修正：fetchBatchDefinitions 返回的是 { results, usage }
      // 不要使用 { data, usage }
      const { results, usage } = await fetchBatchDefinitions(chunk);
      
      if (Array.isArray(results)) {
        allResults.push(...results);
      }
      
      // 累加 Token 消耗
      if (usage) {
        totalUsage.promptTokenCount += (usage.promptTokenCount || 0);
        totalUsage.candidatesTokenCount += (usage.candidatesTokenCount || 0);
        totalUsage.totalTokenCount += (usage.totalTokenCount || 0);
      }
    } catch (error) {
      // 打印详细错误方便调试
      console.error(`Chunk starting at index ${i} failed:`, error.message);
    }
  }

  return { results: allResults, usage: totalUsage };
}

// 导出模块
module.exports = { 
    fetchDictionaryData, 
    fetchBatchDefinitions,
    processLargeWordList 
};