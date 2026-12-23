const pool = require('../db');
const { crearRouter, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota } = require('../util');
const { enTransaccion } = pool;
const router = crearRouter();

const SELECT_FIELDS = `m.id, m.deuda_id AS "deudaId", m.nombre, m.monto_mensual AS "montoMensual", m.activo, m.notas, m.creado_en::date::text AS "creadoEn"`;

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS},
       COALESCE((SELECT json_agg(json_build_object('id', p.id, 'monto', p.monto, 'cuentaId', p.cuenta_id, 'fecha', p.fecha::date::text, 'transaccionId', p.transaccion_id) ORDER BY p.fecha, p.id)
         FROM pagos_miembro p WHERE p.miembro_id = m.id), '[]') AS pagos
     FROM miembros_suscripcion m
     JOIN deudas d ON d.id = m.deuda_id
     WHERE d.usuario_id = $1 ORDER BY m.nombre ASC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { deudaId, nombre, montoMensual, activo, notas } = req.body;
  exigirMonto(montoMensual, 'La cuota mensual');
  const deuda = await pool.query(`SELECT id FROM deudas WHERE id=$1 AND usuario_id=$2;`, [deudaId, req.usuario.id]);
  if (!deuda.rows[0]) return res.status(400).json({ error: 'Suscripción no encontrada' });

  const { rows } = await pool.query(
    `INSERT INTO miembros_suscripcion (deuda_id, nombre, monto_mensual, activo, notas, creado_en)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${SELECT_FIELDS.replace(/m\./g, '')};`,
    [deudaId, nombre, montoMensual, activo !== false, notas || null, hoyBogota()]
  );
  res.status(201).json({ ...rows[0], pagos: [] });
});

router.put('/:id', async (req, res) => {
  const { nombre, montoMensual, activo, notas } = req.body;
  exigirMonto(montoMensual, 'La cuota mensual');
  const { rows } = await pool.query(
    `UPDATE miembros_suscripcion m SET nombre=$1, monto_mensual=$2, activo=$3, notas=$4
     WHERE m.id=$5 AND EXISTS (SELECT 1 FROM deudas d WHERE d.id = m.deuda_id AND d.usuario_id = $6)
     RETURNING ${SELECT_FIELDS.replace(/m\./g, '')};`,
    [nombre, montoMensual, activo !== false, notas || null, req.params.id, req.usuario.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Miembro no encontrado' });
  res.json(rows[0]);
});

router.delete('/:id', async (req, res) => {
  // En una sola sentencia: borra también sus pagos aunque la llave foránea no sea ON DELETE CASCADE.
  await pool.query(
    `WITH propio AS (
       SELECT m.id FROM miembros_suscripcion m JOIN deudas d ON d.id = m.deuda_id WHERE m.id=$1 AND d.usuario_id=$2
     ), pagos AS (DELETE FROM pagos_miembro WHERE miembro_id IN (SELECT id FROM propio))
     DELETE FROM miembros_suscripcion WHERE id IN (SELECT id FROM propio);`,
    [req.params.id, req.usuario.id]
  );
  res.status(204).end();
});

// Deshace un pago que solo quedó como registro; los demás se deshacen al eliminar su transacción.
router.delete('/pagos/:id', async (req, res) => {
  const { rows } = await pool.query(
    `DELETE FROM pagos_miembro p USING miembros_suscripcion m, deudas d WHERE p.id=$1 AND p.transaccion_id IS NULL
       AND m.id = p.miembro_id AND d.id = m.deuda_id AND d.usuario_id=$2 RETURNING p.id;`,
    [req.params.id, req.usuario.id]
  );
  if (!rows[0]) throw noEncontrado('Pago no encontrado');
  res.status(204).end();
});

// Registra el pago de un miembro. Por defecto crea también el ingreso en Transacciones y lo suma
// a la cuenta; con `soloRegistro` no toca ninguna, porque el dinero ya está reflejado en el saldo.
async function pagar(client, usuarioId, miembroId, monto, { cuentaId, fecha, soloRegistro }) {
  exigirMonto(monto);
  const { rows: [m] } = await client.query(
    `SELECT m.nombre, d.nombre AS deuda, d.moneda FROM miembros_suscripcion m JOIN deudas d ON d.id = m.deuda_id
     WHERE m.id=$1 AND d.usuario_id=$2;`,
    [miembroId, usuarioId]
  );
  if (!m) throw noEncontrado('Miembro no encontrado');

  const dia = fecha || hoyBogota();
  let transaccionId = null;
  if (!soloRegistro) {
    await exigirCuenta(client, cuentaId, usuarioId, m.moneda);
    transaccionId = await registrarMovimiento(client, usuarioId, {
      cuentaId, entra: true, monto, categoria: 'suscripcion_familiar', descripcion: `Pago de ${m.nombre} — ${m.deuda}`, fecha: dia
    });
  }
  const { rows } = await client.query(
    `INSERT INTO pagos_miembro (miembro_id, monto, cuenta_id, transaccion_id, fecha) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, monto, cuenta_id AS "cuentaId", fecha::date::text AS fecha, transaccion_id AS "transaccionId";`,
    [miembroId, monto, soloRegistro ? null : cuentaId, transaccionId, dia]
  );
  return rows[0];
}

// Pagos de varios miembros de una vez: quedan todos o ninguno.
router.post('/pagos', async (req, res) => {
  const { pagos } = req.body;
  if (!Array.isArray(pagos) || !pagos.length) throw new Error('Marca al menos un miembro');
  res.status(201).json(await enTransaccion(async (client) => {
    const registrados = [];
    for (const p of pagos) registrados.push(await pagar(client, req.usuario.id, p.miembroId, p.monto, req.body));
    return registrados;
  }));
});

router.post('/:id/pago', async (req, res) => {
  res.status(201).json(await enTransaccion((client) => pagar(client, req.usuario.id, req.params.id, req.body.monto, req.body)));
});

module.exports = router;
