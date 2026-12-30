# NeuralProxy

A production-grade AI Gateway built in Node.js/TypeScript that acts as a unified proxy layer in front of multiple LLM providers. It handles intelligent routing, automatic provider failover, per-API-key rate limiting, prompt caching, async cost tracking, and a full analytics API.

Think of it as Nginx — but for LLMs.

---

## Architecture Diagram
```
                        Client Request
                             │
                             ▼
                    ┌─────────────────┐
                    │  Auth Middleware │  ← Validate API key (SHA-256 hash lookup)
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │  Rate Limiter   │  ← Sliding window check in Redis
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │ Budget Checker  │  ← Monthly spend vs budget in DB
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │  Cache Check    │  ← Tier 1: SHA-256 exact lookup in Redis
                    │  (2-Tier)       │  ← Tier 2: LangChain semantic similarity (≥ 0.90)
                    └────────┬────────┘
                             │
               ┌─────────────┴─────────────┐
               │ Cache Hit                 │ Cache Miss
               ▼                           ▼
      Return cached               ┌─────────────────┐
      response ($0 cost)          │  Router Service  │
                                  └────────┬────────┘
                                           │
                                  ┌────────┴────────┐
                                  ▼                 ▼
                           ┌────────────┐    ┌────────────┐
                           │   Groq     │    │  Mistral   │
                           │ (priority1)│    │ (priority2)│
                           └────────────┘    └────────────┘
                                  │
                                  │ (tries next on failure)
                                  ▼
                    ┌─────────────────┐
                    │ Cost Calculator │  ← tokens × price from DB
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │  Cache Writer   │  ← Store exact + semantic cache in Redis
                    └────────┬────────┘
                             │
                             ▼
                    ┌─────────────────┐
                    │  BullMQ Queue   │  ← Enqueue log job (non-blocking)
                    └────────┬────────┘
                             │
                    ┌────────┴────────┐
                    │                 │
                    ▼                 ▼
             Response to        Background Worker
               Client           writes to PostgreSQL
```

---

## What Problem It Solves

| Problem | How NeuralProxy Solves It |
|---|---|
| Single LLM provider = single point of failure | Automatic fallback to next provider in priority order |
| No visibility into LLM costs per user | Per API-key cost tracking stored in PostgreSQL |
| Repeated or similar prompts waste money | 2-tier Redis cache (SHA-256 exact + LangChain semantic similarity) with TTL |
| Unlimited LLM calls = abuse | Sliding window rate limiting via Redis sorted sets |
| Different provider APIs = messy code | Single `/v1/chat` endpoint works across all providers |

---

## Tech Stack

| Technology | Usage |
|---|---|
| Node.js + TypeScript | Core server, type-safe adapters and interfaces |
| Express.js | HTTP server, middleware chain, REST API |
| PostgreSQL | API keys, request logs, provider configs, cost data |
| Prisma ORM | Type-safe DB access, migrations |
| Redis | 2-tier prompt cache (exact + embeddings), rate limit sorted sets, BullMQ broker |
| LangChain.js | Prompt embeddings (`MistralAIEmbeddings`) for semantic caching |
| BullMQ | Async request logging queue + worker |
| SHA-256 (crypto) | Prompt hash for cache keys, API key hashing |
| Docker | Local Redis setup |

---

## Folder Structure
```
src/
├── server.ts
├── prisma.ts
├── redis.ts
├── types.ts
├── routes/
│   ├── chat.routes.ts
│   ├── keys.routes.ts
│   └── analytics.routes.ts
├── middleware/
│   ├── auth.middleware.ts
│   ├── admin.middleware.ts
│   ├── rateLimit.middleware.ts
│   └── budget.middleware.ts
├── providers/
│   ├── adapter.interface.ts
│   ├── openai.adapter.ts
│   └── mistral.adapter.ts
├── services/
│   ├── router.service.ts
│   ├── cache.service.ts
│   ├── semanticCache.service.ts
│   └── cost.service.ts
├── workers/
│   └── logger.worker.ts
└── queues/
    └── logQueue.ts
```

---

## Database Schema

Three core tables:

**api_keys** — stores hashed API keys and per-key config (rate limit, budget, allowed providers)

**request_logs** — every LLM request logged with provider, tokens, cost, latency, cache hit, fallback used

**provider_configs** — provider priority order and pricing (cost per 1k input/output tokens)

---

