"use client";

import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import styles from "./NetworkMapScreen.module.css";
import {
  Users,
  Building,
  Truck,
  Search,
  RefreshCw,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  ChevronDown,
  ChevronUp
} from "lucide-react";

interface NetworkMapScreenProps {
  brokersList: any[];
  companiesList: any[];
  driversList: any[];
  sucursalesList: any[];
  deliveriesList: any[];
  isRefreshing?: boolean;
  onRefresh: () => void;
}

interface TreeEdge {
  key: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
}

const LINE_COLOR_IDLE = "#cbd5e1";
const LINE_COLOR_ACTIVE = "#000000";

function extractBrokerCompanyIds(broker: any): string[] {
  if (!broker || !broker.empresas_asociadas) return [];
  if (Array.isArray(broker.empresas_asociadas)) {
    return broker.empresas_asociadas.map((id: any) => String(id).trim()).filter(Boolean);
  }
  if (typeof broker.empresas_asociadas === "string" && broker.empresas_asociadas.trim()) {
    try {
      const parsed = JSON.parse(broker.empresas_asociadas);
      if (Array.isArray(parsed)) return parsed.map((id: any) => String(id).trim()).filter(Boolean);
    } catch {
      return broker.empresas_asociadas.split(",").map((s: string) => s.trim()).filter(Boolean);
    }
  }
  return [];
}

