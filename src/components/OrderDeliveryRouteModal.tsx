"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MapPin, Navigation, Truck, X } from "lucide-react";
import type mapboxgl from "mapbox-gl";
import type { Branch, Delivery, Order } from "../context/DashboardContext";
import { supabase } from "../utils/supabaseClient";

interface OrderDeliveryRouteModalProps {
  order: Order;
  matchedDelivery?: Delivery | null;
  branches: Branch[];
  driverName?: string;
  mapboxToken?: string;
  onClose: () => void;
}

const normalizePoint = (pt: any): [number, number] | null => {
  if (Array.isArray(pt) && pt.length >= 2) {
    const a = Number(pt[0]);
    const b = Number(pt[1]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    // Detect [lat, lng] vs [lng, lat] around Mexico/LatAm bounds or general globe
    if (Math.abs(a) <= 90 && Math.abs(b) > 90) {
      return [b, a]; // [lng, lat]
    }
    if (Math.abs(b) <= 90 && Math.abs(a) > 90) {
      return [a, b]; // [lng, lat]
    }
    // Heuristic for positive-lat / negative-lng hemisphere (Americas)
    if (a > 0 && b < 0) return [b, a];
    if (b > 0 && a < 0) return [a, b];
    return [b, a];
  }
  if (pt && typeof pt === "object") {
    const lat = Number(pt.lat ?? pt.latitude ?? pt.latitud);
    const lng = Number(pt.lng ?? pt.lon ?? pt.longitude ?? pt.longitud);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return [lng, lat];
    }
  }
  return null;
};

const parseRouteArray = (raw: any): [number, number][] => {
  let arr = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(arr)) return [];
  return arr.map(normalizePoint).filter((p): p is [number, number] => p !== null);
};

