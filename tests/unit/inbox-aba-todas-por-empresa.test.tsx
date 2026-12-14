/**
 * Mergulho (14/12/2026): a aba Todas volta para a Atendente SÓ na empresa que a
 * ligou (`organizations.settings.inbox.aba_todas_para_atendente`). Pedido para a
 * Unidade II e a Unidade III Evox, onde duas consultoras se revezam; a SDR e as
 * Unidades I e IV seguem com Fila e Minhas.
 *
 * Aqui se mede o ENDEREÇO: `?filter=all` abre a lista de Todas onde a empresa
 * ligou a aba, e cai na Fila onde não ligou (como desde 25/11). A barra de abas
 * é medida em `inbox-abas-da-mergulho.test.tsx`.
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, AUTOMATICO, empresa } = vi.hoisted(() => ({
  ORG: "00000000-0000-4000-8000-0000000000aa",
  AUTOMATICO: "/api/v1/ai/automatico-ativo",
  empresa: { abaTodas: false as boolean },
}));

const chamadas = vi.hoisted(
  () =>
    [] as {
      url: string;
      resolver: (resposta: unknown) => void;
      recusar: (erro: unknown) => void;
    }[],
);
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) =>
      new Promise((resolver, recusar) => {
        chamadas.push({ url, resolver, recusar });
      }),
  },
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: ({ conversation }: { conversation: { id: string } }) => (
    <div data-testid="linha">{conversation.id}</div>
  ),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({ useRefetchDeSeguranca: () => ({}) }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", role: "agent" },
    activeOrg: {
      orgId: ORG,
      name: "Unidade",
      role: "agent",
      visibility_mode: "all",
      aba_todas_para_atendente: empresa.abaTodas,
    },
  }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({
  InboxKeyboardShortcuts: () => null,
}));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";

function listas() {
  return chamadas.filter((c) => c.url.startsWith("/api/v1/conversations?"));
}

function parametros(url: string) {
  return new URLSearchParams(url.split("?")[1] ?? "");
}

async function entregar(url: string, resposta: unknown) {
  await act(async () => {
    const chamada = chamadas.find((c) => c.url === url);
    if (!chamada) throw new Error(`nenhum GET para ${url}`);
    chamada.resolver(resposta);
  });
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  chamadas.length = 0;
  empresa.abaTodas = false;
});
afterEach(() => cleanup());

describe("Mergulho 14/12: a aba Todas da Atendente é da empresa", () => {
  it("empresa que LIGOU (Unidade II, Evox): ?filter=all abre a lista de Todas", async () => {
    empresa.abaTodas = true;
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    montar();

    // Todas não espera o fato do automático e não pede comando nem dono.
    await waitFor(() => expect(listas()).toHaveLength(1));
    const [lista] = listas();
    if (!lista) throw new Error("sem lista");
    expect(parametros(lista.url).get("comando")).toBeNull();
    expect(parametros(lista.url).get("assigned_to")).toBeNull();
  });

  it("empresa que NÃO ligou (SDR, Unidades I e IV): ?filter=all cai na Fila, como desde 25/11", async () => {
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    montar();

    // A Fila espera o fato do automático: nenhuma lista antes dele.
    await waitFor(() => expect(chamadas.some((c) => c.url === AUTOMATICO)).toBe(true));
    expect(listas()).toHaveLength(0);
    await entregar(AUTOMATICO, { data: { ativo: false } });

    await waitFor(() => expect(listas()).toHaveLength(1));
    const [lista] = listas();
    if (!lista) throw new Error("sem lista");
    expect(parametros(lista.url).get("comando")).toBe("aguardando,ninguem,automatico");
  });

  it("ligar a Todas não devolve Fechadas: ?filter=closed continua caindo na Fila", async () => {
    empresa.abaTodas = true;
    window.history.replaceState(null, "", "/app/inbox?filter=closed");
    montar();

    await waitFor(() => expect(chamadas.some((c) => c.url === AUTOMATICO)).toBe(true));
    await entregar(AUTOMATICO, { data: { ativo: false } });

    await waitFor(() => expect(listas()).toHaveLength(1));
    const [lista] = listas();
    if (!lista) throw new Error("sem lista");
    expect(parametros(lista.url).get("status")).toBeNull();
    expect(parametros(lista.url).get("comando")).toBe("aguardando,ninguem,automatico");
  });
});
