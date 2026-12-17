import React, { createContext, useContext, useState, useEffect } from "react";
import { ProjectMap, normalizeProjectMap } from "../types/blueprint";
import { buildSmartAIFileContext } from "../utils/aiContextBuilder";

export type ProviderType = "google" | "openai" | "custom" | "ollama";

export interface AIModel {
  id: string;
  name: string;
  type: "gratis" | "pago" | "custom";
  provider: ProviderType;
}

export const AVAILABLE_MODELS: AIModel[] = [
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", type: "gratis", provider: "google" },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", type: "pago", provider: "google" },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", type: "pago", provider: "google" },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite", type: "gratis", provider: "google" },
  { id: "ollama-local", name: "Ollama Local", type: "gratis", provider: "ollama" },
  { id: "gpt-4o", name: "GPT-4o (OpenAI)", type: "pago", provider: "openai" },
  { id: "custom", name: "Modelo Externo (Custom)", type: "custom", provider: "custom" }
];

export interface CustomSettings {
  url: string;
  apiKey: string;
  modelName: string;
}

export interface OllamaSettings {
  baseUrl: string;
  modelName: string;
}

interface AIContextProps {
  selectedModel: AIModel;
  setSelectedModel: (model: AIModel) => void;
  customSettings: CustomSettings;
  setCustomSettings: React.Dispatch<React.SetStateAction<CustomSettings>>;
  ollamaSettings: OllamaSettings;
  setOllamaSettings: React.Dispatch<React.SetStateAction<OllamaSettings>>;
  ramSaverMode: boolean;
  setRamSaverMode: React.Dispatch<React.SetStateAction<boolean>>;
  autoUnloadPrevious: boolean;
  setAutoUnloadPrevious: React.Dispatch<React.SetStateAction<boolean>>;
  generateStream: (
    systemInstruction: string,
    prompt: string,
    onVaryingText: (text: string) => void,
    onStatus?: (status: string) => void
  ) => Promise<string>;
  planProject: (prompt: string) => Promise<ProjectMap>;
  reverseEngineerProject: (params: {
    projectName: string;
    framework: string;
    packageManager: string;
    files: Record<string, string>;
  }) => Promise<ProjectMap>;
}

const AIContext = createContext<AIContextProps | undefined>(undefined);

async function consumeSSEStream(
  response: Response,
  onVaryingText: (text: string) => void,
  onStatus?: (status: string) => void
): Promise<string> {
  if (!response.body) {
    throw new Error("Resposta sem stream de dados.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let fullText = "";
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const dataStr = line.slice(6).trim();
      if (!dataStr || dataStr === "[DONE]") continue;

      let parsed: any = null;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        continue;
      }

      if (parsed?.error) {
        throw new Error(parsed.error);
      }
      if (parsed?.thinking && !fullText) {
        onStatus?.("Modelo raciocinando...");
      }
      if (parsed?.text) {
        fullText += parsed.text;
        onVaryingText(fullText);
      }
    }
  }

  if (buffer.startsWith("data: ")) {
    const dataStr = buffer.slice(6).trim();
    if (dataStr && dataStr !== "[DONE]") {
      let parsed: any = null;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        parsed = null;
      }
      if (parsed?.error) {
        throw new Error(parsed.error);
      }
      if (parsed?.text) {
        fullText += parsed.text;
        onVaryingText(fullText);
      }
    }
  }

  return fullText;
}

