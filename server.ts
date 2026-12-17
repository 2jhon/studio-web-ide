import "dotenv/config";
import express from "express";
import { GoogleGenAI } from "@google/genai";
import { createServer as createViteServer } from "vite";
import {
  addSseClient,
  closeWorkspace,
  deleteFileInActiveWorkspace,
  deleteManagedWorkspace,
  getActiveDevServerPort,
  getActiveWorkspaceFiles,
  getWorkspaceState,
  importUploadedWorkspace,
  listManagedWorkspaces,
  openLocalWorkspace,
  openManagedWorkspace,
  renameFileInActiveWorkspace,
  restoreActiveWorkspace,
  runInstallDependencies,
  setWorkspacePackageManager,
  startWorkspaceDevServer,
  stopActiveProcess,
  syncFilesToActiveWorkspace,
} from "./server/workspaceManager";
import {
  PREVIEW_PREFIX,
  handleWorkspacePreviewHttp,
  handleWorkspacePreviewUpgrade,
  shouldProxyPreviewRequest,
} from "./server/previewProxy";
import {
  buildAndroidApk,
  getAndroidEnvironment,
  getBuiltApkPathForWorkspace,
  installApkOnDevice,
  openAndroidInStudio,
  prepareCapacitorAndroid,
  syncCapacitorAndroid,
} from "./server/androidManager";
import {
  getSystemResourceSnapshot,
  terminateUserProcess,
  unloadOllamaModel,
  unloadOtherOllamaModels,
} from "./server/systemMonitor";

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY não configurada no servidor (.env ou Settings > Secrets).");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function normalizeOllamaBaseUrl(rawUrl?: string): string {
  const trimmed = (rawUrl || "http://127.0.0.1:11434").trim();
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const cleaned = withProtocol
    .replace(/\/v1\/chat\/completions\/?$/i, "")
    .replace(/\/v1\/?$/i, "")
    .replace(/\/api\/chat\/?$/i, "")
    .replace(/\/api\/tags\/?$/i, "")
    .replace(/\/+$/, "");

  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname === "localhost") {
      parsed.hostname = "127.0.0.1";
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return cleaned;
  }
}

async function fetchOllamaWithFallback(baseUrl: string, path: string, init?: RequestInit): Promise<Response> {
  const normalized = normalizeOllamaBaseUrl(baseUrl);
  try {
    return await fetch(`${normalized}${path}`, init);
  } catch (err: any) {
    if (normalized.includes("127.0.0.1")) {
      const localhostUrl = normalized.replace("127.0.0.1", "localhost");
      return await fetch(`${localhostUrl}${path}`, init);
    }
    throw err;
  }
}

function formatOllamaConnectionError(error: any, baseUrl: string): string {
  const code = error?.cause?.code || error?.code || "";
  const msg = error?.message || "";
  if (code === "ECONNREFUSED" || msg.includes("ECONNREFUSED")) {
    return `Não foi possível conectar ao Ollama em ${normalizeOllamaBaseUrl(baseUrl)}. Verifique se o Ollama está rodando na sua máquina (ex: "ollama serve") e se você está rodando este projeto localmente (npm run dev).`;
  }
  if (code === "ENOTFOUND" || msg.includes("ENOTFOUND")) {
    return `Endereço do Ollama não encontrado (${baseUrl}). Verifique a URL configurada.`;
  }
  return msg || "Erro ao conectar com o Ollama.";
}

