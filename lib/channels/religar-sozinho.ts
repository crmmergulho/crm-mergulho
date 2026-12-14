/**
 * Religamento automático de uma conexão WhatsApp (QR) que caiu em FAILED.
 *
 * ─── O caso que trouxe isto ────────────────────────────────────────────────
 *
 * 14/12/2026, instalação do Grupo Mergulho: à 01h30 o transporte perdeu a
 * conexão com o WhatsApp ("Connection Failure" repetido), desistiu e deixou a
 * sessão em FAILED. O vigia (`channel-health`) avisou na Central, mas ninguém
 * estava acordado, e a conexão ficou fora até 07h48, quando alguém clicou em
 * Reconectar. O clique fez stop + start, a credencial no disco ainda valia, e o
 * número voltou sem QR. Seis horas fora por um soluço de rede que o próprio
 * botão resolve.
 *
 * ─── Por que o produto não fazia isso, e o que muda ─────────────────────────
 *
 * O cabeçalho do `channel-health` recusa religar sozinho porque FAILED também é
 * o estado de um número derrubado pela plataforma, e insistir pode transformar
 * uma suspensão temporária em definitiva. A razão continua de pé; por isso o
 * religamento aqui é o MESMO gesto do botão (stop + start, nunca logout) e vem
 * cercado:
 *
 *   - só FAILED, observado pelo vigia DEPOIS da confirmação anti-pisco;
 *   - só canal por QR (`waha`) com número já pareado;
 *   - nunca com motivo gravado (`status_reason`): defeito do número, bloqueio,
 *     reparo pedido pelo botão. Sabendo-se a causa, a decisão é de uma pessoa;
 *   - nunca em canal desativado, arquivado (o vigia nem os lê) ou de
 *     organização parada;
 *   - no máximo TENTATIVAS_POR_QUEDA vezes por queda, com espera crescente
 *     entre elas (ESPERAS_ANTES_DA_TENTATIVA_MS). Esgotadas, para de tentar e o
 *     aviso da Central segue aberto para uma pessoa.
 *
 * A contagem mora em `channel_sessions.metadata[CHAVE_DO_RELIGAMENTO]` e só é
 * apagada quando o vigia vê a conexão WORKING. Não usa `last_status_change_at`
 * como marca da queda porque o próprio religamento muda essa coluna: cada nova
 * FAILED pareceria uma queda nova, e o teto nunca chegaria.
 *
 * Laço de retorno: toda tentativa vira `channel.reconnected` na auditoria com
 * `metadata.origem = "religamento_automatico"`, o número da tentativa e o
 * resultado. O aviso de conexão caída continua abrindo na queda e fecha sozinho
 * quando a conexão volta, como antes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { lerGuardarHistorico } from "@/lib/channels/acervo-do-historico";
import { assertWahaConnectionIdle } from "@/lib/channels/connect-waha";
import { canalDesativado } from "@/lib/channels/desativado";
import { logger } from "@/lib/logger";
import { ehOperante } from "@/lib/organizacao/operante";
import { getWahaClient } from "@/lib/waha/client";

/** Chave em `channel_sessions.metadata` com a contagem da queda atual. */
export const CHAVE_DO_RELIGAMENTO = "religamento_automatico";

/** Quantas vezes, no máximo, religar sozinho a mesma queda. */
export const TENTATIVAS_POR_QUEDA = 3;

/**
 * Espera mínima, desde a tentativa anterior, antes da tentativa N (índice N-1).
 * A primeira sai assim que a queda é confirmada; a segunda 15 min depois; a
 * terceira 1 h depois da segunda. Cobre um soluço de rede de mais de uma hora
 * sem martelar um número que a plataforma possa ter derrubado.
 */
export const ESPERAS_ANTES_DA_TENTATIVA_MS = [0, 15 * 60_000, 60 * 60_000] as const;

export interface RegistroDoReligamento {
  tentativas: number;
  ultima_em: string;
}

export type MotivoParaNaoReligar =
  | "nao_falhou"
  | "outro_provedor"
  | "sem_numero"
  | "com_motivo"
  | "desativado"
  | "esgotado"
  | "cedo_demais";

