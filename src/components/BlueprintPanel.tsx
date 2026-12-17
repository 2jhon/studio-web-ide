import { useEffect, useState } from "react";
import {
  Map as MapIcon,
  GitBranch,
  CheckCircle2,
  Clock,
  Play,
  FileCode,
  Sparkles,
  ArrowRight,
  ListTodo,
  FileCheck2,
  AlertCircle,
  Palette,
  ChevronDown,
  ChevronRight,
  Wand2,
  Loader2,
  Circle,
} from "lucide-react";
import {
  DEFAULT_FALLBACK_LAYOUTS,
  LayoutPreset,
  ProjectMap,
  RoadmapPhase,
  enforceLayoutDiversity,
  normalizeLayoutPreset,
  upsertLayoutTokensInCSS,
} from "../types/blueprint";
import { LayoutThumbnail } from "./LayoutThumbnail";
import { WorkspaceAnalysis } from "../types/workspace";

interface BlueprintPanelProps {
  files: Record<string, string>;
  onUpdateFiles: (newFiles: Record<string, string>) => void;
  onSelectFile: (fileName: string) => void;
  onShowToast?: (message: string) => void;
  isGenerating?: boolean;
  onExecutePhase?: (phase: RoadmapPhase) => void;
  onAdaptLayoutWithAI?: (layout: LayoutPreset) => void;
  workspaceMeta?: WorkspaceAnalysis | null;
  onGenerateReverseBlueprint?: () => Promise<void>;
  isGeneratingBlueprint?: boolean;
}

const STRUCTURE_LABELS: Record<string, string> = {
  "sidebar-left": "Sidebar Lateral",
  "topbar-clean": "Topbar Editorial",
  "bento-grid": "Bento Grid",
  "split-workspace": "Split Master-Detail",
  "compact-ops": "Painel Compacto",
};

function parseProjectMapSafely(rawJson?: string): ProjectMap {
  try {
    if (rawJson) {
      const parsed = JSON.parse(rawJson);
      const layouts: LayoutPreset[] =
        Array.isArray(parsed?.layouts) && parsed.layouts.length > 0
          ? enforceLayoutDiversity(
              parsed.layouts.slice(0, 5).map((l: any, idx: number) => normalizeLayoutPreset(l, idx))
            )
          : [];

      return {
        projectName: parsed?.projectName || "Minha IDE Web",
        description:
          parsed?.description ||
          "Seu ambiente está pronto. Peça no chat para estruturar um projeto em fases.",
        createdAt: parsed?.createdAt || new Date().toISOString(),
        updatedAt: parsed?.updatedAt || new Date().toISOString(),
        selectedLayoutId: parsed?.selectedLayoutId,
        layouts,
        files: Array.isArray(parsed?.files) ? parsed.files : [],
        roadmap: Array.isArray(parsed?.roadmap) ? parsed.roadmap : [],
      };
    }
  } catch (e) {
    console.error("Erro ao ler project_map.json:", e);
  }

  return {
    projectName: "Minha IDE Web",
    description: "Seu ambiente está pronto. Peça no chat para estruturar um projeto em fases.",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    layouts: [],
    files: [],
    roadmap: [],
  };
}

