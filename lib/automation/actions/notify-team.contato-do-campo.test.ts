import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * MERGULHO (22/12/2026): `notify_team` com `para_contato_do_campo` — o aviso ao
 * professor escolhido no card, pelo número da própria unidade.
 *
 * O que estes casos reprovam: mandar para quem não é o contato com a etiqueta e
 * o nome do campo; mandar quando o nome é ambíguo; usar o número de Avisos em vez
 * do número da unidade; abrir conversa com o aluno; sair fora da janela.
 */
const transporte = vi.hoisted(() => ({
  configurado: vi.fn(async () => true),
  resolveDestino: vi.fn(async (_org: string, _canal: unknown, telefone: string) => telefone),
  envia: vi.fn(async () => ({ externalId: "wamid.TESTE" })),
}));
vi.mock("@/lib/escalacao/aviso-ao-suporte.handler", () => ({
  criarTransporteDoAviso: vi.fn(async () => transporte),
}));
const pacing = vi.hoisted(() => ({
  decide: vi.fn(async () => ({ liberado: true }) as { liberado: boolean; liberaEm?: Date }),
  registraEnvio: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agent-engine/pacing/ledger-supabase", () => ({
  criarPacingDoCanal: vi.fn(async () => pacing),
}));
vi.mock("@/lib/channels/capabilities", () => ({
  capabilitiesOf: vi.fn(() => ({ freeformOutsideWindow: true })),
}));
const janela = vi.hoisted(() => ({ adiar: vi.fn(async () => null as string | null) }));
vi.mock("@/lib/automation/janela-do-canal", () => ({
  adiarAteAJanelaAbrir: (...args: unknown[]) => janela.adiar(...(args as [])),
}));
const sendMessageHandler = vi.hoisted(() => vi.fn(async () => ({ id: "msg-1", status: "sent" })));
vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler }));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/notify-team";
import { actionSchema } from "@/lib/schemas/webhooks";
import type { ActionCtx } from "@/lib/automation/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL_DA_UNIDADE = "55555555-5555-4555-8555-555555555555";

type Linha = Record<string, unknown>;

/** PostgREST em memória com os filtros que a ação usa (eq, is, contains). */
function adminFake(tabelas: Record<string, Linha[]>): ActionCtx["admin"] {
  function builder(nome: string) {
    const filtros: Array<(l: Linha) => boolean> = [];
    const linhas = () => (tabelas[nome] ?? []).filter((l) => filtros.every((f) => f(l)));
    const consulta = {
      select: () => consulta,
      eq: (col: string, val: unknown) => (filtros.push((l) => l[col] === val), consulta),
      is: (col: string, val: unknown) => (filtros.push((l) => (l[col] ?? null) === val), consulta),
      contains: (col: string, val: unknown[]) => (
        filtros.push(
          (l) => Array.isArray(l[col]) && val.every((v) => (l[col] as unknown[]).includes(v)),
        ),
        consulta
      ),
      order: () => consulta,
      limit: () => consulta,
      maybeSingle: async () => ({ data: linhas()[0] ?? null, error: null }),
      then: (resolve: (r: { data: Linha[]; error: null }) => unknown) =>
        resolve({ data: linhas(), error: null }),
    };
    return consulta;
  }
  return { from: (nome: string) => builder(nome) } as unknown as ActionCtx["admin"];
}

const professor = (id: string, name: string, extra: Linha = {}): Linha => ({
  id,
  organization_id: ORG,
  name,
  display_name: null,
  phone_number: `+55349999900${id.slice(-2)}`,
  is_blocked: false,
  is_merged_into: null,
  is_anonymized: false,
  tags: ["professor"],
  ...extra,
});

function tabelas(
  contatos: Linha[] = [professor("prof-01", "Prof. Júlia"), professor("prof-02", "Prof. Ana")],
) {
  return {
    contacts: contatos,
    channel_sessions: [
      {
        id: CANAL_DA_UNIDADE,
        organization_id: ORG,
        status: "WORKING",
        archived_at: null,
        provider: "waha",
        metadata: {},
      },
    ],
    // O número de Avisos existe, e NÃO pode ser usado neste modo.
    config_aviso_de_caso: [
      {
        organization_id: ORG,
        channel_session_id: "outro",
        telefone_destino: "+5511999990000",
        ligado: true,
      },
    ],
  };
}

const CONFIG = {
  canal: "whatsapp",
  para_contato_do_campo: {
    campo: "professor",
    etiqueta: "professor",
    channel_session_id: CANAL_DA_UNIDADE,
    template:
      'Aula experimental de {{contact.custom_fields.filho_1_nome|"um aluno"}}, {{lead.custom_fields.horario_da_aula}}.',
  },
};

function ctx(admin: ActionCtx["admin"], professorDoCard: unknown = "Prof. Julia"): ActionCtx {
  return {
    admin,
    organizationId: ORG,
    ruleId: "rule-1",
    ruleName: "Avisa o professor da aula experimental",
    event: {} as ActionCtx["event"],
    context: {
      lead: { id: "lead-1", custom_fields: { professor: professorDoCard, horario_da_aula: "9h" } },
      contact: {
        id: "aluno-1",
        name: "Responsável",
        phone_number: "+5534988887777",
        custom_fields: { filho_1_nome: "Criança" },
      },
    },
    requestId: "req-1",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  transporte.configurado.mockResolvedValue(true);
  transporte.resolveDestino.mockImplementation(async (_o, _c, telefone) => telefone);
  pacing.decide.mockResolvedValue({ liberado: true });
  janela.adiar.mockResolvedValue(null);
});

