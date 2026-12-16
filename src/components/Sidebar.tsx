"use client";

import React, { useState, useEffect } from "react";
import styles from "./Sidebar.module.css";
import { 
  Compass, 
  MapPin, 
  Users, 
  Settings, 
  LogOut,
  Truck,
  Shield,
  Package,
  Store,
  ClipboardList,
  Building,
  CreditCard,
  DollarSign,
  TrendingUp,
  Percent,
  Wallet,
  Globe,
  X,
  Network,
  Mail
} from "lucide-react";

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
  superAdmin?: boolean;
  isAdmin?: boolean;
  userRole?: string;
}

export const Sidebar: React.FC<SidebarProps> = ({ 
  activeTab, 
  setActiveTab, 
  onLogout, 
  superAdmin: superAdminProp, 
  isAdmin: isAdminProp,
  userRole: userRoleProp 
}) => {
  const [isHovered, setIsHovered] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [userName, setUserName] = useState("Admin Demo");
  const [userRole, setUserRole] = useState(userRoleProp || "Administrador");
  const [companyName, setCompanyName] = useState("");
  const [companyLogo, setCompanyLogo] = useState("");
  const [logoError, setLogoError] = useState(false);
  const [superAdmin, setSuperAdmin] = useState(false);
  const [isAdmin, setIsAdmin] = useState(true);

  useEffect(() => {
    if (userRoleProp) {
      setUserRole(userRoleProp);
    }
  }, [userRoleProp]);

  useEffect(() => {
    if (superAdminProp !== undefined) {
      setSuperAdmin(superAdminProp);
    }
  }, [superAdminProp]);

  useEffect(() => {
    if (isAdminProp !== undefined) {
      setIsAdmin(isAdminProp);
    }
  }, [isAdminProp]);

  // Load user profile details on mount
  useEffect(() => {
    const profile = localStorage.getItem("reparto_user_profile");
    if (profile) {
      try {
        const parsed = JSON.parse(profile);
        setTimeout(() => {
          if (parsed.name) setUserName(parsed.name);
          if (parsed.role) setUserRole(parsed.role);
          if (parsed.companyName) setCompanyName(parsed.companyName);
          if (parsed.companyLogo) setCompanyLogo(parsed.companyLogo);
          
          const isSuper = parsed.superAdmin === true || parsed.superAdmin === "true" || parsed.superAdmin === 1 || parsed.superAdmin === "1";
          setSuperAdmin(isSuper);

          const isAdm = parsed.isAdmin !== false && parsed.isAdmin !== "false" && parsed.isAdmin !== 0 && parsed.isAdmin !== "0";
          setIsAdmin(isAdm);
        }, 0);
      } catch {
        console.error("Error reading profile details");
      }
    }
  }, []);

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "AD";
  };

  const normalizedRole = (userRole || "").trim().toLowerCase();
  const isBroker = normalizedRole.includes("broker");
  const isClientMemberRole = ["dueño", "dueno", "personal", "usuario", "punto de venta"].includes(normalizedRole);
  const isRepartidor = normalizedRole === "repartidor" || normalizedRole === "conductor" || (!isAdmin && !isClientMemberRole);
  const isPersonal = normalizedRole === "personal";

  // Determine nav items based on role: SuperAdmin -> Broker -> Repartidor -> Personal -> Dueño / Cliente
  let navItems: { id: string; label: string; icon: any }[] = [];

  if (superAdmin) {
    navItems = [
      { id: "admin-earnings", label: "Gestor de ganancias", icon: DollarSign },
      { id: "admin-orders", label: "Historial de Órdenes", icon: ClipboardList },
      { id: "broker-earnings", label: "Ingresos de Brokers", icon: TrendingUp },
      { id: "driver-earnings", label: "Ingresos de Repartidores", icon: Truck },
      { id: "network-map", label: "Mapa de Red", icon: Network },
      { id: "create-broker", label: "Creador de Brokers", icon: Users },
      { id: "create-company", label: "Creador de empresas", icon: Building },
      { id: "corporate-mail", label: "Correo Corporativo", icon: Mail },
      { id: "broker-client-customization", label: "Personalización de empresas", icon: Globe },
    ];
  } else if (isBroker) {
    navItems = [
      { id: "broker-my-earnings", label: "Gestión de ingresos", icon: TrendingUp },
      { id: "broker-drivers", label: "Gestión de repartidores", icon: Truck },
      { id: "broker-companies", label: "Gestión de negocios", icon: Building },
      { id: "broker-order-history", label: "Historial de pedidos", icon: ClipboardList },
      { id: "broker-client-customization", label: "Personalización de clientes", icon: Globe },
    ];
  } else if (isRepartidor) {
    navItems = [
      { id: "overview", label: "Resumen", icon: Compass },
      { id: "deliveries", label: "Gestionar Órdenes", icon: ClipboardList },
    ];
  } else if (isPersonal) {
    navItems = [
      { id: "orders", label: "Punto de venta", icon: Store },
      { id: "deliveries", label: "Pedidos enviados", icon: ClipboardList },
      { id: "products", label: "Productos", icon: Package },
    ];
  } else {
    // Dueño / Administrador de Empresa (Punto de venta, Pedidos enviados, Productos, Sucursales, Personal, Personalización de web)
    navItems = [
      { id: "orders", label: "Punto de venta", icon: Store },
      { id: "deliveries", label: "Pedidos enviados", icon: ClipboardList },
      { id: "products", label: "Productos", icon: Package },
      { id: "branches", label: "Sucursales", icon: Building },
      { id: "personnel", label: "Personal", icon: Users },
      { id: "web-customization", label: "Personalización de web", icon: Globe },
    ];
  }

  useEffect(() => {
    const handleToggleMobileMenu = () => setIsMobileOpen((prev) => !prev);
    window.addEventListener("reparto:toggle-mobile-menu", handleToggleMobileMenu);
    return () => window.removeEventListener("reparto:toggle-mobile-menu", handleToggleMobileMenu);
  }, []);

  const handleSelectTab = (tabId: string) => {
    setActiveTab(tabId);
    setIsMobileOpen(false);
  };

  const isExpanded = isHovered || isMobileOpen;

  return (
    <>
      {/* Desktop Layout Spacer (keeps content fixed without compressing) */}
      <div className={styles.sidebarRail} aria-hidden="true" />

      {/* Desktop Content Blur Backdrop when Sidebar is hovered */}
      <div
        className={`${styles.desktopBlurOverlay} ${isHovered ? styles.desktopBlurOverlayVisible : ""}`}
        aria-hidden="true"
      />

      {/* Mobile Backdrop Overlay */}
      {isMobileOpen && (
        <div
          className={styles.mobileOverlay}
          onClick={() => setIsMobileOpen(false)}
        />
      )}

      <div
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className={`${styles.sidebar} ${isExpanded ? styles.expanded : styles.collapsed} ${isMobileOpen ? styles.mobileOpen : ""}`}
      >
        <div className={styles.brand}>
          <button
            type="button"
            className={styles.mobileCloseBtn}
            onClick={() => setIsMobileOpen(false)}
            aria-label="Cerrar menú"
          >
            <X size={20} />
          </button>
          {!superAdmin && companyLogo && !logoError ? (
            <img 
              src={companyLogo} 
              alt="Logo Empresa" 
              className={styles.companyLogoImg} 
              onError={() => setLogoError(true)}
            />
          ) : (
            <img 
              src="/logo oficial.png" 
              alt="Pídelo Seguro Logo" 
              className={styles.platformLogoImg} 
            />
          )}
        </div>

        <nav className={styles.nav}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <div
                key={item.id}
                onClick={() => handleSelectTab(item.id)}
                className={`${styles.navLink} ${isActive ? styles.activeLink : ""}`}
              >
                {isActive && <div className={styles.activeIndicator} />}
                <Icon size={20} style={{ flexShrink: 0 }} />
                <span className={styles.linkLabel}>{item.label}</span>
              </div>
            );
          })}
        </nav>

        <div className={styles.footer}>
          <div className={styles.avatar}>{getInitials(userName)}</div>
          <div className={styles.footerInfo}>
            <span className={styles.userName}>{userName}</span>
            <span className={styles.userRole} style={{ whiteSpace: "normal" }}>
              {userRole} {companyName ? `• ${companyName}` : ""}
            </span>
          </div>
          <button 
            onClick={onLogout} 
            className={styles.logoutBtn}
            title="Cerrar Sesión"
            aria-label="Cerrar Sesión"
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>
    </>
  );
};

