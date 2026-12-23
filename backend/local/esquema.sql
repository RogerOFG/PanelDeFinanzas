-- Tablas principales, solo para la base de pruebas (npm run local). El resto las crea migrate() en db.js.
-- Es una copia deducida de las consultas del backend, no el esquema real: ese sigue solo en la base de producción.
CREATE TABLE usuarios (
  id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, nombre TEXT, picture TEXT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE cuentas (
  id SERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  nombre TEXT NOT NULL, tipo TEXT NOT NULL, moneda TEXT NOT NULL DEFAULT 'COP',
  saldo NUMERIC NOT NULL DEFAULT 0, titular TEXT, notas TEXT, creada_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE transacciones (
  id SERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
  cuenta_id INTEGER REFERENCES cuentas(id), cuenta_destino_id INTEGER REFERENCES cuentas(id),
  tipo TEXT NOT NULL, monto NUMERIC NOT NULL, categoria TEXT, descripcion TEXT,
  fecha TIMESTAMP NOT NULL DEFAULT now()
);
CREATE TABLE metas_ahorro (
  id SERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id), nombre TEXT NOT NULL,
  moneda TEXT NOT NULL DEFAULT 'COP', monto_objetivo NUMERIC NOT NULL, monto_actual NUMERIC NOT NULL DEFAULT 0,
  fecha_limite DATE, cuenta_id INTEGER REFERENCES cuentas(id), completada BOOLEAN NOT NULL DEFAULT false,
  prioridad INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE prestamos (
  id SERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id), tipo TEXT NOT NULL,
  contraparte TEXT NOT NULL, moneda TEXT NOT NULL DEFAULT 'COP', monto NUMERIC NOT NULL,
  monto_pagado NUMERIC NOT NULL DEFAULT 0, fecha DATE NOT NULL DEFAULT CURRENT_DATE, fecha_limite DATE,
  notas TEXT, completado BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE prestamo_pagos (
  id SERIAL PRIMARY KEY, prestamo_id INTEGER NOT NULL REFERENCES prestamos(id) ON DELETE CASCADE,
  monto NUMERIC NOT NULL, fecha DATE NOT NULL DEFAULT CURRENT_DATE
);
CREATE TABLE deudas (
  id SERIAL PRIMARY KEY, usuario_id INTEGER NOT NULL REFERENCES usuarios(id), nombre TEXT NOT NULL,
  tipo TEXT NOT NULL, moneda TEXT NOT NULL DEFAULT 'COP', monto NUMERIC NOT NULL, monto_total NUMERIC,
  monto_pagado NUMERIC NOT NULL DEFAULT 0, tipo_pago TEXT NOT NULL DEFAULT 'fijo', dia_pago INTEGER NOT NULL,
  recordatorio_dias INTEGER NOT NULL DEFAULT 3, activa BOOLEAN NOT NULL DEFAULT true, notas TEXT
);
CREATE TABLE deuda_pagos (
  id SERIAL PRIMARY KEY, deuda_id INTEGER NOT NULL REFERENCES deudas(id) ON DELETE CASCADE,
  monto NUMERIC NOT NULL, fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  cuenta_id INTEGER REFERENCES cuentas(id), transaccion_id INTEGER REFERENCES transacciones(id)
);
CREATE TABLE miembros_suscripcion (
  id SERIAL PRIMARY KEY, deuda_id INTEGER NOT NULL REFERENCES deudas(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL, monto_mensual NUMERIC NOT NULL, activo BOOLEAN NOT NULL DEFAULT true, notas TEXT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE pagos_miembro (
  id SERIAL PRIMARY KEY, miembro_id INTEGER NOT NULL REFERENCES miembros_suscripcion(id) ON DELETE CASCADE,
  monto NUMERIC NOT NULL, cuenta_id INTEGER REFERENCES cuentas(id),
  transaccion_id INTEGER REFERENCES transacciones(id), fecha DATE NOT NULL DEFAULT CURRENT_DATE
);
CREATE TABLE config_usuario (
  usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id), tasa_cambio NUMERIC NOT NULL DEFAULT 4000
);