async function startServer() {
  const app = express();
  const jsonParser = express.json({ limit: "50mb" });

  app.use((req, res, next) => {
    const activePort = getActiveDevServerPort();
    if (shouldProxyPreviewRequest(req, activePort)) {
      return handleWorkspacePreviewHttp(req, res, activePort!);
    }
    if (req.path === PREVIEW_PREFIX || req.path.startsWith(`${PREVIEW_PREFIX}/`)) {
      return res.status(503).type("text/html").send(`<!DOCTYPE html>
<html lang="pt-BR"><body style="background:#0e1015;color:#e2e8f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:2rem;text-align:center;">
  <div>
    <h2 style="margin:0 0 .5rem 0;font-size:18px;">Servidor do projeto parado</h2>
    <p style="color:#94a3b8;font-size:13px;margin:0;">Clique em <strong>Rodar</strong> no topo da IDE para iniciar o preview deste projeto.</p>
  </div>
</body></html>`);
    }
    return jsonParser(req, res, next);
  });

  // Gemini Chat Streaming Endpoint (SSE)
  app.post("/api/chat-stream", async (req, res) => {
    try {
      const { systemInstruction, prompt, model } = req.body;
      let modelName = model || "gemini-4-hydrogen";
      if (!modelName || modelName.includes("1.5") || modelName.includes("2.0") || modelName.includes("3.1-pro")) {
        modelName = "gemini-4-hydrogen";
      }

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const ai = getGeminiClient();
      const chat = ai.chats.create({
        model: modelName,
        config: { systemInstruction },
      });

      const responseStream = await chat.sendMessageStream({ message: prompt });
      for await (const chunk of responseStream) {
        const text = chunk.text || "";
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      }
      res.write(`data: [DONE]\n\n`);
      res.end();
    } catch (error: any) {
      console.error("Chat Stream Error:", error);
      res.write(`data: ${JSON.stringify({ error: error.message || "Erro no chat" })}\n\n`);
      res.end();
    }
  });

  // Ollama Local Models Discovery Endpoint
  app.get("/api/ollama/models", async (req, res) => {
    const baseUrl = String(req.query.baseUrl || "http://127.0.0.1:11434");
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const response = await fetchOllamaWithFallback(baseUrl, "/api/tags", {
        method: "GET",
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        return res.status(response.status).json({
          ok: false,
          models: [],
          error: `Ollama respondeu com status ${response.status}${bodyText ? `: ${bodyText}` : ""}`,
        });
      }

      const data = await response.json();
      const models: string[] = Array.isArray(data?.models)
        ? data.models.map((m: any) => m?.name).filter(Boolean)
        : [];
      res.json({ ok: true, models });
    } catch (error: any) {
      res.status(502).json({
        ok: false,
        models: [],
        error: formatOllamaConnectionError(error, baseUrl),
      });
    }
  });

  // System RAM/VRAM, Ollama Loaded Models & Top Processes Monitor
  app.get("/api/system/resources", async (req, res) => {
    try {
      const ollamaUrl = typeof req.query.ollamaUrl === "string" ? req.query.ollamaUrl : undefined;
      const snapshot = await getSystemResourceSnapshot(ollamaUrl);
      res.json({ ok: true, ...snapshot });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || "Erro ao ler recursos do sistema." });
    }
  });

  // Unload idle/loaded Ollama model(s) from RAM/VRAM immediately
  app.post("/api/ollama/unload", async (req, res) => {
    try {
      const { baseUrl, model, all } = req.body || {};
      const targetBaseUrl = baseUrl || "http://127.0.0.1:11434";
      if (all || !model) {
        const unloaded = await unloadOtherOllamaModels(targetBaseUrl);
        return res.json({ ok: true, unloaded });
      }
      const ok = await unloadOllamaModel(targetBaseUrl, String(model));
      return res.json({ ok, unloaded: ok ? [String(model)] : [] });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || "Erro ao descarregar modelo do Ollama." });
    }
  });

  // Safe Assisted Process Termination (protected whitelist enforced server-side)
  app.post("/api/system/kill-process", async (req, res) => {
    try {
      const pid = Number(req.body?.pid);
      const result = await terminateUserProcess(pid);
      if (!result.ok) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || "Erro ao encerrar processo." });
    }
  });

  // Ollama Chat Streaming Proxy Endpoint (SSE)
  app.post("/api/ollama/chat", async (req, res) => {
    const { baseUrl, model, systemInstruction, prompt, ramSaver, autoUnloadPrevious } = req.body;
    const targetModel = (model || "").trim() || "llama3";
    const targetBaseUrl = baseUrl || "http://127.0.0.1:11434";

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    try {
      if (autoUnloadPrevious !== false) {
        await unloadOtherOllamaModels(targetBaseUrl, targetModel).catch(() => {});
      }

      const messages = [];
      if (systemInstruction) {
        messages.push({ role: "system", content: systemInstruction });
      }
      messages.push({ role: "user", content: prompt });

      const ollamaRes = await fetchOllamaWithFallback(targetBaseUrl, "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: true,
          options: ramSaver
            ? {
                num_ctx: 4096,
                num_predict: 4096,
                temperature: 0.2,
              }
            : {
                num_ctx: 12288,
                num_predict: 6144,
                temperature: 0.2,
              },
        }),
      });

      if (!ollamaRes.ok || !ollamaRes.body) {
        const errText = await ollamaRes.text().catch(() => "");
        let errMessage = `Ollama retornou erro ${ollamaRes.status}`;
        if (ollamaRes.status === 404 || errText.includes("not found")) {
          errMessage = `Modelo "${targetModel}" não encontrado no Ollama. Execute "ollama pull ${targetModel}" no terminal ou selecione um modelo instalado nas configurações.`;
        } else if (errText) {
          errMessage = `${errMessage}: ${errText}`;
        }
        res.write(`data: ${JSON.stringify({ error: errMessage })}\n\n`);
        res.end();
        return;
      }

      const reader = ollamaRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed.error) {
              res.write(`data: ${JSON.stringify({ error: parsed.error })}\n\n`);
              res.end();
              return;
            }
            const thinkingChunk = parsed?.message?.thinking || "";
            if (thinkingChunk && !parsed?.message?.content) {
              res.write(`data: ${JSON.stringify({ thinking: true })}\n\n`);
            }
            const text = parsed?.message?.content || "";
            if (text) {
              res.write(`data: ${JSON.stringify({ text })}\n\n`);
            }
          } catch {
            // Ignore malformed partial line
          }
        }
      }

      if (buffer.trim()) {
        try {
          const parsed = JSON.parse(buffer.trim());
          const text = parsed?.message?.content || "";
          if (text) {
            res.write(`data: ${JSON.stringify({ text })}\n\n`);
          }
        } catch {
          // Ignore trailing incomplete fragment
        }
      }

      res.write(`data: [DONE]\n\n`);
      res.end();
    } catch (error: any) {
      console.error("Ollama Proxy Error:", error);
      res.write(`data: ${JSON.stringify({ error: formatOllamaConnectionError(error, targetBaseUrl) })}\n\n`);
      res.end();
    }
  });

  const normalizeCustomEndpoint = (rawUrl: string, targetPath: "chat" | "models"): string => {
    const trimmed = (rawUrl || "").trim().replace(/\/+$/, "");
    if (!trimmed) {
      return targetPath === "chat"
        ? "https://api.openai.com/v1/chat/completions"
        : "https://api.openai.com/v1/models";
    }
    if (targetPath === "chat") {
      if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
      if (/\/v1$/i.test(trimmed)) return `${trimmed}/chat/completions`;
      if (/\/api\/chat$/i.test(trimmed)) return trimmed.replace(/\/api\/chat$/i, "/v1/chat/completions");
      return `${trimmed}/v1/chat/completions`;
    } else {
      if (/\/models$/i.test(trimmed)) return trimmed;
      if (/\/v1\/chat\/completions$/i.test(trimmed)) return trimmed.replace(/\/chat\/completions$/i, "/models");
      if (/\/chat\/completions$/i.test(trimmed)) return trimmed.replace(/\/chat\/completions$/i, "/models");
      if (/\/v1$/i.test(trimmed)) return `${trimmed}/models`;
      return `${trimmed}/v1/models`;
    }
  };

  // Custom / OpenAI-Compatible Models Test & Discovery Proxy
  app.post("/api/custom/models", async (req, res) => {
    const { url, apiKey } = req.body || {};
    const targetUrl = normalizeCustomEndpoint(url || "", "models");
    try {
      const headers: Record<string, string> = {};
      if (apiKey && String(apiKey).trim()) {
        headers["Authorization"] = `Bearer ${String(apiKey).trim()}`;
      }
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 6000);
      const response = await fetch(targetUrl, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        return res.status(response.status).json({
          ok: false,
          models: [],
          endpointTested: targetUrl,
          error: `Endpoint retornou HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`,
        });
      }

      const data = await response.json();
      const models: string[] = Array.isArray(data?.data)
        ? data.data.map((m: any) => m?.id).filter(Boolean)
        : Array.isArray(data?.models)
        ? data.models.map((m: any) => m?.name || m?.id).filter(Boolean)
        : [];

      res.json({ ok: true, models, endpointTested: targetUrl });
    } catch (error: any) {
      res.status(502).json({
        ok: false,
        models: [],
        endpointTested: targetUrl,
        error: error?.message || `Não foi possível conectar em ${targetUrl}.`,
      });
    }
  });

  // Custom / OpenAI-Compatible Chat Proxy (avoids browser CORS & supports streaming + non-streaming)
  app.post("/api/custom/chat", async (req, res) => {
    const { url, apiKey, model, systemInstruction, prompt } = req.body || {};
    const targetUrl = normalizeCustomEndpoint(url || "", "chat");
    const targetModel = (model || "").trim() || "gpt-4o";

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (apiKey && String(apiKey).trim()) {
        headers["Authorization"] = `Bearer ${String(apiKey).trim()}`;
      }

      const messages: Array<{ role: string; content: string }> = [];
      if (systemInstruction) {
        messages.push({ role: "system", content: systemInstruction });
      }
      messages.push({ role: "user", content: prompt });

      const upstreamRes = await fetch(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: targetModel,
          messages,
          stream: true,
        }),
      });

      if (!upstreamRes.ok) {
        const errText = await upstreamRes.text().catch(() => "");
        return res.status(upstreamRes.status).json({
          error: `API Externa (${targetUrl}) retornou erro ${upstreamRes.status}${errText ? `: ${errText.slice(0, 240)}` : ""}`,
        });
      }

      const contentType = (upstreamRes.headers.get("content-type") || "").toLowerCase();

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      if (contentType.includes("application/json") || !upstreamRes.body) {
        const json = await upstreamRes.json();
        const text = json?.choices?.[0]?.message?.content || json?.message?.content || "";
        if (text) {
          res.write(`data: ${JSON.stringify({ text })}\n\n`);
        }
        res.write(`data: [DONE]\n\n`);
        res.end();
        return;
      }

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const payload = trimmed.startsWith("data:") ? trimmed.slice(5).trim() : trimmed;
          if (!payload || payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload);
            const delta =
              parsed?.choices?.[0]?.delta?.content ??
              parsed?.choices?.[0]?.message?.content ??
              parsed?.message?.content ??
              "";
            if (delta) {
              res.write(`data: ${JSON.stringify({ text: delta })}\n\n`);
            }
          } catch {
            // Ignore partial JSON chunk
          }
        }
      }

      res.write(`data: [DONE]\n\n`);
      res.end();
    } catch (error: any) {
      if (!res.headersSent) {
        res.status(502).json({
          error: `Erro ao conectar à API Externa (${targetUrl}): ${error?.message || "Falha de rede"}`,
        });
      } else {
        res.write(`data: ${JSON.stringify({ error: error?.message || "Erro no stream externo" })}\n\n`);
        res.end();
      }
    }
  });

  function sanitizeJsonArrayResponse(raw: string): string {
    const noThink = String(raw || "")
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .trim()
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/```\s*$/i, "")
      .trim();
    if (!noThink) return "[]";
    try {
      const parsed = JSON.parse(noThink);
      if (Array.isArray(parsed)) return JSON.stringify(parsed);
      if (parsed && Array.isArray(parsed.issues)) return JSON.stringify(parsed.issues);
      if (parsed && Array.isArray(parsed.items)) return JSON.stringify(parsed.items);
      if (parsed && typeof parsed === "object") return JSON.stringify([parsed]);
    } catch {
      const first = noThink.indexOf("[");
      const last = noThink.lastIndexOf("]");
      if (first !== -1 && last > first) {
        const candidate = noThink.slice(first, last + 1);
        try {
          const parsed = JSON.parse(candidate);
          if (Array.isArray(parsed)) return JSON.stringify(parsed);
        } catch {}
      }
    }
    return "[]";
  }

  // Code Analysis Endpoint (supports Gemini, Ollama, OpenAI and Custom endpoints)
  app.post("/api/analyze", async (req, res) => {
    try {
      const {
        systemInstruction,
        prompt,
        model,
        provider,
        ollamaUrl,
        ramSaver,
        autoUnloadPrevious,
        customUrl,
        apiKey,
      } = req.body || {};

      if (provider === "ollama") {
        const targetBaseUrl = ollamaUrl || "http://127.0.0.1:11434";
        const targetModel = (model || "").trim() || "llama3";

        if (autoUnloadPrevious !== false) {
          await unloadOtherOllamaModels(targetBaseUrl, targetModel).catch(() => {});
        }

        const messages = [];
        if (systemInstruction) {
          messages.push({ role: "system", content: systemInstruction });
        }
        messages.push({ role: "user", content: prompt });

        const ollamaRes = await fetchOllamaWithFallback(targetBaseUrl, "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            messages,
            stream: false,
            options: ramSaver
              ? {
                  num_ctx: 4096,
                  num_predict: 2048,
                  temperature: 0.15,
                }
              : {
                  num_ctx: 10240,
                  num_predict: 3072,
                  temperature: 0.15,
                },
          }),
        });

        if (!ollamaRes.ok) {
          const errText = await ollamaRes.text().catch(() => "");
          return res.status(ollamaRes.status).json({
            error: errText || `Ollama retornou erro ${ollamaRes.status}`,
          });
        }

        const data = await ollamaRes.json();
        return res.json({ text: sanitizeJsonArrayResponse(data?.message?.content || "[]") });
      }

      if (provider === "openai" || provider === "custom") {
        const targetUrl = normalizeCustomEndpoint(
          provider === "custom" ? customUrl || "" : "https://api.openai.com/v1/chat/completions",
          "chat"
        );
        const targetModel = (model || "").trim() || "gpt-4o";
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (apiKey && String(apiKey).trim()) {
          headers["Authorization"] = `Bearer ${String(apiKey).trim()}`;
        }

        const messages: Array<{ role: string; content: string }> = [];
        if (systemInstruction) messages.push({ role: "system", content: systemInstruction });
        messages.push({ role: "user", content: prompt });

        const upstreamRes = await fetch(targetUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: targetModel,
            messages,
            stream: false,
            temperature: 0.15,
          }),
        });

        if (!upstreamRes.ok) {
          const errText = await upstreamRes.text().catch(() => "");
          return res.status(upstreamRes.status).json({
            error: `API Externa retornou erro ${upstreamRes.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`,
          });
        }

        const json = await upstreamRes.json();
        const raw = json?.choices?.[0]?.message?.content || json?.message?.content || "[]";
        return res.json({ text: sanitizeJsonArrayResponse(raw) });
      }

      let modelName = model || "gemini-4-neon";
      if (!modelName || modelName.includes("1.5") || modelName.includes("2.0") || modelName.includes("3.1-pro")) {
        modelName = "gemini-4-neon";
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
        },
      });

      res.json({ text: sanitizeJsonArrayResponse(response.text || "[]") });
    } catch (error: any) {
      console.error("Analysis Error:", error);
      const isOllama = req.body?.provider === "ollama";
      res.status(500).json({
        error: isOllama
          ? formatOllamaConnectionError(error, req.body?.ollamaUrl || "http://127.0.0.1:11434")
          : error.message || "Erro na análise",
      });
    }
  });

  // Structured Project Planner Endpoint (Generates phased roadmap + 5 tailored layouts)
  app.post("/api/plan-project", async (req, res) => {
    try {
      const { prompt, model, provider, ollamaUrl } = req.body;

      const plannerInstruction = `Você é um Arquiteto de Software e Product Designer Sênior.
O usuário quer criar um aplicativo web (que rodará com index.html, styles.css e script.js com Tailwind via CDN).
Sua missão agora NÃO é gerar código ainda, e sim estruturar um PLANO COMPLETO EM FASES + 5 OPÇÕES DE ESTILO/ARQUITETURA VISUAL DE LAYOUT para o aplicativo inteiro.

ATENÇÃO CRÍTICA SOBRE OS 5 LAYOUTS:
- Os 5 itens em "layouts" NÃO são páginas/abas do app (NUNCA nomeie como "Dashboard", "Transações", "Gráficos", "Configurações", "Ajuda").
- Eles são 5 PROPOSTAS VISUAIS DIFERENTES para a interface completa do mesmo aplicativo (mudando a disposição na tela, tema claro/escuro, cores e densidade).
- Cada um dos 5 layouts DEVE usar uma "structure" DIFERENTE (use todas as 5 exatamente uma vez):
  1. "sidebar-left" (ex: tema escuro elegante com menu lateral fixo)
  2. "topbar-clean" (ex: tema CLARO editorial/minimalista com barra superior horizontal, bg claro como #f8fafc e texto escuro #0f172a)
  3. "bento-grid" (ex: grade modular assimétrica com destaque visual)
  4. "split-workspace" (ex: painel dividido mestre-detalhe em 2 colunas)
  5. "compact-ops" (ex: terminal/painel operacional compacto de alta densidade)

Retorne EXCLUSIVAMENTE um objeto JSON válido (sem markdown, sem crases, sem texto fora do JSON) seguindo este formato:
{
  "projectName": "Nome profissional do aplicativo",
  "description": "Resumo claro de 1-2 frases do objetivo do app",
  "layouts": [
    {
      "id": "sidebar-executivo",
      "name": "Nome de estilo visual (ex: Terminal Slate Pro)",
      "tagline": "Resumo visual em 4-7 palavras",
      "description": "Descrição da disposição visual e estética específica para este domínio",
      "structure": "sidebar-left",
      "font": "Plus Jakarta Sans",
      "borderRadius": "12px",
      "density": "comfortable",
      "recommended": true,
      "palette": {
        "bg": "#0b0f17",
        "surface": "#121826",
        "surfaceAlt": "#1a2234",
        "text": "#f8fafc",
        "muted": "#94a3b8",
        "primary": "#3b82f6",
        "accent": "#10b981",
        "border": "#233046"
      }
    },
    {
      "id": "editorial-claro",
      "name": "Nome de estilo claro (ex: Swiss Light Editorial)",
      "tagline": "Fundo claro e leitura limpa horizontal",
      "description": "Navegação no topo e cartões claros de alto contraste",
      "structure": "topbar-clean",
      "font": "DM Sans",
      "borderRadius": "14px",
      "density": "spacious",
      "recommended": false,
      "palette": {
        "bg": "#f8fafc",
        "surface": "#ffffff",
        "surfaceAlt": "#f1f5f9",
        "text": "#0f172a",
        "muted": "#64748b",
        "primary": "#2563eb",
        "accent": "#059669",
        "border": "#e2e8f0"
      }
    }
  ],
  "files": [
    { "name": "index.html", "role": "Estrutura e Shell", "description": "Layout principal, navegação e telas dos módulos", "status": "planejado" },
    { "name": "styles.css", "role": "Design System & Tokens", "description": "Variáveis CSS do layout selecionado e estilos refinados", "status": "planejado" },
    { "name": "script.js", "role": "Estado, Dados e Lógica", "description": "Persistência local, regras de negócio e renderização reativa", "status": "planejado" },
    { "name": "project_map.json", "role": "Mapa do Projeto", "description": "Roadmap por fases, etapas e metadados do projeto", "status": "criado" }
  ],
  "roadmap": [
    {
      "id": "phase-1",
      "title": "Fase 1: Base Principal e Arquitetura Inicial",
      "summary": "Shell navegável, identidade visual aplicada, modelo de dados persistido e tela principal funcional",
      "status": "current",
      "steps": [
        { "id": "p1-s1", "title": "Estruturar layout base e navegação entre módulos", "status": "pending" },
        { "id": "p1-s2", "title": "Configurar estado global e persistência em localStorage com dados iniciais realistas", "status": "pending" },
        { "id": "p1-s3", "title": "Construir visão principal / dashboard funcional com KPIs e interações centrais", "status": "pending" }
      ]
    }
  ]
}

REGRAS OBRIGATÓRIAS:
1. "layouts" DEVE conter EXATAMENTE 5 layouts com 5 "structure" DIFERENTES ("sidebar-left", "topbar-clean", "bento-grid", "split-workspace", "compact-ops") e 5 paletas de cores DISTINTAS (inclua pelo menos 1 tema claro e temas escuros variados). Apenas 1 layout deve ter "recommended": true.
2. "roadmap" deve ter entre 4 e 5 fases bem organizadas:
   - Fase 1 é sempre a Base Principal (Shell + Navegação + Persistência + Visão Principal funcional).
   - Fases 2 a N dividem os demais módulos/funcionalidades complexas do projeto de forma lógica e incremental.
   - Cada fase deve ter 3 a 4 "steps" concretos e testáveis (todos iniciando com "status": "pending").`;

      const userPrompt = `Pedido do usuário: "${prompt}"\n\nGere o JSON completo com o planejamento em fases e os 5 layouts visuais distintos sob medida.`;

      let rawText = "{}";

      if (provider === "ollama") {
        const targetBaseUrl = ollamaUrl || "http://127.0.0.1:11434";
        const targetModel = (model || "").trim() || "llama3";
        const ollamaRes = await fetchOllamaWithFallback(targetBaseUrl, "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: "system", content: plannerInstruction },
              { role: "user", content: userPrompt },
            ],
            stream: false,
            format: "json",
            options: {
              num_ctx: 8192,
              num_predict: 3072,
              temperature: 0.2,
            },
          }),
        });

        if (!ollamaRes.ok) {
          const errText = await ollamaRes.text().catch(() => "");
          return res.status(ollamaRes.status).json({
            error: errText || `Ollama retornou erro ${ollamaRes.status}`,
          });
        }

        const data = await ollamaRes.json();
        rawText = data?.message?.content || "{}";
      } else {
        let modelName = model || "gemini-4-hydrogen";
        if (!modelName || modelName.includes("1.5") || modelName.includes("2.0") || modelName.includes("3.1-pro")) {
          modelName = "gemini-4-hydrogen";
        }
        const ai = getGeminiClient();
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          config: {
            systemInstruction: plannerInstruction,
            responseMimeType: "application/json",
          },
        });
        rawText = response.text || "{}";
      }

      const cleaned = rawText
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();

      let parsedPlan: any = {};
      try {
        parsedPlan = JSON.parse(cleaned);
      } catch {
        const firstBrace = cleaned.indexOf("{");
        const lastBrace = cleaned.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
          parsedPlan = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        } else {
          throw new Error("A IA não retornou um JSON válido para o planejamento.");
        }
      }

      res.json({ plan: parsedPlan });
    } catch (error: any) {
      console.error("Plan Project Error:", error);
      const isOllama = req.body?.provider === "ollama";
      res.status(500).json({
        error: isOllama
          ? formatOllamaConnectionError(error, req.body?.ollamaUrl || "http://127.0.0.1:11434")
          : error.message || "Erro ao planejar o projeto",
      });
    }
  });

  // Reverse-Engineer Existing Project into Structured ProjectMap
  app.post("/api/reverse-blueprint", async (req, res) => {
    try {
      const {
        projectName,
        framework,
        packageManager,
        fileTree,
        keyFilesSummary,
        model,
        provider,
        ollamaUrl,
      } = req.body || {};

      const reverseInstruction = `Você é um Arquiteto de Software Sênior analisando um projeto EXISTENTE importado pelo usuário.
Sua missão é fazer engenharia reversa da estrutura e gerar um Mapa do Projeto (ProjectMap) em JSON válido.

Retorne EXCLUSIVAMENTE um objeto JSON válido (sem markdown, sem crases, sem texto fora do JSON) seguindo este formato:
{
  "projectName": "${typeof projectName === "string" && projectName.trim() ? projectName.trim() : "Projeto Importado"}",
  "description": "Resumo técnico claro de 1-2 frases do que o projeto faz com base nos arquivos analisados",
  "files": [
    { "name": "caminho/do/arquivo.tsx", "role": "Papel Arquitetural", "description": "O que este arquivo faz no projeto", "status": "criado" }
  ],
  "roadmap": [
    {
      "id": "phase-1",
      "title": "Fase 1: Base Existente Detectada",
      "summary": "Funcionalidades e estrutura já implementadas no código importado",
      "status": "completed",
      "steps": [
        { "id": "p1-s1", "title": "Etapa já concluída identificada no código", "status": "completed" }
      ]
    },
    {
      "id": "phase-2",
      "title": "Fase 2: Melhorias e Evolução Imediata",
      "summary": "Próximos passos práticos recomendados para este projeto",
      "status": "current",
      "steps": [
        { "id": "p2-s1", "title": "Melhoria concreta sugerida para o codebase", "status": "pending" }
      ]
    }
  ]
}

REGRAS OBRIGATÓRIAS:
1. Em "files": liste entre 6 e 15 arquivos principais reais presentes na árvore de arquivos enviada (use os caminhos exatos!).
2. Em "roadmap":
   - Fase 1 DEVE ter "status": "completed" e todas as suas steps com "status": "completed", descrevendo o que já está implementado de fato no código.
   - Fases 2 a 4 devem sugerir evoluções reais coerentes com o código analisado (Fase 2 com "status": "current", Fases 3-4 com "status": "pending", todas suas steps com "status": "pending").
3. Responda sempre em Português do Brasil.`;

      const userPrompt = `Projeto: ${projectName || "Desconhecido"}
Framework detectado: ${framework || "unknown"}
Gerenciador: ${packageManager || "npm"}

Árvore de arquivos:
${fileTree || "(vazia)"}

Principais arquivos analisados:
${keyFilesSummary || "(sem conteúdo)"}`;

      let rawText = "{}";

      if (provider === "ollama") {
        const targetBaseUrl = ollamaUrl || "http://127.0.0.1:11434";
        const targetModel = (model || "").trim() || "llama3";
        const ollamaRes = await fetchOllamaWithFallback(targetBaseUrl, "/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: "system", content: reverseInstruction },
              { role: "user", content: userPrompt },
            ],
            stream: false,
            format: "json",
            options: {
              num_ctx: 10240,
              num_predict: 3072,
              temperature: 0.2,
            },
          }),
        });

        if (!ollamaRes.ok) {
          const errText = await ollamaRes.text().catch(() => "");
          return res.status(ollamaRes.status).json({
            error: errText || `Ollama retornou erro ${ollamaRes.status}`,
          });
        }

        const data = await ollamaRes.json();
        rawText = data?.message?.content || "{}";
      } else {
        let modelName = model || "gemini-4-hydrogen";
        if (!modelName || modelName.includes("1.5") || modelName.includes("2.0") || modelName.includes("3.1-pro")) {
          modelName = "gemini-4-hydrogen";
        }
        const ai = getGeminiClient();
        const response = await ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          config: {
            systemInstruction: reverseInstruction,
            responseMimeType: "application/json",
          },
        });
        rawText = response.text || "{}";
      }

      const cleaned = rawText
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();

      let parsedPlan: any = {};
      try {
        parsedPlan = JSON.parse(cleaned);
      } catch {
        const firstBrace = cleaned.indexOf("{");
        const lastBrace = cleaned.lastIndexOf("}");
        if (firstBrace !== -1 && lastBrace > firstBrace) {
          parsedPlan = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
        } else {
          throw new Error("A IA não retornou um JSON válido para o Mapa do Projeto.");
        }
      }

      res.json({ plan: parsedPlan });
    } catch (error: any) {
      console.error("Reverse Blueprint Error:", error);
      const isOllama = req.body?.provider === "ollama";
      res.status(500).json({
        error: isOllama
          ? formatOllamaConnectionError(error, req.body?.ollamaUrl || "http://127.0.0.1:11434")
          : error.message || "Erro ao analisar projeto para o Mapa",
      });
    }
  });

  // Workspace Importer, Dependency Installer & Live Runner Endpoints
  app.get("/api/workspace/status", (_req, res) => {
    res.json(getWorkspaceState());
  });

  app.get("/api/workspace/files", (_req, res) => {
    const files = getActiveWorkspaceFiles();
    if (!files) {
      return res.status(404).json({ error: "Nenhum workspace ativo no momento." });
    }
    res.json({ ok: true, files });
  });

  app.get("/api/workspace/list", (_req, res) => {
    try {
      res.json({ workspaces: listManagedWorkspaces() });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao listar projetos salvos." });
    }
  });

  app.post("/api/workspace/open-managed", (req, res) => {
    try {
      const { workspaceId } = req.body || {};
      if (!workspaceId || typeof workspaceId !== "string") {
        return res.status(400).json({ error: "Informe o workspaceId do projeto." });
      }
      const result = openManagedWorkspace(workspaceId);
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Erro ao abrir projeto salvo." });
    }
  });

  app.post("/api/workspace/delete-managed", (req, res) => {
    try {
      const { workspaceId } = req.body || {};
      if (!workspaceId || typeof workspaceId !== "string") {
        return res.status(400).json({ error: "Informe o workspaceId para exclusão." });
      }
      const result = deleteManagedWorkspace(workspaceId);
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Erro ao excluir projeto do disco." });
    }
  });

  app.get("/api/workspace/events", (_req, res) => {
    addSseClient(res);
  });

  app.post("/api/workspace/import", (req, res) => {
    try {
      const { projectName, files, binaryAssets } = req.body || {};
      if (!files || typeof files !== "object" || Array.isArray(files)) {
        return res.status(400).json({ error: "Objeto de arquivos inválido para importação." });
      }
      const result = importUploadedWorkspace(
        typeof projectName === "string" && projectName.trim() ? projectName.trim() : "projeto-importado",
        files,
        binaryAssets && typeof binaryAssets === "object" && !Array.isArray(binaryAssets) ? binaryAssets : {}
      );
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao importar arquivos do projeto." });
    }
  });

  app.post("/api/workspace/open-local", (req, res) => {
    try {
      const { dirPath } = req.body || {};
      if (!dirPath || typeof dirPath !== "string" || !dirPath.trim()) {
        return res.status(400).json({ error: "Informe o caminho da pasta local do projeto." });
      }
      const result = openLocalWorkspace(dirPath);
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Erro ao abrir pasta local." });
    }
  });

  app.post("/api/workspace/package-manager", (req, res) => {
    try {
      const { packageManager } = req.body || {};
      const analysis = setWorkspacePackageManager(packageManager);
      res.json({ ok: true, analysis });
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Não foi possível alterar o gerenciador." });
    }
  });

  app.post("/api/workspace/install", async (req, res) => {
    try {
      const { packageManager, legacyPeerDeps } = req.body || {};
      const analysis = await runInstallDependencies({
        packageManager: typeof packageManager === "string" ? (packageManager as any) : undefined,
        legacyPeerDeps: Boolean(legacyPeerDeps),
      });
      res.json({ ok: true, analysis });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Falha ao instalar dependências." });
    }
  });

  app.post("/api/workspace/start", async (_req, res) => {
    try {
      const result = await startWorkspaceDevServer();
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Falha ao iniciar servidor do projeto." });
    }
  });

  app.post("/api/workspace/stop", (_req, res) => {
    stopActiveProcess();
    res.json({ ok: true });
  });

  app.post("/api/workspace/close", (_req, res) => {
    closeWorkspace();
    res.json({ ok: true });
  });

  app.post("/api/workspace/sync", (req, res) => {
    try {
      const { files } = req.body || {};
      if (files && typeof files === "object" && !Array.isArray(files)) {
        syncFilesToActiveWorkspace(files);
      }
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao sincronizar arquivos." });
    }
  });

  app.post("/api/workspace/delete-file", (req, res) => {
    try {
      const { filePath } = req.body || {};
      if (typeof filePath === "string" && filePath.trim()) {
        deleteFileInActiveWorkspace(filePath);
      }
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao excluir arquivo no disco." });
    }
  });

  app.post("/api/workspace/rename-file", (req, res) => {
    try {
      const { oldPath, newPath } = req.body || {};
      if (typeof oldPath === "string" && typeof newPath === "string") {
        renameFileInActiveWorkspace(oldPath, newPath);
      }
      res.json({ ok: true });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao renomear arquivo no disco." });
    }
  });

  // Capacitor Android Builder & Local Toolchain Endpoints
  app.get("/api/android/environment", (req, res) => {
    try {
      const projectName =
        typeof req.query.projectName === "string" ? req.query.projectName : undefined;
      res.json(getAndroidEnvironment(projectName));
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao inspecionar ambiente Android." });
    }
  });

  app.post("/api/android/prepare", async (req, res) => {
    try {
      const { appName, appId, webDir, adjustSafeArea, files } = req.body || {};
      const result = await prepareCapacitorAndroid({
        appName: typeof appName === "string" ? appName : "Meu App",
        appId: typeof appId === "string" ? appId : "com.ide.meuapp",
        webDir: typeof webDir === "string" ? webDir : undefined,
        adjustSafeArea: adjustSafeArea !== false,
        files: files && typeof files === "object" && !Array.isArray(files) ? files : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao preparar projeto Android." });
    }
  });

  app.post("/api/android/sync", async (_req, res) => {
    try {
      const result = await syncCapacitorAndroid();
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao sincronizar projeto com Android." });
    }
  });

  app.post("/api/android/build-apk", async (_req, res) => {
    try {
      const result = await buildAndroidApk();
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao compilar APK Debug." });
    }
  });

  app.get("/api/android/download-apk", (_req, res) => {
    try {
      const apkPath = getBuiltApkPathForWorkspace();
      if (!apkPath) {
        return res.status(404).json({ error: "APK ainda não foi compilado para este projeto." });
      }
      res.download(apkPath, "app-debug.apk");
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao baixar APK." });
    }
  });

  app.post("/api/android/install-device", async (_req, res) => {
    try {
      const result = await installApkOnDevice();
      res.json({ ok: true, ...result });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || "Erro ao instalar APK no celular via ADB." });
    }
  });

  app.post("/api/android/open-studio", (_req, res) => {
    try {
      const result = openAndroidInStudio();
      res.json(result);
    } catch (error: any) {
      res.status(400).json({ error: error?.message || "Não foi possível abrir o Android Studio." });
    }
  });

  // Vite middleware for development
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);

  restoreActiveWorkspace();

  const PORT = Number(process.env.PORT) || 3000;
  const httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  httpServer.on("upgrade", (req, socket, head) => {
    handleWorkspacePreviewUpgrade(req, socket, head, getActiveDevServerPort());
  });
}

startServer();
