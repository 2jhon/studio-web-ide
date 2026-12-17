import fs from "fs";
import path from "path";
import net from "net";
import { spawn, spawnSync, ChildProcess } from "child_process";
import type { Response } from "express";

export type DetectedFramework =
  | "vite"
  | "nextjs"
  | "cra"
  | "node-express"
  | "static-html"
  | "python"
  | "unknown";

export type PackageManagerType = "npm" | "pnpm" | "yarn" | "bun" | "pip" | "none";

export interface DetectedDependency {
  name: string;
  version: string;
  type: "dependency" | "devDependency";
  installed: boolean;
}

export interface WorkspaceAnalysis {
  workspaceId: string;
  projectName: string;
  rootPath: string;
  mode: "managed" | "local-path";
  framework: DetectedFramework;
  packageManager: PackageManagerType;
  detectedPackageManager?: PackageManagerType;
  availablePackageManagers?: PackageManagerType[];
  hasPackageJson: boolean;
  hasNodeModules: boolean;
  hasCapacitor?: boolean;
  hasAndroidDir?: boolean;
  dependencies: DetectedDependency[];
  missingCount: number;
  scripts: Record<string, string>;
  recommendedDevScript: string | null;
  totalFilesCount: number;
  warnings: string[];
}

export type RuntimeStatus = "idle" | "installing" | "running" | "error";

interface RuntimeState {
  workspace: WorkspaceAnalysis | null;
  status: RuntimeStatus;
  devPort: number | null;
  devUrl: string | null;
  activeProcess: ChildProcess | null;
  sseClients: Set<Response>;
  recentLogs: { level: "info" | "log" | "warn" | "error"; text: string; timestamp: number }[];
}

const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".gradle",
  ".idea",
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

const BINARY_OR_LOCK_EXTENSIONS = new Set([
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
  ".mp4",
  ".webm",
  ".mp3",
  ".wav",
  ".ogg",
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

const MAX_READ_FILES = 1000;
const MAX_SINGLE_FILE_BYTES = 512 * 1024; // 512 KB

const runtime: RuntimeState = {
  workspace: null,
  status: "idle",
  devPort: null,
  devUrl: null,
  activeProcess: null,
  sseClients: new Set(),
  recentLogs: [],
};

export function getManagedWorkspacesRoot(): string {
  const dir = path.resolve(process.cwd(), ".workspaces");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

interface PersistedWorkspaceMarker {
  mode: "managed" | "local-path";
  workspaceId: string;
  rootPath: string;
  packageManager?: PackageManagerType;
}

function getActiveMarkerPath(): string {
  return path.join(getManagedWorkspacesRoot(), ".active-workspace.json");
}

function saveActiveWorkspaceMarker(ws: WorkspaceAnalysis | null) {
  const markerPath = getActiveMarkerPath();
  try {
    if (!ws) {
      if (fs.existsSync(markerPath)) fs.unlinkSync(markerPath);
      return;
    }
    const payload: PersistedWorkspaceMarker = {
      mode: ws.mode,
      workspaceId: ws.workspaceId,
      rootPath: ws.rootPath,
      packageManager: ws.packageManager,
    };
    fs.writeFileSync(markerPath, JSON.stringify(payload, null, 2), "utf-8");
  } catch {
    // Ignore disk write issues
  }
}

function broadcastEvent(payload: Record<string, any>) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of runtime.sseClients) {
    try {
      client.write(data);
    } catch {
      runtime.sseClients.delete(client);
    }
  }
}

export function pushLog(level: "info" | "log" | "warn" | "error", text: string) {
  const entry = { level, text, timestamp: Date.now() };
  runtime.recentLogs.push(entry);
  if (runtime.recentLogs.length > 200) {
    runtime.recentLogs.shift();
  }
  broadcastEvent({ type: "log", ...entry });
}

export function pushStatus() {
  broadcastEvent({
    type: "status",
    status: runtime.status,
    devPort: runtime.devPort,
    devUrl: runtime.devUrl,
    workspace: runtime.workspace,
  });
}

export function getActiveWorkspace(): WorkspaceAnalysis | null {
  return runtime.workspace;
}

export function getActiveDevServerPort(): number | null {
  return runtime.status === "running" ? runtime.devPort : null;
}

export function setActiveWorkspace(ws: WorkspaceAnalysis | null, status?: RuntimeStatus) {
  runtime.workspace = ws;
  if (status) {
    runtime.status = status;
  }
  pushStatus();
}

export function setRuntimeStatus(status: RuntimeStatus) {
  runtime.status = status;
  pushStatus();
}

function killProcessTree(proc: ChildProcess | null) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === "win32" && proc.pid) {
      spawn("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } else if (proc.pid) {
      try {
        process.kill(-proc.pid, "SIGTERM");
      } catch {
        proc.kill("SIGTERM");
      }
    }
  } catch {
    try {
      proc.kill("SIGKILL");
    } catch {
      // Ignore
    }
  }
}

export function stopActiveProcess() {
  if (runtime.activeProcess) {
    killProcessTree(runtime.activeProcess);
    runtime.activeProcess = null;
  }
  runtime.devPort = null;
  runtime.devUrl = null;
  if (runtime.status !== "idle") {
    runtime.status = "idle";
  }
  pushStatus();
}

export function closeWorkspace() {
  stopActiveProcess();
  runtime.workspace = null;
  runtime.recentLogs = [];
  saveActiveWorkspaceMarker(null);
  pushStatus();
}

