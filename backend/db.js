const { Pool, types } = require('pg');

// Postgres devuelve columnas NUMERIC como texto por defecto (para no perder precisión).
// Como este proyecto no maneja cifras que exijan precisión arbitraria, las convertimos
// a número de una vez aquí para que toda la app pueda sumar/restar montos sin bugs.
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

// Postgres devuelve columnas DATE como objeto Date (medianoche UTC) por defecto.
// El front espera siempre texto 'YYYY-MM-DD', así que dejamos el valor crudo tal cual
// llega del servidor (que ya viene en ese formato) en vez de parsearlo a Date.
types.setTypeParser(1082, (val) => val);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Si la base cierra una conexión inactiva, el pool emite 'error'; sin este listener Node termina el proceso.
pool.on('error', (e) => console.error('Conexión inactiva perdida:', e.message));

// El proyecto no usa un framework de migraciones — las columnas nuevas se
// agregan de forma idempotente al arrancar el backend, así siempre coinciden
// con lo que esperan las rutas sin importar dónde corra (local o producción).
async function migrate() {
  await pool.query(`ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS google_sub TEXT;`);
  await pool.query(`ALTER TABLE deudas ADD COLUMN IF NOT EXISTS categoria TEXT;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tarjetas_credito (
      id SERIAL PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id),
      nombre TEXT NOT NULL,
      cupo NUMERIC,
      moneda TEXT NOT NULL DEFAULT 'COP',
      dia_corte INTEGER NOT NULL,
      cuota_manejo NUMERIC NOT NULL DEFAULT 0,
      activa BOOLEAN NOT NULL DEFAULT true,
      notas TEXT,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS compras_tarjeta (
      id SERIAL PRIMARY KEY,
      tarjeta_id INTEGER NOT NULL REFERENCES tarjetas_credito(id) ON DELETE CASCADE,
      descripcion TEXT NOT NULL,
      monto_total NUMERIC NOT NULL,
      cuotas INTEGER NOT NULL DEFAULT 1,
      cuotas_pagadas INTEGER NOT NULL DEFAULT 0,
      tiene_intereses BOOLEAN NOT NULL DEFAULT false,
      categoria TEXT,
      fecha DATE NOT NULL DEFAULT CURRENT_DATE
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS pagos_tarjeta (
      id SERIAL PRIMARY KEY,
      tarjeta_id INTEGER NOT NULL REFERENCES tarjetas_credito(id) ON DELETE CASCADE,
      monto NUMERIC NOT NULL,
      cuenta_id INTEGER REFERENCES cuentas(id),
      transaccion_id INTEGER REFERENCES transacciones(id),
      fecha DATE NOT NULL DEFAULT CURRENT_DATE
    );
  `);
  await pool.query(`ALTER TABLE tarjetas_credito ADD COLUMN IF NOT EXISTS cuota_manejo_modo TEXT NOT NULL DEFAULT 'siempre';`);
  await pool.query(`ALTER TABLE prestamo_pagos ADD COLUMN IF NOT EXISTS cuenta_id INTEGER REFERENCES cuentas(id);`);
  await pool.query(`ALTER TABLE prestamo_pagos ADD COLUMN IF NOT EXISTS transaccion_id INTEGER REFERENCES transacciones(id);`);
  await pool.query(`ALTER TABLE prestamo_pagos ADD COLUMN IF NOT EXISTS fecha DATE DEFAULT CURRENT_DATE;`);

  // Filas existentes quedan en NULL (sin restricción de "creada después de"); las nuevas toman la fecha de hoy.
  await pool.query(`ALTER TABLE deudas ADD COLUMN IF NOT EXISTS creado_en DATE;`);
  await pool.query(`ALTER TABLE deudas ALTER COLUMN creado_en SET DEFAULT CURRENT_DATE;`);

  // Enlace directo del préstamo con su movimiento original (antes se buscaba por texto).
  await pool.query(`ALTER TABLE prestamos ADD COLUMN IF NOT EXISTS cuenta_id INTEGER REFERENCES cuentas(id) ON DELETE SET NULL;`);
  await pool.query(`ALTER TABLE prestamos ADD COLUMN IF NOT EXISTS transaccion_id INTEGER REFERENCES transacciones(id) ON DELETE SET NULL;`);

  // true/false en préstamos nuevos; NULL en los anteriores, que aún se buscan por descripción.
  await pool.query(`ALTER TABLE prestamos ADD COLUMN IF NOT EXISTS solo_registro BOOLEAN;`);

  // Compras a las que un pago de extracto les sumó una cuota, para poder revertirlo.
  await pool.query(`ALTER TABLE pagos_tarjeta ADD COLUMN IF NOT EXISTS compras_ids INTEGER[] NOT NULL DEFAULT '{}';`);
}

module.exports = pool;
module.exports.migrate = migrate;
