import { useEffect, useState } from "react";
import { Refrigerator } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/lib/api";

/**
 * Contagem do frigobar pela diarista. Ela não vê preço nem o estoque esperado:
 * conta o que está lá. Some quando o apartamento não tem frigobar.
 */
interface Estado { enviada: boolean; confirmada: boolean; itens: Array<{ id: string; nome: string; contado: number | null }> }

export function ConferirFrigobar({ taskId }: { taskId: string }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [contagem, setContagem] = useState<Record<string, string>>({});
  const [enviando, setEnviando] = useState(false);
  const [versao, setVersao] = useState(0);

  useEffect(() => {
    let vivo = true;
    supabase.rpc("frigobar_da_limpeza", { _task: taskId }).then(({ data, error }) => {
      if (!vivo) return;
      setFalhou(Boolean(error));
      if (error || !data) return;
      const e = data as Estado;
      setEstado(e);
      setContagem(Object.fromEntries(e.itens.map((i) => [i.id, i.contado === null ? "" : String(i.contado)])));
    });
    return () => { vivo = false; };
  }, [taskId, versao]);

  if (falhou) {
    return (
      <button type="button" className="mt-3 min-h-[44px] w-full text-sm text-muted-foreground underline" onClick={() => setVersao((v) => v + 1)}>
        Não consegui abrir o frigobar. Tentar de novo
      </button>
    );
  }
  if (!estado || estado.itens.length === 0) return null;
  if (estado.confirmada) return <p className="mt-3 text-center text-sm text-success">Frigobar conferido</p>;

  const enviar = async () => {
    const nums: Record<string, number> = {};
    for (const i of estado.itens) {
      if (!/^\d{1,3}$/.test((contagem[i.id] ?? "").trim())) return toast.error(`Conte quantos restam de ${i.nome}. Se acabou, coloque 0.`);
      nums[i.id] = Number(contagem[i.id]);
    }
    setEnviando(true);
    const { error } = await supabase.rpc("frigobar_conferir", { _task: taskId, _contagem: nums });
    setEnviando(false);
    if (error) return toast.error("Não consegui enviar a contagem. Tente de novo.");
    toast.success("Contagem enviada.");
    setAberto(false);
    setVersao((v) => v + 1);
  };

  return (
    <div className="mt-3 rounded-xl border border-border">
      <button type="button" aria-expanded={aberto} onClick={() => setAberto((v) => !v)}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 px-3 text-sm font-medium">
        <Refrigerator className="h-4 w-4" aria-hidden />
        {estado.enviada ? "Frigobar contado (corrigir)" : "Conferir frigobar"}
      </button>
      {aberto && (
        <div className="space-y-2 border-t border-border p-3">
          <p className="text-xs text-muted-foreground">Quantos restam de cada um?</p>
          {estado.itens.map((i) => (
            <label key={i.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">{i.nome}</span>
              <Input inputMode="numeric" className="h-12 w-20 text-center" value={contagem[i.id] ?? ""}
                onChange={(e) => setContagem((c) => ({ ...c, [i.id]: e.target.value }))} />
            </label>
          ))}
          <Button className="min-h-[48px] w-full" disabled={enviando} onClick={enviar}>Enviar contagem</Button>
        </div>
      )}
    </div>
  );
}
