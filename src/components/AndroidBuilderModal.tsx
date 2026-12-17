import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Hammer,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TerminalSquare,
  Usb,
  X,
  XCircle,
} from "lucide-react";
import {
  AndroidEnvironmentInfo,
  WorkspaceAnalysis,
  WorkspaceRuntimeInfo,
} from "../types/workspace";

interface AndroidBuilderModalProps {
  isOpen: boolean;
  onClose: () => void;
  files: Record<string, string>;
  projectNameHint: string;
  workspaceInfo: WorkspaceRuntimeInfo;
  onWorkspacePrepared: (
    analysis: WorkspaceAnalysis,
    updatedFiles: Record<string, string>
  ) => void;
  onOpenConsole: () => void;
  onOpenPreviewMobile: () => void;
  onShowToast: (msg: string) => void;
}

type BusyAction = "prepare" | "sync" | "build" | "install" | "studio" | null;

export function AndroidBuilderModal({
  isOpen,
  onClose,
  files,
  projectNameHint,
  workspaceInfo,
  onWorkspacePrepared,
  onOpenConsole,
  onOpenPreviewMobile,
  onShowToast,
}: AndroidBuilderModalProps) {
  const [env, setEnv] = useState<AndroidEnvironmentInfo | null>(null);
  const [isLoadingEnv, setIsLoadingEnv] = useState(false);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [appName, setAppName] = useState("Meu App");
  const [appId, setAppId] = useState("com.ide.meuapp");
  const [webDir, setWebDir] = useState("www");
  const [adjustSafeArea, setAdjustSafeArea] = useState(true);
  const [apkNonce, setApkNonce] = useState(() => Date.now());

  const backendWarning = useMemo(() => {
    const fileKeys = Object.keys(files);
    const hasServerEntry = fileKeys.some(
      (k) =>
        k === "server.ts" ||
        k === "server.js" ||
        k === "server/index.ts" ||
        k === "server/index.js"
    );
    const hasLocalApiCall = Object.entries(files).some(([key, content]) => {
      if (!/\.(tsx?|jsx?|html)$/i.test(key) || typeof content !== "string") return false;
      return /fetch\s*\(\s*['"`]\/api\//i.test(content) || /axios\.\w+\s*\(\s*['"`]\/api\//i.test(content);
    });
    return { hasServerEntry, hasLocalApiCall };
  }, [files]);

  const fetchEnvironment = async (syncFields = false) => {
    setIsLoadingEnv(true);
    setErrorMsg(null);
    try {
      const qs = projectNameHint
        ? `?projectName=${encodeURIComponent(projectNameHint)}`
        : "";
      const res = await fetch(`/api/android/environment${qs}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Erro ao checar ambiente Android.");
      setEnv(data);
      if (syncFields) {
        setAppName(data.existingConfig?.appName || data.suggestedAppName || "Meu App");
        setAppId(data.existingConfig?.appId || data.suggestedAppId || "com.ide.meuapp");
        setWebDir(data.existingConfig?.webDir || data.suggestedWebDir || "www");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Falha ao detectar ferramentas Android no PC.");
    } finally {
      setIsLoadingEnv(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      fetchEnvironment(true);
    }
  }, [isOpen, workspaceInfo.workspace?.workspaceId, projectNameHint]);

  if (!isOpen) return null;

  const readyUsbDevices = (env?.adbDevices || []).filter((d) => d.state === "device");

  const handlePrepare = async () => {
    setBusyAction("prepare");
    setErrorMsg(null);
    onOpenConsole();
    try {
      const res = await fetch("/api/android/prepare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName: appName.trim() || "Meu App",
          appId: appId.trim() || "com.ide.meuapp",
          webDir: webDir.trim() || "www",
          adjustSafeArea,
          files,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Falha ao gerar projeto Android.");
      if (data.env) setEnv(data.env);
      onWorkspacePrepared(data.analysis, data.files);
      showToastIfReady("Projeto Android (Capacitor) gerado e sincronizado!");
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao preparar Capacitor Android.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSync = async () => {
    setBusyAction("sync");
    setErrorMsg(null);
    onOpenConsole();
    try {
      // Ensure latest unsaved editor changes are synced first
      if (workspaceInfo.workspace) {
        await fetch("/api/workspace/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files }),
        });
      }
      const res = await fetch("/api/android/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Falha ao sincronizar com Android.");
      if (data.env) setEnv(data.env);
      onWorkspacePrepared(data.analysis, data.files);
      showToastIfReady("Alterações web sincronizadas com a pasta android/!");
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao sincronizar projeto Android.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleBuildApk = async () => {
    setBusyAction("build");
    setErrorMsg(null);
    onOpenConsole();
    try {
      const res = await fetch("/api/android/build-apk", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Erro ao compilar APK Debug.");
      if (data.env) setEnv(data.env);
      setApkNonce(Date.now());
      showToastIfReady("APK de Debug compilado com sucesso!");
    } catch (err: any) {
      setErrorMsg(err?.message || "Falha ao compilar APK.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleInstallUsb = async () => {
    setBusyAction("install");
    setErrorMsg(null);
    onOpenConsole();
    try {
      const res = await fetch("/api/android/install-device", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Falha ao instalar APK via USB.");
      showToastIfReady("APK instalado no dispositivo Android!");
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro na instalação via ADB.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenStudio = async () => {
    setBusyAction("studio");
    setErrorMsg(null);
    try {
      const res = await fetch("/api/android/open-studio", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Não foi possível abrir Android Studio.");
      showToastIfReady(data.message || "Abrindo Android Studio...");
    } catch (err: any) {
      setErrorMsg(err?.message || "Erro ao abrir Android Studio.");
    } finally {
      setBusyAction(null);
    }
  };

  function showToastIfReady(msg: string) {
    onShowToast(msg);
  }

  const canBuildApk = Boolean(env?.hasAndroidDir && env?.javaInstalled && env?.androidSdkPath);
  const canInstallUsb = Boolean(env?.apkExists && readyUsbDevices.length > 0);
  const formattedApkSize =
    env?.apkSizeBytes != null ? `${(env.apkSizeBytes / (1024 * 1024)).toFixed(2)} MB` : null;

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl max-h-[92vh] bg-[#14161d] border border-[#2c303d] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-neutral-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#252834] flex items-center justify-between bg-[#101218] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Gerar App Android Nativo (Capacitor)
              </h2>
              <p className="text-[11px] text-neutral-400">
                Empacota este projeto web localmente em Android WebView sem barra de link/URL no topo.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchEnvironment(false)}
              disabled={isLoadingEnv || busyAction !== null}
              className="p-1.5 rounded-lg bg-[#1d202a] hover:bg-[#272b38] text-neutral-400 hover:text-white cursor-pointer disabled:opacity-50"
              title="Reverificar ferramentas do PC"
            >
              <RefreshCw className={`w-4 h-4 ${isLoadingEnv ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-[#252834] text-neutral-400 hover:text-white cursor-pointer"
              aria-label="Fechar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* No URL Bar Guarantee Banner */}
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-xs text-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <strong className="text-emerald-100">Sem barra de navegador no topo:</strong>{" "}
              os arquivos HTML/CSS/JS ficam empacotados offline dentro de{" "}
              <code className="px-1 py-0.5 rounded bg-black/30 text-emerald-100">
                android/app/src/main/assets/public
              </code>{" "}
              (sem <code className="text-emerald-100">server.url</code> externo). O app abre em tela
              cheia como aplicativo nativo.
            </div>
          </div>

          {/* Backend / Fullstack Notice */}
          {(backendWarning.hasServerEntry || backendWarning.hasLocalApiCall) && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-amber-100">Atenção sobre rotas `/api/*`:</strong>{" "}
                detectamos código de servidor local ou chamadas relativas{" "}
                <code className="text-amber-100">/api/</code>. O APK roda apenas o frontend no celular;
                para chamadas API funcionarem no Android, aponte para uma URL HTTPS hospedada com CORS
                habilitado ou use armazenamento local.
              </div>
            </div>
          )}

          {/* Local Toolchain Status */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                Ambiente Local Detectado ({env?.platform || "..."})
              </span>
              {env?.hasAndroidDir && (
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                  pasta android/ pronta
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="p-2.5 rounded-xl bg-[#191c25] border border-[#262a36]">
                <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Node & NPM</span>
                  {env?.nodeInstalled && env?.npmInstalled ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                  )}
                </div>
                <p className="text-xs font-medium text-neutral-200 truncate">
                  {env?.nodeInstalled && env?.npmInstalled ? "Instalado" : "Ausente"}
                </p>
              </div>

              <div className="p-2.5 rounded-xl bg-[#191c25] border border-[#262a36]">
                <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Java JDK</span>
                  {env?.javaInstalled ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-amber-400" />
                  )}
                </div>
                <p
                  className="text-xs font-medium text-neutral-200 truncate"
                  title={env?.javaVersion || "Instale JDK 17+ ou Android Studio para gerar APK"}
                >
                  {env?.javaInstalled ? env.javaVersion || "Instalado" : "Não encontrado"}
                </p>
              </div>

              <div className="p-2.5 rounded-xl bg-[#191c25] border border-[#262a36]">
                <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Android SDK</span>
                  {env?.androidSdkPath ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-amber-400" />
                  )}
                </div>
                <p
                  className="text-xs font-medium text-neutral-200 truncate"
                  title={env?.androidSdkPath || "Instale Android Studio para baixar o SDK"}
                >
                  {env?.androidSdkPath ? "Configurado" : "Não encontrado"}
                </p>
              </div>

              <div className="p-2.5 rounded-xl bg-[#191c25] border border-[#262a36]">
                <div className="flex items-center justify-between text-[11px] text-neutral-400 mb-1">
                  <span>Celular ADB</span>
                  {readyUsbDevices.length > 0 ? (
                    <Usb className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5 text-neutral-500" />
                  )}
                </div>
                <p className="text-xs font-medium text-neutral-200 truncate">
                  {readyUsbDevices.length > 0
                    ? `${readyUsbDevices.length} conectado(s)`
                    : env?.adbInstalled
                    ? "Nenhum USB ativo"
                    : "ADB ausente"}
                </p>
              </div>
            </div>
          </div>

          {/* Configuration Form */}
          <div className="p-4 rounded-xl bg-[#181b24] border border-[#262a36] space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-neutral-400 mb-1">
                  Nome do Aplicativo
                </label>
                <input
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  placeholder="Meu App"
                  className="w-full px-3 py-2 rounded-lg bg-[#101218] border border-[#2d3242] text-xs text-white outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-400 mb-1">
                  Package ID (Android)
                </label>
                <input
                  type="text"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="com.ide.meuapp"
                  className="w-full px-3 py-2 rounded-lg bg-[#101218] border border-[#2d3242] text-xs text-white font-mono outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-neutral-400 mb-1">
                  Pasta Web (`webDir`)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={webDir}
                    onChange={(e) => setWebDir(e.target.value)}
                    placeholder="www ou dist"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#101218] border border-[#2d3242] text-xs text-white font-mono outline-none focus:border-emerald-500"
                  />
                  <select
                    value={["www", "dist", "build", "out"].includes(webDir) ? webDir : ""}
                    onChange={(e) => e.target.value && setWebDir(e.target.value)}
                    className="px-2 py-2 rounded-lg bg-[#101218] border border-[#2d3242] text-[11px] text-neutral-300 outline-none"
                    title="Atalhos de pasta web"
                  >
                    <option value="">Preset</option>
                    <option value="www">www (HTML)</option>
                    <option value="dist">dist (Vite)</option>
                    <option value="build">build (CRA)</option>
                    <option value="out">out (Next)</option>
                  </select>
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2.5 text-xs text-neutral-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={adjustSafeArea}
                onChange={(e) => setAdjustSafeArea(e.target.checked)}
                className="accent-emerald-500 rounded"
              />
              <span>
                Injetar <code className="text-neutral-200">viewport-fit=cover</code> e{" "}
                <code className="text-neutral-200">env(safe-area-inset-*)</code> para não bater na
                barra de status/câmera do celular
              </span>
            </label>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 break-words">{errorMsg}</div>
            </div>
          )}

          {/* Action Steps */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handlePrepare}
              className="p-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              {busyAction === "prepare" ? (
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              ) : (
                <Smartphone className="w-5 h-5 shrink-0" />
              )}
              <div>
                <div className="text-xs font-bold">
                  {env?.hasAndroidDir
                    ? "1. Reconfigurar & Atualizar Android"
                    : "1. Gerar Projeto Android (Capacitor)"}
                </div>
                <div className="text-[11px] text-emerald-100/80">
                  Instala Capacitor, gera build web e cria pasta android/
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busyAction !== null || !env?.hasCapacitor || !env?.hasAndroidDir}
              onClick={handleSync}
              className="p-3.5 rounded-xl bg-[#1e2330] hover:bg-[#272d3d] border border-[#31384c] disabled:opacity-40 text-neutral-100 text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              {busyAction === "sync" ? (
                <Loader2 className="w-5 h-5 animate-spin shrink-0 text-blue-400" />
              ) : (
                <RefreshCw className="w-5 h-5 shrink-0 text-blue-400" />
              )}
              <div>
                <div className="text-xs font-bold">2. Sincronizar Web → Android</div>
                <div className="text-[11px] text-neutral-400">
                  Atualiza o código web alterado dentro do projeto Android
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={busyAction !== null || !canBuildApk}
              onClick={handleBuildApk}
              title={
                !env?.hasAndroidDir
                  ? "Gere o projeto Android primeiro (Passo 1)"
                  : !env?.javaInstalled || !env?.androidSdkPath
                  ? "Requer Java JDK 17+ e Android SDK instalados no PC"
                  : "Compilar app-debug.apk via Gradle"
              }
              className="p-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-left flex items-center gap-3 cursor-pointer transition-colors"
            >
              {busyAction === "build" ? (
                <Loader2 className="w-5 h-5 animate-spin shrink-0" />
              ) : (
                <Hammer className="w-5 h-5 shrink-0" />
              )}
              <div>
                <div className="text-xs font-bold">3. Compilar APK Debug</div>
                <div className="text-[11px] text-blue-100/80">
                  {canBuildApk
                    ? "Executa gradlew assembleDebug localmente"
                    : !env?.hasAndroidDir
                    ? "Disponível após gerar o projeto Android"
                    : "Requer Java JDK 17+ e Android SDK no PC"}
                </div>
              </div>
            </button>

            <div className="grid grid-cols-2 gap-2">
              {env?.apkExists ? (
                <a
                  href={`/api/android/download-apk?t=${apkNonce}`}
                  download="app-debug.apk"
                  className="p-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 flex flex-col justify-center items-center text-center gap-1 transition-colors"
                >
                  <Download className="w-4 h-4 text-emerald-400" />
                  <span className="text-[11px] font-bold">Baixar APK</span>
                  {formattedApkSize && (
                    <span className="text-[10px] font-mono text-emerald-300/80">
                      {formattedApkSize}
                    </span>
                  )}
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="p-3 rounded-xl bg-[#181b24] border border-[#262a36] opacity-40 text-neutral-400 flex flex-col justify-center items-center text-center gap-1"
                >
                  <Download className="w-4 h-4" />
                  <span className="text-[11px] font-semibold">Baixar APK</span>
                  <span className="text-[10px]">Compile no passo 3</span>
                </button>
              )}

              <button
                type="button"
                disabled={busyAction !== null || !canInstallUsb}
                onClick={handleInstallUsb}
                title={
                  readyUsbDevices.length === 0
                    ? "Conecte um celular Android com Depuração USB ativada"
                    : `Instalar em ${readyUsbDevices[0]?.id}`
                }
                className="p-3 rounded-xl bg-[#1e2330] hover:bg-[#272d3d] border border-[#31384c] disabled:opacity-40 text-neutral-100 flex flex-col justify-center items-center text-center gap-1 cursor-pointer transition-colors"
              >
                {busyAction === "install" ? (
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                ) : (
                  <Usb className="w-4 h-4 text-emerald-400" />
                )}
                <span className="text-[11px] font-bold">Instalar USB</span>
                <span className="text-[10px] text-neutral-400">
                  {readyUsbDevices.length > 0 ? readyUsbDevices[0].id : "Sem ADB"}
                </span>
              </button>
            </div>
          </div>

          {(!env?.javaInstalled || !env?.androidSdkPath) && (
            <div className="p-3 rounded-xl bg-[#181b24] border border-[#2a2f3d] text-[11px] text-neutral-400 leading-relaxed">
              <strong className="text-neutral-200">Dica sobre JDK / Android SDK:</strong> você pode
              gerar todo o projeto Capacitor aqui (Passo 1) mesmo sem SDK instalado, e depois abrir
              a pasta <code className="text-neutral-200">android/</code> no{" "}
              <strong className="text-neutral-200">Android Studio</strong> para gerar o APK/AAB
              assinado com interface gráfica.
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#252834] bg-[#101218] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenPreviewMobile();
                onClose();
              }}
              className="px-3 py-1.5 rounded-lg bg-[#1d202a] hover:bg-[#272b38] border border-[#2f3444] text-xs font-medium text-neutral-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
              <span>Testar no Preview Mobile</span>
            </button>
            <button
              type="button"
              onClick={onOpenConsole}
              className="px-3 py-1.5 rounded-lg bg-[#1d202a] hover:bg-[#272b38] border border-[#2f3444] text-xs font-medium text-neutral-300 flex items-center gap-1.5 cursor-pointer"
            >
              <TerminalSquare className="w-3.5 h-3.5 text-blue-400" />
              <span>Ver Console</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null || !env?.hasAndroidDir}
              onClick={handleOpenStudio}
              className="px-3 py-1.5 rounded-lg bg-[#222736] hover:bg-[#2c3347] border border-[#353d54] disabled:opacity-40 text-xs font-semibold text-neutral-100 flex items-center gap-1.5 cursor-pointer"
            >
              {busyAction === "studio" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>Abrir Android Studio</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-[#252834] hover:bg-[#313647] text-xs font-medium text-neutral-200 cursor-pointer"
            >
              Fechar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
