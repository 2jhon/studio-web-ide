import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  Loader2,
  PanelRightClose,
  Radar,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useAI } from "../contexts/AIContext";
import {
  SCALABILITY_AGENT_PROMPT,
  SECURITY_AGENT_PROMPT,
  SUGGESTIONS_AGENT_PROMPT,
} from "../lib/agent-prompts";
import { buildSmartAIFileContext } from "../utils/aiContextBuilder";
import {
  AIAuditIssue,
  AuditTab,
  SeverityLevel,
  StaticAuditIssue,
  StaticAuditSummary,
} from "../utils/staticCodeAnalyzer";

interface IntelligencePanelProps {
  activeTab: AuditTab;
  onSelectTab: (tab: AuditTab) => void;
  files: Record<string, string>;
  currentFileName: string | null;
  staticAudit: StaticAuditSummary;
  aiResults: Record<AuditTab, AIAuditIssue[] | null>;
  onAiResultsChange: (tab: AuditTab, issues: AIAuditIssue[] | null) => void;
  onUpdateFile: (fileName: string, newCode: string) => void;
  onJumpToFile: (fileName: string) => void;
  onClose: () => void;
  onShowToast?: (message: string) => void;
}

type AnalysisScope = "project" | "file";

function normalizeSeverity(raw: unknown): SeverityLevel {
  const val = String(raw || "").toUpperCase();
  if (val.includes("CRÍT") || val.includes("CRIT")) return "CRÍTICO";
  if (val.includes("ALT")) return "ALTO";
  if (val.includes("MÉD") || val.includes("MED")) return "MÉDIO";
  return "BAIXO";
}

function severityBadgeClass(sev: SeverityLevel): string {
  switch (sev) {
    case "CRÍTICO":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    case "ALTO":
      return "bg-orange-500/20 text-orange-300 border-orange-500/40";
    case "MÉDIO":
      return "bg-amber-500/20 text-amber-300 border-amber-500/40";
    default:
      return "bg-sky-500/20 text-sky-300 border-sky-500/40";
  }
}

