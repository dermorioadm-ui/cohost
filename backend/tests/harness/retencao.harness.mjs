// Roda o job-retencao REAL contra a CÓPIA: fotos de item quebrado somem 30 dias após o relato.
//   node backend/tests/harness/retencao.harness.mjs
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { psql, storageLog } from "./db-stub.mjs";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "../../supabase/functions");
const tmp = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "harness-"));
await build({ entryPoints: [path.join(raiz, "job-retencao/index.ts")], outfile: path.join(tmp, "ret.mjs"), bundle: true, platform: "node",
  format: "esm", logLevel: "error", external: ["node:*"],
  plugins: [{ name: "db", setup(b) { b.onResolve({ filter: /_shared\/lib\/db\.ts$/ }, () => ({ path: path.join(aqui, "db-stub.mjs") })); } }] });
let h; globalThis.Deno = { env: { get: () => undefined }, serve: (f) => { h = f; } };
await import(pathToFileURL(path.join(tmp, "ret.mjs")));
let falhas = 0; const ok = (c, m) => { if (c) console.log("ok:", m); else { falhas++; console.log("FALHOU:", m); } };
const sql = (s) => { const r = psql(s); if (r.error) throw new Error(r.error.message); return r.out; };

const [prop, termo] = sql(`select g.property_id||'|'||g.term_version_id from guest_registrations g limit 1`).split("|");
const reg = sql(`insert into guest_registrations (property_id, checkin_date, checkout_date, term_version_id) values ('${prop}', current_date-60, current_date-57, '${termo}') returning id`).split("\n")[0];
const novo = (dias, foto) => {
  const id = sql(`select gen_random_uuid()`);
  const caminho = `${prop}/${id}/1.jpg`;
  sql(`insert into itens_quebrados (id, property_id, registration_id, guest_name, item, descricao, fotos, reportado_em, previsto_em, prazo_base, prazo_limite, fora_do_prazo)
       values ('${id}','${prop}','${reg}','H','Cadeira ${dias}d','Quebrada', '${JSON.stringify(foto ? [caminho] : [])}'::jsonb, now() - interval '${dias} days', now() - interval '${dias} days', 'checkin_previsto', now() - interval '${dias} days' + interval '2 hours', false)`);
  if (foto) storageLog.objetos.set(`itens-quebrados/${caminho}`, { tamanho: 3 });
  return { id, caminho };
};
const chamar = async () => (await h(new Request("http://x/job-retencao", { method: "POST", headers: { "x-cron-secret": "x" }, body: "{}" }))).json();
const antiga = novo(31, true), limite = novo(29, true), semFoto = novo(40, false);
try {
  const r = await chamar();
  ok(r.fotos_itens === 1, "job apagou 1 foto (a de 31 dias)");
  ok(!storageLog.objetos.has(`itens-quebrados/${antiga.caminho}`), "arquivo de 31 dias removido do bucket");
  ok(storageLog.objetos.has(`itens-quebrados/${limite.caminho}`), "foto de 29 dias continua guardada");
  const a = JSON.parse(sql(`select to_jsonb(i) from itens_quebrados i where id='${antiga.id}'`));
  ok(a.fotos.length === 0 && a.fotos_apagadas_em && a.item === "Cadeira 31d" && a.descricao === "Quebrada" && a.fora_do_prazo === false, "relato antigo mantém texto, prazo e marca; só as fotos saem");
  const l = JSON.parse(sql(`select to_jsonb(i) from itens_quebrados i where id='${limite.id}'`));
  ok(l.fotos.length === 1 && l.fotos_apagadas_em === null, "relato de 29 dias intacto");
  const sf = JSON.parse(sql(`select to_jsonb(i) from itens_quebrados i where id='${semFoto.id}'`));
  ok(sf.fotos_apagadas_em !== null, "relato antigo sem foto só recebe o carimbo (não é reprocessado)");
  const r2 = await chamar();
  ok(r2.fotos_itens === 0, "segunda execução não faz nada (idempotente)");
  // a regra do banco continua protegendo o resto
  let barrou = false; try { sql(`update itens_quebrados set descricao='x' where id='${antiga.id}'`); } catch { barrou = true; }
  ok(barrou, "depois da retenção o relato continua imutável");
} finally {
  sql(`delete from itens_quebrados where registration_id='${reg}'; delete from guest_registrations where id='${reg}'`);
  console.log("limpeza ok; relatos de teste restantes:", sql(`select count(*) from itens_quebrados`));
}
console.log(falhas ? `${falhas} FALHA(S)` : "TODOS OS CASOS PASSARAM"); process.exit(falhas ? 1 : 0);
