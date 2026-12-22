/**
 * A FICHA do contato que veio do CRM de outra empresa do grupo (personalização da Mergulho,
 * 22/12/2026).
 *
 * ═══ Para que serve ═══
 *
 * A SDR preenche a ficha do responsável em "Editar contato" (os dados dos
 * filhos, a data de nascimento, o endereço, o nome digitado) e manda o card
 * para a unidade. Até aqui só iam nome, telefone, e-mail e etiquetas: a
 * consultora recebia o card e tinha de perguntar de novo o nome da criança.
 *
 * A regra de envio da SDR liga `incluir_ficha_do_contato` (ver
 * `lib/automation/actions/call-webhook.ts`), e este módulo é o lado de quem
 * recebe: lê o envelope (`fichaDoEnvio`, puro) e completa o contato do destino
 * (`completarFichaDoContato`).
 *
 * ═══ A régua: só o que FALTA ═══
 *
 * É a mesma da captação (`completarDoEnvio` na rota de entrada, #3719): um
 * valor que a unidade já tem nunca é trocado pelo que veio da SDR, e nada é
 * apagado. A consultora que corrigiu a data de nascimento na unidade não perde
 * a correção quando a SDR reenvia o card.
 *
 * Campo do contato só entra se o funil padrão do DESTINO o declara com escopo
 * "contato": chave que a unidade não conhece não vira lixo invisível na ficha.
 * Contato pessoal ou anonimizado (LGPD) não é tocado.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { camposDoFunil, escopoDoCampo } from "@/lib/leads/campos-do-funil";
import { logger } from "@/lib/logger";

/** As colunas de endereço da ficha, as mesmas do "Editar contato". */
export const COLUNAS_DE_ENDERECO = [
  "zip_code",
  "street",
  "number",
  "complement",
  "district",
  "city",
  "state",
] as const;

type ColunaDeEndereco = (typeof COLUNAS_DE_ENDERECO)[number];
type ValorDeCampo = string | number | boolean;

/** O que o envelope trouxe da ficha, já limpo. Tudo vazio sem o opt-in. */
export interface FichaDoEnvio {
  /** O nome DIGITADO na origem (`contacts.name`), nunca o do WhatsApp. */
  nome: string | null;
  /** `AAAA-MM-DD`, ou null. */
  nascimento: string | null;
  endereco: Partial<Record<ColunaDeEndereco, string>>;
  campos: Record<string, ValorDeCampo>;
}

/** A ficha do contato como está no destino, só com o que a régua lê. */
export interface FichaAtual {
  name: string | null;
  birthdate: string | null;
  custom_fields: Record<string, unknown> | null;
  [coluna: string]: unknown;
}

const TETO_DE_CAMPOS = 50;
const TETO_DO_TEXTO = 2000;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function texto(v: unknown, teto = 200): string | null {
  return typeof v === "string" && v.trim() && v.trim().length <= teto ? v.trim() : null;
}

