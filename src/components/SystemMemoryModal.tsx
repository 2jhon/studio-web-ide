import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  Power,
  RefreshCw,
  Shield,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useAI } from "../contexts/AIContext";

export interface SystemResourceSnapshotClient {
  ok?: boolean;
  platform: string;
  totalRamBytes: number;
  freeRamBytes: number;
  usedRamBytes: number;
  usedPercent: number;
  gpu: {
    name: string;
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
  } | null;
  ollamaReachable: boolean;
  ollamaModels: Array<{
    name: string;
    sizeBytes: number;
    estimatedRamBytes: number;
    estimatedRamSaverBytes: number;
  }>;
  loadedOllamaModels: Array<{
    name: string;
    sizeBytes: number;
    sizeVramBytes: number;
    expiresAt?: string;
  }>;
  topProcesses: Array<{
    pid: number;
    name: string;
    memoryBytes: number;
    killable: boolean;
    protectedReason?: string;
  }>;
  timestamp: number;
}

interface SystemMemoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShowToast?: (msg: string) => void;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

export function estimateModelRamFallback(modelName: string, ramSaver: boolean): number {
  const lower = (modelName || "").toLowerCase();
  const gb = 1024 * 1024 * 1024;
  if (/32b|34b/.test(lower)) return (ramSaver ? 20 : 23) * gb;
  if (/14b|13b|15b/.test(lower)) return (ramSaver ? 9.8 : 11.2) * gb;
  if (/7b|8b|9b/.test(lower)) return (ramSaver ? 5.2 : 6.4) * gb;
  if (/3b|4b/.test(lower)) return (ramSaver ? 2.8 : 3.6) * gb;
  if (/1\.5b|1b|2b/.test(lower)) return (ramSaver ? 1.6 : 2.2) * gb;
  return (ramSaver ? 5.0 : 6.2) * gb;
}

