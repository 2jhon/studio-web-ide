import fs from "fs";
import os from "os";
import path from "path";
import { spawn, spawnSync } from "child_process";
import {
  analyzeDirectory,
  decodeChildOutput,
  getActiveWorkspace,
  getManagedWorkspacesRoot,
  isCommandAvailable,
  pushLog,
  pushStatus,
  readWorkspaceFiles,
  resolveSafeChild,
  sanitizeSlug,
  setActiveWorkspace,
  setRuntimeStatus,
  stopActiveProcess,
  WorkspaceAnalysis,
} from "./workspaceManager";

export interface AdbDeviceInfo {
  id: string;
  state: string;
  description: string;
}

export interface AndroidEnvironmentInfo {
  platform: string;
  nodeInstalled: boolean;
  npmInstalled: boolean;
  javaInstalled: boolean;
  javaVersion: string | null;
  androidSdkPath: string | null;
  adbInstalled: boolean;
  adbDevices: AdbDeviceInfo[];
  hasCapacitor: boolean;
  hasAndroidDir: boolean;
  apkExists: boolean;
  apkSizeBytes: number | null;
  suggestedAppName: string;
  suggestedAppId: string;
  suggestedWebDir: string;
  existingConfig?: {
    appId?: string;
    appName?: string;
    webDir?: string;
  } | null;
}

export interface AndroidPrepareParams {
  appName: string;
  appId: string;
  webDir?: string;
  adjustSafeArea?: boolean;
  files?: Record<string, string>;
}

function detectJava(): { installed: boolean; version: string | null } {
  try {
    const res = spawnSync("java", ["-version"], {
      shell: process.platform === "win32",
      encoding: "utf-8",
      timeout: 4000,
    });
    const combined = `${res.stderr || ""}\n${res.stdout || ""}`.trim();
    if (res.status === 0 && combined) {
      const firstLine = combined.split(/\r?\n/)[0]?.trim() || null;
      return { installed: true, version: firstLine };
    }
  } catch {
    // Not installed
  }
  return { installed: false, version: null };
}

function detectAndroidSdkPath(): string | null {
  const candidates: string[] = [];
  if (process.env.ANDROID_HOME) candidates.push(process.env.ANDROID_HOME);
  if (process.env.ANDROID_SDK_ROOT) candidates.push(process.env.ANDROID_SDK_ROOT);

  if (process.platform === "win32") {
    const localAppData =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(path.join(localAppData, "Android", "Sdk"));
    candidates.push("C:\\Android\\Sdk");
  } else if (process.platform === "darwin") {
    candidates.push(path.join(os.homedir(), "Library", "Android", "sdk"));
  } else {
    candidates.push(path.join(os.homedir(), "Android", "Sdk"));
    candidates.push("/usr/lib/android-sdk");
  }

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const resolved = path.resolve(candidate);
      if (
        fs.existsSync(resolved) &&
        (fs.existsSync(path.join(resolved, "platform-tools")) ||
          fs.existsSync(path.join(resolved, "platforms")) ||
          fs.existsSync(path.join(resolved, "build-tools")))
      ) {
        return resolved;
      }
    } catch {
      // Ignore inaccessible paths
    }
  }

  return null;
}

function resolveAdbExecutable(androidSdkPath: string | null): string | null {
  if (isCommandAvailable("adb")) return "adb";
  if (androidSdkPath) {
    const binName = process.platform === "win32" ? "adb.exe" : "adb";
    const sdkAdb = path.join(androidSdkPath, "platform-tools", binName);
    if (fs.existsSync(sdkAdb)) return sdkAdb;
  }
  return null;
}

function listAdbDevices(adbCmd: string | null): AdbDeviceInfo[] {
  if (!adbCmd) return [];
  try {
    const res = spawnSync(adbCmd, ["devices", "-l"], {
      shell: process.platform === "win32" && adbCmd === "adb",
      encoding: "utf-8",
      timeout: 4000,
    });
    if (res.status !== 0 || !res.stdout) return [];
    const lines = res.stdout.split(/\r?\n/).slice(1);
    const devices: AdbDeviceInfo[] = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const parts = line.split(/\s+/);
      if (parts.length >= 2) {
        devices.push({
          id: parts[0],
          state: parts[1],
          description: parts.slice(2).join(" ") || parts[0],
        });
      }
    }
    return devices;
  } catch {
    return [];
  }
}