const JS_PACKAGE_MANAGERS: PackageManagerType[] = ["npm", "pnpm", "yarn", "bun"];
const pmAvailabilityCache = new Map<string, boolean>();

export function isCommandAvailable(cmd: string): boolean {
  if (pmAvailabilityCache.has(cmd)) {
    return pmAvailabilityCache.get(cmd)!;
  }
  try {
    const res = spawnSync(cmd, ["--version"], {
      shell: process.platform === "win32",
      stdio: "ignore",
      timeout: 3000,
    });
    const ok = res.status === 0 && !res.error;
    pmAvailabilityCache.set(cmd, ok);
    return ok;
  } catch {
    pmAvailabilityCache.set(cmd, false);
    return false;
  }
}

function getAvailablePackageManagers(): PackageManagerType[] {
  return JS_PACKAGE_MANAGERS.filter((pm) => isCommandAvailable(pm));
}

export function decodeChildOutput(chunk: Buffer | string): string {
  if (typeof chunk === "string") return chunk;
  const utf8 = chunk.toString("utf-8");
  if (!utf8.includes("\uFFFD")) return utf8;

  if (process.platform === "win32") {
    try {
      const ibm850 = new TextDecoder("ibm850", { fatal: false }).decode(chunk);
      if (!ibm850.includes("\uFFFD")) return ibm850;
    } catch {
      // Fallback below
    }
    try {
      return new TextDecoder("windows-1252", { fatal: false }).decode(chunk);
    } catch {
      // Fallback below
    }
  }

  return chunk.toString("latin1");
}

function detectPackageManager(rootPath: string, hasPackageJson: boolean): PackageManagerType {
  if (!hasPackageJson) {
    if (fs.existsSync(path.join(rootPath, "requirements.txt"))) return "pip";
    return "none";
  }
  if (fs.existsSync(path.join(rootPath, "pnpm-lock.yaml"))) return "pnpm";
  if (fs.existsSync(path.join(rootPath, "yarn.lock"))) return "yarn";
  if (fs.existsSync(path.join(rootPath, "bun.lockb")) || fs.existsSync(path.join(rootPath, "bun.lock"))) return "bun";
  return "npm";
}

function checkPackageInstalled(rootPath: string, pkgName: string): boolean {
  const parts = pkgName.split("/");
  const pkgPath = path.join(rootPath, "node_modules", ...parts);
  return fs.existsSync(pkgPath);
}

export function analyzeDirectory(
  rootPath: string,
  workspaceId: string,
  mode: "managed" | "local-path",
  fallbackName?: string,
  baseWarnings: string[] = [],
  preferredPackageManager?: PackageManagerType
): WorkspaceAnalysis {
  const pkgJsonPath = path.join(rootPath, "package.json");
  const hasPackageJson = fs.existsSync(pkgJsonPath);
  const hasNodeModules = fs.existsSync(path.join(rootPath, "node_modules"));
  const detectedPackageManager = detectPackageManager(rootPath, hasPackageJson);
  const availablePackageManagers = hasPackageJson ? getAvailablePackageManagers() : [];

  const warnings: string[] = Array.from(
    new Set(
      baseWarnings.filter(
        (w) =>
          !w.startsWith("Lockfile de ") &&
          !w.startsWith("Nenhum gerenciador Node") &&
          !w.startsWith('Script "')
      )
    )
  );

  let packageManager: PackageManagerType = detectedPackageManager;
  if (hasPackageJson) {
    if (
      preferredPackageManager &&
      JS_PACKAGE_MANAGERS.includes(preferredPackageManager) &&
      availablePackageManagers.includes(preferredPackageManager)
    ) {
      packageManager = preferredPackageManager;
    } else if (
      JS_PACKAGE_MANAGERS.includes(detectedPackageManager) &&
      !availablePackageManagers.includes(detectedPackageManager)
    ) {
      const fallbackPm = availablePackageManagers.includes("npm")
        ? "npm"
        : availablePackageManagers[0] || "npm";
      packageManager = fallbackPm;
      if (availablePackageManagers.length > 0) {
        warnings.push(
          `Lockfile de "${detectedPackageManager}" detectado, porém "${detectedPackageManager}" não está instalado neste PC. Usando "${fallbackPm}" automaticamente.`
        );
      } else {
        warnings.push(
          `Nenhum gerenciador Node (npm/pnpm/yarn/bun) foi detectado no PATH do sistema.`
        );
      }
    }
  }

  let projectName = fallbackName || path.basename(rootPath) || "projeto-importado";
  let framework: DetectedFramework = "unknown";
  const dependencies: DetectedDependency[] = [];
  let scripts: Record<string, string> = {};
  let recommendedDevScript: string | null = null;

  if (hasPackageJson) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf-8"));
      if (pkg?.name) projectName = String(pkg.name);
      if (pkg?.scripts && typeof pkg.scripts === "object") {
        scripts = pkg.scripts;
      }

      const deps = pkg?.dependencies && typeof pkg.dependencies === "object" ? pkg.dependencies : {};
      const devDeps = pkg?.devDependencies && typeof pkg.devDependencies === "object" ? pkg.devDependencies : {};

      for (const [name, version] of Object.entries(deps)) {
        dependencies.push({
          name,
          version: String(version),
          type: "dependency",
          installed: hasNodeModules && checkPackageInstalled(rootPath, name),
        });
      }

      for (const [name, version] of Object.entries(devDeps)) {
        dependencies.push({
          name,
          version: String(version),
          type: "devDependency",
          installed: hasNodeModules && checkPackageInstalled(rootPath, name),
        });
      }

      const allDeps = { ...deps, ...devDeps };
      if (allDeps["next"]) framework = "nextjs";
      else if (allDeps["vite"]) framework = "vite";
      else if (allDeps["react-scripts"]) framework = "cra";
      else if (allDeps["express"] || allDeps["fastify"] || allDeps["koa"] || allDeps["hono"]) {
        framework = "node-express";
      }

      if (scripts.dev) recommendedDevScript = "dev";
      else if (scripts.start) recommendedDevScript = "start";
      else if (scripts.serve) recommendedDevScript = "serve";
      else if (scripts.preview) recommendedDevScript = "preview";

      if (
        recommendedDevScript &&
        /\bbunx?\b/i.test(scripts[recommendedDevScript] || "") &&
        !availablePackageManagers.includes("bun")
      ) {
        warnings.push(
          `Script "${recommendedDevScript}" referencia "bun", que não está instalado. Ao iniciar, a IDE executará via Node/npx automaticamente.`
        );
      }
    } catch (e: any) {
      warnings.push(`Falha ao ler package.json: ${e?.message || "JSON inválido"}`);
    }
  } else if (fs.existsSync(path.join(rootPath, "index.html"))) {
    framework = "static-html";
  } else if (fs.existsSync(path.join(rootPath, "requirements.txt"))) {
    framework = "python";
  }

  const missingCount = dependencies.filter((d) => !d.installed).length;
  const hasCapacitor =
    fs.existsSync(path.join(rootPath, "capacitor.config.json")) ||
    fs.existsSync(path.join(rootPath, "capacitor.config.ts")) ||
    dependencies.some((d) => d.name === "@capacitor/core" || d.name === "@capacitor/android");
  const hasAndroidDir =
    fs.existsSync(path.join(rootPath, "android", "build.gradle")) ||
    fs.existsSync(path.join(rootPath, "android", "app", "build.gradle")) ||
    fs.existsSync(path.join(rootPath, "android", "build.gradle.kts"));

  return {
    workspaceId,
    projectName,
    rootPath,
    mode,
    framework,
    packageManager,
    detectedPackageManager,
    availablePackageManagers,
    hasPackageJson,
    hasNodeModules,
    hasCapacitor,
    hasAndroidDir,
    dependencies,
    missingCount,
    scripts,
    recommendedDevScript,
    totalFilesCount: 0,
    warnings,
  };
}

