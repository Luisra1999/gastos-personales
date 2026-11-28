import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';

const COOKIE = 'gastos_sesion';
const DURACION_S = 60 * 60 * 24 * 30; // 30 días

export function crearAuth({ password, secret }) {
  const activa = Boolean(password);
  const clave = secret || (password ? createHmac('sha256', 'gastos-bcv').update(password).digest('hex') : randomBytes(32).toString('hex'));

  const firmar = (valor) => createHmac('sha256', clave).update(valor).digest('base64url');

  function iguales(a, b) {
    const ba = Buffer.from(String(a));
    const bb = Buffer.from(String(b));
    return ba.length === bb.length && timingSafeEqual(ba, bb);
  }

  function crearToken() {
    const exp = Math.floor(Date.now() / 1000) + DURACION_S;
    return `${exp}.${firmar(String(exp))}`;
  }

  function tokenValido(token) {
    if (!token) return false;
    const [exp, firma] = token.split('.');
    if (!exp || !firma || !iguales(firma, firmar(exp))) return false;
    return Number(exp) > Date.now() / 1000;
  }

  function leerCookie(req) {
    const cookies = Object.fromEntries(
      (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0])
    );
    return cookies[COOKIE];
  }

  return {
    activa,
    autenticado: (req) => !activa || tokenValido(leerCookie(req)),
    passwordCorrecta: (intento) => activa && iguales(intento || '', password),
    cookieLogin: (seguro) => `${COOKIE}=${crearToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACION_S}${seguro ? '; Secure' : ''}`,
    cookieLogout: () => `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
  };
}
