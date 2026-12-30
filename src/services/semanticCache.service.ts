import { MistralAIEmbeddings } from "@langchain/mistralai";
import redis from "../redis";

// Converting text into a vector (array of numbers) using mistral
const embeddings = new MistralAIEmbeddings({
    model: "mistral-embed",
    apiKey: process.env.MISTRAL_API_KEY,
});

// Similarity score form 0 t0 1 (0.90 means 90% similar meaning)
const SIMILARITRY_THRESHOLD = 0.9;

interface CachedResponse {
    content: string;
    inputTokens: number;
    outputTokens: number;
}

interface SemanticCacheEntry {
    content: string;
    prompt: string;
    vector: number[];
    response: CachedResponse;
}

// Extract the latest user message text to embed
function getPromptText(messages: { role: string; content: string }[]): string {
    const lastMessage = messages[messages.length - 1];
    return lastMessage ? lastMessage.content : "";
}

// Measure how close two vectors are (1 = identical meaning, 0 = unrealted)
function cosineSimilarity(vecA: number[], vecB: number[]): number {
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
        dotProduct += vecA[i] * vecB[i];
        normA += vecA[i] * vecA[i];
        normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) {
        return 0;
    }
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

// Checkingn if a semantically similar prompt is already cached 
export async function getSemanticCachedResponse(
    model: string,
    messages: { role: string, content: string }[]
): Promise<CachedResponse | null> {
    const promptText = getPromptText(messages);
    if (!promptText) {
        return null;
    }

    const queryVector = await embeddings.embedQuery(promptText);
    const keys = await redis.keys(`semcache:${model}:*`);

    let bestMatch: CachedResponse | null = null;
    let bestScore = 0;

    for (const key of keys) {
        const raw = await redis.get(key);
        if (!raw) continue;

        const entry: SemanticCacheEntry = JSON.parse(raw);
        const score = cosineSimilarity(queryVector, entry.vector);

        if (score >= SIMILARITY_THRESHOLD && score > bestScore) {
            bestScore = score;
            bestMatch = entry.response;
        }
    }

    return bestMatch;
}

// Saving the prompt's embedding and response in Redis with TTL
export async function setSemanticCachedResponse(
    model: string,
    messages: { role: string; content: string }[],
    response: CachedResponse
): Promise<void> {
    const promptText = getPromptText(messages);
    if (!promptText) {
        return;
    }

    const vector = await embeddings.embedQuery(promptText);
    const ttl = parseInt(process.env.CACHE_TTL_SECONDS || "3600");
    const key = `semcache:${model}:${Date.now()}-${Math.random()}`;

    const entry: SemanticCacheEntry = {
        model,
        prompt: promptText,
        vector,
        response,
    };

    await redis.set(key, JSON.stringify(entry), { EX: ttl });
}