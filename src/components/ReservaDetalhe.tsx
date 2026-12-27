import { useEffect, useState } from "react";
import { useCallback } from "react";
import { FileSignature, Loader2, PackageX, UserRound } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { api, supabase, type TermoAssinado } from "@/lib/api";
import { BotaoBaixarTermo } from "@/components/TermosAssinados";

/**
 * Quem esteve (ou está) numa estadia: hóspedes cadastrados e o contrato
 * assinado. Só o dono vê isto — a diarista não lê `guest_registrations`.
 *
 * Sem dados falsos: se a estadia não tem cadastro ou contrato, a tela diz isso
 * com todas as letras em vez de esconder o bloco.
 */

interface Pessoa {
  id: string;
  full_name: string;
  email: string | null;
  phone_e164: string | null;
  document_type: string | null;
  document_number: string | null;
  is_primary: boolean;
}

interface Cadastro {
  id: string;
  term_accepted_at: string;
  chegada_confirmada_em: string | null;
  guest_people: Pessoa[];
}

/** Relato de item quebrado, como o anfitrião o vê. Horários são do servidor. */
export interface ItemRelatado {
  id: string;
  registration_id: string | null;
  item: string;
  descricao: string;
  fotos: string[];
  fotos_apagadas_em: string | null;
  reportado_em: string;
  chegada_em: string | null;
  previsto_em: string;
  prazo_base: "cheguei" | "checkin_previsto";
  prazo_limite: string;
  fora_do_prazo: boolean;
  status: "novo" | "visto" | "resolvido";
}

/** De onde as 2h foram contadas — o anfitrião precisa saber para julgar o relato. */
export const baseDoPrazo = (i: Pick<ItemRelatado, "prazo_base" | "chegada_em" | "previsto_em">) =>
  i.prazo_base === "cheguei" && i.chegada_em
    ? `contado do "Cheguei" (${dataHora(i.chegada_em)})`
    : `contado do check-in previsto (${dataHora(i.previsto_em)})`;

/** Só os 4 últimos caracteres: o dono se localiza sem a tela virar ficha completa. */
export const documentoMascarado = (n: string | null) =>
  !n ? "" : n.length <= 4 ? n : `••••${n.slice(-4)}`;

