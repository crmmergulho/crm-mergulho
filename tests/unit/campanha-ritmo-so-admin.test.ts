/**
 * O RITMO DA CAMPANHA SÓ O ADMINISTRADOR MUDA (Mergulho, decidido em 08/12/2026).
 *
 * Mede as ROTAS, não a tela: a tela trava os campos, mas quem garante é o
 * servidor — um pedido montado à mão por uma Atendente não pode acelerar a
 * campanha. As dependências de banco e de canal são dublês; a regra
 * (`lib/campanhas/trava-do-ritmo.ts`), o esquema, a decisão de velocidade e a
 * máquina de estados são os de verdade.
 */
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ConteudoDoCanal from "@/lib/campanhas/conteudo-do-canal";

const ORG = "11111111-1111-4111-8111-111111111111";
const CANAL = "22222222-2222-4222-8222-222222222222";
const CAMPANHA = "33333333-3333-4333-8333-333333333333";

const PADRAO_DA_EMPRESA = {
  teto_diario: 20,
  teto_horario: 2,
  janela_fim_hora: 18,
  atribuicao_horas: 48,
  intervalo_segundos: 1800,
  janela_inicio_hora: 8,
};

const estado = vi.hoisted(() => ({
  role: "agent" as string,
  settings: {} as unknown,
  erroDaEmpresa: false,
  escritas: [] as Array<{
    tabela: string;
    op: "insert" | "update";
    payload: Record<string, unknown>;
  }>,
  auditorias: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({
  audit: (e: Record<string, unknown>) => void estado.auditorias.push(e),
}));
vi.mock("@/lib/campanhas/quem-usa-campanhas", () => ({
  exigirPapelDeCampanhas: async () => ({
    ok: true,
    user: { id: "user-1", idioma: "pt-BR" },
    org: { orgId: ORG, role: estado.role },
  }),
}));
vi.mock("@/lib/campanhas/pool-de-numeros", () => ({
  gravarPool: async () => ({ ok: true }),
  lerPoolExtra: async () => [],
}));
vi.mock("@/lib/campanhas/conteudo-do-canal", async (original) => ({
  ...(await original<typeof ConteudoDoCanal>()),
  lerModoDoCanal: async () => ({ existe: true, modo: "texto", transmissao: false }),
  decidirConteudo: async () => ({
    ok: true,
    modo: "texto",
    colunas: { provider_template_variables: {} },
  }),
  camposDeGravacao: () => ({ message_body: "Oi" }),
}));
vi.mock("@/lib/campanhas/acoes", () => ({
  carregarCampanha: async () => ({
    ok: true,
    campanha: {
      id: CAMPANHA,
      organization_id: ORG,
      status: "running",
      base_legal: "consent",
      lia_ref: null,
      channel_session_id: CANAL,
      message_mode: "text",
      velocidade: "gradual",
      provider_broadcast_id: null,
      split_messages: false,
      intervalo_segundos: 1800,
      janela_inicio_hora: 8,
      janela_fim_hora: 18,
      teto_diario: 20,
      teto_horario: 2,
    },
  }),
}));

function bancoDuble() {
  return {
    from(tabela: string) {
      const q: Record<string, unknown> = {};
      const segue = () => q;
      q.select = segue;
      q.eq = segue;
      q.insert = (payload: Record<string, unknown>) => {
        estado.escritas.push({ tabela, op: "insert", payload });
        return q;
      };
      q.update = (payload: Record<string, unknown>) => {
        estado.escritas.push({ tabela, op: "update", payload });
        return q;
      };
      q.maybeSingle = async () =>
        tabela === "organizations"
          ? estado.erroDaEmpresa
            ? { data: null, error: { message: "falhou" } }
            : { data: { settings: estado.settings }, error: null }
          : { data: { id: CAMPANHA, channel_session_id: CANAL }, error: null };
      q.single = async () => ({ data: { id: CAMPANHA }, error: null });
      return q;
    },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => bancoDuble() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => bancoDuble() }));

const { POST } = await import("@/app/api/v1/campaigns/route");
const { PATCH } = await import("@/app/api/v1/campaigns/[id]/route");

function pedido(corpo: unknown): NextRequest {
  return new Request("http://local/api/v1/campaigns", {
    method: "POST",
    body: JSON.stringify(corpo),
  }) as unknown as NextRequest;
}

const CORPO_DE_CRIACAO = {
  name: "Reativação",
  channel_session_id: CANAL,
  message_body: "Oi",
  base_legal: "consent",
  intervalo_segundos: 60,
  teto_diario: 500,
  teto_horario: 100,
  janela_inicio_hora: 7,
  janela_fim_hora: 22,
};

function inserida() {
  const escrita = estado.escritas.find((e) => e.tabela === "campaigns" && e.op === "insert");
  expect(escrita, "a campanha não foi gravada").toBeDefined();
  return escrita!.payload;
}

function atualizacao() {
  return estado.escritas.find((e) => e.tabela === "campaigns" && e.op === "update")?.payload;
}

beforeEach(() => {
  estado.role = "agent";
  estado.settings = { campanhas: PADRAO_DA_EMPRESA };
  estado.erroDaEmpresa = false;
  estado.escritas = [];
  estado.auditorias = [];
});

describe("criar campanha", () => {
  it("Atendente pede 60 s e 500 por dia: a campanha nasce com o ritmo padrão da empresa", async () => {
    const r = await POST(pedido(CORPO_DE_CRIACAO));
    expect(r.status).toBe(201);
    expect(inserida()).toMatchObject({
      intervalo_segundos: 1800,
      teto_diario: 20,
      teto_horario: 2,
      janela_inicio_hora: 8,
      janela_fim_hora: 18,
      velocidade: "gradual",
    });
    expect(estado.auditorias[0]?.metadata).toMatchObject({ ritmo: "padrao_da_empresa" });
  });

  it("Gerente também fica com o padrão: a regra é de Administrador", async () => {
    estado.role = "manager";
    await POST(pedido(CORPO_DE_CRIACAO));
    expect(inserida()).toMatchObject({ intervalo_segundos: 1800, teto_diario: 20 });
  });

  it("Administrador escolhe o ritmo, como antes", async () => {
    estado.role = "admin";
    const r = await POST(pedido(CORPO_DE_CRIACAO));
    expect(r.status).toBe(201);
    expect(inserida()).toMatchObject({
      intervalo_segundos: 60,
      teto_diario: 500,
      teto_horario: 100,
      janela_inicio_hora: 7,
      janela_fim_hora: 22,
    });
    expect(estado.auditorias[0]?.metadata).not.toHaveProperty("ritmo");
  });

  it("sem conseguir ler o padrão da empresa, não cria (nada de cair no ritmo do número)", async () => {
    estado.erroDaEmpresa = true;
    const r = await POST(pedido(CORPO_DE_CRIACAO));
    expect(r.status).toBe(500);
    expect(estado.escritas.filter((e) => e.tabela === "campaigns")).toHaveLength(0);
  });
});

describe("editar campanha", () => {
  const ctx = () => ({ params: Promise.resolve({ id: CAMPANHA }) });

  it("Atendente troca 1800 s por 60 s numa campanha andando: 403 e nada gravado", async () => {
    const r = await PATCH(pedido({ intervalo_segundos: 60, teto_diario: 20 }), ctx());
    expect(r.status).toBe(403);
    const corpo = (await r.json()) as { error: { code: string; details?: { campos?: string[] } } };
    expect(corpo.error.code).toBe("campanha_ritmo_so_admin");
    expect(corpo.error.details?.campos).toEqual(["intervalo_segundos"]);
    expect(atualizacao()).toBeUndefined();
  });

  it("Atendente pede velocidade rápida: 403", async () => {
    const r = await PATCH(pedido({ velocidade: "rapida" }), ctx());
    expect(r.status).toBe(403);
    expect(atualizacao()).toBeUndefined();
  });

  it("Atendente reenvia o MESMO ritmo e liga os balões: passa", async () => {
    const r = await PATCH(
      pedido({
        intervalo_segundos: 1800,
        teto_diario: 20,
        teto_horario: 2,
        janela_inicio_hora: 8,
        janela_fim_hora: 18,
        split_messages: true,
      }),
      ctx(),
    );
    expect(r.status).toBe(200);
    expect(atualizacao()).toMatchObject({ split_messages: true });
  });

  it("Administrador troca o intervalo: grava", async () => {
    estado.role = "admin";
    const r = await PATCH(pedido({ intervalo_segundos: 60 }), ctx());
    expect(r.status).toBe(200);
    expect(atualizacao()).toMatchObject({ intervalo_segundos: 60 });
  });
});
