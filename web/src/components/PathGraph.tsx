import React, { useId, useLayoutEffect, useRef, useState } from "react";
import {
  formatEffectiveStake,
  formatEquityPct,
  groupExposurePaths,
} from "../../../src/domain/engine.js";
import { XPCC_NAME_PREFIX } from "../../../src/domain/queries.js";
import type { BomPathHop, OwnershipPathMatch } from "../../../src/domain/types.js";

const XPCC_PINYIN_PREFIX = "xin jiang sheng chan jian she bing tuan";

/**
 * Many XPCC entities share the long 新疆生产建设兵团 prefix, so a truncated card title would show
 * only that prefix. On the card, abbreviate it to "XPCC·" so the distinctive tail stays visible
 * (the tooltip and hop list keep the full name).
 */
function cardTitle(title: string): string {
  if (title.startsWith(XPCC_NAME_PREFIX) && title.length > XPCC_NAME_PREFIX.length) {
    return `XPCC·${title.slice(XPCC_NAME_PREFIX.length)}`;
  }
  // The same for English names, e.g. "Xinjiang Production and Construction Corps FRUIT ...".
  const english = /^Xinjiang Production (?:and|&) Construction Corps?\b[\s,.]*/i.exec(title);
  return english && title.length > english[0].length
    ? `XPCC ${title.slice(english[0].length)}`
    : title;
}

function cardSubtitle(subtitle: string): string {
  const lower = subtitle.toLowerCase();
  return lower.startsWith(`${XPCC_PINYIN_PREFIX} `)
    ? `… ${subtitle.slice(XPCC_PINYIN_PREFIX.length + 1)}`
    : subtitle;
}

interface PathGraphProps {
  paths: OwnershipPathMatch[];
  selectedHopIdx: number | null;
  onSelectHop: (idx: number | null) => void;
  mode?: "po" | "quick-screen";
}

const CJK_CHAR_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

const MONTH_ABBR: Record<string, string> = {
  january: "Jan",
  february: "Feb",
  march: "Mar",
  april: "Apr",
  may: "May",
  june: "Jun",
  july: "Jul",
  august: "Aug",
  september: "Sep",
  october: "Oct",
  november: "Nov",
  december: "Dec",
};

/**
 * SVG text that is squeezed to maxWidth only when its rendered width is larger, so labels between
 * two graph cards (e.g. SOURCED_FROM, MATCH 100%) are never covered by the cards.
 */
function FitText({
  maxWidth,
  children,
  ...props
}: React.SVGProps<SVGTextElement> & { maxWidth: number }) {
  const ref = useRef<SVGTextElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.removeAttribute("textLength");
    el.removeAttribute("lengthAdjust");
    if (Number.isFinite(maxWidth) && el.getComputedTextLength() > maxWidth) {
      el.setAttribute("textLength", String(maxWidth));
      el.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  });
  return (
    <text ref={ref} {...props}>
      {children}
    </text>
  );
}

/** First alternative name that adds something to the main name (some records repeat it). */
function altName(name: string, ...candidates: Array<string | undefined>): string {
  return candidates.find((c) => c && c.trim() && c.trim() !== name.trim()) ?? "";
}

/**
 * Shortens long verbose month strings (e.g. "January 15, 2025" -> "Jan 15, 2025")
 * so edge sublabels never collide with neighboring SVG node borders.
 */
function compactDateLabel(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Active";
  const replaced = trimmed.replace(
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/gi,
    (m) => MONTH_ABBR[m.toLowerCase()] ?? m
  );
  return replaced.length > 13 ? `${replaced.slice(0, 12)}…` : replaced;
}

/**
 * Truncates mixed CJK + ASCII strings by visual cell width (CJK = 2 units, ASCII = 1 unit)
 * so full-width Chinese company names and wide uppercase Latin strings never clip inside SVG cards.
 */
function truncateVisual(text: string, maxUnits: number): string {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    units += CJK_CHAR_RE.test(text[i]) ? 2 : 1;
  }
  if (units <= maxUnits) return text;

  let acc = 0;
  let out = "";
  const budget = Math.max(2, maxUnits - 2);
  for (let i = 0; i < text.length; i++) {
    const w = CJK_CHAR_RE.test(text[i]) ? 2 : 1;
    if (acc + w > budget) break;
    out += text[i];
    acc += w;
  }
  return `${out}…`;
}