export function readWorkspaceFiles(rootPath: string): {
  files: Record<string, string>;
  warnings: string[];
} {
  const files: Record<string, string> = {};
  const warnings: string[] = [];
  let count = 0;
  let truncated = false;

  const walk = (currentDir: string) => {
    if (truncated) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (truncated) break;
      if (IGNORED_DIRS.has(entry.name)) continue;

      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootPath, fullPath).split(path.sep).join("/");

      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (BINARY_OR_LOCK_EXTENSIONS.has(ext)) continue;

        try {
          const stat = fs.statSync(fullPath);
          if (stat.size > MAX_SINGLE_FILE_BYTES) {
            warnings.push(`Arquivo ignorado por exceder 512KB: ${relPath}`);
            continue;
          }
          const content = fs.readFileSync(fullPath, "utf-8");
          // Skip likely binary content containing null bytes
          if (content.includes("\u0000")) continue;

          files[relPath] = content;
          count++;
          if (count >= MAX_READ_FILES) {
            truncated = true;
            warnings.push(`Limite de ${MAX_READ_FILES} arquivos atingido na listagem do editor.`);
            break;
          }
        } catch {
          // Ignore unreadable files
        }
      }
    }
  };

  walk(rootPath);
  return { files, warnings };
}

export function sanitizeSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "projeto";
}

export function resolveSafeChild(rootDir: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const target = path.resolve(rootDir, cleanRel);
  const resolvedRoot = path.resolve(rootDir);
  if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) {
    throw new Error(`Caminho inválido fora do workspace: ${relativePath}`);
  }
  return target;
}

export function importUploadedWorkspace(
  projectName: string,
  incomingFiles: Record<string, string>,
  binaryAssets: Record<string, string> = {}
): { analysis: WorkspaceAnalysis; files: Record<string, string> } {
  closeWorkspace();

  const root = getManagedWorkspacesRoot();
  const id = `${sanitizeSlug(projectName)}-${Date.now().toString(36)}`;
  const workspaceDir = path.join(root, id);
  fs.mkdirSync(workspaceDir, { recursive: true });

  const warnings: string[] = [];
  const writtenFiles: Record<string, string> = {};
  let binaryCount = 0;

  for (const [relPath, content] of Object.entries(incomingFiles)) {
    if (typeof content !== "string") continue;
    const normalizedRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedRel) continue;
    const firstSeg = normalizedRel.split("/")[0];
    if (IGNORED_DIRS.has(firstSeg)) continue;

    try {
      const targetPath = resolveSafeChild(workspaceDir, normalizedRel);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, content, "utf-8");
      writtenFiles[normalizedRel] = content;
    } catch (e: any) {
      warnings.push(e?.message || `Não foi possível gravar ${normalizedRel}`);
    }
  }

  for (const [relPath, b64] of Object.entries(binaryAssets || {})) {
    if (typeof b64 !== "string" || !b64) continue;
    const normalizedRel = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalizedRel) continue;
    const firstSeg = normalizedRel.split("/")[0];
    if (IGNORED_DIRS.has(firstSeg)) continue;

    try {
      const targetPath = resolveSafeChild(workspaceDir, normalizedRel);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, Buffer.from(b64, "base64"));
      binaryCount++;
    } catch (e: any) {
      warnings.push(e?.message || `Não foi possível gravar asset ${normalizedRel}`);
    }
  }

  const analysis = analyzeDirectory(workspaceDir, id, "managed", projectName, warnings);
  analysis.totalFilesCount = Object.keys(writtenFiles).length + binaryCount;
  runtime.workspace = analysis;
  runtime.status = "idle";
  saveActiveWorkspaceMarker(analysis);
  pushLog(
    "info",
    `Projeto "${analysis.projectName}" importado (${Object.keys(writtenFiles).length} arquivos de código${
      binaryCount > 0 ? ` + ${binaryCount} assets` : ""
    }).`
  );
  if (analysis.detectedPackageManager && analysis.detectedPackageManager !== analysis.packageManager) {
    pushLog(
      "warn",
      `Gerenciador "${analysis.detectedPackageManager}" não encontrado no sistema; usando "${analysis.packageManager}".`
    );
  }
  pushStatus();

  return { analysis, files: writtenFiles };
}

