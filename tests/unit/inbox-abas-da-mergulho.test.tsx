/**
 * Mergulho (18/11/2026): a barra do Inbox SEM "Automático" e SEM "Grupos".
 *
 * Sem `vi.mock` de `lib/inbox/abas-da-mergulho`: é a configuração que vai para
 * a imagem. Os outros testes da barra ligam as duas chaves para seguir
 * exercitando o produto.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, visibleInboxTabs, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import type { ActiveOrg } from "@/lib/auth/types";
import { abaTodasParaAtendenteLigada } from "@/lib/inbox/abas-da-mergulho";

const activeOrgRef: { current: ActiveOrg | null } = { current: null };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: activeOrgRef.current }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "canal",
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({
    data: { fila: 3, mine: 2, all: 5, automatico: 7, closed: 4, archived: 1 },
  }),
}));

const VALUE: InboxFiltersValue = { tab: "unassigned", search: "", onlyUnread: false };

beforeEach(() => {
  activeOrgRef.current = { orgId: "org-1", name: "Org", role: "admin", visibility_mode: "all" };
});
afterEach(cleanup);

describe("barra do Inbox da Mergulho", () => {
  it("as abas são Fila, Minhas, Todas, Fechadas e Arquivadas — sem Automático", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab").map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
    expect(abas).toEqual(["Fila", "Minhas", "Todas", "Fechadas", "Arquivadas"]);
  });

  it("a regra pura também não devolve a aba do automático, para nenhum papel", () => {
    expect(visibleInboxTabs("admin", "all")).not.toContain("ai");
    expect(visibleInboxTabs("agent", "own_and_unassigned")).toEqual(["unassigned", "mine"]);
  });

  it("a Atendente não vê Todas, Fechadas nem Arquivadas; a administradora vê", () => {
    expect(visibleInboxTabs("agent", "all")).toEqual(["unassigned", "mine"]);
    expect(visibleInboxTabs("agent", "own_and_sector")).toEqual(["unassigned", "mine"]);
    expect(visibleInboxTabs("admin", "all")).toEqual(["unassigned", "mine", "all", "closed", "archived"]);
    expect(visibleInboxTabs("manager", "own_and_unassigned")).toContain("closed");
    expect(visibleInboxTabs("manager", "own_and_unassigned")).toContain("all");
  });

  it("na tela, a Atendente vê só Fila e Minhas", () => {
    activeOrgRef.current = { orgId: "org-1", name: "Org", role: "agent", visibility_mode: "own_and_unassigned" };
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab").map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
    expect(abas).toEqual(["Fila", "Minhas"]);
  });

  it("Mergulho 25/11 — mesmo com 'Todos veem tudo', a Atendente não ganha a aba Todas", () => {
    activeOrgRef.current = { orgId: "org-1", name: "Org", role: "agent", visibility_mode: "all" };
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab").map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
    expect(abas).toEqual(["Fila", "Minhas"]);
  });

  it("não há botão Grupos; Não lidos continua", () => {
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    expect(screen.queryByRole("button", { name: "Grupos" })).toBeNull();
    expect(screen.getByRole("button", { name: "Não lidos" })).toBeTruthy();
  });
});

describe("Mergulho 14/12: a aba Todas volta para a Atendente na empresa que a ligou", () => {
  it("a regra pura: com a chave ligada e 'Todos veem tudo', a Atendente ganha Todas e só ela", () => {
    expect(visibleInboxTabs("agent", "all", true)).toEqual(["unassigned", "mine", "all"]);
    // Fechadas e Arquivadas continuam fora.
    expect(visibleInboxTabs("agent", "all", true)).not.toContain("closed");
    expect(visibleInboxTabs("agent", "all", true)).not.toContain("archived");
    // Sem a chave, como desde 25/11.
    expect(visibleInboxTabs("agent", "all", false)).toEqual(["unassigned", "mine"]);
    expect(visibleInboxTabs("agent", "all")).toEqual(["unassigned", "mine"]);
  });

  it("a chave não passa por cima da visibilidade: em 'os seus + sem dono' a Todas segue escondida", () => {
    expect(visibleInboxTabs("agent", "own_and_unassigned", true)).toEqual(["unassigned", "mine"]);
    expect(visibleInboxTabs("agent", "own", true)).toEqual(["unassigned", "mine"]);
  });

  it("a chave não muda nada para gerente e administradora", () => {
    expect(visibleInboxTabs("admin", "all", true)).toEqual(visibleInboxTabs("admin", "all", false));
    expect(visibleInboxTabs("manager", "all", true)).toEqual(visibleInboxTabs("manager", "all", false));
  });

  it("na tela, a consultora da empresa que ligou vê Fila, Minhas e Todas", () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Unidade II",
      role: "agent",
      visibility_mode: "all",
      aba_todas_para_atendente: true,
    };
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab").map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
    expect(abas).toEqual(["Fila", "Minhas", "Todas"]);
  });

  it("na tela, a empresa sem a chave (SDR, Unidades I e IV) continua com Fila e Minhas", () => {
    activeOrgRef.current = {
      orgId: "org-1",
      name: "Unidade I",
      role: "agent",
      visibility_mode: "all",
      aba_todas_para_atendente: false,
    };
    render(<InboxFilters value={VALUE} onChange={() => {}} />);
    const abas = screen.getAllByRole("tab").map((el) => (el.textContent ?? "").replace(/\d+$/, "").trim());
    expect(abas).toEqual(["Fila", "Minhas"]);
  });

  it("a leitura da chave: só `true` dentro de settings.inbox liga", () => {
    expect(abaTodasParaAtendenteLigada({ inbox: { aba_todas_para_atendente: true } })).toBe(true);
    expect(abaTodasParaAtendenteLigada({ inbox: { aba_todas_para_atendente: "true" } })).toBe(false);
    expect(abaTodasParaAtendenteLigada({ inbox: { aba_todas_para_atendente: false } })).toBe(false);
    expect(abaTodasParaAtendenteLigada({ inbox: true })).toBe(false);
    expect(abaTodasParaAtendenteLigada({ aba_todas_para_atendente: true })).toBe(false);
    expect(abaTodasParaAtendenteLigada({ visibility_mode: "all" })).toBe(false);
    expect(abaTodasParaAtendenteLigada(null)).toBe(false);
    expect(abaTodasParaAtendenteLigada(undefined)).toBe(false);
    expect(abaTodasParaAtendenteLigada("inbox")).toBe(false);
  });
});
