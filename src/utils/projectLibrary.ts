export interface SavedSandboxProject {
  id: string;
  name: string;
  description: string;
  updatedAt: number;
  files: Record<string, string>;
  openFiles: string[];
  activeFile: string | null;
  chatMessages: any[];
}

const PROJECTS_LIST_KEY = "ais_saved_projects_v1";
const CURRENT_PROJECT_ID_KEY = "ais_current_project_id_v1";

const DEFAULT_STARTER_KEYS = new Set([
  "README.md",
  "project_map.json",
  "index.html",
  "styles.css",
  "script.js",
]);

export function createSandboxProjectId(): string {
  return `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function getCurrentSandboxId(): string | null {
  try {
    return localStorage.getItem(CURRENT_PROJECT_ID_KEY);
  } catch {
    return null;
  }
}

export function setCurrentSandboxId(id: string | null) {
  try {
    if (id) {
      localStorage.setItem(CURRENT_PROJECT_ID_KEY, id);
    } else {
      localStorage.removeItem(CURRENT_PROJECT_ID_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function isSandboxProjectMeaningful(
  files: Record<string, string>,
  chatMessages: any[]
): boolean {
  if (Array.isArray(chatMessages) && chatMessages.length > 1) return true;

  const keys = Object.keys(files);
  if (keys.some((k) => !DEFAULT_STARTER_KEYS.has(k))) return true;

  const html = files["index.html"] || "";
  if (html && !html.includes("Aguardando a geração da Base Principal.")) {
    return true;
  }

  try {
    const map = JSON.parse(files["project_map.json"] || "{}");
    if (
      (Array.isArray(map?.roadmap) && map.roadmap.length > 0) ||
      (Array.isArray(map?.layouts) && map.layouts.length > 0)
    ) {
      return true;
    }
  } catch {
    // Ignore malformed JSON
  }

  return false;
}

export function deriveSandboxProjectMeta(files: Record<string, string>): {
  name: string;
  description: string;
} {
  let name = "";
  let description = "";

  try {
    const map = JSON.parse(files["project_map.json"] || "{}");
    if (typeof map?.projectName === "string" && map.projectName.trim() && map.projectName !== "Novo Projeto") {
      name = map.projectName.trim();
    }
    if (
      typeof map?.description === "string" &&
      map.description.trim() &&
      !map.description.includes("Aguardando descrição")
    ) {
      description = map.description.trim();
    }
  } catch {
    // Ignore
  }

  if (!name && files["index.html"]) {
    const titleMatch = files["index.html"].match(/<title>([^<]+)<\/title>/i);
    const candidate = titleMatch?.[1]?.trim();
    if (candidate && candidate !== "Novo Projeto") {
      name = candidate;
    }
  }

  return {
    name: name || "Projeto sem nome",
    description: description || `${Object.keys(files).length} arquivo(s) na IDE`,
  };
}

export function loadSavedProjects(): SavedSandboxProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === "string" && p.files && typeof p.files === "object")
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

function persistSavedProjects(projects: SavedSandboxProject[]): SavedSandboxProject[] {
  const sorted = [...projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  try {
    localStorage.setItem(PROJECTS_LIST_KEY, JSON.stringify(sorted));
  } catch {
    // If quota exceeded, keep most recent 10 projects and retry
    try {
      const trimmed = sorted.slice(0, 10);
      localStorage.setItem(PROJECTS_LIST_KEY, JSON.stringify(trimmed));
      return trimmed;
    } catch {
      // Ignore
    }
  }
  return sorted;
}

export function upsertSavedProject(project: SavedSandboxProject): SavedSandboxProject[] {
  const current = loadSavedProjects();
  const idx = current.findIndex((p) => p.id === project.id);
  if (idx >= 0) {
    current[idx] = project;
  } else {
    current.unshift(project);
  }
  return persistSavedProjects(current);
}

export function deleteSavedProject(id: string): SavedSandboxProject[] {
  const next = loadSavedProjects().filter((p) => p.id !== id);
  return persistSavedProjects(next);
}
