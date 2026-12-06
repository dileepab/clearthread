import React, { useId } from "react";
import type { OwnershipPathMatch } from "../../../src/domain/types.js";

interface PathGraphProps {
  paths: OwnershipPathMatch[];
  selectedHopIdx: number | null;
  onSelectHop: (idx: number | null) => void;
}

export const PathGraph: React.FC<PathGraphProps> = ({
  paths,
  selectedHopIdx,
  onSelectHop,
}) => {
  const titleId = useId();
  const primary = paths[0];
  if (!primary) return null;

  const listLabels = Array.from(new Set(paths.map((p) => p.list_name))).join(" + ");
  const stakePct = (primary.effective_stake * 100).toFixed(2);

  // Build ordered visual chain: Supplier -> Matched Entity -> ... -> Listed Entity -> Official Lists
  const nodeWidth = 178;
  const nodeHeight = 76;
  const gapX = 78;
  const startX = 20;
  const centerY = 92;

  interface ChainNode {
    key: string;
    badge: string;
    title: string;
    subtitle: string;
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
      tone: "supplier",
    },
  ];
  const chainEdges: ChainEdge[] = [];

  if (primary.hops.length === 0) {
    chainNodes.push({
      key: `ent-${primary.matched_entity_id}`,
      badge: "DIRECT MATCH",
      title: primary.matched_entity_name,
      subtitle: primary.matched_entity_pinyin || primary.matched_entity_en || primary.matched_entity_id,
      tone: "xpcc",
    });
    chainEdges.push({
      label: "CONFIRMED",
      sublabel: "direct entity match",
      derived: false,
      hopIndex: null,
    });
  } else {
    primary.hops.forEach((hop, idx) => {
      if (idx === 0) {
        chainNodes.push({
          key: `ent-${hop.from.id}`,
          badge: "MATCHED ENTITY",
          title: hop.from.name,
          subtitle: hop.from.name_pinyin || hop.from.name_en || hop.from.id,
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
      chainNodes.push({
        key: `ent-${hop.to.id}-${idx}`,
        badge: isXpccTarget
          ? "LISTED ENTITY"
          : hop.to.is_xpcc_root
            ? "XPCC DIVISION ROOT"
            : `OWNER HOP ${idx + 1}`,
        title: hop.to.name,
        subtitle: hop.to.name_en || hop.to.name_pinyin || hop.to.id,
        tone: isXpccTarget ? "xpcc" : "entity",
      });

      chainEdges.push({
        label: hop.edge.derived
          ? "ORGAN BRIDGE"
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
    tone: "list",
  });
  chainEdges.push({
    label: "LISTED_ON",
    sublabel: primary.effective_date || "Active",
    derived: false,
    hopIndex: null,
    sourceUrl: primary.source_url,
  });

  const totalWidth =
    startX * 2 + chainNodes.length * nodeWidth + (chainNodes.length - 1) * gapX;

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
            <code>:SUBORDINATE_ORGAN_OF &#123;derived: true&#125;</code>).
          </p>
        </div>
        <div className="stake-pill" aria-label={`Effective stake ${stakePct} percent`}>
          Effective stake ≈ {stakePct}%
          {primary.has_unknown_pct ? " (contains unknown %)" : ""}
        </div>
      </div>

      <div className="graph-scroll">
        <svg
          className="path-svg"
          role="img"
          aria-label={`Ownership path from ${primary.supplier_name} through ${primary.equity_hops} equity hops and ${primary.organ_bridges} derived bridge to ${primary.listed_entity_name} on ${listLabels} with effective stake ${stakePct}%`}
          viewBox={`0 0 ${totalWidth} 195`}
          width={totalWidth}
          height={195}
        >
          <title>
            Ownership path from {primary.supplier_name} to {primary.listed_entity_name}
          </title>
          <defs>
            <marker
              id="arrow-solid"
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
              id="arrow-dashed"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#b54708" />
            </marker>
          </defs>

          {chainEdges.map((edge, idx) => {
            const x1 = startX + idx * (nodeWidth + gapX) + nodeWidth;
            const x2 = x1 + gapX - 4;
            const y = centerY;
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
                <line
                  x1={x1}
                  y1={y}
                  x2={x2}
                  y2={y}
                  className={`edge-line ${
                    edge.derived ? "edge-dashed" : "edge-solid"
                  } ${isAnimated ? "edge-animated" : ""} ${
                    isSelected ? "edge-selected" : ""
                  }`}
                  style={{ ["--hop-delay" as string]: `${idx * 140}ms` }}
                  markerEnd={
                    edge.derived ? "url(#arrow-dashed)" : "url(#arrow-solid)"
                  }
                />
                <rect
                  x={x1 + 6}
                  y={y - 26}
                  width={gapX - 16}
                  height={20}
                  rx={4}
                  className={edge.derived ? "edge-pill-derived" : "edge-pill"}
                />
                <text
                  x={x1 + (gapX - 4) / 2}
                  y={y - 12}
                  textAnchor="middle"
                  className="edge-pill-text"
                >
                  {edge.label}
                </text>
                <text
                  x={x1 + (gapX - 4) / 2}
                  y={y + 18}
                  textAnchor="middle"
                  className="edge-subtext"
                >
                  {edge.sublabel}
                </text>
              </g>
            );
          })}

          {chainNodes.map((node, idx) => {
            const x = startX + idx * (nodeWidth + gapX);
            const y = centerY - nodeHeight / 2;
            return (
              <g key={node.key} className={`svg-node tone-${node.tone}`}>
                <rect
                  x={x}
                  y={y}
                  width={nodeWidth}
                  height={nodeHeight}
                  rx={8}
                  className="node-box"
                />
                <text x={x + 10} y={y + 18} className="node-badge">
                  {node.badge}
                </text>
                <text x={x + 10} y={y + 40} className="node-title">
                  {node.title.length > 20
                    ? `${node.title.slice(0, 19)}…`
                    : node.title}
                </text>
                <text x={x + 10} y={y + 60} className="node-subtitle">
                  {node.subtitle.length > 24
                    ? `${node.subtitle.slice(0, 23)}…`
                    : node.subtitle}
                </text>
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
