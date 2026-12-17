import os from "os";
import fs from "fs";
import { execFile } from "child_process";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export interface GpuMemoryStats {
  name: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
}

export interface OllamaModelMemoryInfo {
  name: string;
  sizeBytes: number;
  estimatedRamBytes: number;
  estimatedRamSaverBytes: number;
}

export interface LoadedOllamaModelInfo {
  name: string;
  sizeBytes: number;
  sizeVramBytes: number;
  expiresAt?: string;
}

export interface SystemProcessInfo {
  pid: number;
  name: string;
  memoryBytes: number;
  killable: boolean;
  protectedReason?: string;
}

export interface SystemResourceSnapshot {
  platform: string;
  totalRamBytes: number;
  freeRamBytes: number;
  usedRamBytes: number;
  usedPercent: number;
  gpu: GpuMemoryStats | null;
  ollamaReachable: boolean;
  ollamaModels: OllamaModelMemoryInfo[];
  loadedOllamaModels: LoadedOllamaModelInfo[];
  topProcesses: SystemProcessInfo[];
  timestamp: number;
}

const PROTECTED_SYSTEM_NAMES = new Set([
  "system",
  "idle",
  "system idle process",
  "registry",
  "memory compression",
  "smss",
  "csrss",
  "wininit",
  "services",
  "lsass",
  "svchost",
  "dwm",
  "winlogon",
  "explorer",
  "fontdrvhost",
  "audiodg",
  "conhost",
  "taskhostw",
  "sihost",
  "ctfmon",
  "runtimebroker",
  "searchindexer",
  "searchhost",
  "startmenuexperiencehost",
  "shellexperiencehost",
  "securityhealthservice",
  "msmpeng",
  "nissrv",
  "vmmem",
  "vmmemwsl",
  "wslservice",
  "spoolsv",
  "dashost",
  "dllhost",
  "systemd",
  "init",
  "kthreadd",
  "dbus-daemon",
  "xorg",
  "wayland",
]);

const PROTECTED_RUNTIME_NAMES = new Set([
  "node",
  "tsx",
  "esbuild",
  "ollama",
  "ollama_llama_server",
  "ollama app",
  "ollama-runner",
]);

const BROWSER_PROCESS_NAMES = new Set([
  "chrome",
  "msedge",
  "firefox",
  "brave",
  "opera",
  "vivaldi",
  "chromium",
  "safari",
]);

function normalizeProcName(name: string): string {
  return name.trim().toLowerCase().replace(/\.exe$/i, "");
}

function classifyProcessProtection(
  name: string,
  pid: number
): { killable: boolean; protectedReason?: string } {
  if (pid <= 4 || pid === process.pid || pid === process.ppid) {
    return { killable: false, protectedReason: "Processo da IDE / Kernel" };
  }

  const norm = normalizeProcName(name);
  if (PROTECTED_SYSTEM_NAMES.has(norm)) {
    return { killable: false, protectedReason: "Sistema Operacional" };
  }
  if (PROTECTED_RUNTIME_NAMES.has(norm) || norm.includes("ollama")) {
    return { killable: false, protectedReason: "IDE / Ollama" };
  }
  if (BROWSER_PROCESS_NAMES.has(norm)) {
    return {
      killable: false,
      protectedReason: "Navegador (pode fechar a janela da IDE)",
    };
  }

  return { killable: true };
}

function normalizeOllamaUrl(rawUrl?: string): string {
  const cleaned = (rawUrl || "http://127.0.0.1:11434")
    .trim()
    .replace(/\/v1\/chat\/completions\/?$/i, "")
    .replace(/\/v1\/?$/i, "")
    .replace(/\/api\/chat\/?$/i, "")
    .replace(/\/api\/tags\/?$/i, "")
    .replace(/\/+$/, "");

  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname === "localhost") {
      parsed.hostname = "127.0.0.1";
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return cleaned;
  }
}

