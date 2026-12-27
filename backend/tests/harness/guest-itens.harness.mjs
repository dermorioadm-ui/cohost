// Roda a Edge Function REAL guest-itens (esbuild + Node) contra a COPIA do banco.
// Não precisa de Deno: só simula Deno.env/Deno.serve e troca o transporte (db-stub.mjs).
//   node backend/tests/harness/guest-itens.harness.mjs        (container: HARNESS_DB_CONTAINER, padrão hp-scratch)
// Cria linhas de teste na cópia e apaga tudo no fim.
import { build } from "esbuild";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { psql, storageLog } from "./db-stub.mjs";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "../../supabase/functions");
const tmp = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "harness-"));
const stub = path.join(aqui, "db-stub.mjs");

const plug = { name: "db", setup(b) {
  b.onResolve({ filter: /_shared\/lib\/db\.ts$/ }, () => ({ path: stub }));
} };
const bundle = async (entrada, saida) => {
  await build({ entryPoints: [entrada], outfile: saida, bundle: true, platform: "node", format: "esm", plugins: [plug], logLevel: "error", external: ["node:*"] });
  return saida;
};

let handlerFn;
globalThis.Deno = { env: { get: () => undefined }, serve: (fn) => { handlerFn = fn; } };
await import(pathToFileURL(await bundle(path.join(raiz, "guest-itens/index.ts"), path.join(tmp, "guest-itens.mjs"))));
const registry = await import(pathToFileURL(await bundle(path.join(raiz, "_shared/email-templates/registry.ts"), path.join(tmp, "registry.mjs"))));

