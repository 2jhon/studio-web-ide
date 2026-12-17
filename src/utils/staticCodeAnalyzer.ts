export type AuditTab = "seguranca" | "escalabilidade" | "sugestoes";
export type SeverityLevel = "CRÍTICO" | "ALTO" | "MÉDIO" | "BAIXO";

export interface StaticAuditIssue {
  id: string;
  category: AuditTab;
  severity: SeverityLevel;
  title: string;
  description: string;
  file: string;
  line: number;
  snippet: string;
  replacement?: string;
}

export interface StaticAuditSummary {
  security: StaticAuditIssue[];
  scalability: StaticAuditIssue[];
  suggestions: StaticAuditIssue[];
  scannedFiles: number;
  scannedAt: number;
  scores: {
    security: number;
    scalability: number;
    suggestions: number;
  };
}

export interface AIAuditIssue {
  id: string;
  severity: SeverityLevel;
  title: string;
  description: string;
  file: string;
  originalCode: string;
  fixedCode: string;
}

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".html",
  ".py",
  ".sql",
]);

const SKIP_FILES = new Set([
  "project_map.json",
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "readme.md",
]);

function isAnalyzableFile(filePath: string, content: string): boolean {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() || lower;
  if (SKIP_FILES.has(base)) return false;
  if (lower.endsWith(".min.js") || lower.endsWith(".min.css") || lower.endsWith(".map")) return false;
  if (!content || content.length > 300_000) return false;
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx === -1) return false;
  return CODE_EXTENSIONS.has(base.slice(dotIdx));
}

function getLineNumber(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content.charCodeAt(i) === 10) line++;
  }
  return line;
}

function getLineText(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  return (lines[lineNumber - 1] || "").trim().slice(0, 220);
}

export function computeCategoryScore(
  issues: Array<{ severity: SeverityLevel | string }>
): number {
  let penalty = 0;
  for (const issue of issues) {
    const sev = String(issue.severity || "").toUpperCase();
    if (sev.includes("CRÍT") || sev.includes("CRIT")) penalty += 22;
    else if (sev.includes("ALT")) penalty += 14;
    else if (sev.includes("MÉD") || sev.includes("MED")) penalty += 7;
    else penalty += 3;
  }
  return Math.max(5, Math.min(100, 100 - penalty));
}

