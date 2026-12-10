import { test } from 'node:test';
import assert from 'node:assert/strict';
import { paraLinha, paraMotor } from '../src/dados/mapa.js';

test('colaborador: ida e volta entre motor e banco', () => {
  const c = { id: 'c1', unidade: '07', nome: 'Fulana', cargo: '', funcoes: ['caixa'], situacao: 'ativo', jornadaId: 'j42',
    entradaFixa: '08:00', folgaFixa: [3], domingos: { modo: 'ciclo', cada: 4 }, disponibilidade: { dias: [], ini: '', fim: '' },
    sexo: '', admissao: '', competenciasSugeridas: false, demonstrativo: false, campoQueNaoExiste: 1 };
  const linha = paraLinha('colaboradores', c);
  assert.equal(linha.unidade_cod, '07');
  assert.equal(linha.cargo, null);      // "" vira nulo (chave estrangeira)
  assert.equal(linha.admissao, null);   // "" vira nulo (data)
  assert.ok(!('campoQueNaoExiste' in linha));
  const volta = paraMotor('colaboradores', linha);
  assert.equal(volta.cargo, '');
  assert.equal(volta.admissao, '');
  assert.deepEqual(volta.folgaFixa, [3]);
  assert.equal(volta.unidade, '07');
});

test('unidade: números e jsonb preservados', () => {
  const u = { cod: '07', nome: 'X', preparoMin: 15, funcionamento: { util: { aberto: true, abre: '07:00', fecha: '22:00' } }, regrasFolga: [] };
  const l = paraLinha('unidades', u);
  assert.equal(l.preparo_min, 15);
  assert.deepEqual(paraMotor('unidades', l).funcionamento, u.funcionamento);
});
