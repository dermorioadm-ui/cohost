import { useEffect, useState } from "react";
import { FileSignature, Loader2, UserRound } from "lucide-react";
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
  guest_people: Pessoa[];
}

/** Só os 4 últimos caracteres: o dono se localiza sem a tela virar ficha completa. */
export const documentoMascarado = (n: string | null) =>
  !n ? "" : n.length <= 4 ? n : `••••${n.slice(-4)}`;

const dataHora = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function ReservaDetalhe({ reservationId }: { reservationId: string }) {
  const [estado, setEstado] = useState<"carregando" | "erro" | "pronto">("carregando");
  const [cadastros, setCadastros] = useState<Cadastro[]>([]);
  const [termos, setTermos] = useState<TermoAssinado[]>([]);

  useEffect(() => {
    let vivo = true;
    setEstado("carregando");
    (async () => {
      const { data, error } = await supabase
        .from("guest_registrations")
        .select(
          "id, term_accepted_at, guest_people(id, full_name, email, phone_e164, document_type, document_number, is_primary)",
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
      if (!vivo) return;
      setCadastros(regs);
      setTermos(todos);
      setEstado("pronto");
    })();
    return () => {
      vivo = false;
    };
  }, [reservationId]);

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
