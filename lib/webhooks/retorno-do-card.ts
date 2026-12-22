/**
 * A VOLTA do card: a matrícula fechada no CRM da unidade chega ao CRM da SDR
 * (personalização da Mergulho, 22/12/2026).
 *
 * ═══ O caminho ═══
 *
 * A SDR manda o card para a unidade pela ação "Avisar outro sistema", e o card
 * da unidade nasce com o `external_id` apontando o card da SDR. Quando a unidade
 * fecha a matrícula, a regra da unidade (gatilho `lead.won`, a mesma ação com
 * `incluir_id_de_origem`) devolve o envelope à entrada "Recebe das unidades" da
 * SDR, e esse `external_id` aponta o card ORIGINAL. Quem lê o envelope e diz qual
 * card é o tradutor do envio entre CRMs; aqui só se aplica a volta.
 *
 * ═══ O que a volta faz, e o que ela nunca faz ═══
 *
 * - move o card de origem para a etapa de GANHO do próprio funil, pelo mesmo
 *   `moveLeadHandler` do quadro (a linha do tempo, o aviso de etapa e as regras
 *   de "entrou na etapa" reagem como reagiriam a um arraste);
 * - NÃO cria card nem contato: a volta que aponta um card que não é desta
 *   organização é ignorada, com o desfecho na resposta;
 * - NÃO reabre card perdido nem mexe em card já ganho.
 *
 * O id vem do corpo, mas não decide a organização: a busca é sempre por
 * organização DA FONTE (resolvida pelo token do caminho e conferida pela
 * assinatura) + id. Um id de outra organização simplesmente não é achado.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { logger } from "@/lib/logger";

/** O que o tradutor do envio entre CRMs entrega quando o envelope é uma volta. */
export interface VoltaPedida {
  /** O id do card de origem, que precisa ser desta organização. */
  leadId: string;
  /** O gatilho da regra que devolveu o card (`lead.won`). */
  evento: string;
}

/** Os gatilhos que têm volta. Hoje só a matrícula fechada. */
export const EVENTOS_COM_VOLTA: ReadonlySet<string> = new Set(["lead.won"]);

export type DesfechoDaVolta =
  | "ganho"
  | "ja_estava_ganho"
  | "evento_sem_volta"
  | "card_de_origem_nao_encontrado"
  | "funil_sem_etapa_de_ganho"
  | "nao_aplicado";

interface CardDeOrigem {
  id: string;
  pipeline_id: string;
  status: string | null;
}

/**
 * Aplica a volta e diz o que aconteceu. Lança só quando a LEITURA falha: aí o
 * envio responde erro e quem mandou tenta de novo. A recusa do movimento (card
 * perdido que o funil não deixa reabrir, campo exigido no ganho) não lança: vira
 * `nao_aplicado` no log, porque reenviar não mudaria a resposta.
 */
export async function aplicarRetornoDoCard(
  admin: SupabaseClient,
  args: { organizationId: string; webhookSourceId: string; requestId: string; volta: VoltaPedida },
): Promise<DesfechoDaVolta> {
  const { organizationId, webhookSourceId, requestId, volta } = args;
  if (!EVENTOS_COM_VOLTA.has(volta.evento)) return "evento_sem_volta";

  // ⚠️ Organização junto do id: o client é service-role e ignora RLS.
  const { data: lead, error } = await admin
    .from("crm_leads")
    .select("id, pipeline_id, status")
    .eq("organization_id", organizationId)
    .eq("id", volta.leadId)
    .maybeSingle();
  if (error) throw new Error(`Não foi possível ler o card de origem da volta: ${error.message}`);
  const card = lead as CardDeOrigem | null;
  if (!card) return "card_de_origem_nao_encontrado";
  if (card.status === "won") return "ja_estava_ganho";

  const { data: etapa, error: erroDaEtapa } = await admin
    .from("crm_stages")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", card.pipeline_id)
    .eq("is_won", true)
    .eq("is_archived", false)
    .order("position", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (erroDaEtapa)
    throw new Error(`Não foi possível ler a etapa de ganho da volta: ${erroDaEtapa.message}`);
  const etapaDeGanho = etapa as { id: string } | null;
  if (!etapaDeGanho) return "funil_sem_etapa_de_ganho";

  const ctx: HandlerCtx = {
    organization_id: organizationId,
    actor: { type: "webhook_source", id: webhookSourceId },
    requestId,
  };
  try {
    await moveLeadHandler(admin, ctx, card.id, { to_stage_id: etapaDeGanho.id });
  } catch (err) {
    logger.warn("[webhooks.in] a volta do card não pôde mover o card de origem para o ganho", {
      organizationId,
      webhookSourceId,
      leadId: card.id,
      error: err instanceof Error ? err.message : String(err),
    });
    return "nao_aplicado";
  }
  logger.info("[webhooks.in] volta do card: card de origem foi para o ganho", {
    organizationId,
    webhookSourceId,
    leadId: card.id,
  });
  return "ganho";
}
