import net from 'node:net';
import app from './app.js';

// Usado só localmente (dev). Na Vercel, quem serve o app é api/index.js.

function portaLivre(porta) {
  return new Promise((resolve) => {
    const servidor = net.createServer();
    servidor.once('error', () => resolve(false));
    servidor.once('listening', () => servidor.close(() => resolve(true)));
    servidor.listen(porta);
  });
}

async function iniciar() {
  let porta = Number(process.env.PORT) || 3001;
  while (!(await portaLivre(porta))) {
    porta += 1;
  }
  app.listen(porta, () => {
    console.log(`Backend Escala rodando em http://localhost:${porta}`);
  });
}

iniciar();
