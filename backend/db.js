const { Pool, types } = require('pg');
const { hoyBogota } = require('./util');
const { mesUltimoCorte, diaEnMes } = require('./extracto');

// Postgres devuelve columnas NUMERIC como texto por defecto (para no perder precisión).
// Como este proyecto no maneja cifras que exijan precisión arbitraria, las convertimos
// a número de una vez aquí para que toda la app pueda sumar/restar montos sin bugs.
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

// Postgres devuelve columnas DATE como objeto Date (medianoche UTC) por defecto.
// El front espera siempre texto 'YYYY-MM-DD', así que dejamos el valor crudo tal cual
// llega del servidor (que ya viene en ese formato) en vez de parsearlo a Date.
types.setTypeParser(1082, (val) => val);

// Una base en este mismo equipo (npm run local) no usa cifrado; la de producción sí.
const esLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL || '');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: esLocal ? false : { rejectUnauthorized: false }
});

// Si la base cierra una conexión inactiva, el pool emite 'error'; sin este listener Node termina el proceso.
pool.on('error', (e) => console.error('Conexión inactiva perdida:', e.message));

// Ejecuta `fn(client)` en una transacción: se guarda todo o no se guarda nada.
async function enTransaccion(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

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

  // Lo que llega al destino en una transferencia entre monedas; NULL = lo mismo que salió.
  await pool.query(`ALTER TABLE transacciones ADD COLUMN IF NOT EXISTS monto_destino NUMERIC;`);

  // Extracto de las tarjetas: fecha límite, intereses, saldo a favor (negativo = quedó debiendo)
  // y último corte ya cobrado. `detalle` guarda qué cambió cada pago, para poder deshacerlo.
  await pool.query(`
    ALTER TABLE tarjetas_credito ADD COLUMN IF NOT EXISTS dia_pago INTEGER;
    ALTER TABLE tarjetas_credito ADD COLUMN IF NOT EXISTS interes_mensual NUMERIC;
    ALTER TABLE tarjetas_credito ADD COLUMN IF NOT EXISTS saldo_favor NUMERIC NOT NULL DEFAULT 0;
    ALTER TABLE tarjetas_credito ADD COLUMN IF NOT EXISTS corte_liquidado DATE;
    ALTER TABLE pagos_tarjeta ADD COLUMN IF NOT EXISTS detalle JSONB;

    ALTER TABLE compras_tarjeta ADD COLUMN IF NOT EXISTS monto_pagado NUMERIC;
    UPDATE compras_tarjeta c SET monto_pagado = CASE WHEN c.cuotas_pagadas >= c.cuotas THEN c.monto_total
      ELSE round(c.monto_total / c.cuotas, CASE WHEN t.moneda = 'USD' THEN 2 ELSE 0 END) * c.cuotas_pagadas END
      FROM tarjetas_credito t WHERE t.id = c.tarjeta_id AND c.monto_pagado IS NULL;
    ALTER TABLE compras_tarjeta ALTER COLUMN monto_pagado SET DEFAULT 0;

    ALTER TABLE compras_tarjeta ADD COLUMN IF NOT EXISTS intereses TEXT;
    UPDATE compras_tarjeta SET intereses = CASE WHEN tiene_intereses THEN 'incluidos' ELSE 'tarjeta' END WHERE intereses IS NULL;
    ALTER TABLE compras_tarjeta ALTER COLUMN intereses SET DEFAULT 'tarjeta';

    CREATE TABLE IF NOT EXISTS devoluciones_tarjeta (
      id SERIAL PRIMARY KEY,
      compra_id INTEGER NOT NULL REFERENCES compras_tarjeta(id) ON DELETE CASCADE,
      monto NUMERIC NOT NULL,
      a_tarjeta NUMERIC NOT NULL DEFAULT 0,
      a_cuenta NUMERIC NOT NULL DEFAULT 0,
      cuenta_id INTEGER REFERENCES cuentas(id) ON DELETE SET NULL,
      transaccion_id INTEGER REFERENCES transacciones(id) ON DELETE SET NULL,
      fecha DATE NOT NULL
    );
  `);

  // Tarjetas anteriores a `corte_liquidado`: solo queda por cobrar el corte actual, y solo si no se ha pagado.
  const { rows: tarjetas } = await pool.query(
    `SELECT id, dia_corte, (SELECT MAX(fecha)::text FROM pagos_tarjeta WHERE tarjeta_id = t.id) AS ultimo_pago
     FROM tarjetas_credito t WHERE corte_liquidado IS NULL;`
  );
  for (const t of tarjetas) {
    const actual = mesUltimoCorte(t.dia_corte, hoyBogota());
    const pagado = !!t.ultimo_pago && mesUltimoCorte(t.dia_corte, t.ultimo_pago) >= actual;
    await pool.query(`UPDATE tarjetas_credito SET corte_liquidado=$1 WHERE id=$2;`, [diaEnMes(pagado ? actual : actual - 1, t.dia_corte), t.id]);
  }

  // Aportes a metas; `monto` es negativo en un retiro.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS meta_aportes (
      id SERIAL PRIMARY KEY,
      meta_id INTEGER NOT NULL REFERENCES metas_ahorro(id) ON DELETE CASCADE,
      monto NUMERIC NOT NULL,
      cuenta_id INTEGER REFERENCES cuentas(id) ON DELETE SET NULL,
      transaccion_id INTEGER REFERENCES transacciones(id) ON DELETE SET NULL,
      fecha DATE NOT NULL
    );
  `);
}

module.exports = pool;
module.exports.migrate = migrate;
module.exports.enTransaccion = enTransaccion;
