export interface ExtractFilesOptions {
  existingFiles?: Record<string, string>;
  activeFile?: string | null;
  isExternalMultiFile?: boolean;
  allowUnclosedFinalBlock?: boolean;
  hideUnclosedCodeBlocks?: boolean;
}

export interface ExtractedResponseResult {
  files: Record<string, string>;
  orderedPaths: string[];
  cleanedMarkdown: string;
  thinkingText: string;
  isThinking: boolean;
  isStreamingCodeBlock: boolean;
  streamingLanguage: string | null;
}

const KNOWN_EXT_REGEX =
  /^([a-zA-Z0-9_.\-\/]+\.(?:html?|css|scss|sass|less|jsx?|tsx?|mjs|cjs|json|md|py|sql|xml|ya?ml|kt|kts|java|gradle|swift|dart|sh|txt))$/i;

const NON_FILE_LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "powershell",
  "ps1",
  "cmd",
  "bat",
  "console",
  "terminal",
  "text",
  "plaintext",
  "txt",
  "diff",
]);

function normalizeCandidatePath(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^['"`(*\[]+|['"`)*\]:;.,]+$/g, "")
    .replace(/^\.\//, "")
    .replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..") || /^https?:\/\//i.test(cleaned)) return null;
  return cleaned;
}

export function extractThinkingBlocks(rawText: string): {
  visibleText: string;
  thinkingText: string;
  isThinking: boolean;
} {
  if (!rawText) {
    return { visibleText: "", thinkingText: "", isThinking: false };
  }

  const thinkingParts: string[] = [];
  let visible = rawText.replace(/<think>([\s\S]*?)<\/think>/gi, (_full, inner) => {
    const trimmed = String(inner || "").trim();
    if (trimmed) thinkingParts.push(trimmed);
    return "";
  });

  let isThinking = false;
  const openThinkIdx = visible.search(/<think>/i);
  if (openThinkIdx !== -1) {
    isThinking = true;
    const partialThinking = visible.slice(openThinkIdx + "<think>".length).trim();
    if (partialThinking) thinkingParts.push(partialThinking);
    visible = visible.slice(0, openThinkIdx);
  }

  return {
    visibleText: visible,
    thinkingText: thinkingParts.join("\n\n").trim(),
    isThinking,
  };
}

function resolvePathFromHeader(header: string): { lang: string; filepath: string | null } {
  const trimmed = header.trim().replace(/```+$/g, "").trim();
  if (!trimmed) return { lang: "", filepath: null };

  // 1. Explicit attribute: filepath="...", filepath='...', file="...", filename="...", path="..."
  const attrMatch = trimmed.match(
    /(?:filepath|file|filename|path|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|`([^`]+)`|([^\s`]+))/i
  );
  if (attrMatch) {
    const rawPath = attrMatch[1] || attrMatch[2] || attrMatch[3] || attrMatch[4] || "";
    const langMatch = trimmed.match(/^([a-z0-9_-]+)/i);
    return {
      lang: (langMatch?.[1] || "").toLowerCase(),
      filepath: normalizeCandidatePath(rawPath),
    };
  }

  // 2. lang:path/to/file.ext  (e.g. ```html:index.html or ```tsx:src/App.tsx)
  const colonMatch = trimmed.match(/^([a-z0-9_-]+):([^\s]+)$/i);
  if (colonMatch) {
    const maybePath = normalizeCandidatePath(colonMatch[2]);
    if (maybePath && KNOWN_EXT_REGEX.test(maybePath)) {
      return { lang: colonMatch[1].toLowerCase(), filepath: maybePath };
    }
  }

  // 3. Space-separated or standalone path in header (e.g. ```index.html or ```html index.html or ```tsx // src/App.tsx)
  const tokens = trimmed.split(/\s+/);
  const firstLang = tokens[0]?.toLowerCase() || "";
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i].replace(/^[:\-\/]+/, "");
    const candidate = normalizeCandidatePath(tok);
    if (candidate && KNOWN_EXT_REGEX.test(candidate)) {
      return {
        lang: i === 0 ? "" : firstLang,
        filepath: candidate,
      };
    }
  }

  return { lang: firstLang, filepath: null };
}

/**
 * Normalizes LLM quirks where a model outputs a pseudo-fence on a single line as a label:
 * e.g. ```css filepath="styles.css"```  or  `html filepath="index.html"`
 * Converting those to plain "Arquivo: <filepath>" lines prevents fence parity inversion!
 */
function preprocessPseudoFenceLabels(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Case 1: ```html filepath="index.html"``` (both opening & closing triple backticks on same line!)
    const closedTriple = trimmed.match(/^```([^\r\n`]+)```$/);
    if (closedTriple) {
      const { filepath } = resolvePathFromHeader(closedTriple[1]);
      if (filepath) {
        out.push(`Arquivo: ${filepath}`);
        continue;
      }
    }

    // Case 2: ```html filepath="index.html" followed immediately by "Arquivo: ..." or another opening fence
    const openOnlyHeader = trimmed.match(/^```([^\r\n`]+)$/);
    if (openOnlyHeader) {
      const { filepath } = resolvePathFromHeader(openOnlyHeader[1]);
      if (filepath) {
        // Look ahead up to 2 non-empty lines to see if the model put a duplicate label or another opening fence
        let nextNonEmpty = "";
        for (let j = i + 1; j < lines.length && j <= i + 3; j++) {
          const t = lines[j].trim();
          if (t) {
            nextNonEmpty = t;
            break;
          }
        }
        if (
          /^(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file|caminho|path)\s*:/i.test(nextNonEmpty) ||
          /^```[a-z0-9_-]*\s*$/i.test(nextNonEmpty)
        ) {
          out.push(`Arquivo: ${filepath}`);
          continue;
        }
      }
    }

    // Case 3: Plain or single-backtick line like `html filepath="index.html"` or `javascript filepath="script.js"`
    const bareAttr = trimmed.match(
      /^`?(?:html|css|scss|javascript|js|typescript|ts|tsx|jsx|json)\s+(?:filepath|file|filename|path)\s*=\s*["'`]?([^"'`\s]+)["'`]?`?$/i
    );
    if (bareAttr) {
      const p = normalizeCandidatePath(bareAttr[1]);
      if (p && KNOWN_EXT_REGEX.test(p)) {
        out.push(`Arquivo: ${p}`);
        continue;
      }
    }

    out.push(line);
  }

  return out.join("\n");
}

function resolvePathFromPrecedingLines(
  beforeLines: string[],
  existingFiles?: Record<string, string>
): {
  filepath: string | null;
  stripCountFromEnd: number;
} {
  let checkedNonEmpty = 0;

  for (let offset = 1; offset <= beforeLines.length && checkedNonEmpty < 4; offset++) {
    const idx = beforeLines.length - offset;
    const line = beforeLines[idx].trim();
    if (!line) continue;
    checkedNonEmpty++;

    // Exact label forms: **index.html**, ### `src/App.tsx`, Arquivo: styles.css, 1. **script.js**:
    const labelMatch = line.match(
      /^(?:#{1,6}\s*|\d+[.)]\s*|[-*]\s*)?(?:(?:arquivo|file|caminho|path)\s*(?:\d+\s*)?:\s*)?[`*_]*([a-zA-Z0-9_.\-\/]+\.(?:html?|css|scss|jsx?|tsx?|mjs|cjs|json|md|py|sql|xml|ya?ml|kt|kts|java|gradle|txt))[`*_]*\s*:?\s*$/i
    );
    if (labelMatch) {
      const candidate = normalizeCandidatePath(labelMatch[1]);
      if (candidate && KNOWN_EXT_REGEX.test(candidate)) {
        return { filepath: candidate, stripCountFromEnd: offset };
      }
    }

    // Flexible short heading or intro line mentioning a file path
    if (line.length <= 140) {
      const backtickMatches = Array.from(line.matchAll(/`([a-zA-Z0-9_.\-\/]+\.[a-zA-Z0-9]+)`/g));
      if (backtickMatches.length === 1) {
        const candidate = normalizeCandidatePath(backtickMatches[0][1]);
        if (candidate && KNOWN_EXT_REGEX.test(candidate)) {
          const isPureLabel = /^(?:#{1,6}\s|\d+[.)]\s|\*\*|arquivo|file|caminho|path)/i.test(line);
          return { filepath: candidate, stripCountFromEnd: isPureLabel ? offset : 0 };
        }
      }

      if (/^(?:#{1,6}\s|\d+[.)]\s|\*\*|arquivo\b|file\b|caminho\b|path\b)/i.test(line)) {
        const pathMatches = Array.from(
          line.matchAll(
            /(?:^|[\s`*_:(])([a-zA-Z0-9_.\-\/]+\.(?:html?|css|scss|jsx?|tsx?|mjs|cjs|json|md|py|sql|xml|ya?ml|kt|kts|java|gradle|txt))(?=$|[\s`*_):.,])/gi
          )
        );
        if (pathMatches.length === 1) {
          const candidate = normalizeCandidatePath(pathMatches[0][1]);
          if (candidate && KNOWN_EXT_REGEX.test(candidate)) {
            return { filepath: candidate, stripCountFromEnd: offset };
          }
        }
      }
    }

    if (existingFiles && line.length <= 100) {
      const tokens = line.replace(/[`*_#:()]/g, " ").split(/\s+/).filter(Boolean);
      for (const tok of tokens) {
        const norm = normalizeCandidatePath(tok);
        if (!norm || !KNOWN_EXT_REGEX.test(norm)) continue;
        if (existingFiles[norm] !== undefined) {
          return { filepath: norm, stripCountFromEnd: offset };
        }
      }
    }
  }

  return { filepath: null, stripCountFromEnd: 0 };
}

function resolvePathFromFirstComment(content: string): string | null {
  const lines = content.split(/\r?\n/);
  let checked = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    checked++;
    if (checked > 4) break;

    const commentMatch = line.match(
      /^(?:<!--\s*|\/\*\s*|\/\/\s*|#\s*)(?:(?:filepath|file|arquivo|path)\s*:\s*)?([a-zA-Z0-9_.\-\/]+\.(?:html?|css|scss|jsx?|tsx?|mjs|cjs|json|md|py|sql|xml|ya?ml|kt|kts|java|gradle|txt))(?:\s*-->|\s*\*\/)?$/i
    );
    if (commentMatch) {
      const candidate = normalizeCandidatePath(commentMatch[1]);
      if (candidate && KNOWN_EXT_REGEX.test(candidate)) {
        return candidate;
      }
    }

    if (!/^['"]use (?:client|strict)['"];?$/.test(line) && !/^(\/\/|\/\*|<!--|#)/.test(line)) {
      break;
    }
  }

  return null;
}

function inferPathFromLanguage(
  lang: string,
  content: string,
  options: ExtractFilesOptions,
  alreadyAssigned: Set<string>
): string | null {
  if (NON_FILE_LANGS.has(lang)) return null;

  const existingFiles = options.existingFiles || {};
  const isExternalMultiFile = Boolean(options.isExternalMultiFile);
  const trimmed = content.trim();

  if (!trimmed) return null;

  if (!isExternalMultiFile) {
    if (lang === "html" || (!lang && /^<!doctype\s+html|^<html\b/i.test(trimmed))) {
      return "index.html";
    }
    if (
      lang === "css" ||
      (!lang && /^(:root\s*\{|\/\* === LAYOUT_TOKENS_START|@import\b|\*\s*\{|body\s*\{)/i.test(trimmed))
    ) {
      return "styles.css";
    }
    if (lang === "javascript" || lang === "js") {
      return "script.js";
    }
    if (lang === "json" && /"projectName"\s*:|"roadmap"\s*:|"layouts"\s*:/i.test(trimmed)) {
      return "project_map.json";
    }
    return null;
  }

  // External multi-file project (React / Vite / Next.js)
  if (lang === "json" && existingFiles["package.json"] !== undefined && !alreadyAssigned.has("package.json")) {
    if (/"dependencies"\s*:|"devDependencies"\s*:|"scripts"\s*:/i.test(trimmed)) {
      return "package.json";
    }
  }

  if (lang === "html" && existingFiles["index.html"] !== undefined && !alreadyAssigned.has("index.html")) {
    return "index.html";
  }

  if (lang === "css") {
    const cssEntry = ["src/index.css", "src/App.css", "app/globals.css", "styles.css"].find(
      (p) => existingFiles[p] !== undefined && !alreadyAssigned.has(p)
    );
    if (cssEntry) return cssEntry;
  }

  if (lang === "tsx" || lang === "jsx" || lang === "ts" || lang === "js") {
    const exportMatch = trimmed.match(
      /export\s+(?:default\s+)?(?:async\s+)?(?:function|const|class)\s+([A-Z][A-Za-z0-9_]*)\b/
    );
    if (exportMatch?.[1]) {
      const symbolName = exportMatch[1];
      const existingKeys = Object.keys(existingFiles);
      const matchedExisting = existingKeys.find((p) => {
        if (alreadyAssigned.has(p)) return false;
        const base = p.split("/").pop() || "";
        const stem = base.replace(/\.(tsx|jsx|ts|js)$/i, "");
        return stem === symbolName;
      });
      if (matchedExisting) return matchedExisting;
    }
  }

  if (options.activeFile) {
    const activeLower = options.activeFile.toLowerCase();
    if (
      ((lang === "tsx" || lang === "typescript" || lang === "ts") &&
        (activeLower.endsWith(".tsx") || activeLower.endsWith(".ts")) &&
        !alreadyAssigned.has(options.activeFile)) ||
      ((lang === "jsx" || lang === "javascript" || lang === "js") &&
        (activeLower.endsWith(".jsx") || activeLower.endsWith(".js")) &&
        !alreadyAssigned.has(options.activeFile)) ||
      (lang === "css" && activeLower.endsWith(".css") && !alreadyAssigned.has(options.activeFile)) ||
      (lang === "html" && activeLower.endsWith(".html") && !alreadyAssigned.has(options.activeFile))
    ) {
      return options.activeFile;
    }
  }

  if (lang === "tsx" || lang === "jsx") {
    const appEntry = ["src/App.tsx", "src/App.jsx", "app/page.tsx", "src/app/page.tsx"].find(
      (p) => existingFiles[p] !== undefined && !alreadyAssigned.has(p)
    );
    if (appEntry && /export\s+default|function\s+App\b/i.test(trimmed)) {
      return appEntry;
    }
  }

  return null;
}

function isPlaceholderHtml(content: string): boolean {
  return /Aguardando a geração da Base Principal|Canvas Limpo/i.test(content);
}

function sanitizeExtractedContent(content: string, resolvedPath: string): string {
  const lines = content.split(/\r?\n/);

  // Strip accidental leading "Arquivo: filename" line inside a captured block
  while (lines.length > 0) {
    const first = lines[0].trim();
    if (!first) {
      lines.shift();
      continue;
    }
    if (/^(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file|caminho|path)\s*:/i.test(first)) {
      lines.shift();
      continue;
    }
    break;
  }

  // Strip accidental stray fence line at top/bottom
  while (lines.length > 0 && /^```/.test(lines[0].trim())) {
    lines.shift();
  }
  while (lines.length > 0 && /^```[ \t]*$/.test(lines[lines.length - 1].trim())) {
    lines.pop();
  }

  let cleaned = lines.join("\n").trim();

  // If HTML has trailing markdown/prose outside </html>, split cleanly
  if (resolvedPath.endsWith(".html")) {
    const htmlEndMatch = cleaned.match(/^([\s\S]*<\/html>)/i);
    if (htmlEndMatch) {
      cleaned = htmlEndMatch[1].trim();
    }
  }

  return cleaned;
}

function splitTrailingProseFromUnclosedBlock(
  contentLines: string[],
  lang: string
): { codeLines: string[]; trailingLines: string[] } {
  if (lang === "md" || lang === "markdown") {
    return { codeLines: contentLines, trailingLines: [] };
  }

  // Look from bottom up for an obvious Portuguese explanatory paragraph after a blank line
  for (let i = contentLines.length - 1; i >= 1; i--) {
    const line = contentLines[i].trim();
    const prev = contentLines[i - 1].trim();
    if (
      line &&
      (!prev || prev === "}" || prev === "</html>" || prev.endsWith(";")) &&
      /^(?:Esses arquivos|Estes arquivos|Essa implementação|Com isso|Agora você|Pronto|Nota:|Observação:|Explicação:|Para testar)/i.test(
        line
      )
    ) {
      return {
        codeLines: contentLines.slice(0, i),
        trailingLines: contentLines.slice(i),
      };
    }
  }

  return { codeLines: contentLines, trailingLines: [] };
}

interface ParsedBlock {
  header: string;
  content: string;
  isClosed: boolean;
  precedingLines: string[];
  trailingLines: string[];
}

export function extractFilesFromAIResponse(
  rawText: string,
  options: ExtractFilesOptions = {}
): ExtractedResponseResult {
  const { visibleText, thinkingText, isThinking } = extractThinkingBlocks(rawText);
  const preprocessed = preprocessPseudoFenceLabels(visibleText);
  const lines = preprocessed.split(/\r?\n/);

  const files: Record<string, string> = {};
  const orderedPaths: string[] = [];
  const assignedSet = new Set<string>();
  const proseBuffer: string[] = [];
  let isStreamingCodeBlock = false;
  let streamingLanguage: string | null = null;

  let inFence = false;
  let currentHeader = "";
  let currentLines: string[] = [];
  let pendingPrecedingLines: string[] = [];

  const finalizeBlock = (block: ParsedBlock) => {
    const { lang, filepath: headerPath } = resolvePathFromHeader(block.header);
    const { filepath: precedingPath, stripCountFromEnd } = headerPath
      ? { filepath: null, stripCountFromEnd: 0 }
      : resolvePathFromPrecedingLines(block.precedingLines, options.existingFiles);
    const commentPath =
      headerPath || precedingPath ? null : resolvePathFromFirstComment(block.content);

    const resolvedPath =
      headerPath ||
      precedingPath ||
      commentPath ||
      inferPathFromLanguage(lang, block.content, options, assignedSet);

    if (!block.isClosed && !options.allowUnclosedFinalBlock) {
      if (resolvedPath) {
        if (!assignedSet.has(resolvedPath)) {
          orderedPaths.push(resolvedPath);
          assignedSet.add(resolvedPath);
        }
        files[resolvedPath] = sanitizeExtractedContent(block.content, resolvedPath);
        if (stripCountFromEnd > 0) {
          proseBuffer.splice(
            Math.max(0, proseBuffer.length - stripCountFromEnd),
            stripCountFromEnd
          );
        }
        isStreamingCodeBlock = true;
        streamingLanguage = lang || null;
      } else if (options.hideUnclosedCodeBlocks !== false && !NON_FILE_LANGS.has(lang)) {
        isStreamingCodeBlock = true;
        streamingLanguage = lang || null;
      } else {
        proseBuffer.push(`\`\`\`${block.header}`, block.content);
      }
      return;
    }

    if (resolvedPath) {
      const sanitized = sanitizeExtractedContent(block.content, resolvedPath);
      if (!sanitized) return;

      if (!block.isClosed) {
        if (resolvedPath.endsWith(".json")) {
          try {
            JSON.parse(sanitized);
          } catch {
            return;
          }
        } else if (sanitized.length < 10) {
          return;
        }
      }

      if (resolvedPath === "project_map.json") {
        try {
          JSON.parse(sanitized);
        } catch {
          return;
        }
      }

      // Avoid overwriting a real generated HTML file with a placeholder duplicate in the same response
      const previousContent = files[resolvedPath];
      const shouldStore =
        previousContent === undefined ||
        (resolvedPath === "index.html" &&
          isPlaceholderHtml(previousContent) &&
          !isPlaceholderHtml(sanitized)) ||
        (!isPlaceholderHtml(sanitized) && sanitized.length >= previousContent.length * 0.6);

      if (shouldStore) {
        files[resolvedPath] = sanitized;
      }

      if (!assignedSet.has(resolvedPath)) {
        orderedPaths.push(resolvedPath);
        assignedSet.add(resolvedPath);
      }

      if (stripCountFromEnd > 0) {
        proseBuffer.splice(
          Math.max(0, proseBuffer.length - stripCountFromEnd),
          stripCountFromEnd
        );
      }
      if (block.trailingLines.length > 0) {
        proseBuffer.push(...block.trailingLines);
      }
      return;
    }

    // Non-file fenced block (e.g. bash snippet or chat explanation): preserve cleanly in markdown
    proseBuffer.push(`\`\`\`${block.header}`);
    if (block.content) proseBuffer.push(block.content);
    if (block.isClosed) proseBuffer.push("```");
    if (block.trailingLines.length > 0) proseBuffer.push(...block.trailingLines);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inFence) {
      const openMatch = line.match(/^[ \t]*```([^\r\n]*)$/);
      if (openMatch) {
        inFence = true;
        currentHeader = openMatch[1] || "";
        currentLines = [];
        pendingPrecedingLines = proseBuffer.slice(-6);
        continue;
      }
      proseBuffer.push(line);
      continue;
    }

    // Inside fence:
    // 1. Standard closing fence on its own line
    if (/^[ \t]*```[ \t]*$/.test(line)) {
      finalizeBlock({
        header: currentHeader,
        content: currentLines.join("\n"),
        isClosed: true,
        precedingLines: pendingPrecedingLines,
        trailingLines: [],
      });
      inFence = false;
      currentHeader = "";
      currentLines = [];
      continue;
    }

    // 2. Closing triple backticks stuck at the end of a code line (e.g. "</html>```")
    const inlineEndMatch = line.match(/^(.*\S)[ \t]*```[ \t]*$/);
    if (inlineEndMatch && !currentHeader.trim().startsWith("md")) {
      currentLines.push(inlineEndMatch[1]);
      finalizeBlock({
        header: currentHeader,
        content: currentLines.join("\n"),
        isClosed: true,
        precedingLines: pendingPrecedingLines,
        trailingLines: [],
      });
      inFence = false;
      currentHeader = "";
      currentLines = [];
      continue;
    }

    // 3. Model forgot closing ``` and immediately opened a NEW file fence (e.g. ```css filepath="..." or ```javascript)
    const nestedOpenMatch = line.match(/^[ \t]*```([a-zA-Z0-9_-]+(?:\s+[^\r\n]+)?)[ \t]*$/);
    if (nestedOpenMatch) {
      const { lang: nextLang, filepath: nextPath } = resolvePathFromHeader(nestedOpenMatch[1]);
      const { lang: curLang } = resolvePathFromHeader(currentHeader);
      const looksLikeNewCodeFence =
        Boolean(nextPath) ||
        (Boolean(nextLang) && nextLang !== curLang && !NON_FILE_LANGS.has(nextLang) && curLang !== "md" && curLang !== "markdown");

      if (looksLikeNewCodeFence) {
        finalizeBlock({
          header: currentHeader,
          content: currentLines.join("\n"),
          isClosed: true,
          precedingLines: pendingPrecedingLines,
          trailingLines: [],
        });
        inFence = true;
        currentHeader = nestedOpenMatch[1];
        currentLines = [];
        pendingPrecedingLines = proseBuffer.slice(-6);
        continue;
      }
    }

    // 4. Model forgot closing ``` and started a new explicit "Arquivo: ..." label right before the next code block
    if (
      /^(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file|caminho|path)\s*:\s*`?[a-zA-Z0-9_.\-\/]+\.[a-z0-9]+`?\*?\*?:?$/i.test(
        trimmed
      ) &&
      !currentHeader.trim().startsWith("md")
    ) {
      finalizeBlock({
        header: currentHeader,
        content: currentLines.join("\n"),
        isClosed: true,
        precedingLines: pendingPrecedingLines,
        trailingLines: [],
      });
      inFence = false;
      currentHeader = "";
      currentLines = [];
      proseBuffer.push(line);
      continue;
    }

    currentLines.push(line);
  }

  // Handle trailing unclosed fence at EOF
  if (inFence) {
    const { lang } = resolvePathFromHeader(currentHeader);
    const split = options.allowUnclosedFinalBlock
      ? splitTrailingProseFromUnclosedBlock(currentLines, lang)
      : { codeLines: currentLines, trailingLines: [] };

    finalizeBlock({
      header: currentHeader,
      content: split.codeLines.join("\n"),
      isClosed: false,
      precedingLines: pendingPrecedingLines,
      trailingLines: split.trailingLines,
    });
  }

  let cleaned = proseBuffer.join("\n");

  // Fallback for raw unfenced HTML documents in static mode (e.g. "Arquivo: index.html\n\n<!DOCTYPE html>...</html>")
  if (!options.isExternalMultiFile && (!files["index.html"] || isPlaceholderHtml(files["index.html"]))) {
    const rawHtmlMatch = cleaned.match(
      /(?:(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file)\s*:\s*`?index\.html`?\*?\*?\s*\r?\n+)?(<!doctype\s+html[\s\S]*?<\/html>|<html\b[\s\S]*?<\/html>)/i
    );
    if (rawHtmlMatch?.[1] && !isPlaceholderHtml(rawHtmlMatch[1])) {
      files["index.html"] = rawHtmlMatch[1].trim();
      if (!assignedSet.has("index.html")) {
        orderedPaths.push("index.html");
        assignedSet.add("index.html");
      }
      cleaned = cleaned.replace(rawHtmlMatch[0], "");
    }
  }

  // Fallback for raw unfenced CSS tokens block in static mode if model omitted ```css
  if (!options.isExternalMultiFile && !files["styles.css"]) {
    const rawCssMatch = cleaned.match(
      /(?:(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file)\s*:\s*`?styles\.css`?\*?\*?\s*\r?\n+)(\/\*\s*===\s*LAYOUT_TOKENS_START[\s\S]*?\}\s*(?=\r?\n\r?\n|$))/i
    );
    if (rawCssMatch?.[1]) {
      files["styles.css"] = rawCssMatch[1].trim();
      if (!assignedSet.has("styles.css")) {
        orderedPaths.push("styles.css");
        assignedSet.add("styles.css");
      }
      cleaned = cleaned.replace(rawCssMatch[0], "");
    }
  }

  cleaned = cleaned
    .replace(/\[Ação: .*?\]/g, "")
    .replace(/^(?:#{1,6}\s*)?(?:\*\*)?(?:arquivo|file|caminho|path)\s*:\s*`?[a-zA-Z0-9_.\-\/]+\.[a-z0-9]+`?\*?\*?:?\s*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    files,
    orderedPaths,
    cleanedMarkdown: cleaned,
    thinkingText,
    isThinking,
    isStreamingCodeBlock,
    streamingLanguage,
  };
}