export function analyzeProjectStatic(files: Record<string, string>): StaticAuditSummary {
  const security: StaticAuditIssue[] = [];
  const scalability: StaticAuditIssue[] = [];
  const suggestions: StaticAuditIssue[] = [];

  let scannedFiles = 0;
  const paths = Object.keys(files).sort();

  for (const filePath of paths) {
    const content = files[filePath];
    if (!isAnalyzableFile(filePath, content)) continue;
    scannedFiles++;

    const lowerPath = filePath.toLowerCase();
    const lines = content.split(/\r?\n/);
    const isReactFile = lowerPath.endsWith(".tsx") || lowerPath.endsWith(".jsx");
    const isServerLikely =
      /(?:^|\/)(?:server|app|index|api|routes?|controllers?|workers?|services?)\b/i.test(lowerPath) ||
      /\bexpress\s*\(|\bapp\.listen\b|\bcreateServer\b|\bfastify\b/.test(content);

    // --- SEGURANÇA ---

    // 1. Hardcoded API keys / tokens
    const tokenMatch = content.match(
      /\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z\-_]{28,}|ghp_[A-Za-z0-9]{25,}|xox[baprs]-[0-9A-Za-z-]{15,})\b/
    );
    if (tokenMatch && tokenMatch.index !== undefined) {
      const line = getLineNumber(content, tokenMatch.index);
      security.push({
        id: `sec-token-${filePath}-${line}`,
        category: "seguranca",
        severity: "CRÍTICO",
        title: "Chave de API exposta no código",
        description: "Foi detectada uma chave/token literal no código-fonte. Mova para variáveis de ambiente (.env).",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 2. Hardcoded password/secret assignment
    const secretRegex =
      /\b(?:password|passwd|db_pass|secret|api_?key|jwt_?secret|access_?token)\s*[:=]\s*(['"])([^'"\n]{6,})\1/gi;
    let secExec: RegExpExecArray | null;
    let secretHits = 0;
    while ((secExec = secretRegex.exec(content)) !== null && secretHits < 2) {
      const val = secExec[2];
      if (/^(?:your[_-]|sua[_-]|example|changeme|placeholder|test|dummy|\*{3,}|xxx+)/i.test(val)) {
        continue;
      }
      const line = getLineNumber(content, secExec.index);
      const lineText = getLineText(content, line);
      if (lineText.includes("process.env") || lineText.includes("import.meta.env") || lineText.startsWith("//")) {
        continue;
      }
      secretHits++;
      security.push({
        id: `sec-secret-${filePath}-${line}`,
        category: "seguranca",
        severity: "CRÍTICO",
        title: "Credencial ou segredo hardcoded",
        description: "Evite definir senhas ou segredos diretamente no código; utilize process.env ou um cofre seguro.",
        file: filePath,
        line,
        snippet: lineText,
      });
    }

    // 3. eval / new Function
    const evalMatch = content.match(/\b(?:eval|Function)\s*\(/);
    if (evalMatch && evalMatch.index !== undefined) {
      const line = getLineNumber(content, evalMatch.index);
      const lineText = getLineText(content, line);
      if (!lineText.startsWith("//") && !lineText.startsWith("*")) {
        security.push({
          id: `sec-eval-${filePath}-${line}`,
          category: "seguranca",
          severity: "CRÍTICO",
          title: "Execução dinâmica insegura (eval/Function)",
          description: "eval() e new Function() permitem execução arbitrária de código (RCE/XSS) se receberem entrada externa.",
          file: filePath,
          line,
          snippet: lineText,
        });
      }
    }

    // 4. XSS: innerHTML / dangerouslySetInnerHTML / document.write
    const xssMatch = content.match(/(?:\.innerHTML\s*=|dangerouslySetInnerHTML\s*=|document\.write\s*\()/);
    if (xssMatch && xssMatch.index !== undefined) {
      const line = getLineNumber(content, xssMatch.index);
      security.push({
        id: `sec-xss-${filePath}-${line}`,
        category: "seguranca",
        severity: "ALTO",
        title: "Superfície potencial de XSS",
        description: "Inserção direta de HTML no DOM sem sanitização pode expor a aplicação a Cross-Site Scripting.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 5. SQL concatenation
    const sqlConcatMatch = content.match(
      /(?:\.query|\.execute)\s*\(\s*(?:["'][^"']*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^"']*["']\s*\+|`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{)/i
    );
    if (sqlConcatMatch && sqlConcatMatch.index !== undefined) {
      const line = getLineNumber(content, sqlConcatMatch.index);
      security.push({
        id: `sec-sqli-${filePath}-${line}`,
        category: "seguranca",
        severity: "CRÍTICO",
        title: "Risco de SQL Injection",
        description: "Query SQL montada por concatenação ou interpolação direta. Use queries parametrizadas.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 6. Hardcoded port 3000 in server files
    if (isServerLikely) {
      const portMatch = content.match(/\b(const|let|var)\s+(PORT|port)\s*(?::\s*number)?\s*=\s*3000\b/);
      if (portMatch && portMatch.index !== undefined) {
        const line = getLineNumber(content, portMatch.index);
        const exactLine = lines[line - 1] || "";
        security.push({
          id: `sec-port-${filePath}-${line}`,
          category: "seguranca",
          severity: "MÉDIO",
          title: "Porta fixa 3000 no servidor",
          description: "Usar porta 3000 fixa impede execução em nuvem/containers dinâmicos e causa conflito EADDRINUSE.",
          file: filePath,
          line,
          snippet: exactLine.trim(),
          replacement: exactLine.trim().replace("3000", "Number(process.env.PORT) || 3000"),
        });
      }
    }

    // --- ESCALABILIDADE ---

    // 1. Blocking sync I/O in runtime/server files
    if (isServerLikely && !lowerPath.includes("config")) {
      const syncMatch = content.match(
        /\b(?:fs\.(?:readFileSync|writeFileSync|readdirSync|statSync|appendFileSync)|execSync|spawnSync)\s*\(/
      );
      if (syncMatch && syncMatch.index !== undefined) {
        const line = getLineNumber(content, syncMatch.index);
        scalability.push({
          id: `esc-sync-${filePath}-${line}`,
          category: "escalabilidade",
          severity: "ALTO",
          title: "I/O síncrono bloqueando o Event Loop",
          description: "Operações síncronas em arquivos/processos congelam todas as requisições concorrentes do servidor Node.",
          file: filePath,
          line,
          snippet: getLineText(content, line),
        });
      }
    }

    // 2. Nested loops O(n²)
    for (let i = 0; i < lines.length; i++) {
      const cur = lines[i];
      if (/^\s*for\s*\(/.test(cur)) {
        const windowBlock = lines.slice(i + 1, Math.min(lines.length, i + 10)).join("\n");
        if (/^\s*for\s*\(/m.test(windowBlock)) {
          scalability.push({
            id: `esc-loop-${filePath}-${i + 1}`,
            category: "escalabilidade",
            severity: "MÉDIO",
            title: "Loops aninhados (Complexidade O(n²))",
            description: "Laços aninhados podem degradar CPU exponencialmente em listas grandes; avalie usar Map ou Set.",
            file: filePath,
            line: i + 1,
            snippet: cur.trim(),
          });
          break;
        }
      }
    }

    // 3. SELECT * without LIMIT
    const selectAllMatch = content.match(/SELECT\s+\*\s+FROM\s+[a-zA-Z0-9_."`]+(?![\s\S]{0,120}\bLIMIT\b)/i);
    if (selectAllMatch && selectAllMatch.index !== undefined) {
      const line = getLineNumber(content, selectAllMatch.index);
      scalability.push({
        id: `esc-select-${filePath}-${line}`,
        category: "escalabilidade",
        severity: "MÉDIO",
        title: "Consulta SELECT * sem LIMIT",
        description: "Consultas sem paginação/LIMIT podem transferir tabelas inteiras para a memória ao crescer o banco.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 4. setInterval without clearInterval in React components
    if (isReactFile && /\bsetInterval\s*\(/.test(content) && !/\bclearInterval\s*\(/.test(content)) {
      const idx = content.search(/\bsetInterval\s*\(/);
      const line = getLineNumber(content, Math.max(0, idx));
      scalability.push({
        id: `esc-interval-${filePath}-${line}`,
        category: "escalabilidade",
        severity: "MÉDIO",
        title: "Possível memory leak com setInterval",
        description: "setInterval detectado em componente React sem clearInterval no cleanup do useEffect.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // --- SUGESTÕES / QUALIDADE ---

    // 1. Oversized file (> 480 lines)
    if (lines.length > 480) {
      suggestions.push({
        id: `sug-size-${filePath}`,
        category: "sugestoes",
        severity: lines.length > 900 ? "ALTO" : "MÉDIO",
        title: `Arquivo extenso (${lines.length} linhas)`,
        description: "Arquivos muito grandes concentram múltiplas responsabilidades. Divida em módulos menores e coesos.",
        file: filePath,
        line: 1,
        snippet: `${filePath} (${lines.length} linhas)`,
      });
    }

    // 2. Empty catch block
    const emptyCatchMatch = content.match(/\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}/);
    if (emptyCatchMatch && emptyCatchMatch.index !== undefined) {
      const line = getLineNumber(content, emptyCatchMatch.index);
      suggestions.push({
        id: `sug-catch-${filePath}-${line}`,
        category: "sugestoes",
        severity: "ALTO",
        title: "Bloco catch vazio silenciando erros",
        description: "Capturar exceções sem logar ou tratar oculta falhas reais em produção.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 3. Excessive console.log
    const consoleLogs = content.match(/\bconsole\.log\s*\(/g);
    if (consoleLogs && consoleLogs.length >= 5) {
      const idx = content.search(/\bconsole\.log\s*\(/);
      const line = getLineNumber(content, Math.max(0, idx));
      suggestions.push({
        id: `sug-log-${filePath}`,
        category: "sugestoes",
        severity: "BAIXO",
        title: `${consoleLogs.length} console.log() no arquivo`,
        description: "Excesso de logs de debug polui o console e pode vazar dados internos em produção.",
        file: filePath,
        line,
        snippet: getLineText(content, line),
      });
    }

    // 4. Excessive TypeScript `any`
    if (lowerPath.endsWith(".ts") || lowerPath.endsWith(".tsx")) {
      const anyMatches = content.match(/(?::\s*any\b|\bas\s+any\b)/g);
      if (anyMatches && anyMatches.length >= 6) {
        const idx = content.search(/(?::\s*any\b|\bas\s+any\b)/);
        const line = getLineNumber(content, Math.max(0, idx));
        suggestions.push({
          id: `sug-any-${filePath}`,
          category: "sugestoes",
          severity: "MÉDIO",
          title: `Tipagem fraca (${anyMatches.length} usos de "any")`,
          description: "Substitua 'any' por interfaces ou tipos explícitos para evitar bugs silenciosos em tempo de compilação.",
          file: filePath,
          line,
          snippet: getLineText(content, line),
        });
      }
    }
  }

  return {
    security,
    scalability,
    suggestions,
    scannedFiles,
    scannedAt: Date.now(),
    scores: {
      security: computeCategoryScore(security),
      scalability: computeCategoryScore(scalability),
      suggestions: computeCategoryScore(suggestions),
    },
  };
}
