/**
 * Formatos das transportadoras aceitas no cadastro.
 *
 * Correios, Jadlog e Loggi ficaram de fora: sem contrato com elas, nenhuma fonte gratuita
 * devolveu o historico de um codigo real de forma confiavel (o agregador Melhor Rastreio nao
 * trouxe nada, e os sites delas exigem verificacao humana). Os nomes seguem no tipo Carrier
 * porque os dados de demonstracao usam.
 *
 * E so dado: o CarrierDetector recebe esta lista no composition root.
 */

import type { CarrierPattern } from './CarrierDetector';

export const CARRIER_PATTERNS: readonly CarrierPattern[] = [
  { carrier: 'Total Express', pattern: /^TE\d{12}$/, hint: 'Prefixo TE + 12 dígitos' },
  // Dois formatos reais: o curto (BR262730058243Y) e o longo, com o sufixo SPX de 13
  // caracteres (BR266520255940JSPXLM13388831).
  {
    carrier: 'Shopee Xpress',
    pattern: /^BR\d{12}[A-Z](SPX[A-Z]{2}\d{8})?$/,
    hint: 'BR + 12 dígitos + letra (às vezes + SPX…)',
  },
];