export function SystemMemoryModal({ isOpen, onClose, onShowToast }: SystemMemoryModalProps) {
  const {
    selectedModel,
    ollamaSettings,
    setOllamaSettings,
    ramSaverMode,
    setRamSaverMode,
    autoUnloadPrevious,
    setAutoUnloadPrevious,
  } = useAI();

  const [snapshot, setSnapshot] = useState<SystemResourceSnapshotClient | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [confirmKillPid, setConfirmKillPid] = useState<number | null>(null);
  const [busyPid, setBusyPid] = useState<number | null>(null);
  const [isUnloading, setIsUnloading] = useState(false);

  const fetchSnapshot = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(
        `/api/system/resources?ollamaUrl=${encodeURIComponent(ollamaSettings.baseUrl || "http://localhost:11434")}`
      );
      if (res.ok) {
        const data = await res.json();
        setSnapshot(data);
      }
    } catch {
      // Ignore transient poll errors
    } finally {
      setIsLoading(false);
    }
  }, [ollamaSettings.baseUrl]);

  useEffect(() => {
    if (!isOpen) return;
    fetchSnapshot();
    const timer = setInterval(fetchSnapshot, 5000);
    return () => clearInterval(timer);
  }, [isOpen, fetchSnapshot]);

  if (!isOpen) return null;

  const isOllamaActive = selectedModel.provider === "ollama";
  const activeOllamaName = ollamaSettings.modelName || "llama3";
  const detectedModelInfo = snapshot?.ollamaModels.find((m) => m.name === activeOllamaName);
  const requiredRamBytes = isOllamaActive
    ? detectedModelInfo
      ? ramSaverMode
        ? detectedModelInfo.estimatedRamSaverBytes
        : detectedModelInfo.estimatedRamBytes
      : estimateModelRamFallback(activeOllamaName, ramSaverMode)
    : 0;

  const activeAlreadyLoaded = snapshot?.loadedOllamaModels.find(
    (m) => m.name === activeOllamaName
  );
  const unloadableBytes =
    snapshot?.loadedOllamaModels
      .filter((m) => m.name !== activeOllamaName)
      .reduce((acc, m) => acc + Math.max(0, m.sizeBytes - m.sizeVramBytes), 0) || 0;

  const effectiveAvailableBytes = (snapshot?.freeRamBytes || 0) + unloadableBytes;
  const fitsComfortably =
    !isOllamaActive ||
    Boolean(activeAlreadyLoaded) ||
    effectiveAvailableBytes >= requiredRamBytes * 1.1;
  const fitsTightly =
    !fitsComfortably && effectiveAvailableBytes >= requiredRamBytes * 0.85;

  const lighterModels =
    snapshot?.ollamaModels
      .filter((m) => m.name !== activeOllamaName)
      .sort((a, b) => a.sizeBytes - b.sizeBytes) || [];

  const handleUnloadModel = async (modelName?: string) => {
    setIsUnloading(true);
    try {
      const res = await fetch("/api/ollama/unload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: ollamaSettings.baseUrl || "http://localhost:11434",
          model: modelName,
          all: !modelName,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        onShowToast?.(
          modelName
            ? `Modelo "${modelName}" descarregado da memória.`
            : "Modelos do Ollama descarregados da memória."
        );
      } else {
        onShowToast?.("Não foi possível descarregar o modelo.");
      }
      await fetchSnapshot();
    } catch {
      onShowToast?.("Erro ao descarregar modelo do Ollama.");
    } finally {
      setIsUnloading(false);
    }
  };

  const handleKillProcess = async (pid: number, name: string) => {
    setBusyPid(pid);
    setConfirmKillPid(null);
    try {
      const res = await fetch("/api/system/kill-process", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pid }),
      });
      const data = await res.json();
      if (data.ok) {
        onShowToast?.(`"${name}" encerrado para liberar memória.`);
        await fetchSnapshot();
      } else {
        onShowToast?.(data.error || `Não foi possível encerrar "${name}".`);
      }
    } catch {
      onShowToast?.(`Erro ao tentar encerrar "${name}".`);
    } finally {
      setBusyPid(null);
    }
  };

  const usedPercent = snapshot?.usedPercent || 0;
  const barColor =
    usedPercent >= 88
      ? "bg-rose-500"
      : usedPercent >= 72
      ? "bg-amber-500"
      : "bg-emerald-500";

  return (
    <div className="fixed inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center z-[260] p-4">
      <div className="bg-[#16171d] border border-[#2d303d] rounded-2xl w-full max-w-[660px] max-h-[88vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#252834] flex items-center justify-between gap-3 bg-[#1a1c24]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
              <Activity className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-neutral-100">
                Monitor de Memória e Otimização Local
              </h2>
              <p className="text-xs text-neutral-400">
                Acompanhe RAM/VRAM, gerencie modelos no Ollama e libere memória com segurança
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={fetchSnapshot}
              disabled={isLoading}
              className="px-2.5 py-1.5 rounded-lg bg-[#232632] hover:bg-[#2c3040] border border-[#343848] text-xs text-neutral-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Atualizar</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-200 hover:bg-[#252834] cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* RAM + GPU Overview */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-neutral-200">
                  <HardDrive className="w-3.5 h-3.5 text-sky-400" />
                  Memória RAM do PC
                </span>
                <span className="font-mono text-neutral-300">
                  {snapshot ? `${usedPercent}% em uso` : "..."}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#111217] overflow-hidden border border-[#272a36]">
                <div
                  className={`h-full transition-all duration-300 ${barColor}`}
                  style={{ width: `${Math.min(100, usedPercent)}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-xs text-neutral-400">
                <span>
                  Livre:{" "}
                  <strong className="text-neutral-100">
                    {snapshot ? formatBytes(snapshot.freeRamBytes) : "..."}
                  </strong>
                </span>
                <span>
                  Total:{" "}
                  <strong className="text-neutral-300">
                    {snapshot ? formatBytes(snapshot.totalRamBytes) : "..."}
                  </strong>
                </span>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-neutral-200">
                  <Cpu className="w-3.5 h-3.5 text-purple-400" />
                  GPU (VRAM Dedicada)
                </span>
                <span className="font-mono text-neutral-400 truncate max-w-[140px]">
                  {snapshot?.gpu ? snapshot.gpu.name : "Sem NVIDIA / CPU"}
                </span>
              </div>
              {snapshot?.gpu ? (
                <>
                  <div className="w-full h-2.5 rounded-full bg-[#111217] overflow-hidden border border-[#272a36]">
                    <div
                      className="h-full bg-purple-500 transition-all duration-300"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((snapshot.gpu.usedBytes / snapshot.gpu.totalBytes) * 100)
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-neutral-400">
                    <span>
                      Livre:{" "}
                      <strong className="text-neutral-100">
                        {formatBytes(snapshot.gpu.freeBytes)}
                      </strong>
                    </span>
                    <span>
                      Total:{" "}
                      <strong className="text-neutral-300">
                        {formatBytes(snapshot.gpu.totalBytes)}
                      </strong>
                    </span>
                  </div>
                </>
              ) : (
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Sem GPU NVIDIA dedicada detectada; os modelos do Ollama utilizarão principalmente a{" "}
                  <strong className="text-neutral-200">memória RAM</strong> do computador.
                </p>
              )}
            </div>
          </div>

          {/* Model Requirement Compatibility Box */}
          {isOllamaActive && (
            <div
              className={`p-4 rounded-xl border space-y-3 ${
                fitsComfortably
                  ? "bg-emerald-950/20 border-emerald-700/35"
                  : fitsTightly
                  ? "bg-amber-950/25 border-amber-700/40"
                  : "bg-rose-950/25 border-rose-700/45"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {fitsComfortably ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                  ) : (
                    <AlertTriangle
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        fitsTightly ? "text-amber-400" : "text-rose-400"
                      }`}
                    />
                  )}
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-neutral-100">
                      Modelo selecionado: <span className="font-mono text-blue-300">{activeOllamaName}</span>
                      {activeAlreadyLoaded && (
                        <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                          Já carregado na memória
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-300 leading-relaxed">
                      Estimativa necessária:{" "}
                      <strong>~{formatBytes(requiredRamBytes)}</strong>{" "}
                      ({ramSaverMode ? "Modo Economia 4k" : "Padrão 12k"}) • Disponível agora:{" "}
                      <strong>{snapshot ? formatBytes(effectiveAvailableBytes) : "..."}</strong>.
                      {!fitsComfortably &&
                        " Pouca memória livre: o modelo pode ficar lento usando disco (swap)."}
                    </p>
                  </div>
                </div>
              </div>

              {!fitsComfortably && lighterModels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[11px] text-neutral-400 mr-1">
                    Alternativas mais leves instaladas:
                  </span>
                  {lighterModels.slice(0, 3).map((m) => (
                    <button
                      key={m.name}
                      type="button"
                      onClick={() => {
                        setOllamaSettings((prev) => ({ ...prev, modelName: m.name }));
                        onShowToast?.(`Modelo alternado para ${m.name}`);
                      }}
                      className="px-2 py-1 rounded-md bg-[#1e212b] hover:bg-[#2a2e3c] border border-[#363b4d] text-[11px] text-neutral-200 cursor-pointer"
                    >
                      {m.name} ({formatBytes(ramSaverMode ? m.estimatedRamSaverBytes : m.estimatedRamBytes)})
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* RAM Optimization Switches */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="p-3.5 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] flex items-start justify-between gap-3 cursor-pointer hover:border-[#3a3e4f]">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  Modo Economia de RAM
                </div>
                <p className="text-[11px] text-neutral-400 leading-relaxed">
                  Reduz o contexto do Ollama de 12k para 4k tokens, economizando ~1,5 a 3 GB de RAM.
                </p>
              </div>
              <input
                type="checkbox"
                checked={ramSaverMode}
                onChange={(e) => setRamSaverMode(e.target.checked)}
                className="mt-1 accent-blue-500 w-4 h-4 shrink-0"
              />
            </label>

            <label className="p-3.5 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] flex items-start justify-between gap-3 cursor-pointer hover:border-[#3a3e4f]">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <Trash2 className="w-3.5 h-3.5 text-emerald-400" />
                  Descarregar modelo anterior
                </div>
                <p className="text-[11px] text-neutral-400 leading-relaxed">
                  Libera da RAM outros modelos do Ollama antes de carregar o modelo escolhido.
                </p>
              </div>
              <input
                type="checkbox"
                checked={autoUnloadPrevious}
                onChange={(e) => setAutoUnloadPrevious(e.target.checked)}
                className="mt-1 accent-blue-500 w-4 h-4 shrink-0"
              />
            </label>
          </div>

          {/* Loaded Ollama Models */}
          <div className="p-4 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-neutral-200">
                  Modelos Carregados na Memória do Ollama
                </h3>
                <p className="text-[11px] text-neutral-400">
                  Modelos mantidos em RAM/VRAM pelo servidor Ollama neste momento
                </p>
              </div>
              {snapshot && snapshot.loadedOllamaModels.length > 0 && (
                <button
                  type="button"
                  disabled={isUnloading}
                  onClick={() => handleUnloadModel()}
                  className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isUnloading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  <span>Descarregar Todos</span>
                </button>
              )}
            </div>

            {!snapshot?.ollamaReachable ? (
              <p className="text-xs text-neutral-500">
                Ollama offline ou inacessível no endereço configurado ({ollamaSettings.baseUrl}).
              </p>
            ) : snapshot.loadedOllamaModels.length === 0 ? (
              <p className="text-xs text-neutral-400">
                Nenhum modelo do Ollama está ocupando memória agora.
              </p>
            ) : (
              <div className="space-y-2">
                {snapshot.loadedOllamaModels.map((m) => (
                  <div
                    key={m.name}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#14151b] border border-[#282b36]"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-neutral-200 truncate">{m.name}</div>
                      <div className="text-[11px] text-neutral-400">
                        Total: {formatBytes(m.sizeBytes)}
                        {m.sizeVramBytes > 0 && ` • VRAM: ${formatBytes(m.sizeVramBytes)}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isUnloading}
                      onClick={() => handleUnloadModel(m.name)}
                      className="px-2.5 py-1 rounded-md bg-[#232632] hover:bg-rose-600/25 border border-[#343848] hover:border-rose-500/40 text-xs text-neutral-200 hover:text-rose-200 cursor-pointer shrink-0"
                    >
                      Descarregar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Assisted Process Cleaner */}
          <div className="p-4 rounded-xl bg-[#1c1e26] border border-[#2a2d3a] space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-neutral-200">
                Programas Consumindo Mais RAM (Encerramento Assistido)
              </h3>
              <p className="text-[11px] text-neutral-400 mt-0.5">
                Processos do Windows, navegador da IDE e Ollama ficam protegidos contra fechamento acidental.
              </p>
            </div>

            {!snapshot || snapshot.topProcesses.length === 0 ? (
              <p className="text-xs text-neutral-400">
                {isLoading ? "Analisando processos..." : "Nenhum processo acima de 30 MB listado."}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {snapshot.topProcesses.map((proc) => (
                  <div
                    key={proc.pid}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#14151b] border border-[#282b36]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-neutral-200 truncate">
                          {proc.name}
                        </span>
                        <span className="text-[10px] font-mono text-neutral-500">
                          PID {proc.pid}
                        </span>
                      </div>
                      {!proc.killable && proc.protectedReason && (
                        <div className="text-[10px] text-neutral-500 flex items-center gap-1 mt-0.5">
                          <Shield className="w-3 h-3 text-sky-400/70" />
                          <span>{proc.protectedReason}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-xs font-mono text-neutral-300 w-16 text-right">
                        {formatBytes(proc.memoryBytes)}
                      </span>

                      {!proc.killable ? (
                        <span className="px-2 py-1 rounded text-[10px] bg-[#1e212b] text-neutral-500 border border-[#2b2f3d]">
                          Protegido
                        </span>
                      ) : confirmKillPid === proc.pid ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={busyPid === proc.pid}
                            onClick={() => handleKillProcess(proc.pid, proc.name)}
                            className="px-2 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-medium cursor-pointer"
                          >
                            {busyPid === proc.pid ? "..." : "Confirmar"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKillPid(null)}
                            className="px-2 py-1 rounded bg-[#252834] hover:bg-[#313545] text-neutral-300 text-[11px] cursor-pointer"
                          >
                            Não
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmKillPid(proc.pid)}
                          className="px-2.5 py-1 rounded bg-[#232632] hover:bg-rose-600/20 border border-[#343848] hover:border-rose-500/40 text-[11px] text-neutral-200 hover:text-rose-200 flex items-center gap-1 cursor-pointer"
                          title={`Encerrar ${proc.name}`}
                        >
                          <Power className="w-3 h-3" />
                          <span>Fechar</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