interface ChainNode {
  key: string;
  badge: string;
  title: string;
  subtitle: string;
  fullTooltip: string;
  tone: "bom" | "supplier" | "entity" | "xpcc" | "list";
}

interface ChainEdge {
  label: string;
  sublabel: string;
  styleKind: "bom" | "join" | "equity" | "derived";
  hopIndex: number | null;
  sourceUrl?: string;
}

/**
 * Compresses adjacent Style -> USES -> Component BOM hops into a single Garment Spec card
 * so a standard 2-tier garment PO (PO -> Style/Component -> Yarn Lot -> Lint Lot -> Supplier)
 * occupies 5 cards in Row 1 before crossing into the Public Ownership Graph in Row 2.
 */
function buildBomChainPrefix(bomHops: BomPathHop[]): {
  nodes: ChainNode[];
  edges: ChainEdge[];
} {
  if (bomHops.length === 0) return { nodes: [], edges: [] };

  const nodes: ChainNode[] = [];
  const edges: ChainEdge[] = [];

  const badgeForLabel = (label: string, subtitle: string): string => {
    if (label === "PurchaseOrder") return "PRIVATE BOM · PO";
    if (label === "Style") return "GARMENT STYLE";
    if (label === "Component") return "BOM COMPONENT";
    if (label === "Lot") {
      if (subtitle.includes("yarn")) return "TIER-2 YARN LOT";
      if (subtitle.includes("lint")) return "TIER-3 LINT LOT";
      if (subtitle.includes("fabric")) return "TIER-1 FABRIC LOT";
      return "BOM LOT";
    }
    return "BOM SUPPLIER";
  };

  let i = 0;
  const first = bomHops[0].from;
  nodes.push({
    key: `bom-${first.label}-${first.id}`,
    badge: badgeForLabel(first.label, first.subtitle),
    title: first.title,
    subtitle: first.subtitle,
    fullTooltip: `${first.label}: ${first.title} (${first.subtitle})`,
    tone: first.label === "Supplier" ? "supplier" : "bom",
  });

  while (i < bomHops.length) {
    const cur = bomHops[i];
    const next = bomHops[i + 1];

    if (
      cur.to.label === "Style" &&
      next &&
      next.from.label === "Style" &&
      next.to.label === "Component"
    ) {
      const mergedSub = `${next.to.subtitle} · ${next.edge.label}`;
      nodes.push({
        key: `bom-style-comp-${cur.to.id}-${next.to.id}`,
        badge: "STYLE & FABRIC",
        title: cur.to.title,
        subtitle: mergedSub,
        fullTooltip: `Style ${cur.to.title} / Component ${next.to.title} (${mergedSub})`,
        tone: "bom",
      });
      edges.push({
        label: next.edge.label,
        sublabel: "FOR_STYLE",
        styleKind: "bom",
        hopIndex: null,
      });
      i += 2;
      continue;
    }

    const isSupplier = cur.to.label === "Supplier";
    nodes.push({
      key: `bom-${cur.to.label}-${cur.to.id}-${i}`,
      badge: badgeForLabel(cur.to.label, cur.to.subtitle),
      title: cur.to.title,
      subtitle: cur.to.subtitle,
      fullTooltip: `${cur.to.label}: ${cur.to.title} (${cur.to.subtitle})`,
      tone: isSupplier ? "supplier" : "bom",
    });
    edges.push({
      label: cur.edge.label,
      sublabel: cur.edge.sublabel,
      styleKind: "bom",
      hopIndex: null,
    });
    i += 1;
  }

  return { nodes, edges };
}

