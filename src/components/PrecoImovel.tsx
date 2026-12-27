import { useCallback, useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/api";
import { MAX_CONCORRENTES, lerValor, reais, validarLink } from "@/lib/precos";

/**
 * Etapa Preço: faixa do anfitrião, concorrentes e sugestões por data.
 * Aprovar aqui só registra a decisão — não muda preço em canal nenhum.
 */
interface Link { id: string; url: string }
interface Sugestao {
  id: string; data: string; valor_sugerido: number; valor_final: number | null; motivo: string;
  status: "pendente" | "aprovada" | "editada" | "recusada";
}
const STATUS = { pendente: "Pendente", aprovada: "Aprovada", editada: "Editada", recusada: "Recusada" };
const dia = (iso: string) => iso.split("-").reverse().join("/");
const hoje = () => new Date().toLocaleDateString("en-CA");

export function PrecoImovel({ propertyId, onMudou }: { propertyId: string; onMudou?: (ok: boolean) => void }) {
  const [estado, setEstado] = useState<"carregando" | "erro" | "pronto">("carregando");
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [links, setLinks] = useState<Link[]>([]);
  const [novo, setNovo] = useState("");
  const [sugestoes, setSugestoes] = useState<Sugestao[]>([]);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    const [c, l, s] = await Promise.all([
      supabase.from("precos_config").select("preco_min, preco_max").eq("property_id", propertyId).maybeSingle(),
      supabase.from("precos_concorrentes").select("id, url").eq("property_id", propertyId).order("criado_em"),
      supabase.from("precos_sugestoes").select("id, data, valor_sugerido, valor_final, motivo, status")
        .eq("property_id", propertyId).gte("data", hoje()).order("data").limit(120),
    ]);
    if (c.error || l.error || s.error) return setEstado("erro");
    const cfg = c.data as { preco_min: number; preco_max: number } | null;
    if (cfg) {
      setMin(Number(cfg.preco_min).toFixed(2).replace(".", ","));
      setMax(Number(cfg.preco_max).toFixed(2).replace(".", ","));
    }
    onMudou?.(Boolean(cfg));
    setLinks((l.data ?? []) as Link[]);
    setSugestoes((s.data ?? []) as Sugestao[]);
    setEstado("pronto");
  }, [propertyId, onMudou]);

  useEffect(() => { void carregar(); }, [carregar]);

  const rodar = async (fn: () => PromiseLike<{ error: { code?: string } | null }>, ok: string) => {
    setOcupado(true);
    const { error } = await fn();
    setOcupado(false);
    if (error) {
      toast.error(
        error.code === "23505" ? "Esse concorrente já está na lista."
          : error.code === "54000" ? `O limite é de ${MAX_CONCORRENTES} concorrentes.`
          : "Não consegui salvar. Tente de novo.",
      );
      return false;
    }
    toast.success(ok);
    return true;
  };

  const salvarFaixa = async () => {
    const a = lerValor(min), b = lerValor(max);
    if (a === null || b === null) return toast.error("Preencha o preço mínimo e o máximo.");
    if (b < a) return toast.error("O preço máximo precisa ser maior que o mínimo.");
    if (await rodar(() => supabase.from("precos_config").upsert({
      property_id: propertyId, preco_min: a, preco_max: b, atualizado_em: new Date().toISOString(),
    }), "Faixa de preço salva.")) onMudou?.(true);
  };

  const incluir = async () => {
    const v = validarLink(novo);
    if ("erro" in v) return toast.error(v.erro);
    if (await rodar(() => supabase.from("precos_concorrentes").insert({ property_id: propertyId, url: v.url }), "Concorrente incluído.")) {
      setNovo("");
      await carregar();
    }
  };

  const remover = async (id: string) => {
    if (await rodar(() => supabase.from("precos_concorrentes").delete().eq("id", id), "Concorrente removido.")) {
      setLinks((l) => l.filter((x) => x.id !== id));
    }
  };

  const decidir = async (s: Sugestao, acao: "aprovar" | "recusar") => {
    const valor = acao === "aprovar" && valores[s.id] !== undefined ? lerValor(valores[s.id]) : Number(s.valor_sugerido);
    if (valor === null) return toast.error("Digite um valor válido.");
    if (await rodar(() => supabase.rpc("preco_decidir", {
      _id: s.id, _acao: acao, _valor: acao === "aprovar" ? valor : null,
    }), acao === "aprovar" ? "Decisão salva. Mude o preço no Airbnb." : "Sugestão recusada.")) await carregar();
  };

  if (estado === "carregando") {
    return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  }
  if (estado === "erro") {
    return (
      <section className="rounded-xl glass-card p-5">
        <p className="text-sm text-muted-foreground">Não consegui carregar os preços deste imóvel.</p>
        <Button variant="outline" className="mt-3 min-h-[44px]" onClick={() => void carregar()}>Tentar de novo</Button>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-xl glass-card p-5">
        <div>
          <h2 className="font-semibold">Faixa de preço da diária</h2>
          <p className="mt-1 text-sm text-muted-foreground">Nenhuma sugestão sai desta faixa.</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="preco-min">Mínimo (R$)</Label>
            <Input id="preco-min" inputMode="decimal" value={min} onChange={(e) => setMin(e.target.value)} className="h-12" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="preco-max">Máximo (R$)</Label>
            <Input id="preco-max" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} className="h-12" />
          </div>
        </div>
        <Button className="min-h-[44px] w-full" disabled={ocupado} onClick={salvarFaixa}>Salvar faixa</Button>
      </section>

      <section className="space-y-3 rounded-xl glass-card p-5">
        <div>
          <h2 className="font-semibold">Concorrentes ({links.length} de {MAX_CONCORRENTES})</h2>
          <p className="mt-1 text-sm text-muted-foreground">Links de anúncios parecidos com o seu, do Airbnb, Booking ou Vrbo.</p>
        </div>
        {links.map((l) => (
          <div key={l.id} className="flex items-center gap-2 rounded-xl border border-border pl-3">
            <span className="min-w-0 flex-1 truncate text-sm">{l.url.replace(/^https:\/\/(www\.)?/, "")}</span>
            <button type="button" aria-label="Remover concorrente" disabled={ocupado} onClick={() => remover(l.id)}
              className="flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        {links.length < MAX_CONCORRENTES && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="Link do concorrente" type="url" value={novo} placeholder="https://www.airbnb.com.br/rooms/..."
              onChange={(e) => setNovo(e.target.value)} className="h-12" />
            <Button variant="outline" className="min-h-[48px]" disabled={ocupado || !novo.trim()} onClick={incluir}>Incluir</Button>
          </div>
        )}
      </section>

      <section className="space-y-3 rounded-xl glass-card p-5">
        <h2 className="font-semibold">Sugestões por data</h2>
        <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning">
          Aprovar aqui não altera o preço no Airbnb. Depois de aprovar, mude o valor no anúncio.
        </p>
        {sugestoes.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma sugestão ainda</p>
        ) : sugestoes.map((s) => (
          <article key={s.id} className="space-y-2 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold">{dia(s.data)} · {reais(s.valor_final ?? s.valor_sugerido)}</p>
              <span className="text-xs text-muted-foreground">{STATUS[s.status]}</span>
            </div>
            <p className="break-words text-sm text-muted-foreground">{s.motivo}</p>
            {s.status === "editada" && <p className="text-xs text-muted-foreground">Sugerido: {reais(s.valor_sugerido)}</p>}
            {s.status === "pendente" && (
              <div className="flex flex-wrap gap-2">
                <Input aria-label={`Valor para ${dia(s.data)}`} inputMode="decimal" className="h-11 w-28"
                  value={valores[s.id] ?? Number(s.valor_sugerido).toFixed(2).replace(".", ",")}
                  onChange={(e) => setValores((v) => ({ ...v, [s.id]: e.target.value }))} />
                <Button className="min-h-[44px]" disabled={ocupado} onClick={() => decidir(s, "aprovar")}>Aprovar</Button>
                <Button variant="outline" className="min-h-[44px]" disabled={ocupado} onClick={() => decidir(s, "recusar")}>Recusar</Button>
              </div>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}