let falhas = 0;
const ok = (c, m) => { if (c) console.log("ok:", m); else { falhas++; console.log("FALHOU:", m); } };
const chamar = async (token, body, extra = {}) => {
  const h = { "content-type": "application/json", ...extra };
  if (token) h["x-guest-token"] = token;
  const res = await handlerFn(new Request("http://x/guest-itens", { method: "POST", headers: h, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const JPG = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 1, 2, 3]).toString("base64");
const FALSA = "data:image/jpeg;base64," + Buffer.from("<html>nao sou imagem</html>").toString("base64");
const sql = (s) => { const r = psql(s); if (r.error) throw new Error(r.error.message); return r.out; };

// ---- dados de teste (apagados no fim) ----------------------------------------------
const base = sql(`select g.property_id||'|'||g.term_version_id from guest_registrations g order by created_at desc limit 1`).split("|");
const [prop, termo] = base;
const reg = (ini, fim) => sql(`insert into guest_registrations (property_id, checkin_date, checkout_date, term_version_id)
  values ('${prop}', current_date + ${ini}, current_date + ${fim}, '${termo}') returning id`).split("\n")[0];
const sessao = (r, tok, expira = "now() + interval '1 day'") => sql(`insert into guest_sessions (property_id, registration_id, token_hash, guest_name, expires_at)
  values ('${prop}', '${r}', public.hash_token('${tok}'), 'Hospede Teste', ${expira}) returning id`);
const rAtual = reg(-1, 2);   // estadia em andamento, sem "Cheguei" ainda (previsto = ontem 15h => 2h ja passaram)
const rFutura = reg(5, 8);
const rAtualB = reg(-1, 2);
sessao(rAtual, "tok-atual"); sessao(rFutura, "tok-futura"); sessao(rAtualB, "tok-b"); sessao(rAtual, "tok-expirado", "now() - interval '1 hour'");
const criados = [rAtual, rFutura, rAtualB];

try {
  // 1. autorização
  ok((await chamar(null, { acao: "estado" })).status === 401, "sem token: 401");
  ok((await chamar("tok-inexistente", { acao: "estado" })).status === 401, "token inexistente: 401");
  ok((await chamar("tok-expirado", { acao: "estado" })).status === 401, "sessão expirada: 401");
  ok((await handlerFn(new Request("http://x", { method: "GET" }))).status === 400, "GET recusado");
  ok((await chamar("tok-atual", { acao: "x" })).status === 400, "ação inválida: 400");

  // 2. estado antes do Cheguei: base = check-in previsto
  let e = await chamar("tok-atual", { acao: "estado" });
  ok(e.status === 200 && e.body.base === "checkin_previsto" && e.body.chegada_em === null && e.body.itens.length === 0, "estado: sem Cheguei, base = check-in previsto");

  // 3. Cheguei antes do dia do check-in: recusado
  const antes = await chamar("tok-futura", { acao: "cheguei" });
  ok(antes.status === 400, "Cheguei antes do check-in: 400 com mensagem");

  // 4. relato SEM Cheguei, passadas mais de 2h do previsto: aceito e fora do prazo
  const fotos2 = [JPG, JPG];
  const tarde = await chamar("tok-atual", { acao: "relatar", item: "Espelho do banheiro", descricao: "Trincado", fotos: fotos2 });
  ok(tarde.status === 200 && tarde.body.fora_do_prazo === true, "relato atrasado (sem Cheguei): aceito e fora_do_prazo=true");
  const guardadas = [...storageLog.objetos.keys()].filter((k) => k.includes(tarde.body.id));
  ok(guardadas.length === 2 && guardadas.every((k) => k.startsWith(`itens-quebrados/${prop}/${tarde.body.id}/`)), "2 fotos guardadas em <imovel>/<relato>/n.jpg");
  const linha = JSON.parse(sql(`select to_jsonb(i) from itens_quebrados i where id='${tarde.body.id}'`));
  ok(linha.registration_id === rAtual && linha.prazo_base === "checkin_previsto" && linha.fotos.length === 2 && linha.fora_do_prazo, "relato gravado e ligado à estadia");
  ok(Math.abs(new Date(linha.reportado_em) - Date.now()) < 60000, "horário do relato é o do servidor");

  // 5. Cheguei: registra, é idempotente
  const c1 = await chamar("tok-atual", { acao: "cheguei" });
  const c2 = await chamar("tok-atual", { acao: "cheguei" });
  ok(c1.status === 200 && c1.body.ja_registrada === false && c1.body.base === "cheguei", "Cheguei registrado");
  ok(c2.body.ja_registrada === true && c2.body.chegada_em === c1.body.chegada_em, "segundo Cheguei não muda o horário");

  // 6. relato logo depois do Cheguei: no prazo
  const cedo = await chamar("tok-atual", { acao: "relatar", item: "Cadeira", descricao: "Perna quebrada", fotos: [] });
  ok(cedo.status === 200 && cedo.body.fora_do_prazo === false, "relato logo após o Cheguei: no prazo");

  // 7. aviso ao anfitrião foi enfileirado e o e-mail renderiza
  const n = JSON.parse(sql(`select coalesce(jsonb_agg(to_jsonb(n)), '[]') from notifications n where entity='itens_quebrados' and entity_id in ('${tarde.body.id}','${cedo.body.id}')`));
  ok(n.length === 2 && n.every((x) => x.template === "item-quebrado" && x.channel === "email" && x.to_email), "2 avisos de e-mail enfileirados ao dono");
  const atrasada = n.find((x) => x.entity_id === tarde.body.id);
  const mail = registry.renderEmail("item-quebrado", atrasada.payload, "pt");
  ok(mail.subject.startsWith("[Fora do prazo] Item quebrado") && mail.html.includes("Espelho do banheiro") && mail.html.includes("FORA DO PRAZO"), "e-mail do relato atrasado diz FORA DO PRAZO");
  const mailOk = registry.renderEmail("item-quebrado", n.find((x) => x.entity_id === cedo.body.id).payload, "pt");
  ok(!mailOk.subject.includes("Fora do prazo") && mailOk.html.includes("No prazo"), "e-mail do relato no prazo não alarma");
  const xss = registry.renderEmail("item-quebrado", { ...atrasada.payload, item: "<script>x</script>" }, "pt");
  ok(!xss.html.includes("<script>x</script>"), "e-mail escapa HTML do hóspede");

  // 8. validações: foto falsa, vazio, muitas fotos
  const antesObj = storageLog.objetos.size;
  const falsa = await chamar("tok-atual", { acao: "relatar", item: "X", descricao: "Y", fotos: [JPG, FALSA] });
  ok(falsa.status === 400 && storageLog.objetos.size === antesObj, "foto que não é imagem: 400 e nada fica guardado");
  ok((await chamar("tok-atual", { acao: "relatar", item: "", descricao: "Y" })).status === 400, "item vazio: 400");
  ok((await chamar("tok-atual", { acao: "relatar", item: "X", descricao: "Y", fotos: Array(6).fill(JPG) })).status === 400, "6 fotos: 400");
  ok((await chamar("tok-atual", { acao: "relatar", item: "X", descricao: "Y" }, { "content-length": String(20 * 1024 * 1024) })).status === 400, "corpo gigante: 400 antes de ler");

  // 9. isolamento: outro hóspede (outra estadia) não vê relatos
  e = await chamar("tok-b", { acao: "estado" });
  ok(e.body.itens.length === 0, "outra estadia não vê os relatos desta");
  e = await chamar("tok-atual", { acao: "estado" });
  ok(e.body.itens.length === 2 && e.body.chegada_em, "a própria estadia vê os 2 relatos e o Cheguei");

  // 10. limite por estadia: foto enviada e depois removida quando o banco recusa
  for (let i = 0; i < 18; i++) sql(`select item_quebrado_registrar(gen_random_uuid(), '${rAtual}', 'i${i}', 'd', '[]', null)`);
  const antes2 = storageLog.objetos.size;
  const lim = await chamar("tok-atual", { acao: "relatar", item: "21o", descricao: "d", fotos: [JPG] });
  ok(lim.status === 429, "21o relato da estadia: 429");
  ok(storageLog.objetos.size === antes2, "foto do relato recusado foi removida do bucket (sem lixo)");

  // 11. não mexeu em assinaturas
  ok(sql(`select count(*) from assinaturas where created_at > now() - interval '5 minutes'`) === "0", "nenhuma assinatura criada/alterada");
} finally {
  for (const r of criados) {
    sql(`delete from notifications where entity='itens_quebrados' and entity_id in (select id::text from itens_quebrados where registration_id='${r}')`);
    sql(`delete from itens_quebrados where registration_id='${r}'`);
    sql(`delete from guest_sessions where registration_id='${r}'`);
    sql(`delete from guest_registrations where id='${r}'`);
  }
  console.log("limpeza feita; sobraram na cópia:", sql(`select count(*) from itens_quebrados`), "relatos de teste");
}
console.log(falhas === 0 ? "TODOS OS CASOS PASSARAM" : `${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
