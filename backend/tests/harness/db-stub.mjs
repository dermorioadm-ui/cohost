// Substitui _shared/lib/db.ts só no harness: fala com o Postgres da CÓPIA (docker exec psql)
// e guarda uploads em memória. As FUNÇÕES SQL são as reais; só o transporte é simulado.
import { spawnSync } from "node:child_process";

const CONTAINER = process.env.HARNESS_DB_CONTAINER || "hp-scratch";

export function psql(sql) {
  const r = spawnSync("docker", ["exec", "-i", CONTAINER, "psql", "-U", "supabase_admin", "-d", "postgres", "-At", "-q",
    "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"], { input: sql, encoding: "utf8" });
  if (r.status !== 0) {
    const m = /ERROR:\s+(\w{5}):\s+(.*)/.exec(r.stderr || "");
    return { error: { code: m?.[1] ?? "XX000", message: m?.[2] ?? r.stderr } };
  }
  return { out: r.stdout.trim() };
}

const lit = (v) => {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "object") return `$j$${JSON.stringify(v)}$j$::jsonb`;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return `$q$${String(v)}$q$`;
};
const SETOF = new Set(["resolve_guest_session", "item_prazo", "claim_notifications"]);

// globalThis: a função é empacotada com a PRÓPRIA cópia deste arquivo; o estado precisa ser compartilhado.
export const storageLog = (globalThis.__storageLog ??= { objetos: new Map(), removidos: [] });

export function admin() {
  return {
    async rpc(nome, args = {}) {
      const a = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ");
      const sql = SETOF.has(nome)
        ? `select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.${nome}(${a}) t`
        : `select coalesce(to_jsonb(public.${nome}(${a})), 'null'::jsonb)`;
      const r = psql(sql);
      if (r.error) return { data: null, error: r.error };
      return { data: JSON.parse(r.out), error: null };
    },
    from(tabela) {
      const q = { cols: "*", where: [], order: null, lim: null, ins: null, upd: null, nulls: [], lts: [] };
      const run = async () => {
        if (q.upd) {
          const w = q.where.map(([c, v]) => `${c} = ${lit(v)}`).join(" and ");
          const r = psql(`update public.${tabela} set ${Object.entries(q.upd).map(([k, v]) => `${k} = ${lit(v)}`).join(", ")} where ${w}`);
          return r.error ? { data: null, error: r.error } : { data: null, error: null };
        }
        if (q.ins) {
          if (Array.isArray(q.ins)) {
            const linhas = [];
            for (const row of q.ins) {
              const k = Object.keys(row);
              const x = psql(`insert into public.${tabela} (${k.join(",")}) values (${k.map((c) => lit(row[c])).join(",")}) returning to_jsonb(${tabela}.*)`);
              if (x.error) return { data: null, error: x.error };
              linhas.push(JSON.parse(x.out.split("\n")[0]));
            }
            return { data: linhas, error: null };
          }
          const ks = Object.keys(q.ins);
          const r = psql(`insert into public.${tabela} (${ks.join(",")}) values (${ks.map((k) => lit(q.ins[k])).join(",")}) returning to_jsonb(${tabela}.*)`);
          if (r.error) return { data: null, error: r.error };
          return { data: [JSON.parse(r.out.split("\n")[0])], error: null };
        }
        const conds = [...q.where.map(([c, v]) => `${c} = ${lit(v)}`), ...q.nulls.map((c) => `${c} is null`), ...(q.nnulls ?? []).map((c) => `${c} is not null`), ...q.lts.map(([c, v]) => c.includes(".")
          ? `registration_id in (select id from public.${c.split(".")[0]} where ${c.split(".")[1]} < ${lit(v)})` // embed !inner simulado (so o caso do job-retencao)
          : `${c} < ${lit(v)}`)];
        for (const [c, op, v] of q.cmp ?? []) conds.push(`${c} ${op} ${lit(v)}`);
        const w = conds.length ? " where " + conds.join(" and ") : "";
        if (q.head) {
          const n = psql(`select count(*) from public.${tabela}${w}`);
          return n.error ? { data: null, error: n.error } : { data: null, count: Number(n.out), error: null };
        }
        const o = q.order ? ` order by ${q.order[0]} ${q.order[1] ? "asc" : "desc"}` : "";
        const l = q.lim ? ` limit ${q.lim}` : "";
        const r = psql(`select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select ${q.cols} from public.${tabela}${w}${o}${l}) t`);
        if (r.error) return { data: null, error: r.error };
        return { data: JSON.parse(r.out), error: null };
      };
      const b = {
        gte(c, v) { (q.cmp ??= []).push([c, ">=", v]); return b; },
        lte(c, v) { (q.cmp ??= []).push([c, "<=", v]); return b; },
        select(c, o) { if (o?.head) q.head = true; q.cols = c.replace(/,?\s*[a-z_]+!inner\([^)]*\)/g, ""); return b; },
        insert(row) { q.ins = row; return b; },
        update(row) { q.upd = row; return b; },
        not(c, op, v) { if (op === "is" && v === null) q.nnulls = [...(q.nnulls ?? []), c]; return b; },
        is(c, v) { if (v === null) q.nulls.push(c); return b; },
        lt(c, v) { q.lts.push([c, v]); return b; },
        async single() { const r = await run(); return { data: r.data?.[0] ?? null, error: r.error ?? (r.data?.[0] ? null : { message: "sem linha" }) }; },
        eq(c, v) { q.where.push([c, v]); return b; },
        order(c, { ascending = true } = {}) { q.order = [c, ascending]; return b; },
        limit(n) { q.lim = n; return b; },
        async maybeSingle() { const r = await run(); return { data: r.data?.[0] ?? null, error: r.error }; },
        then(ok, ko) { return run().then(ok, ko); },
      };
      return b;
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, bytes, opts) {
            storageLog.objetos.set(`${bucket}/${path}`, { tamanho: bytes.length, tipo: opts?.contentType, bytes });
            return { error: null };
          },
          async createSignedUrl(path) { return { data: { signedUrl: `http://stub/${bucket}/${path}` }, error: null }; },
          async remove(paths) {
            for (const p of paths) { storageLog.objetos.delete(`${bucket}/${p}`); storageLog.removidos.push(`${bucket}/${p}`); }
            return { error: null };
          },
        };
      },
    },
  };
}
export const asUser = () => { throw new Error("asUser nao usado no guest-itens"); };
export const appToday = () => new Date().toISOString().slice(0, 10);
export const addDays = (d, n) => d;
export const requireCron = () => {};
// Sessão do anfitrião no harness: "Bearer <uuid>".
export const requireUser = async (req) => ({ id: (req.headers.get("authorization") ?? "").replace("Bearer ", ""), email: null, role: "owner" });
