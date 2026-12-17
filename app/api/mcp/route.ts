/**
 * MCP server endpoint (Spec 11 §2 + §5.4).
 *
 * Streamable HTTP transport via `WebStandardStreamableHTTPServerTransport`
 * (Next.js App Router recebe Web `Request`). Stateless: cada request abre
 * um transport+server fresh. Auth via Bearer (`api_tokens`).
 *
 * NUNCA logamos plaintext do bearer. Em erro retornamos JSON-RPC 2.0
 * envelope com `error.code` MCP (-32001/-32002/etc).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { createMcpServer } from "@/lib/mcp/server";
import { McpAuthError, validateBearerToken } from "@/lib/mcp/auth";
import { modulosLigados } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { capacidadesDaOrganizacao } from "@/lib/organizacao/capacidades";
import { chaveDaRequisicao } from "@/lib/api/idempotency";
import { logger } from "@/lib/logger";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

function jsonRpcError(code: number, message: string, status: number, requestId: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      // #4107: o MESMO id que a rota põe na resposta de sucesso e no log.
      headers: { "content-type": "application/json", "X-Request-Id": requestId },
    },
  );
}

/**
 * Uma linha por requisição, para o `docker logs` mostrar o que um cliente de
 * MCP (o conector do claude.ai, por exemplo) pediu e o que recebeu. Do token,
 * só SE o cabeçalho veio — nunca o valor.
 */
function registrarRequisicao(
  req: Request,
  status: number,
  requestId: string,
  inicio: number,
): void {
  logger.info("[mcp] requisição", {
    requestId,
    metodo: req.method,
    status,
    ms: Date.now() - inicio,
    comAutorizacao: req.headers.get("authorization") !== null,
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 120),
  });
}

async function responder(req: NextRequest, requestId: string): Promise<Response> {
  let auth;
  try {
    // Empresa suspensa entra marcada: o servidor só deixa a privacidade
    // responder (LGPD nunca é bloqueada — decisão do dono, 30/09).
    auth = await validateBearerToken(req.headers.get("authorization"), {
      permiteOrgSuspensa: true,
    });
  } catch (err) {
    if (err instanceof McpAuthError) {
      return jsonRpcError(err.mcpCode, err.message, err.httpStatus, requestId);
    }
    const msg = err instanceof Error ? err.message : "auth_failed";
    return jsonRpcError(-32603, msg, 500, requestId);
  }

  const idempotencyKey = chaveDaRequisicao(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return jsonRpcError(-32602, "Idempotency-Key deve ser UUID", 400, requestId);
  }

  const transport = new WebStandardStreamableHTTPServerTransport({});
  const admin = createAdminClient();
  const server = createMcpServer(
    auth,
    requestId,
    await modulosLigados(admin),
    await capacidadesDaOrganizacao(admin, auth.organizationId),
    idempotencyKey ?? undefined,
  );

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req as unknown as Request);
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "transport_error";
    return jsonRpcError(-32603, msg, 500, requestId);
  }
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const inicio = Date.now();
  const response = await responder(req, requestId);
  registrarRequisicao(req, response.status, requestId, inicio);
  return response;
}

export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}

/**
 * GET é o canal de avisos do MCP: o cliente o abre para o servidor mandar
 * notificações quando quiser. Este servidor é stateless — cada requisição abre
 * um servidor novo, que morre com ela —, então nenhum aviso passaria por ali.
 *
 * Antes o GET abria o canal mesmo assim, e o Node só manda os cabeçalhos junto
 * com o primeiro byte, que era o keepalive do SDK, 15 s depois. Medido em
 * 17/12/2026: o `200` chegava aos 15 s, na mesma época em que o conector do
 * claude.ai não conseguia ligar. A especificação (Streamable HTTP, "Listening
 * for Messages from the Server") manda responder `405` quando o servidor não
 * oferece esse canal, e o cliente segue só com o POST.
 *
 * Responde antes do token de propósito: não há o que proteger, e um GET sem
 * token deixa de debitar o balde de falhas por origem.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const inicio = Date.now();
  const response = new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    }),
    {
      status: 405,
      headers: {
        "content-type": "application/json",
        Allow: "POST, DELETE",
        "X-Request-Id": requestId,
      },
    },
  );
  registrarRequisicao(req, response.status, requestId, inicio);
  return response;
}

export async function DELETE(req: NextRequest): Promise<Response> {
  return handle(req);
}