async function fetchOllamaJson(baseUrl: string, path: string): Promise<any | null> {
  const normalized = normalizeOllamaUrl(baseUrl);
  const tryFetch = async (url: string) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2200);
    try {
      const res = await fetch(`${url}${path}`, { signal: controller.signal });
      if (!res.ok) return null;
      return await res.json();
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    return await tryFetch(normalized);
  } catch {
    if (normalized.includes("127.0.0.1")) {
      try {
        return await tryFetch(normalized.replace("127.0.0.1", "localhost"));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function getLinuxRamStats(): { total: number; free: number } {
  const fallbackTotal = os.totalmem();
  const fallbackFree = os.freemem();
  try {
    const raw = fs.readFileSync("/proc/meminfo", "utf8");
    const totalMatch = raw.match(/^MemTotal:\s+(\d+)\s+kB/m);
    const availMatch = raw.match(/^MemAvailable:\s+(\d+)\s+kB/m);
    const total = totalMatch ? Number(totalMatch[1]) * 1024 : fallbackTotal;
    const free = availMatch ? Number(availMatch[1]) * 1024 : fallbackFree;
    return { total, free };
  } catch {
    return { total: fallbackTotal, free: fallbackFree };
  }
}

async function getGpuStats(): Promise<GpuMemoryStats | null> {
  try {
    const { stdout } = await execFileAsync(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,memory.used,memory.free", "--format=csv,noheader,nounits"],
      { timeout: 1500 }
    );
    const firstLine = stdout.trim().split(/\r?\n/)[0];
    if (!firstLine) return null;
    const parts = firstLine.split(",").map((p) => p.trim());
    if (parts.length < 4) return null;
    const totalMb = Number(parts[1]);
    const usedMb = Number(parts[2]);
    const freeMb = Number(parts[3]);
    if (!Number.isFinite(totalMb) || totalMb <= 0) return null;
    return {
      name: parts[0],
      totalBytes: totalMb * 1024 * 1024,
      usedBytes: usedMb * 1024 * 1024,
      freeBytes: freeMb * 1024 * 1024,
    };
  } catch {
    return null;
  }
}

async function getTopProcesses(): Promise<SystemProcessInfo[]> {
  try {
    if (process.platform === "win32") {
      const { stdout } = await execFileAsync(
        "powershell",
        [
          "-NoProfile",
          "-Command",
          "Get-Process | Where-Object { $_.WorkingSet64 -gt 31457280 } | Sort-Object WorkingSet64 -Descending | Select-Object -First 28 Id,ProcessName,WorkingSet64 | ConvertTo-Json -Compress",
        ],
        { timeout: 3000 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) return [];
      const parsed = JSON.parse(trimmed);
      const rows: any[] = Array.isArray(parsed) ? parsed : [parsed];

      // Group or keep distinct top entries, prioritizing killable apps + visible resource hogs
      const results: SystemProcessInfo[] = [];
      for (const r of rows) {
        const pid = Number(r?.Id);
        const name = String(r?.ProcessName || "").trim();
        const memoryBytes = Number(r?.WorkingSet64 || 0);
        if (!pid || !name || memoryBytes <= 0) continue;
        const norm = normalizeProcName(name);
        if (norm === "memory compression" || norm === "idle" || norm === "system") continue;
        const protection = classifyProcessProtection(name, pid);
        results.push({
          pid,
          name,
          memoryBytes,
          killable: protection.killable,
          protectedReason: protection.protectedReason,
        });
      }
      return results.slice(0, 15);
    }

    const { stdout } = await execFileAsync("ps", ["-eo", "pid,rss,comm", "--sort=-rss"], {
      timeout: 2000,
    });
    const lines = stdout.trim().split(/\r?\n/).slice(1, 28);
    const results: SystemProcessInfo[] = [];
    for (const line of lines) {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const memoryBytes = Number(match[2]) * 1024;
      const name = match[3].trim();
      if (!pid || !name || memoryBytes < 20 * 1024 * 1024) continue;
      const protection = classifyProcessProtection(name, pid);
      results.push({
        pid,
        name,
        memoryBytes,
        killable: protection.killable,
        protectedReason: protection.protectedReason,
      });
    }
    return results.slice(0, 15);
  } catch {
    return [];
  }
}

export async function getSystemResourceSnapshot(ollamaUrl?: string): Promise<SystemResourceSnapshot> {
  const ram =
    process.platform === "linux"
      ? getLinuxRamStats()
      : { total: os.totalmem(), free: os.freemem() };
  const totalRamBytes = ram.total;
  const freeRamBytes = Math.min(ram.free, totalRamBytes);
  const usedRamBytes = Math.max(0, totalRamBytes - freeRamBytes);
  const usedPercent = totalRamBytes > 0 ? Math.round((usedRamBytes / totalRamBytes) * 100) : 0;

  const targetOllamaUrl = ollamaUrl || "http://127.0.0.1:11434";

  const [gpu, tagsData, psData, topProcesses] = await Promise.all([
    getGpuStats(),
    fetchOllamaJson(targetOllamaUrl, "/api/tags"),
    fetchOllamaJson(targetOllamaUrl, "/api/ps"),
    getTopProcesses(),
  ]);

  const ollamaReachable = Boolean(tagsData || psData);

  const ollamaModels: OllamaModelMemoryInfo[] = Array.isArray(tagsData?.models)
    ? tagsData.models
        .map((m: any) => {
          const name = String(m?.name || "").trim();
          const sizeBytes = Number(m?.size || 0);
          if (!name) return null;
          // Weights + runtime overhead + KV cache (12k ctx ~1.6GB vs 4k ctx ~0.6GB)
          const estimatedRamBytes =
            sizeBytes > 0 ? Math.round(sizeBytes * 1.12 + 1.5 * 1024 * 1024 * 1024) : 0;
          const estimatedRamSaverBytes =
            sizeBytes > 0 ? Math.round(sizeBytes * 1.06 + 0.6 * 1024 * 1024 * 1024) : 0;
          return {
            name,
            sizeBytes,
            estimatedRamBytes,
            estimatedRamSaverBytes,
          };
        })
        .filter((x: OllamaModelMemoryInfo | null): x is OllamaModelMemoryInfo => Boolean(x))
    : [];

  const loadedOllamaModels: LoadedOllamaModelInfo[] = Array.isArray(psData?.models)
    ? psData.models
        .map((m: any) => ({
          name: String(m?.name || m?.model || "").trim(),
          sizeBytes: Number(m?.size || 0),
          sizeVramBytes: Number(m?.size_vram || 0),
          expiresAt: m?.expires_at ? String(m.expires_at) : undefined,
        }))
        .filter((x: LoadedOllamaModelInfo) => Boolean(x.name))
    : [];

  return {
    platform: process.platform,
    totalRamBytes,
    freeRamBytes,
    usedRamBytes,
    usedPercent,
    gpu,
    ollamaReachable,
    ollamaModels,
    loadedOllamaModels,
    topProcesses,
    timestamp: Date.now(),
  };
}

export async function unloadOllamaModel(baseUrl: string, modelName: string): Promise<boolean> {
  const normalized = normalizeOllamaUrl(baseUrl);
  const tryUnload = async (url: string) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${url}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: modelName,
          prompt: "",
          keep_alive: 0,
          stream: false,
        }),
        signal: controller.signal,
      });
      return res.ok;
    } finally {
      clearTimeout(timeout);
    }
  };

  try {
    return await tryUnload(normalized);
  } catch {
    if (normalized.includes("127.0.0.1")) {
      try {
        return await tryUnload(normalized.replace("127.0.0.1", "localhost"));
      } catch {
        return false;
      }
    }
    return false;
  }
}

