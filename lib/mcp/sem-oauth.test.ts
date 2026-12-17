// @vitest-environment node
import { describe, expect, it } from "vitest";

import { ehDescobertaDeOAuth, respostaSemOAuth } from "@/lib/mcp/sem-oauth";

describe("endereços de descoberta de OAuth (o MCP não tem OAuth)", () => {
  it.each([
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/api/mcp",
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/api/mcp",
    "/.well-known/openid-configuration",
    "/.well-known/openid-configuration/api/mcp",
  ])("%s é descoberta de OAuth", (caminho) => {
    expect(ehDescobertaDeOAuth(caminho)).toBe(true);
  });

  it.each([
    "/.well-known/security.txt",
    "/.well-known/oauth-protected-resourcex",
    "/.well-known/openid-configurationx/api/mcp",
    "/api/mcp",
    "/login",
    "/x/.well-known/oauth-protected-resource",
  ])("%s NÃO é", (caminho) => {
    expect(ehDescobertaDeOAuth(caminho)).toBe(false);
  });

  it("responde 404 em JSON, sem cache, com o id da requisição", async () => {
    const r = respostaSemOAuth("id-de-teste");
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toBe("application/json");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-request-id")).toBe("id-de-teste");
    expect(r.headers.get("location")).toBeNull();
    const corpo = (await r.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("not_found");
  });
});
