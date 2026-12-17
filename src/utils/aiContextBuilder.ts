export interface SmartContextOptions {
  prompt?: string;
  activeFile?: string | null;
  maxChars?: number;
  excludeFiles?: string[];
}

export interface SmartContextResult {
  fileTreeText: string;
  fileContextText: string;
  includedFiles: string[];
  totalFiles: number;
  omittedCount: number;
}

const SKIP_CONTENT_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "composer.lock",
  "poetry.lock",
  "Cargo.lock",
]);

const ENTRY_PRIORITY_FILES = new Set([
  "package.json",
  "project_map.json",
  "readme.md",
  "tsconfig.json",
  "vite.config.ts",
  "vite.config.js",
  "next.config.ts",
  "next.config.mjs",
  "next.config.js",
  "index.html",
  "styles.css",
  "script.js",
  "server.ts",
  "server.js",
  "src/app.tsx",
  "src/app.jsx",
  "src/app.ts",
  "src/app.js",
  "src/main.tsx",
  "src/main.jsx",
  "src/main.ts",
  "src/index.tsx",
  "src/index.ts",
  "src/index.js",
  "app/page.tsx",
  "app/layout.tsx",
  "src/app/page.tsx",
  "src/app/layout.tsx",
]);

function shouldSkipFullContent(filePath: string, content: string): boolean {
  const lower = filePath.toLowerCase();
  const baseName = lower.split("/").pop() || lower;
  if (SKIP_CONTENT_FILES.has(baseName)) return true;
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css") || lower.endsWith(".map")) {
    return true;
  }
  if (lower.endsWith(".svg") && content.length > 4000) {
    return true;
  }
  return false;
}

function scoreFileRelevance(
  filePath: string,
  content: string,
  activeFile?: string | null,
  promptLower = ""
): number {
  let score = 0;
  const lower = filePath.toLowerCase();
  const baseName = lower.split("/").pop() || lower;
  const baseWithoutExt = baseName.replace(/\.[^.]+$/, "");

  if (activeFile && filePath === activeFile) {
    score += 1000;
  }

  if (promptLower) {
    if (promptLower.includes(lower)) {
      score += 700;
    } else if (baseName.length >= 3 && promptLower.includes(baseName)) {
      score += 550;
    } else if (baseWithoutExt.length >= 4 && promptLower.includes(baseWithoutExt)) {
      score += 250;
    }
  }

  if (baseName === "package.json" || baseName === "project_map.json") {
    score += 360;
  } else if (ENTRY_PRIORITY_FILES.has(lower)) {
    score += 280;
  }

  if (
    lower.endsWith(".tsx") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".js") ||
    lower.endsWith(".html") ||
    lower.endsWith(".css") ||
    lower.endsWith(".py")
  ) {
    score += 60;
  }

  // Slightly favor concise source files over massive generated/data files
  if (content.length <= 12000) {
    score += 20;
  } else if (content.length > 40000) {
    score -= 40;
  }

  return score;
}

export function buildSmartAIFileContext(
  files: Record<string, string>,
  options: SmartContextOptions = {}
): SmartContextResult {
  const {
    prompt = "",
    activeFile = null,
    maxChars = 48000,
    excludeFiles = [],
  } = options;

  const excluded = new Set(excludeFiles);
  const allPaths = Object.keys(files).filter((p) => !excluded.has(p)).sort();
  const totalFiles = allPaths.length;

  const maxTreePaths = 250;
  const treeLines = allPaths.slice(0, maxTreePaths);
  const fileTreeText =
    allPaths.length > maxTreePaths
      ? `${treeLines.join("\n")}\n... (+${allPaths.length - maxTreePaths} outros arquivos)`
      : treeLines.join("\n");

  const promptLower = prompt.toLowerCase();

  const ranked = allPaths
    .map((filePath) => {
      const content = files[filePath] ?? "";
      return {
        filePath,
        content,
        skip: shouldSkipFullContent(filePath, content),
        score: scoreFileRelevance(filePath, content, activeFile, promptLower),
      };
    })
    .filter((item) => !item.skip)
    .sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath));

  const singleFileCap = Math.min(18000, Math.floor(maxChars * 0.45));
  const includedBlocks: string[] = [];
  const includedFiles: string[] = [];
  let usedChars = 0;

  for (const item of ranked) {
    let body = item.content;
    if (body.length > singleFileCap) {
      body = `${body.slice(0, singleFileCap)}\n/* ... [arquivo truncado para caber no contexto (${item.content.length} chars no total)] ... */`;
    }

    const block = `Arquivo: ${item.filePath}\n\`\`\`\n${body}\n\`\`\``;

    if (includedFiles.length > 0 && usedChars + block.length > maxChars) {
      continue;
    }

    includedBlocks.push(block);
    includedFiles.push(item.filePath);
    usedChars += block.length;

    if (usedChars >= maxChars) break;
  }

  const omittedCount = Math.max(0, totalFiles - includedFiles.length);

  return {
    fileTreeText,
    fileContextText: includedBlocks.join("\n\n"),
    includedFiles,
    totalFiles,
    omittedCount,
  };
}
