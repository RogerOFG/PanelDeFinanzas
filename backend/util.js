const express = require('express');

// Express 4 no captura promesas rechazadas: sin esto, un error de base de datos en
// cualquier handler async termina el proceso y deja la app caída para todos.
function crearRouter() {
  const router = express.Router();
  for (const metodo of ['get', 'post', 'put', 'delete']) {
    const original = router[metodo].bind(router);
    router[metodo] = (ruta, ...handlers) => original(ruta, ...handlers.map(h =>
      (req, res, next) => Promise.resolve(h(req, res, next)).catch(next)));
  }
  return router;
}

// Los `throw new Error('...')` propios llevan un mensaje para el usuario; los de
// Postgres o de programación se registran en el log y se responden con un texto genérico.
function responderError(res, e) {
  if (res.headersSent) return;
  if (e.constructor === Error && !e.code) return res.status(e.status || 400).json({ error: e.message });
  console.error(e);
  if (/^2[23]/.test(e.code || '')) return res.status(400).json({ error: 'Hay un dato inválido o incompleto' });
  res.status(500).json({ error: 'Error interno del servidor, intenta de nuevo' });
}

function exigirMonto(valor, nombre = 'El monto') {
  const n = Number(valor);
  if (valor === null || valor === undefined || valor === '' || !Number.isFinite(n) || n <= 0) throw new Error(`${nombre} debe ser mayor a 0`);
  return n;
}

// Cuenta del usuario, en la moneda del movimiento: sumar pesos a un saldo en dólares lo dañaría.
async function exigirCuenta(client, cuentaId, usuarioId, moneda) {
  const { rows } = await client.query(`SELECT * FROM cuentas WHERE id=$1 AND usuario_id=$2;`, [cuentaId || null, usuarioId]);
  if (!rows[0]) throw new Error('Cuenta no encontrada');
  if (moneda && rows[0].moneda !== moneda) throw new Error(`${rows[0].nombre} está en ${rows[0].moneda} y este movimiento es en ${moneda}. Elige otra cuenta`);
  return rows[0];
}

// Crea la transacción y mueve el saldo de su cuenta; devuelve el id de la transacción.
async function registrarMovimiento(client, usuarioId, { cuentaId, entra, monto, categoria, descripcion, fecha }) {
  const { rows } = await client.query(
    `INSERT INTO transacciones (usuario_id, cuenta_id, tipo, monto, categoria, descripcion, fecha)
     VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id;`,
    [usuarioId, cuentaId, entra ? 'ingreso' : 'gasto', monto, categoria, descripcion, fecha || hoyBogota()]
  );
  await client.query(`UPDATE cuentas SET saldo = saldo ${entra ? '+' : '-'} $1 WHERE id=$2;`, [monto, cuentaId]);
  return rows[0].id;
}

const noEncontrado = (mensaje) => Object.assign(new Error(mensaje), { status: 404 });

// La base corre en UTC: después de las 7 p. m. en Colombia, CURRENT_DATE ya es mañana.
function hoyBogota() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}

module.exports = { crearRouter, responderError, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota };
