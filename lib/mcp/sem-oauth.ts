import { NextResponse } from "next/server";

/**
 * O `/api/mcp` NÃO tem login por OAuth: só aceita o token `dsk_…` no cabeçalho
 * `Authorization: Bearer` (`lib/mcp/auth.ts`).
 *
 * Cliente de MCP que recebe 401 procura um login por OAuth nestes endereços
 * (RFC 9728, RFC 8414 e o OpenID), na raiz ou com o caminho do servidor no fim
 * (`/.well-known/oauth-protected-resource/api/mcp`). O conector do claude.ai
 * faz isso ao adicionar o servidor. Sem esta resposta, o `proxy` tratava os
 * endereços como página do app e devolvia 307 para o `/login`: uma página HTML
 * com 200, que o cliente não sabe ler. A documentação dos conectores do Claude
 * pede 404 para servidor sem OAuth.
 *
 * Só estes três nomes: outro `/.well-known/` segue o caminho de sempre.
 */
const DESCOBERTA_DE_OAUTH =
  /^\/\.well-known\/(?:oauth-protected-resource|oauth-authorization-server|openid-configuration)(?:\/.*)?$/;

export function ehDescobertaDeOAuth(pathname: string): boolean {
  return DESCOBERTA_DE_OAUTH.test(pathname);
}

export function respostaSemOAuth(requestId: string): NextResponse {
  return new NextResponse(
    JSON.stringify({
      error: {
        code: "not_found",
        message:
          "This server has no OAuth sign-in. Send an API token in the Authorization: Bearer header.",
      },
    }),
    {
      status: 404,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-request-id": requestId,
      },
    },
  );
}
