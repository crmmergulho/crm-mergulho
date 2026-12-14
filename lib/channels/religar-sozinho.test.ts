import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditMock = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditMock(...args) }));

import {
  CHAVE_DO_RELIGAMENTO,
  TENTATIVAS_POR_QUEDA,
  cuidarDoReligamento,
  decidirReligamento,
  lerRegistro,
  type SessaoParaReligar,
  type TransporteDoReligamento,
} from "./religar-sozinho";

const MIN = 60_000;
const AGORA = Date.parse("2026-12-14T04:40:00.000Z");

function sessao(extra: Partial<SessaoParaReligar> = {}): SessaoParaReligar {
  return {
    id: "sess-1",
    organization_id: "org-1",
    provider: "waha",
    waha_session_name: "org_1_sessao",
    phone_number: "553400000000",
    status_reason: null,
    metadata: {},
    ...extra,
  };
}

function registro(tentativas: number, minutosAtras: number) {
  return { [CHAVE_DO_RELIGAMENTO]: { tentativas, ultima_em: new Date(AGORA - minutosAtras * MIN).toISOString() } };
}

describe("decidirReligamento", () => {
  const decidir = (status: string | null, extra: Partial<SessaoParaReligar> = {}, agora = AGORA) =>
    decidirReligamento({ statusObservado: status, sessao: sessao(extra), agora });

  it("religa a primeira vez assim que a queda em FAILED chega confirmada", () => {
    expect(decidir("FAILED")).toEqual({ religar: true, tentativa: 1 });
  });

  it("não toca conexão de pé, nem a que pede QR, nem a parada (essa é do watchdog do worker)", () => {
    expect(decidir("WORKING")).toEqual({ religar: false, motivo: "nao_falhou" });
    expect(decidir("SCAN_QR_CODE")).toEqual({ religar: false, motivo: "nao_falhou" });
    expect(decidir("STOPPED")).toEqual({ religar: false, motivo: "nao_falhou" });
    expect(decidir(null)).toEqual({ religar: false, motivo: "nao_falhou" });
  });

  it("só canal por QR com sessão no transporte", () => {
    expect(decidir("FAILED", { provider: "meta", waha_session_name: null })).toEqual({ religar: false, motivo: "outro_provedor" });
    expect(decidir("FAILED", { waha_session_name: null })).toEqual({ religar: false, motivo: "outro_provedor" });
  });

  it("número nunca pareado não é religado: precisa de QR", () => {
    expect(decidir("FAILED", { phone_number: null })).toEqual({ religar: false, motivo: "sem_numero" });
  });

  it("causa conhecida gravada (bloqueio, defeito, reparo pedido) fica para uma pessoa", () => {
    expect(decidir("FAILED", { status_reason: "connection_repair_required" })).toEqual({ religar: false, motivo: "com_motivo" });
  });

  it("canal desativado não volta sozinho", () => {
    expect(decidir("FAILED", { metadata: { disabled: true } })).toEqual({ religar: false, motivo: "desativado" });
  });

  it("espera 15 min antes da 2ª tentativa e 1 h antes da 3ª", () => {
    expect(decidir("FAILED", { metadata: registro(1, 10) })).toEqual({ religar: false, motivo: "cedo_demais" });
    expect(decidir("FAILED", { metadata: registro(1, 15) })).toEqual({ religar: true, tentativa: 2 });
    expect(decidir("FAILED", { metadata: registro(2, 59) })).toEqual({ religar: false, motivo: "cedo_demais" });
    expect(decidir("FAILED", { metadata: registro(2, 60) })).toEqual({ religar: true, tentativa: 3 });
  });

  it("para depois do teto da queda, por mais tempo que passe", () => {
    expect(TENTATIVAS_POR_QUEDA).toBe(3);
    expect(decidir("FAILED", { metadata: registro(3, 24 * 60) })).toEqual({ religar: false, motivo: "esgotado" });
  });
});

describe("lerRegistro", () => {
  it("ignora registro ilegível em vez de quebrar a rodada", () => {
    expect(lerRegistro(null)).toBeNull();
    expect(lerRegistro({ [CHAVE_DO_RELIGAMENTO]: "x" })).toBeNull();
    expect(lerRegistro({ [CHAVE_DO_RELIGAMENTO]: { tentativas: "1", ultima_em: "2026-12-14" } })).toBeNull();
    expect(lerRegistro({ [CHAVE_DO_RELIGAMENTO]: { tentativas: 1, ultima_em: "não é data" } })).toBeNull();
    expect(lerRegistro(registro(2, 5))).toEqual({ tentativas: 2, ultima_em: new Date(AGORA - 5 * MIN).toISOString() });
  });
});

interface Estado {
  metadata: Record<string, unknown>;
  orgStatus: string;
  conexaoEmAndamento: boolean;
  status: string;
}

/** O mínimo do PostgREST que o religamento usa, guardando o que foi escrito. */
function bancoFalso(inicial: Partial<Estado> = {}) {
  const estado: Estado = { metadata: {}, orgStatus: "active", conexaoEmAndamento: false, status: "FAILED", ...inicial };
  const escritas: Array<Record<string, unknown>> = [];
  const from = (tabela: string) => {
    const q: Record<string, unknown> = {};
    const encadeia = () => q;
    Object.assign(q, {
      select: encadeia,
      eq: encadeia,
      in: encadeia,
      order: encadeia,
      limit: encadeia,
      update(patch: Record<string, unknown>) {
        escritas.push(patch);
        if (tabela === "channel_sessions") {
          if (patch.metadata) estado.metadata = patch.metadata as Record<string, unknown>;
          if (typeof patch.status === "string") estado.status = patch.status;
        }
        return q;
      },
      maybeSingle: async () => {
        if (tabela === "organizations") return { data: { status: estado.orgStatus }, error: null };
        if (tabela === "channel_sessions") return { data: { metadata: estado.metadata }, error: null };
        if (tabela === "channel_connection_requests") {
          return {
            data: estado.conexaoEmAndamento ? { id: "req", lease_until: new Date(Date.now() + 5 * MIN).toISOString() } : null,
            error: null,
          };
        }
        return { data: null, error: null };
      },
      then(resolve: (v: { error: null }) => void) {
        resolve({ error: null });
      },
    });
    return q;
  };
  return { admin: { from } as unknown as SupabaseClient, estado, escritas };
}