export function AIProvider({ children }: { children: React.ReactNode }) {
  const [selectedModel, setSelectedModel] = useState<AIModel>(() => {
    try {
      const saved = localStorage.getItem("ais_selectedModel");
      if (saved) {
        const parsed = JSON.parse(saved);
        const found = AVAILABLE_MODELS.find(m => m.id === parsed?.id);
        if (found) return found;
      }
    } catch (e) {}
    return AVAILABLE_MODELS[0];
  });

  const [customSettings, setCustomSettings] = useState<CustomSettings>(() => {
    try {
      const saved = localStorage.getItem("ais_customSettings");
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return { url: "", apiKey: "", modelName: "" };
  });

  const [ollamaSettings, setOllamaSettings] = useState<OllamaSettings>(() => {
    try {
      const saved = localStorage.getItem("ais_ollamaSettings");
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          baseUrl: parsed?.baseUrl || "http://localhost:11434",
          modelName: parsed?.modelName || "llama3"
        };
      }
    } catch (e) {}
    return { baseUrl: "http://localhost:11434", modelName: "llama3" };
  });

  const [ramSaverMode, setRamSaverMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ais_ramSaverMode") === "true";
    } catch {
      return false;
    }
  });

  const [autoUnloadPrevious, setAutoUnloadPrevious] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("ais_autoUnloadPrevious");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });

  useEffect(() => {
    localStorage.setItem("ais_selectedModel", JSON.stringify(selectedModel));
  }, [selectedModel]);

  useEffect(() => {
    localStorage.setItem("ais_customSettings", JSON.stringify(customSettings));
  }, [customSettings]);

  useEffect(() => {
    localStorage.setItem("ais_ollamaSettings", JSON.stringify(ollamaSettings));
  }, [ollamaSettings]);

  useEffect(() => {
    localStorage.setItem("ais_ramSaverMode", String(ramSaverMode));
  }, [ramSaverMode]);

  useEffect(() => {
    localStorage.setItem("ais_autoUnloadPrevious", String(autoUnloadPrevious));
  }, [autoUnloadPrevious]);

  const generateStream = async (
    systemInstruction: string,
    prompt: string,
    onVaryingText: (text: string) => void,
    onStatus?: (status: string) => void
  ): Promise<string> => {
    if (selectedModel.provider === "google") {
      try {
        const response = await fetch("/api/chat-stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction,
            prompt,
            model: selectedModel.id
          })
        });

        if (!response.ok || !response.body) {
          throw new Error("Erro ao conectar com o servidor de IA");
        }

        return await consumeSSEStream(response, onVaryingText, onStatus);
      } catch (err: any) {
        if (err?.message?.includes("429") || err?.message?.includes("RESOURCE_EXHAUSTED")) {
          throw new Error("Cota do Gemini excedida (429). Dica: Alterne para o Ollama Local no seletor de modelos para continuar programando offline e sem limites!");
        }
        throw err;
      }
    } else if (selectedModel.provider === "ollama") {
      const response = await fetch("/api/ollama/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: ollamaSettings.baseUrl || "http://localhost:11434",
          model: ollamaSettings.modelName || "llama3",
          systemInstruction,
          prompt,
          ramSaver: ramSaverMode,
          autoUnloadPrevious,
        })
      });

      if (!response.ok || !response.body) {
        throw new Error("Erro ao conectar ao proxy local do Ollama no servidor.");
      }

      return await consumeSSEStream(response, onVaryingText, onStatus);
    } else {
      const baseURL =
        selectedModel.provider === "custom"
          ? customSettings.url || "https://api.openai.com/v1/chat/completions"
          : "https://api.openai.com/v1/chat/completions";
      const key = customSettings.apiKey;
      const mName = customSettings.modelName || "gpt-4o";

      const response = await fetch("/api/custom/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: baseURL,
          apiKey: key,
          model: mName,
          systemInstruction,
          prompt,
        }),
      });

      if (!response.ok) {
        let errMessage = `API Externa retornou erro ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson?.error) errMessage = errJson.error;
        } catch {}
        throw new Error(errMessage);
      }

      return await consumeSSEStream(response, onVaryingText, onStatus);
    }
  };

  const planProject = async (prompt: string): Promise<ProjectMap> => {
    if (selectedModel.provider === "google" || selectedModel.provider === "ollama") {
      const isOllama = selectedModel.provider === "ollama";
      const response = await fetch("/api/plan-project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          provider: isOllama ? "ollama" : "google",
          ollamaUrl: isOllama ? ollamaSettings.baseUrl : undefined,
          model: isOllama ? (ollamaSettings.modelName || "llama3") : selectedModel.id
        })
      });

      const json = await response.json();
      if (!response.ok) {
        const msg = json?.error || "Erro ao estruturar plano do projeto.";
        if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
          throw new Error("Cota do Gemini excedida (429). Dica: Alterne para o Ollama Local no seletor de modelos para continuar programando offline e sem limites!");
        }
        throw new Error(msg);
      }

      return normalizeProjectMap(json.plan);
    }

    // Fallback for openai/custom providers
    const raw = await generateStream(
      `Retorne APENAS JSON válido com: { "projectName": "...", "description": "...", "layouts": [5 layouts com id, name, tagline, description, structure ("sidebar-left"|"topbar-clean"|"bento-grid"|"split-workspace"|"compact-ops"), font, borderRadius, density, recommended, palette:{bg,surface,surfaceAlt,text,muted,primary,accent,border}], "files": [...], "roadmap": [{ "id":"phase-1", "title":"...", "summary":"...", "status":"current", "steps":[{"id":"...","title":"...","status":"pending"}] }] }`,
      `Estruture o projeto em 4 a 5 fases (Fase 1 = Base Principal) e crie 5 layouts distintos para: ${prompt}`,
      () => {}
    );

    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
    try {
      return normalizeProjectMap(JSON.parse(cleaned));
    } catch {
      const first = cleaned.indexOf("{");
      const last = cleaned.lastIndexOf("}");
      if (first !== -1 && last > first) {
        return normalizeProjectMap(JSON.parse(cleaned.slice(first, last + 1)));
      }
      return normalizeProjectMap({ projectName: "Novo Projeto", description: prompt });
    }
  };

  const reverseEngineerProject = async ({
    projectName,
    framework,
    packageManager,
    files,
  }: {
    projectName: string;
    framework: string;
    packageManager: string;
    files: Record<string, string>;
  }): Promise<ProjectMap> => {
    const budget = selectedModel.provider === "ollama" ? 18000 : 38000;
    const { fileTreeText, fileContextText } = buildSmartAIFileContext(files, {
      maxChars: budget,
      excludeFiles: ["project_map.json"],
    });

    if (selectedModel.provider === "google" || selectedModel.provider === "ollama") {
      const isOllama = selectedModel.provider === "ollama";
      const response = await fetch("/api/reverse-blueprint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectName,
          framework,
          packageManager,
          fileTree: fileTreeText,
          keyFilesSummary: fileContextText,
          provider: isOllama ? "ollama" : "google",
          ollamaUrl: isOllama ? ollamaSettings.baseUrl : undefined,
          model: isOllama ? (ollamaSettings.modelName || "llama3") : selectedModel.id,
        }),
      });

      const json = await response.json();
      if (!response.ok) {
        const msg = json?.error || "Erro ao analisar projeto para o Mapa.";
        if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
          throw new Error("Cota do Gemini excedida (429). Dica: Alterne para o Ollama Local no seletor de modelos.");
        }
        throw new Error(msg);
      }

      return normalizeProjectMap(json.plan);
    }

    const raw = await generateStream(
      `Retorne APENAS JSON válido no formato ProjectMap: { "projectName": "...", "description": "...", "files": [{"name":"...","role":"...","description":"...","status":"criado"}], "roadmap": [{"id":"phase-1","title":"Fase 1: Base Existente Detectada","status":"completed","steps":[{"id":"p1-s1","title":"...","status":"completed"}]}, {"id":"phase-2","title":"Fase 2: Evoluções Recomendadas","status":"current","steps":[{"id":"p2-s1","title":"...","status":"pending"}]}] }`,
      `Analise este projeto existente (${projectName}, framework ${framework}) e gere o ProjectMap:\nÁrvore:\n${fileTreeText}\n\nArquivos:\n${fileContextText}`,
      () => {}
    );

    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```\s*$/i, "").trim();
    try {
      return normalizeProjectMap(JSON.parse(cleaned));
    } catch {
      const first = cleaned.indexOf("{");
      const last = cleaned.lastIndexOf("}");
      if (first !== -1 && last > first) {
        return normalizeProjectMap(JSON.parse(cleaned.slice(first, last + 1)));
      }
      return normalizeProjectMap({ projectName, description: `Projeto ${framework} importado.` });
    }
  };

  return (
    <AIContext.Provider value={{
      selectedModel,
      setSelectedModel,
      customSettings,
      setCustomSettings,
      ollamaSettings,
      setOllamaSettings,
      ramSaverMode,
      setRamSaverMode,
      autoUnloadPrevious,
      setAutoUnloadPrevious,
      generateStream,
      planProject,
      reverseEngineerProject
    }}>
      {children}
    </AIContext.Provider>
  );
}

export function useAI() {
  const context = useContext(AIContext);
  if (!context) throw new Error("useAI deve ser usado dentro de AIProvider");
  return context;
}
