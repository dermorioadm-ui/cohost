import { useCallback, useEffect, useState } from "react";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/api";
import { lerValor, reais } from "@/lib/precos";
import { cn } from "@/lib/utils";

/**
 * Frigobar do apartamento físico (cópias do anúncio dividem o mesmo estoque).
 * Confirmar consumo só baixa o estoque: nada é cobrado do hóspede.
 */
interface Item { id: string; nome: string; preco: number; quantidade: number; estoque_minimo: number }
interface Contado { item_id: string; nome: string; preco: number; esperado: number; contado: number }
interface Pendente { id: string; checkout_date: string; itens: Contado[] }
interface Mov { id: number; nome: string; tipo: "entrada" | "consumo" | "ajuste"; delta: number; criado_em: string; observacao: string | null }
interface Estado { itens: Item[]; pendentes: Pendente[]; movimentos: Mov[] }

const TIPO = { entrada: "Entrada", consumo: "Consumo", ajuste: "Ajuste" };
const VAZIO = { id: null as string | null, nome: "", preco: "", minimo: "0", quantidade: "0" };
const inteiro = (t: string) => (/^\d{1,3}$/.test(t.trim()) ? Number(t) : null);
/** Preço aceita zero (cortesia). */
const lerPreco = (t: string) => (/^0+([.,]0{1,2})?$/.test(t.trim()) ? 0 : lerValor(t));

