import { beforeEach, describe, expect, it, vi } from "vitest";

const moveLeadHandler = vi.fn();
vi.mock("@/app/api/v1/leads/_handler", () => ({
  moveLeadHandler: (...args: unknown[]) => moveLeadHandler(...args),
}));

import { aplicarRetornoDoCard } from "./retorno-do-card";

const ORG = "11111111-1111-4111-8111-111111111111";
const FONTE = "22222222-2222-4222-8222-222222222222";
const CARD = "33333333-3333-4333-8333-333333333333";
const FUNIL = "44444444-4444-4444-8444-444444444444";
const GANHO = "55555555-5555-4555-8555-555555555555";

type Linha = Record<string, unknown> | null;

/** Um client falso: guarda os filtros de cada consulta e devolve a linha da tabela. */
function adminFalso(linhas: Record<string, Linha>) {
  const filtros: Array<{ tabela: string; coluna: string; valor: unknown }> = [];
  const admin = {
    from(tabela: string) {
      const consulta = {
        select: () => consulta,
        eq: (coluna: string, valor: unknown) => {
          filtros.push({ tabela, coluna, valor });
          return consulta;
        },
        order: () => consulta,
        limit: () => consulta,
        maybeSingle: async () => ({ data: linhas[tabela] ?? null, error: null }),
      };
      return consulta;
    },
  };
  return { admin: admin as never, filtros };
}

const args = (evento = "lead.won") => ({
  organizationId: ORG,
  webhookSourceId: FONTE,
  requestId: "req-1",
  volta: { leadId: CARD, evento },
});

describe("aplicarRetornoDoCard", () => {
  beforeEach(() => moveLeadHandler.mockReset());

  it("matrícula fechada na unidade: o card de origem vai para a etapa de ganho do próprio funil", async () => {
    const { admin, filtros } = adminFalso({
      crm_leads: { id: CARD, pipeline_id: FUNIL, status: "open" },
      crm_stages: { id: GANHO },
    });
    await expect(aplicarRetornoDoCard(admin, args())).resolves.toBe("ganho");
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
    const [, ctx, leadId, input] = moveLeadHandler.mock.calls[0]!;
    expect(leadId).toBe(CARD);
    expect(input).toEqual({ to_stage_id: GANHO });
    expect(ctx).toMatchObject({
      organization_id: ORG,
      actor: { type: "webhook_source", id: FONTE },
    });
    // A organização vem da FONTE, nunca do corpo, nas duas leituras.
    expect(filtros).toContainEqual({ tabela: "crm_leads", coluna: "organization_id", valor: ORG });
    expect(filtros).toContainEqual({ tabela: "crm_stages", coluna: "organization_id", valor: ORG });
    expect(filtros).toContainEqual({ tabela: "crm_stages", coluna: "pipeline_id", valor: FUNIL });
    expect(filtros).toContainEqual({ tabela: "crm_stages", coluna: "is_won", valor: true });
  });

  it("card que não é desta organização: nada é criado nem movido", async () => {
    const { admin } = adminFalso({ crm_leads: null });
    await expect(aplicarRetornoDoCard(admin, args())).resolves.toBe(
      "card_de_origem_nao_encontrado",
    );
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });

  it("card já ganho fica como está", async () => {
    const { admin } = adminFalso({ crm_leads: { id: CARD, pipeline_id: FUNIL, status: "won" } });
    await expect(aplicarRetornoDoCard(admin, args())).resolves.toBe("ja_estava_ganho");
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });

  it("gatilho sem volta (só a matrícula volta)", async () => {
    const { admin } = adminFalso({ crm_leads: { id: CARD, pipeline_id: FUNIL, status: "open" } });
    await expect(aplicarRetornoDoCard(admin, args("lead.lost"))).resolves.toBe("evento_sem_volta");
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });

  it("funil sem etapa de ganho", async () => {
    const { admin } = adminFalso({
      crm_leads: { id: CARD, pipeline_id: FUNIL, status: "open" },
      crm_stages: null,
    });
    await expect(aplicarRetornoDoCard(admin, args())).resolves.toBe("funil_sem_etapa_de_ganho");
  });

  it("movimento recusado (card perdido que o funil não reabre) não lança: vira nao_aplicado", async () => {
    moveLeadHandler.mockRejectedValueOnce(new Error("reabertura recusada"));
    const { admin } = adminFalso({
      crm_leads: { id: CARD, pipeline_id: FUNIL, status: "lost" },
      crm_stages: { id: GANHO },
    });
    await expect(aplicarRetornoDoCard(admin, args())).resolves.toBe("nao_aplicado");
  });
});