export type DecisaoDoReligamento =
  | { religar: true; tentativa: number }
  | { religar: false; motivo: MotivoParaNaoReligar };

export interface SessaoParaReligar {
  id: string;
  organization_id: string;
  provider: string | null;
  waha_session_name: string | null;
  phone_number: string | null;
  status_reason: string | null;
  metadata: unknown;
}

/** O registro da queda atual, ou null quando não há (ou está ilegível). */
export function lerRegistro(metadata: unknown): RegistroDoReligamento | null {
  if (metadata === null || typeof metadata !== "object") return null;
  const bruto = (metadata as Record<string, unknown>)[CHAVE_DO_RELIGAMENTO];
  if (bruto === null || typeof bruto !== "object") return null;
  const { tentativas, ultima_em } = bruto as Record<string, unknown>;
  if (typeof tentativas !== "number" || !Number.isFinite(tentativas) || typeof ultima_em !== "string") return null;
  if (Number.isNaN(new Date(ultima_em).getTime())) return null;
  return { tentativas, ultima_em };
}

/** Regra pura: esta observação autoriza religar agora? */
export function decidirReligamento(input: {
  statusObservado: string | null;
  sessao: Pick<SessaoParaReligar, "provider" | "waha_session_name" | "phone_number" | "status_reason" | "metadata">;
  agora: number;
}): DecisaoDoReligamento {
  const { sessao } = input;
  if ((input.statusObservado ?? "").toUpperCase() !== "FAILED") return { religar: false, motivo: "nao_falhou" };
  if ((sessao.provider ?? "waha") !== "waha" || !sessao.waha_session_name) return { religar: false, motivo: "outro_provedor" };
  if (!sessao.phone_number) return { religar: false, motivo: "sem_numero" };
  if (sessao.status_reason) return { religar: false, motivo: "com_motivo" };
  if (canalDesativado(sessao.metadata)) return { religar: false, motivo: "desativado" };

  const registro = lerRegistro(sessao.metadata);
  const feitas = registro?.tentativas ?? 0;
  if (feitas >= TENTATIVAS_POR_QUEDA) return { religar: false, motivo: "esgotado" };

  const espera = ESPERAS_ANTES_DA_TENTATIVA_MS[Math.min(feitas, ESPERAS_ANTES_DA_TENTATIVA_MS.length - 1)] ?? 0;
  if (registro && input.agora - new Date(registro.ultima_em).getTime() < espera) {
    return { religar: false, motivo: "cedo_demais" };
  }
  return { religar: true, tentativa: feitas + 1 };
}

/** O transporte que o religamento usa — o mesmo do botão Reconectar. */
export interface TransporteDoReligamento {
  stopSession(name: string): Promise<void>;
  startSession(name: string, opcoes?: { guardarHistorico?: boolean }): Promise<{ status: string }>;
}

export interface DependenciasDoReligamento {
  transporte?: TransporteDoReligamento | null;
  agora?: number;
  requestId?: string;
}

