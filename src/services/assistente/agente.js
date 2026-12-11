/**
 * Loop do assistente: manda a conversa ao modelo, executa as ferramentas que ele pedir
 * e repete até ele responder em texto (ou bater o limite de passos).
 */
import { chamarModelo as chamarModeloReal } from './llm.js';
import { DEFINICOES, executarFerramenta } from './ferramentas.js';
import { montarInstrucoes } from './conhecimento.js';

const MAX_PASSOS = 8;
const MAX_MENSAGENS_HISTORICO = 40;
const MAX_CHARS_RESULTADO = 12000; // corta resultado de ferramenta muito grande

let instrucoesCache = null;

/** Corta o histórico sem deixar tool_result órfão (precisa começar numa mensagem de texto do usuário). */
function recortarHistorico(mensagens) {
  if (mensagens.length <= MAX_MENSAGENS_HISTORICO) return mensagens;
  let inicio = mensagens.length - MAX_MENSAGENS_HISTORICO;
  while (inicio < mensagens.length) {
    const m = mensagens[inicio];
    const ehTextoDoUsuario =
      m.role === 'user' && (typeof m.content === 'string' || !m.content.some((b) => b.type === 'tool_result'));
    if (ehTextoDoUsuario) break;
    inicio += 1;
  }
  return mensagens.slice(inicio);
}

function contextoEmTexto(contexto) {
  if (!contexto) return '';
  const partes = [];
  if (contexto.unidade) partes.push(`loja escolhida no topo: ${contexto.unidade}${contexto.unidade_nome ? ` (${contexto.unidade_nome})` : ''}`);
  if (contexto.semana) partes.push(`semana na tela: ${contexto.semana}`);
  if (contexto.loja_id) partes.push(`loja aberta na tela: id ${contexto.loja_id}${contexto.loja_nome ? ` (${contexto.loja_nome})` : ''}`);
  if (contexto.mes && contexto.ano) partes.push(`mês na tela: ${String(contexto.mes).padStart(2, '0')}/${contexto.ano}`);
  if (contexto.tela) partes.push(`tela: ${contexto.tela}`);
  if (contexto.modo) partes.push(`o usuário escolheu: ${contexto.modo}`);
  if (contexto.usuario_nome) partes.push(`quem está falando: ${contexto.usuario_nome}`);
  partes.push(`hoje: ${new Date().toISOString().slice(0, 10)}`);
  return `[contexto: ${partes.join('; ')}]\n`;
}

/**
 * @param {object} p
 * @param {Array} p.historico   mensagens anteriores ({role, content}) já salvas
 * @param {string} p.texto      nova mensagem do usuário
 * @param {object} p.contexto   { loja_id, loja_nome, mes, ano, tela, modo }
 * @param {number} p.conversaId
 * @param {Function} [p.chamarModelo] injetável para testes
 * @returns {{ novas: Array<{mensagem, uso, modelo}>, texto: string, propostas: number[] }}
 */
export async function responder({ historico, texto, contexto, conversaId, chamarModelo = chamarModeloReal, instrucoes, definicoes = DEFINICOES, executar = executarFerramenta }) {
  // instrucoes/definicoes/executar: o assistente novo (v2) passa os seus; sem eles, vale o antigo.
  if (!instrucoes) instrucoesCache ??= montarInstrucoes();
  const sistema = instrucoes || instrucoesCache;
  const novas = [];
  const propostas = [];

  const msgUsuario = { role: 'user', content: [{ type: 'text', text: contextoEmTexto(contexto) + texto }] };
  novas.push({ mensagem: msgUsuario });
  const conversa = [...recortarHistorico(historico), msgUsuario];

  for (let passo = 0; passo < MAX_PASSOS; passo++) {
    const resp = await chamarModelo({ instrucoes: sistema, ferramentas: definicoes, mensagens: conversa });
    const msgAssistente = { role: 'assistant', content: resp.content };
    conversa.push(msgAssistente);
    novas.push({
      mensagem: msgAssistente,
      modelo: resp.modelo,
      uso: {
        tokens_entrada: resp.usage?.input_tokens ?? 0,
        tokens_saida: resp.usage?.output_tokens ?? 0,
        tokens_cache_escrita: resp.usage?.cache_creation_input_tokens ?? 0,
        tokens_cache_leitura: resp.usage?.cache_read_input_tokens ?? 0,
      },
    });

    const chamadas = resp.content.filter((b) => b.type === 'tool_use');
    if (resp.stop_reason !== 'tool_use' || chamadas.length === 0) break;

    const resultados = [];
    for (const c of chamadas) {
      const r = await executar(c.name, c.input, { conversaId, contexto });
      if (r?.proposta_id) propostas.push(r.proposta_id);
      let conteudo = JSON.stringify(r);
      if (conteudo.length > MAX_CHARS_RESULTADO) conteudo = conteudo.slice(0, MAX_CHARS_RESULTADO) + '…(cortado)';
      resultados.push({ type: 'tool_result', tool_use_id: c.id, content: conteudo, ...(r?.erro ? { is_error: true } : {}) });
    }
    const msgResultados = { role: 'user', content: resultados };
    conversa.push(msgResultados);
    novas.push({ mensagem: msgResultados });

    if (passo === MAX_PASSOS - 1) {
      // Bateu o limite no meio de ferramentas: fecha com aviso para não deixar a conversa quebrada
      const aviso = { role: 'assistant', content: [{ type: 'text', text: 'Precisei de passos demais para responder. Pode reformular o pedido de forma mais específica?' }] };
      conversa.push(aviso);
      novas.push({ mensagem: aviso });
    }
  }

  const ultima = novas.filter((n) => n.mensagem.role === 'assistant').at(-1)?.mensagem;
  const textoFinal = (ultima?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return { novas, texto: textoFinal, propostas };
}
