import { describe, expect, it } from "vitest";

import {
  escolherContatoDoCampo,
  lerParaContatoDoCampo,
  nomeComparavel,
  valorDoCampoDoCard,
  type CandidatoDoCampo,
} from "./para-contato-do-campo";

const SESSAO = "66666666-6666-4666-8666-666666666666";

const candidato = (
  id: string,
  name: string,
  extra: Partial<CandidatoDoCampo> = {},
): CandidatoDoCampo => ({
  id,
  name,
  display_name: null,
  phone_number: "5534999990000",
  is_blocked: false,
  ...extra,
});

describe("lerParaContatoDoCampo", () => {
  it("lê a configuração completa (etiqueta em minúsculas)", () => {
    expect(
      lerParaContatoDoCampo({
        canal: "whatsapp",
        para_contato_do_campo: {
          campo: "professor",
          etiqueta: "Professor",
          channel_session_id: SESSAO,
          template: "Oi",
        },
      }),
    ).toEqual({
      campo: "professor",
      etiqueta: "professor",
      channel_session_id: SESSAO,
      template: "Oi",
    });
  });

  it("o aviso de sempre (sem o modo) devolve null", () => {
    expect(lerParaContatoDoCampo({ canal: "whatsapp" })).toBeNull();
  });

  it("configuração incompleta ou chave torta devolve null (nada sai)", () => {
    const base = {
      campo: "professor",
      etiqueta: "professor",
      channel_session_id: SESSAO,
      template: "Oi",
    };
    expect(
      lerParaContatoDoCampo({ para_contato_do_campo: { ...base, template: "  " } }),
    ).toBeNull();
    expect(
      lerParaContatoDoCampo({ para_contato_do_campo: { ...base, campo: "Professor X" } }),
    ).toBeNull();
    expect(
      lerParaContatoDoCampo({ para_contato_do_campo: { ...base, channel_session_id: undefined } }),
    ).toBeNull();
    expect(lerParaContatoDoCampo({ para_contato_do_campo: "professor" })).toBeNull();
  });
});

describe("valorDoCampoDoCard", () => {
  it("lê o valor do campo do card", () => {
    expect(valorDoCampoDoCard({ custom_fields: { professor: " Prof. Ana " } }, "professor")).toBe(
      "Prof. Ana",
    );
  });
  it("campo vazio, ausente ou card sem campos devolve null", () => {
    expect(valorDoCampoDoCard({ custom_fields: { professor: "" } }, "professor")).toBeNull();
    expect(valorDoCampoDoCard({ custom_fields: {} }, "professor")).toBeNull();
    expect(valorDoCampoDoCard({}, "professor")).toBeNull();
    expect(valorDoCampoDoCard(null, "professor")).toBeNull();
  });
});

describe("escolherContatoDoCampo", () => {
  it("acha o professor pelo nome, sem ligar para acento, caixa e espaço", () => {
    expect(nomeComparavel("  Prof.   Júlia ")).toBe("prof. julia");
    const r = escolherContatoDoCampo("Prof. Julia", [
      candidato("a", "Prof. Júlia"),
      candidato("b", "Prof. Ana"),
    ]);
    expect(r).toEqual({ ok: true, contato: expect.objectContaining({ id: "a" }) });
  });

  it("acha também pelo nome de exibição", () => {
    const r = escolherContatoDoCampo("Prof. Ana", [
      candidato("b", "Ana Souza", { display_name: "Prof. Ana" }),
    ]);
    expect(r).toEqual({ ok: true, contato: expect.objectContaining({ id: "b" }) });
  });

  it("campo vazio: nada sai", () => {
    expect(escolherContatoDoCampo(null, [candidato("a", "Prof. Ana")])).toEqual({
      ok: false,
      motivo: "campo_vazio",
    });
  });

  it("nome que não é de nenhum contato com a etiqueta: nada sai", () => {
    expect(escolherContatoDoCampo("Prof. Zé", [candidato("a", "Prof. Ana")])).toEqual({
      ok: false,
      motivo: "contato_do_campo_nao_encontrado",
    });
  });

  it("dois contatos com o mesmo nome: nada sai (mandar para o errado é pior)", () => {
    expect(
      escolherContatoDoCampo("Prof. Ana", [
        candidato("a", "Prof. Ana"),
        candidato("b", "prof. ana"),
      ]),
    ).toEqual({
      ok: false,
      motivo: "contato_do_campo_ambiguo",
    });
  });
});
