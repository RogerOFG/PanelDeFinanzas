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

// La base corre en UTC: después de las 7 p. m. en Colombia, CURRENT_DATE ya es mañana.
function hoyBogota() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}

module.exports = { crearRouter, responderError, exigirMonto, hoyBogota };
