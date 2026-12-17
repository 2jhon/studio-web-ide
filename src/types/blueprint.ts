export type LayoutStructure =
  | "sidebar-left"
  | "topbar-clean"
  | "bento-grid"
  | "split-workspace"
  | "compact-ops";

export interface LayoutPalette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  muted: string;
  primary: string;
  accent: string;
  border: string;
}

export interface LayoutPreset {
  id: string;
  name: string;
  tagline: string;
  description: string;
  structure: LayoutStructure;
  font: string;
  borderRadius: string;
  density: "compact" | "comfortable" | "spacious";
  recommended?: boolean;
  palette: LayoutPalette;
}

export interface FileBlueprint {
  name: string;
  description: string;
  role: string;
  status?: string;
}

export interface RoadmapStep {
  id: string;
  title: string;
  status: "completed" | "pending";
}

export interface RoadmapPhase {
  id: string;
  title: string;
  summary?: string;
  status: "completed" | "current" | "pending";
  steps: RoadmapStep[];
}

export interface ProjectMap {
  projectName: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  selectedLayoutId?: string;
  layouts: LayoutPreset[];
  files: FileBlueprint[];
  roadmap: RoadmapPhase[];
}

export const DEFAULT_FALLBACK_LAYOUTS: LayoutPreset[] = [
  {
    id: "executive-sidebar",
    name: "Executive Sidebar",
    tagline: "Navegação lateral fixa + Dashboard estruturado",
    description: "Sidebar à esquerda com módulos claros, cabeçalho de ações e grade de métricas no centro.",
    structure: "sidebar-left",
    font: "Plus Jakarta Sans",
    borderRadius: "12px",
    density: "comfortable",
    recommended: true,
    palette: {
      bg: "#0b0f17",
      surface: "#121826",
      surfaceAlt: "#1a2234",
      text: "#f1f5f9",
      muted: "#94a3b8",
      primary: "#3b82f6",
      accent: "#10b981",
      border: "#233046",
    },
  },
  {
    id: "clean-topbar",
    name: "Nordic Topbar",
    tagline: "Claro editorial com navegação horizontal limpa",
    description: "Fundo claro de alto contraste, barra superior objetiva e cartões bem espaçados.",
    structure: "topbar-clean",
    font: "DM Sans",
    borderRadius: "14px",
    density: "spacious",
    palette: {
      bg: "#f8fafc",
      surface: "#ffffff",
      surfaceAlt: "#f1f5f9",
      text: "#0f172a",
      muted: "#64748b",
      primary: "#2563eb",
      accent: "#059669",
      border: "#e2e8f0",
    },
  },
  {
    id: "bento-modular",
    name: "Bento Analytics",
    tagline: "Grade modular em blocos de leitura imediata",
    description: "Cartões assimétricos estilo Bento destacando indicadores principais e fluxos rápidos.",
    structure: "bento-grid",
    font: "Outfit",
    borderRadius: "18px",
    density: "comfortable",
    palette: {
      bg: "#111114",
      surface: "#18181d",
      surfaceAlt: "#222229",
      text: "#fafafa",
      muted: "#a1a1aa",
      primary: "#6366f1",
      accent: "#f59e0b",
      border: "#272730",
    },
  },
  {
    id: "split-workbench",
    name: "Split Workspace",
    tagline: "Lista mestre à esquerda e detalhes à direita",
    description: "Divisão em duas colunas ideal para gerenciar registros e editar itens sem sair da tela.",
    structure: "split-workspace",
    font: "Manrope",
    borderRadius: "10px",
    density: "comfortable",
    palette: {
      bg: "#0f1412",
      surface: "#161d1a",
      surfaceAlt: "#1e2824",
      text: "#ecfdf5",
      muted: "#86a89b",
      primary: "#10b981",
      accent: "#38bdf8",
      border: "#263630",
    },
  },
  {
    id: "ops-compact",
    name: "Command Operations",
    tagline: "Alta densidade operacional e foco em produtividade",
    description: "Tipografia nítida, bordas finas e tabelas/painéis compactos para uso diário intenso.",
    structure: "compact-ops",
    font: "IBM Plex Sans",
    borderRadius: "8px",
    density: "compact",
    palette: {
      bg: "#09090b",
      surface: "#111115",
      surfaceAlt: "#191920",
      text: "#f4f4f5",
      muted: "#71717a",
      primary: "#f97316",
      accent: "#22c55e",
      border: "#27272a",
    },
  },
];

const VALID_STRUCTURES: LayoutStructure[] = [
  "sidebar-left",
  "topbar-clean",
  "bento-grid",
  "split-workspace",
  "compact-ops",
];

const GENERIC_SCREEN_NAMES = new Set([
  "dashboard",
  "transações",
  "transacoes",
  "gráficos",
  "graficos",
  "configurações",
  "configuracoes",
  "ajuda",
  "home",
  "perfil",
  "relatórios",
  "relatorios",
]);