/** Lê o metadata atual e grava a mudança por cima dele, sem perder outras chaves. */
async function gravarNoMetadata(
  admin: SupabaseClient,
  sessao: Pick<SessaoParaReligar, "id" | "organization_id">,
  mudar: (atual: Record<string, unknown>) => Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Promise<void> {
  const { data } = await admin
    .from("channel_sessions")
    .select("metadata")
    .eq("id", sessao.id)
    .eq("organization_id", sessao.organization_id)
    .maybeSingle();
  const bruto = (data as { metadata?: unknown } | null)?.metadata;
  const atual = bruto && typeof bruto === "object" ? { ...(bruto as Record<string, unknown>) } : {};
  const { error } = await admin
    .from("channel_sessions")
    .update({ metadata: mudar(atual), ...extra })
    .eq("id", sessao.id)
    .eq("organization_id", sessao.organization_id);
  if (error) throw new Error(`religamento: gravar metadata falhou: ${error.message}`);
}

export type DesfechoDoReligamento =
  | "religada"
  | "religamento_falhou"
  | "religamento_esquecido"
  | "religamento_adiado";

/**
 * Chamado pelo vigia DEPOIS de confirmar a queda e sincronizar o aviso.
 *
 * WORKING apaga a contagem da queda que passou; FAILED pode religar. Devolve um
 * desfecho só quando houve efeito (ou quando a tentativa ficou para depois por
 * uma conexão em andamento), para o resumo da rodada; nos demais casos, null.
 */
export async function cuidarDoReligamento(
  admin: SupabaseClient,
  sessao: SessaoParaReligar,
  statusObservado: string | null,
  deps: DependenciasDoReligamento = {},
): Promise<DesfechoDoReligamento | null> {
  const status = (statusObservado ?? "").toUpperCase();

  if (status === "WORKING") {
    if (!lerRegistro(sessao.metadata)) return null;
    await gravarNoMetadata(admin, sessao, (atual) => {
      delete atual[CHAVE_DO_RELIGAMENTO];
      return atual;
    });
    return "religamento_esquecido";
  }

  const agora = deps.agora ?? Date.now();
  const decisao = decidirReligamento({ statusObservado, sessao, agora });
  if (!decisao.religar) return null;

  // Organização parada não gasta nem fala: não se revive o número dela.
  const { data: org } = await admin
    .from("organizations")
    .select("status")
    .eq("id", sessao.organization_id)
    .maybeSingle();
  if (!ehOperante((org as { status?: string | null } | null)?.status)) return null;

  // Alguém está conectando agora pela tela: a pessoa manda.
  try {
    await assertWahaConnectionIdle(admin, sessao.organization_id, sessao.id);
  } catch {
    return "religamento_adiado";
  }

  const transporte = deps.transporte === undefined ? getWahaClient() : deps.transporte;
  if (!transporte) return null;

  const nome = sessao.waha_session_name as string;
  const ultimaEm = new Date(agora).toISOString();

  // A tentativa é contada ANTES de tocar o transporte: se o processo cair no
  // meio, a próxima rodada não a repete como se fosse a primeira.
  await gravarNoMetadata(admin, sessao, (atual) => ({
    ...atual,
    [CHAVE_DO_RELIGAMENTO]: { tentativas: decisao.tentativa, ultima_em: ultimaEm },
  }));

  const base = {
    action: "channel.reconnected" as const,
    actorUserId: null,
    organizationId: sessao.organization_id,
    resourceType: "channel_session",
    resourceId: sessao.id,
    requestId: deps.requestId,
  };

  try {
    await transporte.stopSession(nome);
    const remote = lerGuardarHistorico(sessao.metadata)
      ? await transporte.startSession(nome, { guardarHistorico: true })
      : await transporte.startSession(nome);
    const proximo = remote.status ?? "STARTING";
    const { error } = await admin
      .from("channel_sessions")
      .update({ status: proximo, last_status_change_at: ultimaEm, consecutive_health_fails: 0 })
      .eq("id", sessao.id)
      .eq("organization_id", sessao.organization_id);
    if (error) throw new Error(`religamento: gravar status falhou: ${error.message}`);

    void audit({
      ...base,
      metadata: {
        origem: "religamento_automatico",
        tentativa: decisao.tentativa,
        de: TENTATIVAS_POR_QUEDA,
        resultado: proximo,
        waha_session_name: nome,
      },
    });
    logger.info("[religamento] conexão religada sozinha", {
      sessionId: sessao.id,
      tentativa: decisao.tentativa,
      status: proximo,
      requestId: deps.requestId,
    });
    return "religada";
  } catch (err) {
    const detalhe = err instanceof Error ? err.message : "erro";
    void audit({
      ...base,
      metadata: {
        origem: "religamento_automatico",
        tentativa: decisao.tentativa,
        de: TENTATIVAS_POR_QUEDA,
        resultado: "falhou",
        detalhe,
        waha_session_name: nome,
      },
    });
    logger.warn("[religamento] tentativa falhou", {
      sessionId: sessao.id,
      tentativa: decisao.tentativa,
      detail: detalhe,
      requestId: deps.requestId,
    });
    return "religamento_falhou";
  }
}
