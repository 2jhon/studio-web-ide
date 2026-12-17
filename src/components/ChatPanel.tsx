import React, { useState, useRef, useEffect } from "react";
import { Sparkles, Plus, Mic, Paperclip, ArrowUp, ArrowDown, ThumbsUp, ThumbsDown, Copy, RotateCcw, PanelLeftClose, ChevronDown, Settings, CheckCircle, Code2, MessageSquare, X, FileText, RefreshCw } from "lucide-react";
import Markdown from "react-markdown";
import { useAI, AVAILABLE_MODELS } from "../contexts/AIContext";
import {
  LayoutPreset,
  ProjectMap,
  RoadmapPhase,
  normalizeProjectMap,
  upsertLayoutTokensInCSS,
} from "../types/blueprint";
import { WorkspaceAnalysis } from "../types/workspace";
import { buildSmartAIFileContext } from "../utils/aiContextBuilder";
import { extractFilesFromAIResponse } from "../utils/aiFileParser";

export interface ChatMessage {
  id: string;
  role: "user" | "ai";
  content: string;
  updatedFilesList?: string[];
  isError?: boolean;
}

export type ChatExternalAction =
  | { type: "build-base"; prompt: string; layout: LayoutPreset }
  | { type: "execute-phase"; phase: RoadmapPhase }
  | { type: "adapt-layout"; layout: LayoutPreset };

interface ChatPanelProps {
  onClose?: () => void;
  onShowToast?: (message: string) => void;
  files: Record<string, string>;
  onUpdateFiles: (newFiles: Record<string, string>) => void;
  messages: ChatMessage[];
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  inputValue: string;
  setInputValue: React.Dispatch<React.SetStateAction<string>>;
  onPlanningStateChange?: (isPlanning: boolean) => void;
  onLayoutsProposed?: (map: ProjectMap, originalPrompt: string) => void;
  pendingAction?: ChatExternalAction | null;
  onConsumePendingAction?: () => void;
  onGeneratingChange?: (busy: boolean) => void;
  onNewProject?: () => void;
  onDeleteCurrentProject?: () => void;
  activeFile?: string | null;
  workspaceMeta?: WorkspaceAnalysis | null;
  onOpenMemoryMonitor?: () => void;
}

function makeMsgId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function safeParseMap(raw?: string): ProjectMap | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function buildChangeSummaryFallback(
  updatedFilesList: string[],
  actionLabel?: string,
  userPrompt?: string
): string {
  const filesText = updatedFilesList.map((f) => `\`${f}\``).join(", ");
  if (actionLabel) {
    return `**Resumo:** Concluí **${actionLabel}** atualizando ${filesText}. O Preview foi atualizado para você testar na hora.`;
  }
  const shortTopic = (userPrompt || "").trim().slice(0, 90);
  if (shortTopic) {
    return `**Resumo:** Apliquei o ajuste solicitado (*"${shortTopic}${userPrompt && userPrompt.trim().length > 90 ? "..." : ""}"*) em ${filesText}. Confira o resultado no Preview.`;
  }
  return `**Resumo:** Alterações aplicadas em ${filesText}. Confira o resultado atualizado no Preview.`;
}

