import { useEffect, useState } from "react";
import {
  CheckCircle2,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import {
  ManagedWorkspaceSummary,
  WorkspaceAnalysis,
  WorkspaceRuntimeInfo,
} from "../types/workspace";
import { SavedSandboxProject } from "../utils/projectLibrary";

interface ProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  savedProjects: SavedSandboxProject[];
  currentSandboxId: string | null;
  workspaceInfo: WorkspaceRuntimeInfo;
  onStartNewProject: () => void;
  onDeleteCurrentAndReset: () => void;
  onOpenSandboxProject: (project: SavedSandboxProject) => void;
  onDeleteSandboxProject: (id: string) => void;
  onOpenManagedWorkspace: (analysis: WorkspaceAnalysis, files: Record<string, string>) => void;
  onDeleteManagedWorkspace: (workspaceId: string, wasActive: boolean) => void;
  onOpenImportModal: () => void;
  onShowToast: (msg: string) => void;
}

function formatDate(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function ProjectsModal({
  isOpen,
  onClose,
  savedProjects,
  currentSandboxId,
  workspaceInfo,
  onStartNewProject,
  onDeleteCurrentAndReset,
  onOpenSandboxProject,
  onDeleteSandboxProject,
  onOpenManagedWorkspace,
  onDeleteManagedWorkspace,
  onOpenImportModal,
  onShowToast,
}: ProjectsModalProps) {
  const [diskWorkspaces, setDiskWorkspaces] = useState<ManagedWorkspaceSummary[]>([]);
  const [isLoadingDisk, setIsLoadingDisk] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  const fetchDiskWorkspaces = async () => {
    setIsLoadingDisk(true);
    try {
      const res = await fetch("/api/workspace/list");
      if (res.ok) {
        const data = await res.json();
        setDiskWorkspaces(Array.isArray(data?.workspaces) ? data.workspaces : []);
      }
    } catch {
      // Ignore network errors
    } finally {
      setIsLoadingDisk(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setConfirmDeleteKey(null);
      fetchDiskWorkspaces();
    }
  }, [isOpen, workspaceInfo.workspace?.workspaceId]);

  if (!isOpen) return null;

  const activeWs = workspaceInfo.workspace;

  const handleOpenDisk = async (ws: ManagedWorkspaceSummary) => {
    setBusyId(`disk:${ws.workspaceId}`);
    try {
      const res = await fetch("/api/workspace/open-managed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.workspaceId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Erro ao abrir projeto.");
      onOpenManagedWorkspace(data.analysis, data.files);
      onClose();
      onShowToast(`Projeto "${data.analysis.projectName}" carregado!`);
    } catch (err: any) {
      onShowToast(err?.message || "Não foi possível abrir o projeto.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteDisk = async (ws: ManagedWorkspaceSummary) => {
    setBusyId(`disk:${ws.workspaceId}`);
    try {
      const res = await fetch("/api/workspace/delete-managed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: ws.workspaceId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Erro ao excluir projeto.");
      setDiskWorkspaces((prev) => prev.filter((item) => item.workspaceId !== ws.workspaceId));
      setConfirmDeleteKey(null);
      onDeleteManagedWorkspace(ws.workspaceId, Boolean(data.wasActive));
      onShowToast(`Projeto "${ws.projectName}" excluído do disco.`);
    } catch (err: any) {
      onShowToast(err?.message || "Erro ao excluir projeto.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl max-h-[88vh] bg-[#14161d] border border-[#2c303d] rounded-2xl shadow-2xl overflow-hidden flex flex-col text-neutral-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#252834] bg-[#101218] flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Meus Projetos</h2>
              <p className="text-[11px] text-neutral-400">
                Crie um novo projeto, alterne entre projetos salvos ou exclua projetos antigos
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-[#252834] text-neutral-400 hover:text-white cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Top Actions */}
        <div className="px-5 py-3 border-b border-[#222530] bg-[#171922] flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onStartNewProject();
              onClose();
            }}
            className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>Iniciar Novo Projeto</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenImportModal();
            }}
            className="px-3.5 py-2 rounded-xl bg-[#222531] hover:bg-[#2b2f3e] border border-[#323646] text-neutral-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FolderOpen className="w-4 h-4 text-blue-400" />
            <span>Abrir Pasta do PC</span>
          </button>

          {confirmDeleteKey === "current-reset" ? (
            <div className="ml-auto flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/30 px-2.5 py-1 rounded-xl">
              <span className="text-[11px] text-rose-200">Apagar projeto atual?</span>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteKey(null);
                  onDeleteCurrentAndReset();
                  onClose();
                }}
                className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                Sim, excluir
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteKey(null)}
                className="px-1.5 py-0.5 text-[11px] text-neutral-300 hover:text-white cursor-pointer"
              >
                Não
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteKey("current-reset")}
              className="ml-auto px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Excluir o projeto aberto atualmente e limpar o workspace"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Excluir Projeto Atual</span>
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Active local-path notice */}
          {activeWs && activeWs.mode === "local-path" && (
            <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                  <HardDrive className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Pasta Local Aberta: {activeWs.projectName}</span>
                </div>
                <p className="text-[11px] text-emerald-200/75 font-mono truncate mt-0.5">
                  {activeWs.rootPath}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onDeleteCurrentAndReset();
                  onClose();
                }}
                className="px-3 py-1.5 rounded-lg bg-[#1d2028] hover:bg-[#272b38] border border-[#323747] text-xs text-neutral-200 shrink-0 cursor-pointer"
              >
                Desconectar
              </button>
            </div>
          )}

          {/* Section 1: Sandbox Projects in Browser */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                Projetos Criados na IDE ({savedProjects.length})
              </h3>
            </div>

            {savedProjects.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#181b23] border border-[#252935] text-xs text-neutral-400">
                Nenhum projeto salvo ainda. Ao criar um app pelo chat e iniciar outro, seus projetos anteriores ficam guardados automaticamente aqui.
              </div>
            ) : (
              <div className="space-y-2">
                {savedProjects.map((proj) => {
                  const isActive = !activeWs && currentSandboxId === proj.id;
                  const delKey = `sb:${proj.id}`;
                  return (
                    <div
                      key={proj.id}
                      className={`p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                        isActive
                          ? "bg-blue-500/10 border-blue-500/35"
                          : "bg-[#181b24] border-[#262a36] hover:border-[#343a4b]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-neutral-100 truncate">
                            {proj.name}
                          </span>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 border border-blue-500/30">
                              <CheckCircle2 className="w-3 h-3" /> Ativo
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-400 truncate mt-0.5">
                          {proj.description}
                        </p>
                        <div className="text-[10px] text-neutral-500 mt-1 font-mono">
                          {Object.keys(proj.files).length} arquivo(s) • Atualizado {formatDate(proj.updatedAt)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenSandboxProject(proj);
                              onClose();
                            }}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                          >
                            Abrir
                          </button>
                        )}
                        {confirmDeleteKey === delKey ? (
                          <div className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/30 px-2 py-1 rounded-lg">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteKey(null);
                                onDeleteSandboxProject(proj.id);
                              }}
                              className="text-[11px] font-semibold text-rose-200 hover:text-white cursor-pointer"
                            >
                              Confirmar
                            </button>
                            <span className="text-neutral-500">/</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="text-[11px] text-neutral-300 hover:text-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(delKey)}
                            className="p-1.5 rounded-lg bg-[#222531] hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 transition-colors cursor-pointer"
                            title="Excluir projeto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Disk Managed Workspaces (.workspaces/) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                Workspaces no Disco (.workspaces) ({diskWorkspaces.length})
              </h3>
              <button
                type="button"
                onClick={fetchDiskWorkspaces}
                disabled={isLoadingDisk}
                className="text-[11px] text-neutral-400 hover:text-neutral-200 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingDisk ? "animate-spin" : ""}`} />
                <span>Atualizar</span>
              </button>
            </div>

            {isLoadingDisk && diskWorkspaces.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#181b23] border border-[#252935] text-xs text-neutral-400 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Carregando workspaces do disco...</span>
              </div>
            ) : diskWorkspaces.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#181b23] border border-[#252935] text-xs text-neutral-400">
                Nenhum projeto importado ou compilado para Android em <code className="text-neutral-300">.workspaces/</code>.
              </div>
            ) : (
              <div className="space-y-2">
                {diskWorkspaces.map((ws) => {
                  const delKey = `disk:${ws.workspaceId}`;
                  const isBusy = busyId === delKey;
                  return (
                    <div
                      key={ws.workspaceId}
                      className={`p-3.5 rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                        ws.isActive
                          ? "bg-emerald-500/10 border-emerald-500/35"
                          : "bg-[#181b24] border-[#262a36] hover:border-[#343a4b]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-semibold text-neutral-100 truncate">
                            {ws.projectName}
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#232734] text-neutral-300">
                            {ws.framework}
                          </span>
                          {ws.hasAndroidDir && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              <Smartphone className="w-2.5 h-2.5" /> Android
                            </span>
                          )}
                          {ws.isActive && (
                            <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              <CheckCircle2 className="w-3 h-3" /> Ativo
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-neutral-500 mt-1 font-mono truncate">
                          {ws.workspaceId} • {formatDate(ws.updatedAt)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!ws.isActive && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleOpenDisk(ws)}
                            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                          >
                            {isBusy ? "Abrindo..." : "Abrir"}
                          </button>
                        )}
                        {confirmDeleteKey === delKey ? (
                          <div className="flex items-center gap-1 bg-rose-500/15 border border-rose-500/30 px-2 py-1 rounded-lg">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteDisk(ws)}
                              className="text-[11px] font-semibold text-rose-200 hover:text-white cursor-pointer"
                            >
                              {isBusy ? "..." : "Confirmar"}
                            </button>
                            <span className="text-neutral-500">/</span>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="text-[11px] text-neutral-300 hover:text-white cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteKey(delKey)}
                            className="p-1.5 rounded-lg bg-[#222531] hover:bg-rose-500/20 text-neutral-400 hover:text-rose-300 transition-colors cursor-pointer"
                            title="Excluir pasta do disco (.workspaces)"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
