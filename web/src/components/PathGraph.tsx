import React, { useId } from "react";
import type { OwnershipPathMatch } from "../../../src/domain/types.js";

interface PathGraphProps {
  paths: OwnershipPathMatch[];
  selectedHopIdx: number | null;
  onSelectHop: (idx: number | null) => void;
}

const CJK_CHAR_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/**
 * Truncates mixed CJK + ASCII strings by visual cell width (CJK = 2 units, ASCII = 1 unit)
 * so full-width Chinese company names never bleed past SVG card boundaries.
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

export const PathGraph: React.FC<PathGraphProps> = ({
  paths,
  selectedHopIdx,
  onSelectHop,
}) => {
  const titleId = useId();
  const markerPrefix = useId().replace(/:/g, "");
  const primary = paths[0];
  if (!primary) return null;

  const listLabels = Array.from(new Set(paths.map((p) => p.list_name))).join(" + ");
  const stakePct = (primary.effective_stake * 100).toFixed(2);

  interface ChainNode {
    key: string;
    badge: string;
    title: string;
    subtitle: string;
    fullTooltip: string;
    tone: "supplier" | "entity" | "xpcc" | "list";
  }

  interface ChainEdge {
    label: string;
    sublabel: string;
    derived: boolean;
    hopIndex: number | null;
    sourceUrl?: string;
  }

  const chainNodes: ChainNode[] = [
    {
      key: `sup-${primary.supplier_id}`,
      badge: "BOM SUPPLIER",
      title: primary.supplier_name,
      subtitle: "Tier-3 Lint Invoice",
      fullTooltip: `${primary.supplier_name} (Tier-3 Lint Supplier)`,
      tone: "supplier",
    },
  ];
  const chainEdges: ChainEdge[] = [];

  if (primary.hops.length === 0) {
    const sub =
      primary.matched_entity_pinyin ||
      primary.matched_entity_en ||
      primary.matched_entity_id;
    chainNodes.push({
      key: `ent-${primary.matched_entity_id}`,
      badge: "DIRECT MATCH",
      title: primary.matched_entity_name,
      subtitle: sub,
      fullTooltip: `${primary.matched_entity_name} (${sub})`,
      tone: "xpcc",
    });
    chainEdges.push({
      label: "CONFIRMED",
      sublabel: "direct match",
      derived: false,
      hopIndex: null,
    });
  } else {
    primary.hops.forEach((hop, idx) => {
      if (idx === 0) {
        const fromSub =
          hop.from.name_pinyin || hop.from.name_en || hop.from.id;
        chainNodes.push({
          key: `ent-${hop.from.id}`,
          badge: "MATCHED ENTITY",
          title: hop.from.name,
          subtitle: fromSub,
          fullTooltip: `${hop.from.name}${hop.from.name_pinyin ? ` — ${hop.from.name_pinyin}` : ""}`,
          tone: "entity",
        });
        chainEdges.push({
          label: "CONFIRMED",
          sublabel: "user verified",
          derived: false,
          hopIndex: null,
        });
      }

      const isXpccTarget = hop.to.id === primary.listed_entity_id;
      const toSub = hop.to.name_en || hop.to.name_pinyin || hop.to.id;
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
            ? `${(hop.edge.pct * 100).toFixed(0)}%`
            : "?%",
        sublabel: hop.edge.derived ? "derived: true" : "OWNED_BY",
        derived: hop.edge.derived,
        hopIndex: idx,
        sourceUrl: hop.edge.source_url,
      });
    });
  }

  chainNodes.push({
    key: "lists",
    badge: "FEDERAL LISTING",
    title: listLabels,
    subtitle: `Effective stake ≈ ${stakePct}%`,
    fullTooltip: `${listLabels} — Effective stake ≈ ${stakePct}%`,
    tone: "list",
  });
  chainEdges.push({
    label: "LISTED_ON",
    sublabel: primary.effective_date || "Active",
    derived: false,
    hopIndex: null,
    sourceUrl: primary.source_url,
  });

  // Serpentine (boustrophedon) 2D grid layout: up to 5 cards per row so a 9-node
  // 6-hop chain fits comfortably inside a single desktop viewport without horizontal cutoff.
  const maxCols = Math.min(5, chainNodes.length);
  const rows = Math.ceil(chainNodes.length / maxCols);
  const nodeWidth = 166;
  const nodeHeight = 76;
  const gapX = 64;
  const gapY = 78;
  const padX = 18;
  const padY = 22;

  const totalWidth =
    padX * 2 + maxCols * nodeWidth + (maxCols - 1) * gapX;
  const totalHeight =
    padY * 2 + rows * nodeHeight + (rows - 1) * gapY;

  function nodeCoords(index: number): { x: number; y: number; row: number; col: number } {
    const row = Math.floor(index / maxCols);
    const offsetInRow = index % maxCols;
    const col = row % 2 === 0 ? offsetInRow : maxCols - 1 - offsetInRow;
    const x = padX + col * (nodeWidth + gapX);
    const y = padY + row * (nodeHeight + gapY);
    return { x, y, row, col };
  }

  const solidMarkerId = `${markerPrefix}-arrow-solid`;
  const dashedMarkerId = `${markerPrefix}-arrow-dashed`;

  return (
    <section className="panel" aria-labelledby={titleId}>
      <div className="panel-header">
        <div>
          <h3 id={titleId}>
            Ownership Exposure Path ({primary.equity_hops} equity hops +{" "}
            {primary.organ_bridges} derived organ bridge)
          </h3>
          <p className="muted">
            Solid lines show documented equity (<code>:OWNED_BY</code>). Dashed lines
            show documented XPCC division links (
            <code>:SUBORDINATE_ORGAN_OF &#123;derived: true&#125;</code>). Click any hop
            to inspect its source record.
          </p>
        </div>
        <div className="stake-pill" aria-label={`Effective stake ${stakePct} percent`}>
          Effective stake ≈ {stakePct}%
          {primary.has_unknown_pct ? " (contains unknown %)" : ""}
        </div>
      </div>

      <div
        className="graph-scroll"
        role="region"
        aria-label="Ownership exposure diagram"
        tabIndex={0}
      >
        <svg
          className="path-svg"
          role="img"
          aria-label={`Ownership path from ${primary.supplier_name} through ${primary.equity_hops} equity hops and ${primary.organ_bridges} derived bridge to ${primary.listed_entity_name} on ${listLabels} with effective stake ${stakePct}%`}
          viewBox={`0 0 ${totalWidth} ${totalHeight}`}
          width={totalWidth}
          height={totalHeight}
        >
          <title>
            Ownership path from {primary.supplier_name} to {primary.listed_entity_name}
          </title>
          <defs>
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
                    width={nodeWidth - 12}
                    height={nodeHeight - 8}
                    rx={6}
                  />
                </clipPath>
              );
            })}
          </defs>

          {chainEdges.map((edge, idx) => {
            const fromPos = nodeCoords(idx);
            const toPos = nodeCoords(idx + 1);
            const sameRow = fromPos.row === toPos.row;
            const goingRight = toPos.col > fromPos.col;

            let pathD: string;
            let midX: number;
            let pillY: number;
            let subY: number;
            const pillW = 56;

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
              // Vertical serpentine turn between rows
              const x = fromPos.x + nodeWidth / 2;
              const y1 = fromPos.y + nodeHeight;
              const y2 = toPos.y - 4;
              pathD = `M ${x} ${y1} L ${x} ${y2}`;
              midX = x - 44;
              pillY = (y1 + y2) / 2 - 11;
              subY = (y1 + y2) / 2 + 22;
            }

            const isSelected =
              edge.hopIndex !== null && selectedHopIdx === edge.hopIndex;
            const isAnimated = idx > 0;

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
                  className={`edge-line ${
                    edge.derived ? "edge-dashed" : "edge-solid"
                  } ${isAnimated ? "edge-animated" : ""} ${
                    isSelected ? "edge-selected" : ""
                  }`}
                  style={{ ["--hop-delay" as string]: `${idx * 110}ms` }}
                  markerEnd={`url(#${edge.derived ? dashedMarkerId : solidMarkerId})`}
                />
                <rect
                  x={midX - pillW / 2}
                  y={pillY}
                  width={pillW}
                  height={20}
                  rx={4}
                  className={edge.derived ? "edge-pill-derived" : "edge-pill"}
                />
                <text
                  x={midX}
                  y={pillY + 14}
                  textAnchor="middle"
                  className="edge-pill-text"
                >
                  {edge.label}
                </text>
                <text
                  x={midX}
                  y={subY}
                  textAnchor="middle"
                  className="edge-subtext"
                >
                  {edge.sublabel}
                </text>
              </g>
            );
          })}

          {chainNodes.map((node, idx) => {
            const { x, y } = nodeCoords(idx);
            const displayTitle = truncateVisual(node.title, 22);
            const displaySubtitle = truncateVisual(node.subtitle, 24);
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

      {/* Accessible hop-by-hop semantic breakdown */}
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
                      ? `OWNED_BY ${(hop.edge.pct * 100).toFixed(1)}%`
                      : "OWNED_BY (?%)"}
                </span>
              </button>
              {hop.from.address && idx === 0 ? (
                <p className="hop-meta">Registered address: {hop.from.address}</p>
              ) : null}
              {hop.edge.source_url ? (
                <p className="hop-meta">
                  Source:{" "}
                  <a
                    href={hop.edge.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {hop.edge.source_url}
                  </a>
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
};
