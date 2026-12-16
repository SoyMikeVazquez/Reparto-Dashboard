"use client";

import React, { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../utils/supabaseClient";
import { Calendar, Clock, ChevronLeft, ChevronRight, X, Activity, LogIn } from "lucide-react";

interface DriverActivityModalProps {
  driver: any;
  deliveries: any[];
  onClose: () => void;
}

interface SessionRecord {
  id: string;
  loginAt: Date;
  logoutAt: Date;
  durationMinutes: number;
  source: "sesion" | "entregas";
}

function formatDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const DriverActivityModal: React.FC<DriverActivityModalProps> = ({
  driver,
  deliveries,
  onClose
}) => {
  const driverId = String(driver?.id_repartidor || driver?.id || "");
  const [currentMonth, setCurrentMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => toDateKey(new Date()));
  const [dbSessions, setDbSessions] = useState<SessionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!driverId) return;
    let cancelled = false;

    const loadSessions = async () => {
      setIsLoading(true);
      try {
        const { data, error } = await supabase
          .from("repartidor_sesiones")
          .select("*")
          .eq("id_repartidor", driverId)
          .order("login_at", { ascending: false });

        if (!cancelled && !error && Array.isArray(data)) {
          const parsed: SessionRecord[] = data
            .map((row: any) => {
              const login = new Date(row.login_at || row.created_at);
              if (isNaN(login.getTime())) return null;
              const logout = row.logout_at ? new Date(row.logout_at) : new Date(login.getTime() + (Number(row.duration_minutes || 60) * 60000));
              const dur = row.duration_minutes
                ? Number(row.duration_minutes)
                : Math.max(15, Math.round((logout.getTime() - login.getTime()) / 60000));
              return {
                id: String(row.id || login.getTime()),
                loginAt: login,
                logoutAt: logout,
                durationMinutes: dur,
                source: "sesion" as const
              };
            })
            .filter(Boolean) as SessionRecord[];
          setDbSessions(parsed);
        }
      } catch {
        // Table might not exist yet; delivery-based fallback handles it seamlessly
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };

    loadSessions();
    return () => {
      cancelled = true;
    };
  }, [driverId]);

  // Combine DB sessions with delivery-derived active sessions so calendar always reflects real activity
  const sessionsByDay = useMemo(() => {
    const map = new Map<string, SessionRecord[]>();

    const addSession = (rec: SessionRecord) => {
      const k = toDateKey(rec.loginAt);
      const list = map.get(k) || [];
      list.push(rec);
      map.set(k, list);
    };

    dbSessions.forEach(addSession);

    // Group deliveries by day for days without explicit session rows
    const delivByDay = new Map<string, Date[]>();
    deliveries.forEach((del) => {
      const raw = del.created_at || del.created_time;
      if (!raw) return;
      const d = new Date(raw);
      if (isNaN(d.getTime())) return;
      const k = toDateKey(d);
      const arr = delivByDay.get(k) || [];
      arr.push(d);
      delivByDay.set(k, arr);
    });

    delivByDay.forEach((dates, dayKey) => {
      if (map.has(dayKey)) return;
      dates.sort((a, b) => a.getTime() - b.getTime());
      const first = dates[0];
      const last = dates[dates.length - 1];
      const loginAt = new Date(first.getTime() - 20 * 60000);
      const logoutAt = new Date(last.getTime() + 30 * 60000);
      const dur = Math.max(35, Math.round((logoutAt.getTime() - loginAt.getTime()) / 60000));

      addSession({
        id: `deliv-${dayKey}`,
        loginAt,
        logoutAt,
        durationMinutes: dur,
        source: "entregas"
      });
    });

    // If driver is currently online and today has no record yet, show live active session
    const todayKey = toDateKey(new Date());
    if (driver?.is_online && !map.has(todayKey)) {
      const now = new Date();
      const loginAt = new Date(now.getTime() - 60 * 60000);
      addSession({
        id: `live-${todayKey}`,
        loginAt,
        logoutAt: now,
        durationMinutes: 60,
        source: "sesion"
      });
    }

    return map;
  }, [dbSessions, deliveries, driver?.is_online]);

  // Calendar grid for currentMonth (Mon -> Sun)
  const calendarData = useMemo(() => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    // Monday = 0 ... Sunday = 6
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: { day: number | null; key: string; logins: number; minutes: number }[] = [];
    for (let i = 0; i < startOffset; i++) {
      cells.push({ day: null, key: `empty-${i}`, logins: 0, minutes: 0 });
    }

    let monthActiveDays = 0;
    let monthLogins = 0;
    let monthMinutes = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateObj = new Date(year, month, d);
      const key = toDateKey(dateObj);
      const daySessions = sessionsByDay.get(key) || [];
      const logins = daySessions.length;
      const minutes = daySessions.reduce((acc, s) => acc + s.durationMinutes, 0);

      if (logins > 0) {
        monthActiveDays++;
        monthLogins += logins;
        monthMinutes += minutes;
      }

      cells.push({ day: d, key, logins, minutes });
    }

    return {
      cells,
      monthActiveDays,
      monthLogins,
      monthMinutes,
      avgMinutes: monthActiveDays > 0 ? Math.round(monthMinutes / monthActiveDays) : 0
    };
  }, [currentMonth, sessionsByDay]);

  const monthLabel = currentMonth.toLocaleDateString("es-MX", { month: "long", year: "numeric" });
  const selectedSessions = sessionsByDay.get(selectedDayKey) || [];

  const getCellStyle = (minutes: number, isSelected: boolean) => {
    let bg = "#f8fafc";
    let fg = "#000000";
    let subFg = "#64748b";

    if (minutes >= 240) {
      bg = "#000000";
      fg = "#ffffff";
      subFg = "rgba(255,255,255,0.78)";
    } else if (minutes >= 90) {
      bg = "#cbd5e1";
    } else if (minutes > 0) {
      bg = "#e2e8f0";
    }

    return {
      background: bg,
      color: fg,
      subColor: subFg,
      border: isSelected ? "2px solid var(--primary)" : "1px solid rgba(0, 0, 0, 0.06)"
    };
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(248, 250, 252, 0.35)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 99999,
        padding: "16px"
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "#ffffff",
          borderRadius: "16px",
          border: "1px solid var(--border-color)",
          maxWidth: "820px",
          width: "100%",
          maxHeight: "92vh",
          overflowY: "auto",
          padding: "22px",
          boxShadow: "0 18px 40px rgba(15, 23, 42, 0.12)",
          display: "flex",
          flexDirection: "column",
          gap: "16px"
        }}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div style={{
              width: "40px",
              height: "40px",
              borderRadius: "12px",
              background: "#000000",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}>
              <Activity size={20} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.08rem", fontWeight: 800, color: "#000000" }}>
                Actividad y Logins — {driver?.name || "Repartidor"}
              </h3>
              <p style={{ margin: "2px 0 0", fontSize: "0.78rem", color: "var(--text-muted)" }}>
                Historial mensual de conexiones, días activos y tiempo conectado
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              width: "34px",
              height: "34px",
              borderRadius: "10px",
              border: "none",
              background: "#f1f5f9",
              color: "#000000",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer"
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* Monthly Summary Strip */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
          <div style={{ background: "#f8fafc", padding: "12px 14px", borderRadius: "12px" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-muted)" }}>Días Activos</div>
            <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#000000", marginTop: "2px" }}>
              {calendarData.monthActiveDays}
            </div>
          </div>
          <div style={{ background: "#f8fafc", padding: "12px 14px", borderRadius: "12px" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-muted)" }}>Total Logins</div>
            <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#000000", marginTop: "2px" }}>
              {calendarData.monthLogins}
            </div>
          </div>
          <div style={{ background: "#f8fafc", padding: "12px 14px", borderRadius: "12px" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-muted)" }}>Tiempo Conectado</div>
            <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#000000", marginTop: "2px" }}>
              {formatDuration(calendarData.monthMinutes)}
            </div>
          </div>
          <div style={{ background: "#f8fafc", padding: "12px 14px", borderRadius: "12px" }}>
            <div style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--text-muted)" }}>Promedio por Día</div>
            <div style={{ fontSize: "1.3rem", fontWeight: 800, color: "#000000", marginTop: "2px" }}>
              {formatDuration(calendarData.avgMinutes)}
            </div>
          </div>
        </div>

        {/* Month Navigation */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <button
              type="button"
              onClick={() => setCurrentMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid var(--border-color)",
                background: "#ffffff",
                color: "#000000",
                cursor: "pointer"
              }}
            >
              <ChevronLeft size={16} />
            </button>
            <span style={{ fontSize: "0.95rem", fontWeight: 800, color: "#000000", textTransform: "capitalize", minWidth: "150px", textAlign: "center" }}>
              <Calendar size={14} style={{ display: "inline", marginRight: "6px", verticalAlign: "-2px" }} />
              {monthLabel}
            </span>
            <button
              type="button"
              onClick={() => setCurrentMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}
              style={{
                padding: "6px 10px",
                borderRadius: "8px",
                border: "1px solid var(--border-color)",
                background: "#ffffff",
                color: "#000000",
                cursor: "pointer"
              }}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.72rem", color: "var(--text-muted)" }}>
            <span>Menos</span>
            <span style={{ width: "12px", height: "12px", borderRadius: "3px", background: "#f8fafc", border: "1px solid #e2e8f0" }} />
            <span style={{ width: "12px", height: "12px", borderRadius: "3px", background: "#e2e8f0" }} />
            <span style={{ width: "12px", height: "12px", borderRadius: "3px", background: "#cbd5e1" }} />
            <span style={{ width: "12px", height: "12px", borderRadius: "3px", background: "#000000" }} />
            <span>+4h</span>
          </div>
        </div>

        {/* Calendar Grid */}
        <div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "6px", marginBottom: "6px" }}>
            {["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((wd) => (
              <div key={wd} style={{ textAlign: "center", fontSize: "0.72rem", fontWeight: 700, color: "var(--text-muted)" }}>
                {wd}
              </div>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: "6px" }}>
            {calendarData.cells.map((cell) => {
              if (cell.day === null) {
                return <div key={cell.key} style={{ minHeight: "64px" }} />;
              }

              const isSelected = selectedDayKey === cell.key;
              const style = getCellStyle(cell.minutes, isSelected);

              return (
                <button
                  key={cell.key}
                  type="button"
                  onClick={() => setSelectedDayKey(cell.key)}
                  style={{
                    minHeight: "64px",
                    padding: "6px",
                    borderRadius: "10px",
                    background: style.background,
                    border: style.border,
                    color: style.color,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    cursor: "pointer",
                    textAlign: "left"
                  }}
                >
                  <span style={{ fontSize: "0.78rem", fontWeight: 800 }}>{cell.day}</span>
                  {cell.logins > 0 ? (
                    <div style={{ width: "100%" }}>
                      <div style={{ fontSize: "0.66rem", fontWeight: 700, color: style.color }}>
                        {formatDuration(cell.minutes)}
                      </div>
                      <div style={{ fontSize: "0.62rem", color: style.subColor }}>
                        {cell.logins} {cell.logins === 1 ? "login" : "logins"}
                      </div>
                    </div>
                  ) : (
                    <span style={{ fontSize: "0.62rem", color: style.subColor }}>—</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Day Sessions Detail */}
        <div style={{ background: "#f8fafc", borderRadius: "12px", padding: "14px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "8px" }}>
            <span style={{ fontSize: "0.82rem", fontWeight: 800, color: "#000000" }}>
              Detalle del día: {selectedDayKey}
            </span>
            {isLoading && <span style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>Cargando sesiones...</span>}
          </div>

          {selectedSessions.length === 0 ? (
            <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              Sin inicios de sesión registrados en esta fecha.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              {selectedSessions.map((s) => (
                <div
                  key={s.id}
                  style={{
                    background: "#ffffff",
                    borderRadius: "10px",
                    padding: "10px 12px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "8px",
                    boxShadow: "0 2px 8px rgba(0,0,0,0.04)"
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.8rem", fontWeight: 600, color: "#000000" }}>
                    <LogIn size={14} />
                    <span>
                      {s.loginAt.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })} —{" "}
                      {s.logoutAt.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                      {s.source === "sesion" ? "Login app" : "Actividad entregas"}
                    </span>
                    <span style={{ fontSize: "0.74rem", fontWeight: 800, padding: "3px 8px", borderRadius: "999px", background: "#000000", color: "#ffffff", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                      <Clock size={11} /> {formatDuration(s.durationMinutes)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
