/**
 * Regras puras sobre reservas, sem Deno nem banco — testáveis no vitest.
 */

/**
 * Uma reserva que sumiu do feed iCal só pode ser cancelada sozinha enquanto o
 * check-in ainda não aconteceu.
 *
 * O Airbnb e o Booking tiram a reserva do feed depois da saída (e às vezes
 * durante a estadia). Com a janela de 3 dias para trás, o sync tratava esse
 * sumiço como cancelamento e apagava do histórico estadias que de fato
 * aconteceram. Se o check-in é hoje ou já passou, o sumiço NÃO prova
 * cancelamento: a reserva fica como está e o dono decide à mão.
 *
 * Datas no formato AAAA-MM-DD (comparação de texto é segura nesse formato).
 */
export function podeCancelarSozinha(checkinDate: string, hoje: string): boolean {
  return checkinDate > hoje;
}
