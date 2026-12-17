import { useEffect, useMemo, useRef, useState } from "react";
import { LayoutPreset } from "../types/blueprint";

interface LayoutThumbnailProps {
  layout: LayoutPreset;
  heightClass?: string;
  projectName?: string;
  projectDescription?: string;
}

interface DomainPreviewContent {
  brand: string;
  nav: [string, string, string, string];
  cta: string;
  sectionTitle: string;
  kpis: [
    { label: string; value: string; delta: string },
    { label: string; value: string; delta: string },
    { label: string; value: string; delta: string },
    { label: string; value: string; delta: string },
  ];
  rows: [
    { title: string; meta: string; value: string; change: string; positive: boolean },
    { title: string; meta: string; value: string; change: string; positive: boolean },
    { title: string; meta: string; value: string; change: string; positive: boolean },
    { title: string; meta: string; value: string; change: string; positive: boolean },
  ];
}

function getDomainContent(projectName?: string, projectDescription?: string): DomainPreviewContent {
  const hay = `${projectName || ""} ${projectDescription || ""}`.toLowerCase();
  const brand = (projectName && projectName !== "Minha IDE Web" ? projectName : "").trim();

  if (/(trade|trading|bolsa|cripto|crypto|invest|carteira|ação|acoes|forex|ativo)/.test(hay)) {
    return {
      brand: brand || "TradeSim",
      nav: ["Visão Geral", "Mercado", "Boleta", "Carteira"],
      cta: "+ Nova Ordem",
      sectionTitle: "Desempenho do Portfólio",
      kpis: [
        { label: "Patrimônio Total", value: "R$ 128.450", delta: "+4,82%" },
        { label: "Lucro do Dia", value: "+R$ 2.340", delta: "+1,85%" },
        { label: "Taxa de Acerto", value: "68,4%", delta: "19/28 ops" },
        { label: "Ordens Abertas", value: "6", delta: "Ativas" },
      ],
      rows: [
        { title: "PETR4", meta: "Compra · 200 un", value: "R$ 38,40", change: "+2,4%", positive: true },
        { title: "BTC/USD", meta: "Long · 0.15 BTC", value: "$94.210", change: "+4,1%", positive: true },
        { title: "VALE3", meta: "Venda · 120 un", value: "R$ 61,15", change: "-0,8%", positive: false },
        { title: "NVDA", meta: "Compra · 12 un", value: "$138,50", change: "+3,2%", positive: true },
      ],
    };
  }

  if (/(loja|venda|estoque|negóc|negoc|cliente|crm|fatura|pedido|comérc|comerc|erp)/.test(hay)) {
    return {
      brand: brand || "GestãoPro",
      nav: ["Resumo", "Vendas", "Estoque", "Clientes"],
      cta: "+ Novo Pedido",
      sectionTitle: "Receita & Operações",
      kpis: [
        { label: "Faturamento Mês", value: "R$ 84.920", delta: "+12,4%" },
        { label: "Pedidos Hoje", value: "42", delta: "+8 vs ontem" },
        { label: "Ticket Médio", value: "R$ 318", delta: "+5,1%" },
        { label: "Clientes Ativos", value: "1.240", delta: "98% ret." },
      ],
      rows: [
        { title: "Pedido #4082", meta: "Pago · Cartão", value: "R$ 1.240", change: "Aprovado", positive: true },
        { title: "Pedido #4081", meta: "Enviado · Express", value: "R$ 680", change: "Em rota", positive: true },
        { title: "Pedido #4080", meta: "Aguardando PIX", value: "R$ 490", change: "Pendente", positive: false },
        { title: "Pedido #4079", meta: "Concluído", value: "R$ 2.150", change: "Entregue", positive: true },
      ],
    };
  }

  return {
    brand: brand || "AppStudio",
    nav: ["Visão Geral", "Registros", "Análises", "Ajustes"],
    cta: "+ Novo Item",
    sectionTitle: "Painel Principal",
    kpis: [
      { label: "Índice Geral", value: "R$ 46.800", delta: "+9,2%" },
      { label: "Itens Ativos", value: "148", delta: "+14 hoje" },
      { label: "Eficiência", value: "94,2%", delta: "Meta OK" },
      { label: "Pendências", value: "7", delta: "Prioridade" },
    ],
    rows: [
      { title: "Operação Alpha", meta: "Atualizado agora", value: "R$ 12.400", change: "+6,2%", positive: true },
      { title: "Fluxo Central", meta: "Em andamento", value: "R$ 8.950", change: "+3,1%", positive: true },
      { title: "Revisão Pendente", meta: "Prazo hoje", value: "R$ 3.120", change: "-1,4%", positive: false },
      { title: "Meta Trimestral", meta: "Concluído", value: "R$ 22.330", change: "+11,0%", positive: true },
    ],
  };
}