export function FrigobarImovel({ propertyId, onMudou }: { propertyId: string; onMudou?: (tem: boolean) => void }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [form, setForm] = useState<typeof VAZIO | null>(null);
  const [mov, setMov] = useState<{ item: Item; tipo: Mov["tipo"]; qtd: string; obs: string } | null>(null);
  const [consumo, setConsumo] = useState<Record<string, string>>({});

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("frigobar_estado", { _property_id: propertyId });
    if (error || !data) return setFalhou(true);
    setFalhou(false);
    setEstado(data as Estado);
    onMudou?.((data as Estado).itens.length > 0);
  }, [propertyId, onMudou]);
  useEffect(() => { void carregar(); }, [carregar]);

  const rodar = async (nome: string, args: Record<string, unknown>, ok: string) => {
    setOcupado(true);
    const { error } = await supabase.rpc(nome, args);
    setOcupado(false);
    if (error) {
      toast.error(error.code === "23505" ? "Já existe um item com esse nome."
        : error.code === "23514" ? "O estoque não pode ficar negativo."
        : "Não consegui salvar. Tente de novo.");
      return false;
    }
    toast.success(ok);
    await carregar();
    return true;
  };

  if (falhou) {
    return (
      <section className="rounded-xl glass-card p-5">
        <p className="text-sm text-muted-foreground">Não consegui carregar o frigobar.</p>
        <Button variant="outline" className="mt-3 min-h-[44px]" onClick={() => void carregar()}>Tentar de novo</Button>
      </section>
    );
  }
  if (!estado) return <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;

  const salvarItem = async () => {
    if (!form) return;
    const preco = lerPreco(form.preco), minimo = inteiro(form.minimo), quantidade = inteiro(form.quantidade);
    if (!form.nome.trim()) return toast.error("Dê um nome ao item.");
    if (preco === null) return toast.error("Digite o preço, por exemplo 8,50.");
    if (minimo === null || quantidade === null) return toast.error("Quantidade precisa ser de 0 a 999.");
    if (await rodar("frigobar_item_salvar", {
      _property_id: propertyId, _id: form.id, _nome: form.nome.trim(), _preco: preco, _minimo: minimo, _quantidade: quantidade,
    }, "Item salvo.")) setForm(null);
  };

  const salvarMov = async () => {
    if (!mov) return;
    const q = inteiro(mov.qtd);
    if (q === null || (q === 0 && mov.tipo !== "ajuste")) return toast.error("Digite a quantidade.");
    if (await rodar("frigobar_movimentar", {
      _property_id: propertyId, _id: mov.item.id, _tipo: mov.tipo, _quantidade: q, _obs: mov.obs.trim() || null,
    }, "Estoque atualizado.")) setMov(null);
  };

  const falta = (c: Contado) => Math.max(0, c.esperado - c.contado);
  const valorConsumo = (p: Pendente, c: Contado) => consumo[`${p.id}:${c.item_id}`] ?? String(falta(c));
  const confirmar = async (p: Pendente) => {
    const itens: Record<string, number> = {};
    for (const c of p.itens) {
      const n = inteiro(valorConsumo(p, c));
      if (n === null || n > falta(c)) return toast.error(`${c.nome}: o consumo vai de 0 a ${falta(c)}.`);
      itens[c.item_id] = n;
    }
    await rodar("frigobar_confirmar", { _id: p.id, _consumo: itens }, "Consumo confirmado e estoque atualizado.");
  };

  return (
    <div className="space-y-4">
      {estado.pendentes.map((p) => (
        <section key={p.id} className="space-y-3 rounded-xl border border-warning/40 glass-card p-5">
          <h2 className="font-semibold">Conferência da saída de {p.checkout_date.split("-").reverse().join("/")}</h2>
          <p className="text-xs text-muted-foreground">
            Confirme o que o hóspede consumiu. O restante da diferença vira ajuste. Nada é cobrado automaticamente.
          </p>
          {p.itens.map((c) => (
            <div key={c.item_id} className="flex items-center justify-between gap-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-medium">{c.nome}</p>
                <p className="text-xs text-muted-foreground">Tinha {c.esperado}, contou {c.contado} · {reais(c.preco)}</p>
              </div>
              {falta(c) > 0 && (
                <Input aria-label={`Consumo de ${c.nome}`} inputMode="numeric" className="h-11 w-20 text-center"
                  value={valorConsumo(p, c)} onChange={(e) => setConsumo((v) => ({ ...v, [`${p.id}:${c.item_id}`]: e.target.value }))} />
              )}
            </div>
          ))}
          <p className="text-sm font-semibold">
            Total consumido: {reais(p.itens.reduce((s, c) => s + (inteiro(valorConsumo(p, c)) ?? 0) * Number(c.preco), 0))}
          </p>
          <Button className="min-h-[44px] w-full" disabled={ocupado} onClick={() => confirmar(p)}>Confirmar consumo</Button>
        </section>
      ))}

      <section className="space-y-3 rounded-xl glass-card p-5">
        <div>
          <h2 className="font-semibold">Itens do frigobar</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            A lista, com quantidade e preço, entra no contrato que o hóspede assina.
          </p>
        </div>
        {estado.itens.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Nenhum item cadastrado</p>}
        {estado.itens.map((i) => (
          <article key={i.id} className="space-y-1 rounded-xl border border-border p-3">
            <div className="flex items-center gap-1">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{i.nome} · {reais(i.preco)}</p>
                <p className={cn("text-xs", i.quantidade <= i.estoque_minimo ? "text-warning" : "text-muted-foreground")}>
                  {i.quantidade} em estoque{i.quantidade <= i.estoque_minimo ? ` · repor (mínimo ${i.estoque_minimo})` : ""}
                </p>
              </div>
              <button type="button" aria-label={`Editar ${i.nome}`} className="flex h-11 w-11 items-center justify-center text-muted-foreground"
                onClick={() => setForm({ id: i.id, nome: i.nome, preco: Number(i.preco).toFixed(2).replace(".", ","), minimo: String(i.estoque_minimo), quantidade: "0" })}>
                <Pencil className="h-4 w-4" />
              </button>
              <button type="button" aria-label={`Remover ${i.nome}`} disabled={ocupado} className="flex h-11 w-11 items-center justify-center text-muted-foreground"
                onClick={() => window.confirm(`Remover ${i.nome}?`) && void rodar("frigobar_item_arquivar", { _property_id: propertyId, _id: i.id }, "Item removido.")}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            {mov?.item.id === i.id ? (
              <div className="space-y-2 pt-1">
                <div className="flex gap-2">
                  {(["entrada", "consumo", "ajuste"] as const).map((t) => (
                    <button key={t} type="button" aria-pressed={mov.tipo === t} onClick={() => setMov({ ...mov, tipo: t })}
                      className={cn("min-h-[40px] flex-1 rounded-full border text-xs", mov.tipo === t ? "border-primary text-primary" : "border-border text-muted-foreground")}>
                      {TIPO[t]}
                    </button>
                  ))}
                </div>
                <Input aria-label="Quantidade" inputMode="numeric" className="h-11" value={mov.qtd}
                  placeholder={mov.tipo === "ajuste" ? "Quantos existem de verdade" : "Quantidade"} onChange={(e) => setMov({ ...mov, qtd: e.target.value })} />
                <Input aria-label="Observação" className="h-11" maxLength={300} value={mov.obs} placeholder="Observação (opcional)" onChange={(e) => setMov({ ...mov, obs: e.target.value })} />
                <div className="flex gap-2">
                  <Button className="min-h-[44px] flex-1" disabled={ocupado} onClick={salvarMov}>Salvar</Button>
                  <Button variant="ghost" className="min-h-[44px]" onClick={() => setMov(null)}>Cancelar</Button>
                </div>
              </div>
            ) : (
              <button type="button" className="min-h-[40px] text-sm font-medium text-primary"
                onClick={() => setMov({ item: i, tipo: "entrada", qtd: "", obs: "" })}>Movimentar estoque</button>
            )}
          </article>
        ))}

        {form ? (
          <div className="space-y-3 rounded-xl border border-border p-3">
            <div className="space-y-1.5">
              <Label htmlFor="fb-nome">Item</Label>
              <Input id="fb-nome" maxLength={80} className="h-12" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
            </div>
            <div className={cn("grid gap-2", form.id ? "grid-cols-2" : "grid-cols-3")}>
              <div className="space-y-1.5"><Label htmlFor="fb-preco">Preço</Label>
                <Input id="fb-preco" inputMode="decimal" className="h-12" value={form.preco} onChange={(e) => setForm({ ...form, preco: e.target.value })} /></div>
              {!form.id && <div className="space-y-1.5"><Label htmlFor="fb-qtd">Quantidade</Label>
                <Input id="fb-qtd" inputMode="numeric" className="h-12" value={form.quantidade} onChange={(e) => setForm({ ...form, quantidade: e.target.value })} /></div>}
              <div className="space-y-1.5"><Label htmlFor="fb-min">Mínimo</Label>
                <Input id="fb-min" inputMode="numeric" className="h-12" value={form.minimo} onChange={(e) => setForm({ ...form, minimo: e.target.value })} /></div>
            </div>
            <div className="flex gap-2">
              <Button className="min-h-[44px] flex-1" disabled={ocupado} onClick={salvarItem}>Salvar item</Button>
              <Button variant="ghost" className="min-h-[44px]" onClick={() => setForm(null)}>Cancelar</Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" className="min-h-[44px] w-full" onClick={() => setForm(VAZIO)}>Adicionar item</Button>
        )}
      </section>

      {estado.movimentos.length > 0 && (
        <section className="space-y-2 rounded-xl glass-card p-5">
          <h2 className="font-semibold">Últimas movimentações</h2>
          {estado.movimentos.map((m) => (
            <div key={m.id} className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{TIPO[m.tipo]} · {m.nome}{m.observacao ? ` · ${m.observacao}` : ""}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {m.delta > 0 ? "+" : ""}{m.delta} · {new Date(m.criado_em).toLocaleDateString("pt-BR")}
              </span>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
