import "dotenv/config";
import dns from "dns";
dns.setDefaultResultOrder("ipv4first");

import express from "express";
import path from "path";
import "./types";

import keysRouter from "./routes/keys.routes";
import analyticsRouter from "./routes/analytics.routes";
import chatRouter from "./routes/chat.routes";
import { startLoggerWorker } from "./workers/logger.worker";
import swaggerUi from "swagger-ui-express";
import { swaggerSpec } from "./swagger";

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "../public")));

// Start background worker
startLoggerWorker();

// Routes
app.use("/v1/chat", chatRouter);
app.use("/v1/keys", keysRouter);
app.use("/v1/analytics", analyticsRouter);

// Swagger docs
app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    swaggerOptions: {
      operationsSorter: (a: any, b: any) => {
      if (a.get("path") === "/v1/keys" && a.get("method") === "post") {
        return -1;
      }

      if (b.get("path") === "/v1/keys" && b.get("method") === "post") {
        return 1;
      }

      return 0;
      },
    },
  })
);

app.get("/docs", (req, res) => {
  res.redirect("/api-docs");
});

app.get("/info", (req, res) => {
  res.json({
    service: "NeuralProxy",
    description: "AI gateway with multi-provider LLM routing and rate limiting",
    version: "1.0.0",
    status: "ok",
    features: [
      "Multi-provider LLM routing (Groq, Mistral)",
      "Sliding window rate limiting via Redis",
      "SHA-256 prompt caching",
      "Async cost logging via BullMQ",
    ],
    github: "github.com/atulkr20/neuralproxy",
    live: "neuralproxy.itsatul.tech/api-docs",
  });
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", message: "NeuralProxy is running" });
});

const PORT = process.env.PORT || 3000;

// Public demo endpoints so visitors can test the CLI without an API key
app.post("/demo/chat", async (req, res) => {
  const demoKey = process.env.DEMO_API_KEY;
  if (!demoKey) {
    res.status(503).json({ error: "Demo key not configured on server (set DEMO_API_KEY in .env)" });
    return;
  }

  try {
    const upstream = await fetch(`http://127.0.0.1:${PORT}/v1/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${demoKey}`,
      },
      body: JSON.stringify(req.body),
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Demo request failed" });
  }
});

app.get("/demo/stats", async (req, res) => {
  const demoKey = process.env.DEMO_API_KEY;
  if (!demoKey) {
    res.status(503).json({ error: "Demo key not configured on server (set DEMO_API_KEY in .env)" });
    return;
  }

  try {
    const upstream = await fetch(`http://127.0.0.1:${PORT}/v1/analytics/usage`, {
      headers: { Authorization: `Bearer ${demoKey}` },
    });
    const data = await upstream.json();
    res.status(upstream.status).json(data);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Demo stats failed" });
  }
});

app.listen(PORT, () => {
  console.log(`NeuralProxy server running on port ${PORT}`);
});