export const OrderDeliveryRouteModal: React.FC<OrderDeliveryRouteModalProps> = ({
  order,
  matchedDelivery,
  branches,
  driverName,
  mapboxToken,
  onClose
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<mapboxgl.Map | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [routeMode, setRouteMode] = useState<"recorded" | "directions" | "address_only">("address_only");
  const [statusNote, setStatusNote] = useState<string>("");
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [durationMin, setDurationMin] = useState<number | null>(null);
  const [resolvedDestCoords, setResolvedDestCoords] = useState<[number, number] | null>(null);
  const [resolvedOriginCoords, setResolvedOriginCoords] = useState<[number, number] | null>(null);
  const [resolvedRouteLngLat, setResolvedRouteLngLat] = useState<[number, number][]>([]);

  const token = (mapboxToken || process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || "").trim();

  // 1. Resolve route data (recorded route on delivery -> Mapbox directions -> address-only fallback)
  useEffect(() => {
    let cancelled = false;

    const resolveData = async () => {
      setIsLoading(true);
      setDistanceKm(null);
      setDurationMin(null);

      try {
        const originBranch = branches.find((b) => String(b.id) === String(order.idSucursal));
        const originLngLat: [number, number] | null =
          originBranch &&
          originBranch.lat !== null &&
          originBranch.lat !== undefined &&
          originBranch.lng !== null &&
          originBranch.lng !== undefined &&
          Number.isFinite(Number(originBranch.lat)) &&
          Number.isFinite(Number(originBranch.lng))
            ? [Number(originBranch.lng), Number(originBranch.lat)]
            : null;

        let destLngLat: [number, number] | null = null;
        if (
          matchedDelivery &&
          Number.isFinite(Number(matchedDelivery.lat)) &&
          Number.isFinite(Number(matchedDelivery.lng)) &&
          Number(matchedDelivery.lat) !== 0 &&
          Number(matchedDelivery.lng) !== 0
        ) {
          destLngLat = [Number(matchedDelivery.lng), Number(matchedDelivery.lat)];
        } else if (
          order.lat !== undefined &&
          order.lng !== undefined &&
          Number.isFinite(Number(order.lat)) &&
          Number.isFinite(Number(order.lng)) &&
          Number(order.lat) !== 0 &&
          Number(order.lng) !== 0
        ) {
          destLngLat = [Number(order.lng), Number(order.lat)];
        }

        // Geocode delivery address with Mapbox if explicit coordinates are missing
        if (!destLngLat && order.address && token.startsWith("pk.")) {
          try {
            const geoRes = await fetch(
              `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(order.address)}.json?access_token=${token}&limit=1&language=es`
            );
            const geoJson = await geoRes.json();
            const firstFeature = geoJson?.features?.[0];
            if (Array.isArray(firstFeature?.center) && firstFeature.center.length >= 2) {
              destLngLat = [Number(firstFeature.center[0]), Number(firstFeature.center[1])];
            }
          } catch {
            // Keep null if geocoding fails
          }
        }

        // Check Supabase delivery row for any recorded route geometry
        let recordedPoints: [number, number][] = [];
        if (matchedDelivery?.id) {
          try {
            const { data: delRow } = await supabase
              .from("deliveries")
              .select("*")
              .eq("id", matchedDelivery.id)
              .maybeSingle();

            if (delRow) {
              const rowAny = delRow as any;
              const candidates = [
                rowAny.route_coordinates,
                rowAny.recorrido,
                rowAny.ruta,
                rowAny.route,
                rowAny.tracking_path
              ];
              for (const cand of candidates) {
                const parsed = parseRouteArray(cand);
                if (parsed.length >= 2) {
                  recordedPoints = parsed;
                  break;
                }
              }
            }
          } catch {
            // Ignore optional route fields lookup error
          }
        }

        if (cancelled) return;

        // Case A: Explicit recorded GPS route from driver app
        if (recordedPoints.length >= 2) {
          setRouteMode("recorded");
          setResolvedOriginCoords(recordedPoints[0]);
          setResolvedDestCoords(recordedPoints[recordedPoints.length - 1]);
          setResolvedRouteLngLat(recordedPoints);
          setStatusNote("Recorrido registrado del repartidor");
          setIsLoading(false);
          return;
        }

        // Determine if order was actually dispatched / taken to have a delivery route
        const hasDeliveryLifecycle =
          Boolean(matchedDelivery) &&
          (Boolean(matchedDelivery?.driverId) ||
            order.status === "en_camino" ||
            order.status === "entregada");

        // Case B: Dispatched order with both origin & destination -> fetch Mapbox route
        if (hasDeliveryLifecycle && originLngLat && destLngLat && token.startsWith("pk.")) {
          try {
            const dirRes = await fetch(
              `https://api.mapbox.com/directions/v5/mapbox/driving/${originLngLat[0]},${originLngLat[1]};${destLngLat[0]},${destLngLat[1]}?geometries=geojson&overview=full&access_token=${token}`
            );
            const dirJson = await dirRes.json();
            const firstRoute = dirJson?.routes?.[0];
            const geomCoords = firstRoute?.geometry?.coordinates;
            if (Array.isArray(geomCoords) && geomCoords.length >= 2) {
              if (cancelled) return;
              setRouteMode("directions");
              setResolvedOriginCoords(originLngLat);
              setResolvedDestCoords(destLngLat);
              setResolvedRouteLngLat(geomCoords.map((c: any) => [Number(c[0]), Number(c[1])]));
              if (typeof firstRoute.distance === "number") {
                setDistanceKm(Number((firstRoute.distance / 1000).toFixed(2)));
              }
              if (typeof firstRoute.duration === "number") {
                setDurationMin(Math.max(1, Math.round(firstRoute.duration / 60)));
              }
              setStatusNote("Ruta de entrega entre sucursal y destino");
              setIsLoading(false);
              return;
            }
          } catch {
            // Fall through to address-only view
          }
        }

        // Case C: No route recorded -> show map centered on delivery address
        setRouteMode("address_only");
        setResolvedOriginCoords(null);
        setResolvedRouteLngLat([]);
        setResolvedDestCoords(destLngLat);
        setStatusNote(
          destLngLat
            ? "Sin recorrido registrado. Mostrando ubicación de la dirección de entrega."
            : "No se pudieron obtener coordenadas para esta dirección de entrega."
        );
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    resolveData();
    return () => {
      cancelled = true;
    };
  }, [order, matchedDelivery, branches, token]);

  // 2. Render Mapbox GL map inside popup
  useEffect(() => {
    if (isLoading || !mapContainerRef.current || !token.startsWith("pk.")) return;
    if (!resolvedDestCoords && resolvedRouteLngLat.length === 0) return;

    let active = true;

    const initMapbox = async () => {
      const mapboxglLib = (await import("mapbox-gl")).default;
      if (!active || !mapContainerRef.current) return;

      mapboxglLib.accessToken = token;

      if (mapInstanceRef.current) {
        try {
          mapInstanceRef.current.remove();
        } catch {}
        mapInstanceRef.current = null;
      }

      const initialCenter: [number, number] =
        resolvedDestCoords ||
        resolvedRouteLngLat[resolvedRouteLngLat.length - 1] ||
        [-100.3161, 25.6866];

      const map = new mapboxglLib.Map({
        container: mapContainerRef.current,
        style: "mapbox://styles/mapbox/streets-v12",
        center: initialCenter,
        zoom: routeMode === "address_only" ? 15 : 13
      });

      map.addControl(new mapboxglLib.NavigationControl({ showCompass: false }), "top-right");

      map.on("load", () => {
        if (!active) return;

        // Draw route polyline if present
        if (resolvedRouteLngLat.length >= 2) {
          map.addSource("order-recorrido-source", {
            type: "geojson",
            data: {
              type: "Feature",
              properties: {},
              geometry: {
                type: "LineString",
                coordinates: resolvedRouteLngLat
              }
            }
          });

          map.addLayer({
            id: "order-recorrido-line",
            type: "line",
            source: "order-recorrido-source",
            layout: {
              "line-join": "round",
              "line-cap": "round"
            },
            paint: {
              "line-color": "#F7340C",
              "line-width": 4.5,
              "line-opacity": 0.9
            }
          });
        }

        // Origin marker (Sucursal / Inicio)
        if (resolvedOriginCoords) {
          const originEl = document.createElement("div");
          originEl.style.width = "16px";
          originEl.style.height = "16px";
          originEl.style.borderRadius = "50%";
          originEl.style.background = "#000000";
          originEl.style.border = "3px solid #ffffff";
          originEl.style.boxShadow = "0 2px 8px rgba(0,0,0,0.4)";

          new mapboxglLib.Marker({ element: originEl })
            .setLngLat(resolvedOriginCoords)
            .setPopup(new mapboxglLib.Popup({ offset: 14 }).setHTML("<strong>Origen (Sucursal)</strong>"))
            .addTo(map);
        }

        // Destination marker (Dirección de entrega)
        if (resolvedDestCoords) {
          const destEl = document.createElement("div");
          destEl.style.width = "18px";
          destEl.style.height = "18px";
          destEl.style.borderRadius = "50%";
          destEl.style.background = "#F7340C";
          destEl.style.border = "3px solid #ffffff";
          destEl.style.boxShadow = "0 2px 10px rgba(247,52,12,0.55)";

          new mapboxglLib.Marker({ element: destEl })
            .setLngLat(resolvedDestCoords)
            .setPopup(
              new mapboxglLib.Popup({ offset: 14 }).setHTML(
                `<div style="font-size:12px;color:#0f172a;"><strong>Entrega:</strong><br/>${order.address || "Destino"}</div>`
              )
            )
            .addTo(map);
        }

        // Fit map bounds to route or focus destination
        if (resolvedRouteLngLat.length >= 2) {
          const bounds = new mapboxglLib.LngLatBounds();
          resolvedRouteLngLat.forEach((pt) => bounds.extend(pt));
          if (resolvedOriginCoords) bounds.extend(resolvedOriginCoords);
          if (resolvedDestCoords) bounds.extend(resolvedDestCoords);
          map.fitBounds(bounds, { padding: 48, maxZoom: 16 });
        } else if (resolvedDestCoords) {
          map.flyTo({ center: resolvedDestCoords, zoom: 15 });
        }
      });

      mapInstanceRef.current = map;
    };

    initMapbox();

    return () => {
      active = false;
      if (mapInstanceRef.current) {
        try {
          mapInstanceRef.current.remove();
        } catch {}
        mapInstanceRef.current = null;
      }
    };
  }, [isLoading, token, resolvedDestCoords, resolvedOriginCoords, resolvedRouteLngLat, routeMode, order.address]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 99999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        background: "rgba(255, 255, 255, 0.38)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)"
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: "700px",
          maxHeight: "90vh",
          overflowY: "auto",
          background: "#ffffff",
          borderRadius: "16px",
          border: "1px solid var(--border-color)",
          boxShadow: "0 20px 50px rgba(15, 23, 42, 0.16)",
          padding: "20px",
          display: "flex",
          flexDirection: "column",
          gap: "14px"
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "12px",
            borderBottom: "1px solid var(--border-color)",
            paddingBottom: "12px"
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: 0, fontSize: "1.02rem", fontWeight: 700, color: "var(--text-primary)", display: "flex", alignItems: "center", gap: "8px" }}>
              <Navigation size={18} style={{ color: "var(--primary)", flexShrink: 0 }} />
              <span>
                {routeMode === "address_only" ? "Ubicación de Entrega" : "Recorrido de Entrega"} — #{String(order.id).slice(-8)}
              </span>
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: "0.8rem", color: "var(--text-secondary)" }}>
              <strong>{order.customerName}</strong> — {order.address || "Sin dirección especificada"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            style={{
              background: "transparent",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
              padding: "4px",
              flexShrink: 0
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Route Meta Info */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center", justifyContent: "space-between" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "5px 10px",
              borderRadius: "999px",
              fontSize: "0.75rem",
              fontWeight: 600,
              background: routeMode === "address_only" ? "rgba(100, 116, 139, 0.1)" : "rgba(247, 52, 12, 0.1)",
              color: routeMode === "address_only" ? "#475569" : "#F7340C"
            }}
          >
            {routeMode === "address_only" ? <MapPin size={13} /> : <Truck size={13} />}
            {isLoading ? "Cargando mapa..." : statusNote}
          </span>

          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", fontSize: "0.76rem", color: "var(--text-secondary)" }}>
            {driverName && (
              <span>
                Repartidor: <strong>{driverName}</strong>
              </span>
            )}
            {distanceKm !== null && (
              <span>
                Distancia: <strong>{distanceKm} km</strong>
              </span>
            )}
            {durationMin !== null && (
              <span>
                Duración est.: <strong>{durationMin} min</strong>
              </span>
            )}
          </div>
        </div>

        {/* Mapbox Container */}
        <div
          style={{
            width: "100%",
            height: "360px",
            borderRadius: "12px",
            overflow: "hidden",
            border: "1px solid var(--border-color)",
            background: "#f1f5f9",
            position: "relative"
          }}
        >
          {isLoading ? (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-muted)", fontSize: "0.85rem" }}>
              Cargando mapa de entrega...
            </div>
          ) : !token.startsWith("pk.") ? (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", textAlign: "center", color: "var(--text-muted)", fontSize: "0.84rem" }}>
              No se encontró una clave de mapa configurada para mostrar la vista interactiva.
            </div>
          ) : !resolvedDestCoords && resolvedRouteLngLat.length === 0 ? (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", padding: "20px", textAlign: "center", color: "var(--text-muted)", fontSize: "0.84rem" }}>
              No fue posible ubicar esta dirección en el mapa.
            </div>
          ) : (
            <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />
          )}
        </div>

        {/* Legend + Close */}
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: "10px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "14px", fontSize: "0.74rem", color: "var(--text-secondary)" }}>
            {resolvedOriginCoords && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#000000", display: "inline-block" }} />
                Origen (Sucursal)
              </span>
            )}
            <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
              <span style={{ width: "10px", height: "10px", borderRadius: "50%", background: "#F7340C", display: "inline-block" }} />
              Dirección de entrega
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "7px 16px",
              borderRadius: "8px",
              border: "1px solid var(--border-color)",
              background: "#ffffff",
              color: "var(--text-primary)",
              fontWeight: 600,
              fontSize: "0.82rem",
              cursor: "pointer"
            }}
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