export function setWorkspacePackageManager(pm: PackageManagerType): WorkspaceAnalysis {
  if (!runtime.workspace) {
    throw new Error("Nenhum projeto externo aberto no momento.");
  }
  if (!JS_PACKAGE_MANAGERS.includes(pm)) {
    throw new Error(`Gerenciador inválido: ${pm}`);
  }
  if (!isCommandAvailable(pm)) {
    throw new Error(`"${pm}" não está instalado no PATH deste computador.`);
  }
  const ws = runtime.workspace;
  const refreshed = analyzeDirectory(
    ws.rootPath,
    ws.workspaceId,
    ws.mode,
    ws.projectName,
    ws.warnings,
    pm
  );
  refreshed.totalFilesCount = ws.totalFilesCount;
  runtime.workspace = refreshed;
  saveActiveWorkspaceMarker(refreshed);
  pushLog("info", `Gerenciador de pacotes alterado para "${pm}".`);
  pushStatus();
  return refreshed;
}

export function openLocalWorkspace(dirPath: string): {
  analysis: WorkspaceAnalysis;
  files: Record<string, string>;
} {
  const resolved = path.resolve(dirPath.trim());
  if (!fs.existsSync(resolved)) {
    throw new Error(`Pasta não encontrada: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`O caminho informado não é uma pasta: ${resolved}`);
  }

  closeWorkspace();

  const id = `local-${Date.now().toString(36)}`;
  const { files, warnings } = readWorkspaceFiles(resolved);
  const analysis = analyzeDirectory(resolved, id, "local-path", path.basename(resolved), warnings);
  analysis.totalFilesCount = Object.keys(files).length;
  runtime.workspace = analysis;
  runtime.status = "idle";
  saveActiveWorkspaceMarker(analysis);

  pushLog("info", `Pasta local aberta: ${resolved} (${analysis.totalFilesCount} arquivos).`);
  pushStatus();

  return { analysis, files };
}

export interface ManagedWorkspaceSummary {
  workspaceId: string;
  projectName: string;
  rootPath: string;
  framework: DetectedFramework;
  hasCapacitor: boolean;
  hasAndroidDir: boolean;
  updatedAt: number;
  isActive: boolean;
}

export function listManagedWorkspaces(): ManagedWorkspaceSummary[] {
  const root = getManagedWorkspacesRoot();
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: ManagedWorkspaceSummary[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const workspaceId = entry.name;
    const rootPath = path.join(root, workspaceId);

    let updatedAt = 0;
    try {
      updatedAt = fs.statSync(rootPath).mtimeMs;
    } catch {
      updatedAt = Date.now();
    }

    let projectName = workspaceId;
    let framework: DetectedFramework = "unknown";

    const pkgPath = path.join(rootPath, "package.json");
    const mapPath = path.join(rootPath, "project_map.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
        if (pkg?.name) projectName = String(pkg.name);
        const allDeps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
        if (allDeps["next"]) framework = "nextjs";
        else if (allDeps["vite"]) framework = "vite";
        else if (allDeps["react-scripts"]) framework = "cra";
        else if (allDeps["express"] || allDeps["fastify"] || allDeps["koa"] || allDeps["hono"]) {
          framework = "node-express";
        } else if (fs.existsSync(path.join(rootPath, "index.html"))) {
          framework = "static-html";
        }
      } catch {
        // Ignore malformed package.json
      }
    } else if (fs.existsSync(path.join(rootPath, "index.html"))) {
      framework = "static-html";
    }

    if (fs.existsSync(mapPath)) {
      try {
        const map = JSON.parse(fs.readFileSync(mapPath, "utf-8"));
        if (map?.projectName) projectName = String(map.projectName);
      } catch {
        // Ignore
      }
    }

    const hasCapacitor =
      fs.existsSync(path.join(rootPath, "capacitor.config.json")) ||
      fs.existsSync(path.join(rootPath, "capacitor.config.ts"));
    const hasAndroidDir =
      fs.existsSync(path.join(rootPath, "android", "build.gradle")) ||
      fs.existsSync(path.join(rootPath, "android", "app", "build.gradle")) ||
      fs.existsSync(path.join(rootPath, "android", "build.gradle.kts"));

    const isActive =
      runtime.workspace?.workspaceId === workspaceId ||
      runtime.workspace?.rootPath === rootPath;

    results.push({
      workspaceId,
      projectName,
      rootPath,
      framework,
      hasCapacitor,
      hasAndroidDir,
      updatedAt,
      isActive,
    });
  }

  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function openManagedWorkspace(workspaceId: string): {
  analysis: WorkspaceAnalysis;
  files: Record<string, string>;
} {
  const root = getManagedWorkspacesRoot();
  const cleanId = workspaceId.trim();
  if (!cleanId || cleanId.includes("/") || cleanId.includes("\\") || cleanId.includes("..")) {
    throw new Error("ID de workspace inválido.");
  }
  const targetDir = resolveSafeChild(root, cleanId);
  if (!fs.existsSync(targetDir) || !fs.statSync(targetDir).isDirectory()) {
    throw new Error("Pasta do projeto não encontrada em .workspaces.");
  }

  closeWorkspace();

  const { files, warnings } = readWorkspaceFiles(targetDir);
  const analysis = analyzeDirectory(targetDir, cleanId, "managed", cleanId, warnings);
  analysis.totalFilesCount = Object.keys(files).length;
  runtime.workspace = analysis;
  runtime.status = "idle";
  saveActiveWorkspaceMarker(analysis);

  pushLog("info", `Projeto "${analysis.projectName}" reaberto (${analysis.totalFilesCount} arquivos).`);
  pushStatus();

  return { analysis, files };
}

export function restoreActiveWorkspace(): WorkspaceAnalysis | null {
  const markerPath = getActiveMarkerPath();
  if (!fs.existsSync(markerPath)) return null;
  try {
    const raw = fs.readFileSync(markerPath, "utf-8");
    const marker = JSON.parse(raw) as PersistedWorkspaceMarker;
    if (!marker || !marker.rootPath || !fs.existsSync(marker.rootPath)) {
      saveActiveWorkspaceMarker(null);
      return null;
    }

    const { files, warnings } = readWorkspaceFiles(marker.rootPath);
    const analysis = analyzeDirectory(
      marker.rootPath,
      marker.workspaceId || path.basename(marker.rootPath),
      marker.mode === "local-path" ? "local-path" : "managed",
      path.basename(marker.rootPath),
      warnings,
      marker.packageManager
    );
    analysis.totalFilesCount = Object.keys(files).length;
    runtime.workspace = analysis;
    runtime.status = "idle";
    pushLog("info", `Workspace "${analysis.projectName}" restaurado automaticamente.`);
    pushStatus();
    return analysis;
  } catch {
    saveActiveWorkspaceMarker(null);
    return null;
  }
}

export function getActiveWorkspaceFiles(): Record<string, string> | null {
  if (!runtime.workspace || !fs.existsSync(runtime.workspace.rootPath)) {
    return null;
  }
  const { files } = readWorkspaceFiles(runtime.workspace.rootPath);
  return files;
}

export function deleteManagedWorkspace(workspaceId: string): {
  deleted: boolean;
  wasActive: boolean;
} {
  const root = getManagedWorkspacesRoot();
  const cleanId = workspaceId.trim();
  if (!cleanId || cleanId.includes("/") || cleanId.includes("\\") || cleanId.includes("..")) {
    throw new Error("ID de workspace inválido.");
  }
  const targetDir = resolveSafeChild(root, cleanId);
  if (!fs.existsSync(targetDir)) {
    return { deleted: false, wasActive: false };
  }

  const wasActive =
    runtime.workspace?.workspaceId === cleanId ||
    runtime.workspace?.rootPath === targetDir;

  if (wasActive) {
    closeWorkspace();
  }

  fs.rmSync(targetDir, { recursive: true, force: true });
  pushLog("info", `Workspace "${cleanId}" excluído do disco.`);
  return { deleted: true, wasActive };
}

export function syncFilesToActiveWorkspace(updatedFiles: Record<string, string>) {
  if (!runtime.workspace) return;
  const rootDir = runtime.workspace.rootPath;
  for (const [relPath, content] of Object.entries(updatedFiles)) {
    if (typeof content !== "string") continue;
    try {
      const target = resolveSafeChild(rootDir, relPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content, "utf-8");
    } catch {
      // Ignore invalid paths
    }
  }
}

export function deleteFileInActiveWorkspace(relPath: string) {
  if (!runtime.workspace) return;
  try {
    const target = resolveSafeChild(runtime.workspace.rootPath, relPath);
    if (fs.existsSync(target)) {
      fs.unlinkSync(target);
    }
  } catch {
    // Ignore
  }
}

export function renameFileInActiveWorkspace(oldRelPath: string, newRelPath: string) {
  if (!runtime.workspace) return;
  try {
    const oldTarget = resolveSafeChild(runtime.workspace.rootPath, oldRelPath);
    const newTarget = resolveSafeChild(runtime.workspace.rootPath, newRelPath);
    if (fs.existsSync(oldTarget)) {
      fs.mkdirSync(path.dirname(newTarget), { recursive: true });
      fs.renameSync(oldTarget, newTarget);
    }
  } catch {
    // Ignore
  }
}

function findFreePort(startPort = 3101): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryPort = (port: number) => {
      if (port > 3200) {
        reject(new Error("Nenhuma porta livre encontrada entre 3101 e 3200."));
        return;
      }
      const srv = net.createServer();
      srv.unref();
      srv.on("error", () => tryPort(port + 1));
      srv.listen(port, "127.0.0.1", () => {
        srv.close(() => resolve(port));
      });
    };
    tryPort(startPort);
  });
}

function getPmCommand(pm: PackageManagerType): string {
  if (pm === "pnpm") return "pnpm";
  if (pm === "yarn") return "yarn";
  if (pm === "bun") return "bun";
  return "npm";
}

function spawnInstallAttempt(
  pm: string,
  args: string[],
  cwd: string
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(pm, args, {
      cwd,
      shell: process.platform === "win32",
      detached: process.platform !== "win32",
      env: { ...process.env, FORCE_COLOR: "0" },
    });

    runtime.activeProcess = child;
    let combinedOutput = "";

    child.stdout?.on("data", (chunk) => {
      const text = decodeChildOutput(chunk);
      combinedOutput += text;
      const lines = text.split(/\r?\n/).filter(Boolean);
      for (const line of lines) pushLog("log", line);
    });

    child.stderr?.on("data", (chunk) => {
      const text = decodeChildOutput(chunk);
      combinedOutput += text;
      const lines = text.split(/\r?\n/).filter(Boolean);
      for (const line of lines) pushLog("warn", line);
    });

    child.on("error", (err) => {
      runtime.activeProcess = null;
      reject(err);
    });

    child.on("close", (code) => {
      runtime.activeProcess = null;
      resolve({ code, output: combinedOutput });
    });
  });
}

export async function runInstallDependencies(options?: {
  packageManager?: PackageManagerType;
  legacyPeerDeps?: boolean;
}): Promise<WorkspaceAnalysis> {
  if (!runtime.workspace) {
    throw new Error("Nenhum projeto externo aberto no momento.");
  }

  const ws = runtime.workspace;
  if (!ws.hasPackageJson) {
    throw new Error("Este projeto não possui package.json para instalar dependências npm.");
  }

  let effectivePm = options?.packageManager || ws.packageManager;
  if (!JS_PACKAGE_MANAGERS.includes(effectivePm) || !isCommandAvailable(effectivePm)) {
    if (isCommandAvailable("npm")) {
      if (effectivePm !== "npm") {
        pushLog(
          "warn",
          `Gerenciador "${effectivePm}" não encontrado no sistema. Fazendo fallback automático para "npm".`
        );
      }
      effectivePm = "npm";
    } else {
      throw new Error(
        `Gerenciador "${effectivePm}" não está instalado e "npm" também não foi encontrado no PATH.`
      );
    }
  }

  stopActiveProcess();
  runtime.status = "installing";
  pushStatus();

  const pm = getPmCommand(effectivePm);
  const args = ["install"];
  if (effectivePm === "npm" && options?.legacyPeerDeps) {
    args.push("--legacy-peer-deps");
  }

  pushLog("info", `> Executando "${pm} ${args.join(" ")}" em ${ws.rootPath}...`);

  try {
    let result = await spawnInstallAttempt(pm, args, ws.rootPath);

    if (
      result.code !== 0 &&
      effectivePm === "npm" &&
      !options?.legacyPeerDeps &&
      /ERESOLVE|unable to resolve dependency tree|peer dep/i.test(result.output)
    ) {
      pushLog(
        "warn",
        `Conflito de peerDependencies (ERESOLVE) detectado. Tentando novamente com "npm install --legacy-peer-deps"...`
      );
      result = await spawnInstallAttempt(pm, ["install", "--legacy-peer-deps"], ws.rootPath);
    }

    const refreshed = analyzeDirectory(
      ws.rootPath,
      ws.workspaceId,
      ws.mode,
      ws.projectName,
      ws.warnings,
      effectivePm
    );
    refreshed.totalFilesCount = ws.totalFilesCount;
    runtime.workspace = refreshed;

    if (result.code === 0) {
      runtime.status = "idle";
      pushLog(
        "info",
        `Instalação concluída com sucesso! (${refreshed.dependencies.length} dependências verificadas).`
      );
      pushStatus();
      return refreshed;
    }

    runtime.status = "error";
    pushLog("error", `${pm} install encerrou com código ${result.code}.`);
    pushStatus();
    throw new Error(`${pm} install falhou com código ${result.code}. Veja o console para detalhes.`);
  } catch (err: any) {
    runtime.status = "error";
    if (!err?.message?.includes("falhou com código")) {
      pushLog("error", `Erro ao executar ${pm}: ${err?.message || "Erro desconhecido"}`);
    }
    pushStatus();
    throw err;
  }
}

function probeHostPort(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, 600);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.end();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}

async function probeLocalPort(port: number): Promise<boolean> {
  if (await probeHostPort(port, "127.0.0.1")) return true;
  if (await probeHostPort(port, "::1")) return true;
  return false;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function ensureManagedWorkspaceUsesEnvPort(
  ws: WorkspaceAnalysis,
  idePort: number,
  targetPort: number,
  rawScriptCmd: string
): string[] {
  if (ws.mode !== "managed") return [];

  const candidateSet = new Set<string>([
    "server.ts",
    "server.js",
    "server.mjs",
    "server.cjs",
    "index.ts",
    "index.js",
    "index.mjs",
    "index.cjs",
    "app.ts",
    "app.js",
    "src/server.ts",
    "src/server.js",
    "src/server.mjs",
    "src/index.ts",
    "src/index.js",
    "src/app.ts",
    "src/app.js",
  ]);

  const scriptFileMatches = rawScriptCmd.match(/[A-Za-z0-9_./\\-]+\.(?:ts|js|mjs|cjs)/g) || [];
  for (const match of scriptFileMatches) {
    const cleaned = match.replace(/^[./\\]+/, "").replace(/\\/g, "/");
    if (cleaned) candidateSet.add(cleaned);
  }

  const portStr = escapeRegExp(String(idePort));
  const declRegex = new RegExp(
    `^([ \\t]*(?:export[ \\t]+)?(?:const|let|var)[ \\t]+(?:PORT|port|SERVER_PORT|APP_PORT)(?:[ \\t]*:[ \\t]*number)?[ \\t]*=[ \\t]*)${portStr}(?=[ \\t]*(?:;|\\/\\/|\\/\\*|$))`,
    "gm"
  );
  const listenArgRegex = new RegExp(`(\\.listen\\([ \\t]*)${portStr}(?=[ \\t]*[,)])`, "g");
  const listenObjRegex = new RegExp(`(\\.listen\\(\\s*\\{[^}]*?\\bport\\s*:\\s*)${portStr}(?=\\s*[,}])`, "g");

  const adaptedFiles: string[] = [];

  for (const relPath of candidateSet) {
    const absPath = path.resolve(ws.rootPath, relPath);
    if (!absPath.startsWith(path.resolve(ws.rootPath))) continue;
    if (!fs.existsSync(absPath)) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_SINGLE_FILE_BYTES) continue;

    const original = fs.readFileSync(absPath, "utf8");
    let updated = original;
    let changed = false;

    const nextDecl = updated.replace(declRegex, `$1Number(process.env.PORT) || ${idePort}`);
    if (nextDecl !== updated) {
      updated = nextDecl;
      changed = true;
    }

    const nextListenArg = updated.replace(listenArgRegex, `$1Number(process.env.PORT) || ${idePort}`);
    if (nextListenArg !== updated) {
      updated = nextListenArg;
      changed = true;
    }

    const nextListenObj = updated.replace(listenObjRegex, `$1Number(process.env.PORT) || ${idePort}`);
    if (nextListenObj !== updated) {
      updated = nextListenObj;
      changed = true;
    }

    if (changed) {
      fs.writeFileSync(absPath, updated, "utf8");
      adaptedFiles.push(relPath);
      pushLog(
        "info",
        `> Porta fixa ${idePort} detectada em ${relPath}; ajustado automaticamente para ler process.env.PORT (usando porta ${targetPort}).`
      );
    }
  }

  return adaptedFiles;
}

export async function startWorkspaceDevServer(): Promise<{
  port: number;
  url: string;
  workspace: WorkspaceAnalysis;
}> {
  if (!runtime.workspace) {
    throw new Error("Nenhum projeto externo aberto no momento.");
  }

  const ws = runtime.workspace;
  if (!ws.hasPackageJson || !ws.recommendedDevScript) {
    throw new Error("Nenhum script de execução (dev/start) encontrado no package.json.");
  }

  stopActiveProcess();

  const port = await findFreePort(3101);
  const idePort = Number(process.env.PORT) || 3000;
  const scriptName = ws.recommendedDevScript;
  const rawScriptCmd = ws.scripts[scriptName] || "";
  const bunAvailable = isCommandAvailable("bun");

  ensureManagedWorkspaceUsesEnvPort(ws, idePort, port, rawScriptCmd);

  const isDirectViteScript =
    /\bvite\b/i.test(rawScriptCmd) &&
    !/\b(concurrently|npm-run-all|run-p|run-s|nodemon|tsx|ts-node)\b/i.test(rawScriptCmd) &&
    !/server\.(ts|js|mjs|cjs)/i.test(rawScriptCmd);
  const isDirectNextScript =
    /\bnext\b/i.test(rawScriptCmd) &&
    !/\b(concurrently|npm-run-all|run-p|run-s|nodemon|tsx|ts-node)\b/i.test(rawScriptCmd) &&
    !/server\.(ts|js|mjs|cjs)/i.test(rawScriptCmd);

  let spawnCmd = getPmCommand(ws.packageManager);
  if (!isCommandAvailable(spawnCmd) && isCommandAvailable("npm")) {
    pushLog(
      "warn",
      `Gerenciador "${spawnCmd}" não está disponível; iniciando com "npm".`
    );
    spawnCmd = "npm";
  }

  let args: string[] = [];

  // Fallback for projects whose package.json script calls "bun"/"bunx" when Bun is not installed
  if (/\bbunx?\b/i.test(rawScriptCmd) && !bunAvailable) {
    if (isDirectViteScript && fs.existsSync(path.join(ws.rootPath, "node_modules", "vite"))) {
      spawnCmd = "npx";
      args = ["--no-install", "vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"];
      pushLog(
        "warn",
        `Script "${scriptName}" chama "bun" (${rawScriptCmd}), mas Bun não está instalado. Rodando Vite diretamente via npx.`
      );
    } else if (isDirectNextScript && fs.existsSync(path.join(ws.rootPath, "node_modules", "next"))) {
      spawnCmd = "npx";
      args = ["--no-install", "next", "dev", "-p", String(port), "-H", "127.0.0.1"];
      pushLog(
        "warn",
        `Script "${scriptName}" chama "bun" (${rawScriptCmd}), mas Bun não está instalado. Rodando Next.js diretamente via npx.`
      );
    }
  }

  if (args.length === 0) {
    if (spawnCmd === "npm") {
      args = ["run", scriptName];
      if (isDirectViteScript) {
        args.push("--", "--port", String(port), "--strictPort", "--host", "127.0.0.1");
      } else if (isDirectNextScript) {
        args.push("--", "-p", String(port), "-H", "127.0.0.1");
      }
    } else {
      args = [scriptName];
      if (isDirectViteScript) {
        args.push("--port", String(port), "--strictPort", "--host", "127.0.0.1");
      } else if (isDirectNextScript) {
        args.push("-p", String(port), "-H", "127.0.0.1");
      }
    }
  }

  pushLog("info", `> Iniciando servidor: ${spawnCmd} ${args.join(" ")} (porta alvo ${port})...`);

  const child = spawn(spawnCmd, args, {
    cwd: ws.rootPath,
    shell: process.platform === "win32",
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      HOSTNAME: "127.0.0.1",
      BROWSER: "none",
      FORCE_COLOR: "0",
    },
  });

  runtime.activeProcess = child;

  const startupOutputLines: string[] = [];
  let detectedPortFromLogs: number | null = null;
  let exitedEarly = false;
  let earlyExitCode: number | null = null;

  const inspectOutputLine = (line: string) => {
    startupOutputLines.push(line);
    if (startupOutputLines.length > 40) startupOutputLines.shift();
    const urlMatch = line.match(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{4,5})/i);
    if (urlMatch) {
      const candidate = Number(urlMatch[1]);
      if (candidate >= 1024 && candidate <= 65535 && candidate !== idePort) {
        detectedPortFromLogs = candidate;
      }
    }
  };

  child.stdout?.on("data", (chunk) => {
    const lines = decodeChildOutput(chunk).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      inspectOutputLine(line);
      pushLog("log", line);
    }
  });

  child.stderr?.on("data", (chunk) => {
    const lines = decodeChildOutput(chunk).split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      inspectOutputLine(line);
      pushLog("warn", line);
    }
  });

  child.on("close", (code) => {
    exitedEarly = true;
    earlyExitCode = code;
    if (runtime.activeProcess === child) {
      runtime.activeProcess = null;
      runtime.devPort = null;
      runtime.devUrl = null;
      runtime.status = code === 0 || code === null ? "idle" : "error";
      pushLog("info", `Servidor do projeto encerrado (código ${code ?? 0}).`);
      pushStatus();
    }
  });

  // Wait up to 22s until the target port (or detected port from logs) is actually listening
  let boundPort: number | null = null;
  const deadline = Date.now() + 22000;
  while (Date.now() < deadline) {
    if (exitedEarly || runtime.activeProcess !== child) {
      break;
    }
    if (await probeLocalPort(port)) {
      boundPort = port;
      break;
    }
    if (detectedPortFromLogs && detectedPortFromLogs !== port && (await probeLocalPort(detectedPortFromLogs))) {
      boundPort = detectedPortFromLogs;
      break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  if (exitedEarly || runtime.activeProcess !== child) {
    runtime.status = "error";
    runtime.devPort = null;
    runtime.devUrl = null;
    pushStatus();

    const fullLogText = startupOutputLines.join("\n");
    if (/EADDRINUSE/i.test(fullLogText)) {
      const portMatch = fullLogText.match(/EADDRINUSE[^:\n]*:(?:[^\d\n]*?)(\d{2,5})/i) ||
        fullLogText.match(/(?:0\.0\.0\.0|127\.0\.0\.1|localhost):(\d{2,5})/i);
      const conflictPort = portMatch ? Number(portMatch[1]) : idePort;
      if (conflictPort === idePort) {
        throw new Error(
          `Conflito de porta (EADDRINUSE): o projeto tentou usar a porta ${idePort}, que já está ocupada pela própria IDE. Altere o servidor do projeto para ler Number(process.env.PORT) || ${idePort} (em vez de fixar ${idePort}) e verifique se o arquivo .env não está sobrescrevendo PORT=${idePort}.`
        );
      }
      throw new Error(
        `A porta ${conflictPort} já está em uso por outro processo (EADDRINUSE). Feche o processo que está usando essa porta ou configure o projeto para usar process.env.PORT.`
      );
    }

    const tail = startupOutputLines.slice(-4).join(" | ");
    throw new Error(
      `O servidor encerrou ao iniciar (código ${earlyExitCode ?? "?"})${tail ? `: ${tail}` : ". Veja os detalhes no Console."}`
    );
  }

  if (!boundPort) {
    stopActiveProcess();
    runtime.status = "error";
    pushStatus();
    throw new Error(
      `O servidor não respondeu na porta ${port} após 22s. Verifique os logs no Console (ou se o script "${scriptName}" usa outra porta fixa).`
    );
  }

  const devUrl = `http://127.0.0.1:${boundPort}`;
  runtime.devPort = boundPort;
  runtime.devUrl = devUrl;
  runtime.status = "running";
  pushLog("info", `Servidor pronto e respondendo em ${devUrl} (Preview embutido via proxy).`);
  pushStatus();

  return { port: boundPort, url: devUrl, workspace: ws };
}

export function getWorkspaceState() {
  return {
    workspace: runtime.workspace,
    status: runtime.status,
    devPort: runtime.devPort,
    devUrl: runtime.devUrl,
    recentLogs: runtime.recentLogs,
  };
}

export function addSseClient(res: Response) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  runtime.sseClients.add(res);
  res.write(
    `data: ${JSON.stringify({
      type: "status",
      status: runtime.status,
      devPort: runtime.devPort,
      devUrl: runtime.devUrl,
      workspace: runtime.workspace,
    })}\n\n`
  );

  res.on("close", () => {
    runtime.sseClients.delete(res);
  });
}

process.on("exit", () => {
  if (runtime.activeProcess) killProcessTree(runtime.activeProcess);
});
process.on("SIGINT", () => {
  stopActiveProcess();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stopActiveProcess();
  process.exit(0);
});