## API Endpoints

### Homepage
```
GET /

Response:
{
  "service": "NeuralProxy",
  "description": "AI gateway with multi-provider LLM routing and rate limiting",
  "version": "1.0.0",
  "status": "ok",
  "features": [
    "Multi-provider LLM routing (Groq, Mistral)",
    "Sliding window rate limiting via Redis",
    "2-tier prompt caching (SHA-256 exact + LangChain semantic similarity)",
    "Async cost logging via BullMQ"
  ],
  "github": "github.com/atulkr20/neuralproxy",
  "live": "neuralproxy.itsatul.tech/api-docs"
}
```

### Swagger UI
```
GET /api-docs
```

`/docs` redirects to `/api-docs`.

### Core Proxy
```
POST /v1/chat
Authorization: Bearer <api_key>

Body:
{
  "model": "openai/gpt-oss-20b",
  "messages": [{ "role": "user", "content": "..." }],
  "provider": "openai"   // optional — uses priority order if not specified
}

Response:
{
  "content": "...",
  "provider_used": "openai",
  "cache_hit": false,
  "tokens": { "input": 42, "output": 18 },
  "cost_usd": 0.0000001,
  "fallback_used": false
}
```

### API Key Management
```
POST   /v1/keys          — Create new API key
GET    /v1/keys/:id      — Get key details
PATCH  /v1/keys/:id      — Update rate limit / budget / providers
DELETE /v1/keys/:id      — Revoke key
```

### Analytics
```
GET /v1/analytics/usage      — Total requests, tokens, cost
GET /v1/analytics/costs      — Breakdown by provider and model
GET /v1/analytics/cache      — Cache hit rate, tokens saved, money saved
GET /v1/analytics/providers  — Provider health, latency, error rates
```

---

## Core Features

### Multi-Provider Routing + Automatic Fallback
Each request can specify a preferred provider or NeuralProxy picks based on priority config stored in DB. If a provider fails (5xx, timeout, 429), it automatically tries the next one. 4xx validation errors do not trigger fallback — those are client errors.
```
Try openai → fails → try mistral → fails → try anthropic → all failed → 500
```

`fallback_used: true` is returned in the response and logged in DB.

### Sliding Window Rate Limiting
More accurate than fixed window — prevents bursting at window boundaries. Implemented using a Redis sorted set per API key.

On every request:
1. `ZREMRANGEBYSCORE` — remove entries older than 60 seconds
2. `ZCARD` — count remaining entries
3. If count >= limit → reject with 429
4. `ZADD` — add current timestamp
5. `EXPIRE` — auto-clean the key after TTL

### 2-Tier Prompt Caching (Exact + Semantic)
1. **Tier 1 (Exact Match):** Cache key = SHA-256 of `model + JSON.stringify(messages)`. Identical prompts return immediately from Redis at $0 cost.
2. **Tier 2 (Semantic Match):** If Tier 1 misses, the prompt is embedded using LangChain (`MistralAIEmbeddings`) and compared against cached embeddings in Redis via cosine similarity (threshold ≥ 0.90). Rephrased prompts with the same meaning still hit the cache at $0 cost.

### Async Cost Logging via BullMQ
Writing to PostgreSQL on every LLM request would add 10-30ms of latency to the hot path. Instead, NeuralProxy enqueues a log job immediately after the response is sent and returns to the client. A background worker picks it up and writes to DB asynchronously.

This is an intentional tradeoff — eventual consistency on analytics data to keep the hot path fast.

### Monthly Budget Enforcement
Every API key has a `monthlyBudget` in USD. Before every request, the total spend for the current month is aggregated from `request_logs`. If over budget → reject with 402.

---

## Environment Variables
```env
DATABASE_URL=
REDIS_URL=
GROQ_API_KEY=
MISTRAL_API_KEY=
ADMIN_SECRET=
CACHE_TTL_SECONDS=3600
DEFAULT_RATE_LIMIT=60
PORT=3000
```

---

## Running Locally
```bash
# 1. Install dependencies
npm install

# 2. Start Redis
docker-compose up -d

# 3. Run migrations
npx prisma migrate dev

# 4. Seed provider configs
npx ts-node -r dotenv/config src/seed.ts

# 5. Start the server
npm run dev
```

After starting locally, Swagger UI is available at `http://localhost:3000/api-docs`, and the homepage JSON is at `http://localhost:3000/`.

---