export async function unloadOtherOllamaModels(
  baseUrl: string,
  keepModelName?: string
): Promise<string[]> {
  const psData = await fetchOllamaJson(baseUrl, "/api/ps");
  const loaded: string[] = Array.isArray(psData?.models)
    ? psData.models.map((m: any) => String(m?.name || m?.model || "").trim()).filter(Boolean)
    : [];

  const unloaded: string[] = [];
  for (const loadedName of loaded) {
    if (keepModelName && loadedName === keepModelName) continue;
    const ok = await unloadOllamaModel(baseUrl, loadedName);
    if (ok) unloaded.push(loadedName);
  }
  return unloaded;
}

export async function terminateUserProcess(
  pid: number
): Promise<{ ok: boolean; error?: string; name?: string }> {
  if (!Number.isInteger(pid) || pid <= 4 || pid === process.pid || pid === process.ppid) {
    return { ok: false, error: "PID inválido ou protegido." };
  }

  // Re-verify process name on server side right before terminating
  const processes = await getTopProcesses();
  const target = processes.find((p) => p.pid === pid);
  if (target && !target.killable) {
    return {
      ok: false,
      error: `Processo "${target.name}" é protegido (${target.protectedReason || "sistema"}).`,
    };
  }

  if (!target) {
    // Verify via OS lookup if process wasn't in top list
    try {
      if (process.platform === "win32") {
        const { stdout } = await execFileAsync(
          "powershell",
          ["-NoProfile", "-Command", `(Get-Process -Id ${pid} -ErrorAction Stop).ProcessName`],
          { timeout: 2000 }
        );
        const pName = stdout.trim();
        const check = classifyProcessProtection(pName, pid);
        if (!check.killable) {
          return { ok: false, error: `Processo "${pName}" é protegido (${check.protectedReason}).` };
        }
      }
    } catch {
      return { ok: false, error: "Processo não encontrado ou já encerrado." };
    }
  }

  try {
    if (process.platform === "win32") {
      await execFileAsync("taskkill", ["/PID", String(pid), "/F"], { timeout: 3000 });
    } else {
      process.kill(pid, "SIGTERM");
    }
    return { ok: true, name: target?.name || `PID ${pid}` };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || "Não foi possível encerrar o processo (verifique permissões).",
    };
  }
}
