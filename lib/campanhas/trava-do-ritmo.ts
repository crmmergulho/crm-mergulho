/**
 * Quem muda o RITMO de uma campanha (Mergulho, decidido em 08/12/2026).
 *
 * ═══ O defeito que isto fecha ═══
 *
 * Com `campanhas_papel_minimo = "agent"`, a Atendente cria campanha — e, até
 * aqui, também escolhia o ritmo dela. O único limite era a proteção do número
 * (Conexões › Proteção de envio), bem mais larga que o combinado: trocar os
 * 1800 s da SDR por 60 s e passar das 20 por dia era um clique, e o número é
 * que pagava.
 *
 * ═══ A regra ═══
 *
 * Abaixo de Administrador, o ritmo NÃO vem do corpo do pedido:
 *  - ao CRIAR, a campanha nasce com o ritmo padrão da empresa
 *    (Campanhas › Configurações, `organizations.settings.campanhas`), e a
 *    velocidade é a gradual;
 *  - ao EDITAR, mudar intervalo, janela, tetos ou velocidade é recusado (403).
 *    Mandar o MESMO valor que a campanha já tem não é mudança e passa: um
 *    cliente que reenvia o objeto inteiro não quebra por isso.
 *
 * O que fica de fora, de propósito: dividir em balões (forma da mensagem, não
 * ritmo) e os números da campanha. O ritmo PADRÃO continua com Gerente e
 * Administrador, como sempre (`app/api/v1/settings/campanhas`) — isso não foi
 * decidido junto.
 *
 * Sem import de servidor: a tela usa a mesma regra para travar os campos.
 */
import { roleAtLeast, type Role } from "@/lib/auth/types";

import type { ConfiguracaoDeCampanhas } from "./configuracao";
import type { VelocidadeDaCampanha } from "./tipos";

export const PAPEL_QUE_MUDA_O_RITMO: Role = "admin";

/** Os campos de ritmo que só o Administrador escolhe. */
export const CAMPOS_DO_RITMO = [
  "intervalo_segundos",
  "janela_inicio_hora",
  "janela_fim_hora",
  "teto_diario",
  "teto_horario",
] as const;

export type CampoDoRitmo = (typeof CAMPOS_DO_RITMO)[number];
export type Ritmo = Record<CampoDoRitmo, number | null>;
type RitmoPedido = Partial<Record<CampoDoRitmo, number | null | undefined>> & {
  velocidade?: VelocidadeDaCampanha | undefined;
};

export function podeMudarORitmo(role: string | null | undefined): boolean {
  return roleAtLeast(role, PAPEL_QUE_MUDA_O_RITMO);
}

/**
 * O ritmo com que a campanha NASCE. Para quem pode, o pedido; para quem não
 * pode, o padrão da empresa, e a velocidade fica sem pedido (vira gradual).
 */
export function ritmoDaCriacao(entrada: {
  role: string | null | undefined;
  pedido: RitmoPedido;
  padrao: ConfiguracaoDeCampanhas;
}): Ritmo & { velocidade: VelocidadeDaCampanha | undefined; imposto: boolean } {
  if (podeMudarORitmo(entrada.role)) {
    return {
      intervalo_segundos: entrada.pedido.intervalo_segundos ?? null,
      janela_inicio_hora: entrada.pedido.janela_inicio_hora ?? null,
      janela_fim_hora: entrada.pedido.janela_fim_hora ?? null,
      teto_diario: entrada.pedido.teto_diario ?? null,
      teto_horario: entrada.pedido.teto_horario ?? null,
      velocidade: entrada.pedido.velocidade,
      imposto: false,
    };
  }
  return {
    intervalo_segundos: entrada.padrao.intervalo_segundos,
    janela_inicio_hora: entrada.padrao.janela_inicio_hora,
    janela_fim_hora: entrada.padrao.janela_fim_hora,
    teto_diario: entrada.padrao.teto_diario,
    teto_horario: entrada.padrao.teto_horario,
    velocidade: undefined,
    imposto: true,
  };
}

/**
 * Na EDIÇÃO: os campos de ritmo que o pedido muda sem poder. Vazio = pode seguir.
 */
export function ritmoRecusadoNaEdicao(entrada: {
  role: string | null | undefined;
  pedido: RitmoPedido;
  atual: Ritmo & { velocidade?: VelocidadeDaCampanha | null };
}): string[] {
  if (podeMudarORitmo(entrada.role)) return [];
  const mudados: string[] = CAMPOS_DO_RITMO.filter((campo) => {
    const pedido = entrada.pedido[campo];
    return pedido !== undefined && pedido !== (entrada.atual[campo] ?? null);
  });
  const velocidade = entrada.pedido.velocidade;
  if (velocidade !== undefined && velocidade !== (entrada.atual.velocidade ?? "gradual")) {
    mudados.push("velocidade");
  }
  return mudados;
}