export function ChatPanel({
  onClose,
  onShowToast,
  files,
  onUpdateFiles,
  messages,
  setMessages,
  inputValue,
  setInputValue,
  onPlanningStateChange,
  onLayoutsProposed,
  pendingAction,
  onConsumePendingAction,
  onGeneratingChange,
  onNewProject,
  onDeleteCurrentProject,
  activeFile = null,
  workspaceMeta = null,
  onOpenMemoryMonitor,
}: ChatPanelProps) {
  const {
    selectedModel,
    setSelectedModel,
    customSettings,
    setCustomSettings,
    ollamaSettings,
    setOllamaSettings,
    ramSaverMode,
    setRamSaverMode,
    generateStream,
    planProject,
  } = useAI();

  const [isGenerating, setIsGenerating] = useState(false);
  const [generationStep, setGenerationStep] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollContainerRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const modelSelectorRef = useRef<HTMLDivElement>(null);
  const filesRef = useRef<Record<string, string>>(files);
  const isGeneratingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<any>(null);

  filesRef.current = files;

  const setBusy = (busy: boolean) => {
    isGeneratingRef.current = busy;
    setIsGenerating(busy);
    onGeneratingChange?.(busy);
  };

  const [isModelSelectorOpen, setIsModelSelectorOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isNewProjectModalOpen, setIsNewProjectModalOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<"ollama" | "custom">("ollama");
  const [detectedOllamaModels, setDetectedOllamaModels] = useState<string[]>([]);
  const [isCheckingOllama, setIsCheckingOllama] = useState(false);
  const [ollamaCheckResult, setOllamaCheckResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [detectedCustomModels, setDetectedCustomModels] = useState<string[]>([]);
  const [isCheckingCustom, setIsCheckingCustom] = useState(false);
  const [customCheckResult, setCustomCheckResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [isEditMode, setIsEditMode] = useState<boolean>(true);
  const [attachedFiles, setAttachedFiles] = useState<{ name: string; content: string }[]>([]);
  const [isListening, setIsListening] = useState(false);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, "up" | "down">>({});

  useEffect(() => {
    if (!isModelSelectorOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (modelSelectorRef.current && !modelSelectorRef.current.contains(e.target as Node)) {
        setIsModelSelectorOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isModelSelectorOpen]);

  const checkOllamaConnection = async (baseUrlToTest?: string) => {
    const targetUrl = baseUrlToTest ?? ollamaSettings.baseUrl;
    setIsCheckingOllama(true);
    setOllamaCheckResult(null);
    try {
      const res = await fetch(`/api/ollama/models?baseUrl=${encodeURIComponent(targetUrl)}`);
      const data = await res.json();
      if (data.ok) {
        const list: string[] = data.models || [];
        setDetectedOllamaModels(list);
        if (list.length > 0) {
          setOllamaCheckResult({ ok: true, message: `Conectado! ${list.length} modelo(s) encontrado(s).` });
          if (!list.includes(ollamaSettings.modelName)) {
            setOllamaSettings(prev => ({ ...prev, modelName: list[0] }));
          }
        } else {
          setOllamaCheckResult({ ok: true, message: "Conectado ao Ollama, mas nenhum modelo foi encontrado. Rode 'ollama pull llama3' no terminal." });
        }
      } else {
        setDetectedOllamaModels([]);
        setOllamaCheckResult({ ok: false, message: data.error || "Não foi possível conectar ao Ollama." });
      }
    } catch (err: any) {
      setDetectedOllamaModels([]);
      setOllamaCheckResult({ ok: false, message: err?.message || "Erro ao verificar conexão com o Ollama." });
    } finally {
      setIsCheckingOllama(false);
    }
  };

  const checkCustomConnection = async () => {
    setIsCheckingCustom(true);
    setCustomCheckResult(null);
    try {
      const res = await fetch("/api/custom/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: customSettings.url,
          apiKey: customSettings.apiKey,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        const list: string[] = data.models || [];
        setDetectedCustomModels(list);
        setCustomCheckResult({
          ok: true,
          message:
            list.length > 0
              ? `Conectado! ${list.length} modelo(s) detectado(s).`
              : `Endpoint acessível (${data.endpointTested || "OK"}). Informe o nome do modelo abaixo.`,
        });
        if (list.length > 0 && !customSettings.modelName) {
          setCustomSettings((prev) => ({ ...prev, modelName: list[0] }));
        }
      } else {
        setDetectedCustomModels([]);
        setCustomCheckResult({
          ok: false,
          message: data.error || "Falha ao testar endpoint externo.",
        });
      }
    } catch (err: any) {
      setDetectedCustomModels([]);
      setCustomCheckResult({
        ok: false,
        message: err?.message || "Erro ao testar conexão externa.",
      });
    } finally {
      setIsCheckingCustom(false);
    }
  };

  const handleChatScroll = () => {
    const el = chatScrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNearBottom = distanceFromBottom <= 72;
    shouldAutoScrollRef.current = isNearBottom;
    setShowScrollToBottom(!isNearBottom);
  };

  const scrollToBottom = (force = false, behavior: ScrollBehavior = "auto") => {
    if (force) {
      shouldAutoScrollRef.current = true;
      setShowScrollToBottom(false);
    }
    if (!force && !shouldAutoScrollRef.current) return;
    const el = chatScrollContainerRef.current;
    if (el) {
      if (behavior === "smooth") {
        el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior });
    }
  };

  const handleAIError = (error: any) => {
    let errorMsg = "Erro de Conexão com a Inteligência Artificial: " + (error?.message || "Erro desconhecido");
    if (error?.message?.includes("Ollama Local")) {
      errorMsg = error.message;
      onShowToast?.("Erro ao conectar com o Ollama Local.");
    } else if (
      error?.status === 429 ||
      error?.message?.includes("exceeded your current quota") ||
      error?.status === "RESOURCE_EXHAUSTED" ||
      error?.message?.includes("429")
    ) {
      errorMsg =
        "Erro 429: Cota excedida na API do Gemini. Por favor, verifique seu limite de uso ou alterne para o Ollama Local.";
      onShowToast?.("Cota da API excedida (429).");
    } else {
      onShowToast?.("Erro ao comunicar com a IA.");
    }

    setMessages(prev => [
      ...prev,
      {
        id: makeMsgId("error"),
        role: "ai",
        content: errorMsg,
        isError: true,
      },
    ]);
  };

  const runCodeGeneration = async ({
    prompt,
    systemInstruction,
    userChatLabel,
    allowEdits = true,
    postProcessFiles,
    successToast,
  }: {
    prompt: string;
    systemInstruction: string;
    userChatLabel?: string;
    allowEdits?: boolean;
    postProcessFiles?: (mergedFiles: Record<string, string>) => Record<string, string>;
    successToast?: string;
  }) => {
    if (userChatLabel) {
      setMessages(prev => [
        ...prev,
        {
          id: makeMsgId("user"),
          role: "user",
          content: userChatLabel,
        },
      ]);
    }

    setBusy(true);
    setGenerationStep("Conectando ao modelo...");
    setTimeout(() => scrollToBottom(true, "smooth"), 50);

    const aiMessageId = makeMsgId("ai");
    setMessages(prev => [
      ...prev,
      {
        id: aiMessageId,
        role: "ai",
        content: "",
        updatedFilesList: [],
      },
    ]);

    try {
      const fullText = await generateStream(
        systemInstruction,
        prompt,
        (varyingText) => {
          const actionMatches = varyingText.match(/\[Ação: (.*?)\]/g);
          if (actionMatches && actionMatches.length > 0) {
            const lastAction = actionMatches[actionMatches.length - 1];
            const actionText = lastAction.replace("[Ação: ", "").replace("]", "");
            setGenerationStep(actionText);
          } else if (/<think>/i.test(varyingText) && !/<\/think>/i.test(varyingText)) {
            setGenerationStep("Raciocinando...");
          } else if (/```/.test(varyingText)) {
            setGenerationStep("Escrevendo código nos arquivos...");
          }

          setMessages(prev =>
            prev.map(msg => (msg.id === aiMessageId ? { ...msg, content: varyingText } : msg))
          );
          scrollToBottom(false, "auto");
        },
        (statusText) => {
          setGenerationStep(statusText);
        }
      );

      setGenerationStep("Aplicando arquivos...");

      const isExternalMultiFile = Boolean(workspaceMeta && workspaceMeta.framework !== "static-html");
      const extracted = extractFilesFromAIResponse(fullText, {
        existingFiles: filesRef.current,
        activeFile,
        isExternalMultiFile,
        allowUnclosedFinalBlock: true,
      });
      const filesToUpdate = extracted.files;

      if (allowEdits && Object.keys(filesToUpdate).length > 0) {
        let merged = { ...filesRef.current, ...filesToUpdate };
        if (postProcessFiles) {
          merged = postProcessFiles(merged);
        }
        filesRef.current = merged;
        onUpdateFiles(merged);

        const updatedFilesList = extracted.orderedPaths;
        const stillPlaceholderHtml =
          !isExternalMultiFile &&
          !filesToUpdate["index.html"] &&
          /Aguardando a geração da Base Principal|Canvas Limpo/i.test(merged["index.html"] || "");

        if (stillPlaceholderHtml) {
          onShowToast?.(
            `Atualizado ${updatedFilesList.join(", ")}, mas index.html não foi gerado. Clique em Regenerar ou use qwen3:14b.`
          );
        } else {
          onShowToast?.(successToast || `Atualizado ${updatedFilesList.length} arquivo(s).`);
        }

        setMessages(prev =>
          prev.map(msg => {
            if (msg.id !== aiMessageId) return msg;
            const hasWrittenSummary = extracted.cleanedMarkdown.trim().length >= 16;
            const nextContent = hasWrittenSummary
              ? msg.content
              : `${msg.content}\n\n${buildChangeSummaryFallback(updatedFilesList, userChatLabel, prompt)}`;
            return { ...msg, content: nextContent, updatedFilesList };
          })
        );
      } else if (!allowEdits && Object.keys(filesToUpdate).length > 0) {
        onShowToast?.("Modo Conversa ativo: alterações de arquivos foram desconsideradas.");
      } else if (allowEdits) {
        onShowToast?.(
          selectedModel.provider === "ollama"
            ? "O modelo local respondeu em texto sem arquivos válidos. Tente regenerar ou use qwen2.5-coder."
            : "Nenhum arquivo foi modificado."
        );
      } else {
        onShowToast?.("Concluído.");
      }
    } catch (error: any) {
      handleAIError(error);
    } finally {
      setBusy(false);
      setGenerationStep("");
      setTimeout(() => scrollToBottom(false, "auto"), 50);
    }
  };

  // Handle external triggers from App.tsx (Initial Layout Selection, Phase Execution, Layout Restructuring)
  useEffect(() => {
    if (!pendingAction) return;
    if (isGeneratingRef.current) return;

    const action = pendingAction;
    onConsumePendingAction?.();

    const currentFiles = filesRef.current;
    const currentMap = safeParseMap(currentFiles["project_map.json"]);

    if (action.type === "build-base") {
      const { prompt, layout } = action;
      const phase1 = currentMap?.roadmap?.[0];
      const roadmapOverview = currentMap?.roadmap
        ?.map((p, idx) => `${idx + 1}. ${p.title} (${p.steps.map(s => s.title).join("; ")})`)
        .join("\n") || "";

      const isOllama = selectedModel.provider === "ollama";
      const structureDesc =
        layout.structure === "sidebar-left"
          ? "Menu lateral fixo à esquerda com navegação entre módulos, cabeçalho superior e área principal."
          : layout.structure === "topbar-clean"
          ? "Barra de navegação superior limpa e horizontal, container central espaçoso e cards claros."
          : layout.structure === "bento-grid"
          ? "Dashboard em grade Bento assimétrica destacando métricas principais e blocos modulares."
          : layout.structure === "split-workspace"
          ? "Layout dividido mestre-detalhe em duas colunas (lista/navegação à esquerda + painel detalhado à direita)."
          : "Layout operacional compacto de alta densidade, bordas finas, barra superior enxuta e tabelas/indicadores objetivos.";

      const phase1StepsText = phase1?.steps?.length
        ? phase1.steps.map((s, idx) => `${idx + 1}. ${s.title}`).join("\n")
        : "1. Shell navegável fiel à estrutura escolhida\n2. Estado global persistido em localStorage com dados iniciais realistas\n3. Painel principal funcional com KPIs, interação real e tabela/lista dinâmica";

      const projectTitle = currentMap?.projectName || "Aplicativo Web";
      const projectDesc = currentMap?.description || prompt;

      const systemInstruction = isOllama
        ? `Você é um engenheiro frontend e UI designer sênior. Implemente a Fase 1 (Base Principal) do projeto "${projectTitle}" (${projectDesc}) usando index.html, styles.css e script.js (Tailwind CDN + Google Font '${layout.font}').
O Live Preview injeta styles.css e script.js automaticamente no index.html.

LAYOUT ESCOLHIDO (SIGA RIGOROSAMENTE):
- Nome: "${layout.name}" | Estrutura obrigatória: "${layout.structure}" (${structureDesc})
- Tema & Tokens CSS já configurados (USE var(--bg), var(--surface), var(--surface-alt), var(--text), var(--muted), var(--primary), var(--accent), var(--border), var(--radius)):
  --bg: ${layout.palette.bg}; --surface: ${layout.palette.surface}; --surface-alt: ${layout.palette.surfaceAlt};
  --text: ${layout.palette.text}; --muted: ${layout.palette.muted}; --primary: ${layout.palette.primary}; --accent: ${layout.palette.accent}; --border: ${layout.palette.border}; --radius: ${layout.borderRadius};

OBJETIVO DA FASE 1 (${phase1?.title || "Base Principal"}):
${phase1StepsText}

REGRAS DE QUALIDADE VISUAL E FUNCIONAL (OBRIGATÓRIO):
1. PROIBIDO entregar tela vazia ou apenas caixas de texto "Bem-vindo ao..." / "Aqui você verá...". A primeira tela JÁ deve abrir populada e interativa!
2. Em 'index.html': importe Tailwind CDN e Google Font '${layout.font}', monte a estrutura exata "${layout.structure}" com navegação SPA interna usando <button> ou href="#secao" (NUNCA use href="/rota" ou links para outros .html que recarreguem a página). Inclua na tela principal:
   - 3 a 4 cards de KPI com números reais formatados e variação;
   - Um painel/formulário interativo central funcional para a ação principal do app (sempre use e.preventDefault() em formulários);
   - Uma tabela ou lista dinâmica e um gráfico visual limpo (SVG ou Canvas) atualizados automaticamente via JavaScript.
3. Use style="background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius)" ou classes ligadas às variáveis CSS em 'styles.css' para respeitar fielmente as cores do layout escolhido (claro ou escuro).
4. Em 'script.js': crie dados iniciais realistas (seed data), salve e carregue do localStorage, faça os botões/abas/formulários funcionarem de verdade alternando as seções na mesma página e recalcule os KPIs na hora.
5. NÃO gere project_map.json e NÃO abrevie código com "// ... resto".
6. Retorne EXATAMENTE 3 blocos completos neste formato exato e, logo após o último bloco, escreva um resumo curto de 2 frases em português do que foi criado:

\`\`\`html filepath="index.html"
<!DOCTYPE html>
<html lang="pt-BR">
...
</html>
\`\`\`

\`\`\`css filepath="styles.css"
/* estilos usando var(--bg), var(--surface), var(--primary), var(--border) */
\`\`\`

\`\`\`javascript filepath="script.js"
// dados iniciais realistas, localStorage, navegação por abas/seções e ações interativas ligadas ao DOM
\`\`\``
        : `Você é um engenheiro de software sênior construindo um aplicativo web em etapas.
O ambiente de Live Preview injeta automaticamente 'styles.css' e 'script.js' no 'index.html', e suporta Tailwind CSS via CDN e Google Fonts.

MISSÃO AGORA: IMPLEMENTAR EXCLUSIVAMENTE A FASE 1 (BASE PRINCIPAL) DO PROJETO.
Não tente implementar todas as fases futuras agora. Entregue uma Base Principal sólida, bonita, navegável e funcional para a Fase 1, e deixe telas/abas preparadas com placeholders elegantes para as fases seguintes.

LAYOUT ESCOLHIDO PELO USUÁRIO (SIGA RIGOROSAMENTE):
- Nome: ${layout.name}
- Estrutura visual obrigatória: "${layout.structure}"
  (${structureDesc})
- Tipografia Google Font: '${layout.font}' (importe no <head> do index.html)
- Bordas (--radius): ${layout.borderRadius} | Densidade: ${layout.density}
- Paleta CSS Variables já definida em styles.css:
  --bg: ${layout.palette.bg};
  --surface: ${layout.palette.surface};
  --surface-alt: ${layout.palette.surfaceAlt};
  --text: ${layout.palette.text};
  --muted: ${layout.palette.muted};
  --primary: ${layout.palette.primary};
  --accent: ${layout.palette.accent};
  --border: ${layout.palette.border};

REGRAS TÉCNICAS:
1. Em 'index.html': crie a estrutura HTML completa usando Tailwind CDN + Google Font '${layout.font}', estruturada no padrão "${layout.structure}", com navegação SPA entre seções via <button> ou href="#secao" (NUNCA use links relativos tipo "/pagina" ou ".html" que disparem reload). Use as variáveis CSS (--bg, --surface, --surface-alt, --text, --muted, --primary, --accent, --border) para manter fidelidade total à paleta escolhida.
2. Em 'styles.css': preserve o bloco /* === LAYOUT_TOKENS_START === */ ... /* === LAYOUT_TOKENS_END === */ e adicione estilos auxiliares limpos usando var(--bg), var(--surface), var(--primary), etc.
3. Em 'script.js': implemente gerenciamento de estado com dados iniciais realistas (seed data) persistidos em localStorage, navegação funcional entre telas/abas sem recarregar a página (use e.preventDefault() em formulários), renderização completa da tela/módulo principal da Fase 1 (${phase1?.title || "Base Principal"}) e placeholders limpos indicando "Disponível nas próximas fases" para os módulos das Fases 2+.
4. Em 'project_map.json': mantenha "layouts" e "selectedLayoutId": "${layout.id}" intactos, atualize "files" e marque a Fase 1 (e todos os seus steps) como "completed", e a Fase 2 como "current".

FORMATO DE SAÍDA OBRIGATÓRIO:
Use linhas de progresso como [Ação: Criando index.html], forneça TODOS os arquivos completos nos blocos abaixo e finalize com um resumo curto de 2-3 linhas em português explicando o que foi implementado:
\`\`\`html filepath="index.html"
...
\`\`\`
\`\`\`css filepath="styles.css"
...
\`\`\`
\`\`\`javascript filepath="script.js"
...
\`\`\`
\`\`\`json filepath="project_map.json"
...
\`\`\`

Roadmap Planejado:
${roadmapOverview}

styles.css atual:
\`\`\`css
${currentFiles["styles.css"] || ""}
\`\`\`

project_map.json atual:
\`\`\`json
${currentFiles["project_map.json"] || "{}"}
\`\`\``;

      runCodeGeneration({
        prompt: `Implemente a Fase 1 (Base Principal) para o pedido: "${prompt}" utilizando o layout "${layout.name}" (${layout.structure}).`,
        systemInstruction,
        userChatLabel: `Construir Fase 1 (Base Principal) com o layout "${layout.name}"`,
        successToast: `Fase 1 (Base Principal) implementada com o layout "${layout.name}"!`,
        postProcessFiles: (merged) => {
          const baseMap = safeParseMap(merged["project_map.json"]) || currentMap;
          if (baseMap) {
            const normalized = normalizeProjectMap({
              ...baseMap,
              layouts: currentMap?.layouts?.length ? currentMap.layouts : baseMap.layouts,
              selectedLayoutId: layout.id,
            });
            if (normalized.roadmap.length > 0) {
              normalized.roadmap = normalized.roadmap.map((p, idx) => {
                if (idx === 0) {
                  return {
                    ...p,
                    status: "completed",
                    steps: p.steps.map(s => ({ ...s, status: "completed" })),
                  };
                }
                if (idx === 1 && p.status === "pending") {
                  return { ...p, status: "current" };
                }
                return p;
              });
            }
            merged["project_map.json"] = JSON.stringify(normalized, null, 2);
          }
          merged["styles.css"] = upsertLayoutTokensInCSS(merged["styles.css"] || "", layout);
          return merged;
        },
      });
    } else if (action.type === "execute-phase") {
      const { phase } = action;
      const activeLayout =
        currentMap?.layouts?.find(l => l.id === currentMap.selectedLayoutId) ||
        currentMap?.layouts?.find(l => l.recommended) ||
        currentMap?.layouts?.[0];

      const stepsText = phase.steps
        .map((s, i) => `${i + 1}. [${s.status === "completed" ? "x" : " "}] ${s.title}`)
        .join("\n");

      const isOllama = selectedModel.provider === "ollama";
      const budget = isOllama ? 12000 : 60000;
      const isHtmlStillPlaceholder = /Aguardando a geração da Base Principal|Canvas Limpo/i.test(
        currentFiles["index.html"] || ""
      );
      const excludeList: string[] = [];
      if (isOllama) excludeList.push("project_map.json");
      if (isHtmlStillPlaceholder) {
        excludeList.push("index.html", "README.md");
      }

      const smartCtx = buildSmartAIFileContext(currentFiles, {
        prompt: `${phase.title} ${stepsText}`,
        activeFile,
        maxChars: budget,
        excludeFiles: excludeList,
      });

      const isExternalMultiFile = Boolean(workspaceMeta && workspaceMeta.framework !== "static-html");
      const projectTitle = currentMap?.projectName || "Aplicativo Web";
      const projectDesc = currentMap?.description || "";

      const systemInstruction = isExternalMultiFile
        ? `Você é um engenheiro de software sênior evoluindo o projeto "${workspaceMeta?.projectName}" (${workspaceMeta?.framework}, gerenciador ${workspaceMeta?.packageManager}) de forma incremental por fases.

MISSÃO AGORA: IMPLEMENTAR EXCLUSIVAMENTE A FASE "${phase.title}"
Resumo: ${phase.summary || "Implementar todas as etapas pendentes desta fase."}
Etapas desta fase:
${stepsText}

REGRAS CRÍTICAS:
1. Preserve TODAS as funcionalidades, rotas, componentes e arquitetura já existentes no projeto.
2. Envie cada arquivo completo abrindo o bloco com o caminho relativo e fechando com \`\`\` em uma linha separada:
\`\`\`tsx filepath="caminho/relativo/do/arquivo.tsx"
// código completo aqui
\`\`\`
${isOllama ? "3. NÃO precisa reescrever project_map.json; a IDE atualiza o status automaticamente." : `3. Também atualize \`project_map.json\` marcando a fase "${phase.id}" e todas as suas etapas como "completed", e promovendo a próxima fase pendente para "current".`}

Árvore de arquivos do projeto (${smartCtx.totalFiles} arquivos):
${smartCtx.fileTreeText}

Principais arquivos no contexto (${smartCtx.includedFiles.length}/${smartCtx.totalFiles}):
${smartCtx.fileContextText}`
        : `Você é um engenheiro de software sênior construindo o aplicativo "${projectTitle}"${projectDesc ? ` (${projectDesc})` : ""}.

MISSÃO AGORA: IMPLEMENTAR EXCLUSIVAMENTE A FASE "${phase.title}"
Resumo: ${phase.summary || "Implementar todas as etapas pendentes desta fase."}
Etapas desta fase:
${stepsText}

REGRAS CRÍTICAS:
1. ${isHtmlStillPlaceholder ? `O projeto ainda NÃO tem interface construída! Crie do zero um 'index.html' rico, completo e funcional especificamente para "${projectTitle}". NUNCA escreva "Canvas Limpo" ou "Aguardando a geração da Base Principal".` : "Preserve TODAS as funcionalidades, dados em localStorage e navegação já implementadas nas fases anteriores."}
2. Mantenha o design visual e as variáveis CSS do layout ativo${activeLayout ? ` (${activeLayout.name} — estrutura "${activeLayout.structure}")` : ""}.
3. Em 'script.js', conecte todos os botões, inputs e renderizações com os IDs reais criados no 'index.html', use navegação interna (botões ou #hash sem links "/rota") e persista os dados em localStorage.
4. NÃO escreva títulos como "Arquivo: index.html", NÃO repita blocos duas vezes e NUNCA coloque crases de abertura e fechamento na mesma linha.
5. Retorne EXATAMENTE 3 blocos completos neste formato exato (fechando cada bloco com \`\`\` sozinho na última linha) e, após o último bloco, escreva um resumo curto de 2 frases em português explicando o que foi adicionado:

\`\`\`html filepath="index.html"
<!DOCTYPE html>
<html lang="pt-BR">
...
</html>
\`\`\`

\`\`\`css filepath="styles.css"
/* estilos */
\`\`\`

\`\`\`javascript filepath="script.js"
// lógica completa conectada ao DOM
\`\`\`
${isOllama ? "6. NÃO gere project_map.json." : `6. Também envie \`project_map.json\` atualizado marcando "${phase.id}" como "completed".`}

Arquivos relevantes do workspace (${smartCtx.includedFiles.length}/${smartCtx.totalFiles}):
${smartCtx.fileContextText}`;

      runCodeGeneration({
        prompt: `Implemente completamente a fase "${phase.title}" no aplicativo mantendo tudo que já funciona.`,
        systemInstruction,
        userChatLabel: `Implementar ${phase.title}`,
        successToast: `${phase.title.split(":")[0]} implementada e marcada no Mapa do Projeto!`,
        postProcessFiles: (merged) => {
          const updatedMap = safeParseMap(merged["project_map.json"]) || currentMap;
          if (updatedMap) {
            const normalized = normalizeProjectMap({
              ...updatedMap,
              layouts: currentMap?.layouts?.length ? currentMap.layouts : updatedMap.layouts,
              selectedLayoutId: currentMap?.selectedLayoutId || updatedMap.selectedLayoutId,
            });
            let foundTarget = false;
            normalized.roadmap = normalized.roadmap.map((p) => {
              if (p.id === phase.id) {
                foundTarget = true;
                return {
                  ...p,
                  status: "completed",
                  steps: p.steps.map(s => ({ ...s, status: "completed" })),
                };
              }
              return p;
            });
            if (foundTarget && !normalized.roadmap.some(p => p.status === "current")) {
              const idx = normalized.roadmap.findIndex(p => p.id === phase.id);
              if (idx !== -1 && idx + 1 < normalized.roadmap.length && normalized.roadmap[idx + 1].status === "pending") {
                normalized.roadmap[idx + 1].status = "current";
              }
            }
            merged["project_map.json"] = JSON.stringify(normalized, null, 2);
          }
          if (activeLayout) {
            merged["styles.css"] = upsertLayoutTokensInCSS(merged["styles.css"] || "", activeLayout);
          }
          return merged;
        },
      });
    } else if (action.type === "adapt-layout") {
      const { layout } = action;
      const isOllama = selectedModel.provider === "ollama";
      const budget = isOllama ? 12000 : 60000;
      const smartCtx = buildSmartAIFileContext(currentFiles, {
        prompt: `${layout.name} index.html styles.css App`,
        activeFile,
        maxChars: budget,
        excludeFiles: isOllama ? ["project_map.json"] : [],
      });

      const systemInstruction = `Você é um designer e engenheiro frontend sênior.
MISSÃO: Reestruturar o layout visual do aplicativo atual para o padrão "${layout.name}" (estrutura: "${layout.structure}"), mantendo 100% das funcionalidades, IDs/seletores usados pelo JavaScript e lógica do aplicativo intactos.

ESPECIFICAÇÃO DO NOVO LAYOUT:
- Estrutura: ${layout.structure}
- Fonte Google Fonts: '${layout.font}'
- Border radius (--radius): ${layout.borderRadius} | Densidade: ${layout.density}
- Use as variáveis CSS --bg, --surface, --surface-alt, --text, --muted, --primary, --accent, --border já configuradas em styles.css.

Forneça os arquivos atualizados completos usando \`filepath="index.html"\` e \`filepath="styles.css"\` (e \`filepath="script.js"\` apenas se precisar adaptar algum seletor DOM).

Arquivos relevantes:
${smartCtx.fileContextText}`;

      runCodeGeneration({
        prompt: `Reestruture a interface do aplicativo para o layout "${layout.name}" (${layout.structure}) sem perder nenhuma funcionalidade.`,
        systemInstruction,
        userChatLabel: `Reestruturar interface para o layout "${layout.name}"`,
        successToast: `Layout reestruturado para "${layout.name}"!`,
        postProcessFiles: (merged) => {
          merged["styles.css"] = upsertLayoutTokensInCSS(merged["styles.css"] || "", layout);
          const map = safeParseMap(merged["project_map.json"]) || currentMap;
          if (map) {
            map.selectedLayoutId = layout.id;
            map.updatedAt = new Date().toISOString();
            merged["project_map.json"] = JSON.stringify(map, null, 2);
          }
          return merged;
        },
      });
    }
  }, [pendingAction]);

  const submitPrompt = async (promptText: string, addUserMessage = true) => {
    if (!promptText.trim() || isGenerating) return;

    const attachmentsBlock =
      attachedFiles.length > 0
        ? `\n\nArquivos anexados pelo usuário:\n${attachedFiles
            .map((f) => `--- ${f.name} ---\n\`\`\`\n${f.content}\n\`\`\``)
            .join("\n\n")}`
        : "";

    const displayContent =
      attachedFiles.length > 0
        ? `${promptText.trim()}\n\nAnexos: ${attachedFiles.map((f) => f.name).join(", ")}`
        : promptText.trim();

    const fullPrompt = `${promptText.trim()}${attachmentsBlock}`;

    if (addUserMessage) {
      setMessages((prev) => [
        ...prev,
        {
          id: makeMsgId("user"),
          role: "user",
          content: displayContent,
        },
      ]);
      setInputValue("");
      setAttachedFiles([]);
      setTimeout(() => scrollToBottom(true, "smooth"), 50);
    }

    const currentFiles = filesRef.current;
    const currentMap = safeParseMap(currentFiles["project_map.json"]);
    const isExternalWorkspace = Boolean(workspaceMeta);
    const isNewProjectInit =
      !isExternalWorkspace &&
      isEditMode &&
      (!currentMap || !Array.isArray(currentMap.roadmap) || currentMap.roadmap.length === 0);

    // STEP 1 OF NEW PROJECT: Plan phases + generate 5 tailored layouts first
    if (isNewProjectInit) {
      setBusy(true);
      onPlanningStateChange?.(true);
      setGenerationStep("Estruturando fases e criando 5 layouts...");

      try {
        const plannedMap = await planProject(fullPrompt);

        const nextFiles = {
          ...filesRef.current,
          "project_map.json": JSON.stringify(plannedMap, null, 2),
        };
        filesRef.current = nextFiles;
        onUpdateFiles(nextFiles);

        onLayoutsProposed?.(plannedMap, fullPrompt);

        const phasesList = plannedMap.roadmap
          .map((p, idx) => `${idx + 1}. **${p.title}** (${p.steps.length} etapas)`)
          .join("\n");

        const layoutsList = plannedMap.layouts
          .map((l) => `- **${l.name}** (${l.structure})${l.recommended ? " — *Recomendado*" : ""}`)
          .join("\n");

        setMessages(prev => [
          ...prev,
          {
            id: makeMsgId("ai"),
            role: "ai",
            updatedFilesList: ["project_map.json"],
            content: `Estruturei o plano completo de **${plannedMap.projectName}** e salvei tudo no **Mapa do Projeto**!\n\n### Fases Planejadas\n${phasesList}\n\n### 5 Layouts Criados para Escolha\n${layoutsList}\n\nSelecione um dos **5 layouts no Preview** à direita (ou aguarde a seleção automática da IA) para construirmos imediatamente a **Fase 1 (Base Principal)**.`,
          },
        ]);
        onShowToast?.("Plano em fases e 5 layouts criados! Escolha um layout no Preview.");
      } catch (error: any) {
        handleAIError(error);
      } finally {
        setBusy(false);
        onPlanningStateChange?.(false);
        setGenerationStep("");
        setTimeout(() => scrollToBottom(false, "auto"), 50);
      }
      return;
    }

    // REGULAR EDIT OR CHAT ON EXISTING / IMPORTED PROJECT
    const isOllama = selectedModel.provider === "ollama";
    const isExternalMultiFile = Boolean(workspaceMeta && workspaceMeta.framework !== "static-html");
    const isHtmlStillPlaceholder =
      !isExternalMultiFile &&
      /Aguardando a geração da Base Principal|Canvas Limpo/i.test(currentFiles["index.html"] || "");
    const contextBudget = isOllama ? 12000 : 60000;

    const excludeFiles: string[] = [];
    if (isOllama && isEditMode && !/project_map|roadmap|fase/i.test(fullPrompt)) {
      excludeFiles.push("project_map.json");
    }
    if (isHtmlStillPlaceholder) {
      excludeFiles.push("index.html", "README.md");
    }

    const smartCtx = buildSmartAIFileContext(currentFiles, {
      prompt: fullPrompt,
      activeFile,
      maxChars: contextBudget,
      excludeFiles,
    });

    let systemInstruction = isExternalMultiFile
      ? `Você é um engenheiro de software sênior atuando dentro da IDE no projeto importado "${workspaceMeta?.projectName}".
Antes de gerar o código final, informe brevemente a ação:
[Ação: Analisando arquivos do projeto]
[Ação: Editando arquivo src/...]

INFORMAÇÕES DO PROJETO IMPORTADO:
- Framework / Stack: ${workspaceMeta?.framework}
- Gerenciador de Pacotes: ${workspaceMeta?.packageManager}
- Arquivo aberto no editor agora: ${activeFile || "nenhum"}
- Total de arquivos no workspace: ${smartCtx.totalFiles} (incluídos integralmente abaixo: ${smartCtx.includedFiles.length})

REGRAS DE EDIÇÃO:
1. Respeite integralmente o framework (${workspaceMeta?.framework}), TypeScript/JSX/ESM e a estrutura de pastas existente. NÃO transforme este projeto em HTML estático com script.js.
2. Para editar ou criar qualquer arquivo, forneça o código completo neste formato exato (sem repetir o nome do arquivo fora do bloco e sempre fechando com \`\`\` em uma nova linha):
\`\`\`tsx filepath="caminho/do/arquivo.tsx"
// código completo aqui
\`\`\`
3. Se você precisar de outro arquivo da árvore abaixo que não foi incluído integralmente, informe o usuário ou peça para ele abrir/anexar o arquivo.
4. Após fechar o último bloco de código, escreva um resumo curto de 2-3 linhas em português explicando o que foi alterado.

Árvore de arquivos do projeto:
${smartCtx.fileTreeText}

Arquivos selecionados no contexto inteligente:
${smartCtx.fileContextText}`
      : `Você é um engenheiro frontend sênior criando e editando aplicativos web completos na IDE.
Use linhas curtas de status apenas no início:
[Ação: Planejando interface]
[Ação: Escrevendo index.html, styles.css e script.js]

REGRAS OBRIGATÓRIAS:
1. O arquivo principal é 'index.html' (com Tailwind CSS CDN e interface completa). O preview injeta automaticamente 'styles.css' e 'script.js'.
2. ${isHtmlStillPlaceholder ? "O 'index.html' atual ainda é apenas um placeholder vazio; substitua-o completamente pela aplicação pedida pelo usuário (NUNCA copie textos como 'Canvas Limpo' ou 'Aguardando a geração da Base Principal')." : "Preserve as variáveis CSS do bloco /* === LAYOUT_TOKENS_START === */ em 'styles.css' e mantenha o que já funciona."}
3. Para navegação entre telas/abas dentro do aplicativo, use <button> ou href="#secao" com troca via JavaScript (NUNCA use links relativos tipo href="/outra-pagina" ou ".html" que causem reload do preview). Use e.preventDefault() em formulários.
4. NÃO escreva "Arquivo: ..." antes dos blocos, NÃO repita os arquivos duas vezes e NUNCA coloque crases de abertura e fechamento na mesma linha.
5. Responda com os blocos completos neste formato exato (fechando cada bloco com \`\`\` sozinho na última linha) e, após o último bloco, escreva um resumo curto de 2-3 linhas em português do que foi ajustado:

\`\`\`html filepath="index.html"
<!DOCTYPE html>
<html lang="pt-BR">
...
</html>
\`\`\`

\`\`\`css filepath="styles.css"
/* estilos */
\`\`\`

\`\`\`javascript filepath="script.js"
// lógica completa ligada aos elementos do HTML
\`\`\`

Árvore de arquivos (${smartCtx.totalFiles}):
${smartCtx.fileTreeText}

Conteúdo dos arquivos no contexto (${smartCtx.includedFiles.length}/${smartCtx.totalFiles}):
${smartCtx.fileContextText}`;

    if (!isEditMode) {
      systemInstruction += `\n\n[ATENÇÃO CRÍTICA: MODO APENAS CONVERSA ATIVO]
Você está operando no Modo Apenas Chat. O usuário quer tirar dúvidas, debater arquitetura ou pedir explicações. NÃO edite arquivos e NÃO use o atributo 'filepath="..."' nos blocos de código.`;
    }

    await runCodeGeneration({
      prompt: fullPrompt,
      systemInstruction,
      allowEdits: isEditMode,
    });
  };

  const handleSend = async () => {
    if (!inputValue.trim() && attachedFiles.length === 0) {
      onShowToast?.("O prompt está vazio.");
      return;
    }
    const text = inputValue.trim() || "Analise os arquivos anexados e me ajude com eles.";
    await submitPrompt(text, true);
  };

  const handleMic = () => {
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionCtor) {
      onShowToast?.("Reconhecimento de voz não suportado neste navegador.");
      return;
    }

    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "pt-BR";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => setIsListening(true);
      recognition.onend = () => setIsListening(false);
      recognition.onerror = () => {
        setIsListening(false);
        onShowToast?.("Não foi possível capturar áudio do microfone.");
      };
      recognition.onresult = (event: any) => {
        const transcript = event?.results?.[0]?.[0]?.transcript;
        if (transcript) {
          setInputValue((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
      onShowToast?.("Erro ao iniciar microfone.");
    }
  };

  const handleAttachment = () => {
    fileInputRef.current?.click();
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files || []);
    if (selected.length === 0) return;

    const loaded: { name: string; content: string }[] = [];
    for (const file of selected) {
      if (file.size > 250 * 1024) {
        onShowToast?.(`"${file.name}" excede 250KB e foi ignorado.`);
        continue;
      }
      try {
        const text = await file.text();
        loaded.push({ name: file.name, content: text });
      } catch {
        onShowToast?.(`Erro ao ler "${file.name}".`);
      }
    }

    if (loaded.length > 0) {
      setAttachedFiles((prev) => [...prev, ...loaded]);
      onShowToast?.(`${loaded.length} arquivo(s) anexado(s) ao contexto da mensagem.`);
    }
    e.target.value = "";
  };

  const handleCopyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onShowToast?.("Resposta copiada!");
    } catch {
      onShowToast?.("Não foi possível copiar para a área de transferência.");
    }
  };

  const handleRegenerate = async (aiIndex: number) => {
    if (isGenerating) return;
    let previousUserPrompt = "";
    for (let i = aiIndex - 1; i >= 0; i--) {
      if (messages[i]?.role === "user") {
        previousUserPrompt = messages[i].content;
        break;
      }
    }
    if (!previousUserPrompt) {
      onShowToast?.("Nenhuma solicitação anterior encontrada para regenerar.");
      return;
    }
    await submitPrompt(previousUserPrompt, false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="w-[85vw] max-w-[340px] md:w-full md:max-w-none border-r border-[#272a34] bg-[#18191e] flex flex-col h-full flex-shrink-0 z-20">
      <div className="h-12 flex items-center justify-between px-3 bg-[#14151a] border-b border-[#272a34] flex-shrink-0 relative z-30 gap-1.5">
        <div ref={modelSelectorRef} className="flex items-center gap-1.5 text-neutral-200 font-medium relative min-w-0">
          <Sparkles className="w-4 h-4 text-blue-400 shrink-0" />
          <button
            onClick={() => setIsModelSelectorOpen(!isModelSelectorOpen)}
            className="flex items-center gap-1 hover:text-neutral-300 transition-colors text-[13px] font-semibold cursor-pointer min-w-0"
            title="Selecionar modelo de IA"
          >
            <span className="truncate max-w-[138px]">
              {selectedModel.id === "ollama-local"
                ? `Ollama (${ollamaSettings.modelName || "llama3"})`
                : selectedModel.id === "custom" && customSettings.modelName
                ? `Custom (${customSettings.modelName})`
                : selectedModel.name}
            </span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => {
              setIsModelSelectorOpen(false);
              if (selectedModel.id === "custom") {
                setSettingsMode("custom");
                setIsSettingsModalOpen(true);
              } else {
                setSettingsMode("ollama");
                setIsSettingsModalOpen(true);
                checkOllamaConnection(ollamaSettings.baseUrl);
              }
            }}
            title="Detectar e configurar modelos (Ollama / Custom)"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[#252525] hover:bg-[#303030] border border-[#3a3a3a] text-blue-400 hover:text-blue-300 transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span className="hidden sm:inline">Detectar</span>
          </button>

          {isModelSelectorOpen && (
            <div className="absolute top-10 left-0 bg-[#1e1e1e] border border-[#333] shadow-2xl rounded-lg p-2 w-72 z-[200] flex flex-col gap-1">
              {AVAILABLE_MODELS.map((model) => (
                <div key={model.id} className="flex items-center justify-between gap-1">
                  <button
                    onClick={() => {
                      setSelectedModel(model);
                      setIsModelSelectorOpen(false);
                      if (model.id === "ollama-local") {
                        setSettingsMode("ollama");
                        setIsSettingsModalOpen(true);
                        checkOllamaConnection(ollamaSettings.baseUrl);
                      } else if (model.id === "custom") {
                        setSettingsMode("custom");
                        setIsSettingsModalOpen(true);
                      }
                    }}
                    className={`flex-1 text-left px-3 py-2 rounded-md text-[13px] truncate ${
                      selectedModel.id === model.id
                        ? "bg-[#2a2a2a] text-blue-400 font-medium"
                        : "text-neutral-300 hover:bg-[#2a2a2a] hover:text-neutral-200"
                    } transition-colors cursor-pointer`}
                  >
                    {model.id === "ollama-local"
                      ? `Ollama Local (${ollamaSettings.modelName || "llama3"})`
                      : model.name}
                  </button>
                  {(model.id === "custom" || model.id === "ollama-local") && (
                    <button
                      onClick={() => {
                        setSelectedModel(model);
                        if (model.id === "ollama-local") {
                          setSettingsMode("ollama");
                          checkOllamaConnection(ollamaSettings.baseUrl);
                        } else {
                          setSettingsMode("custom");
                        }
                        setIsSettingsModalOpen(true);
                        setIsModelSelectorOpen(false);
                      }}
                      className="p-1.5 px-2 text-neutral-400 hover:text-blue-400 hover:bg-[#2a2a2a] rounded-md transition-colors cursor-pointer shrink-0"
                      title={model.id === "ollama-local" ? "Detectar modelos Ollama" : "Configurar API Externa"}
                    >
                      <Settings className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
              <div className="border-t border-[#2d2d2d] mt-1 pt-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const ollamaModel = AVAILABLE_MODELS.find((m) => m.id === "ollama-local");
                    if (ollamaModel) setSelectedModel(ollamaModel);
                    setSettingsMode("ollama");
                    setIsSettingsModalOpen(true);
                    setIsModelSelectorOpen(false);
                    checkOllamaConnection(ollamaSettings.baseUrl);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-blue-600/15 hover:bg-blue-600/25 text-blue-300 border border-blue-500/25 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Detectar Modelos no Ollama
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (!workspaceMeta && messages.length <= 1 && !files["project_map.json"]?.includes("phase-1")) {
                onNewProject?.();
              } else {
                setIsNewProjectModalOpen(true);
              }
            }}
            disabled={isGenerating}
            title="Novo Projeto ou Excluir Atual"
            className="text-neutral-400 hover:text-neutral-200 p-1.5 rounded-md hover:bg-[#2a2a2a] transition-colors cursor-pointer disabled:opacity-40"
          >
            <Plus className="w-4 h-4" />
          </button>
          {onClose && (
            <button
              onClick={onClose}
              className="text-neutral-400 hover:text-neutral-200 p-1.5 rounded-md hover:bg-[#2a2a2a] transition-colors"
              aria-label="Recolher painel"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={chatScrollContainerRef}
        onScroll={handleChatScroll}
        className="flex-1 overflow-y-auto p-4 space-y-6 relative"
      >
        <div className="text-[11px] text-neutral-500 font-medium tracking-wide font-mono flex items-center justify-between gap-2">
          {workspaceMeta ? (
            <span className="text-blue-400/90 truncate" title={`Stack: ${workspaceMeta.framework} • Arquivo foco: ${activeFile || "nenhum"}`}>
              {workspaceMeta.projectName} ({workspaceMeta.framework})
            </span>
          ) : (
            <span />
          )}
          <span className="shrink-0">
            {Object.keys(files).length > 5
              ? `Contexto Inteligente (${Object.keys(files).length} arq.)`
              : "Local Workspace"}
          </span>
        </div>

        {isNewProjectModalOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[250] p-4">
            <div className="bg-[#1e1e1e] border border-[#333] rounded-xl p-5 w-full max-w-[420px] shadow-2xl space-y-4">
              <div className="space-y-1.5">
                <h3 className="text-sm font-semibold text-neutral-100">Iniciar Outro Projeto</h3>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Você pode guardar o projeto atual em <strong>Meus Projetos</strong> antes de abrir um novo espaço limpo, ou excluir o projeto atual definitivamente.
                </p>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewProjectModalOpen(false)}
                  className="px-3 py-1.5 text-xs text-neutral-400 hover:text-neutral-200 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                {onDeleteCurrentProject && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsNewProjectModalOpen(false);
                      onDeleteCurrentProject();
                    }}
                    className="px-3 py-1.5 text-xs bg-rose-600/20 hover:bg-rose-600/35 border border-rose-500/30 text-rose-200 font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    Excluir Atual
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsNewProjectModalOpen(false);
                    onNewProject?.();
                  }}
                  className="px-3.5 py-1.5 text-xs bg-blue-600 hover:bg-blue-500 text-white font-semibold rounded-lg transition-colors cursor-pointer"
                >
                  Salvar e Novo Projeto
                </button>
              </div>
            </div>
          </div>
        )}

        {isSettingsModalOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-[250] p-4">
            <div className="bg-[#1e1e1e] border border-[#333] rounded-xl p-5 w-full max-w-[440px] shadow-2xl flex flex-col gap-4">
              <div className="flex p-1 bg-[#141414] border border-[#2d2d2d] rounded-lg gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsMode("ollama");
                    checkOllamaConnection(ollamaSettings.baseUrl);
                  }}
                  className={`flex-1 py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    settingsMode === "ollama"
                      ? "bg-[#2a2a2a] text-blue-400"
                      : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  Ollama Local
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsMode("custom")}
                  className={`flex-1 py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    settingsMode === "custom"
                      ? "bg-[#2a2a2a] text-blue-400"
                      : "text-neutral-400 hover:text-neutral-200"
                  }`}
                >
                  API Externa (Custom)
                </button>
              </div>

              {settingsMode === "ollama" ? (
                <>
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-200">Configurar Ollama Local</h3>
                    <p className="text-xs text-neutral-400 mt-1">
                      Conectado via proxy local do servidor (sem bloqueio de CORS).
                    </p>
                  </div>

                  <div className="space-y-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-neutral-300">URL do Ollama</span>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          placeholder="http://localhost:11434"
                          className="flex-1 bg-[#141414] border border-[#333] rounded p-2 text-sm text-neutral-200 placeholder-[#555] focus:outline-none focus:border-blue-500"
                          value={ollamaSettings.baseUrl}
                          onChange={(e) =>
                            setOllamaSettings((prev) => ({ ...prev, baseUrl: e.target.value }))
                          }
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setOllamaSettings((prev) => ({
                              ...prev,
                              baseUrl: "http://localhost:11434",
                            }));
                            checkOllamaConnection("http://localhost:11434");
                          }}
                          className="px-2.5 py-1 bg-[#2a2a2a] hover:bg-[#333] text-neutral-300 text-xs rounded border border-[#444] transition-colors cursor-pointer"
                        >
                          Padrão
                        </button>
                      </div>
                    </label>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-neutral-300">Modelos Instalados</span>
                      <button
                        type="button"
                        onClick={() => checkOllamaConnection()}
                        disabled={isCheckingOllama}
                        className="px-2.5 py-1 bg-[#2a2a2a] hover:bg-[#333] text-blue-400 text-xs rounded border border-[#444] transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isCheckingOllama ? "Verificando..." : "Detectar Modelos"}
                      </button>
                    </div>

                    {ollamaCheckResult && (
                      <div
                        className={`text-xs p-2.5 rounded border ${
                          ollamaCheckResult.ok
                            ? "bg-emerald-950/30 border-emerald-800/50 text-emerald-300"
                            : "bg-rose-950/30 border-rose-800/50 text-rose-300"
                        }`}
                      >
                        {ollamaCheckResult.message}
                      </div>
                    )}

                    {detectedOllamaModels.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-1">
                        {detectedOllamaModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setOllamaSettings((prev) => ({ ...prev, modelName: m }))
                            }
                            className={`px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
                              ollamaSettings.modelName === m
                                ? "bg-blue-600/20 border-blue-500 text-blue-300 font-medium"
                                : "bg-[#141414] border-[#333] text-neutral-300 hover:border-[#555]"
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-neutral-300">Nome do Modelo</span>
                      <input
                        type="text"
                        placeholder="qwen3:14b, llama3, qwen2.5-coder..."
                        className="bg-[#141414] border border-[#333] rounded p-2 text-sm text-neutral-200 placeholder-[#555] focus:outline-none focus:border-blue-500"
                        value={ollamaSettings.modelName}
                        onChange={(e) =>
                          setOllamaSettings((prev) => ({ ...prev, modelName: e.target.value }))
                        }
                      />
                    </label>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#2a2a2a]">
                      <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ramSaverMode}
                          onChange={(e) => setRamSaverMode(e.target.checked)}
                          className="accent-blue-500"
                        />
                        <span>Modo Economia de RAM (4k ctx)</span>
                      </label>
                      {onOpenMemoryMonitor && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsSettingsModalOpen(false);
                            onOpenMemoryMonitor();
                          }}
                          className="px-2.5 py-1 rounded bg-[#252834] hover:bg-[#303444] border border-[#3a3f52] text-[11px] text-cyan-300 cursor-pointer"
                        >
                          Monitor de RAM
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2 mt-2">
                    <button
                      onClick={() => setIsSettingsModalOpen(false)}
                      className="px-4 py-2 text-sm text-neutral-400 hover:text-neutral-200 transition-colors cursor-pointer"
                    >
                      Fechar
                    </button>
                    <button
                      onClick={() => {
                        const ollamaModel = AVAILABLE_MODELS.find((m) => m.id === "ollama-local");
                        if (ollamaModel) setSelectedModel(ollamaModel);
                        setIsSettingsModalOpen(false);
                      }}
                      className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors font-medium cursor-pointer"
                    >
                      Usar este Modelo
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <h3 className="text-sm font-semibold text-neutral-200">Configurar Modelo Externo</h3>
                    <p className="text-xs text-neutral-400 mt-1">
                      Proxy OpenAI-compatible (OpenAI, OpenRouter, Groq, LM Studio, Ollama /v1).
                    </p>
                  </div>

                  {customSettings.url.includes("11434") && (
                    <div className="p-2.5 rounded border border-blue-500/30 bg-blue-950/25 text-xs text-blue-200 flex items-center justify-between gap-2">
                      <span>URL do Ollama detectada! Prefira a aba Ollama Local.</span>
                      <button
                        type="button"
                        onClick={() => {
                          const ollamaModel = AVAILABLE_MODELS.find((m) => m.id === "ollama-local");
                          if (ollamaModel) setSelectedModel(ollamaModel);
                          setSettingsMode("ollama");
                          checkOllamaConnection(ollamaSettings.baseUrl);
                        }}
                        className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white font-medium shrink-0 cursor-pointer"
                      >
                        Ir para Ollama
                      </button>
                    </div>
                  )}

                  <div className="space-y-3">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-neutral-300">URL da API</span>
                      <input
                        type="text"
                        placeholder="https://api.openai.com/v1/chat/completions"
                        className="bg-[#141414] border border-[#333] rounded p-2 text-sm text-neutral-200 placeholder-[#555] focus:outline-none focus:border-blue-500"
                        value={customSettings.url}
                        onChange={(e) =>
                          setCustomSettings({ ...customSettings, url: e.target.value })
                        }
                      />
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-neutral-300">Chave de API (opcional para local)</span>
                      <input
                        type="password"
                        placeholder="sk-..."
                        className="bg-[#141414] border border-[#333] rounded p-2 text-sm text-neutral-200 placeholder-[#555] focus:outline-none focus:border-blue-500"
                        value={customSettings.apiKey}
                        onChange={(e) =>
                          setCustomSettings({ ...customSettings, apiKey: e.target.value })
                        }
                      />
                    </label>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-neutral-300">Testar & Detectar Modelos</span>
                      <button
                        type="button"
                        onClick={checkCustomConnection}
                        disabled={isCheckingCustom}
                        className="px-2.5 py-1 bg-[#2a2a2a] hover:bg-[#333] text-blue-400 text-xs rounded border border-[#444] transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {isCheckingCustom ? "Testando..." : "Detectar Modelos"}
                      </button>
                    </div>

                    {customCheckResult && (
                      <div
                        className={`text-xs p-2.5 rounded border ${
                          customCheckResult.ok
                            ? "bg-emerald-950/30 border-emerald-800/50 text-emerald-300"
                            : "bg-rose-950/30 border-rose-800/50 text-rose-300"
                        }`}
                      >
                        {customCheckResult.message}
                      </div>
                    )}

                    {detectedCustomModels.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-1">
                        {detectedCustomModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() =>
                              setCustomSettings((prev) => ({ ...prev, modelName: m }))
                            }
                            className={`px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
                              customSettings.modelName === m
                                ? "bg-blue-600/20 border-blue-500 text-blue-300 font-medium"
                                : "bg-[#141414] border-[#333] text-neutral-300 hover:border-[#555]"
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    )}

                    <label className="flex flex-col gap-1">
                      <span className="text-xs font-medium text-neutral-300">Nome do Modelo</span>
                      <input
                        type="text"
                        placeholder="gpt-4o, deepseek-coder, qwen3:14b..."
                        className="bg-[#141414] border border-[#333] rounded p-2 text-sm text-neutral-200 placeholder-[#555] focus:outline-none focus:border-blue-500"
                        value={customSettings.modelName}
                        onChange={(e) =>
                          setCustomSettings({ ...customSettings, modelName: e.target.value })
                        }
                      />
                    </label>
                  </div>

                  <div className="flex justify-end gap-2 mt-2">
                    <button
                      onClick={() => setIsSettingsModalOpen(false)}
                      className="px-4 py-2 text-sm text-neutral-400 hover:text-neutral-200 transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      onClick={() => {
                        const customModel = AVAILABLE_MODELS.find((m) => m.id === "custom");
                        if (customModel) setSelectedModel(customModel);
                        setIsSettingsModalOpen(false);
                      }}
                      className="px-4 py-2 text-sm bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors font-medium cursor-pointer"
                    >
                      Salvar e Usar
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {messages.map((msg, index) =>
          msg.role === "user" ? (
            <div
              key={msg.id}
              className="bg-[#2d2d2d] rounded-2xl p-4 text-sm text-neutral-200 ml-4 self-end flex flex-col items-start shadow-sm"
            >
              <p className="whitespace-pre-wrap">{msg.content}</p>
            </div>
          ) : (
            <div key={msg.id} className="flex flex-col gap-2">
              {(() => {
                const isLastMsg = index === messages.length - 1;
                const isExternalMultiFile = Boolean(workspaceMeta && workspaceMeta.framework !== "static-html");
                const extractedMsg = extractFilesFromAIResponse(msg.content, {
                  existingFiles: files,
                  activeFile,
                  isExternalMultiFile,
                  allowUnclosedFinalBlock: !(isGenerating && isLastMsg),
                  hideUnclosedCodeBlocks: isEditMode,
                });

                const pendingFiles = extractedMsg.orderedPaths;
                const editedFiles =
                  msg.updatedFilesList && msg.updatedFilesList.length > 0
                    ? msg.updatedFilesList
                    : pendingFiles;

                const cleanContent = extractedMsg.cleanedMarkdown;

                return (
                  <>
                    {isGenerating && isLastMsg && (
                      <div className="flex items-center gap-2 text-[13px] text-neutral-300 font-medium mb-1">
                        <Sparkles className="w-4 h-4 animate-pulse text-blue-400" />
                        {generationStep || "Processando..."}
                      </div>
                    )}

                    {extractedMsg.thinkingText && (
                      <details className="mb-1 rounded-lg border border-[#2f2f2f] bg-[#171717] px-3 py-1.5 text-xs text-neutral-400">
                        <summary className="cursor-pointer select-none font-medium text-neutral-300">
                          {extractedMsg.isThinking && isGenerating && isLastMsg
                            ? "Raciocínio do modelo em andamento..."
                            : "Ver raciocínio do modelo"}
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-neutral-400 max-h-40 overflow-y-auto">
                          {extractedMsg.thinkingText}
                        </p>
                      </details>
                    )}

                    {editedFiles.length > 0 && (
                      <div className="flex flex-col gap-1.5 mb-2">
                        {editedFiles.map((file) => (
                          <div
                            key={file}
                            className="flex items-center justify-between px-3 py-2 bg-transparent border border-[#333] hover:border-[#444] transition-colors rounded-lg"
                          >
                            <span className="text-[13px] text-neutral-300 font-mono tracking-tight">
                              {file}
                            </span>
                            {isGenerating &&
                            isLastMsg &&
                            pendingFiles.includes(file) &&
                            !msg.updatedFilesList?.includes(file) ? (
                              <div className="w-3.5 h-3.5 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin" />
                            ) : (
                              <CheckCircle className="w-4 h-4 text-emerald-500" />
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {isGenerating &&
                      isLastMsg &&
                      extractedMsg.isStreamingCodeBlock &&
                      editedFiles.length === 0 && (
                        <div className="flex items-center justify-between px-3 py-2 border border-[#333] bg-[#171717] rounded-lg">
                          <span className="text-xs text-neutral-300 font-mono">
                            {extractedMsg.streamingLanguage
                              ? `Gerando código (${extractedMsg.streamingLanguage})...`
                              : "Gerando código para os arquivos..."}
                          </span>
                          <div className="w-3.5 h-3.5 border-2 border-blue-500/30 border-t-blue-400 rounded-full animate-spin" />
                        </div>
                      )}

                    {cleanContent && (
                      <div className="text-sm text-neutral-200 leading-relaxed overflow-hidden">
                        <Markdown
                          components={{
                            pre: ({ node, ...props }) => (
                              <div className="overflow-x-auto max-h-64 overflow-y-auto bg-[#141414] p-3 rounded-lg my-2 border border-[#2f2f2f] text-xs font-mono text-neutral-200">
                                <pre {...props} />
                              </div>
                            ),
                            code: ({ node, className, children, ...props }) => {
                              const isBlockCode =
                                Boolean(className?.includes("language-")) ||
                                String(children || "").includes("\n");
                              if (isBlockCode) {
                                return (
                                  <code
                                    className="font-mono text-xs text-neutral-200 whitespace-pre"
                                    {...props}
                                  >
                                    {children}
                                  </code>
                                );
                              }
                              return (
                                <code
                                  className="bg-[#252525] px-1.5 py-0.5 rounded text-neutral-200 border border-[#333] font-mono text-[12px]"
                                  {...props}
                                >
                                  {children}
                                </code>
                              );
                            },
                          }}
                        >
                          {cleanContent}
                        </Markdown>
                      </div>
                    )}
                  </>
                );
              })()}

              <div className="flex items-center justify-between text-neutral-500 mt-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="flex items-center gap-1 rounded bg-[#252525] px-2 py-1">
                    <Sparkles className="w-3 h-3 text-blue-400" /> AI Features
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setFeedbackMap((prev) => ({
                        ...prev,
                        [msg.id]: prev[msg.id] === "up" ? undefined : "up",
                      } as Record<string, "up" | "down">))
                    }
                    className={`p-0.5 transition-colors cursor-pointer ${
                      feedbackMap[msg.id] === "up"
                        ? "text-emerald-400"
                        : "hover:text-neutral-300"
                    }`}
                    title="Útil"
                  >
                    <ThumbsUp className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFeedbackMap((prev) => ({
                        ...prev,
                        [msg.id]: prev[msg.id] === "down" ? undefined : "down",
                      } as Record<string, "up" | "down">))
                    }
                    className={`p-0.5 transition-colors cursor-pointer ${
                      feedbackMap[msg.id] === "down"
                        ? "text-rose-400"
                        : "hover:text-neutral-300"
                    }`}
                    title="Não ajudou"
                  >
                    <ThumbsDown className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyMessage(
                        extractFilesFromAIResponse(msg.content, {
                          existingFiles: files,
                          activeFile,
                          isExternalMultiFile: Boolean(workspaceMeta && workspaceMeta.framework !== "static-html"),
                          allowUnclosedFinalBlock: true,
                        }).cleanedMarkdown || msg.content
                      )
                    }
                    className="p-0.5 hover:text-neutral-300 transition-colors cursor-pointer"
                    title="Copiar resposta"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  {index > 0 && (
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => handleRegenerate(index)}
                      className="p-0.5 hover:text-neutral-300 transition-colors cursor-pointer disabled:opacity-40"
                      title="Regenerar resposta"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )
        )}

        {isGenerating && messages[messages.length - 1]?.role !== "ai" && (
          <div className="flex items-center gap-2 text-[13px] text-neutral-300 font-medium">
            <Sparkles className="w-4 h-4 animate-pulse text-blue-400" />
            {generationStep || "Processando..."}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      <div className="relative p-4 bg-[#1e1e1e]">
        {showScrollToBottom && (
          <button
            type="button"
            onClick={() => scrollToBottom(true, "smooth")}
            className="absolute -top-9 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#2a2a2a] hover:bg-[#353535] border border-[#444] text-xs font-medium text-neutral-200 shadow-lg transition-colors cursor-pointer"
            title="Rolar para o final do chat"
          >
            <ArrowDown className="w-3.5 h-3.5 text-blue-400" />
            Ir para o final
          </button>
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".txt,.md,.json,.js,.jsx,.ts,.tsx,.html,.css,.scss,.py,.sql,.xml,.yaml,.yml"
          className="hidden"
          onChange={handleFileInputChange}
        />

        <div className="bg-[#2a2a2a] rounded-3xl border border-[#3d3d3d] p-1 flex flex-col focus-within:border-[#555] transition-colors">
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-2.5">
              {attachedFiles.map((file, idx) => (
                <div
                  key={`${file.name}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1e1e1e] border border-[#3d3d3d] text-[11px] text-neutral-300"
                >
                  <FileText className="w-3 h-3 text-blue-400" />
                  <span className="truncate max-w-[140px]">{file.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="text-neutral-500 hover:text-neutral-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            placeholder={
              isEditMode
                ? "Descreva seu projeto ou peça alterações..."
                : "Tire dúvidas teóricas ou converse sobre ideias (sem alterar arquivos)..."
            }
            className="w-full bg-transparent resize-none text-sm p-3 outline-none text-neutral-200 placeholder-[#777] min-h-[50px] overflow-hidden disabled:opacity-50"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={isGenerating}
          />
          <div className="flex justify-between items-center px-2 pb-1">
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={handleMic}
                  className={`p-2 rounded-full transition-colors cursor-pointer ${
                    isListening
                      ? "text-rose-400 bg-rose-500/15 animate-pulse"
                      : "text-neutral-400 hover:text-neutral-200 hover:bg-[#3a3a3a]"
                  }`}
                  title={isListening ? "Parar ditado por voz" : "Ditar por voz"}
                >
                  <Mic className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={handleAttachment}
                  className="p-2 text-neutral-400 hover:text-neutral-200 hover:bg-[#3a3a3a] rounded-full transition-colors cursor-pointer"
                  title="Anexar arquivo de texto/código"
                >
                  <Paperclip className="w-[18px] h-[18px]" />
                </button>
              </div>
              <div className="h-4 w-[1px] bg-neutral-700/60" />

              <button
                type="button"
                onClick={() => {
                  setIsEditMode(!isEditMode);
                  onShowToast?.(
                    !isEditMode
                      ? "Modo de edição ativo! A IA agora poderá criar e alterar arquivos do seu projeto."
                      : "Modo de conversa ativo! A IA responderá dúvidas sem mexer nos seus arquivos."
                  );
                }}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold select-none transition-all duration-300 border cursor-pointer ${
                  isEditMode
                    ? "bg-blue-500/10 text-blue-400 border-blue-500/20 hover:bg-blue-500/20"
                    : "bg-neutral-800 text-neutral-400 border-neutral-700 hover:bg-neutral-700 hover:text-neutral-300"
                }`}
                title={
                  isEditMode
                    ? "Modo Atual: Editar (Mudar para apenas Conversar)"
                    : "Modo Atual: Apenas Chat (Mudar para Editar Código)"
                }
              >
                {isEditMode ? (
                  <>
                    <Code2 className="w-3.5 h-3.5 text-blue-400" />
                    <span>Modo Programador</span>
                  </>
                ) : (
                  <>
                    <MessageSquare className="w-3.5 h-3.5 text-neutral-400" />
                    <span>Apenas Chat</span>
                  </>
                )}
              </button>
            </div>
            <button
              type="button"
              onClick={handleSend}
              disabled={isGenerating || (!inputValue.trim() && attachedFiles.length === 0)}
              className="p-2 bg-[#444] text-neutral-300 rounded-full hover:bg-[#555] transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
