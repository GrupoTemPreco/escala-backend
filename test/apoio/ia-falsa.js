// Modelo falso para testar a tela do assistente sem chave da Anthropic (só no servidor local).
// Decide pela última mensagem do usuário e chama as ferramentas de verdade.
export function modeloFalso() {
  return async ({ mensagens }) => {
    const ult = mensagens.at(-1);
    const txtUser = [...mensagens].reverse().find((m) => m.role === 'user' && m.content.some((b) => b.type === 'text'));
    const texto = txtUser.content.map((b) => b.text || '').join(' ');
    const un = (texto.match(/loja escolhida no topo: (\w+)/) || [])[1] || '07';
    const sem = (texto.match(/semana na tela: ([\d-]+)/) || [])[1] || '2026-12-14';
    const resp = (content, stop = 'end_turn') => ({ content, stop_reason: stop, modelo: 'falso', usage: { input_tokens: 1, output_tokens: 1 } });
    const ferr = (name, input) => resp([{ type: 'tool_use', id: 'f' + Math.random().toString(36).slice(2), name, input }], 'tool_use');
    const res = ult.content.find((b) => b.type === 'tool_result');
    if (/folgar/i.test(texto)) {
      if (!res) return ferr('consultar_colaboradores', { unidade: un });
      const j = JSON.parse(res.content);
      if (j.colaboradores) return ferr('propor_regras_folga', { unidade: un, resumo: `Loja ${un}: ${j.colaboradores[0].nome} e ${j.colaboradores[1].nome} não folgam no mesmo dia`, regras: [{ tipo: 'naoJuntos', pessoas: [j.colaboradores[0].codigo, j.colaboradores[1].codigo], forca: 'obrigatoria', motivo: 'teste' }] });
      return resp([{ type: 'text', text: 'Montei a regra no cartão abaixo. Confirme para gravar.' }]);
    }
    if (/como ficou/i.test(texto)) {
      if (!res) return ferr('consultar_escala', { unidade: un, semana: sem, qual: 'rascunho' });
      const j = JSON.parse(res.content);
      return resp([{ type: 'text', text: `No seu rascunho: ${j.resumo?.horas_planejadas} h planejadas, **${j.resumo?.bloqueios} bloqueios** e ${j.resumo?.alertas} alertas. Revise no Simulador.` }]);
    }
    if (/ger/i.test(texto)) {
      if (!res) return ferr('propor_simulacao', { unidade: un, semanas: [sem], resumo: `Gerar a escala da loja ${un}, semana de ${sem.slice(8)}/${sem.slice(5, 7)}` });
      return resp([{ type: 'text', text: 'Preparei o cartão. Ao confirmar, a escala vai para o seu rascunho.' }]);
    }
    return resp([{ type: 'text', text: 'Posso tirar dúvidas, montar regras de folga ou gerar uma escala no seu rascunho.' }]);
  };
}
