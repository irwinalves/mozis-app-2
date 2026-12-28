import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerExtrato } from './extrato';
import { cruzarExtrato } from './cruzamento';
import { parseOFX } from './importacao';

/** O formato REAL do OFX do Itaú, com valores e nomes inventados. */
const ofx = (...l: [string, number, string][]) =>
  l
    .map(
      ([d, v, m]) =>
        `<STMTTRN>\n<TRNTYPE>X\n<DTPOSTED>${d}100000[-03:EST]\n<TRNAMT>${v.toFixed(2)}\n<MEMO>${m}\n</STMTTRN>`,
    )
    .join('\n');

test('no extrato o gasto é o negativo, e sai positivo', () => {
  const r = lerExtrato(ofx(['20261008', -90, 'PIX TRANSF JOAO S08 10'], ['20261009', 50, 'PIX TRANSF ANA P09 10']), 'Irwin');
  assert.deepEqual(r.linhas.map((l) => [l.descricao, l.valor, l.quemPagou]), [['Pix JOAO S', 90, 'Irwin']]);
  assert.equal(r.descartadas[0].motivo, 'dinheiro que entrou');
  assert.equal(r.total, 90);
});

test('a data do Pix vem do memo, não do dia em que o banco lançou', () => {
  const r = lerExtrato(ofx(['20261005', -10, 'PIX TRANSF JOAO03 10'], ['20270104', -10, 'PIX TRANSF JOAO31 12']), 'Irwin');
  assert.deepEqual(r.linhas.map((l) => l.data), ['2026-10-03', '2026-12-31']);
});

test('número de convênio no fim do memo não vira data', () => {
  const r = lerExtrato(ofx(['20261015', -10, 'DA PM BH 1234560000'], ['20261015', -10, 'BOLETO LOJA 12 03']), 'Irwin');
  assert.deepEqual(r.linhas.map((l) => l.data), ['2026-10-15', '2026-10-15']);
  assert.equal(r.linhas[1].descricao, 'BOLETO LOJA 12 03');
});

test('o pagamento da fatura fica de fora: as compras dela já entram pelo cartão', () => {
  const r = lerExtrato(ofx(['20261006', -999, 'FATURA AZUL INFINITE'], ['20261006', 0.02, 'REND PAGO APLIC AUT MAIS']), 'Irwin');
  assert.equal(r.linhas.length, 0);
  assert.deepEqual(r.descartadas.map((d) => d.motivo), ['pagamento da fatura', 'rendimento']);
});

test('Pix para a Maria é transferência; para a Mariana é gasto', () => {
  const r = lerExtrato(ofx(['20261001', -30, 'PIX TRANSF MARIA D01 10'], ['20261115', -28, 'PIX TRANSF MARIANA15 11']), 'Irwin');
  assert.deepEqual(r.linhas.map((l) => l.transferenciaPara), ['Maria', null]);
});

test('parseOFX continua devolvendo o módulo', () => {
  assert.equal(parseOFX(ofx(['20261008', -90, 'X']))[0].valor, 90);
});

const lin = (data: string, valor: number, nome: string) => ({ data, valor, nome, descricao: nome, parcela: null });
const app = (id: number, data: string, valor: number, descricao: string) => ({ id, data, valor, descricao });
const casou = (r: ReturnType<typeof cruzarExtrato>) =>
  r.map((c) => (c.situacao.tipo === 'suspeita' ? c.situacao.lancamentoId : null));

test('dois Pix iguais não casam com o mesmo lançamento', () => {
  const r = cruzarExtrato([lin('2026-10-18', 100, 'A'), lin('2026-10-19', 100, 'B')], [app(1, '2026-10-19', 100, 'x')]);
  assert.deepEqual(casou(r), [null, 1]);
});

test('valor quebrado alcança uma semana; redondo não', () => {
  const r = cruzarExtrato(
    [lin('2026-10-02', 47.18, 'LOJA'), lin('2026-10-02', 200, 'FULANO')],
    [app(1, '2026-09-25', 47.18, 'Cabides'), app(2, '2026-09-25', 200, 'Outra coisa')],
  );
  assert.deepEqual(casou(r), [1, null]);
});

test('nome em comum casa mesmo com valor diferente, e o valor igual ganha dele', () => {
  const c = [app(1, '2026-10-10', 1000, 'Condomínio')];
  assert.deepEqual(casou(cruzarExtrato([lin('2026-10-19', 1030, 'CONDOMINIO RESIDENCIAL')], c)), [1]);
  assert.deepEqual(casou(cruzarExtrato([lin('2026-10-19', 5000, 'CONDOMINIO RESIDENCIAL')], c)), [null]);
});

test('valor próximo só casa quando foi o app que arredondou', () => {
  const r = cruzarExtrato(
    [lin('2026-12-06', 45, 'FULANO'), lin('2026-11-24', 18.27, 'SICRANO')],
    [app(1, '2026-12-05', 44.9, 'Assinatura'), app(2, '2026-11-24', 18, 'Lanche')],
  );
  assert.deepEqual(casou(r), [null, 2]);
});