function transporteFalso(opcoes: { startFalha?: boolean } = {}) {
  const chamadas: string[] = [];
  const transporte: TransporteDoReligamento = {
    async stopSession(nome) {
      chamadas.push(`stop:${nome}`);
    },
    async startSession(nome) {
      chamadas.push(`start:${nome}`);
      if (opcoes.startFalha) throw new Error("start recusado");
      return { status: "STARTING" };
    },
  };
  return { transporte, chamadas };
}

describe("cuidarDoReligamento", () => {
  beforeEach(() => auditMock.mockReset());

  it("FAILED: faz o gesto do botão (stop e start, sem logout), conta a tentativa e audita", async () => {
    const { admin, estado } = bancoFalso({ metadata: { outra_chave: "fica" } });
    const { transporte, chamadas } = transporteFalso();
    const desfecho = await cuidarDoReligamento(admin, sessao({ metadata: estado.metadata }), "FAILED", { transporte, agora: AGORA });

    expect(desfecho).toBe("religada");
    expect(chamadas).toEqual(["stop:org_1_sessao", "start:org_1_sessao"]);
    expect(estado.status).toBe("STARTING");
    expect(estado.metadata).toEqual({
      outra_chave: "fica",
      [CHAVE_DO_RELIGAMENTO]: { tentativas: 1, ultima_em: new Date(AGORA).toISOString() },
    });
    expect(auditMock).toHaveBeenCalledTimes(1);
    expect(auditMock.mock.calls[0]?.[0]).toMatchObject({
      action: "channel.reconnected",
      actorUserId: null,
      organizationId: "org-1",
      resourceId: "sess-1",
      metadata: { origem: "religamento_automatico", tentativa: 1, resultado: "STARTING" },
    });
  });

  it("start que falha ainda conta a tentativa e deixa rastro na auditoria", async () => {
    const { admin, estado } = bancoFalso();
    const { transporte } = transporteFalso({ startFalha: true });
    const desfecho = await cuidarDoReligamento(admin, sessao(), "FAILED", { transporte, agora: AGORA });

    expect(desfecho).toBe("religamento_falhou");
    expect(lerRegistro(estado.metadata)?.tentativas).toBe(1);
    expect(estado.status).toBe("FAILED");
    expect(auditMock.mock.calls[0]?.[0]).toMatchObject({ metadata: { origem: "religamento_automatico", resultado: "falhou" } });
  });

  it("organização parada não tem o número revivido", async () => {
    const { admin, escritas } = bancoFalso({ orgStatus: "suspended" });
    const { transporte, chamadas } = transporteFalso();
    expect(await cuidarDoReligamento(admin, sessao(), "FAILED", { transporte, agora: AGORA })).toBeNull();
    expect(chamadas).toEqual([]);
    expect(escritas).toEqual([]);
  });

  it("alguém conectando pela tela agora: adia e não mexe", async () => {
    const { admin, escritas } = bancoFalso({ conexaoEmAndamento: true });
    const { transporte, chamadas } = transporteFalso();
    expect(await cuidarDoReligamento(admin, sessao(), "FAILED", { transporte, agora: AGORA })).toBe("religamento_adiado");
    expect(chamadas).toEqual([]);
    expect(escritas).toEqual([]);
  });

  it("WORKING apaga a contagem da queda que passou e preserva o resto do metadata", async () => {
    const { admin, estado } = bancoFalso({ metadata: { ...registro(2, 30), guardar: true } });
    const desfecho = await cuidarDoReligamento(admin, sessao({ metadata: estado.metadata }), "WORKING");
    expect(desfecho).toBe("religamento_esquecido");
    expect(estado.metadata).toEqual({ guardar: true });
  });

  it("WORKING sem contagem não escreve nada", async () => {
    const { admin, escritas } = bancoFalso();
    expect(await cuidarDoReligamento(admin, sessao(), "WORKING")).toBeNull();
    expect(escritas).toEqual([]);
  });

  it("uma queda que não volta: três tentativas espaçadas e depois para", async () => {
    const { admin, estado } = bancoFalso();
    const { transporte, chamadas } = transporteFalso({ startFalha: true });
    // O vigia roda de 5 em 5 minutos; simula 3 horas de FAILED.
    const desfechos: string[] = [];
    for (let minuto = 0; minuto <= 180; minuto += 5) {
      const d = await cuidarDoReligamento(admin, sessao({ metadata: estado.metadata }), "FAILED", {
        transporte,
        agora: AGORA + minuto * MIN,
      });
      if (d) desfechos.push(`${minuto}:${d}`);
    }
    expect(desfechos).toEqual(["0:religamento_falhou", "15:religamento_falhou", "75:religamento_falhou"]);
    expect(chamadas.filter((c) => c.startsWith("start:"))).toHaveLength(TENTATIVAS_POR_QUEDA);
  });
});
