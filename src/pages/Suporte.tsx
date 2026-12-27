import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, Loader2, Paperclip, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/lib/api";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";

/** Suporte: a mesma tela serve o anfitrião e, com `equipe`, o admin. */
interface Chamado { id: string; owner_id: string; property_id: string | null; assunto: string; status: "aberto" | "respondido" | "resolvido"; atualizado_em: string }
interface Mensagem { id: string; autor: "anfitriao" | "equipe" | "agente"; texto: string; anexos: string[]; criado_em: string }

const STATUS = { aberto: "Aberto", respondido: "Respondido", resolvido: "Resolvido" };
const AUTOR = { anfitriao: "Anfitrião", equipe: "Equipe HospedePay", agente: "Assistente HospedePay" };
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

/** Primeiro problema dos anexos, ou null. */
export function problemaDosAnexos(arquivos: Array<{ type: string; size: number }>): string | null {
  if (arquivos.length > 5) return "Envie no máximo 5 anexos.";
  if (arquivos.some((a) => !TIPOS[a.type])) return "Só aceitamos foto (JPG, PNG, WebP) ou PDF.";
  if (arquivos.some((a) => a.size > 10 * 1024 * 1024)) return "Cada anexo pode ter até 10 MB.";
  return null;
}

async function subir(ownerId: string, arquivos: File[]): Promise<string[]> {
  const caminhos: string[] = [];
  for (const a of arquivos) {
    const caminho = `${ownerId}/${crypto.randomUUID()}.${TIPOS[a.type]}`;
    const { error } = await supabase.storage.from("suporte-anexos").upload(caminho, a, { contentType: a.type });
    if (error) throw new Error("Não consegui enviar o anexo. Tente de novo.");
    caminhos.push(caminho);
  }
  return caminhos;
}

export default function Suporte({ equipe = false }: { equipe?: boolean }) {
  const { user } = useAuth();
  const [chamados, setChamados] = useState<Chamado[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [imoveis, setImoveis] = useState<Record<string, string>>({});
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [aberto, setAberto] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);
  const [filtro, setFiltro] = useState<"pendentes" | "todos">(equipe ? "pendentes" : "todos");

  const carregar = useCallback(async () => {
    if (!user) return;
    let q = supabase.from("suporte_chamados").select("id, owner_id, property_id, assunto, status, atualizado_em");
    // O admin que também é anfitrião vê aqui só os dele; os dos outros ficam na tela da equipe.
    if (!equipe) q = q.eq("owner_id", user.id);
    let p = supabase.from("properties").select("id, name");
    if (!equipe) p = p.eq("owner_id", user.id).is("archived_at", null);
    const [c, i] = await Promise.all([q.order("atualizado_em", { ascending: false }).limit(200), p]);
    if (c.error) return setFalhou(true);
    const lista = (c.data ?? []) as Chamado[];
    setFalhou(false);
    setChamados(lista);
    setImoveis(Object.fromEntries(((i.data ?? []) as Array<{ id: string; name: string }>).map((x) => [x.id, x.name])));
    if (equipe && lista.length) {
      const { data } = await supabase.from("profiles").select("user_id, full_name").in("user_id", [...new Set(lista.map((x) => x.owner_id))]);
      setNomes(Object.fromEntries(((data ?? []) as Array<{ user_id: string; full_name: string | null }>).map((x) => [x.user_id, x.full_name ?? ""])));
    }
  }, [user, equipe]);
  useEffect(() => { void carregar(); }, [carregar]);

  if (falhou) {
    return (
      <div className="rounded-xl glass-card p-5">
        <p className="text-sm text-muted-foreground">Não consegui carregar os chamados.</p>
        <Button variant="outline" className="mt-3 min-h-[44px]" onClick={() => void carregar()}>Tentar de novo</Button>
      </div>
    );
  }
  if (!chamados) return <div className="flex justify-center py-20"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const atual = chamados.find((c) => c.id === aberto);
  if (atual) {
    return <Conversa chamado={atual} equipe={equipe} onMudou={carregar} onVoltar={() => setAberto(null)}
      sub={[equipe ? nomes[atual.owner_id] : "", atual.property_id ? imoveis[atual.property_id] : ""].filter(Boolean).join(" · ")} />;
  }

  if (novo && user) {
    return <NovoChamado ownerId={user.id} imoveis={imoveis} onVoltar={() => setNovo(false)}
      onAberto={async (id) => { await carregar(); setNovo(false); setAberto(id); }} />;
  }

  const visiveis = filtro === "todos" ? chamados : chamados.filter((c) => c.status === "aberto");
  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-lg font-bold">Suporte</h1>
        <p className="text-sm text-muted-foreground">{equipe ? "Chamados dos anfitriões." : "Fale com a equipe do HospedePay."}</p>
      </header>
      {equipe ? (
        <div className="flex gap-2">
          {(["pendentes", "todos"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filtro === f} onClick={() => setFiltro(f)}
              className={cn("min-h-[44px] rounded-full border px-4 text-sm", filtro === f ? "border-primary text-primary" : "border-border text-muted-foreground")}>
              {f === "pendentes" ? "Esperando resposta" : "Todos"}
            </button>
          ))}
        </div>
      ) : <Button className="min-h-[48px] w-full" onClick={() => setNovo(true)}>Abrir chamado</Button>}
      {visiveis.length === 0 ? (
        <p className="rounded-xl glass-card px-4 py-10 text-center text-sm text-muted-foreground">
          {equipe && filtro === "pendentes" ? "Nenhum chamado esperando resposta" : "Nenhum chamado ainda"}
        </p>
      ) : visiveis.map((c) => (
        <button key={c.id} type="button" onClick={() => setAberto(c.id)} className="w-full rounded-xl glass-card p-4 text-left">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0 break-words font-medium">{c.assunto}</p>
            <span className={cn("shrink-0 text-xs", c.status === "aberto" ? "text-warning" : c.status === "respondido" ? "text-success" : "text-muted-foreground")}>{STATUS[c.status]}</span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {[equipe ? nomes[c.owner_id] : "", c.property_id ? imoveis[c.property_id] : "", quando(c.atualizado_em)].filter(Boolean).join(" · ")}
          </p>
        </button>
      ))}
    </div>
  );
}

