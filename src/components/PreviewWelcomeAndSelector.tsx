import { useEffect, useState } from "react";
import { Sparkles, Layers, CheckCircle2, Palette, Pause, Play, ArrowRight, Loader2, LayoutGrid, FolderOpen } from "lucide-react";
import { LayoutPreset, ProjectMap } from "../types/blueprint";
import { LayoutThumbnail } from "./LayoutThumbnail";

interface EmptyPreviewCanvasProps {
  isPlanning?: boolean;
  onOpenProject?: () => void;
}

export function EmptyPreviewCanvas({ isPlanning = false, onOpenProject }: EmptyPreviewCanvasProps) {
  return (
    <div className="flex-1 h-full w-full bg-[#0b0c10] text-neutral-200 relative overflow-y-auto flex items-center justify-center p-6">
      {/* Subtle architectural dot grid background */}
      <div
        className="absolute inset-0 pointer-events-none opacity-25"
        style={{
          backgroundImage: "radial-gradient(rgba(148, 163, 184, 0.25) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
      />

      <div className="relative z-10 max-w-2xl w-full text-center space-y-8">
        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-medium">
            {isPlanning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Estruturando fases e desenhando 5 layouts sob medida...</span>
              </>
            ) : (
              <>
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>Canvas Limpo — Aguardando Projeto</span>
              </>
            )}
          </div>

          <h1 className="text-2xl md:text-3xl font-bold text-neutral-100 tracking-tight">
            {isPlanning ? "Arquitetando seu Projeto" : "Pronto para Construir por Fases"}
          </h1>
          <p className="text-sm text-neutral-400 max-w-lg mx-auto leading-relaxed">
            {isPlanning
              ? "A IA está organizando todo o roadmap do seu projeto em fases com etapas verificáveis e criando 5 layouts específicos para o seu aplicativo."
              : "Descreva sua ideia no chat à esquerda. Em vez de gerar tudo de uma vez, a IDE estrutura o mapa completo, apresenta 5 layouts sob medida e constrói a Base Principal primeiro."}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-left">
          <div className="bg-[#12141c]/90 border border-neutral-800/80 rounded-xl p-4 space-y-2">
            <div className="w-8 h-8 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
              <Layers className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-bold text-neutral-200 uppercase tracking-wider">1. Planejamento</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              O projeto é dividido em fases lógicas e salvo no Mapa do Projeto com etapas em checkboxes.
            </p>
          </div>

          <div className="bg-[#12141c]/90 border border-neutral-800/80 rounded-xl p-4 space-y-2">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Palette className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-bold text-neutral-200 uppercase tracking-wider">2. 5 Layouts Sob Medida</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Escolha entre 5 arquiteturas visuais feitas para o seu nicho, ou deixe a IA selecionar e aplicar automaticamente.
            </p>
          </div>

          <div className="bg-[#12141c]/90 border border-neutral-800/80 rounded-xl p-4 space-y-2">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-bold text-neutral-200 uppercase tracking-wider">3. Base + Evolução</h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              A Fase 1 entrega a base principal navegável. Depois você avança fase por fase no seu ritmo.
            </p>
          </div>
        </div>

        {onOpenProject && !isPlanning && (
          <div className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={onOpenProject}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#151821] hover:bg-[#1c202c] border border-neutral-800 hover:border-blue-500/40 text-xs font-medium text-neutral-300 hover:text-white transition-all cursor-pointer"
            >
              <FolderOpen className="w-4 h-4 text-blue-400" />
              <span>Ou abrir um projeto já baixado do seu PC</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

interface InitialLayoutSelectorProps {
  projectMap: ProjectMap;
  onSelectLayout: (layout: LayoutPreset) => void;
  onCancel?: () => void;
}

const STRUCTURE_LABELS: Record<string, string> = {
  "sidebar-left": "Sidebar Lateral",
  "topbar-clean": "Topbar Editorial",
  "bento-grid": "Bento Grid",
  "split-workspace": "Split Master-Detail",
  "compact-ops": "Painel Compacto",
};

export function InitialLayoutSelector({ projectMap, onSelectLayout }: InitialLayoutSelectorProps) {
  const recommendedLayout =
    projectMap.layouts.find((l) => l.recommended) || projectMap.layouts[0];

  const [secondsLeft, setSecondsLeft] = useState(15);
  const [isPaused, setIsPaused] = useState(false);

  useEffect(() => {
    if (isPaused) return;
    if (secondsLeft <= 0) {
      if (recommendedLayout) {
        onSelectLayout(recommendedLayout);
      }
      return;
    }

    const timer = setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, isPaused, recommendedLayout, onSelectLayout]);

  return (
    <div className="flex-1 h-full w-full bg-[#0b0c10] text-neutral-200 overflow-y-auto p-6 md:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header */}
        <div className="bg-[#12141c] border border-neutral-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-400 uppercase tracking-wider">
              <LayoutGrid className="w-4 h-4" />
              <span>Escolha o Layout para a Base Principal</span>
            </div>
            <h1 className="text-xl font-bold text-neutral-100">{projectMap.projectName}</h1>
            <p className="text-xs text-neutral-400 max-w-2xl leading-relaxed">
              {projectMap.description} • <strong className="text-neutral-300">{projectMap.roadmap.length} fases planejadas</strong> salvas no Mapa do Projeto.
            </p>
          </div>

          {/* Auto-select bar */}
          <div className="bg-[#181b26] border border-neutral-800 rounded-xl p-3.5 flex flex-col gap-2.5 min-w-[280px] shrink-0">
            <div className="flex items-center justify-between text-xs">
              <span className="text-neutral-300 font-medium">
                {isPaused
                  ? "Seleção automática pausada"
                  : `Auto-aplicando recomendado em ${secondsLeft}s`}
              </span>
              <button
                type="button"
                onClick={() => setIsPaused((p) => !p)}
                className="flex items-center gap-1 px-2 py-1 rounded bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[11px] transition-colors cursor-pointer"
              >
                {isPaused ? (
                  <>
                    <Play className="w-3 h-3" /> Retomar
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3" /> Pausar
                  </>
                )}
              </button>
            </div>

            <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-500 transition-all duration-1000 ease-linear"
                style={{ width: `${(secondsLeft / 15) * 100}%` }}
              />
            </div>

            <button
              type="button"
              onClick={() => recommendedLayout && onSelectLayout(recommendedLayout)}
              className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Deixar IA Escolher ({recommendedLayout?.name})
            </button>
          </div>
        </div>

        {/* 5 Tailored Layout Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {projectMap.layouts.map((layout) => (
            <div
              key={layout.id}
              onClick={() => onSelectLayout(layout)}
              className={`group bg-[#12141c] border rounded-2xl p-4 flex flex-col justify-between gap-4 transition-all cursor-pointer hover:bg-[#171a24] ${
                layout.recommended
                  ? "border-blue-500/50 ring-1 ring-blue-500/20 hover:border-blue-400"
                  : "border-neutral-800 hover:border-neutral-600"
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-neutral-800/90 text-neutral-300 border border-neutral-700/70">
                    {STRUCTURE_LABELS[layout.structure] || layout.structure}
                  </span>
                  {layout.recommended && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30 flex items-center gap-1">
                      <Sparkles className="w-2.5 h-2.5" /> Recomendado
                    </span>
                  )}
                </div>

                <LayoutThumbnail
                  layout={layout}
                  projectName={projectMap.projectName}
                  projectDescription={projectMap.description}
                />

                <div>
                  <h3 className="text-sm font-bold text-neutral-100 group-hover:text-blue-400 transition-colors">
                    {layout.name}
                  </h3>
                  <p className="text-[11px] font-medium text-neutral-300 mt-0.5">
                    {layout.tagline}
                  </p>
                  <p className="text-xs text-neutral-400 mt-1.5 leading-relaxed line-clamp-2">
                    {layout.description}
                  </p>
                </div>
              </div>

              <div className="space-y-3 pt-2 border-t border-neutral-800/80">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-neutral-500 font-mono truncate max-w-[140px]">
                    {layout.font} • {layout.density}
                  </span>
                  <div className="flex items-center gap-1">
                    {[layout.palette.bg, layout.palette.surface, layout.palette.primary, layout.palette.accent].map(
                      (color, idx) => (
                        <span
                          key={idx}
                          className="w-3 h-3 rounded-full border border-neutral-700"
                          style={{ backgroundColor: color }}
                          title={color}
                        />
                      )
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectLayout(layout);
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-neutral-800 group-hover:bg-blue-600 text-neutral-200 group-hover:text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>Selecionar e Criar Base Principal</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
