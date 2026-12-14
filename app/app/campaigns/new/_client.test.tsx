// app/app/campaigns/new/_client.test.tsx
/**
 * O AVISO DO TETO NA PRÉVIA (#2402, #2404).
 *
 * `buscarCandidatos` devolve `truncado` quando o recorte bate o teto de 20.000
 * linhas de negócio; a tela é o ÚNICO lugar onde esse recibo vira informação
 * para o operador. Sem este teste o campo viaja do banco até aqui sem ninguém
 * conferir a última ponta — e a prévia volta a cortar calada.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NovaCampanha } from "./_client";

const previa = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(),
  data: {
    total: 20_001,
    elegiveis: 500,
    excluidos: 0,
    motivos: {} as Record<string, number>,
    truncado: false,
    amostra: [] as Array<{ nome: string | null; motivo: string | null }>,
    legenda: {} as Record<string, string>,
  },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));
vi.mock("@/hooks/campanhas/useCampanhas", () => ({
  useCriarCampanha: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePreviaDaAudiencia: () => previa,
  // Número por QR: o formulário mostra o campo de texto, que é o caso deste teste.
  useModelosDaCampanha: () => ({ data: { modo: "text", modelos: [] }, isLoading: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [], isLoading: false }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Número sem nome",
}));
const padroesDaEmpresa = vi.hoisted(() => ({ valor: null as null | Record<string, number | null> }));
// O papel na empresa ativa decide se o ritmo é editável (Mergulho, 08/12/2026).
// Administrador por padrão: os casos antigos medem a tela de quem pode editar.
const papel = vi.hoisted(() => ({ valor: "admin" as string }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ role: papel.valor }) }));

vi.mock("@/hooks/campanhas/useDestinoDaCampanha", () => ({
  useFunis: () => ({ data: [], isLoading: false }),
  useEtapas: () => ({ data: [], isLoading: false }),
  useAgentesPublicados: () => ({ data: [], isLoading: false }),
  usePadroesDaCampanha: () => ({ data: padroesDaEmpresa.valor, isLoading: false }),
}));

const AVISO = /bateu o teto de 20\.000 negócios desta prévia/;

describe("prévia da nova campanha: o aviso do teto de 20.000", () => {
  beforeEach(() => {
    previa.data.truncado = false;
    previa.isPending = false;
  });

  it("recorte truncado: o operador VÊ o aviso na prévia", () => {
    previa.data.truncado = true;
    render(<NovaCampanha />);
    expect(screen.getByText(AVISO)).toBeInTheDocument();
  });

  it("recorte inteiro: nenhum aviso — o campo não vira ruído", () => {
    render(<NovaCampanha />);
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument();
  });
});

/**
 * Doc 305 (A): a opção "E-mail" segue o módulo `campanha_por_email`, desligado
 * de fábrica. A página lê a chave e a entrega em `emailLigado`; sem ela a tela
 * é a de antes, só WhatsApp. A recusa do servidor é medida em
 * `lib/campanhas/conteudo-do-canal.test.ts`.
 */
describe("nova campanha: a opção E-mail segue o módulo campanha_por_email", () => {
  it("desligado (o padrão): não há escolha de canal nem campo de assunto", () => {
    render(<NovaCampanha />);
    expect(screen.queryByRole("radio", { name: "E-mail" })).not.toBeInTheDocument();
    expect(screen.queryByText("Por onde a campanha fala")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Assunto do e-mail")).not.toBeInTheDocument();
    // O número continua onde sempre esteve.
    expect(screen.getByLabelText("Enviar pelo número")).toBeInTheDocument();
  });

  it("ligado: a opção aparece, e escolhê-la troca o número pelo assunto", () => {
    render(<NovaCampanha emailLigado />);
    const radio = screen.getByRole("radio", { name: "E-mail" });
    expect(radio).not.toBeChecked();
    expect(screen.queryByLabelText("Assunto do e-mail")).not.toBeInTheDocument();

    fireEvent.click(radio);
    expect(screen.getByLabelText("Assunto do e-mail")).toBeInTheDocument();
    expect(screen.queryByLabelText("Enviar pelo número")).not.toBeInTheDocument();
  });
});

describe("Mergulho 26/11 — a campanha nova abre com o ritmo padrão da empresa", () => {
  beforeEach(() => {
    padroesDaEmpresa.valor = null;
    papel.valor = "admin";
  });

  it("com padrões gravados, os campos do ritmo já vêm preenchidos e a tela diz de onde veio", () => {
    padroesDaEmpresa.valor = {
      intervalo_segundos: 1800,
      teto_diario: 20,
      teto_horario: 2,
      janela_inicio_hora: 8,
      janela_fim_hora: 18,
    };
    render(<NovaCampanha />);
    expect(screen.getByLabelText("Intervalo mínimo entre mensagens (segundos)")).toHaveValue(1800);
    expect(screen.getByLabelText("Máximo por dia")).toHaveValue(20);
    expect(screen.getByLabelText("Máximo por hora")).toHaveValue(2);
    expect(screen.getByLabelText("Enviar só a partir das (hora)")).toHaveValue(8);
    expect(screen.getByLabelText("Parar de enviar às (hora)")).toHaveValue(18);
    expect(screen.getByTestId("ritmo-dos-padroes")).toBeInTheDocument();
  });

  it("sem padrões, tudo segue em branco como antes", () => {
    render(<NovaCampanha />);
    expect(screen.getByLabelText("Máximo por dia")).toHaveValue(null);
    expect(screen.queryByTestId("ritmo-dos-padroes")).not.toBeInTheDocument();
  });
});

describe("Mergulho 08/12 — o ritmo só o administrador muda", () => {
  const CAMPOS = [
    "Intervalo mínimo entre mensagens (segundos)",
    "Máximo por dia",
    "Máximo por hora",
    "Enviar só a partir das (hora)",
    "Parar de enviar às (hora)",
  ];

  beforeEach(() => {
    padroesDaEmpresa.valor = {
      intervalo_segundos: 1800,
      teto_diario: 20,
      teto_horario: 2,
      janela_inicio_hora: 8,
      janela_fim_hora: 18,
    };
  });

  it("Atendente vê o ritmo padrão só para leitura, com a frase de quem muda", () => {
    papel.valor = "agent";
    render(<NovaCampanha />);
    for (const rotulo of CAMPOS) expect(screen.getByLabelText(rotulo)).toBeDisabled();
    expect(screen.getByLabelText("Intervalo mínimo entre mensagens (segundos)")).toHaveValue(1800);
    expect(screen.getByTestId("ritmo-so-admin")).toBeInTheDocument();
    expect(screen.queryByTestId("ritmo-dos-padroes")).not.toBeInTheDocument();
  });

  it("Gerente também: a regra é de Administrador", () => {
    papel.valor = "manager";
    render(<NovaCampanha />);
    expect(screen.getByLabelText("Máximo por dia")).toBeDisabled();
  });

  it("Administrador edita, como antes", () => {
    papel.valor = "admin";
    render(<NovaCampanha />);
    for (const rotulo of CAMPOS) expect(screen.getByLabelText(rotulo)).toBeEnabled();
    expect(screen.queryByTestId("ritmo-so-admin")).not.toBeInTheDocument();
  });
});