export const PathGraph: React.FC<PathGraphProps> = ({
  paths,
  selectedHopIdx,
  onSelectHop,
  mode = "po",
}) => {
  const titleId = useId();
  const markerPrefix = useId().replace(/:/g, "");
  const [routeIdx, setRouteIdx] = useState(0);

  const groupedRoutes = groupExposurePaths(paths);
  if (groupedRoutes.length === 0) return null;

  const safeIdx = Math.min(routeIdx, groupedRoutes.length - 1);
  const activeGroup = groupedRoutes[safeIdx];
  const primary = activeGroup.primary;
  const listLabels = activeGroup.listNames.join(" + ");
  // Each list has its own effective date (e.g. CBP WRO 2020-11-30, DHS UFLPA June 21, 2022).
  const listDatesLabel = activeGroup.listNames
    .map((name, i) => `${name}${activeGroup.listDates[i] ? ` (${activeGroup.listDates[i]})` : ""}`)
    .join(" + ");
  const isDirectListing = primary.hops.length === 0;

  const stakeFullLabel = formatEffectiveStake(
    primary.effective_stake,
    primary.undisclosed_hops,
    { includeDetail: true }
  );
  const stakeCompactLabel = formatEffectiveStake(
    primary.effective_stake,
    primary.undisclosed_hops,
    { includeDetail: false }
  );

  const chainNodes: ChainNode[] = [];
  const chainEdges: ChainEdge[] = [];

  const bomPrefix = buildBomChainPrefix(primary.bom_hops ?? []);
  if (bomPrefix.nodes.length > 0) {
    chainNodes.push(...bomPrefix.nodes);
    chainEdges.push(...bomPrefix.edges);
  } else {
    chainNodes.push({
      key: `sup-${primary.supplier_id}`,
      badge: mode === "quick-screen" ? "SEARCH QUERY" : "BOM SUPPLIER",
      title: primary.supplier_name,
      subtitle:
        mode === "quick-screen" ? "Live Entity Lookup" : "Invoice Supplier",
      fullTooltip: `${primary.supplier_name}`,
      tone: "supplier",
    });
  }

  const matchPctLabel =
    typeof primary.match_score === "number"
      ? `MATCH ${(primary.match_score * 100).toFixed(1).replace(/\.0$/, "")}%`
      : "CONFIRMED";
  const matchSubLabel =
    mode === "quick-screen"
      ? primary.match_method || "fuzzy match"
      : "CANDIDATE_MATCH";

  if (isDirectListing) {
    const sub =
      altName(
        primary.matched_entity_name,
        primary.matched_entity_pinyin,
        primary.matched_entity_en
      ) || primary.matched_entity_id;
    chainNodes.push({
      key: `ent-${primary.matched_entity_id}`,
      badge: "DIRECT LISTED ENTITY",
      title: primary.matched_entity_name,
      subtitle: sub,
      fullTooltip: `${primary.matched_entity_name} (${sub})`,
      tone: "xpcc",
    });
    chainEdges.push({
      label: matchPctLabel,
      sublabel: matchSubLabel,
      styleKind: "join",
      hopIndex: null,
    });
  } else {
    primary.hops.forEach((hop, idx) => {
      if (idx === 0) {
        const fromSub =
          altName(hop.from.name, hop.from.name_pinyin, hop.from.name_en) || hop.from.id;
        chainNodes.push({
          key: `ent-${hop.from.id}`,
          badge: "PUBLIC ENTITY",
          title: hop.from.name,
          subtitle: fromSub,
          fullTooltip: `${hop.from.name}${fromSub !== hop.from.id ? ` — ${fromSub}` : ""}`,
          tone: "entity",
        });
        chainEdges.push({
          label: matchPctLabel,
          sublabel: matchSubLabel,
          styleKind: "join",
          hopIndex: null,
        });
      }

      const isXpccTarget = hop.to.id === primary.listed_entity_id;
      const toSub = altName(hop.to.name, hop.to.name_en, hop.to.name_pinyin) || hop.to.id;
      chainNodes.push({
        key: `ent-${hop.to.id}-${idx}`,
        badge: isXpccTarget
          ? "LISTED ENTITY"
          : hop.to.is_xpcc_root
            ? "XPCC DIVISION ROOT"
            : `OWNER HOP ${idx + 1}`,
        title: hop.to.name,
        subtitle: toSub,
        fullTooltip: `${hop.to.name}${toSub ? ` (${toSub})` : ""}`,
        tone: isXpccTarget ? "xpcc" : "entity",
      });

      chainEdges.push({
        label: hop.edge.derived
          ? "ORGAN"
          : hop.edge.pct !== null
            ? formatEquityPct(hop.edge.pct).replace(/\.0%$/, "%")
            : "?%",
        sublabel: hop.edge.derived
          ? "derived: true"
          : hop.edge.pct !== null
            ? "OWNED_BY"
            : "undisclosed",
        styleKind: hop.edge.derived ? "derived" : "equity",
        hopIndex: idx,
        sourceUrl: hop.edge.source_url,
      });
    });
  }

  chainNodes.push({
    key: "lists",
    badge: "FEDERAL LISTING",
    title: listLabels,
    subtitle: isDirectListing
      ? "Direct Entity Match"
      : `Stake ${primary.undisclosed_hops > 0 ? stakeCompactLabel : `= ${stakeCompactLabel}`}`,
    fullTooltip: `${listDatesLabel} — Effective stake ${stakeFullLabel}`,
    tone: "list",
  });
  chainEdges.push({
    label: "LISTED_ON",
    sublabel:
      activeGroup.listNames.length > 1
        ? `${activeGroup.listNames.length} listings`
        : compactDateLabel(activeGroup.listDates[0] ?? primary.effective_date),
    styleKind: "equity",
    hopIndex: null,
    sourceUrl: activeGroup.listUrls[0] ?? primary.source_url,
  });

  // Serpentine 2D grid layout (up to 5 cards per row)
  const maxCols = Math.min(5, chainNodes.length);
  const rows = Math.ceil(chainNodes.length / maxCols);
  const nodeWidth = 166;
  const nodeHeight = 76;
  const gapX = 76;
  const gapY = 78;
  const padX = 18;
  const padY = 24;

  const totalWidth =
    padX * 2 + maxCols * nodeWidth + (maxCols - 1) * gapX;
  const totalHeight =
    padY * 2 + rows * nodeHeight + (rows - 1) * gapY;

  // Keep cards readable on narrow mobile screens (horizontal scroll inside .graph-scroll)
  // while never stretching small 3-node graphs beyond 1:1 on desktop.
  const minMobileWidth = Math.min(totalWidth, maxCols >= 4 ? 760 : 540);

  function nodeCoords(index: number): { x: number; y: number; row: number; col: number } {
    const row = Math.floor(index / maxCols);
    const offsetInRow = index % maxCols;
    const col = row % 2 === 0 ? offsetInRow : maxCols - 1 - offsetInRow;
    const x = padX + col * (nodeWidth + gapX);
    const y = padY + row * (nodeHeight + gapY);
    return { x, y, row, col };
  }

  const bomMarkerId = `${markerPrefix}-arrow-bom`;
  const joinMarkerId = `${markerPrefix}-arrow-join`;
  const solidMarkerId = `${markerPrefix}-arrow-solid`;
  const dashedMarkerId = `${markerPrefix}-arrow-dashed`;

  const hasFullBomPrefix = bomPrefix.nodes.length > 1;
  const selectedHop =
    selectedHopIdx !== null ? primary.hops[selectedHopIdx] ?? null : null;

  const headingText = isDirectListing
    ? hasFullBomPrefix
      ? `Connected Graph Traversal: Private BOM → Direct Federal Listing (${listLabels})`
      : `Direct Federal Entity Listing (${listLabels})`
    : hasFullBomPrefix
      ? `Connected Graph Traversal: Private BOM → Public Ownership (${primary.equity_hops} equity hops + ${primary.organ_bridges} organ bridge)`
      : `Public Ownership Exposure Path (${primary.equity_hops} equity hops + ${primary.organ_bridges} derived organ bridge)`;

  return (
    <section className="panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <div>
          <h3 id={titleId}>{headingText}</h3>
          <p className="muted">
            {isDirectListing ? (
              <>
                Matched directly to an entity named on <strong>{listLabels}</strong> (0
                intermediate corporate ownership hops).
              </>
            ) : hasFullBomPrefix ? (
              <>
                One Cypher traversal joins your local exporter BOM (
                <code>:PurchaseOrder → :Lot → :Supplier</code>) via{" "}
                <code>:CANDIDATE_MATCH</code> to C4ADS equity (<code>:OWNED_BY</code>) and
                XPCC organ bridges (<code>:SUBORDINATE_ORGAN_OF &#123;derived: true&#125;</code>).
              </>
            ) : (
              <>
                Solid red lines show documented equity (<code>:OWNED_BY</code>). Dashed
                amber lines show XPCC division bridges (
                <code>:SUBORDINATE_ORGAN_OF &#123;derived: true&#125;</code>). Click any
                hop to verify its source record.
              </>
            )}
          </p>
        </div>

        <div className="graph-header-right">
          {groupedRoutes.length > 1 ? (
            <div className="route-switcher" role="group" aria-label="Parallel ownership routes">
              {groupedRoutes.map((g, idx) => (
                <button
                  key={g.routeKey}
                  type="button"
                  className={`btn-chip ${safeIdx === idx ? "btn-chip-active" : ""}`}
                  aria-pressed={safeIdx === idx}
                  onClick={() => {
                    setRouteIdx(idx);
                    onSelectHop(null);
                  }}
                >
                  Path {idx + 1}/{groupedRoutes.length}
                </button>
              ))}
            </div>
          ) : null}
          <div
            className="stake-pill"
            aria-label={
              isDirectListing
                ? `Direct listing on ${listLabels}`
                : `Effective stake ${stakeFullLabel}`
            }
          >
            {isDirectListing
              ? `Direct Listing · ${listLabels}`
              : `Effective stake ${primary.undisclosed_hops > 0 ? stakeFullLabel : `= ${stakeFullLabel}`}`}
          </div>
        </div>
      </div>

      <div className="graph-legend" aria-hidden="true">
        {hasFullBomPrefix ? (
          <span className="legend-item">
            <span className="legend-swatch swatch-bom" /> Private BOM (Local Only)
          </span>
        ) : null}
        <span className="legend-item">
          <span className="legend-swatch swatch-join" /> Cross-Script Entity Join
        </span>
        {!isDirectListing ? (
          <>
            <span className="legend-item">
              <span className="legend-swatch swatch-equity" /> Corporate Equity (:OWNED_BY)
            </span>
            <span className="legend-item">
              <span className="legend-swatch swatch-derived" /> XPCC Organ Bridge (derived)
            </span>
          </>
        ) : null}
        <span className="legend-item">
          <span className="legend-swatch swatch-listed" /> DHS UFLPA / CBP WRO
        </span>
      </div>

      <div
        className="graph-scroll"
        role="region"
        aria-label="Connected supply-chain and ownership exposure diagram"
        tabIndex={0}
      >
        <svg
          className="path-svg"
          style={{
            maxInlineSize: `${totalWidth}px`,
            minInlineSize: `${minMobileWidth}px`,
          }}
          role="img"
          aria-label={`Connected path for ${primary.supplier_name} to ${primary.listed_entity_name} on ${listLabels}`}
          viewBox={`0 0 ${totalWidth} ${totalHeight}`}
          width={totalWidth}
          height={totalHeight}
        >
          <title>
            Connected supply-chain and ownership path from {primary.supplier_name} to{" "}
            {primary.listed_entity_name}
          </title>
          <defs>
            <marker
              id={bomMarkerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0369a1" />
            </marker>
            <marker
              id={joinMarkerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#0f766e" />
            </marker>
            <marker
              id={solidMarkerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#b42318" />
            </marker>
            <marker
              id={dashedMarkerId}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#b54708" />
            </marker>
            {chainNodes.map((node, idx) => {
              const pos = nodeCoords(idx);
              return (
                <clipPath key={`clip-${node.key}`} id={`${markerPrefix}-clip-${idx}`}>
                  <rect
                    x={pos.x + 6}
                    y={pos.y + 4}
                    width={nodeWidth - 10}
                    height={nodeHeight - 8}
                    rx={6}
                  />
                </clipPath>
              );
            })}
          </defs>

          {hasFullBomPrefix && bomPrefix.nodes.length === 5 && rows >= 2 ? (
            <g aria-hidden="true">
              <rect
                x={8}
                y={8}
                width={totalWidth - 16}
                height={nodeHeight + 30}
                rx={10}
                fill="#f0f9ff"
                stroke="#bae6fd"
                strokeDasharray="4 4"
              />
              <text
                x={20}
                y={nodeHeight + 53}
                className="lane-divider-label"
              >
                PRIVATE EXPORTER BOM (ABOVE) ──▶ PUBLIC CORPORATE OWNERSHIP &amp; FEDERAL LISTS (BELOW)
              </text>
            </g>
          ) : null}

          {chainEdges.map((edge, idx) => {
            const fromPos = nodeCoords(idx);
            const toPos = nodeCoords(idx + 1);
            const sameRow = fromPos.row === toPos.row;
            const goingRight = toPos.col > fromPos.col;

            let pathD: string;
            let midX: number;
            let pillY: number;
            let subY: number;
            // Labels between two cards in a row must fit the gap (gapX); squeeze long ones
            // (e.g. SOURCED_FROM, MATCH 100%) instead of letting the cards cover them.
            const pillW = Math.min(edge.label.length > 7 ? 74 : 58, sameRow ? gapX - 8 : 74);

            if (sameRow && goingRight) {
              const x1 = fromPos.x + nodeWidth;
              const x2 = toPos.x - 4;
              const y = fromPos.y + nodeHeight / 2;
              pathD = `M ${x1} ${y} L ${x2} ${y}`;
              midX = (x1 + x2) / 2;
              pillY = y - 26;
              subY = y + 18;
            } else if (sameRow && !goingRight) {
              const x1 = fromPos.x;
              const x2 = toPos.x + nodeWidth + 4;
              const y = fromPos.y + nodeHeight / 2;
              pathD = `M ${x1} ${y} L ${x2} ${y}`;
              midX = (x1 + x2) / 2;
              pillY = y - 26;
              subY = y + 18;
            } else {
              const x = fromPos.x + nodeWidth / 2;
              const y1 = fromPos.y + nodeHeight;
              const y2 = toPos.y - 4;
              pathD = `M ${x} ${y1} L ${x} ${y2}`;
              midX = x - 50;
              pillY = (y1 + y2) / 2 - 11;
              subY = (y1 + y2) / 2 + 22;
            }

            const isSelected =
              edge.hopIndex !== null && selectedHopIdx === edge.hopIndex;
            const isAnimated = idx > 0;

            const lineClass =
              edge.styleKind === "bom"
                ? "edge-bom"
                : edge.styleKind === "join"
                  ? "edge-join"
                  : edge.styleKind === "derived"
                    ? "edge-dashed"
                    : "edge-solid";

            const pillClass =
              edge.styleKind === "bom"
                ? "edge-pill-bom"
                : edge.styleKind === "join"
                  ? "edge-pill-join"
                  : edge.styleKind === "derived"
                    ? "edge-pill-derived"
                    : "edge-pill";

            const markerId =
              edge.styleKind === "bom"
                ? bomMarkerId
                : edge.styleKind === "join"
                  ? joinMarkerId
                  : edge.styleKind === "derived"
                    ? dashedMarkerId
                    : solidMarkerId;

            return (
              <g
                key={`edge-${idx}`}
                className={edge.hopIndex !== null ? "svg-edge-clickable" : undefined}
                onClick={() => {
                  if (edge.hopIndex !== null) {
                    onSelectHop(
                      selectedHopIdx === edge.hopIndex ? null : edge.hopIndex
                    );
                  }
                }}
              >
                <path
                  d={pathD}
                  className={`edge-line ${lineClass} ${isAnimated ? "edge-animated" : ""} ${
                    isSelected ? "edge-selected" : ""
                  }`}
                  style={{ ["--hop-delay" as string]: `${idx * 85}ms` }}
                  markerEnd={`url(#${markerId})`}
                />
                <rect
                  x={midX - pillW / 2}
                  y={pillY}
                  width={pillW}
                  height={20}
                  rx={4}
                  className={pillClass}
                />
                <FitText
                  maxWidth={pillW - 6}
                  x={midX}
                  y={pillY + 14}
                  textAnchor="middle"
                  className="edge-pill-text"
                >
                  {edge.label}
                </FitText>
                <FitText
                  maxWidth={sameRow ? gapX - 8 : Number.POSITIVE_INFINITY}
                  x={midX}
                  y={subY}
                  textAnchor="middle"
                  className="edge-subtext"
                >
                  {edge.sublabel}
                </FitText>
              </g>
            );
          })}

          {chainNodes.map((node, idx) => {
            const { x, y } = nodeCoords(idx);
            const displayTitle = truncateVisual(cardTitle(node.title), 20);
            const displaySubtitle = truncateVisual(cardSubtitle(node.subtitle), 23);
            return (
              <g key={node.key} className={`svg-node tone-${node.tone}`}>
                <title>{node.fullTooltip}</title>
                <rect
                  x={x}
                  y={y}
                  width={nodeWidth}
                  height={nodeHeight}
                  rx={8}
                  className="node-box"
                />
                <g clipPath={`url(#${markerPrefix}-clip-${idx})`}>
                  <text x={x + 10} y={y + 19} className="node-badge">
                    {node.badge}
                  </text>
                  <text x={x + 10} y={y + 41} className="node-title">
                    {displayTitle}
                  </text>
                  <text x={x + 10} y={y + 60} className="node-subtitle">
                    {displaySubtitle}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Immediate Selected Hop Banner directly below SVG (works in both PO and Quick Screen modes) */}
      {selectedHop && selectedHopIdx !== null ? (
        <div className="selected-hop-card" role="status" aria-live="polite">
          <strong>Selected Hop #{selectedHopIdx + 1}:</strong>{" "}
          {selectedHop.from.name} → {selectedHop.to.name} ·{" "}
          {selectedHop.edge.derived
            ? `${selectedHop.edge.source} (${selectedHop.edge.basis ?? "XPCC organ"})`
            : `${selectedHop.edge.source} (${
                selectedHop.edge.pct !== null
                  ? `${formatEquityPct(selectedHop.edge.pct)} equity`
                  : "equity % undisclosed"
              })`}{" "}
          ·{" "}
          <a
            href={selectedHop.edge.source_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Verify C4ADS record
          </a>
          {selectedHop.edge.scope_url ? (
            <>
              {" · "}
              <a
                href={selectedHop.edge.scope_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                CBP WRO scope
              </a>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Direct federal listing provenance card when total_hops === 0 */}
      {isDirectListing && primary.source_url ? (
        <div className="hop-item">
          <div className="hop-select-btn">
            <span className="hop-index">Direct Listing</span>
            <span className="hop-names">
              <strong>{primary.matched_entity_name}</strong> is named directly on{" "}
              <strong>{listLabels}</strong>
              {activeGroup.listNames.length > 1
                ? ` (Effective: ${activeGroup.listNames
                    .map((name, i) => `${name} ${activeGroup.listDates[i] ?? ""}`.trim())
                    .join("; ")})`
                : primary.effective_date
                  ? ` (Effective: ${primary.effective_date})`
                  : ""}
            </span>
            <span className="tag tag-equity">LISTED_ON</span>
          </div>
          {activeGroup.listNames.map((name, i) => {
            const url = activeGroup.listUrls[i] || primary.source_url;
            return (
              <p className="hop-meta" key={name}>
                {activeGroup.listNames.length > 1 ? `${name} source: ` : "Official Source: "}
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {url}
                </a>
                {i === activeGroup.listNames.length - 1 && primary.fetched_at
                  ? ` · Snapshot fetched ${primary.fetched_at}`
                  : ""}
              </p>
            );
          })}
        </div>
      ) : null}

      {/* Accessible hop-by-hop semantic breakdown */}
      {primary.hops.length > 0 ? (
        <ol className="hop-list">
          {primary.hops.map((hop, idx) => {
            const isSelected = selectedHopIdx === idx;
            return (
              <li
                key={`${hop.from.id}-${hop.to.id}-${idx}`}
                className={`hop-item ${isSelected ? "hop-item-selected" : ""}`}
              >
                <button
                  type="button"
                  className="hop-select-btn"
                  aria-pressed={isSelected}
                  onClick={() => onSelectHop(isSelected ? null : idx)}
                >
                  <span className="hop-index">Hop {idx + 1}</span>
                  <span className="hop-names">
                    <strong>{hop.from.name}</strong>
                    {hop.from.name_pinyin ? ` (${hop.from.name_pinyin})` : ""} →{" "}
                    <strong>{hop.to.name}</strong>
                  </span>
                  <span
                    className={
                      hop.edge.derived ? "tag tag-derived" : "tag tag-equity"
                    }
                  >
                    {hop.edge.derived
                      ? "SUBORDINATE_ORGAN_OF (derived)"
                      : hop.edge.pct !== null
                        ? `OWNED_BY ${formatEquityPct(hop.edge.pct)}`
                        : "OWNED_BY (pct undisclosed)"}
                  </span>
                </button>
                {hop.from.address && idx === 0 ? (
                  <p className="hop-meta">Registered address: {hop.from.address}</p>
                ) : null}
                {hop.edge.source_url ? (
                  <p className="hop-meta">
                    {hop.edge.derived ? "C4ADS Root Record: " : "C4ADS Ownership Record: "}
                    <a
                      href={hop.edge.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {hop.edge.source_url}
                    </a>
                    {hop.edge.scope_url ? (
                      <>
                        {" · CBP WRO Scope: "}
                        <a
                          href={hop.edge.scope_url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Dec 2, 2020 XPCC Cotton Detention Order
                        </a>
                      </>
                    ) : null}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </section>
  );
};