function MiniAreaChart({ primary, accent, surfaceAlt }: { primary: string; accent: string; surfaceAlt: string }) {
  return (
    <svg viewBox="0 0 260 88" className="w-full h-full overflow-visible" preserveAspectRatio="none">
      <defs>
        <linearGradient id={`grad-${primary.replace("#", "")}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={primary} stopOpacity="0.32" />
          <stop offset="100%" stopColor={primary} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {/* Subtle horizontal grid lines */}
      <line x1="0" y1="22" x2="260" y2="22" stroke={surfaceAlt} strokeWidth="1" />
      <line x1="0" y1="48" x2="260" y2="48" stroke={surfaceAlt} strokeWidth="1" />
      <line x1="0" y1="74" x2="260" y2="74" stroke={surfaceAlt} strokeWidth="1" />
      <path
        d="M0 70 C 26 66, 38 46, 65 50 C 92 54, 108 30, 134 34 C 160 38, 178 18, 204 22 C 226 25, 244 10, 260 12 L 260 88 L 0 88 Z"
        fill={`url(#grad-${primary.replace("#", "")})`}
      />
      <path
        d="M0 70 C 26 66, 38 46, 65 50 C 92 54, 108 30, 134 34 C 160 38, 178 18, 204 22 C 226 25, 244 10, 260 12"
        fill="none"
        stroke={primary}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx="204" cy="22" r="3.5" fill={accent} />
      <circle cx="260" cy="12" r="3.5" fill={primary} />
    </svg>
  );
}

const VIRTUAL_W = 640;
const VIRTUAL_H = 400;

export function LayoutThumbnail({
  layout,
  projectName,
  projectDescription,
}: LayoutThumbnailProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.36);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) {
        setScale(el.clientWidth / VIRTUAL_W);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { palette, structure } = layout;
  const domain = useMemo(
    () => getDomainContent(projectName, projectDescription),
    [projectName, projectDescription]
  );

  const radius = layout.borderRadius || "10px";

  const renderVirtualApp = () => {
    // 1. TOPBAR EDITORIAL / CLEAN
    if (structure === "topbar-clean") {
      return (
        <div
          className="w-full h-full flex flex-col"
          style={{
            backgroundColor: palette.bg,
            color: palette.text,
            fontFamily: `'${layout.font}', -apple-system, BlinkMacSystemFont, sans-serif`,
          }}
        >
          {/* Top Navigation Bar */}
          <div
            className="h-12 px-5 flex items-center justify-between border-b shrink-0"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center gap-2 font-bold text-sm tracking-tight">
              <span
                className="w-5 h-5 flex items-center justify-center text-[11px] font-bold text-white"
                style={{ backgroundColor: palette.primary, borderRadius: "6px" }}
              >
                {domain.brand.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate max-w-[130px]">{domain.brand}</span>
            </div>

            <div className="flex items-center gap-5 text-[11px] font-medium">
              {domain.nav.map((item, idx) => (
                <span
                  key={item}
                  style={{
                    color: idx === 0 ? palette.primary : palette.muted,
                    borderBottom: idx === 0 ? `2px solid ${palette.primary}` : "2px solid transparent",
                    paddingBottom: "2px",
                  }}
                >
                  {item}
                </span>
              ))}
            </div>

            <span
              className="px-3 py-1.5 text-[11px] font-semibold text-white"
              style={{ backgroundColor: palette.primary, borderRadius: radius }}
            >
              {domain.cta}
            </span>
          </div>

          {/* Spacious Editorial Body */}
          <div className="flex-1 p-5 flex flex-col gap-4 overflow-hidden">
            <div className="flex items-end justify-between">
              <div>
                <div className="text-[11px] font-medium" style={{ color: palette.muted }}>
                  Resumo Executivo
                </div>
                <div className="text-lg font-bold tracking-tight mt-0.5">{domain.sectionTitle}</div>
              </div>
              <div className="text-right tabular-nums">
                <div className="text-[10px]" style={{ color: palette.muted }}>
                  Atualizado agora
                </div>
                <div className="text-sm font-bold" style={{ color: palette.accent }}>
                  {domain.kpis[0].value} ({domain.kpis[0].delta})
                </div>
              </div>
            </div>

            {/* 3 Clean KPI Cards */}
            <div className="grid grid-cols-3 gap-3.5">
              {domain.kpis.slice(0, 3).map((kpi, idx) => (
                <div
                  key={kpi.label}
                  className="p-3.5 border flex flex-col justify-between"
                  style={{
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    borderRadius: radius,
                  }}
                >
                  <div className="text-[11px] font-medium" style={{ color: palette.muted }}>
                    {kpi.label}
                  </div>
                  <div className="flex items-baseline justify-between mt-2 tabular-nums">
                    <span className="text-base font-bold">{kpi.value}</span>
                    <span
                      className="text-[10px] font-semibold"
                      style={{ color: idx === 0 ? palette.primary : palette.accent }}
                    >
                      {kpi.delta}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Chart + Recent Entries */}
            <div className="flex-1 grid grid-cols-12 gap-3.5 min-h-0">
              <div
                className="col-span-7 p-3.5 border flex flex-col justify-between"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  borderRadius: radius,
                }}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold">
                  <span>Evolução Recente</span>
                  <span style={{ color: palette.primary }}>Últimos 30 dias</span>
                </div>
                <div className="flex-1 pt-2 min-h-0">
                  <MiniAreaChart primary={palette.primary} accent={palette.accent} surfaceAlt={palette.surfaceAlt} />
                </div>
              </div>
              <div
                className="col-span-5 p-3.5 border flex flex-col justify-between"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  borderRadius: radius,
                }}
              >
                <div className="text-[11px] font-semibold mb-1.5">Atividade Recente</div>
                <div className="space-y-2">
                  {domain.rows.slice(0, 3).map((r) => (
                    <div
                      key={r.title}
                      className="flex items-center justify-between text-[11px] pb-1.5 border-b last:border-b-0 last:pb-0"
                      style={{ borderColor: palette.border }}
                    >
                      <div>
                        <div className="font-semibold">{r.title}</div>
                        <div className="text-[9px]" style={{ color: palette.muted }}>
                          {r.meta}
                        </div>
                      </div>
                      <div className="text-right tabular-nums">
                        <div className="font-semibold">{r.value}</div>
                        <div className="text-[9px]" style={{ color: r.positive ? palette.accent : "#ef4444" }}>
                          {r.change}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 2. BENTO GRID
    if (structure === "bento-grid") {
      return (
        <div
          className="w-full h-full p-4 flex flex-col gap-3"
          style={{
            backgroundColor: palette.bg,
            color: palette.text,
            fontFamily: `'${layout.font}', -apple-system, BlinkMacSystemFont, sans-serif`,
          }}
        >
          {/* Compact Bento Header */}
          <div className="flex items-center justify-between px-1 shrink-0">
            <div className="flex items-center gap-2.5">
              <span
                className="w-6 h-6 flex items-center justify-center text-xs font-bold text-white"
                style={{ backgroundColor: palette.primary, borderRadius: radius }}
              >
                {domain.brand.slice(0, 1).toUpperCase()}
              </span>
              <span className="text-sm font-bold tracking-tight">{domain.brand}</span>
              <span className="text-[11px]" style={{ color: palette.muted }}>
                · {domain.nav[0]}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="px-2.5 py-1 text-[10px] font-medium border"
                style={{
                  backgroundColor: palette.surface,
                  borderColor: palette.border,
                  borderRadius: radius,
                  color: palette.muted,
                }}
              >
                {domain.nav[1]}
              </span>
              <span
                className="px-3 py-1 text-[10px] font-semibold text-white"
                style={{ backgroundColor: palette.primary, borderRadius: radius }}
              >
                {domain.cta}
              </span>
            </div>
          </div>

          {/* Asymmetric Bento Modules */}
          <div className="flex-1 grid grid-cols-12 grid-rows-6 gap-3 min-h-0">
            {/* Hero Bento Card */}
            <div
              className="col-span-7 row-span-4 p-4 border flex flex-col justify-between"
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                borderRadius: radius,
              }}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[11px]" style={{ color: palette.muted }}>
                    {domain.kpis[0].label}
                  </div>
                  <div className="text-2xl font-bold tabular-nums mt-0.5">{domain.kpis[0].value}</div>
                </div>
                <span
                  className="px-2 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: palette.surfaceAlt,
                    color: palette.accent,
                    borderRadius: "6px",
                  }}
                >
                  {domain.kpis[0].delta}
                </span>
              </div>
              <div className="flex-1 pt-2 min-h-0">
                <MiniAreaChart primary={palette.primary} accent={palette.accent} surfaceAlt={palette.surfaceAlt} />
              </div>
            </div>

            {/* Right Top KPI */}
            <div
              className="col-span-5 row-span-2 p-3.5 border flex flex-col justify-between"
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                borderRadius: radius,
              }}
            >
              <div className="flex items-center justify-between text-[11px]" style={{ color: palette.muted }}>
                <span>{domain.kpis[1].label}</span>
                <span style={{ color: palette.accent }}>{domain.kpis[1].delta}</span>
              </div>
              <div className="text-xl font-bold tabular-nums">{domain.kpis[1].value}</div>
            </div>

            {/* Right Middle Card */}
            <div
              className="col-span-5 row-span-4 p-3.5 border flex flex-col justify-between"
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                borderRadius: radius,
              }}
            >
              <div className="text-[11px] font-semibold">Destaques em Tempo Real</div>
              <div className="space-y-2">
                {domain.rows.slice(0, 3).map((r) => (
                  <div
                    key={r.title}
                    className="p-2 flex items-center justify-between text-[11px]"
                    style={{ backgroundColor: palette.surfaceAlt, borderRadius: "8px" }}
                  >
                    <span className="font-semibold">{r.title}</span>
                    <span className="tabular-nums font-medium" style={{ color: r.positive ? palette.accent : "#ef4444" }}>
                      {r.value} · {r.change}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Bottom Left Twin Bento Blocks */}
            <div
              className="col-span-3 row-span-2 p-3 border flex flex-col justify-between"
              style={{
                backgroundColor: palette.surfaceAlt,
                borderColor: palette.border,
                borderRadius: radius,
              }}
            >
              <div className="text-[10px]" style={{ color: palette.muted }}>
                {domain.kpis[2].label}
              </div>
              <div className="text-base font-bold tabular-nums" style={{ color: palette.primary }}>
                {domain.kpis[2].value}
              </div>
            </div>
            <div
              className="col-span-4 row-span-2 p-3 border flex flex-col justify-between"
              style={{
                backgroundColor: palette.surface,
                borderColor: palette.border,
                borderRadius: radius,
              }}
            >
              <div className="text-[10px]" style={{ color: palette.muted }}>
                {domain.kpis[3].label}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-base font-bold tabular-nums">{domain.kpis[3].value}</span>
                <span className="text-[10px] font-semibold" style={{ color: palette.accent }}>
                  {domain.kpis[3].delta}
                </span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 3. SPLIT MASTER-DETAIL WORKSPACE
    if (structure === "split-workspace") {
      return (
        <div
          className="w-full h-full flex flex-col"
          style={{
            backgroundColor: palette.bg,
            color: palette.text,
            fontFamily: `'${layout.font}', -apple-system, BlinkMacSystemFont, sans-serif`,
          }}
        >
          {/* Slim Top Header */}
          <div
            className="h-10 px-4 flex items-center justify-between border-b shrink-0"
            style={{ backgroundColor: palette.surface, borderColor: palette.border }}
          >
            <div className="flex items-center gap-2 text-xs font-bold">
              <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: palette.primary }} />
              <span>{domain.brand}</span>
              <span style={{ color: palette.muted }}>/</span>
              <span style={{ color: palette.muted }}>{domain.nav[1]}</span>
            </div>
            <span
              className="px-2.5 py-1 text-[10px] font-semibold text-white"
              style={{ backgroundColor: palette.primary, borderRadius: radius }}
            >
              {domain.cta}
            </span>
          </div>

          {/* 2-Column Split */}
          <div className="flex-1 flex min-h-0">
            {/* Master List Left */}
            <div
              className="w-[235px] border-r p-3 flex flex-col gap-2 shrink-0"
              style={{ backgroundColor: palette.surface, borderColor: palette.border }}
            >
              <div
                className="px-2.5 py-1.5 text-[10px] border"
                style={{
                  backgroundColor: palette.bg,
                  borderColor: palette.border,
                  borderRadius: radius,
                  color: palette.muted,
                }}
              >
                Buscar em {domain.nav[1].toLowerCase()}...
              </div>
              <div className="space-y-1.5 flex-1">
                {domain.rows.map((r, idx) => (
                  <div
                    key={r.title}
                    className="p-2.5 border flex items-center justify-between"
                    style={{
                      backgroundColor: idx === 0 ? palette.surfaceAlt : "transparent",
                      borderColor: idx === 0 ? palette.primary : palette.border,
                      borderRadius: radius,
                    }}
                  >
                    <div>
                      <div className="text-[11px] font-bold">{r.title}</div>
                      <div className="text-[9px]" style={{ color: palette.muted }}>
                        {r.meta}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-[11px] font-semibold">{r.value}</div>
                      <div className="text-[9px]" style={{ color: r.positive ? palette.accent : "#ef4444" }}>
                        {r.change}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Detail Inspector Right */}
            <div className="flex-1 p-4 flex flex-col gap-3 overflow-hidden">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[10px] font-medium" style={{ color: palette.primary }}>
                    Item Selecionado
                  </div>
                  <div className="text-base font-bold mt-0.5">
                    {domain.rows[0].title} — {domain.rows[0].meta}
                  </div>
                </div>
                <span
                  className="px-2.5 py-1 text-[10px] font-semibold border"
                  style={{
                    borderColor: palette.border,
                    backgroundColor: palette.surface,
                    borderRadius: radius,
                  }}
                >
                  Editar
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div
                  className="p-3 border"
                  style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
                >
                  <div className="text-[10px]" style={{ color: palette.muted }}>
                    Valor Atual
                  </div>
                  <div className="text-lg font-bold tabular-nums mt-0.5">{domain.rows[0].value}</div>
                </div>
                <div
                  className="p-3 border"
                  style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
                >
                  <div className="text-[10px]" style={{ color: palette.muted }}>
                    {domain.kpis[0].label}
                  </div>
                  <div className="text-lg font-bold tabular-nums mt-0.5" style={{ color: palette.accent }}>
                    {domain.kpis[0].value}
                  </div>
                </div>
              </div>

              <div
                className="flex-1 p-3 border flex flex-col justify-between min-h-0"
                style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
              >
                <div className="text-[10px] font-semibold" style={{ color: palette.muted }}>
                  Histórico Detalhado
                </div>
                <div className="flex-1 pt-1 min-h-0">
                  <MiniAreaChart primary={palette.primary} accent={palette.accent} surfaceAlt={palette.surfaceAlt} />
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 4. COMPACT OPERATIONS CONSOLE
    if (structure === "compact-ops") {
      return (
        <div
          className="w-full h-full p-3 flex flex-col gap-2.5"
          style={{
            backgroundColor: palette.bg,
            color: palette.text,
            fontFamily: `'${layout.font}', -apple-system, BlinkMacSystemFont, sans-serif`,
          }}
        >
          {/* Dense Command Bar */}
          <div
            className="h-9 px-3 border flex items-center justify-between shrink-0"
            style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
          >
            <div className="flex items-center gap-3 text-[11px]">
              <span className="font-bold" style={{ color: palette.primary }}>
                {domain.brand}
              </span>
              {domain.nav.map((item, idx) => (
                <span
                  key={item}
                  className="px-1.5 py-0.5"
                  style={{
                    backgroundColor: idx === 0 ? palette.surfaceAlt : "transparent",
                    color: idx === 0 ? palette.text : palette.muted,
                    borderRadius: "4px",
                  }}
                >
                  {item}
                </span>
              ))}
            </div>
            <span
              className="px-2.5 py-1 text-[10px] font-semibold text-white"
              style={{ backgroundColor: palette.primary, borderRadius: radius }}
            >
              {domain.cta}
            </span>
          </div>

          {/* 4 High-Density Metric Strips */}
          <div className="grid grid-cols-4 gap-2 shrink-0">
            {domain.kpis.map((kpi, idx) => (
              <div
                key={kpi.label}
                className="px-2.5 py-2 border"
                style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
              >
                <div className="text-[9px] truncate" style={{ color: palette.muted }}>
                  {kpi.label}
                </div>
                <div className="flex items-baseline justify-between mt-0.5 tabular-nums">
                  <span className="text-sm font-bold">{kpi.value}</span>
                  <span className="text-[9px] font-semibold" style={{ color: idx === 0 ? palette.primary : palette.accent }}>
                    {kpi.delta}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {/* Operational Grid + Quick Action Panel */}
          <div className="flex-1 grid grid-cols-12 gap-2.5 min-h-0">
            <div
              className="col-span-8 border p-2.5 flex flex-col justify-between"
              style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
            >
              <div className="flex items-center justify-between text-[10px] font-semibold pb-1.5 border-b" style={{ borderColor: palette.border }}>
                <span>Tabela Operacional</span>
                <span style={{ color: palette.muted }}>Tempo Real</span>
              </div>
              <div className="flex-1 flex flex-col justify-around py-1">
                {domain.rows.map((r) => (
                  <div
                    key={r.title}
                    className="grid grid-cols-12 items-center text-[10px] py-1 px-1.5 border-b last:border-b-0 tabular-nums"
                    style={{ borderColor: palette.border }}
                  >
                    <span className="col-span-4 font-bold">{r.title}</span>
                    <span className="col-span-4 truncate" style={{ color: palette.muted }}>
                      {r.meta}
                    </span>
                    <span className="col-span-2 text-right font-semibold">{r.value}</span>
                    <span
                      className="col-span-2 text-right font-semibold"
                      style={{ color: r.positive ? palette.accent : "#ef4444" }}
                    >
                      {r.change}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div
              className="col-span-4 border p-2.5 flex flex-col justify-between"
              style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
            >
              <div className="text-[10px] font-semibold">Execução Rápida</div>
              <div className="space-y-1.5 my-auto">
                <div
                  className="px-2 py-1.5 border text-[10px] flex justify-between"
                  style={{ backgroundColor: palette.bg, borderColor: palette.border, borderRadius: "4px" }}
                >
                  <span style={{ color: palette.muted }}>Ativo</span>
                  <span className="font-semibold">{domain.rows[0].title}</span>
                </div>
                <div
                  className="px-2 py-1.5 border text-[10px] flex justify-between tabular-nums"
                  style={{ backgroundColor: palette.bg, borderColor: palette.border, borderRadius: "4px" }}
                >
                  <span style={{ color: palette.muted }}>Valor</span>
                  <span className="font-semibold">{domain.rows[0].value}</span>
                </div>
              </div>
              <div
                className="py-1.5 text-center text-[10px] font-bold text-white"
                style={{ backgroundColor: palette.primary, borderRadius: radius }}
              >
                Confirmar Ação
              </div>
            </div>
          </div>
        </div>
      );
    }

    // 5. DEFAULT: SIDEBAR-LEFT EXECUTIVE
    return (
      <div
        className="w-full h-full flex"
        style={{
          backgroundColor: palette.bg,
          color: palette.text,
          fontFamily: `'${layout.font}', -apple-system, BlinkMacSystemFont, sans-serif`,
        }}
      >
        {/* Left Sidebar */}
        <div
          className="w-[152px] border-r p-3.5 flex flex-col justify-between shrink-0"
          style={{ backgroundColor: palette.surface, borderColor: palette.border }}
        >
          <div>
            <div className="flex items-center gap-2 font-bold text-xs tracking-tight mb-4">
              <span
                className="w-5 h-5 flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                style={{ backgroundColor: palette.primary, borderRadius: "6px" }}
              >
                {domain.brand.slice(0, 1).toUpperCase()}
              </span>
              <span className="truncate">{domain.brand}</span>
            </div>

            <div className="space-y-1">
              {domain.nav.map((item, idx) => (
                <div
                  key={item}
                  className="px-2.5 py-1.5 text-[11px] font-medium flex items-center justify-between"
                  style={{
                    backgroundColor: idx === 0 ? palette.surfaceAlt : "transparent",
                    color: idx === 0 ? palette.text : palette.muted,
                    borderRadius: radius,
                  }}
                >
                  <span>{item}</span>
                  {idx === 0 && (
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: palette.primary }} />
                  )}
                </div>
              ))}
            </div>
          </div>

          <div
            className="p-2 border text-[10px]"
            style={{ backgroundColor: palette.surfaceAlt, borderColor: palette.border, borderRadius: radius }}
          >
            <div className="font-semibold truncate">{domain.kpis[0].label}</div>
            <div className="font-bold tabular-nums mt-0.5" style={{ color: palette.accent }}>
              {domain.kpis[0].value}
            </div>
          </div>
        </div>

        {/* Main Workspace */}
        <div className="flex-1 p-4 flex flex-col gap-3 overflow-hidden">
          <div className="flex items-center justify-between shrink-0">
            <div>
              <div className="text-sm font-bold tracking-tight">{domain.sectionTitle}</div>
              <div className="text-[10px]" style={{ color: palette.muted }}>
                Acompanhamento em tempo real
              </div>
            </div>
            <span
              className="px-3 py-1.5 text-[10px] font-semibold text-white"
              style={{ backgroundColor: palette.primary, borderRadius: radius }}
            >
              {domain.cta}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2.5 shrink-0">
            {domain.kpis.slice(0, 3).map((kpi, idx) => (
              <div
                key={kpi.label}
                className="p-2.5 border"
                style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
              >
                <div className="text-[9px]" style={{ color: palette.muted }}>
                  {kpi.label}
                </div>
                <div className="flex items-baseline justify-between mt-1 tabular-nums">
                  <span className="text-sm font-bold">{kpi.value}</span>
                  <span className="text-[9px] font-semibold" style={{ color: idx === 0 ? palette.primary : palette.accent }}>
                    {kpi.delta}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex-1 grid grid-cols-12 gap-2.5 min-h-0">
            <div
              className="col-span-7 p-3 border flex flex-col justify-between"
              style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
            >
              <div className="text-[10px] font-semibold">Curva de Desempenho</div>
              <div className="flex-1 pt-1 min-h-0">
                <MiniAreaChart primary={palette.primary} accent={palette.accent} surfaceAlt={palette.surfaceAlt} />
              </div>
            </div>

            <div
              className="col-span-5 p-3 border flex flex-col justify-between"
              style={{ backgroundColor: palette.surface, borderColor: palette.border, borderRadius: radius }}
            >
              <div className="text-[10px] font-semibold mb-1">Últimos Registros</div>
              <div className="space-y-1.5">
                {domain.rows.slice(0, 3).map((r) => (
                  <div
                    key={r.title}
                    className="flex items-center justify-between text-[10px] py-1 border-b last:border-b-0 tabular-nums"
                    style={{ borderColor: palette.border }}
                  >
                    <span className="font-semibold">{r.title}</span>
                    <span style={{ color: r.positive ? palette.accent : "#ef4444" }}>{r.change}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className="w-full aspect-[16/10] rounded-lg border overflow-hidden relative shadow-inner"
      style={{ backgroundColor: palette.bg, borderColor: palette.border }}
    >
      <div
        className="absolute top-0 left-0 origin-top-left pointer-events-none select-none"
        style={{
          width: `${VIRTUAL_W}px`,
          height: `${VIRTUAL_H}px`,
          transform: `scale(${scale})`,
        }}
      >
        {renderVirtualApp()}
      </div>
    </div>
  );
}