function toValidAndroidAppId(rawId: string | undefined, fallbackSlug: string): string {
  const cleanedSlug = sanitizeSlug(fallbackSlug).replace(/-/g, "");
  const safePkgSegment = (s: string) => {
    let clean = s.toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (!clean || /^[0-9]/.test(clean)) clean = `app${clean}`;
    return clean;
  };

  if (rawId && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*){1,}$/.test(rawId.trim())) {
    return rawId.trim().toLowerCase();
  }

  return `com.ide.${safePkgSegment(cleanedSlug || "meuapp")}`;
}

export function getBuiltApkPathForWorkspace(rootPath?: string): string | null {
  const targetRoot = rootPath || getActiveWorkspace()?.rootPath;
  if (!targetRoot) return null;
  const apkPath = path.join(
    targetRoot,
    "android",
    "app",
    "build",
    "outputs",
    "apk",
    "debug",
    "app-debug.apk"
  );
  return fs.existsSync(apkPath) ? apkPath : null;
}

export function getAndroidEnvironment(fallbackProjectName?: string): AndroidEnvironmentInfo {
  const ws = getActiveWorkspace();
  const java = detectJava();
  const androidSdkPath = detectAndroidSdkPath();
  const adbCmd = resolveAdbExecutable(androidSdkPath);
  const adbDevices = listAdbDevices(adbCmd);

  let existingConfig: { appId?: string; appName?: string; webDir?: string } | null = null;
  let hasCapacitor = Boolean(ws?.hasCapacitor);
  let hasAndroidDir = Boolean(ws?.hasAndroidDir);
  let apkExists = false;
  let apkSizeBytes: number | null = null;

  if (ws) {
    const capJsonPath = path.join(ws.rootPath, "capacitor.config.json");
    if (fs.existsSync(capJsonPath)) {
      try {
        existingConfig = JSON.parse(fs.readFileSync(capJsonPath, "utf-8"));
        hasCapacitor = true;
      } catch {
        // Ignore malformed config
      }
    }
    const apkPath = getBuiltApkPathForWorkspace(ws.rootPath);
    if (apkPath) {
      try {
        const st = fs.statSync(apkPath);
        apkExists = true;
        apkSizeBytes = st.size;
      } catch {
        // Ignore
      }
    }
  }

  const baseName =
    existingConfig?.appName ||
    ws?.projectName ||
    (fallbackProjectName && fallbackProjectName.trim()) ||
    "Meu App";

  let suggestedWebDir = existingConfig?.webDir || "www";
  if (!existingConfig?.webDir && ws) {
    if (ws.framework === "vite") suggestedWebDir = "dist";
    else if (ws.framework === "cra") suggestedWebDir = "build";
    else if (ws.framework === "nextjs") suggestedWebDir = "out";
    else if (ws.hasPackageJson && ws.scripts?.build) suggestedWebDir = "dist";
    else suggestedWebDir = "www";
  }

  return {
    platform: process.platform,
    nodeInstalled: isCommandAvailable("node"),
    npmInstalled: isCommandAvailable("npm"),
    javaInstalled: java.installed,
    javaVersion: java.version,
    androidSdkPath,
    adbInstalled: Boolean(adbCmd),
    adbDevices,
    hasCapacitor,
    hasAndroidDir,
    apkExists,
    apkSizeBytes,
    suggestedAppName: baseName,
    suggestedAppId: toValidAndroidAppId(existingConfig?.appId, baseName),
    suggestedWebDir,
    existingConfig,
  };
}

function runProcessStreaming(
  cmd: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {}
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      shell: process.platform === "win32",
      env: { ...process.env, FORCE_COLOR: "0", ...extraEnv },
    });

    let combined = "";

    child.stdout?.on("data", (chunk) => {
      const text = decodeChildOutput(chunk);
      combined += text;
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        pushLog("log", line);
      }
    });

    child.stderr?.on("data", (chunk) => {
      const text = decodeChildOutput(chunk);
      combined += text;
      for (const line of text.split(/\r?\n/).filter(Boolean)) {
        pushLog("warn", line);
      }
    });

    child.on("error", (err) => reject(err));
    child.on("close", (code) => resolve({ code, output: combined }));
  });
}

