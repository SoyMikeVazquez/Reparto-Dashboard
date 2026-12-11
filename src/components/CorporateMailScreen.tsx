"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import styles from "./CorporateMailScreen.module.css";
import {
  Mail,
  Inbox,
  Send,
  Search,
  RefreshCw,
  Tag,
  Reply,
  Plus,
  X,
  AlertCircle,
  CheckCircle2
} from "lucide-react";

interface MailSummary {
  uid: number;
  msgno: number;
  subject: string;
  from: string;
  to: string;
  date: string;
  seen: boolean;
}

interface MailDetail extends MailSummary {
  html: string;
  text: string;
}

const CATEGORIES = ["Brokers", "Empresas", "Repartidores", "Pagos", "Soporte", "General"] as const;
const STORAGE_KEY = "pideloseguro_mail_categories_v1";

function formatShortDate(raw: string): string {
  if (!raw) return "";
  try {
    const d = new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleDateString("es-MX", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch {
    return raw;
  }
}

function extractEmailAddress(raw: string): string {
  const m = raw.match(/<([^>]+)>/);
  return m ? m[1].trim() : raw.trim();
}

export const CorporateMailScreen: React.FC = () => {
  const [folder, setFolder] = useState<"INBOX" | "Sent">("INBOX");
  const [emails, setEmails] = useState<MailSummary[]>([]);
  const [selectedUid, setSelectedUid] = useState<number | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<MailDetail | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});

  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState<"ready" | "needs_config" | "unavailable">("ready");
  const [statusMessage, setStatusMessage] = useState("");

  // Compose modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeTo, setComposeTo] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const detailCacheRef = useRef<Record<string, MailDetail>>({});

  const mailEndpoint = process.env.NEXT_PUBLIC_HOSTINGER_MAIL_URL || "/hostinger-mail.php";

  // Load saved categories from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) setCategoryMap(JSON.parse(saved));
    } catch {}
  }, []);

  const assignCategory = (uid: number, cat: string) => {
    setCategoryMap((prev) => {
      const next = { ...prev };
      if (!cat) delete next[String(uid)];
      else next[String(uid)] = cat;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const fetchMailbox = useCallback(async () => {
    setIsLoadingList(true);
    setStatusMessage("");
    try {
      const res = await fetch(`${mailEndpoint}?action=list&folder=${folder}&limit=25`);
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        setBridgeStatus("unavailable");
        setStatusMessage("El puente PHP (/hostinger-mail.php) solo se ejecuta cuando el sitio está publicado en tu servidor Hostinger.");
        setEmails([]);
        return;
      }

      const data = await res.json();
      if (!res.ok || !data.ok) {
        if (data.needsConfig) {
          setBridgeStatus("needs_config");
          setStatusMessage(data.error || "Falta crear hostinger-mail-config.php en Hostinger.");
        } else {
          setBridgeStatus("unavailable");
          setStatusMessage(data.error || "No se pudo conectar a Hostinger IMAP.");
        }
        setEmails([]);
        return;
      }

      setBridgeStatus("ready");
      setEmails(Array.isArray(data.emails) ? data.emails : []);
    } catch {
      setBridgeStatus("unavailable");
      setStatusMessage("No se encontró el endpoint /hostinger-mail.php en este entorno.");
      setEmails([]);
    } finally {
      setIsLoadingList(false);
    }
  }, [folder, mailEndpoint]);

  useEffect(() => {
    setSelectedUid(null);
    setSelectedDetail(null);
    fetchMailbox();
  }, [fetchMailbox]);

  const handleOpenEmail = async (mail: MailSummary) => {
    setSelectedUid(mail.uid);
    const cacheKey = `${folder}-${mail.uid}`;
    if (detailCacheRef.current[cacheKey]) {
      setSelectedDetail(detailCacheRef.current[cacheKey]);
      return;
    }

    setIsLoadingDetail(true);
    try {
      const res = await fetch(`${mailEndpoint}?action=read&folder=${folder}&uid=${mail.uid}`);
      const data = await res.json();
      if (res.ok && data.ok) {
        const detail: MailDetail = {
          ...mail,
          ...data,
          seen: true
        };
        detailCacheRef.current[cacheKey] = detail;
        setSelectedDetail(detail);
        setEmails((prev) => prev.map((e) => (e.uid === mail.uid ? { ...e, seen: true } : e)));
      }
    } catch {
      setSelectedDetail({
        ...mail,
        html: "",
        text: "No se pudo cargar el contenido del correo."
      });
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTo.trim() || !composeSubject.trim() || !composeBody.trim()) return;
    setIsSending(true);
    setSendFeedback(null);

    try {
      const res = await fetch(mailEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          to: composeTo.trim(),
          subject: composeSubject.trim(),
          body: composeBody.trim()
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setSendFeedback({ type: "err", text: data.error || "Error al enviar el correo." });
      } else {
        setSendFeedback({ type: "ok", text: data.message || "Correo enviado." });
        setTimeout(() => {
          setComposeOpen(false);
          setComposeTo("");
          setComposeSubject("");
          setComposeBody("");
          setSendFeedback(null);
          if (folder === "Sent") fetchMailbox();
        }, 1100);
      }
    } catch {
      setSendFeedback({ type: "err", text: "Error de conexión con /hostinger-mail.php." });
    } finally {
      setIsSending(false);
    }
  };

  const handleReply = () => {
    if (!selectedDetail) return;
    setComposeTo(extractEmailAddress(selectedDetail.from));
    setComposeSubject(
      selectedDetail.subject.toLowerCase().startsWith("re:")
        ? selectedDetail.subject
        : `Re: ${selectedDetail.subject}`
    );
    setComposeBody("");
    setSendFeedback(null);
    setComposeOpen(true);
  };

  const filteredEmails = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return emails.filter((m) => {
      const cat = categoryMap[String(m.uid)] || "";
      if (categoryFilter === "uncategorized" && cat) return false;
      if (categoryFilter !== "all" && categoryFilter !== "uncategorized" && cat !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.subject.toLowerCase().includes(q) ||
        m.from.toLowerCase().includes(q) ||
        m.to.toLowerCase().includes(q)
      );
    });
  }, [emails, searchQuery, categoryFilter, categoryMap]);

  return (
    <div className={styles.container}>
      {/* Top Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.folderSwitch}>
            <button
              type="button"
              className={`${styles.folderBtn} ${folder === "INBOX" ? styles.folderBtnActive : ""}`}
              onClick={() => setFolder("INBOX")}
            >
              <Inbox size={14} /> Recibidos
            </button>
            <button
              type="button"
              className={`${styles.folderBtn} ${folder === "Sent" ? styles.folderBtnActive : ""}`}
              onClick={() => setFolder("Sent")}
            >
              <Send size={14} /> Enviados
            </button>
          </div>

          <div className={styles.searchBox}>
            <Search size={15} className={styles.searchIcon} />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Buscar por remitente o asunto..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        </div>

        <div className={styles.toolbarRight}>
          <span style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-muted)" }}>
            admin@pideloseguro.com
          </span>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={fetchMailbox}
            disabled={isLoadingList}
            title="Sincronizar bandeja"
          >
            <RefreshCw size={16} style={isLoadingList ? { animation: "spin 1s linear infinite" } : undefined} />
          </button>
          <button
            type="button"
            className={styles.composeBtn}
            onClick={() => {
              setComposeTo("");
              setComposeSubject("");
              setComposeBody("");
              setSendFeedback(null);
              setComposeOpen(true);
            }}
          >
            <Plus size={15} /> Redactar Correo
          </button>
        </div>
      </div>

      {/* Category Pills */}
      <div className={styles.categoryStrip}>
        <button
          type="button"
          className={`${styles.categoryPill} ${categoryFilter === "all" ? styles.categoryPillActive : ""}`}
          onClick={() => setCategoryFilter("all")}
        >
          Todos ({emails.length})
        </button>
        {CATEGORIES.map((cat) => {
          const count = emails.filter((e) => categoryMap[String(e.uid)] === cat).length;
          return (
            <button
              key={cat}
              type="button"
              className={`${styles.categoryPill} ${categoryFilter === cat ? styles.categoryPillActive : ""}`}
              onClick={() => setCategoryFilter(cat)}
            >
              <Tag size={11} /> {cat} ({count})
            </button>
          );
        })}
        <button
          type="button"
          className={`${styles.categoryPill} ${categoryFilter === "uncategorized" ? styles.categoryPillActive : ""}`}
          onClick={() => setCategoryFilter("uncategorized")}
        >
          Sin categoría
        </button>
      </div>

      {/* Bridge Status Banner if not yet configured */}
      {bridgeStatus !== "ready" && statusMessage && (
        <div
          style={{
            background: "#ffffff",
            borderRadius: "14px",
            padding: "14px 18px",
            boxShadow: "0 4px 18px rgba(0, 0, 0, 0.05)",
            display: "flex",
            alignItems: "center",
            gap: "10px",
            fontSize: "0.82rem",
            color: "#000000"
          }}
        >
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* Split Mail List + Reader */}
      <div className={styles.mailGrid}>
        <div className={styles.listPanel}>
          <div className={styles.listScroll}>
            {isLoadingList ? (
              <div style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: "0.82rem" }}>
                Cargando bandeja de Hostinger...
              </div>
            ) : filteredEmails.length === 0 ? (
              <div style={{ padding: "36px 16px", textAlign: "center", color: "var(--text-muted)", fontSize: "0.82rem" }}>
                No hay correos para mostrar con este filtro.
              </div>
            ) : (
              filteredEmails.map((m) => {
                const cat = categoryMap[String(m.uid)] || "";
                const isSelected = selectedUid === m.uid;
                return (
                  <div
                    key={m.uid}
                    onClick={() => handleOpenEmail(m)}
                    className={`${styles.mailItem} ${isSelected ? styles.mailItemActive : ""}`}
                  >
                    <div className={styles.mailTopRow}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                        {!m.seen && <span className={styles.unreadDot} />}
                        <span className={styles.mailSender}>{folder === "Sent" ? m.to : m.from}</span>
                      </div>
                      <span className={styles.mailDate}>{formatShortDate(m.date)}</span>
                    </div>
                    <div className={styles.mailSubject}>{m.subject || "(Sin asunto)"}</div>
                    {cat && (
                      <div className={styles.mailMetaRow}>
                        <span className={styles.badge}>{cat}</span>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className={styles.readerPanel}>
          {!selectedDetail ? (
            <div style={{ margin: "auto", padding: "32px", textAlign: "center", color: "var(--text-muted)" }}>
              <Mail size={34} style={{ margin: "0 auto 10px", opacity: 0.45 }} />
              <div style={{ fontSize: "0.88rem", fontWeight: 600, color: "#000000" }}>
                Selecciona un correo para leerlo y categorizarlo
              </div>
              <div style={{ fontSize: "0.78rem", marginTop: "4px" }}>
                Conectado a admin@pideloseguro.com (Hostinger IMAP / SMTP)
              </div>
            </div>
          ) : isLoadingDetail ? (
            <div style={{ margin: "auto", padding: "32px", color: "var(--text-muted)", fontSize: "0.84rem" }}>
              Cargando mensaje...
            </div>
          ) : (
            <>
              <div className={styles.readerHeader}>
                <div className={styles.readerActions}>
                  <h3 style={{ margin: 0, fontSize: "1.05rem", fontWeight: 800, color: "#000000" }}>
                    {selectedDetail.subject}
                  </h3>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <select
                      className={styles.categorySelect}
                      value={categoryMap[String(selectedDetail.uid)] || ""}
                      onChange={(e) => assignCategory(selectedDetail.uid, e.target.value)}
                    >
                      <option value="">Sin categoría</option>
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          Categoría: {c}
                        </option>
                      ))}
                    </select>
                    <button type="button" className={styles.composeBtn} onClick={handleReply}>
                      <Reply size={14} /> Responder
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                  <strong>De:</strong> {selectedDetail.from} • <strong>Para:</strong> {selectedDetail.to} •{" "}
                  {formatShortDate(selectedDetail.date)}
                </div>
              </div>

              <div className={styles.readerBody}>
                {selectedDetail.html ? (
                  <div dangerouslySetInnerHTML={{ __html: selectedDetail.html }} />
                ) : (
                  <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: 0 }}>
                    {selectedDetail.text || "(Mensaje sin contenido de texto)"}
                  </pre>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Compose Modal */}
      {composeOpen && (
        <div className={styles.modalBackdrop}>
          <div className={styles.modalCard}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: "1rem", fontWeight: 800, color: "#000000" }}>
                Enviar Correo Corporativo
              </h3>
              <button type="button" className={styles.iconBtn} onClick={() => setComposeOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSendEmail} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div style={{ fontSize: "0.78rem", color: "var(--text-secondary)" }}>
                <strong>Remitente:</strong> Pídelo Seguro &lt;admin@pideloseguro.com&gt;
              </div>

              <input
                type="email"
                required
                className={styles.inputField}
                placeholder="Para (ej. broker@empresa.com)"
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
              />

              <input
                type="text"
                required
                className={styles.inputField}
                placeholder="Asunto"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
              />

              <textarea
                required
                rows={7}
                className={styles.inputField}
                placeholder="Escribe tu mensaje corporativo..."
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                style={{ resize: "vertical", fontFamily: "inherit" }}
              />

              {sendFeedback && (
                <div
                  style={{
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    color: sendFeedback.type === "ok" ? "#000000" : "#dc2626"
                  }}
                >
                  {sendFeedback.type === "ok" ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}
                  <span>{sendFeedback.text}</span>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  style={{
                    padding: "9px 14px",
                    borderRadius: "10px",
                    border: "1px solid rgba(0, 0, 0, 0.12)",
                    background: "#ffffff",
                    color: "#000000",
                    fontWeight: 600,
                    cursor: "pointer"
                  }}
                >
                  Cancelar
                </button>
                <button type="submit" disabled={isSending} className={styles.composeBtn}>
                  <Send size={14} /> {isSending ? "Enviando..." : "Enviar Correo"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