function Voltar({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" aria-label="Voltar" onClick={onClick} className="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground">
      <ChevronLeft className="h-5 w-5" />
    </button>
  );
}

function Anexar({ arquivos, onChange }: { arquivos: File[]; onChange: (a: File[]) => void }) {
  return (
    <div className="space-y-2">
      {arquivos.map((a, i) => (
        <div key={i} className="flex items-center justify-between rounded-lg border border-border pl-3 text-xs">
          <span className="min-w-0 truncate">{a.name}</span>
          <button type="button" aria-label={`Remover ${a.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center"
            onClick={() => onChange(arquivos.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
        </div>
      ))}
      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-medium text-primary">
        <Paperclip className="h-4 w-4" aria-hidden /> Anexar foto ou PDF
        <input type="file" multiple accept={Object.keys(TIPOS).join(",")} className="sr-only" onChange={(e) => {
          const lista = [...arquivos, ...Array.from(e.target.files ?? [])];
          e.target.value = "";
          const p = problemaDosAnexos(lista);
          if (p) toast.error(p); else onChange(lista);
        }} />
      </label>
    </div>
  );
}

function NovoChamado({ ownerId, imoveis, onVoltar, onAberto }: { ownerId: string; imoveis: Record<string, string>; onVoltar: () => void; onAberto: (id: string) => Promise<void> }) {
  const [assunto, setAssunto] = useState("");
  const [texto, setTexto] = useState("");
  const [imovel, setImovel] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [enviando, setEnviando] = useState(false);

  const enviar = async () => {
    if (assunto.trim().length < 3) return toast.error("Escreva o assunto.");
    if (!texto.trim()) return toast.error("Conte o que aconteceu.");
    setEnviando(true);
    try {
      const anexos = await subir(ownerId, arquivos);
      const { data, error } = await supabase.rpc("suporte_abrir", { _assunto: assunto.trim(), _texto: texto.trim(), _property_id: imovel || null, _anexos: anexos });
      if (error) throw new Error("Não consegui abrir o chamado. Tente de novo.");
      toast.success("Chamado aberto.");
      await onAberto(data as string);
    } catch (e) {
      toast.error((e as Error).message);
      setEnviando(false);
    }
  };

  return (
    <div className="space-y-4">
      <header className="flex items-center gap-1"><Voltar onClick={onVoltar} /><h1 className="text-lg font-bold">Novo chamado</h1></header>
      <div className="space-y-4 rounded-xl glass-card p-5">
        <div className="space-y-1.5"><Label htmlFor="sup-assunto">Assunto</Label>
          <Input id="sup-assunto" maxLength={120} className="h-12" value={assunto} onChange={(e) => setAssunto(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="sup-imovel">Imóvel (opcional)</Label>
          <select id="sup-imovel" value={imovel} onChange={(e) => setImovel(e.target.value)} className="h-12 w-full rounded-xl border border-border bg-surface px-3 text-sm">
            <option value="">Nenhum em especial</option>
            {Object.entries(imoveis).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select></div>
        <div className="space-y-1.5"><Label htmlFor="sup-texto">O que aconteceu?</Label>
          <Textarea id="sup-texto" rows={5} maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)} /></div>
        <Anexar arquivos={arquivos} onChange={setArquivos} />
        <Button className="min-h-[48px] w-full" disabled={enviando} onClick={enviar}>{enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Enviar</Button>
      </div>
    </div>
  );
}

function Conversa({ chamado, equipe, sub, onMudou, onVoltar }: { chamado: Chamado; equipe: boolean; sub: string; onMudou: () => Promise<void>; onVoltar: () => void }) {
  const [msgs, setMsgs] = useState<Mensagem[] | null>(null);
  const [texto, setTexto] = useState("");
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [ocupado, setOcupado] = useState(false);

  const ler = useCallback(async () => {
    const { data, error } = await supabase.from("suporte_mensagens").select("id, autor, texto, anexos, criado_em").eq("chamado_id", chamado.id).order("criado_em");
    if (error) return void toast.error("Não consegui atualizar a conversa.");
    setMsgs((data ?? []) as Mensagem[]);
  }, [chamado.id]);
  useEffect(() => {
    void ler();
    const t = setInterval(() => { if (!document.hidden) void ler(); }, 20_000);
    return () => clearInterval(t);
  }, [ler]);

  const enviar = async () => {
    if (!texto.trim()) return toast.error("Escreva a mensagem.");
    setOcupado(true);
    try {
      const anexos = await subir(chamado.owner_id, arquivos);
      const { error } = await supabase.rpc("suporte_responder", { _chamado: chamado.id, _texto: texto.trim(), _anexos: anexos, _como_equipe: equipe });
      if (error) throw new Error("Não consegui enviar. Tente de novo.");
      setTexto(""); setArquivos([]);
      await Promise.all([ler(), onMudou()]);
    } catch (e) { toast.error((e as Error).message); }
    setOcupado(false);
  };
  const mudarStatus = async () => {
    setOcupado(true);
    const { error } = await supabase.rpc("suporte_status", { _chamado: chamado.id, _status: chamado.status === "resolvido" ? "aberto" : "resolvido" });
    if (error) toast.error("Não consegui mudar o status."); else await onMudou();
    setOcupado(false);
  };
  const abrirAnexo = async (caminho: string) => {
    const { data, error } = await supabase.storage.from("suporte-anexos").createSignedUrl(caminho, 120, { download: true });
    if (error || !data) return toast.error("Não consegui abrir o anexo.");
    window.location.href = data.signedUrl;
  };

  return (
    <div className="space-y-4">
      <header className="flex items-center gap-1">
        <Voltar onClick={onVoltar} />
        <div className="min-w-0 flex-1">
          <h1 className="break-words font-semibold">{chamado.assunto}</h1>
          <p className="text-xs text-muted-foreground">{[STATUS[chamado.status], sub].filter(Boolean).join(" · ")}</p>
        </div>
        <Button variant="outline" size="sm" className="min-h-[44px] shrink-0" disabled={ocupado} onClick={mudarStatus}>
          {chamado.status === "resolvido" ? "Reabrir" : "Resolver"}
        </Button>
      </header>
      {!msgs ? <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div> : msgs.map((m) => {
        const minha = equipe ? m.autor !== "anfitriao" : m.autor === "anfitriao";
        return (
          <div key={m.id} className={cn("flex", minha ? "justify-end" : "justify-start")}>
            <div className="max-w-[85%] rounded-2xl glass-card px-4 py-3 text-sm">
              <p className="mb-1 text-[11px] text-muted-foreground">{AUTOR[m.autor]} · {quando(m.criado_em)}</p>
              <p className="whitespace-pre-wrap break-words">{m.texto}</p>
              {m.anexos.map((a, i) => (
                <button key={a} type="button" onClick={() => abrirAnexo(a)} className="mt-1 flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-primary">
                  <Paperclip className="h-4 w-4" aria-hidden /> Anexo {i + 1}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <div className="space-y-2 rounded-xl glass-card p-4">
        <Textarea aria-label="Mensagem" rows={3} maxLength={4000} value={texto} placeholder="Escreva sua mensagem" onChange={(e) => setTexto(e.target.value)} />
        <Anexar arquivos={arquivos} onChange={setArquivos} />
        <Button className="min-h-[48px] w-full" disabled={ocupado} onClick={enviar}>Enviar</Button>
      </div>
    </div>
  );
}
