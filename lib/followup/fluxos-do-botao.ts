/**
 * Quais follow-ups o botão "Ativar follow-up" do painel do contato oferece
 * (Mergulho, dez/2026).
 *
 * Só os publicados e ativos, como antes, e agora sem os de gatilho de
 * SILÊNCIO. Esses começam sozinhos quando a conversa esfria, e a conferência
 * deles depende de onde o card está (o "não respondeu à boas-vindas" só envia
 * em Novo contato). Ativado à mão para quem já estava em atendimento, ele
 * terminava sem mandar nada: em 15 e 16/12/2026 foram 45 ativações assim, e a
 * SDR achava que os contatos estavam em follow-up.
 */
export interface FluxoDoBotao {
  status: string;
  active_version_id: string | null;
  trigger_config?: unknown;
}

function tipoDoGatilho(trigger: unknown): string | null {
  if (!trigger || typeof trigger !== "object") return null;
  const kind = (trigger as Record<string, unknown>).kind;
  return typeof kind === "string" ? kind : null;
}

export function fluxosQueOBotaoOferece<T extends FluxoDoBotao>(fluxos: readonly T[]): T[] {
  return fluxos.filter(
    (f) =>
      f.status === "active" &&
      Boolean(f.active_version_id) &&
      tipoDoGatilho(f.trigger_config) !== "silence",
  );
}
