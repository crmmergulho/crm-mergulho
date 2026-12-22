import { describe, expect, it } from "vitest";

import { fichaDoEnvio, patchDaFicha, type FichaAtual } from "./ficha-do-contato";

const CHAVES = new Set([
  "filho_1_nome",
  "filho_1_nascimento",
  "filho_1_modalidade",
  "tem_outro_filho",
]);

function contatoDaSdr(extra: Record<string, unknown> = {}) {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Responsável Teste",
    display_name: "Resp",
    email: null,
    phone_number: "+5534999990000",
    tags: ["nat. infantil"],
    birthdate: "1990-05-17",
    city: "Araxá",
    state: "MG",
    street: "  ",
    custom_fields: {
      filho_1_nome: "Criança Teste",
      filho_1_nascimento: "2019-03-02",
      filho_1_modalidade: "Natação Infantil",
      tem_outro_filho: false,
      links: [{ url: "https://exemplo" }],
      "Chave Ruim": "x",
    },
    ...extra,
  };
}

function atual(extra: Partial<FichaAtual> = {}): FichaAtual {
  return { name: null, birthdate: null, custom_fields: {}, city: null, state: null, ...extra };
}

describe("fichaDoEnvio", () => {
  it("lê nome digitado, nascimento, endereço e campos simples; descarta vazio, objeto e chave fora do padrão", () => {
    const f = fichaDoEnvio(contatoDaSdr());
    expect(f.nome).toBe("Responsável Teste");
    expect(f.nascimento).toBe("1990-05-17");
    expect(f.endereco).toEqual({ city: "Araxá", state: "MG" });
    expect(f.campos).toEqual({
      filho_1_nome: "Criança Teste",
      filho_1_nascimento: "2019-03-02",
      filho_1_modalidade: "Natação Infantil",
      tem_outro_filho: false,
    });
  });

  it("sem o opt-in na origem o envelope não tem ficha, e ela sai vazia", () => {
    const f = fichaDoEnvio({ id: "x", name: null, phone_number: "+5534999990000", tags: [] });
    expect(f).toEqual({ nome: null, nascimento: null, endereco: {}, campos: {} });
  });

  it("data inválida não passa", () => {
    expect(fichaDoEnvio({ birthdate: "2019-02-30" }).nascimento).toBeNull();
    expect(fichaDoEnvio({ birthdate: "02/03/2019" }).nascimento).toBeNull();
  });
});

describe("patchDaFicha — só o que falta", () => {
  it("contato vazio na unidade recebe tudo o que o funil dela declara", () => {
    const patch = patchDaFicha(atual(), fichaDoEnvio(contatoDaSdr()), CHAVES);
    expect(patch).toEqual({
      name: "Responsável Teste",
      birthdate: "1990-05-17",
      city: "Araxá",
      state: "MG",
      custom_fields: {
        filho_1_nome: "Criança Teste",
        filho_1_nascimento: "2019-03-02",
        filho_1_modalidade: "Natação Infantil",
        tem_outro_filho: false,
      },
    });
  });

  it("nunca troca o que a unidade já tem, e preserva os outros campos dela", () => {
    const patch = patchDaFicha(
      atual({
        name: "Nome da Unidade",
        birthdate: "1991-01-01",
        city: "Uberaba",
        custom_fields: { filho_1_nome: "Corrigido na unidade", outro: "fica" },
      }),
      fichaDoEnvio(contatoDaSdr()),
      CHAVES,
    );
    expect(patch).toEqual({
      state: "MG",
      custom_fields: {
        filho_1_nome: "Corrigido na unidade",
        outro: "fica",
        filho_1_nascimento: "2019-03-02",
        filho_1_modalidade: "Natação Infantil",
        tem_outro_filho: false,
      },
    });
  });

  it("chave que o funil da unidade não declara como campo do contato não entra", () => {
    const patch = patchDaFicha(atual(), fichaDoEnvio(contatoDaSdr()), new Set(["filho_1_nome"]));
    expect(patch?.custom_fields).toEqual({ filho_1_nome: "Criança Teste" });
  });

  it("nada a completar devolve null", () => {
    const tudo = fichaDoEnvio(contatoDaSdr());
    const cheio = atual({
      name: "x",
      birthdate: "2000-01-01",
      city: "x",
      state: "x",
      custom_fields: {
        filho_1_nome: "a",
        filho_1_nascimento: "b",
        filho_1_modalidade: "c",
        tem_outro_filho: true,
      },
    });
    expect(patchDaFicha(cheio, tudo, CHAVES)).toBeNull();
  });
});
