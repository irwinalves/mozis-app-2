/**
 * Leitura do extrato de conta corrente do Itaú, em OFX.
 *
 * O SINAL É O CONTRÁRIO DO DA FATURA
 *
 * Aqui **negativo é gasto**: é o que saiu da conta. Positivo é dinheiro que
 * entrou, e entrada não é gasto. As linhas saem daqui com o valor já positivo,
 * na mesma forma que as da fatura, para a revisão ser a mesma tela.
 *
 * O QUE SAIU DA CONTA E NÃO É GASTO
 *
 * - o débito da fatura: as compras dela já entram pela importação do cartão, e
 *   lançar o pagamento dobraria o mês (A13);
 * - o Pix entre os dois: é dinheiro trocando de bolso. Este NÃO é descartado —
 *   o banco corta o nome (`MARIA D`), então pode ser outra Maria. Vai para uma
 *   aba própria, desmarcado, e quem revisa decide.
 *
 * A DATA DO PIX ESTÁ NO TEXTO
 *
 * O banco lança na segunda o Pix feito no sábado, e escreve a data real no fim
 * do memo: `PIX TRANSF FULANO03 10`. Ela vale mais que a do lançamento.
 *
 * Funções puras, sem banco e sem arquivo — o mesmo desenho de `fatura.ts`.
 */
import { lerBlocosOFX } from './importacao';
import type { LinhaFatura, Descartada } from './fatura';
import type { Pessoa } from './pessoas';

export interface LinhaExtrato extends LinhaFatura {
  /** Só o nome, sem `PIX TRANSF`: é com ele que se cruza e se categoriza. */
  nome: string;
  /** Preenchido quando o Pix foi para um dos dois. */
  transferenciaPara: Pessoa | null;
}

export interface ResultadoExtrato {
  linhas: LinhaExtrato[];
  descartadas: Descartada[];
  total: number;
}

const RE_PREFIXO = /^(PIX (TRANSF|QRS|AUT|WHATS)|PAG BOLETO|TED \d+ \d+|DA)\s+/i;

/**
 * `PIX TRANSF FULANO` vira `Pix FULANO`. No celular o nome é cortado no fim,
 * e o prefixo do banco comia justamente a parte que diz para quem foi.
 */
const encurtar = (s: string) =>
  s
    .replace(/^PIX (TRANSF|QRS|AUT|WHATS)\s+/i, 'Pix ')
    .replace(/^PAG BOLETO\s+/i, 'Boleto ')
    .replace(/^DA\s+/i, 'Débito ');

const semAcento = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/**
 * Separa a data que o banco cola no fim do memo.
 *
 * Só aceita uma data de até sete dias antes do lançamento. `DA PM BH
 * 1234560000` também termina em dígitos, e um número de convênio lido como
 * data jogaria o gasto para outro mês.
 */
function separarData(memo: string, lancada: string): { texto: string; data: string } {
  const m = /^(.*?)\s*(\d{2}) (\d{2})$/.exec(memo);
  if (!m) return { texto: memo, data: lancada };
  const dia = Number(m[2]);
  const mes = Number(m[3]);
  const [a, ml, dl] = lancada.split('-').map(Number);
  // Pix de 31/12 lançado em 02/01: o ano é o anterior.
  const ano = mes > ml ? a - 1 : a;
  const quando = new Date(Date.UTC(ano, mes - 1, dia));
  const dias = (Date.UTC(a, ml - 1, dl) - quando.getTime()) / 86400000;
  const existe = quando.getUTCMonth() === mes - 1 && quando.getUTCDate() === dia;
  if (!existe || dias < 0 || dias > 7) return { texto: memo, data: lancada };
  return { texto: m[1].trim(), data: quando.toISOString().slice(0, 10) };
}

export function lerExtrato(
  ofx: string,
  dono: Pessoa,
  conhecidas: readonly Pessoa[] = ['Irwin', 'Maria'],
): ResultadoExtrato {
  const linhas: LinhaExtrato[] = [];
  const descartadas: Descartada[] = [];

  lerBlocosOFX(ofx).forEach((t, i) => {
    const memo = t.descricao.replace(/\s+/g, ' ').trim();
    const { texto, data } = separarData(memo, t.data);
    const nome = texto.replace(RE_PREFIXO, '').trim() || texto;
    // Palavra inteira: `MARIANA` não é a Maria.
    const primeiro = semAcento(nome).split(/[^a-z]+/)[0];
    const pessoa = /^(PIX TRANSF|TED)\b/i.test(texto)
      ? (conhecidas.find((p) => semAcento(p) === primeiro) ?? null)
      : null;

    const fora = (motivo: string) =>
      descartadas.push({ linha: i + 1, descricao: encurtar(texto), valor: t.valor, motivo, data });

    if (t.valor > 0) {
      if (/^REND\b/i.test(texto)) return void fora('rendimento');
      return void fora(pessoa ? `Pix recebido de ${pessoa}` : 'dinheiro que entrou');
    }
    if (/^FATURA\b/i.test(texto)) return void fora('pagamento da fatura');
    if (/^(APLIC|APL)\b/i.test(texto)) return void fora('aplicação');

    linhas.push({
      data,
      descricao: encurtar(texto),
      nome,
      parcela: null,
      valor: Math.round(-t.valor * 100) / 100,
      quemPagou: dono,
      nomeCartao: '',
      cartao: '',
      tipoCartao: '',
      transferenciaPara: pessoa,
    });
  });

  return {
    linhas,
    descartadas,
    total: Math.round(linhas.reduce((a, l) => a + l.valor, 0) * 100) / 100,
  };
}
