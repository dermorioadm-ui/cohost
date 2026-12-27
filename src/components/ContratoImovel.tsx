import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Loader2, Lock, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  mover, mudou, numeroNoContrato, problemaDoContrato, type Clausula,
} from "@/lib/contrato";

/**
 * Contrato do hóspede, por imóvel.
 *
 * Sem contrato próprio publicado, o imóvel usa o termo padrão da plataforma.
 * O dono edita só as CLÁUSULAS; identificação dos hóspedes, consentimento de
 * imagem e assinatura são blocos fixos (aparecem aqui, travados). Nada vale
 * para o hóspede antes de PUBLICAR, e contrato já assinado nunca muda.
 */

interface Bloco { titulo: string; texto: string }
interface Estado {
  padrao: { titulo: string; clausulas: Clausula[]; fixos: Record<"identificacao" | "imagem" | "assinatura", Bloco> };
  rascunho: { titulo: string; clausulas: Clausula[]; atualizado_em: string } | null;
  publicado: { id: string; numero: number; titulo: string; clausulas: Clausula[]; corpo: string; publicado_em: string } | null;
  historico: Array<{ id: string; numero: number; status: string; origem: string; publicado_em: string; arquivado_em: string | null }>;
}

const data = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function ContratoImovel({ propertyId, onMudou }: { propertyId: string; onMudou?: (temProprio: boolean) => void }) {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [titulo, setTitulo] = useState("");
  const [clausulas, setClausulas] = useState<Clausula[]>([]);
  const [salvo, setSalvo] = useState<{ titulo: string; clausulas: Clausula[] } | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data: d, error } = await supabase.rpc("contrato_estado", { _property_id: propertyId });
    if (error || !d) {
      setFalhou(true);
      return;
    }
    const e = d as Estado;
    setFalhou(false);
    setEstado(e);
    onMudou?.(Boolean(e.publicado));
    if (e.rascunho) {
      const base = { titulo: e.rascunho.titulo, clausulas: e.rascunho.clausulas };
      setTitulo(base.titulo);
      setClausulas(base.clausulas);
      setSalvo(base);
    } else {
      setSalvo(null);
    }
    setPrevia(null);
  }, [propertyId, onMudou]);

  useEffect(() => {
    setEstado(null);
    void carregar();
  }, [carregar]);

  const rodar = async (chave: string, fn: () => PromiseLike<{ error: { message: string } | null }>, ok: string) => {
    setOcupado(chave);
    const { error } = await fn();
    setOcupado(null);
    if (error) {
      toast.error("Não consegui concluir. Tente de novo.");
      return false;
    }
    toast.success(ok);
    await carregar();
    return true;
  };

  if (falhou) {
    return (
      <section className="rounded-xl glass-card p-5">
        <p className="text-sm text-muted-foreground">Não consegui carregar o contrato deste imóvel.</p>
        <Button variant="outline" size="sm" className="mt-3 min-h-[44px]" onClick={() => void carregar()}>
          Tentar de novo
        </Button>
      </section>
    );
  }
  if (!estado) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const editando = Boolean(salvo);
  const sujo = salvo ? mudou(salvo, { titulo, clausulas }) : false;
  const problema = editando ? problemaDoContrato(titulo, clausulas) : null;
  const fixos = estado.padrao.fixos;

  const salvar = () =>
    rodar("salvar", () => supabase.rpc("contrato_rascunho_salvar", {
      _property_id: propertyId, _titulo: titulo, _clausulas: clausulas,
    }), "Rascunho salvo.");

  const ver = async () => {
    if (sujo && !(await salvar())) return;
    setOcupado("previa");
    const { data: d, error } = await supabase.rpc("contrato_previa", { _property_id: propertyId });
    setOcupado(null);
    if (error || !d) return toast.error("Não consegui montar a prévia.");
    setPrevia((d as { corpo: string }).corpo);
  };

  const publicar = async () => {
    if (problema) return toast.error(problema);
    if (sujo && !(await salvar())) return;
    if (!window.confirm(
      "Publicar este contrato? A partir de agora, os novos hóspedes deste imóvel assinam esta versão. Quem já assinou não muda.",
    )) return;
    await rodar("publicar", () => supabase.rpc("contrato_publicar", { _property_id: propertyId }), "Contrato publicado.");
  };

  const restaurarPadrao = async () => {
    if (!window.confirm(
      "Voltar ao contrato padrão? O contrato próprio sai do ar e o rascunho é descartado. O histórico fica guardado e quem já assinou não muda.",
    )) return;
    await rodar("padrao", () => supabase.rpc("contrato_restaurar_padrao", { _property_id: propertyId }), "O imóvel voltou ao contrato padrão.");
  };

  const mexer = (i: number, patch: Partial<Clausula>) =>
    setClausulas((l) => l.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <div className="space-y-4">
      <section className="space-y-2 rounded-xl glass-card p-5">
        <h2 className="font-semibold">Contrato do hóspede</h2>
        <p className="text-sm text-muted-foreground">
          {estado.publicado
            ? `Valendo: contrato próprio, versão ${estado.publicado.numero}, publicado em ${data(estado.publicado.publicado_em)}.`
            : "Valendo: contrato padrão da plataforma. Crie um contrato próprio se este imóvel tem regras diferentes."}
        </p>
        <p className="text-xs text-muted-foreground">
          Quem já assinou continua com o texto que assinou. Hóspedes em inglês ou espanhol veem o
          contrato próprio em português, com um aviso (não há tradução automática).
        </p>

        {!editando && (
          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <Button className="min-h-[44px]" disabled={ocupado !== null}
              onClick={() => rodar("novo", () => supabase.rpc("contrato_rascunho_salvar", { _property_id: propertyId }),
                "Rascunho criado. Edite e publique quando estiver pronto.")}>
              {ocupado === "novo" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {estado.publicado ? "Editar (cria um rascunho)" : "Criar contrato próprio"}
            </Button>
            {estado.publicado && (
              <Button variant="outline" className="min-h-[44px]" disabled={ocupado !== null} onClick={restaurarPadrao}>
                Restaurar contrato padrão
              </Button>
            )}
          </div>
        )}
      </section>

      {editando && (
        <section className="space-y-4 rounded-xl glass-card p-5">
          <div className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
            Rascunho: ainda não vale para os hóspedes. Só vale depois de <b>Publicar</b>.
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-muted-foreground">Nome do contrato</span>
            <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={160}
              className="h-12 w-full rounded-xl border border-border bg-surface px-3 text-sm" />
          </label>

          <FixoView n={1} bloco={fixos.identificacao} />

          {clausulas.map((c, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-border p-3">
              <div className="flex items-center gap-2">
                <span className="w-6 shrink-0 text-center text-xs font-bold text-muted-foreground">{numeroNoContrato(i)}</span>
                <input value={c.titulo} onChange={(e) => mexer(i, { titulo: e.target.value })}
                  placeholder="Título da cláusula" aria-label={`Título da cláusula ${numeroNoContrato(i)}`}
                  className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm font-medium" />
              </div>
              <textarea value={c.texto} onChange={(e) => mexer(i, { texto: e.target.value })}
                rows={5} placeholder="Texto da cláusula" aria-label={`Texto da cláusula ${numeroNoContrato(i)}`}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm leading-relaxed" />
              <div className="flex gap-1">
                <IconBtn label="Subir" disabled={i === 0} onClick={() => setClausulas((l) => mover(l, i, -1))}><ArrowUp className="h-4 w-4" /></IconBtn>
                <IconBtn label="Descer" disabled={i === clausulas.length - 1} onClick={() => setClausulas((l) => mover(l, i, 1))}><ArrowDown className="h-4 w-4" /></IconBtn>
                <IconBtn label="Remover cláusula" onClick={() => setClausulas((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></IconBtn>
              </div>
            </div>
          ))}

          <Button variant="outline" className="min-h-[44px] w-full"
            onClick={() => setClausulas((l) => [...l, { titulo: "", texto: "" }])}>
            <Plus className="mr-2 h-4 w-4" /> Adicionar cláusula
          </Button>

          <FixoView n={clausulas.length + 2} bloco={fixos.imagem} />
          <FixoView n={clausulas.length + 3} bloco={fixos.assinatura} />

          {problema && <p className="text-xs text-destructive">{problema}</p>}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" className="min-h-[44px]" disabled={ocupado !== null || !sujo || Boolean(problema)} onClick={salvar}>
              {ocupado === "salvar" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar rascunho
            </Button>
            <Button variant="outline" className="min-h-[44px]" disabled={ocupado !== null || Boolean(problema)} onClick={ver}>
              {ocupado === "previa" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Ver prévia
            </Button>
            <Button className="min-h-[44px]" disabled={ocupado !== null || Boolean(problema)} onClick={publicar}>
              {ocupado === "publicar" && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Publicar
            </Button>
            <Button variant="ghost" className="min-h-[44px]" disabled={ocupado !== null}
              onClick={() => window.confirm("Descartar o rascunho?") &&
                rodar("descartar", () => supabase.rpc("contrato_rascunho_descartar", { _property_id: propertyId }), "Rascunho descartado.")}>
              Descartar rascunho
            </Button>
          </div>

          {previa && (
            <div className="rounded-xl border border-border bg-surface">
              <p className="border-b border-border px-3 py-2 text-xs font-semibold">Prévia: é assim que o hóspede e o PDF mostram</p>
              <p className="max-h-80 overflow-y-auto whitespace-pre-wrap px-3 py-3 text-xs leading-relaxed text-muted-foreground">{previa}</p>
            </div>
          )}
        </section>
      )}

      {estado.historico.length > 0 && (
        <section className="space-y-2 rounded-xl glass-card p-5">
          <h3 className="text-sm font-semibold">Versões anteriores</h3>
          {estado.historico.map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-3 text-sm">
              <span className={cn(h.status === "publicado" && "font-semibold")}>
                Versão {h.numero} · {h.status === "publicado" ? "valendo" : "arquivada"} · {data(h.publicado_em)}
              </span>
              <Button variant="ghost" size="sm" className="min-h-[40px]" disabled={ocupado !== null || editando}
                title={editando ? "Publique ou descarte o rascunho atual primeiro" : undefined}
                onClick={() => rodar("base", () => supabase.rpc("contrato_versao_para_rascunho", { _property_id: propertyId, _versao_id: h.id }),
                  "Versão copiada para um novo rascunho.")}>
                Usar como base
              </Button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function FixoView({ n, bloco }: { n: number; bloco: Bloco }) {
  return (
    <details className="rounded-xl border border-dashed border-border bg-muted/30">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 px-3 text-xs font-semibold">
        <Lock className="h-3.5 w-3.5 text-muted-foreground" />
        {n}. {bloco.titulo} <span className="font-normal text-muted-foreground">· bloco fixo, não editável</span>
      </summary>
      <p className="whitespace-pre-wrap border-t border-border px-3 py-3 text-xs leading-relaxed text-muted-foreground">{bloco.texto}</p>
    </details>
  );
}

function IconBtn({ label, children, ...rest }: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...rest}
      className="flex h-11 w-11 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-secondary disabled:opacity-40">
      {children}
    </button>
  );
}
