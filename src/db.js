import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(
    'Faltam variáveis de ambiente: SUPABASE_URL e/ou SUPABASE_SERVICE_ROLE_KEY. ' +
    'Copie .env.example para .env e preencha com os valores do seu projeto Supabase.'
  );
}

// service_role key: usada só no backend, nunca no frontend.
// Ela ignora RLS, então o controle de acesso fica por conta desta API.
// Banco unificado: todas as tabelas da Escala ficam no schema "escala".
// Lojas vêm de public.empresas, expostas pela view escala.lojas.
export const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  db: { schema: 'escala' },
  // Servidor: não guarda sessão (o token de cada usuário chega em cada pedido)
  auth: { persistSession: false, autoRefreshToken: false },
});
