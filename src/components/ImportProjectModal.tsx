import { useEffect, useRef, useState } from "react";
import {
  X,
  FolderOpen,
  HardDrive,
  Package,
  Play,
  Square,
  Download,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Code2,
  Eye,
  RefreshCw,
  FolderUp,
  PowerOff,
} from "lucide-react";
import { WorkspaceAnalysis, WorkspaceRuntimeInfo } from "../types/workspace";

interface ImportProjectModalProps {
  isOpen: boolean;
  onClose: () => void;
  workspaceInfo: WorkspaceRuntimeInfo;
  onWorkspaceLoaded: (analysis: WorkspaceAnalysis, files: Record<string, string>) => void;
  onWorkspaceUpdated: (partial: Partial<WorkspaceRuntimeInfo>) => void;
  onWorkspaceDisconnected?: () => void;
  onOpenCodeTab: () => void;
  onOpenPreviewTab: () => void;
  onOpenConsole: () => void;
  onShowToast: (msg: string) => void;
}

const IGNORED_SEGMENTS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".output",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
  ".turbo",
  ".svelte-kit",
]);

const COPY_ASSET_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".bmp",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".mp3",
  ".wav",
  ".ogg",
]);

const HARD_IGNORED_EXTENSIONS = new Set([
  ".mp4",
  ".webm",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".node",
  ".pyc",
]);

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

const FRAMEWORK_LABELS: Record<string, string> = {
  vite: "Vite",
  nextjs: "Next.js",
  cra: "Create React App",
  "node-express": "Node.js / Express",
  "static-html": "HTML Estático",
  python: "Python",
  unknown: "Projeto Genérico",
};

const MAX_UPLOAD_FILES = 1000;
const MAX_UPLOAD_FILE_BYTES = 512 * 1024;