function isHexOrCssColor(val: unknown): val is string {
  return typeof val === "string" && val.trim().length >= 3 && val.trim().length <= 40;
}

export function normalizeLayoutPreset(raw: any, index: number): LayoutPreset {
  const fallback = DEFAULT_FALLBACK_LAYOUTS[index % DEFAULT_FALLBACK_LAYOUTS.length];
  const rawPalette = raw?.palette || {};

  const structure: LayoutStructure = VALID_STRUCTURES.includes(raw?.structure)
    ? raw.structure
    : fallback.structure;

  const density: "compact" | "comfortable" | "spacious" =
    raw?.density === "compact" || raw?.density === "comfortable" || raw?.density === "spacious"
      ? raw.density
      : fallback.density;

  return {
    id: typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : `layout-${index + 1}`,
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : fallback.name,
    tagline: typeof raw?.tagline === "string" && raw.tagline.trim() ? raw.tagline.trim() : fallback.tagline,
    description:
      typeof raw?.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : fallback.description,
    structure,
    font: typeof raw?.font === "string" && raw.font.trim() ? raw.font.trim() : fallback.font,
    borderRadius:
      typeof raw?.borderRadius === "string" && raw.borderRadius.trim()
        ? raw.borderRadius.trim()
        : fallback.borderRadius,
    density,
    recommended: Boolean(raw?.recommended),
    palette: {
      bg: isHexOrCssColor(rawPalette.bg) ? rawPalette.bg.trim() : fallback.palette.bg,
      surface: isHexOrCssColor(rawPalette.surface) ? rawPalette.surface.trim() : fallback.palette.surface,
      surfaceAlt: isHexOrCssColor(rawPalette.surfaceAlt)
        ? rawPalette.surfaceAlt.trim()
        : fallback.palette.surfaceAlt,
      text: isHexOrCssColor(rawPalette.text) ? rawPalette.text.trim() : fallback.palette.text,
      muted: isHexOrCssColor(rawPalette.muted) ? rawPalette.muted.trim() : fallback.palette.muted,
      primary: isHexOrCssColor(rawPalette.primary) ? rawPalette.primary.trim() : fallback.palette.primary,
      accent: isHexOrCssColor(rawPalette.accent) ? rawPalette.accent.trim() : fallback.palette.accent,
      border: isHexOrCssColor(rawPalette.border) ? rawPalette.border.trim() : fallback.palette.border,
    },
  };
}

export function enforceLayoutDiversity(layouts: LayoutPreset[]): LayoutPreset[] {
  const usedStructures = new Set<LayoutStructure>();
  const usedPaletteSignatures = new Set<string>();
  const usedIds = new Set<string>();
  const genericNameCount = layouts.filter((l) => GENERIC_SCREEN_NAMES.has(l.name.trim().toLowerCase())).length;

  return layouts.map((layout, idx) => {
    let next = { ...layout, palette: { ...layout.palette } };

    // 1. Ensure unique architecture structure across all 5 proposals
    if (usedStructures.has(next.structure)) {
      const availableStructure = VALID_STRUCTURES.find((s) => !usedStructures.has(s)) || VALID_STRUCTURES[idx % VALID_STRUCTURES.length];
      const fallback = DEFAULT_FALLBACK_LAYOUTS.find((f) => f.structure === availableStructure) || DEFAULT_FALLBACK_LAYOUTS[idx % DEFAULT_FALLBACK_LAYOUTS.length];
      next.structure = availableStructure;
      next.borderRadius = fallback.borderRadius;
      next.density = fallback.density;
      next.font = fallback.font;
      if (genericNameCount >= 2 || GENERIC_SCREEN_NAMES.has(next.name.trim().toLowerCase())) {
        next.name = fallback.name;
        next.tagline = fallback.tagline;
        next.description = fallback.description;
      }
    }
    usedStructures.add(next.structure);

    // 2. Ensure distinct visual palette (prevents 5 identical dark/blue cards)
    const paletteSig = `${next.palette.bg.toLowerCase()}|${next.palette.primary.toLowerCase()}`;
    if (usedPaletteSignatures.has(paletteSig)) {
      const fallback = DEFAULT_FALLBACK_LAYOUTS.find((f) => f.structure === next.structure) || DEFAULT_FALLBACK_LAYOUTS[idx % DEFAULT_FALLBACK_LAYOUTS.length];
      next.palette = { ...fallback.palette };
      next.font = fallback.font;
    }
    usedPaletteSignatures.add(`${next.palette.bg.toLowerCase()}|${next.palette.primary.toLowerCase()}`);

    // 3. Ensure unique ID
    if (usedIds.has(next.id)) {
      next.id = `${next.structure}-${idx + 1}`;
    }
    usedIds.add(next.id);

    // 4. Replace generic tab names like "Dashboard", "Configurações", "Ajuda" with real layout style names
    if (genericNameCount >= 2 && GENERIC_SCREEN_NAMES.has(next.name.trim().toLowerCase())) {
      const fallback = DEFAULT_FALLBACK_LAYOUTS.find((f) => f.structure === next.structure) || DEFAULT_FALLBACK_LAYOUTS[idx % DEFAULT_FALLBACK_LAYOUTS.length];
      next.name = fallback.name;
      next.tagline = fallback.tagline;
      next.description = fallback.description;
    }

    return next;
  });
}