describe("notify_team › para_contato_do_campo (MERGULHO)", () => {
  it("o schema aceita o modo, e recusa chave torta ou campo a mais", () => {
    expect(actionSchema.safeParse({ type: "notify_team", config: CONFIG }).success).toBe(true);
    const torto = {
      ...CONFIG,
      para_contato_do_campo: { ...CONFIG.para_contato_do_campo, campo: "Professor X" },
    };
    expect(actionSchema.safeParse({ type: "notify_team", config: torto }).success).toBe(false);
    const aMais = {
      ...CONFIG,
      para_contato_do_campo: { ...CONFIG.para_contato_do_campo, telefone: "+5511" },
    };
    expect(actionSchema.safeParse({ type: "notify_team", config: aMais }).success).toBe(false);
  });

  it("manda ao professor do card, pelo número da unidade, com o texto do aluno", async () => {
    const r = await getAction("notify_team")!.execute(ctx(adminFake(tabelas())), CONFIG);
    expect(r).toMatchObject({
      status: "success",
      detail: { destino: "contato_do_campo", contato_id: "prof-01" },
    });
    expect(transporte.envia).toHaveBeenCalledTimes(1);
    const [org, canal, destino, texto] = transporte.envia.mock.calls[0] as unknown as [
      string,
      { id: string },
      string,
      string,
    ];
    expect(org).toBe(ORG);
    expect(canal.id).toBe(CANAL_DA_UNIDADE);
    expect(destino).toBe("+5534999990001");
    expect(texto).toBe("Aula experimental de Criança, 9h.");
    expect(texto).not.toContain("+5534988887777");
    expect(pacing.registraEnvio).toHaveBeenCalledWith(ORG, CANAL_DA_UNIDADE, expect.any(Date));
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("campo vazio, nome sem contato ou nome repetido: nada sai, com o motivo", async () => {
    const acao = getAction("notify_team")!;
    expect(await acao.execute(ctx(adminFake(tabelas()), ""), CONFIG)).toMatchObject({
      status: "skipped",
      detail: { reason: "campo_vazio" },
    });
    expect(await acao.execute(ctx(adminFake(tabelas()), "Prof. Zé"), CONFIG)).toMatchObject({
      status: "skipped",
      detail: { reason: "contato_do_campo_nao_encontrado" },
    });
    const repetido = tabelas([
      professor("prof-01", "Prof. Ana"),
      professor("prof-02", "Prof. Ana"),
    ]);
    expect(await acao.execute(ctx(adminFake(repetido), "Prof. Ana"), CONFIG)).toMatchObject({
      status: "skipped",
      detail: { reason: "contato_do_campo_ambiguo" },
    });
    expect(transporte.envia).not.toHaveBeenCalled();
  });

  it("contato com o nome mas sem a etiqueta, mesclado ou bloqueado não recebe", async () => {
    const acao = getAction("notify_team")!;
    const semEtiqueta = tabelas([professor("prof-01", "Prof. Júlia", { tags: ["equipe"] })]);
    expect(await acao.execute(ctx(adminFake(semEtiqueta)), CONFIG)).toMatchObject({
      detail: { reason: "contato_do_campo_nao_encontrado" },
    });
    const mesclado = tabelas([professor("prof-01", "Prof. Júlia", { is_merged_into: "prof-09" })]);
    expect(await acao.execute(ctx(adminFake(mesclado)), CONFIG)).toMatchObject({
      detail: { reason: "contato_do_campo_nao_encontrado" },
    });
    const bloqueado = tabelas([professor("prof-01", "Prof. Júlia", { is_blocked: true })]);
    expect(await acao.execute(ctx(adminFake(bloqueado)), CONFIG)).toMatchObject({
      detail: { reason: "contato_bloqueado" },
    });
    expect(transporte.envia).not.toHaveBeenCalled();
  });

  it("número da unidade fora do ar: nada sai", async () => {
    const t = tabelas();
    t.channel_sessions[0]!.status = "STOPPED";
    const r = await getAction("notify_team")!.execute(ctx(adminFake(t)), CONFIG);
    expect(r.status).toBe("skipped");
    expect(transporte.envia).not.toHaveBeenCalled();
  });

  it("a espera: fora da janela do número da unidade, adia; dentro, respeita o espaçamento", async () => {
    const acao = getAction("notify_team")!;
    janela.adiar.mockResolvedValueOnce("2026-12-23T10:00:00.000Z");
    expect(await acao.postponeUntil!(ctx(adminFake(tabelas())), CONFIG)).toBe(
      "2026-12-23T10:00:00.000Z",
    );
    expect(janela.adiar).toHaveBeenCalledWith(expect.anything(), ORG, CANAL_DA_UNIDADE);

    pacing.decide.mockResolvedValueOnce({
      liberado: false,
      liberaEm: new Date("2026-12-22T12:00:05.000Z"),
    });
    expect(await acao.postponeUntil!(ctx(adminFake(tabelas())), CONFIG)).toBe(
      "2026-12-22T12:00:05.000Z",
    );

    expect(await acao.postponeUntil!(ctx(adminFake(tabelas())), CONFIG)).toBeNull();
  });
});