function getInitials(name?: string): string {
  const clean = String(name || "?").trim();
  if (!clean) return "?";
  return clean
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export const NetworkMapScreen: React.FC<NetworkMapScreenProps> = ({
  brokersList,
  companiesList,
  driversList,
  sucursalesList,
  deliveriesList,
  isRefreshing = false,
  onRefresh
}) => {
  const [perspective, setPerspective] = useState<"brokers" | "companies">("brokers");
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "online">("all");
  const [hoveredRootId, setHoveredRootId] = useState<string | null>(null);
  const [collapsedRootIds, setCollapsedRootIds] = useState<Record<string, boolean>>({});
  const [zoom, setZoom] = useState<number>(1);
  const [isPanning, setIsPanning] = useState(false);
  const [treeEdgesMap, setTreeEdgesMap] = useState<Record<string, { w: number; h: number; edges: TreeEdge[] }>>({});

  const viewportRef = useRef<HTMLDivElement>(null);
  const panStartRef = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null);

  const treeRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const hubRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const branchHeaderRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const childCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Normalized relationships between Brokers, Companies, and Drivers
  const normalizedData = useMemo(() => {
    const compBrokerIds = new Map<string, string[]>();
    const brokerCompIds = new Map<string, string[]>();
    const brokerDriverIds = new Map<string, string[]>();

    companiesList.forEach((c) => {
      compBrokerIds.set(String(c.idEmpresa || c.id).toLowerCase(), []);
    });

    brokersList.forEach((b) => {
      const bId = String(b.id);
      const rawCompIds = extractBrokerCompanyIds(b);
      const matchedComps: string[] = [];

      rawCompIds.forEach((rawCid) => {
        const lowerCid = rawCid.toLowerCase();
        const foundComp = companiesList.find(
          (c) =>
            String(c.idEmpresa || "").toLowerCase() === lowerCid ||
            String(c.id || "").toLowerCase() === lowerCid
        );
        if (foundComp) {
          const compKey = String(foundComp.idEmpresa || foundComp.id).toLowerCase();
          if (!matchedComps.includes(compKey)) matchedComps.push(compKey);
          const existing = compBrokerIds.get(compKey) || [];
          if (!existing.includes(bId)) compBrokerIds.set(compKey, [...existing, bId]);
        }
      });

      brokerCompIds.set(bId, matchedComps);

      const matchedDrivers = driversList
        .filter((d) => String(d.broker_id || "") === bId)
        .map((d) => String(d.id_repartidor || d.id));
      brokerDriverIds.set(bId, matchedDrivers);
    });

    const unassignedCompaniesCount = companiesList.filter((c) => {
      const key = String(c.idEmpresa || c.id).toLowerCase();
      return (compBrokerIds.get(key) || []).length === 0;
    }).length;

    const unassignedDriversCount = driversList.filter(
      (d) => !d.broker_id || !brokersList.some((b) => String(b.id) === String(d.broker_id))
    ).length;

    return {
      compBrokerIds,
      brokerCompIds,
      brokerDriverIds,
      unassignedCompaniesCount,
      unassignedDriversCount
    };
  }, [brokersList, companiesList, driversList]);

  // Unified tree model for whichever perspective is active ("brokers" or "companies")
  const visibleTrees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    if (perspective === "brokers") {
      return brokersList
        .filter((b) => {
          const bId = String(b.id);
          if (entityFilter !== "all" && bId !== entityFilter) return false;
          if (statusFilter === "active" && b.status === "inactive") return false;

          const dIds = normalizedData.brokerDriverIds.get(bId) || [];
          if (statusFilter === "online") {
            const hasOnline = dIds.some(
              (did) => driversList.find((d) => String(d.id_repartidor || d.id) === did)?.is_online
            );
            if (!hasOnline) return false;
          }

          if (!q) return true;
          const bMatch =
            String(b.name || "").toLowerCase().includes(q) ||
            String(b.email || "").toLowerCase().includes(q) ||
            String(b.phone || "").toLowerCase().includes(q);
          if (bMatch) return true;

          const cIds = normalizedData.brokerCompIds.get(bId) || [];
          const hasComp = cIds.some((cid) => {
            const comp = companiesList.find((c) => String(c.idEmpresa || c.id).toLowerCase() === cid);
            return comp && String(comp.NombreEmpresa || comp.Nombre_Empresa || "").toLowerCase().includes(q);
          });
          if (hasComp) return true;

          return dIds.some((did) => {
            const drv = driversList.find((d) => String(d.id_repartidor || d.id) === did);
            return drv && (String(drv.name || "").toLowerCase().includes(q) || String(drv.phone || "").toLowerCase().includes(q));
          });
        })
        .map((broker) => {
          const bId = String(broker.id);
          const compIds = normalizedData.brokerCompIds.get(bId) || [];
          const brokerComps = compIds
            .map((cid) => companiesList.find((c) => String(c.idEmpresa || c.id).toLowerCase() === cid))
            .filter(Boolean);

          const dIds = normalizedData.brokerDriverIds.get(bId) || [];
          const brokerDrvs = dIds
            .map((did) => driversList.find((d) => String(d.id_repartidor || d.id) === did))
            .filter((d) => d && (statusFilter !== "online" || d.is_online));

          const onlineCount = brokerDrvs.filter((d: any) => d.is_online).length;
          const brokerDeliveriesCount = deliveriesList.filter((del) => {
            const dMatch = dIds.includes(String(del.id_repartidor || del.repartidor_id));
            const cMatch = compIds.includes(String(del.idEmpresa || "").toLowerCase());
            return dMatch || cMatch;
          }).length;

          return {
            rootKey: `broker-${bId}`,
            title: broker.name || "Broker",
            subtitle: broker.email || broker.phone || "Sin correo",
            initials: getInitials(broker.name),
            logo: "",
            badges: [
              { label: `${brokerComps.length} ${brokerComps.length === 1 ? "empresa" : "empresas"}`, icon: "company" as const },
              { label: `${brokerDrvs.length} rep. (${onlineCount} en línea)`, icon: "driver" as const },
              { label: `${brokerDeliveriesCount} envíos` },
              { label: `${Number(broker.comision_porcentaje) || 20}%` }
            ],
            leftBranch: {
              title: "Empresas",
              icon: "company" as const,
              emptyText: "Sin empresas afiliadas",
              items: brokerComps.map((c: any) => {
                const cid = String(c.idEmpresa || c.id);
                const cidLower = cid.toLowerCase();
                const sucsCount = sucursalesList.filter(
                  (s) => String(s.IDEmpresa || "").toLowerCase() === cidLower
                ).length;
                return {
                  key: `broker-${bId}__comp__${cidLower}`,
                  title: c.NombreEmpresa || c.Nombre_Empresa || cid,
                  subtitle: `${sucsCount} ${sucsCount === 1 ? "sucursal" : "sucursales"}`,
                  initials: getInitials(c.NombreEmpresa || c.Nombre_Empresa),
                  logo: c.logoEmpresa || c.foto_empresa || "",
                  statusBadge: null
                };
              })
            },
            rightBranch: {
              title: "Repartidores",
              icon: "driver" as const,
              emptyText: "Sin repartidores asignados",
              items: brokerDrvs.map((d: any) => {
                const did = String(d.id_repartidor || d.id);
                return {
                  key: `broker-${bId}__drv__${did}`,
                  title: d.name || "Repartidor",
                  subtitle: `${d.vehicle || "Moto"} • ${d.phone || "Sin tel."}`,
                  initials: getInitials(d.name),
                  logo: "",
                  statusBadge: {
                    label: d.is_online ? "En línea" : "Offline",
                    online: Boolean(d.is_online)
                  }
                };
              })
            }
          };
        });
    }

    // Perspective: "companies" (Empresas at top -> Brokers Afiliados & Repartidores de Cobertura below)
    return companiesList
      .filter((comp) => {
        const cidLower = String(comp.idEmpresa || comp.id).toLowerCase();
        if (entityFilter !== "all" && cidLower !== entityFilter.toLowerCase()) return false;

        const linkedBrokerIds = normalizedData.compBrokerIds.get(cidLower) || [];
        const linkedBrokers = linkedBrokerIds
          .map((bId) => brokersList.find((b) => String(b.id) === bId))
          .filter(Boolean);

        if (statusFilter === "active" && !linkedBrokers.some((b) => b.status !== "inactive")) {
          return false;
        }

        const coveredDriverIdsSet = new Set<string>();
        linkedBrokers.forEach((b) => {
          (normalizedData.brokerDriverIds.get(String(b.id)) || []).forEach((did) => coveredDriverIdsSet.add(did));
        });
        const coveredDrivers = Array.from(coveredDriverIdsSet)
          .map((did) => driversList.find((d) => String(d.id_repartidor || d.id) === did))
          .filter(Boolean);

        if (statusFilter === "online" && !coveredDrivers.some((d) => d.is_online)) {
          return false;
        }

        if (!q) return true;
        const compMatch =
          String(comp.NombreEmpresa || comp.Nombre_Empresa || "").toLowerCase().includes(q) ||
          String(comp.urlEmpresa || comp.urlEmpresaUnico || cidLower).toLowerCase().includes(q);
        if (compMatch) return true;

        const brokerMatch = linkedBrokers.some(
          (b) => String(b.name || "").toLowerCase().includes(q) || String(b.email || "").toLowerCase().includes(q)
        );
        if (brokerMatch) return true;

        return coveredDrivers.some(
          (d) => String(d.name || "").toLowerCase().includes(q) || String(d.phone || "").toLowerCase().includes(q)
        );
      })
      .map((comp) => {
        const cid = String(comp.idEmpresa || comp.id);
        const cidLower = cid.toLowerCase();
        const compName = comp.NombreEmpresa || comp.Nombre_Empresa || cid;
        const compLogo = comp.logoEmpresa || comp.foto_empresa || "";
        const compSucs = sucursalesList.filter((s) => String(s.IDEmpresa || "").toLowerCase() === cidLower);

        const linkedBrokerIds = normalizedData.compBrokerIds.get(cidLower) || [];
        const linkedBrokers = linkedBrokerIds
          .map((bId) => brokersList.find((b) => String(b.id) === bId))
          .filter((b) => b && (statusFilter !== "active" || b.status !== "inactive"));

        const coveredDriverIdsSet = new Set<string>();
        linkedBrokers.forEach((b) => {
          (normalizedData.brokerDriverIds.get(String(b.id)) || []).forEach((did) => coveredDriverIdsSet.add(did));
        });
        const coveredDrivers = Array.from(coveredDriverIdsSet)
          .map((did) => driversList.find((d) => String(d.id_repartidor || d.id) === did))
          .filter((d) => d && (statusFilter !== "online" || d.is_online));

        const onlineCount = coveredDrivers.filter((d: any) => d.is_online).length;
        const compDeliveriesCount = deliveriesList.filter(
          (del) => String(del.idEmpresa || "").toLowerCase() === cidLower
        ).length;

        return {
          rootKey: `comp-${cidLower}`,
          title: compName,
          subtitle: `${compSucs.length} ${compSucs.length === 1 ? "sucursal" : "sucursales"} • /${comp.urlEmpresa || comp.urlEmpresaUnico || cid}`,
          initials: getInitials(compName),
          logo: compLogo,
          badges: [
            { label: `${linkedBrokers.length} ${linkedBrokers.length === 1 ? "broker" : "brokers"}`, icon: "broker" as const },
            { label: `${coveredDrivers.length} rep. (${onlineCount} en línea)`, icon: "driver" as const },
            { label: `${compDeliveriesCount} envíos` }
          ],
          leftBranch: {
            title: "Brokers Afiliados",
            icon: "broker" as const,
            emptyText: "Sin broker afiliado",
            items: linkedBrokers.map((b: any) => {
              const bId = String(b.id);
              const bDrvCount = (normalizedData.brokerDriverIds.get(bId) || []).length;
              return {
                key: `comp-${cidLower}__broker__${bId}`,
                title: b.name || "Broker",
                subtitle: `${bDrvCount} ${bDrvCount === 1 ? "repartidor" : "repartidores"} • ${Number(b.comision_porcentaje) || 20}%`,
                initials: getInitials(b.name),
                logo: "",
                statusBadge: {
                  label: b.status === "inactive" ? "Inactivo" : "Activo",
                  online: b.status !== "inactive"
                }
              };
            })
          },
          rightBranch: {
            title: "Repartidores",
            icon: "driver" as const,
            emptyText: "Sin repartidores asignados",
            items: coveredDrivers.map((d: any) => {
              const did = String(d.id_repartidor || d.id);
              const drvBroker = brokersList.find((b) => String(b.id) === String(d.broker_id));
              return {
                key: `comp-${cidLower}__drv__${did}`,
                title: d.name || "Repartidor",
                subtitle: `${drvBroker?.name || d.vehicle || "Moto"} • ${d.phone || "Sin tel."}`,
                initials: getInitials(d.name),
                logo: "",
                statusBadge: {
                  label: d.is_online ? "En línea" : "Offline",
                  online: Boolean(d.is_online)
                }
              };
            })
          }
        };
      });
  }, [perspective, brokersList, companiesList, driversList, sucursalesList, deliveriesList, normalizedData, searchQuery, entityFilter, statusFilter]);

  // Measure vertical tree SVG connectors
  const recomputeTreeEdges = useCallback(() => {
    const nextMap: Record<string, { w: number; h: number; edges: TreeEdge[] }> = {};

    visibleTrees.forEach((tree) => {
      const rKey = tree.rootKey;
      const treeEl = treeRefs.current[rKey];
      const hubEl = hubRefs.current[rKey];
      if (!treeEl || !hubEl) return;

      const treeRect = treeEl.getBoundingClientRect();
      const getBox = (el: HTMLDivElement | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: (r.left - treeRect.left) / zoom,
          y: (r.top - treeRect.top) / zoom,
          w: r.width / zoom,
          h: r.height / zoom
        };
      };

      const hubBox = getBox(hubEl);
      if (!hubBox) return;

      const color = hoveredRootId === rKey ? LINE_COLOR_ACTIVE : LINE_COLOR_IDLE;
      const edges: TreeEdge[] = [];

      const leftHeaderBox = getBox(branchHeaderRefs.current[`${rKey}__left`]);
      const rightHeaderBox = getBox(branchHeaderRefs.current[`${rKey}__right`]);

      const hubBottomX = hubBox.x + hubBox.w / 2;
      const hubBottomY = hubBox.y + hubBox.h;

      if (leftHeaderBox) {
        const x2 = leftHeaderBox.x + leftHeaderBox.w / 2;
        const y2 = leftHeaderBox.y;
        const dy = Math.max(18, Math.abs(y2 - hubBottomY) * 0.55);
        edges.push({
          key: `hub-${rKey}-left`,
          d: `M ${hubBottomX} ${hubBottomY} C ${hubBottomX} ${hubBottomY + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
          x1: hubBottomX,
          y1: hubBottomY,
          x2,
          y2,
          color
        });
      }

      if (rightHeaderBox) {
        const x2 = rightHeaderBox.x + rightHeaderBox.w / 2;
        const y2 = rightHeaderBox.y;
        const dy = Math.max(18, Math.abs(y2 - hubBottomY) * 0.55);
        edges.push({
          key: `hub-${rKey}-right`,
          d: `M ${hubBottomX} ${hubBottomY} C ${hubBottomX} ${hubBottomY + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
          x1: hubBottomX,
          y1: hubBottomY,
          x2,
          y2,
          color
        });
      }

      const connectStack = (headerBox: ReturnType<typeof getBox>, cardKeys: string[], prefix: string) => {
        if (!headerBox || cardKeys.length === 0) return;
        let prevBottomX = headerBox.x + headerBox.w / 2;
        let prevBottomY = headerBox.y + headerBox.h;

        cardKeys.forEach((ck, idx) => {
          const cBox = getBox(childCardRefs.current[ck]);
          if (!cBox) return;
          const x2 = cBox.x + cBox.w / 2;
          const y2 = cBox.y;
          edges.push({
            key: `${prefix}-${rKey}-${idx}`,
            d: `M ${prevBottomX} ${prevBottomY} L ${x2} ${y2}`,
            x1: prevBottomX,
            y1: prevBottomY,
            x2,
            y2,
            color
          });
          prevBottomX = x2;
          prevBottomY = cBox.y + cBox.h;
        });
      };

      connectStack(
        leftHeaderBox,
        tree.leftBranch.items.map((item) => item.key),
        "lstack"
      );
      connectStack(
        rightHeaderBox,
        tree.rightBranch.items.map((item) => item.key),
        "rstack"
      );

      nextMap[rKey] = {
        w: treeEl.offsetWidth,
        h: treeEl.offsetHeight,
        edges
      };
    });

    setTreeEdgesMap(nextMap);
  }, [visibleTrees, hoveredRootId, zoom]);

  useEffect(() => {
    const raf = requestAnimationFrame(() => recomputeTreeEdges());
    const timer = setTimeout(() => recomputeTreeEdges(), 140);

    const ro = new ResizeObserver(() => recomputeTreeEdges());
    Object.values(treeRefs.current).forEach((el) => {
      if (el) ro.observe(el);
    });
    window.addEventListener("resize", recomputeTreeEdges);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      ro.disconnect();
      window.removeEventListener("resize", recomputeTreeEdges);
    };
  }, [recomputeTreeEdges, collapsedRootIds]);

  // Pan handlers
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest("button") || target.closest("[data-interactive='true']")) {
      return;
    }
    const vp = viewportRef.current;
    if (!vp) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: vp.scrollLeft,
      scrollTop: vp.scrollTop
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPanning || !panStartRef.current || !viewportRef.current) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    viewportRef.current.scrollLeft = panStartRef.current.scrollLeft - dx;
    viewportRef.current.scrollTop = panStartRef.current.scrollTop - dy;
  };

  const handleCanvasMouseUp = () => {
    setIsPanning(false);
    panStartRef.current = null;
  };

  const renderBranchIcon = (iconType: "company" | "broker" | "driver", size = 13) => {
    if (iconType === "company") return <Building size={size} />;
    if (iconType === "broker") return <Users size={size} />;
    return <Truck size={size} />;
  };

  return (
    <div className={styles.container}>
      {/* Perspective & Filter Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.perspectiveSwitch}>
            <button
              type="button"
              className={`${styles.perspectiveBtn} ${perspective === "brokers" ? styles.perspectiveBtnActive : ""}`}
              onClick={() => {
                setPerspective("brokers");
                setEntityFilter("all");
                setHoveredRootId(null);
              }}
            >
              <Users size={14} /> Perspectiva Brokers
            </button>
            <button
              type="button"
              className={`${styles.perspectiveBtn} ${perspective === "companies" ? styles.perspectiveBtnActive : ""}`}
              onClick={() => {
                setPerspective("companies");
                setEntityFilter("all");
                setHoveredRootId(null);
              }}
            >
              <Building size={14} /> Perspectiva Empresas
            </button>
          </div>

          <div className={styles.searchBox}>
            <Search size={15} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Buscar broker, empresa o repartidor..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className={styles.selectFilter}
            value={entityFilter}
            onChange={(e) => setEntityFilter(e.target.value)}
          >
            {perspective === "brokers" ? (
              <>
                <option value="all">Todos los Brokers ({brokersList.length})</option>
                {brokersList.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name || b.email}
                  </option>
                ))}
              </>
            ) : (
              <>
                <option value="all">Todas las Empresas ({companiesList.length})</option>
                {companiesList.map((c) => (
                  <option key={c.idEmpresa || c.id} value={String(c.idEmpresa || c.id).toLowerCase()}>
                    {c.NombreEmpresa || c.Nombre_Empresa || c.idEmpresa}
                  </option>
                ))}
              </>
            )}
          </select>

          <select
            className={styles.selectFilter}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
          >
            <option value="all">Todos los estados</option>
            <option value="active">Solo Brokers activos</option>
            <option value="online">Solo Repartidores en línea</option>
          </select>
        </div>

        <div className={styles.toolbarRight}>
          <div className={styles.zoomControls}>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
              title="Alejar"
            >
              <ZoomOut size={14} />
            </button>
            <span style={{ fontSize: "0.73rem", fontWeight: 700, padding: "0 6px" }}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => setZoom((z) => Math.min(1.3, Number((z + 0.1).toFixed(2))))}
              title="Acercar"
            >
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => {
                setZoom(1);
                setEntityFilter("all");
                setSearchQuery("");
                setStatusFilter("all");
              }}
              title="Restablecer vista"
            >
              <RotateCcw size={13} />
            </button>
          </div>

          <button
            type="button"
            className={styles.iconBtn}
            onClick={onRefresh}
            disabled={isRefreshing}
            title="Sincronizar mapa"
            aria-label="Sincronizar mapa"
          >
            <RefreshCw
              size={16}
              style={isRefreshing ? { animation: "spin 1s linear infinite" } : undefined}
            />
          </button>
        </div>
      </div>

      {/* Main Vertical Interactive Tree Canvas */}
      <div className={styles.canvasShell}>
        <div className={styles.canvasHeader}>
          <div className={styles.legendRow}>
            {perspective === "brokers" ? (
              <>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#000000" }} /> Brokers (Nodo Superior)
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#64748b" }} /> Empresas Afiliadas
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#cbd5e1" }} /> Repartidores Asignados
                </span>
              </>
            ) : (
              <>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#000000" }} /> Empresas (Nodo Superior)
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#64748b" }} /> Brokers Afiliados
                </span>
                <span className={styles.legendItem}>
                  <span className={styles.legendDot} style={{ background: "#cbd5e1" }} /> Repartidores de Cobertura
                </span>
              </>
            )}
          </div>
          <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
            Vista panorámica vertical • Arrastra el lienzo o haz clic en un nodo superior para contraer/expandir
          </span>
        </div>

        <div
          ref={viewportRef}
          className={`${styles.graphViewport} ${isPanning ? styles.graphViewportGrabbing : ""}`}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={handleCanvasMouseMove}
          onMouseUp={handleCanvasMouseUp}
          onMouseLeave={handleCanvasMouseUp}
        >
          <div className={styles.graphStage} style={{ transform: `scale(${zoom})` }}>
            {visibleTrees.length === 0 ? (
              <div style={{ padding: "48px 20px", textAlign: "center", color: "var(--text-muted)", fontSize: "0.88rem" }}>
                No se encontraron nodos con los filtros actuales.
              </div>
            ) : (
              <div className={styles.treesRow}>
                {visibleTrees.map((tree) => {
                  const rKey = tree.rootKey;
                  const isCollapsed = !!collapsedRootIds[rKey];
                  const isDimmed = hoveredRootId !== null && hoveredRootId !== rKey;
                  const treeSvg = treeEdgesMap[rKey];

                  return (
                    <div
                      key={rKey}
                      ref={(el) => {
                        treeRefs.current[rKey] = el;
                      }}
                      onMouseEnter={() => setHoveredRootId(rKey)}
                      onMouseLeave={() => setHoveredRootId(null)}
                      className={`${styles.brokerTree} ${isDimmed ? styles.brokerTreeDimmed : ""}`}
                    >
                      {/* Vertical Tree Connector SVG */}
                      {treeSvg && !isCollapsed && (
                        <svg
                          className={styles.treeSvgLayer}
                          width={treeSvg.w}
                          height={treeSvg.h}
                          viewBox={`0 0 ${treeSvg.w} ${treeSvg.h}`}
                        >
                          {treeSvg.edges.map((edge) => (
                            <g key={edge.key}>
                              <path
                                d={edge.d}
                                fill="none"
                                stroke={edge.color}
                                strokeWidth={hoveredRootId === rKey ? 2.5 : 2}
                                strokeOpacity={0.75}
                                strokeLinecap="round"
                              />
                              <circle cx={edge.x1} cy={edge.y1} r={3.5} fill={edge.color} />
                              <circle cx={edge.x2} cy={edge.y2} r={3.5} fill={edge.color} />
                            </g>
                          ))}
                        </svg>
                      )}

                      {/* Top Root Node */}
                      <div
                        data-interactive="true"
                        ref={(el) => {
                          hubRefs.current[rKey] = el;
                        }}
                        onClick={() =>
                          setCollapsedRootIds((prev) => ({ ...prev, [rKey]: !prev[rKey] }))
                        }
                        className={styles.brokerHubCard}
                      >
                        <div className={styles.nodeHeader}>
                          <div className={styles.nodeAvatar} style={{ background: "#000000" }}>
                            {tree.logo ? (
                              <img src={tree.logo} alt={tree.title} className={styles.nodeAvatarImg} />
                            ) : (
                              tree.initials
                            )}
                          </div>
                          <div className={styles.nodeTitleWrap}>
                            <div className={styles.nodeTitle}>{tree.title}</div>
                            <div className={styles.nodeSub}>{tree.subtitle}</div>
                          </div>
                          <button
                            type="button"
                            className={styles.miniBtn}
                            title={isCollapsed ? "Expandir árbol" : "Comprimir árbol"}
                          >
                            {isCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                          </button>
                        </div>

                        <div className={styles.badgeRow}>
                          {tree.badges.map((b, i) => (
                            <span key={i} className={styles.pill}>
                              {b.icon === "company" && <Building size={11} />}
                              {b.icon === "broker" && <Users size={11} />}
                              {b.icon === "driver" && <Truck size={11} />}
                              {b.label}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Bottom 2 Vertical Branches */}
                      {!isCollapsed && (
                        <div className={styles.branchesGrid}>
                          {/* Left Vertical Branch */}
                          <div className={styles.branchColumn}>
                            <div
                              ref={(el) => {
                                branchHeaderRefs.current[`${rKey}__left`] = el;
                              }}
                              className={styles.branchHeader}
                            >
                              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                                {renderBranchIcon(tree.leftBranch.icon)} {tree.leftBranch.title}
                              </span>
                              <span>{tree.leftBranch.items.length}</span>
                            </div>

                            {tree.leftBranch.items.length === 0 ? (
                              <div className={styles.childCard} style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                                {tree.leftBranch.emptyText}
                              </div>
                            ) : (
                              tree.leftBranch.items.map((item) => (
                                <div
                                  key={item.key}
                                  ref={(el) => {
                                    childCardRefs.current[item.key] = el;
                                  }}
                                  className={styles.childCard}
                                >
                                  <div className={styles.nodeHeader}>
                                    <div className={`${styles.nodeAvatar} ${styles.nodeAvatarSm}`} style={{ background: "#000000" }}>
                                      {item.logo ? (
                                        <img src={item.logo} alt={item.title} className={styles.nodeAvatarImg} />
                                      ) : (
                                        item.initials
                                      )}
                                    </div>
                                    <div className={styles.nodeTitleWrap}>
                                      <div className={styles.nodeTitle}>{item.title}</div>
                                      <div className={styles.nodeSub}>{item.subtitle}</div>
                                    </div>
                                    {item.statusBadge && (
                                      <span className={`${styles.pill} ${item.statusBadge.online ? styles.pillSuccess : ""}`}>
                                        {item.statusBadge.label}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>

                          {/* Right Vertical Branch */}
                          <div className={styles.branchColumn}>
                            <div
                              ref={(el) => {
                                branchHeaderRefs.current[`${rKey}__right`] = el;
                              }}
                              className={styles.branchHeader}
                            >
                              <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                                {renderBranchIcon(tree.rightBranch.icon)} {tree.rightBranch.title}
                              </span>
                              <span>{tree.rightBranch.items.length}</span>
                            </div>

                            {tree.rightBranch.items.length === 0 ? (
                              <div className={styles.childCard} style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                                {tree.rightBranch.emptyText}
                              </div>
                            ) : (
                              tree.rightBranch.items.map((item) => (
                                <div
                                  key={item.key}
                                  ref={(el) => {
                                    childCardRefs.current[item.key] = el;
                                  }}
                                  className={styles.childCard}
                                >
                                  <div className={styles.nodeHeader}>
                                    <div className={`${styles.nodeAvatar} ${styles.nodeAvatarSm}`} style={{ background: "#000000" }}>
                                      {item.logo ? (
                                        <img src={item.logo} alt={item.title} className={styles.nodeAvatarImg} />
                                      ) : (
                                        item.initials
                                      )}
                                    </div>
                                    <div className={styles.nodeTitleWrap}>
                                      <div className={styles.nodeTitle}>{item.title}</div>
                                      <div className={styles.nodeSub}>{item.subtitle}</div>
                                    </div>
                                    {item.statusBadge && (
                                      <span className={`${styles.pill} ${item.statusBadge.online ? styles.pillSuccess : ""}`}>
                                        {item.statusBadge.label}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