function dataHora(iso: string) {
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

export function ReservaDetalhe({ reservationId }: { reservationId: string }) {
  const [estado, setEstado] = useState<"carregando" | "erro" | "pronto">("carregando");
  const [cadastros, setCadastros] = useState<Cadastro[]>([]);
  const [termos, setTermos] = useState<TermoAssinado[]>([]);
  const [itens, setItens] = useState<ItemRelatado[]>([]);

  useEffect(() => {
    let vivo = true;
    setEstado("carregando");
    (async () => {
      const { data, error } = await supabase
        .from("guest_registrations")
        .select(
          "id, term_accepted_at, chegada_confirmada_em, guest_people(id, full_name, email, phone_e164, document_type, document_number, is_primary)",
        )
        .eq("reservation_id", reservationId)
        .order("created_at");
      if (!vivo) return;
      if (error) {
        setEstado("erro");
        return;
      }
      const regs = (data ?? []) as unknown as Cadastro[];
      const todos: TermoAssinado[] = [];
      try {
        for (const r of regs) todos.push(...(await api.termos.listar({ registrationId: r.id })));
      } catch {
        // contrato indisponível não derruba o resto do cartão
      }
      // Itens quebrados da estadia: falha aqui não derruba o cartão.
      let relatos: ItemRelatado[] = [];
      if (regs.length > 0) {
        const { data: it } = await supabase
          .from("itens_quebrados")
          .select(
            "id, registration_id, item, descricao, fotos, fotos_apagadas_em, reportado_em, chegada_em, previsto_em, prazo_base, prazo_limite, fora_do_prazo, status",
          )
          .in("registration_id", regs.map((r) => r.id))
          .order("reportado_em", { ascending: false });
        relatos = (it ?? []) as unknown as ItemRelatado[];
      }
      if (!vivo) return;
      setCadastros(regs);
      setTermos(todos);
      setItens(relatos);
      setEstado("pronto");
    })();
    return () => {
      vivo = false;
    };
  }, [reservationId]);

  const recarregarItem = (id: string, status: ItemRelatado["status"]) =>
    setItens((l) => l.map((i) => (i.id === id ? { ...i, status } : i)));

  if (estado === "carregando") {
    return (
      <div className="mt-3 flex justify-center py-3">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (estado === "erro") {
    return (
      <p className="mt-3 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
        Não consegui carregar o cadastro desta estadia. Tente de novo.
      </p>
    );
  }
  if (cadastros.length === 0) {
    return (
      <p className="mt-3 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
        Sem cadastro de hóspede para esta estadia.
      </p>
    );
  }

  const comPdf = termos.filter((t) => t.pdf_path);

  return (
    <div className="mt-3 space-y-3 border-t border-border pt-3">
      {cadastros.map((c) => (
        <div key={c.id} className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
            Cadastro feito em {dataHora(c.term_accepted_at)}
          </p>
          <p className="text-xs text-muted-foreground">
            {c.chegada_confirmada_em
              ? `Chegou (botão "Cheguei") em ${dataHora(c.chegada_confirmada_em)}`
              : 'Ainda não tocou em "Cheguei"'}
          </p>
          {[...(c.guest_people ?? [])]
            .sort((a, b) => Number(b.is_primary) - Number(a.is_primary))
            .map((p) => (
              <div key={p.id} className="flex items-start gap-2 text-sm">
                <UserRound className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {p.full_name}
                    {p.is_primary && (
                      <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                        responsável
                      </span>
                    )}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    {[
                      p.phone_e164,
                      p.email,
                      p.document_number
                        ? `${p.document_type ?? "Documento"} ${documentoMascarado(p.document_number)}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
            ))}
        </div>
      ))}

      <ItensDaEstadia itens={itens} onMudou={recarregarItem} />

      <div className="flex items-center gap-2 text-sm">
        <FileSignature className="h-4 w-4 shrink-0 text-muted-foreground" />
        {comPdf.length === 0 ? (
          <span className="text-xs text-muted-foreground">Sem contrato assinado.</span>
        ) : (
          comPdf.map((t) => <BotaoBaixarTermo key={t.id} termo={t} compacto />)
        )}
      </div>
    </div>
  );
}

const STATUS: Record<ItemRelatado["status"], string> = { novo: "Novo", visto: "Visto", resolvido: "Resolvido" };

export function ItensDaEstadia({
  itens, onMudou,
}: {
  itens: ItemRelatado[];
  onMudou: (id: string, status: ItemRelatado["status"]) => void;
}) {
  const [ocupado, setOcupado] = useState<string | null>(null);

  const mudar = useCallback(async (i: ItemRelatado, status: ItemRelatado["status"]) => {
    setOcupado(i.id);
    const { error } = await supabase.rpc("item_quebrado_status", { _id: i.id, _status: status });
    setOcupado(null);
    if (error) return toast.error("Não consegui atualizar. Tente de novo.");
    onMudou(i.id, status);
  }, [onMudou]);

  if (itens.length === 0) return null;

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        <PackageX className="h-3.5 w-3.5" aria-hidden /> Itens quebrados relatados ({itens.length})
      </p>
      {itens.map((i) => (
        <article key={i.id} className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-words text-sm font-semibold">{i.item}</p>
            <span
              className={cn(
                "shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                i.fora_do_prazo ? "border-warning/40 bg-warning/10 text-warning" : "border-success/40 bg-success/10 text-success",
              )}
            >
              {i.fora_do_prazo ? "Fora do prazo" : "No prazo"}
            </span>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{i.descricao}</p>
          <p className="text-xs text-muted-foreground">
            Relatado em {dataHora(i.reportado_em)} · 2h {baseDoPrazo(i)}, até {dataHora(i.prazo_limite)}
          </p>
          {i.fotos_apagadas_em && (
            <p className="text-xs text-muted-foreground">
              Fotos apagadas em {dataHora(i.fotos_apagadas_em)} (guardamos por 30 dias).
            </p>
          )}
          {i.fotos.length > 0 && (
            <ul className="grid grid-cols-3 gap-2">
              {i.fotos.map((f) => (
                <li key={f}>
                  <FotoDoRelato caminho={f} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{STATUS[i.status]}</span>
            {i.status === "novo" && (
              <button type="button" disabled={ocupado === i.id} onClick={() => mudar(i, "visto")}
                className="min-h-[40px] text-xs font-medium text-primary hover:underline disabled:opacity-60">
                Marcar como visto
              </button>
            )}
            {i.status !== "resolvido" && (
              <button type="button" disabled={ocupado === i.id} onClick={() => mudar(i, "resolvido")}
                className="min-h-[40px] text-xs font-medium text-primary hover:underline disabled:opacity-60">
                Marcar como resolvido
              </button>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

/** Foto privada: link temporário (5 min) gerado só para quem tem direito (dono do imóvel). */
function FotoDoRelato({ caminho }: { caminho: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    supabase.storage.from("itens-quebrados").createSignedUrl(caminho, 300).then(({ data, error }) => {
      if (!vivo) return;
      if (error || !data?.signedUrl) setFalhou(true);
      else setUrl(data.signedUrl);
    });
    return () => {
      vivo = false;
    };
  }, [caminho]);

  if (falhou) return <span className="text-[11px] text-muted-foreground">Foto indisponível</span>;
  if (!url) return <div className="aspect-square animate-pulse rounded-lg bg-muted" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" aria-label="Abrir foto">
      <img src={url} alt="Foto do item" className="aspect-square w-full rounded-lg object-cover" loading="lazy" />
    </a>
  );
}
