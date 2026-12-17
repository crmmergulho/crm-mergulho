// @vitest-environment node
/**
 * O conector do claude.ai não ligava no `/api/mcp` (17/12/2026), e o servidor
 * tinha duas respostas fora do que a especificação do MCP espera:
 *
 *  1. o GET (canal de avisos) só mandava os cabeçalhos aos 15 s, junto com o
 *     primeiro keepalive do SDK. Servidor stateless não tem aviso para mandar,
 *     e a especificação manda responder 405 — agora na hora, sem ir ao token;
 *  2. os endereços de descoberta de OAuth (`/.well-known/oauth-…`) caíam no
 *     `proxy` como página do app e levavam 307 para o `/login`. Agora 404 em
 *     JSON, sem ir ao GoTrue.
 *
 * E cada requisição do MCP vira uma linha de log, para ver o que um cliente
 * pediu — com "veio ou não veio" o cabeçalho, nunca o token.
 */
import { NextRequest } from "next/server";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://supabase.exemplo",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
    NEXT_PUBLIC_APP_URL: "https://crm.exemplo",
  },
}));

const validateBearerToken = vi.fn();
vi.mock("@/lib/mcp/auth", () => {
  class McpAuthError extends Error {
    constructor(
      public readonly mcpCode: number,
      public readonly httpStatus: number,
      message: string,
    ) {
      super(message);
    }
  }
  return { McpAuthError, validateBearerToken: (...a: unknown[]) => validateBearerToken(...a) };
});
vi.mock("@/lib/mcp/server", () => ({ createMcpServer: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ modulosLigados: vi.fn() }));
vi.mock("@/lib/organizacao/capacidades", () => ({ capacidadesDaOrganizacao: vi.fn() }));

const URL_MCP = "https://crm.exemplo/api/mcp";
const TOKEN = "dsk_abcd_segredo-que-nao-pode-ir-para-o-log";

let linhas: string[] = [];
let idasAoGoTrue = 0;
const fetchOriginal = globalThis.fetch;

beforeEach(() => {
  linhas = [];
  idasAoGoTrue = 0;
  validateBearerToken.mockReset();
  vi.spyOn(console, "log").mockImplementation((l: unknown) => {
    linhas.push(String(l));
  });
  globalThis.fetch = vi.fn(async () => {
    idasAoGoTrue += 1;
    return new Response("{}", { status: 500 });
  }) as typeof fetch;
});

afterEach(() => {
  vi.restoreAllMocks();
  globalThis.fetch = fetchOriginal;
});

function linhasDoMcp(): Array<Record<string, unknown>> {
  return linhas
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .filter((l) => l.msg === "[mcp] requisição");
}

describe("GET /api/mcp: 405 na hora", () => {
  it("responde 405 com Allow, em JSON-RPC, sem validar token", async () => {
    const { GET } = await import("@/app/api/mcp/route");
    const r = await GET(
      new NextRequest(URL_MCP, {
        headers: { accept: "text/event-stream", authorization: `Bearer ${TOKEN}` },
      }),
    );
    expect(r.status).toBe(405);
    expect(r.headers.get("allow")).toBe("POST, DELETE");
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(r.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    const corpo = (await r.json()) as { jsonrpc: string; error: { code: number } };
    expect(corpo.jsonrpc).toBe("2.0");
    expect(corpo.error.code).toBe(-32000);
    expect(validateBearerToken).not.toHaveBeenCalled();
  });

  it("sem token também é 405 (não debita o balde de falhas)", async () => {
    const { GET } = await import("@/app/api/mcp/route");
    const r = await GET(new NextRequest(URL_MCP, { headers: { accept: "text/event-stream" } }));
    expect(r.status).toBe(405);
    expect(validateBearerToken).not.toHaveBeenCalled();
  });
});

describe("linha de log por requisição do MCP", () => {
  it("POST recusado: registra método, status e que o cabeçalho veio, nunca o token", async () => {
    const { McpAuthError } = await import("@/lib/mcp/auth");
    validateBearerToken.mockRejectedValue(new McpAuthError(-32001, 401, "Invalid token."));
    const { POST } = await import("@/app/api/mcp/route");
    const r = await POST(
      new NextRequest(URL_MCP, {
        method: "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "user-agent": "Claude-User/teste",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    expect(r.status).toBe(401);
    const [linha, ...resto] = linhasDoMcp();
    expect(resto).toEqual([]);
    expect(linha).toMatchObject({
      metodo: "POST",
      status: 401,
      comAutorizacao: true,
      userAgent: "Claude-User/teste",
      requestId: r.headers.get("x-request-id"),
    });
    expect(linhas.join("\n")).not.toContain("segredo");
  });

  it("GET também vira linha, e sem cabeçalho fica comAutorizacao=false", async () => {
    const { GET } = await import("@/app/api/mcp/route");
    await GET(new NextRequest(URL_MCP));
    expect(linhasDoMcp()).toEqual([
      expect.objectContaining({ metodo: "GET", status: 405, comAutorizacao: false, userAgent: "" }),
    ]);
  });
});

describe("proxy: descoberta de OAuth responde 404, sem redirecionar ao /login", () => {
  it.each([
    "/.well-known/oauth-protected-resource/api/mcp",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
  ])("%s → 404 JSON, sem ir ao GoTrue", async (caminho) => {
    const { proxy } = await import("@/proxy");
    const r = await proxy(new NextRequest(`https://crm.exemplo${caminho}`));
    expect(r.status).toBe(404);
    expect(r.headers.get("location")).toBeNull();
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(idasAoGoTrue).toBe(0);
  });

  it("controle: outra página sem sessão continua indo para o /login", async () => {
    const { proxy } = await import("@/proxy");
    const r = await proxy(new NextRequest("https://crm.exemplo/app/kanban"));
    expect(r.status).toBe(307);
    expect(r.headers.get("location")).toContain("/login");
  });
});