export function ImportProjectModal({
  isOpen,
  onClose,
  workspaceInfo,
  onWorkspaceLoaded,
  onWorkspaceUpdated,
  onWorkspaceDisconnected,
  onOpenCodeTab,
  onOpenPreviewTab,
  onOpenConsole,
  onShowToast,
}: ImportProjectModalProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const pickerChangeFiredRef = useRef(false);
  const focusTimerRef = useRef<number | null>(null);
  const [localPath, setLocalPath] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ pct: number; detail: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showPickerMode, setShowPickerMode] = useState(false);
  const [legacyPeerDeps, setLegacyPeerDeps] = useState(false);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  if (!isOpen) return null;

  const activeWs = workspaceInfo.workspace;
  const showingDiagnostic = Boolean(activeWs && !showPickerMode);

  const handleTriggerFolderPicker = () => {
    if (isBusy) return;
    setErrorMsg(null);
    pickerChangeFiredRef.current = false;
    setIsBusy(true);
    setBusyLabel("Aguardando você escolher a pasta...");
    setUploadProgress({
      pct: 6,
      detail: "Se a pasta tiver node_modules, o navegador pode levar alguns segundos após selecionar.",
    });

    const onWindowFocus = () => {
      window.removeEventListener("focus", onWindowFocus);
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      focusTimerRef.current = window.setTimeout(() => {
        const hasFiles = Boolean(folderInputRef.current?.files && folderInputRef.current.files.length > 0);
        if (!pickerChangeFiredRef.current && !hasFiles) {
          setIsBusy(false);
          setBusyLabel("");
          setUploadProgress(null);
        }
      }, 800);
    };

    window.addEventListener("focus", onWindowFocus, { once: true });
    folderInputRef.current?.click();
  };

  const handleFolderSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    pickerChangeFiredRef.current = true;
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = null;
    }

    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) {
      setIsBusy(false);
      setBusyLabel("");
      setUploadProgress(null);
      return;
    }

    setErrorMsg(null);
    setIsBusy(true);
    const totalRaw = fileList.length;
    setBusyLabel(`Analisando ${totalRaw.toLocaleString()} item(ns) da pasta...`);
    setUploadProgress({ pct: 12, detail: "Filtrando node_modules e arquivos binários..." });

    try {
      const filesMap: Record<string, string> = {};
      const binaryAssetsMap: Record<string, string> = {};
      let detectedRootName = "projeto-importado";
      let count = 0;
      let assetCount = 0;

      const allFiles = Array.from(fileList);
      for (let idx = 0; idx < allFiles.length; idx++) {
        const file = allFiles[idx];
        if (idx % 40 === 0) {
          const pct = 12 + Math.round((idx / Math.max(1, totalRaw)) * 70);
          setUploadProgress({
            pct,
            detail: `Lendo ${idx.toLocaleString()} de ${totalRaw.toLocaleString()} itens (${count} arquivos de código válidos)...`,
          });
          await new Promise((r) => setTimeout(r, 0));
        }
        if (count >= MAX_UPLOAD_FILES) break;
        const relRaw = ((file as any).webkitRelativePath || file.name).replace(/\\/g, "/");
        const parts = relRaw.split("/").filter(Boolean);
        if (parts.length > 1) {
          detectedRootName = parts[0];
        }
        const relClean = parts.length > 1 ? parts.slice(1).join("/") : parts[0];
        if (!relClean) continue;

        const cleanParts = relClean.split("/");
        if (cleanParts.some((seg) => IGNORED_SEGMENTS.has(seg))) continue;

        const dotIdx = file.name.lastIndexOf(".");
        const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : "";
        if (HARD_IGNORED_EXTENSIONS.has(ext)) continue;

        if (file.size > MAX_UPLOAD_FILE_BYTES) continue;

        if (COPY_ASSET_EXTENSIONS.has(ext)) {
          if (assetCount < 150) {
            try {
              const buf = await file.arrayBuffer();
              binaryAssetsMap[relClean] = arrayBufferToBase64(buf);
              assetCount++;
            } catch {
              // Skip unreadable asset
            }
          }
          continue;
        }

        try {
          const text = await file.text();
          if (text.includes("\u0000")) continue;
          filesMap[relClean] = text;
          count++;
        } catch {
          // Skip unreadable files
        }
      }

      if (Object.keys(filesMap).length === 0) {
        throw new Error("Nenhum arquivo de texto/código válido foi encontrado na pasta selecionada.");
      }

      setBusyLabel(
        `Enviando ${Object.keys(filesMap).length} arquivo(s)${
          assetCount > 0 ? ` e ${assetCount} asset(s)` : ""
        } para a IDE...`
      );
      setUploadProgress({
        pct: 90,
        detail: "Salvando workspace e detectando dependências...",
      });

      const res = await fetch("/api/workspace/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectName: detectedRootName,
          files: filesMap,
          binaryAssets: binaryAssetsMap,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Falha ao importar pasta do projeto.");
      }

      setUploadProgress({ pct: 100, detail: "Projeto pronto!" });
      onWorkspaceLoaded(data.analysis, data.files);
      setShowPickerMode(false);
      const hitLimit = count >= MAX_UPLOAD_FILES;
      onShowToast(
        hitLimit
          ? `Projeto "${data.analysis.projectName}" importado (limite de ${MAX_UPLOAD_FILES} arquivos atingido).`
          : `Projeto "${data.analysis.projectName}" importado (${Object.keys(data.files).length} arquivos)!`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao ler pasta do computador.");
    } finally {
      setIsBusy(false);
      setBusyLabel("");
      setUploadProgress(null);
      if (folderInputRef.current) {
        folderInputRef.current.value = "";
      }
    }
  };

  const handleOpenLocalPath = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = localPath.trim();
    if (!trimmed) {
      setErrorMsg("Informe o caminho completo da pasta no seu computador.");
      return;
    }

    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel("Abrindo pasta local e analisando dependências...");

    try {
      const res = await fetch("/api/workspace/open-local", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dirPath: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Não foi possível abrir o diretório informado.");
      }

      onWorkspaceLoaded(data.analysis, data.files);
      setShowPickerMode(false);
      onShowToast(`Projeto local "${data.analysis.projectName}" aberto!`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao abrir caminho local.");
    } finally {
      setIsBusy(false);
      setBusyLabel("");
    }
  };

  const handleChangePackageManager = async (nextPm: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch("/api/workspace/package-manager", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ packageManager: nextPm }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Não foi possível trocar o gerenciador.");
      }
      onWorkspaceUpdated({ workspace: data.analysis });
      onShowToast(`Gerenciador definido para ${nextPm}.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao alterar gerenciador.");
    }
  };

  const handleInstallDeps = async () => {
    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel(`Executando ${activeWs?.packageManager || "npm"} install...`);
    onOpenConsole();

    try {
      const res = await fetch("/api/workspace/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          packageManager: activeWs?.packageManager,
          legacyPeerDeps,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Erro ao instalar dependências.");
      }
      onWorkspaceUpdated({ workspace: data.analysis, status: "idle" });
      onShowToast("Dependências instaladas com sucesso!");
    } catch (err: any) {
      setErrorMsg(err?.message || "Falha na instalação das dependências.");
    } finally {
      setIsBusy(false);
      setBusyLabel("");
    }
  };

  const handleStartServer = async () => {
    setErrorMsg(null);
    setIsBusy(true);
    setBusyLabel("Iniciando servidor de desenvolvimento...");
    onOpenConsole();

    try {
      const res = await fetch("/api/workspace/start", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "Erro ao iniciar servidor do projeto.");
      }
      onWorkspaceUpdated({
        workspace: data.workspace,
        status: "running",
        devPort: data.port,
        devUrl: data.url,
      });
      onOpenPreviewTab();
      onClose();
      onShowToast(`Projeto rodando na porta ${data.port}! Preview aberto.`);
    } catch (err: any) {
      setErrorMsg(err?.message || "Não foi possível iniciar o servidor.");
    } finally {
      setIsBusy(false);
      setBusyLabel("");
    }
  };

  const handleStopServer = async () => {
    setErrorMsg(null);
    try {
      await fetch("/api/workspace/stop", { method: "POST" });
      onWorkspaceUpdated({ status: "idle", devPort: null, devUrl: null });
      onShowToast("Servidor encerrado.");
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao parar servidor.");
    }
  };

  const handleDisconnectWorkspace = async () => {
    try {
      await fetch("/api/workspace/close", { method: "POST" });
      onWorkspaceUpdated({ workspace: null, status: "idle", devPort: null, devUrl: null });
      onWorkspaceDisconnected?.();
      setShowPickerMode(true);
      onShowToast("Workspace externo desconectado e editor limpo.");
    } catch {
      // Ignore
    }
  };

  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative w-full max-w-2xl bg-[#16171d] border border-[#2d303c] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#262933] bg-[#121318] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-neutral-100">
                {showingDiagnostic ? `Projeto Aberto: ${activeWs?.projectName}` : "Abrir Projeto do Computador"}
              </h2>
              <p className="text-[11px] text-neutral-400">
                {showingDiagnostic
                  ? "Diagnóstico automático de stack, dependências e servidor de execução"
                  : "Importe uma pasta baixada ou abra um caminho local diretamente no disco"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-neutral-400 hover:text-neutral-200 p-1.5 rounded-lg hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Pinned Progress & Error Banner (always visible without scrolling) */}
        {(errorMsg || isBusy) && (
          <div className="px-5 pt-3 space-y-2 shrink-0 bg-[#14151b] border-b border-[#252834] pb-3">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{errorMsg}</span>
              </div>
            )}

            {isBusy && (
              <div className="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-200 text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0 text-blue-400" />
                    <span className="font-medium truncate">{busyLabel || "Processando..."}</span>
                  </div>
                  {uploadProgress && (
                    <span className="font-mono text-[11px] text-blue-300 shrink-0">
                      {uploadProgress.pct}%
                    </span>
                  )}
                </div>
                {uploadProgress && (
                  <>
                    <div className="w-full h-1.5 bg-blue-950/80 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-500 transition-all duration-150"
                        style={{ width: `${uploadProgress.pct}%` }}
                      />
                    </div>
                    <div className="text-[11px] text-blue-300/80">{uploadProgress.detail}</div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!showingDiagnostic ? (
            <div className="space-y-4">
              {/* Option 1: Select Folder via Browser */}
              <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs font-semibold text-neutral-100">
                      <FolderUp className="w-4 h-4 text-blue-400" />
                      <span>1. Selecionar Pasta pelo Explorador</span>
                    </div>
                    <p className="text-xs text-neutral-400 leading-relaxed">
                      Escolha a pasta do projeto baixado no seu PC. A IDE ignora automaticamente <code className="text-neutral-300">node_modules</code> e <code className="text-neutral-300">.git</code> na leitura, cria uma cópia gerenciada e detecta todas as dependências para instalar aqui.
                    </p>
                  </div>
                </div>

                <input
                  ref={folderInputRef}
                  type="file"
                  className="hidden"
                  multiple
                  {...({ webkitdirectory: "", directory: "" } as any)}
                  onChange={handleFolderSelected}
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleTriggerFolderPicker}
                  className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {isBusy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{busyLabel || "Subindo pasta..."}</span>
                    </>
                  ) : (
                    <>
                      <FolderOpen className="w-4 h-4" />
                      <span>Escolher Pasta do Computador...</span>
                    </>
                  )}
                </button>
              </div>

              {/* Option 2: Open Local Path */}
              <form
                onSubmit={handleOpenLocalPath}
                className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-4 space-y-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-neutral-100">
                    <HardDrive className="w-4 h-4 text-emerald-400" />
                    <span>2. Abrir Caminho Local Direto no Disco (Recomendado Localmente)</span>
                  </div>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Quando você roda a IDE localmente (<code className="text-neutral-300">npm run dev</code>), informe o caminho da pasta para editar os arquivos originais diretamente em tempo real e reaproveitar o <code className="text-neutral-300">node_modules</code> existente.
                  </p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={localPath}
                    onChange={(e) => setLocalPath(e.target.value)}
                    placeholder="Ex: C:\Projetos\meu-app  ou  /home/usuario/projetos/meu-app"
                    className="flex-1 bg-[#121318] border border-[#2c303d] focus:border-emerald-500/60 rounded-xl px-3 py-2 text-xs text-neutral-200 placeholder-neutral-500 outline-none font-mono"
                  />
                  <button
                    type="submit"
                    disabled={isBusy || !localPath.trim()}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0"
                  >
                    Abrir Caminho
                  </button>
                </div>
              </form>

              {activeWs && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowPickerMode(false)}
                    className="text-xs text-neutral-400 hover:text-neutral-200 underline cursor-pointer"
                  >
                    Voltar ao diagnóstico de "{activeWs.projectName}"
                  </button>
                </div>
              )}
            </div>
          ) : activeWs ? (
            <div className="space-y-4">
              {/* Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-3">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Framework</div>
                  <div className="text-xs font-semibold text-neutral-100 mt-0.5">
                    {FRAMEWORK_LABELS[activeWs.framework] || activeWs.framework}
                  </div>
                </div>
                <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-3">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Gerenciador</div>
                  {activeWs.hasPackageJson &&
                  activeWs.availablePackageManagers &&
                  activeWs.availablePackageManagers.length > 0 ? (
                    <select
                      value={activeWs.packageManager}
                      onChange={(e) => handleChangePackageManager(e.target.value)}
                      disabled={isBusy || workspaceInfo.status === "installing"}
                      className="mt-0.5 w-full bg-[#121318] border border-[#2c303d] rounded px-1.5 py-0.5 text-xs font-semibold text-neutral-100 uppercase outline-none cursor-pointer"
                    >
                      {activeWs.availablePackageManagers.map((pm) => (
                        <option key={pm} value={pm}>
                          {pm.toUpperCase()}
                          {activeWs.detectedPackageManager === pm ? " (lockfile)" : ""}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="text-xs font-semibold text-neutral-100 mt-0.5 uppercase">
                      {activeWs.packageManager}
                    </div>
                  )}
                </div>
                <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-3">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Arquivos Lidos</div>
                  <div className="text-xs font-semibold text-neutral-100 mt-0.5">
                    {activeWs.totalFilesCount}
                  </div>
                </div>
                <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl p-3">
                  <div className="text-[10px] uppercase tracking-wider text-neutral-500">Status Runtime</div>
                  <div className="text-xs font-semibold mt-0.5 flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        workspaceInfo.status === "running"
                          ? "bg-emerald-400 animate-pulse"
                          : workspaceInfo.status === "installing"
                          ? "bg-blue-400 animate-pulse"
                          : workspaceInfo.status === "error"
                          ? "bg-rose-400"
                          : "bg-neutral-500"
                      }`}
                    />
                    <span className="text-neutral-100 capitalize">
                      {workspaceInfo.status === "running" && workspaceInfo.devPort
                        ? `Rodando :${workspaceInfo.devPort}`
                        : workspaceInfo.status === "installing"
                        ? "Instalando..."
                        : workspaceInfo.status === "error"
                        ? "Erro"
                        : "Pronto"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-neutral-400 bg-[#121318] border border-[#262933] rounded-lg px-3 py-2 font-mono truncate">
                {activeWs.mode === "local-path" ? "Disco Local: " : "Workspace: "}
                {activeWs.rootPath}
              </div>

              {activeWs.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs space-y-1">
                  <div className="font-semibold flex items-center gap-1.5 text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5" /> Avisos da leitura
                  </div>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-200/80 max-h-20 overflow-y-auto">
                    {activeWs.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Dependencies List */}
              <div className="bg-[#1b1d25] border border-[#2c303d] rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#262933] flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-semibold text-neutral-200">
                    <Package className="w-4 h-4 text-blue-400" />
                    <span>Dependências Detectadas ({activeWs.dependencies.length})</span>
                  </div>
                  {activeWs.hasPackageJson && (
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                        activeWs.missingCount === 0
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-300 border border-amber-500/30"
                      }`}
                    >
                      {activeWs.missingCount === 0
                        ? "Todas instaladas"
                        : `${activeWs.missingCount} faltando instalar`}
                    </span>
                  )}
                </div>

                {!activeWs.hasPackageJson ? (
                  <div className="p-4 text-xs text-neutral-400">
                    Nenhum <code className="text-neutral-200">package.json</code> encontrado. Você pode editar os arquivos diretamente no Editor de Código.
                  </div>
                ) : activeWs.dependencies.length === 0 ? (
                  <div className="p-4 text-xs text-neutral-400">
                    O <code className="text-neutral-200">package.json</code> não declara dependências externas.
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto divide-y divide-[#252834]">
                    {activeWs.dependencies.map((dep) => (
                      <div
                        key={`${dep.type}-${dep.name}`}
                        className="px-4 py-2 flex items-center justify-between text-xs hover:bg-[#20232d]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-neutral-200 truncate">{dep.name}</span>
                          <span className="text-[11px] text-neutral-500 font-mono">{dep.version}</span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400">
                            {dep.type === "devDependency" ? "dev" : "dep"}
                          </span>
                        </div>
                        {dep.installed ? (
                          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Instalada
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-amber-400 shrink-0">
                            <AlertTriangle className="w-3.5 h-3.5" /> Faltando
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Install options & Action Bar */}
              {activeWs.hasPackageJson && activeWs.packageManager === "npm" && (
                <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={legacyPeerDeps}
                    onChange={(e) => setLegacyPeerDeps(e.target.checked)}
                    className="accent-blue-500 rounded"
                  />
                  <span>
                    Forçar <code className="text-neutral-300">--legacy-peer-deps</code> (útil para projetos migrados do Bun/Yarn)
                  </span>
                </label>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {activeWs.hasPackageJson && (
                  <button
                    type="button"
                    disabled={isBusy || workspaceInfo.status === "installing"}
                    onClick={handleInstallDeps}
                    className="flex-1 min-w-[180px] py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {activeWs.missingCount > 0
                        ? `Instalar ${activeWs.missingCount} Dependência(s)`
                        : `Reinstalar (${activeWs.packageManager} install)`}
                    </span>
                  </button>
                )}

                {activeWs.recommendedDevScript && (
                  workspaceInfo.status === "running" ? (
                    <button
                      type="button"
                      onClick={handleStopServer}
                      className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Parar Servidor</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy || workspaceInfo.status === "installing"}
                      onClick={handleStartServer}
                      className="flex-1 min-w-[160px] py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Iniciar Projeto ({activeWs.recommendedDevScript})</span>
                    </button>
                  )
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#262933]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCodeTab();
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#232632] hover:bg-[#2c303f] text-neutral-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                  >
                    <Code2 className="w-3.5 h-3.5 text-blue-400" />
                    <span>Editar Arquivos</span>
                  </button>
                  {workspaceInfo.status === "running" && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPreviewTab();
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Ver Preview Ao Vivo</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPickerMode(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#1e2029] hover:bg-[#262934] text-neutral-300 text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Trocar Projeto</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDisconnectWorkspace}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs flex items-center gap-1.5 cursor-pointer"
                    title="Fechar vínculo com este projeto externo"
                  >
                    <PowerOff className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