export function BlueprintPanel({
  files,
  onUpdateFiles,
  onSelectFile,
  onShowToast,
  isGenerating = false,
  onExecutePhase,
  onAdaptLayoutWithAI,
  workspaceMeta = null,
  onGenerateReverseBlueprint,
  isGeneratingBlueprint = false,
}: BlueprintPanelProps) {
  const projectMap = parseProjectMapSafely(files["project_map.json"]);
  const availableLayouts =
    projectMap.layouts.length > 0 ? projectMap.layouts : DEFAULT_FALLBACK_LAYOUTS;

  const activeLayoutId =
    projectMap.selectedLayoutId ||
    availableLayouts.find((l) => l.recommended)?.id ||
    availableLayouts[0]?.id;

  const activeLayout =
    availableLayouts.find((l) => l.id === activeLayoutId) || availableLayouts[0];

  const currentActivePhase = projectMap.roadmap.find((p) => p.status === "current");

  const [expandedPhase, setExpandedPhase] = useState<string | null>(
    () => currentActivePhase?.id || projectMap.roadmap[0]?.id || null
  );

  useEffect(() => {
    if (projectMap.roadmap.length === 0) return;
    const stillExists = expandedPhase && projectMap.roadmap.some((p) => p.id === expandedPhase);
    if (!stillExists) {
      setExpandedPhase(currentActivePhase?.id || projectMap.roadmap[0]?.id || null);
    }
  }, [projectMap.roadmap, currentActivePhase?.id, expandedPhase]);

  const handleSelectLayout = (layout: LayoutPreset) => {
    const updatedMap: ProjectMap = {
      ...projectMap,
      layouts: availableLayouts,
      selectedLayoutId: layout.id,
      updatedAt: new Date().toISOString(),
    };

    const nextCss = upsertLayoutTokensInCSS(files["styles.css"] || "", layout);

    onUpdateFiles({
      ...files,
      "project_map.json": JSON.stringify(updatedMap, null, 2),
      "styles.css": nextCss,
    });

    onShowToast?.(`Paleta e tokens de "${layout.name}" aplicados!`);
  };

  const handleToggleStep = (phaseId: string, stepId: string) => {
    const updatedRoadmap: RoadmapPhase[] = projectMap.roadmap.map((phase) => {
      if (phase.id !== phaseId) return phase;

      const updatedSteps = phase.steps.map((step) =>
        step.id === stepId
          ? { ...step, status: (step.status === "completed" ? "pending" : "completed") as "completed" | "pending" }
          : step
      );

      const allDone = updatedSteps.length > 0 && updatedSteps.every((s) => s.status === "completed");
      let nextStatus: "completed" | "current" | "pending" = phase.status;
      if (allDone) {
        nextStatus = "completed";
      } else if (phase.status === "completed") {
        nextStatus = "current";
      }

      return {
        ...phase,
        status: nextStatus,
        steps: updatedSteps,
      };
    });

    // If no phase is marked "current", promote the first "pending" phase
    const hasCurrent = updatedRoadmap.some((p) => p.status === "current");
    if (!hasCurrent) {
      const firstPendingIdx = updatedRoadmap.findIndex((p) => p.status === "pending");
      if (firstPendingIdx !== -1) {
        updatedRoadmap[firstPendingIdx] = {
          ...updatedRoadmap[firstPendingIdx],
          status: "current",
        };
      }
    }

    const updatedMap: ProjectMap = {
      ...projectMap,
      roadmap: updatedRoadmap,
      updatedAt: new Date().toISOString(),
    };

    onUpdateFiles({
      ...files,
      "project_map.json": JSON.stringify(updatedMap, null, 2),
    });
  };

  if (projectMap.roadmap.length === 0) {
    const canReverseAnalyze =
      Boolean(onGenerateReverseBlueprint) &&
      (Boolean(workspaceMeta) || Boolean(files["package.json"]) || Object.keys(files).length > 5);

    return (
      <div className="flex-1 overflow-y-auto bg-[#111] text-neutral-200 p-6 flex flex-col justify-center items-center min-h-full">
        <div className="w-full max-w-xl space-y-5 text-center">
          <div className="inline-flex p-3.5 bg-blue-500/10 text-blue-400 rounded-2xl border border-blue-500/20">
            <MapIcon className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold text-neutral-100 tracking-tight">
            {canReverseAnalyze
              ? `Mapear "${workspaceMeta?.projectName || "Projeto Importado"}"`
              : "Mapa do Projeto Vazio"}
          </h1>
          <p className="text-sm text-neutral-400 leading-relaxed">
            {canReverseAnalyze
              ? `Este projeto possui ${Object.keys(files).length} arquivos e ainda não tem um project_map.json. A IA pode ler a arquitetura atual, catalogar os arquivos principais e montar um roadmap com o que já existe (Fase 1 concluída) e próximas evoluções.`
              : "Descreva o aplicativo que deseja construir no chat à esquerda. A IA criará o roadmap completo dividido em fases, gerará 5 opções de layout específicas para o seu projeto e salvará tudo aqui com checkboxes interativos."}
          </p>

          {canReverseAnalyze ? (
            <div className="pt-1 flex flex-col items-center gap-3">
              <button
                type="button"
                disabled={isGeneratingBlueprint || isGenerating}
                onClick={() => onGenerateReverseBlueprint?.()}
                className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer shadow-lg shadow-blue-500/15"
              >
                {isGeneratingBlueprint ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Analisando arquitetura com IA...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Analisar Código e Gerar Mapa Automático</span>
                  </>
                )}
              </button>
              <span className="text-[11px] text-neutral-500">
                Isso criará o arquivo <code className="text-neutral-300">project_map.json</code> com fases e checkboxes editáveis.
              </span>
            </div>
          ) : (
            <div className="bg-neutral-900/50 border border-neutral-800 rounded-xl p-4 text-left text-xs text-neutral-400 space-y-1.5">
              <p className="font-semibold text-neutral-200">Exemplo de pedido:</p>
              <p className="italic text-neutral-400">
                "Vamos criar um aplicativo de gerenciamento de negócios com clientes, vendas, estoque e financeiro."
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  const totalSteps = projectMap.roadmap.reduce((acc, p) => acc + p.steps.length, 0);
  const completedSteps = projectMap.roadmap.reduce(
    (acc, p) => acc + p.steps.filter((s) => s.status === "completed").length,
    0
  );
  const progressPct = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;
  const completedPhasesCount = projectMap.roadmap.filter((p) => p.status === "completed").length;

  return (
    <div className="flex-1 overflow-y-auto bg-[#111] text-neutral-200 p-6 space-y-6">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-neutral-800 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="p-1.5 bg-blue-500/10 text-blue-400 rounded-lg">
              <MapIcon className="w-5 h-5" />
            </span>
            <h1 className="text-xl font-bold text-neutral-100 tracking-tight">
              {projectMap.projectName}
            </h1>
          </div>
          <p className="text-sm text-neutral-400 max-w-3xl leading-relaxed">
            {projectMap.description}
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs bg-neutral-900/60 border border-neutral-800 p-3.5 rounded-xl shrink-0">
          <div className="min-w-[140px]">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-neutral-400 font-medium">Progresso</span>
              <span className="font-mono font-bold text-emerald-400">{progressPct}%</span>
            </div>
            <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <span className="text-[11px] text-neutral-500 block mt-1">
              {completedSteps}/{totalSteps} etapas • {completedPhasesCount}/{projectMap.roadmap.length} fases
            </span>
          </div>
          <div className="w-[1px] h-10 bg-neutral-800" />
          <div>
            <span className="text-neutral-500 block">Atualizado</span>
            <span className="font-mono text-neutral-300 block mt-0.5">
              {new Date(projectMap.updatedAt).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              })}
            </span>
          </div>
        </div>
      </div>

      {/* 5 TAILORED LAYOUTS SELECTOR (for static/AI-generated web projects) */}
      {(!workspaceMeta || workspaceMeta.framework === "static-html") && (
      <div className="bg-neutral-900/40 border border-neutral-800 p-5 rounded-2xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="p-1.5 bg-indigo-500/10 text-indigo-400 rounded-lg">
              <Palette className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-neutral-100">
                Layouts Gerados para este Projeto
              </h2>
              <p className="text-xs text-neutral-400">
                Clique para aplicar cores/tipografia instantaneamente, ou peça à IA para reestruturar o HTML.
              </p>
            </div>
          </div>

          {activeLayout && onAdaptLayoutWithAI && (
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onAdaptLayoutWithAI(activeLayout)}
              className="px-3 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-300 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer self-start sm:self-center"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              <span>Reestruturar Layout ({activeLayout.name}) com IA</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
          {availableLayouts.map((layout) => {
            const isActive = activeLayoutId === layout.id;
            return (
              <button
                key={layout.id}
                type="button"
                onClick={() => handleSelectLayout(layout)}
                className={`group flex flex-col justify-between text-left p-3.5 rounded-xl border transition-all duration-200 relative overflow-hidden cursor-pointer ${
                  isActive
                    ? "bg-neutral-800/80 border-blue-500 ring-1 ring-blue-500/30"
                    : "bg-neutral-900/50 border-neutral-800 hover:border-neutral-700 hover:bg-neutral-900/80"
                }`}
              >
                <div className="space-y-2.5 w-full">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400 border border-neutral-700/60">
                      {STRUCTURE_LABELS[layout.structure] || layout.structure}
                    </span>
                    {isActive && (
                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
                        Ativo
                      </span>
                    )}
                  </div>

                  <LayoutThumbnail
                    layout={layout}
                    projectName={projectMap.projectName}
                    projectDescription={projectMap.description}
                  />

                  <div>
                    <h3 className="text-xs font-bold text-neutral-100 group-hover:text-blue-400 transition-colors truncate">
                      {layout.name}
                    </h3>
                    <p className="text-[11px] text-neutral-400 leading-snug mt-0.5 line-clamp-2">
                      {layout.tagline}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between w-full mt-3 pt-2.5 border-t border-neutral-800/70 text-[10px]">
                  <span className="text-neutral-500 font-mono truncate max-w-[85px]">
                    {layout.font}
                  </span>
                  <div className="flex gap-1 shrink-0">
                    {[
                      layout.palette.bg,
                      layout.palette.surface,
                      layout.palette.primary,
                      layout.palette.accent,
                    ].map((c, idx) => (
                      <span
                        key={idx}
                        className="w-2.5 h-2.5 rounded-full border border-neutral-700"
                        style={{ backgroundColor: c }}
                        title={c}
                      />
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* MAIN GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN - INTERACTIVE ROADMAP */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-neutral-200 flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-neutral-400" />
              Roadmap por Fases e Checkboxes
            </h2>
            {currentActivePhase && (
              <span className="text-xs bg-blue-500/10 text-blue-400 px-2.5 py-1 rounded-full border border-blue-500/20 font-medium">
                Próxima: {currentActivePhase.title.split(":")[0]}
              </span>
            )}
          </div>

          <div className="space-y-3">
            {projectMap.roadmap.map((phase) => {
              const isCompleted = phase.status === "completed";
              const isCurrent = phase.status === "current";
              const isExpanded = expandedPhase === phase.id;
              const phaseDoneSteps = phase.steps.filter((s) => s.status === "completed").length;

              return (
                <div
                  key={phase.id}
                  className={`border rounded-xl transition-all duration-200 ${
                    isCompleted
                      ? "border-emerald-500/25 bg-emerald-950/10"
                      : isCurrent
                        ? "border-blue-500/40 bg-blue-950/10 ring-1 ring-blue-500/15"
                        : "border-neutral-800 bg-neutral-900/40"
                  }`}
                >
                  {/* Phase Summary Header */}
                  <div
                    onClick={() => setExpandedPhase(isExpanded ? null : phase.id)}
                    className="flex items-center justify-between p-4 cursor-pointer select-none hover:bg-neutral-800/20 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {isCompleted ? (
                        <div className="w-6 h-6 rounded-full bg-emerald-500/20 flex items-center justify-center border border-emerald-500/30 text-emerald-400 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                        </div>
                      ) : isCurrent ? (
                        <div className="w-6 h-6 rounded-full bg-blue-500/20 flex items-center justify-center border border-blue-500/30 text-blue-400 shrink-0">
                          <Clock className="w-3.5 h-3.5" />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-neutral-800 flex items-center justify-center border border-neutral-700 text-neutral-400 shrink-0">
                          <Circle className="w-3 h-3" />
                        </div>
                      )}

                      <div className="min-w-0">
                        <h3
                          className={`text-sm font-semibold tracking-wide truncate ${
                            isCompleted ? "text-emerald-200" : "text-neutral-100"
                          }`}
                        >
                          {phase.title}
                        </h3>
                        <p className="text-xs text-neutral-400 mt-0.5 truncate">
                          {phase.summary ||
                            `${phaseDoneSteps} de ${phase.steps.length} etapas concluídas`}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0 ml-2">
                      <span className="text-[11px] font-mono text-neutral-400">
                        {phaseDoneSteps}/{phase.steps.length}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full uppercase border ${
                          isCompleted
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                            : isCurrent
                              ? "bg-blue-500/15 text-blue-400 border-blue-500/30"
                              : "bg-neutral-800 text-neutral-400 border-neutral-700"
                        }`}
                      >
                        {isCompleted ? "Concluída" : isCurrent ? "Atual" : "Pendente"}
                      </span>
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4 text-neutral-500" />
                      ) : (
                        <ChevronRight className="w-4 h-4 text-neutral-500" />
                      )}
                    </div>
                  </div>

                  {/* Expanded Phase Steps Checklist */}
                  {isExpanded && (
                    <div className="px-4 pb-4 border-t border-neutral-800/70 pt-3.5 space-y-3.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-bold text-neutral-400 uppercase tracking-wider flex items-center gap-1.5">
                          <ListTodo className="w-3.5 h-3.5" />
                          Etapas (clique para marcar/desmarcar)
                        </h4>
                      </div>

                      <div className="space-y-2">
                        {phase.steps.map((step) => {
                          const checked = step.status === "completed";
                          return (
                            <label
                              key={step.id}
                              className={`flex items-start gap-2.5 text-[13px] p-2.5 rounded-lg border transition-colors cursor-pointer select-none ${
                                checked
                                  ? "bg-emerald-950/15 border-emerald-500/20 text-neutral-400"
                                  : "bg-neutral-900/50 border-neutral-800/70 text-neutral-200 hover:border-neutral-700"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleStep(phase.id, step.id)}
                                className="mt-0.5 h-4 w-4 rounded border-neutral-600 bg-neutral-800 accent-emerald-500 cursor-pointer"
                              />
                              <span className={checked ? "line-through text-neutral-500" : ""}>
                                {step.title}
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      {/* Execute Phase with AI */}
                      {onExecutePhase && (
                        <div className="pt-1">
                          <button
                            type="button"
                            disabled={isGenerating}
                            onClick={() => onExecutePhase(phase)}
                            className={`w-full py-2.5 px-4 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              isCurrent
                                ? "bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-500/10"
                                : isCompleted
                                  ? "bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700"
                                  : "bg-neutral-800/90 hover:bg-blue-600 text-neutral-200 hover:text-white border border-neutral-700"
                            }`}
                          >
                            {isGenerating ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>IA Implementando...</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>
                                  {isCompleted
                                    ? `Atualizar / Reimplementar ${phase.title.split(":")[0]} com IA`
                                    : `Implementar ${phase.title.split(":")[0]} com IA`}
                                </span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* RIGHT COLUMN - PROJECT FILE BLUEPRINT MAP */}
        <div className="lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-neutral-200 flex items-center gap-2">
              <FileCode className="w-4 h-4 text-neutral-400" />
              Mapa de Arquivos
            </h2>
            <span className="text-[11px] font-mono text-neutral-500">
              {projectMap.files.length} catalogados
            </span>
          </div>

          <div className="space-y-3">
            {projectMap.files.map((file) => {
              const fileExists = files[file.name] !== undefined;
              return (
                <div
                  key={file.name}
                  onClick={() => fileExists && onSelectFile(file.name)}
                  className={`p-3.5 rounded-xl border transition-all duration-200 text-left group ${
                    fileExists
                      ? "border-neutral-800 bg-neutral-900/40 hover:bg-neutral-800/40 hover:border-neutral-700 cursor-pointer"
                      : "border-neutral-900 bg-neutral-950/30 opacity-60"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 rounded-lg bg-neutral-800/80 group-hover:bg-neutral-700/60 transition-colors">
                        <FileCheck2
                          className={`w-4 h-4 ${fileExists ? "text-emerald-400" : "text-neutral-500"}`}
                        />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-neutral-200 group-hover:text-blue-400 transition-colors">
                          {file.name}
                        </h3>
                        <span className="text-[11px] font-medium text-neutral-500 bg-neutral-800/40 border border-neutral-800/80 px-2 py-0.5 rounded-full mt-1 inline-block">
                          {file.role}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        fileExists
                          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                          : "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                      }`}
                    >
                      {fileExists ? "Criado" : "Aguardando"}
                    </span>
                  </div>

                  {file.description && (
                    <p className="text-xs text-neutral-400 mt-2.5 leading-relaxed">
                      {file.description}
                    </p>
                  )}

                  {fileExists && (
                    <div className="text-[11px] text-blue-400 group-hover:underline mt-2 flex items-center gap-1 font-medium">
                      Abrir no Editor
                      <ArrowRight className="w-3 h-3 transform group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bg-neutral-900/40 border border-neutral-800/60 rounded-xl p-4 space-y-2">
            <h3 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-neutral-500" />
              Sobre o project_map.json
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Todas as fases, etapas, layouts e arquivos do projeto ficam salvos no{" "}
              <code className="text-neutral-300">project_map.json</code>. Você pode marcar
              checkboxes manualmente ou clicar em <strong>Implementar com IA</strong> para evoluir
              uma fase por vez sem perder o que já funciona.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