function ensureViewportAndSafeArea(rootPath: string, adjustSafeArea: boolean) {
  if (!adjustSafeArea) return;

  const htmlCandidates = [
    path.join(rootPath, "index.html"),
    path.join(rootPath, "public", "index.html"),
  ];

  for (const htmlPath of htmlCandidates) {
    if (!fs.existsSync(htmlPath)) continue;
    try {
      let html = fs.readFileSync(htmlPath, "utf-8");
      if (/<meta[^>]*name=["']viewport["'][^>]*>/i.test(html)) {
        if (!/viewport-fit\s*=\s*cover/i.test(html)) {
          html = html.replace(
            /(<meta[^>]*name=["']viewport["'][^>]*content=["'])([^"']*)(["'][^>]*>)/i,
            (_m, pre, content, post) => `${pre}${content}, viewport-fit=cover${post}`
          );
          fs.writeFileSync(htmlPath, html, "utf-8");
          pushLog("info", `Adicionado viewport-fit=cover em ${path.relative(rootPath, htmlPath)}.`);
        }
      } else if (/<head[^>]*>/i.test(html)) {
        html = html.replace(
          /<head[^>]*>/i,
          (m) =>
            `${m}\n    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`
        );
        fs.writeFileSync(htmlPath, html, "utf-8");
        pushLog("info", `Meta viewport mobile inserida em ${path.relative(rootPath, htmlPath)}.`);
      }
    } catch {
      // Ignore non-writable html
    }
  }

  const cssCandidates = [
    path.join(rootPath, "styles.css"),
    path.join(rootPath, "src", "index.css"),
    path.join(rootPath, "src", "App.css"),
  ];

  const safeAreaSnippet = `/* === CAPACITOR_SAFE_AREA_START === */
html, body {
  overscroll-behavior-y: contain;
  -webkit-tap-highlight-color: transparent;
}
body {
  padding-top: env(safe-area-inset-top);
  padding-bottom: env(safe-area-inset-bottom);
  padding-left: env(safe-area-inset-left);
  padding-right: env(safe-area-inset-right);
}
/* === CAPACITOR_SAFE_AREA_END === */`;

  for (const cssPath of cssCandidates) {
    if (!fs.existsSync(cssPath)) continue;
    try {
      const css = fs.readFileSync(cssPath, "utf-8");
      if (!css.includes("CAPACITOR_SAFE_AREA_START") && !css.includes("safe-area-inset-top")) {
        fs.writeFileSync(cssPath, `${css.trimEnd()}\n\n${safeAreaSnippet}\n`, "utf-8");
        pushLog("info", `Regras de safe-area mobile adicionadas em ${path.relative(rootPath, cssPath)}.`);
      }
      break;
    } catch {
      // Ignore
    }
  }
}

function syncStaticFilesToWww(rootPath: string, webDir: string) {
  const destDir = resolveSafeChild(rootPath, webDir);
  if (fs.existsSync(destDir)) {
    fs.rmSync(destDir, { recursive: true, force: true });
  }
  fs.mkdirSync(destDir, { recursive: true });

  const skipEntries = new Set([
    "node_modules",
    ".git",
    ".gradle",
    ".idea",
    "android",
    "ios",
    "www",
    "dist",
    "build",
    "package.json",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "capacitor.config.json",
    "capacitor.config.ts",
    "project_map.json",
    "README.md",
    "README-STARTUP.md",
  ]);

  const copyRecursive = (src: string, target: string) => {
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
      if (src === rootPath && skipEntries.has(entry.name)) continue;
      if (entry.name === "node_modules" || entry.name === ".git") continue;

      const srcItem = path.join(src, entry.name);
      const dstItem = path.join(target, entry.name);

      if (entry.isDirectory()) {
        fs.mkdirSync(dstItem, { recursive: true });
        copyRecursive(srcItem, dstItem);
      } else if (entry.isFile()) {
        fs.copyFileSync(srcItem, dstItem);
      }
    }
  };

  copyRecursive(rootPath, destDir);

  // Ensure www/index.html explicitly links styles.css and script.js when created in IDE sandbox mode
  const wwwHtmlPath = path.join(destDir, "index.html");
  if (fs.existsSync(wwwHtmlPath)) {
    let html = fs.readFileSync(wwwHtmlPath, "utf-8");
    const hasStylesCss = fs.existsSync(path.join(destDir, "styles.css"));
    const hasScriptJs = fs.existsSync(path.join(destDir, "script.js"));

    if (hasStylesCss && !/href=["'](?:\.\/)?styles\.css["']/i.test(html) && /<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `  <link rel="stylesheet" href="./styles.css" />\n  </head>`);
    }
    if (hasScriptJs && !/src=["'](?:\.\/)?script\.js["']/i.test(html) && /<\/body>/i.test(html)) {
      html = html.replace(/<\/body>/i, `  <script src="./script.js"></script>\n  </body>`);
    }
    fs.writeFileSync(wwwHtmlPath, html, "utf-8");
  }

  pushLog("info", `Arquivos estáticos copiados para "${webDir}/" com sucesso.`);
}

function ensureMaterializedWorkspace(appName: string, files?: Record<string, string>): WorkspaceAnalysis {
  const existing = getActiveWorkspace();
  if (existing) {
    if (files) {
      for (const [rel, content] of Object.entries(files)) {
        if (typeof content !== "string") continue;
        try {
          const target = resolveSafeChild(existing.rootPath, rel);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, content, "utf-8");
        } catch {
          // Ignore invalid paths
        }
      }
    }
    return existing;
  }

  if (!files || Object.keys(files).length === 0) {
    throw new Error("Nenhum arquivo de projeto disponível para converter para Android.");
  }

  stopActiveProcess();

  const root = getManagedWorkspacesRoot();
  const slug = sanitizeSlug(appName);
  const id = `${slug}-android-${Date.now().toString(36)}`;
  const workspaceDir = path.join(root, id);
  fs.mkdirSync(workspaceDir, { recursive: true });

  for (const [rel, content] of Object.entries(files)) {
    if (typeof content !== "string") continue;
    const normalizedRel = rel.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedRel) continue;
    const target = resolveSafeChild(workspaceDir, normalizedRel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf-8");
  }

  const pkgPath = path.join(workspaceDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    const pkg = {
      name: slug || "meu-app-android",
      version: "1.0.0",
      private: true,
      description: `${appName} — App Android empacotado via Capacitor`,
      scripts: {
        "cap:sync": "npx cap sync android",
      },
    };
    fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2), "utf-8");
  }

  const analysis = analyzeDirectory(workspaceDir, id, "managed", appName);
  analysis.totalFilesCount = Object.keys(files).length;
  setActiveWorkspace(analysis, "idle");
  pushLog("info", `Workspace Android inicializado em ${workspaceDir}`);
  return analysis;
}

export async function prepareCapacitorAndroid(params: AndroidPrepareParams): Promise<{
  analysis: WorkspaceAnalysis;
  files: Record<string, string>;
  env: AndroidEnvironmentInfo;
}> {
  if (!isCommandAvailable("npm")) {
    throw new Error("npm não foi encontrado no PATH do sistema.");
  }

  const appName = (params.appName || "").trim() || "Meu App";
  const appId = toValidAndroidAppId(params.appId, appName);

  const ws = ensureMaterializedWorkspace(appName, params.files);
  const rootPath = ws.rootPath;

  stopActiveProcess();
  setRuntimeStatus("installing");

  try {
    // Ensure package.json exists even on imported static-html folders
    const pkgPath = path.join(rootPath, "package.json");
    if (!fs.existsSync(pkgPath)) {
      const slug = sanitizeSlug(appName);
      fs.writeFileSync(
        pkgPath,
        JSON.stringify(
          {
            name: slug || "meu-app-android",
            version: "1.0.0",
            private: true,
            scripts: {
              "cap:sync": "npx cap sync android",
            },
          },
          null,
          2
        ),
        "utf-8"
      );
    }

    ensureViewportAndSafeArea(rootPath, params.adjustSafeArea !== false);

    // Determine webDir
    const refreshedBeforeCap = analyzeDirectory(rootPath, ws.workspaceId, ws.mode, ws.projectName, ws.warnings);
    const hasBuildScript = Boolean(refreshedBeforeCap.scripts?.build);
    const webDir =
      (params.webDir && params.webDir.trim()) ||
      (refreshedBeforeCap.framework === "vite"
        ? "dist"
        : refreshedBeforeCap.framework === "cra"
        ? "build"
        : refreshedBeforeCap.framework === "nextjs"
        ? "out"
        : hasBuildScript
        ? "dist"
        : "www");

    // Write capacitor.config.json (pure local asset mode -> ZERO browser URL bar!)
    const capConfigPath = path.join(rootPath, "capacitor.config.json");
    const capConfig = {
      appId,
      appName,
      webDir,
      server: {
        androidScheme: "https",
      },
      android: {
        allowMixedContent: true,
      },
    };
    fs.writeFileSync(capConfigPath, JSON.stringify(capConfig, null, 2), "utf-8");
    pushLog("info", `capacitor.config.json gravado (appId: ${appId}, webDir: ${webDir}, modo offline sem barra de URL).`);

    // Ensure existing dependencies are installed first if missing (for imported bundler projects)
    if (refreshedBeforeCap.missingCount > 0) {
      pushLog("info", `> Instalando dependências base do projeto (${refreshedBeforeCap.missingCount} faltando)...`);
      let baseRes = await runProcessStreaming("npm", ["install"], rootPath);
      if (baseRes.code !== 0 && /ERESOLVE|unable to resolve dependency tree|peer dep/i.test(baseRes.output)) {
        pushLog("warn", `Tentando novamente com --legacy-peer-deps...`);
        baseRes = await runProcessStreaming("npm", ["install", "--legacy-peer-deps"], rootPath);
      }
      if (baseRes.code !== 0) {
        throw new Error(`Falha ao instalar dependências do projeto (código ${baseRes.code}).`);
      }
    }

    // Install Capacitor packages if not present
    const capPackages = ["@capacitor/core", "@capacitor/cli", "@capacitor/android"];
    const missingCap = capPackages.filter(
      (pkg) => !fs.existsSync(path.join(rootPath, "node_modules", ...pkg.split("/")))
    );
    if (missingCap.length > 0) {
      pushLog("info", `> Instalando Capacitor (${missingCap.join(", ")})...`);
      let capInstall = await runProcessStreaming("npm", ["install", ...missingCap], rootPath);
      if (
        capInstall.code !== 0 &&
        /ERESOLVE|unable to resolve dependency tree|peer dep/i.test(capInstall.output)
      ) {
        pushLog("warn", `Conflito de peerDependencies detectado. Tentando com --legacy-peer-deps...`);
        capInstall = await runProcessStreaming(
          "npm",
          ["install", "--legacy-peer-deps", ...missingCap],
          rootPath
        );
      }
      if (capInstall.code !== 0) {
        throw new Error(`Erro ao instalar pacotes do Capacitor (código ${capInstall.code}).`);
      }
    }

    // Build web assets or sync static folder to www/
    if (hasBuildScript && webDir !== "www") {
      pushLog("info", `> Gerando build web ("npm run build") para "${webDir}/"...`);
      const buildRes = await runProcessStreaming("npm", ["run", "build"], rootPath);
      if (buildRes.code !== 0) {
        throw new Error(`"npm run build" falhou com código ${buildRes.code}. Verifique o Console.`);
      }
      const builtDir = resolveSafeChild(rootPath, webDir);
      if (!fs.existsSync(builtDir)) {
        throw new Error(
          `O build concluiu, mas a pasta "${webDir}" não foi encontrada. Confira o webDir configurado.`
        );
      }
    } else {
      syncStaticFilesToWww(rootPath, webDir);
    }

    // Add Android platform if not yet generated
    const androidDir = path.join(rootPath, "android");
    if (!fs.existsSync(androidDir)) {
      pushLog("info", `> Criando projeto nativo Android ("npx cap add android")...`);
      const addRes = await runProcessStreaming("npx", ["--no-install", "cap", "add", "android"], rootPath);
      if (addRes.code !== 0) {
        throw new Error(`"npx cap add android" falhou com código ${addRes.code}.`);
      }
    }

    // Sync web build into android/app/src/main/assets/public
    pushLog("info", `> Sincronizando app web com Android ("npx cap sync android")...`);
    const syncRes = await runProcessStreaming("npx", ["--no-install", "cap", "sync", "android"], rootPath);
    if (syncRes.code !== 0) {
      throw new Error(`"npx cap sync android" falhou com código ${syncRes.code}.`);
    }

    const { files: updatedFiles, warnings: readWarnings } = readWorkspaceFiles(rootPath);
    const finalAnalysis = analyzeDirectory(
      rootPath,
      ws.workspaceId,
      ws.mode,
      appName,
      [...ws.warnings, ...readWarnings]
    );
    finalAnalysis.totalFilesCount = Object.keys(updatedFiles).length;

    setActiveWorkspace(finalAnalysis, "idle");
    pushLog("info", `Projeto Android (Capacitor) pronto em "${androidDir}"!`);

    return {
      analysis: finalAnalysis,
      files: updatedFiles,
      env: getAndroidEnvironment(appName),
    };
  } catch (err) {
    setRuntimeStatus("error");
    pushStatus();
    throw err;
  }
}

export async function syncCapacitorAndroid(): Promise<{
  analysis: WorkspaceAnalysis;
  files: Record<string, string>;
  env: AndroidEnvironmentInfo;
}> {
  const ws = getActiveWorkspace();
  if (!ws) {
    throw new Error("Nenhum projeto aberto para sincronizar com o Android.");
  }

  const rootPath = ws.rootPath;
  const capConfigPath = path.join(rootPath, "capacitor.config.json");
  if (!fs.existsSync(capConfigPath)) {
    throw new Error("capacitor.config.json não encontrado. Gere o projeto Android primeiro.");
  }

  let webDir = "www";
  try {
    const cfg = JSON.parse(fs.readFileSync(capConfigPath, "utf-8"));
    if (cfg?.webDir) webDir = String(cfg.webDir);
  } catch {
    // Use default
  }

  setRuntimeStatus("installing");
  try {
    if (ws.scripts?.build && webDir !== "www") {
      pushLog("info", `> Atualizando build web ("npm run build")...`);
      const buildRes = await runProcessStreaming("npm", ["run", "build"], rootPath);
      if (buildRes.code !== 0) {
        throw new Error(`"npm run build" falhou com código ${buildRes.code}.`);
      }
    } else {
      syncStaticFilesToWww(rootPath, webDir);
    }

    pushLog("info", `> Sincronizando alterações com Android ("npx cap sync android")...`);
    const syncRes = await runProcessStreaming("npx", ["--no-install", "cap", "sync", "android"], rootPath);
    if (syncRes.code !== 0) {
      throw new Error(`"npx cap sync android" falhou com código ${syncRes.code}.`);
    }

    const { files: updatedFiles } = readWorkspaceFiles(rootPath);
    const refreshed = analyzeDirectory(rootPath, ws.workspaceId, ws.mode, ws.projectName, ws.warnings);
    refreshed.totalFilesCount = Object.keys(updatedFiles).length;
    setActiveWorkspace(refreshed, "idle");

    pushLog("info", `Sincronização Web -> Android concluída!`);
    return { analysis: refreshed, files: updatedFiles, env: getAndroidEnvironment(ws.projectName) };
  } catch (err) {
    setRuntimeStatus("error");
    throw err;
  }
}

export async function buildAndroidApk(): Promise<{
  apkPath: string;
  sizeBytes: number;
  fileName: string;
  env: AndroidEnvironmentInfo;
}> {
  const ws = getActiveWorkspace();
  if (!ws) {
    throw new Error("Nenhum projeto Android aberto.");
  }

  const androidDir = path.join(ws.rootPath, "android");
  if (!fs.existsSync(androidDir)) {
    throw new Error("Pasta android/ não encontrada. Gere o projeto Capacitor primeiro.");
  }

  const java = detectJava();
  if (!java.installed) {
    throw new Error(
      "Java JDK (17+) não encontrado no PATH do computador. Instale o JDK 17 ou o Android Studio para compilar o APK localmente."
    );
  }

  const sdkPath = detectAndroidSdkPath();
  if (!sdkPath) {
    throw new Error(
      "Android SDK não encontrado (verifique ANDROID_HOME ou instale via Android Studio). Você ainda pode abrir a pasta android/ diretamente no Android Studio."
    );
  }

  // Ensure android/local.properties points to detected SDK
  const localPropsPath = path.join(androidDir, "local.properties");
  const escapedSdk = sdkPath.replace(/\\/g, "\\\\").replace(/:/g, "\\:");
  fs.writeFileSync(localPropsPath, `sdk.dir=${escapedSdk}\n`, "utf-8");

  const gradlewName = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
  const gradlewFull = path.join(androidDir, process.platform === "win32" ? "gradlew.bat" : "gradlew");
  if (!fs.existsSync(gradlewFull)) {
    throw new Error("Gradle Wrapper (gradlew) não encontrado dentro da pasta android/.");
  }

  if (process.platform !== "win32") {
    try {
      fs.chmodSync(gradlewFull, 0o755);
    } catch {
      // Ignore chmod errors
    }
  }

  setRuntimeStatus("installing");
  pushLog("info", `> Compilando APK de Debug via Gradle (${gradlewName} assembleDebug)...`);
  pushLog("info", `> SDK Android: ${sdkPath}`);

  try {
    const res = await runProcessStreaming(gradlewName, ["assembleDebug"], androidDir, {
      ANDROID_HOME: sdkPath,
      ANDROID_SDK_ROOT: sdkPath,
    });

    if (res.code !== 0) {
      throw new Error(`Gradle assembleDebug falhou com código ${res.code}. Veja os detalhes no Console.`);
    }

    const apkPath = getBuiltApkPathForWorkspace(ws.rootPath);
    if (!apkPath) {
      throw new Error("O Gradle concluiu, mas o arquivo app-debug.apk não foi encontrado.");
    }

    const stat = fs.statSync(apkPath);
    setRuntimeStatus("idle");
    pushLog(
      "info",
      `APK gerado com sucesso! (${(stat.size / (1024 * 1024)).toFixed(2)} MB) em ${apkPath}`
    );

    return {
      apkPath,
      sizeBytes: stat.size,
      fileName: "app-debug.apk",
      env: getAndroidEnvironment(ws.projectName),
    };
  } catch (err) {
    setRuntimeStatus("error");
    throw err;
  }
}

export async function installApkOnDevice(): Promise<{ output: string }> {
  const ws = getActiveWorkspace();
  if (!ws) throw new Error("Nenhum projeto aberto.");

  const apkPath = getBuiltApkPathForWorkspace(ws.rootPath);
  if (!apkPath) {
    throw new Error("APK ainda não compilado. Execute 'Compilar APK de Debug' primeiro.");
  }

  const sdkPath = detectAndroidSdkPath();
  const adbCmd = resolveAdbExecutable(sdkPath);
  if (!adbCmd) {
    throw new Error("ADB não encontrado no sistema.");
  }

  const devices = listAdbDevices(adbCmd).filter((d) => d.state === "device");
  if (devices.length === 0) {
    throw new Error(
      "Nenhum celular Android ou emulador autorizado encontrado via ADB. Conecte via USB com Depuração USB ativada."
    );
  }

  pushLog("info", `> Instalando APK em ${devices[0].id} via ADB...`);
  const res = await runProcessStreaming(adbCmd, ["install", "-r", apkPath], ws.rootPath);
  if (res.code !== 0) {
    throw new Error(`adb install falhou com código ${res.code}.`);
  }
  pushLog("info", `APK instalado com sucesso no dispositivo ${devices[0].id}!`);
  return { output: res.output };
}

export function openAndroidInStudio(): { ok: boolean; message: string } {
  const ws = getActiveWorkspace();
  if (!ws) throw new Error("Nenhum projeto aberto.");
  const androidDir = path.join(ws.rootPath, "android");
  if (!fs.existsSync(androidDir)) {
    throw new Error("Pasta android/ não encontrada. Gere o projeto Capacitor primeiro.");
  }

  pushLog("info", `> Abrindo pasta android/ no Android Studio ("npx cap open android")...`);
  const child = spawn("npx", ["--no-install", "cap", "open", "android"], {
    cwd: ws.rootPath,
    shell: process.platform === "win32",
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  return {
    ok: true,
    message: "Comando enviado para abrir o Android Studio (se instalado no PC).",
  };
}
