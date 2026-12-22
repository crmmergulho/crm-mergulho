/**
 * "Avisar a equipe" para UMA pessoa da equipe escolhida no card (personalização
 * da Mergulho, 22/12/2026): o professor da aula experimental.
 *
 * ═══ Por que não é o número de Avisos ═══
 *
 * O `notify_team` de sempre manda o resumo ao número que o ADMIN cadastrou em
 * Avisos, e não deixa colar destino na regra (a porta de spam da #1347). Aqui o
 * destino também não é colado: é o contato DESTA organização, com a etiqueta
 * pedida (`professor`), cujo nome é o valor que a SDR ou a consultora escolheu
 * no campo do card. Sem contato com esse nome e essa etiqueta, nada sai.
 *
 * ═══ O que sai e por onde ═══
 *
 * - pelo número da própria unidade (`channel_session_id` da regra), com o
 *   espaçamento e a janela de envio do número;
 * - o TEXTO da regra, com as variáveis do contato e do card do ALUNO
 *   (`{{contact.custom_fields.filho_1_nome}}`, `{{lead.custom_fields.data_da_aula|data}}`).
 *   O telefone do aluno não vai, porque o texto não o pede (decisão da Suelen,
 *   30/11/2026: só a mensagem de texto, sem o cartão de contato).
 *
 * Este módulo é PURO: lê a configuração e escolhe o contato. O envio mora em
 * `notify-team.ts`, junto das checagens de canal que ele já tem.
 */

/** O que a regra guarda em `config.para_contato_do_campo`. */
export interface ParaContatoDoCampo {
  /** A CHAVE do campo do card com o nome da pessoa (`professor`). */
  campo: string;
  /** A etiqueta que o contato precisa ter para receber (`professor`). */
  etiqueta: string;
  /** O número que envia: o da própria empresa. */
  channel_session_id: string;
  /** O texto, com as variáveis do aluno. */
  template: string;
}

/** Um contato candidato, como a consulta devolve. */
export interface CandidatoDoCampo {
  id: string;
  name: string | null;
  display_name: string | null;
  phone_number: string | null;
  is_blocked: boolean | null;
}

export type EscolhaDoContato =
  | { ok: true; contato: CandidatoDoCampo }
  | {
      ok: false;
      motivo: "campo_vazio" | "contato_do_campo_nao_encontrado" | "contato_do_campo_ambiguo";
    };

const CHAVE = /^[a-z0-9_]{1,64}$/;

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** A configuração do modo, ou `null` quando a regra é o aviso de sempre. */
export function lerParaContatoDoCampo(config: Record<string, unknown>): ParaContatoDoCampo | null {
  const bruto = config.para_contato_do_campo;
  if (typeof bruto !== "object" || bruto === null || Array.isArray(bruto)) return null;
  const c = bruto as Record<string, unknown>;
  const campo = texto(c.campo);
  const etiqueta = texto(c.etiqueta);
  const sessao = texto(c.channel_session_id);
  const template = texto(c.template);
  if (!campo || !CHAVE.test(campo) || !etiqueta || !sessao || !template) return null;
  return { campo, etiqueta: etiqueta.toLowerCase(), channel_session_id: sessao, template };
}

/** O valor do campo no card do evento, como texto (lista grava o rótulo). */
export function valorDoCampoDoCard(lead: unknown, campo: string): string | null {
  if (typeof lead !== "object" || lead === null) return null;
  const campos = (lead as { custom_fields?: unknown }).custom_fields;
  if (typeof campos !== "object" || campos === null || Array.isArray(campos)) return null;
  return texto((campos as Record<string, unknown>)[campo]);
}

/** Sem acento, sem caixa, espaços únicos: "Prof.  Júlia" casa com "prof. julia". */
export function nomeComparavel(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * O contato que o valor do campo nomeia. Casa pelo nome OU pelo nome de
 * exibição. Dois contatos com o mesmo nome não recebem nada: mandar para o
 * errado é pior que não mandar, e o motivo aparece na Atividade da regra.
 */
export function escolherContatoDoCampo(
  valor: string | null,
  candidatos: readonly CandidatoDoCampo[],
): EscolhaDoContato {
  if (!valor) return { ok: false, motivo: "campo_vazio" };
  const alvo = nomeComparavel(valor);
  const achados = candidatos.filter((c) =>
    [c.name, c.display_name].some((n) => typeof n === "string" && nomeComparavel(n) === alvo),
  );
  if (achados.length === 0) return { ok: false, motivo: "contato_do_campo_nao_encontrado" };
  if (achados.length > 1) return { ok: false, motivo: "contato_do_campo_ambiguo" };
  return { ok: true, contato: achados[0]! };
}
