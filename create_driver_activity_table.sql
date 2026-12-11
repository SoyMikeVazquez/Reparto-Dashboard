-- Tabla opcional para registrar sesiones exactas de login/logout de repartidores
CREATE TABLE IF NOT EXISTS public.repartidor_sesiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  id_repartidor text NOT NULL,
  login_at timestamptz NOT NULL DEFAULT now(),
  logout_at timestamptz NULL,
  duration_minutes integer NULL,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_repartidor_sesiones_driver_date
  ON public.repartidor_sesiones(id_repartidor, login_at DESC);
