// lib/prompts.js

// 1. 定义单个查询的模版和 Schema
const DICTIONARY_PROMPT_TEMPLATE = (thaiWord) => `请为泰语单词 [${thaiWord}] 生成完整的词汇卡片信息...`;

const DICTIONARY_SCHEMA = {
    type: "object",
    properties: { /* ...前述属性... */ }
};

// 2. 定义批量查询的函数 (必须确保它是箭头函数或普通函数)
const BATCH_DICTIONARY_PROMPT = (wordArray) => `
你是一个专业的泰语词汇专家。请为以下泰语单词列表生成详细的词汇卡片：
单词列表：[${wordArray.join(', ')}]
要求：请返回严格的 JSON 数组，每个元素包含完整的词义信息。
`;

// 3. 定义批量查询的 Schema
const BATCH_DICTIONARY_SCHEMA = {
    type: "array",
    items: {
        type: "object",
        properties: {
            word_id: { type: "string" },
            thai: {
                type: "object",
                properties: {
                    word: { type: "string" },
                    pronunciation: { type: "string" },
                    spelling_breakdown: { type: "string" }
                }
            },
            pos: { type: "string" },
            level: { type: "string" },
            definitions: {
                type: "array",
                items: {
                    type: "object",
                    properties: { en: { type: "string" }, zh: { type: "string" } }
                }
            },
            common_phrases: {
                type: "array",
                items: {
                    type: "object",
                    properties: { phrase: { type: "string" }, translation: { type: "string" } }
                }
            }
        },
        required: ["word_id", "thai", "pos", "definitions"]
    }
};

// 4. 核心修正点：确保所有变量都放入导出对象中
module.exports = { 
    DICTIONARY_PROMPT_TEMPLATE, 
    DICTIONARY_SCHEMA,
    BATCH_DICTIONARY_PROMPT, // 检查这个名字是否拼写正确
    BATCH_DICTIONARY_SCHEMA 
};