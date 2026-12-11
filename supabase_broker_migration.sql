-- ==============================================================================
-- MIGRACIÓN DE SUPABASE PARA DASHBOARD DEL BROKER, MONITOREO GPS Y REPARTIDORES
-- ==============================================================================
-- Ejecuta este script en el SQL Editor de tu proyecto en Supabase (https://supabase.com/dashboard)

-- 1. Asegurar columnas de timestamp, claves y montos en la tabla 'deliveries'
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS driver_id text NULL;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS id_repartidor text NULL;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS id_empresa text NULL;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS monto_envio numeric NULL DEFAULT 50;
ALTER TABLE public.deliveries ADD COLUMN IF NOT EXISTS comision numeric NULL DEFAULT 10;

-- 2. Asegurar columnas de GPS en vivo, estatus y disponibilidad en la tabla 'repartidores'
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS lat double precision NULL DEFAULT 19.4326;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS lng double precision NULL DEFAULT -99.1332;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS current_lat double precision NULL DEFAULT 19.4326;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS current_lng double precision NULL DEFAULT -99.1332;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS is_online boolean DEFAULT true;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS activo boolean DEFAULT true;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS status text DEFAULT 'Confirmado';
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS vehicle text DEFAULT 'Motocicleta';
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS rating numeric DEFAULT 4.9;
ALTER TABLE public.repartidores ADD COLUMN IF NOT EXISTS battery numeric DEFAULT 90;

-- 3. Índices para optimizar consultas de telemetría y entregas del Broker
CREATE INDEX IF NOT EXISTS idx_deliveries_repartidor ON public.deliveries(id_repartidor);
CREATE INDEX IF NOT EXISTS idx_deliveries_empresa ON public.deliveries("idEmpresa");
CREATE INDEX IF NOT EXISTS idx_repartidores_broker ON public.repartidores(broker_id);

