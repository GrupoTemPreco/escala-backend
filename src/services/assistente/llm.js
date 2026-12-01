/**
 * Único ponto que fala com o provedor de IA. Para testar outro provedor no futuro,
 * só este arquivo muda (o resto usa o formato de mensagens/ferramentas da Anthropic).
 */
import Anthropic from '@anthropic-ai/sdk';

export const MODELO_PADRAO = 'claude-haiku-5-5';

// Preço por milhão de tokens (US$), para estimar custo. Conferir em platform.claude.com/docs/en/about-claude/pricing
export const PRECOS = {
  'claude-haiku-5-5': { entrada: 0.1, saida: 0.5, cache_escrita: 0.125, cache_leitura: 0.01 },
  'claude-sonnet-5-5': { entrada: 2, saida: 10, cache_escrita: 2.5, cache_leitura: 0.1 },
};

let cliente = null;
function obterCliente() {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error('ANTHROPIC_API_KEY não configurada no .env do backend.');
  }
  cliente ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  return cliente;
}

export function modeloAtual() {
  return process.env.MODELO_IA || MODELO_PADRAO;
}

/**
 * Uma chamada ao modelo. Instruções e ferramentas vão marcadas para cache
 * (repetem em toda chamada, então a partir da 2ª saem ~10x mais baratas).
 */
export async function chamarModelo({ instrucoes, ferramentas, mensagens }) {
  const modelo = modeloAtual();
  const tools = ferramentas.map((t, i) =>
    i === ferramentas.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t
  );
  // Marca também a última mensagem para cachear o histórico da conversa
  const msgs = mensagens.map((m, i) => {
    if (i !== mensagens.length - 1) return m;
    const content = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : [...m.content];
    const ult = content.length - 1;
    content[ult] = { ...content[ult], cache_control: { type: 'ephemeral' } };
    return { ...m, content };
  });

  const resposta = await obterCliente().messages.create({
    model: modelo,
    max_tokens: 2048,
    system: [{ type: 'text', text: instrucoes, cache_control: { type: 'ephemeral' } }],
    tools,
    messages: msgs,
  });
  return { ...resposta, modelo };
}

export function custoEstimado(modelo, uso) {
  const p = PRECOS[modelo] ?? PRECOS[MODELO_PADRAO];
  return (
    ((uso.tokens_entrada ?? 0) * p.entrada +
      (uso.tokens_saida ?? 0) * p.saida +
      (uso.tokens_cache_escrita ?? 0) * p.cache_escrita +
      (uso.tokens_cache_leitura ?? 0) * p.cache_leitura) /
    1_000_000
  );
}