export function normalizeProjectMap(raw: any): ProjectMap {
  const now = new Date().toISOString();
  const rawLayouts = Array.isArray(raw?.layouts) ? raw.layouts : [];
  const rawNormalized: LayoutPreset[] = [];

  for (let i = 0; i < 5; i++) {
    rawNormalized.push(normalizeLayoutPreset(rawLayouts[i], i));
  }

  const layouts = enforceLayoutDiversity(rawNormalized);

  // Ensure exactly one layout is marked recommended
  if (!layouts.some((l) => l.recommended)) {
    layouts[0].recommended = true;
  } else {
    let seenRec = false;
    for (const l of layouts) {
      if (l.recommended) {
        if (seenRec) l.recommended = false;
        else seenRec = true;
      }
    }
  }

  const rawPhases = Array.isArray(raw?.roadmap) ? raw.roadmap : [];
  const roadmap: RoadmapPhase[] = rawPhases.map((p: any, pIdx: number) => {
    const rawSteps = Array.isArray(p?.steps) ? p.steps : [];
    const steps: RoadmapStep[] = rawSteps.map((s: any, sIdx: number) => ({
      id: typeof s?.id === "string" && s.id.trim() ? s.id.trim() : `step-${pIdx + 1}-${sIdx + 1}`,
      title:
        typeof s?.title === "string" && s.title.trim()
          ? s.title.trim()
          : `Etapa ${sIdx + 1} da Fase ${pIdx + 1}`,
      status: s?.status === "completed" ? "completed" : "pending",
    }));

    const status: "completed" | "current" | "pending" =
      p?.status === "completed" || p?.status === "current" || p?.status === "pending"
        ? p.status
        : pIdx === 0
        ? "current"
        : "pending";

    return {
      id: typeof p?.id === "string" && p.id.trim() ? p.id.trim() : `phase-${pIdx + 1}`,
      title:
        typeof p?.title === "string" && p.title.trim()
          ? p.title.trim()
          : `Fase ${pIdx + 1}`,
      summary: typeof p?.summary === "string" ? p.summary.trim() : undefined,
      status,
      steps,
    };
  });

  const rawFiles = Array.isArray(raw?.files) ? raw.files : [];
  const files: FileBlueprint[] = rawFiles
    .filter((f: any) => f && typeof f.name === "string" && f.name.trim())
    .map((f: any) => ({
      name: f.name.trim(),
      description: typeof f.description === "string" ? f.description.trim() : "",
      role: typeof f.role === "string" ? f.role.trim() : "Arquivo",
      status: typeof f.status === "string" ? f.status : undefined,
    }));

  const selectedLayoutId =
    typeof raw?.selectedLayoutId === "string" && layouts.some((l) => l.id === raw.selectedLayoutId)
      ? raw.selectedLayoutId
      : undefined;

  return {
    projectName:
      typeof raw?.projectName === "string" && raw.projectName.trim()
        ? raw.projectName.trim()
        : "Novo Projeto",
    description:
      typeof raw?.description === "string" && raw.description.trim()
        ? raw.description.trim()
        : "Projeto estruturado por fases.",
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : now,
    updatedAt: now,
    selectedLayoutId,
    layouts,
    files,
    roadmap,
  };
}

export function generateLayoutTokensBlock(layout: LayoutPreset): string {
  const { palette } = layout;
  return `/* === LAYOUT_TOKENS_START === */
:root {
  --bg: ${palette.bg};
  --surface: ${palette.surface};
  --surface-alt: ${palette.surfaceAlt};
  --text: ${palette.text};
  --muted: ${palette.muted};
  --primary: ${palette.primary};
  --accent: ${palette.accent};
  --border: ${palette.border};
  --radius: ${layout.borderRadius};
  --font-sans: '${layout.font}', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

body {
  background-color: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
}
/* === LAYOUT_TOKENS_END === */`;
}

export function upsertLayoutTokensInCSS(existingCss: string, layout: LayoutPreset): string {
  const tokenBlock = generateLayoutTokensBlock(layout);
  const blockRegex = /\/\*\s*===\s*LAYOUT_TOKENS_START\s*===\s*\*\/[\s\S]*?\/\*\s*===\s*LAYOUT_TOKENS_END\s*===\s*\*\//;
  if (blockRegex.test(existingCss)) {
    return existingCss.replace(blockRegex, tokenBlock);
  }
  const trimmed = existingCss.trim();
  return trimmed ? `${tokenBlock}\n\n${trimmed}` : tokenBlock;
}
