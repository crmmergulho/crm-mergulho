import { describe, expect, it } from "vitest";

import { fluxosQueOBotaoOferece } from "./fluxos-do-botao";

const publicado = { status: "active", active_version_id: "v1" };

describe("fluxosQueOBotaoOferece", () => {
  it("oferece os follow-ups manuais e de etapa publicados", () => {
    const fluxos = [
      { id: "tema", ...publicado, trigger_config: { kind: "manual", cancel_on_reply: true } },
      {
        id: "etapa",
        ...publicado,
        trigger_config: { kind: "stage_change", params: { stage_id: "x" } },
      },
    ];
    expect(fluxosQueOBotaoOferece(fluxos).map((f) => f.id)).toEqual(["tema", "etapa"]);
  });

  it("não oferece o de silêncio, que começa sozinho", () => {
    const fluxos = [
      {
        id: "boas-vindas",
        ...publicado,
        trigger_config: { kind: "silence", params: { threshold_minutes: 1440 } },
      },
      { id: "tema", ...publicado, trigger_config: { kind: "manual" } },
    ];
    expect(fluxosQueOBotaoOferece(fluxos).map((f) => f.id)).toEqual(["tema"]);
  });

  it("continua sem oferecer rascunho ou fluxo pausado", () => {
    const fluxos = [
      {
        id: "rascunho",
        status: "draft",
        active_version_id: null,
        trigger_config: { kind: "manual" },
      },
      {
        id: "pausado",
        status: "paused",
        active_version_id: "v1",
        trigger_config: { kind: "manual" },
      },
    ];
    expect(fluxosQueOBotaoOferece(fluxos)).toEqual([]);
  });

  it("sem o gatilho na resposta, oferece como antes", () => {
    expect(fluxosQueOBotaoOferece([{ id: "antigo", ...publicado }]).map((f) => f.id)).toEqual([
      "antigo",
    ]);
  });
});