function dataValida(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

function vazio(v: unknown): boolean {
  return v === null || v === undefined || (typeof v === "string" && v.trim() === "");
}

/** Puro, sem I/O: lê a ficha do `data.contact` do envelope. */
export function fichaDoEnvio(contato: unknown): FichaDoEnvio {
  const c = isRecord(contato) ? contato : {};
  const endereco: Partial<Record<ColunaDeEndereco, string>> = {};
  for (const coluna of COLUNAS_DE_ENDERECO) {
    const valor = texto(c[coluna]);
    if (valor) endereco[coluna] = valor;
  }
  const campos: Record<string, ValorDeCampo> = {};
  if (isRecord(c.custom_fields)) {
    for (const [chave, valor] of Object.entries(c.custom_fields)) {
      if (Object.keys(campos).length >= TETO_DE_CAMPOS) break;
      if (!/^[a-z0-9_]{1,64}$/.test(chave)) continue;
      if (typeof valor === "string") {
        const limpo = texto(valor, TETO_DO_TEXTO);
        if (limpo) campos[chave] = limpo;
      } else if (typeof valor === "number" && Number.isFinite(valor)) {
        campos[chave] = valor;
      } else if (typeof valor === "boolean") {
        campos[chave] = valor;
      }
    }
  }
  return { nome: texto(c.name), nascimento: dataValida(c.birthdate), endereco, campos };
}

/**
 * Puro: o que gravar no contato do destino, ou `null` se nada falta.
 *
 * `chavesDoContato` são as chaves que o funil padrão do destino declara com
 * escopo "contato". Só elas entram, e só se o destino ainda não tem valor.
 */
export function patchDaFicha(
  atual: FichaAtual,
  ficha: FichaDoEnvio,
  chavesDoContato: ReadonlySet<string>,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  if (ficha.nome && vazio(atual.name)) patch.name = ficha.nome;
  if (ficha.nascimento && vazio(atual.birthdate)) patch.birthdate = ficha.nascimento;
  for (const coluna of COLUNAS_DE_ENDERECO) {
    const valor = ficha.endereco[coluna];
    if (valor && vazio(atual[coluna])) patch[coluna] = valor;
  }
  const existentes = isRecord(atual.custom_fields) ? atual.custom_fields : {};
  const novos: Record<string, ValorDeCampo> = {};
  for (const [chave, valor] of Object.entries(ficha.campos)) {
    if (chavesDoContato.has(chave) && vazio(existentes[chave])) novos[chave] = valor;
  }
  if (Object.keys(novos).length > 0) patch.custom_fields = { ...existentes, ...novos };
  return Object.keys(patch).length > 0 ? patch : null;
}

function fichaVazia(ficha: FichaDoEnvio): boolean {
  return (
    !ficha.nome &&
    !ficha.nascimento &&
    Object.keys(ficha.endereco).length === 0 &&
    Object.keys(ficha.campos).length === 0
  );
}

/**
 * Completa o contato do destino com a ficha do envio. Nunca lança: o card e o
 * contato já estão resolvidos, e perder a ficha não pode derrubar a captação.
 */
export async function completarFichaDoContato(
  admin: SupabaseClient,
  args: { organizationId: string; contactId: string; ficha: FichaDoEnvio; requestId: string },
): Promise<void> {
  const { organizationId, contactId, ficha, requestId } = args;
  if (fichaVazia(ficha)) return;
  try {
    const { data: contato, error: erroDoContato } = await admin
      .from("contacts")
      .select(
        `name, birthdate, custom_fields, is_personal, is_anonymized, ${COLUNAS_DE_ENDERECO.join(", ")}`,
      )
      .eq("id", contactId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (erroDoContato || !contato) return;
    const linha = contato as unknown as FichaAtual & {
      is_personal: boolean;
      is_anonymized: boolean;
    };
    if (linha.is_personal || linha.is_anonymized) return;

    let chavesDoContato = new Set<string>();
    if (Object.keys(ficha.campos).length > 0) {
      const { data: funil } = await admin
        .from("crm_pipelines")
        .select("settings")
        .eq("organization_id", organizationId)
        .eq("is_archived", false)
        .order("is_default", { ascending: false })
        .limit(1)
        .maybeSingle();
      const settings =
        (funil as { settings?: Record<string, unknown> | null } | null)?.settings ?? null;
      chavesDoContato = new Set(
        camposDoFunil(settings)
          .filter((campo) => escopoDoCampo(campo) === "contato")
          .map((campo) => campo.key),
      );
    }

    const patch = patchDaFicha(linha, ficha, chavesDoContato);
    if (!patch) return;
    const { error: erroDaGravacao } = await admin
      .from("contacts")
      .update(patch)
      .eq("id", contactId)
      .eq("organization_id", organizationId)
      .eq("is_personal", false)
      .eq("is_anonymized", false);
    if (erroDaGravacao) {
      logger.warn("[webhooks.inbound] ficha do contato do envio entre CRMs não gravada", {
        organizationId,
        contactId,
        requestId,
        error: erroDaGravacao.message,
      });
      return;
    }
    logger.info("[webhooks.inbound] ficha do contato do envio entre CRMs completada", {
      organizationId,
      contactId,
      requestId,
      colunas: Object.keys(patch),
    });
  } catch (err) {
    logger.warn("[webhooks.inbound] ficha do contato do envio entre CRMs falhou", {
      organizationId,
      contactId,
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