function resolveTargetFile(
  candidateFile: string | undefined,
  files: Record<string, string>,
  fallbackFile: string | null
): string | null {
  if (candidateFile && files[candidateFile] !== undefined) return candidateFile;
  if (candidateFile) {
    const clean = candidateFile.replace(/^\.?\//, "");
    if (files[clean] !== undefined) return clean;
    const byBase = Object.keys(files).filter(
      (p) => p.split("/").pop() === clean.split("/").pop()
    );
    if (byBase.length === 1) return byBase[0];
  }
  if (fallbackFile && files[fallbackFile] !== undefined) return fallbackFile;
  return null;
}

export function IntelligencePanel({
  activeTab,
  onSelectTab,
  files,
  currentFileName,
  staticAudit,
  aiResults,
  onAiResultsChange,
  onUpdateFile,
  onJumpToFile,
  onClose,
  onShowToast,
}: IntelligencePanelProps) {
  const {
    selectedModel,
    ollamaSettings,
    customSettings,
    ramSaverMode,
    autoUnloadPrevious,
  } = useAI();

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [scope, setScope] = useState<AnalysisScope>("project");
  const [lastScopeLabel, setLastScopeLabel] = useState<string>("");

  const tabs: Array<{
    id: AuditTab;
    label: string;
    shortLabel: string;
    icon: ReactNode;
    staticCount: number;
    aiCount: number | null;
  }> = [
    {
      id: "seguranca",
      label: "Segurança",
      shortLabel: "Segurança",
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
      staticCount: staticAudit.security.length,
      aiCount: aiResults.seguranca ? aiResults.seguranca.length : null,
    },
    {
      id: "escalabilidade",
      label: "Escalabilidade",
      shortLabel: "Escala",
      icon: <TrendingUp className="w-3.5 h-3.5" />,
      staticCount: staticAudit.scalability.length,
      aiCount: aiResults.escalabilidade ? aiResults.escalabilidade.length : null,
    },
    {
      id: "sugestoes",
      label: "Sugestões",
      shortLabel: "Sugestões",
      icon: <Sparkles className="w-3.5 h-3.5" />,
      staticCount: staticAudit.suggestions.length,
      aiCount: aiResults.sugestoes ? aiResults.sugestoes.length : null,
    },
  ];

  const staticIssuesForTab: StaticAuditIssue[] =
    activeTab === "seguranca"
      ? staticAudit.security
      : activeTab === "escalabilidade"
      ? staticAudit.scalability
      : staticAudit.suggestions;

  const aiIssuesForTab = aiResults[activeTab];

  const applyFixToFile = (
    targetFile: string | null,
    targetContent: string,
    newContent: string,
    onSuccess: () => void
  ) => {
    if (!targetFile || files[targetFile] === undefined) {
      onShowToast?.("Arquivo alvo não encontrado no projeto.");
      return;
    }
    if (!targetContent || !newContent) {
      onShowToast?.("Trecho de substituição indisponível para este alerta.");
      return;
    }

    const originalCode = files[targetFile];
    const normalizedCode = originalCode.replace(/\r\n/g, "\n");
    const normalizedTarget = targetContent.replace(/\r\n/g, "\n");

    let updatedCode = normalizedCode;
    let matchFound = false;

    if (normalizedCode.includes(normalizedTarget)) {
      updatedCode = normalizedCode.replace(normalizedTarget, newContent);
      matchFound = true;
    } else {
      const lines = normalizedTarget
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      if (lines.length > 0) {
        const regexStr = lines
          .map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
          .join("\\s*\\n\\s*");
        try {
          const regex = new RegExp(regexStr);
          if (regex.test(normalizedCode)) {
            updatedCode = normalizedCode.replace(regex, newContent);
            matchFound = true;
          }
        } catch {}
      }
    }

    if (matchFound) {
      onUpdateFile(targetFile, updatedCode);
      onSuccess();
    } else {
      onShowToast?.(
        `Trecho não encontrado em ${targetFile} (pode já ter sido editado).`
      );
    }
  };

  const handleAnalyze = async () => {
    let promptText = "";
    let usedLabel = "";

    if (scope === "file") {
      if (!currentFileName || files[currentFileName] === undefined) {
        onShowToast?.("Selecione um arquivo no Explorer/Código para analisar.");
        return;
      }
      const code = files[currentFileName];
      if (!code.trim()) {
        onShowToast?.("O arquivo selecionado está vazio.");
        return;
      }
      promptText = `Analise o arquivo ${currentFileName}:\n\n\`\`\`\n${code.slice(0, 22000)}\n\`\`\``;
      usedLabel = currentFileName;
    } else {
      const isOllama = selectedModel.provider === "ollama";
      const budget = isOllama ? (ramSaverMode ? 10000 : 18000) : 34000;
      const smart = buildSmartAIFileContext(files, {
        activeFile: currentFileName,
        maxChars: budget,
        excludeFiles: ["project_map.json", "README.md"],
      });
      if (smart.includedFiles.length === 0) {
        onShowToast?.("Nenhum arquivo de código disponível para auditar.");
        return;
      }
      promptText = `Analise os principais arquivos do projeto abaixo (${smart.includedFiles.length} de ${smart.totalFiles} arquivos).\nSempre informe no campo "file" o caminho exato do arquivo onde está cada problema.\n\nÁrvore:\n${smart.fileTreeText}\n\nArquivos:\n${smart.fileContextText}`;
      usedLabel = `${smart.includedFiles.length} arquivo(s) do projeto`;
    }

    setIsAnalyzing(true);

    try {
      let systemPrompt = SECURITY_AGENT_PROMPT;
      if (activeTab === "escalabilidade") systemPrompt = SCALABILITY_AGENT_PROMPT;
      else if (activeTab === "sugestoes") systemPrompt = SUGGESTIONS_AGENT_PROMPT;

      const isOllama = selectedModel.provider === "ollama";
      const isCustom = selectedModel.provider === "openai" || selectedModel.provider === "custom";

      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: systemPrompt,
          prompt: promptText,
          provider: selectedModel.provider,
          ollamaUrl: isOllama ? ollamaSettings.baseUrl : undefined,
          ramSaver: isOllama ? ramSaverMode : undefined,
          autoUnloadPrevious: isOllama ? autoUnloadPrevious : undefined,
          customUrl: isCustom ? customSettings.url : undefined,
          apiKey: isCustom ? customSettings.apiKey : undefined,
          model: isOllama
            ? ollamaSettings.modelName || "llama3"
            : isCustom
            ? customSettings.modelName || "gpt-4o"
            : selectedModel.id,
        }),
      });

      const json = await response.json();
      if (!response.ok) {
        throw new Error(json?.error || "Erro na requisição ao servidor");
      }

      const rawText = (json.text || "[]")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim();

      let parsedArray: any[] = [];
      try {
        const parsed = JSON.parse(rawText || "[]");
        parsedArray = Array.isArray(parsed) ? parsed : [];
      } catch {
        const first = rawText.indexOf("[");
        const last = rawText.lastIndexOf("]");
        if (first !== -1 && last > first) {
          const fallbackParsed = JSON.parse(rawText.slice(first, last + 1));
          if (Array.isArray(fallbackParsed)) parsedArray = fallbackParsed;
        }
      }

      const normalized: AIAuditIssue[] = parsedArray.map((item: any, idx: number) => {
        const resolvedFile =
          resolveTargetFile(
            item?.file || item?.arquivo,
            files,
            scope === "file" ? currentFileName : null
          ) ||
          item?.file ||
          currentFileName ||
          "projeto";

        return {
          id: `ai-${activeTab}-${Date.now()}-${idx}`,
          severity: normalizeSeverity(item?.nivelRisco || item?.severidade),
          title:
            item?.tipoSmell ||
            item?.titulo ||
            (activeTab === "seguranca"
              ? "Vulnerabilidade Detectada"
              : activeTab === "escalabilidade"
              ? "Gargalo de Desempenho"
              : "Melhoria de Arquitetura"),
          description:
            item?.descricaoErro ||
            item?.problema ||
            item?.descricao ||
            "Problema apontado pela auditoria de IA.",
          file: resolvedFile,
          originalCode: String(
            item?.linhaCodigoOriginal || item?.linhaCodigo || ""
          ),
          fixedCode: String(
            item?.codigoRefatoradoCompleto ||
              item?.sugestaoCodigoSeguro ||
              item?.codigoOtimizado ||
              item?.codigoRefatorado ||
              ""
          ),
        };
      });

      onAiResultsChange(activeTab, normalized);
      setLastScopeLabel(usedLabel);
      onShowToast?.(
        normalized.length === 0
          ? "Auditoria com IA concluída: nenhuma falha crítica encontrada."
          : `Auditoria com IA concluída: ${normalized.length} ponto(s) identificado(s).`
      );
    } catch (error: any) {
      console.error(error);
      if (
        error?.status === 429 ||
        error?.message?.includes("exceeded your current quota") ||
        error?.message?.includes("429") ||
        error?.message?.includes("RESOURCE_EXHAUSTED")
      ) {
        onShowToast?.("Cota da API Gemini excedida (429). Use o Ollama Local ou aguarde.");
      } else {
        onShowToast?.(error?.message || "Erro na análise com IA.");
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const activeModelLabel =
    selectedModel.provider === "ollama"
      ? `Ollama (${ollamaSettings.modelName || "llama3"})`
      : selectedModel.provider === "custom"
      ? customSettings.modelName || "Custom"
      : selectedModel.name;

  return (
    <aside className="w-[370px] max-w-full bg-[#131419] border-l border-[#272a34] flex flex-col h-full flex-shrink-0 overflow-hidden z-20">
      {/* Cabeçalho do painel */}
      <div className="px-3.5 py-2.5 border-b border-[#272a34] flex items-center justify-between gap-2 shrink-0 bg-[#161820]">
        <div className="flex items-center gap-2 min-w-0">
          <Radar className="w-4 h-4 text-emerald-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-xs font-bold text-neutral-200 tracking-wide uppercase truncate">
              Central de Qualidade
            </h2>
            <p className="text-[10px] text-neutral-500 truncate">
              Monitor local ao vivo + Auditoria IA
            </p>
          </div>
        </div>
        <button
          onClick={onClose}
          className="text-neutral-500 hover:text-neutral-200 transition-colors p-1 rounded hover:bg-[#252834] shrink-0 cursor-pointer"
          aria-label="Fechar Painel"
        >
          <PanelRightClose className="w-4 h-4" />
        </button>
      </div>

      {/* Navegação entre as 3 categorias sem perder resultados */}
      <div className="grid grid-cols-3 gap-1 p-1.5 bg-[#101116] border-b border-[#242732] shrink-0">
        {tabs.map((t) => {
          const total = t.staticCount + (t.aiCount ?? 0);
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTab(t.id)}
              className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                isActive
                  ? "bg-[#232634] text-white border border-[#353a4f]"
                  : "text-neutral-400 hover:text-neutral-200 hover:bg-[#191b24]"
              }`}
            >
              {t.icon}
              <span className="truncate">{t.shortLabel}</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                  total > 0
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-emerald-500/15 text-emerald-400"
                }`}
              >
                {total}
              </span>
            </button>
          );
        })}
      </div>

      {/* Barra de ação da auditoria IA */}
      <div className="px-3.5 py-2.5 border-b border-[#242732] bg-[#151720] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center bg-[#0f1015] border border-[#282b38] rounded-lg p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope("project")}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                scope === "project"
                  ? "bg-[#252938] text-white font-medium"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              Projeto inteiro
            </button>
            <button
              type="button"
              onClick={() => setScope("file")}
              className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                scope === "file"
                  ? "bg-[#252938] text-white font-medium"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              Arquivo atual
            </button>
          </div>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={handleAnalyze}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Analisando...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>{aiIssuesForTab ? "Reanalisar IA" : "Analisar com IA"}</span>
              </>
            )}
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px] text-neutral-500">
          <span className="truncate">
            Motor IA: <span className="text-neutral-300">{activeModelLabel}</span>
          </span>
          {scope === "file" && currentFileName && (
            <span className="truncate max-w-[140px] font-mono text-neutral-400">
              {currentFileName}
            </span>
          )}
        </div>
      </div>

      {/* Conteúdo rolável: Camada 1 (Monitor Contínuo) + Camada 2 (IA) */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-5">
        {/* CAMADA 1: Monitor Contínuo Local */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <h3 className="text-[11px] font-semibold text-neutral-300 uppercase tracking-wider">
                Monitor Contínuo (Tempo Real)
              </h3>
            </div>
            <span className="text-[10px] text-neutral-500 font-mono">
              {staticAudit.scannedFiles} arq • 0 MB IA
            </span>
          </div>

          {staticIssuesForTab.length === 0 ? (
            <div className="p-3 rounded-xl bg-[#161b18] border border-emerald-500/20 flex items-center gap-2.5 text-xs text-emerald-300/90">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Nenhum alerta estático detectado em tempo real nesta categoria.
              </span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {staticIssuesForTab.map((issue) => (
                <div
                  key={issue.id}
                  className="bg-[#181a22] border border-[#2a2e3c] rounded-xl p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-100 leading-snug">
                      {issue.title}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-bold shrink-0 ${severityBadgeClass(
                        issue.severity
                      )}`}
                    >
                      {issue.severity}
                    </span>
                  </div>

                  <p className="text-[11px] text-neutral-400 leading-relaxed">
                    {issue.description}
                  </p>

                  {issue.snippet && (
                    <code className="block bg-[#0f1015] border border-[#242733] rounded-lg px-2 py-1.5 text-[11px] text-amber-300/90 font-mono overflow-x-auto whitespace-pre-wrap break-all">
                      {issue.snippet}
                    </code>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onJumpToFile(issue.file)}
                      className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 truncate cursor-pointer"
                      title={`Abrir ${issue.file} na linha ${issue.line}`}
                    >
                      <FileCode2 className="w-3 h-3 shrink-0" />
                      <span className="truncate font-mono">
                        {issue.file}:{issue.line}
                      </span>
                    </button>

                    {issue.replacement && (
                      <button
                        type="button"
                        onClick={() =>
                          applyFixToFile(
                            issue.file,
                            issue.snippet,
                            issue.replacement!,
                            () => {
                              onShowToast?.(
                                `Correção rápida aplicada em ${issue.file}!`
                              );
                            }
                          )
                        }
                        className="px-2 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Wrench className="w-3 h-3" />
                        <span>Corrigir</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* CAMADA 2: Auditoria Profunda com IA */}
        <section className="space-y-2.5 pt-2 border-t border-[#232632]">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-semibold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-blue-400" />
              <span>Auditoria Profunda (IA)</span>
            </h3>
            {lastScopeLabel && aiIssuesForTab !== null && (
              <span className="text-[10px] text-neutral-500 truncate max-w-[140px]">
                {lastScopeLabel}
              </span>
            )}
          </div>

          {isAnalyzing ? (
            <div className="p-6 rounded-xl bg-[#161820] border border-[#282b38] flex flex-col items-center justify-center gap-2.5 text-center">
              <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
              <p className="text-xs text-neutral-300">
                Executando auditoria profunda com {activeModelLabel}...
              </p>
              <p className="text-[11px] text-neutral-500">
                Analisando contexto inteligente sem travar o editor.
              </p>
            </div>
          ) : aiIssuesForTab === null ? (
            <div className="p-4 rounded-xl bg-[#161820] border border-dashed border-[#2d3142] text-center space-y-2">
              <p className="text-xs text-neutral-300 font-medium">
                Análise de IA sob demanda
              </p>
              <p className="text-[11px] text-neutral-500 leading-relaxed">
                O monitor contínuo já verifica falhas óbvias sem gastar RAM/cota.
                Clique em <strong>Analisar com IA</strong> quando quiser uma
                revisão lógica e arquitetural profunda.
              </p>
            </div>
          ) : aiIssuesForTab.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#161b18] border border-emerald-500/25 flex flex-col items-center text-center gap-1.5">
              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              <span className="text-xs font-semibold text-emerald-300">
                Nenhum problema encontrado pela IA
              </span>
              <span className="text-[11px] text-emerald-400/70">
                Auditoria concluída sem apontamentos críticos nesta guia.
              </span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {aiIssuesForTab.map((issue) => (
                <div
                  key={issue.id}
                  className="bg-[#191a24] border border-blue-500/25 rounded-xl p-3 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="text-xs font-semibold text-neutral-100 truncate">
                        {issue.title}
                      </span>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-bold shrink-0 ${severityBadgeClass(
                        issue.severity
                      )}`}
                    >
                      {issue.severity}
                    </span>
                  </div>

                  <p className="text-[11px] text-neutral-300/90 leading-relaxed">
                    {issue.description}
                  </p>

                  {issue.originalCode && (
                    <div className="space-y-1">
                      <div className="text-[10px] text-rose-400 font-medium">
                        Trecho atual:
                      </div>
                      <code className="block bg-rose-950/30 border border-rose-500/20 rounded-lg px-2 py-1.5 text-[11px] text-rose-200 font-mono overflow-x-auto whitespace-pre-wrap break-all">
                        {issue.originalCode}
                      </code>
                    </div>
                  )}

                  {issue.fixedCode && (
                    <div className="space-y-1">
                      <div className="text-[10px] text-emerald-400 font-medium">
                        Sugestão de correção:
                      </div>
                      <code className="block bg-emerald-950/30 border border-emerald-500/20 rounded-lg px-2 py-1.5 text-[11px] text-emerald-200 font-mono overflow-x-auto whitespace-pre-wrap break-all">
                        {issue.fixedCode}
                      </code>
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onJumpToFile(issue.file)}
                      className="text-[11px] text-blue-400 hover:text-blue-300 flex items-center gap-1 truncate cursor-pointer"
                    >
                      <FileCode2 className="w-3 h-3 shrink-0" />
                      <span className="truncate font-mono">{issue.file}</span>
                    </button>

                    {issue.originalCode && issue.fixedCode && (
                      <button
                        type="button"
                        onClick={() =>
                          applyFixToFile(
                            resolveTargetFile(
                              issue.file,
                              files,
                              currentFileName
                            ),
                            issue.originalCode,
                            issue.fixedCode,
                            () => {
                              onShowToast?.(
                                `Correção aplicada em ${issue.file}!`
                              );
                              onAiResultsChange(
                                activeTab,
                                aiIssuesForTab.filter((i) => i.id !== issue.id)
                              );
                            }
                          )
                        }
                        className="px-2.5 py-1 rounded-md bg-blue-600/25 hover:bg-blue-600/40 border border-blue-500/40 text-blue-200 text-[11px] font-medium shrink-0 cursor-pointer"
                      >
                        Aplicar Correção
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
