/**
 * Canais de calendário oferecidos na interface.
 *
 * Vive num módulo só porque duas telas pedem o mesmo link — o onboarding e a
 * edição do imóvel. Instrução de "onde achar o link" duplicada diverge na
 * primeira vez que a plataforma mexe no menu dela.
 *
 * O enum `ical_provider` do banco também tem `vrbo` e `other`, e o backend
 * continua aceitando ambos quando adivinha pela URL. Aqui ficam só os que o
 * cliente usa: uma lista de quatro canais faria a tela parecer inacabada.
 */

export type IcalProvider = "airbnb" | "booking" | "vrbo" | "other";

export interface IcalChannel {
  provider: Extract<IcalProvider, "airbnb" | "booking">;
  label: string;
  placeholder: string;
  /** Caminho do menu até o link de exportação, na própria plataforma. */
  hint: string;
  helpUrl: string;
  swatch: string;
}

export const ICAL_CHANNELS: IcalChannel[] = [
  {
    provider: "airbnb",
    label: "Airbnb",
    placeholder: "https://www.airbnb.com.br/calendar/ical/...",
    hint: "Calendário → Disponibilidade → Conectar a outro site → Copiar link",
    helpUrl: "https://www.airbnb.com.br/help/article/99",
    swatch: "bg-primary/70",
  },
  {
    provider: "booking",
    label: "Booking.com",
    placeholder: "https://ical.booking.com/v1/export?t=...",
    hint: "Extranet → Tarifas e Disponibilidade → Sincronizar calendários → Exportar",
    helpUrl: "https://partner.booking.com/pt-br/ajuda/tarifas-disponibilidade/sincronizacao-de-calendarios",
    swatch: "bg-[hsl(var(--booking))]",
  },
];

export const channelOf = (provider: string): IcalChannel | undefined =>
  ICAL_CHANNELS.find((c) => c.provider === provider);

/**
 * ANÚNCIO = conjunto das fontes de uma mesma publicação.
 *
 * "Anúncio 1" pode ter um calendário no Airbnb e outro na Booking; "Anúncio 2"
 * outro par. O nome do grupo vive em `label`. Fonte antiga, sem label, é o
 * "Anúncio 1". Numerar pela posição na lista (como a primeira versão fazia)
 * chamaria a Booking do Anúncio 1 de "Anúncio 2".
 */
export interface FonteDeCalendario {
  id: string;
  provider: string;
  label: string | null;
}

export const grupoDe = (s: Pick<FonteDeCalendario, "label">): string =>
  s.label?.trim() || "Anúncio 1";

const ordemDoCanal = (p: string) => {
  const i = ICAL_CHANNELS.findIndex((c) => c.provider === p);
  return i === -1 ? ICAL_CHANNELS.length : i;
};

/** Anúncios na ordem em que aparecem pela primeira vez. */
export const gruposDe = (fontes: Pick<FonteDeCalendario, "label">[]): string[] => {
  const vistos: string[] = [];
  for (const s of fontes) if (!vistos.includes(grupoDe(s))) vistos.push(grupoDe(s));
  return vistos;
};

/** Agrupa por anúncio e, dentro dele, Airbnb antes de Booking. */
export const ordenarFontes = <T extends FonteDeCalendario>(fontes: T[]): T[] => {
  const grupos = gruposDe(fontes);
  return [...fontes].sort(
    (a, b) =>
      grupos.indexOf(grupoDe(a)) - grupos.indexOf(grupoDe(b)) ||
      ordemDoCanal(a.provider) - ordemDoCanal(b.provider),
  );
};

export const nomeDaFonte = (s: FonteDeCalendario): string =>
  `${grupoDe(s)} · ${channelOf(s.provider)?.label ?? "Outro canal"}`;

/**
 * Em qual anúncio entra um calendário novo, sem o dono precisar dizer.
 *
 * É o primeiro anúncio que ainda NÃO tem aquele canal; se todos já têm, abre o
 * próximo número. Airbnb novo, com o Anúncio 1 já no Airbnb, vira "Anúncio 2".
 * Booking novo, com o Anúncio 1 só no Airbnb, vira "Anúncio 1 · Booking".
 */
export const anuncioParaNovo = (
  fontes: Pick<FonteDeCalendario, "label" | "provider">[],
  provider: string,
): string => {
  const grupos = gruposDe(fontes);
  const livre = grupos.find(
    (g) => !fontes.some((s) => grupoDe(s) === g && s.provider === provider),
  );
  return livre ?? `Anúncio ${grupos.length + 1}`;
};
