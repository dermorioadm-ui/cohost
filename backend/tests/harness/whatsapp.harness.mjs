// Roda as funções REAIS guest-register, job-process-outbox, whatsapp-webhook, whatsapp-responder e guest-chat contra a CÓPIA do banco,
// com o SDK real da Anthropic e o pdf-lib real. Só a REDE é simulada (Meta e Anthropic): nada sai daqui.
//   mkdir /tmp/pdfh && cd /tmp/pdfh && npm i pdf-lib@1.17.1 pdfjs-dist@3.11.174 @anthropic-ai/sdk@0.72
//   HARNESS_MODULES=/tmp/pdfh/node_modules node backend/tests/harness/whatsapp.harness.mjs
import { build } from "esbuild";
import crypto from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { psql, storageLog } from "./db-stub.mjs";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "../../supabase/functions");
const mods = process.env.HARNESS_MODULES || "/tmp/pdfh/node_modules";
const tmp = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "harness-"));
const envs = { WHATSAPP_PHONE_NUMBER_ID: "111", WHATSAPP_ACCESS_TOKEN: "teste", WHATSAPP_VERIFY_TOKEN: "vv", ANTHROPIC_API_KEY: "teste" };
let servido;
globalThis.Deno = { env: { get: (k) => envs[k] }, serve: (fn) => { servido = fn; } };
const carregar = async (nome) => {
  const saida = path.join(tmp, `${nome}.mjs`);
  await build({ entryPoints: [path.join(raiz, nome, "index.ts")], outfile: saida, bundle: true, platform: "node", format: "esm", logLevel: "error", external: ["node:*"], nodePaths: [mods],
    plugins: [{ name: "r", setup(b) {
      b.onResolve({ filter: /_shared\/lib\/db\.ts$|^\.\/db\.ts$/ }, () => ({ path: path.join(aqui, "db-stub.mjs") }));
      b.onResolve({ filter: /^npm:/ }, (a) => b.resolve(a.path.replace(/^npm:/, "").replace(/(.)@.*$/, "$1"), { resolveDir: mods, kind: "import-statement" }));
    } }] });
  await import(pathToFileURL(saida));
  return servido;
};
const f = {};
for (const n of ["guest-register", "job-process-outbox", "whatsapp-webhook", "whatsapp-responder", "guest-chat"]) f[n] = await carregar(n);

// ---- rede simulada -----------------------------------------------------------
const meta = []; const ia = []; const fora = [];
let respostaIA = "Pode sim!"; let iaFora = false; let metaFora = false;
globalThis.fetch = async (url, init) => {
  const u = String(url?.url ?? url);
  if (u.startsWith("https://graph.facebook.com/")) {
    meta.push({ u, ...JSON.parse(init.body) });
    if (metaFora) return Response.json({ error: { code: 1, message: "fora" } }, { status: 500 });
    return Response.json({ messages: [{ id: `wamid.saida${meta.length}-${Date.now()}` }] });
  }
  if (u.startsWith("https://api.anthropic.com/")) {
    ia.push(JSON.parse(init.body));
    if (iaFora) return Response.json({ type: "error", error: { type: "authentication_error", message: "x" } }, { status: 401 });
    const ev = [["message_start", { message: { id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ["content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } }], ["content_block_stop", { index: 0 }],
      ["content_block_start", { index: 1, content_block: { type: "text", text: "" } }], ["content_block_delta", { index: 1, delta: { type: "text_delta", text: respostaIA } }],
      ["content_block_stop", { index: 1 }], ["message_delta", { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }], ["message_stop", {}]];
    return new Response(ev.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
  }
  fora.push(u);
  return Response.json({ id: "x" });
};

let falhas = 0;
const ok = (c, m) => { if (c) console.log("ok:", m); else { falhas++; console.log("FALHOU:", m); } };
const sql = (s) => { const r = psql(s); if (r.error) throw new Error(r.error.message); return r.out; };
const post = async (nome, corpo, headers = {}) => {
  const r = await f[nome](new Request(`http://x/${nome}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) }));
  const t = await r.text(); let b; try { b = JSON.parse(t); } catch { b = t; }
  return { status: r.status, body: b };
};
const assinar = (raw, s) => "sha256=" + crypto.createHmac("sha256", s).update(raw).digest("hex");
const evento = (value) => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "111" }, ...value } }] }] });
const seg = "segredo-teste";
const chegou = (id, from, body, extra = {}) => { const raw = evento({ messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body }, ...extra }] }); return post("whatsapp-webhook", raw, { "x-hub-signature-256": assinar(raw, seg) }); };

const [prop, dono, slug] = sql(`select id||'|'||owner_id||'|'||public_slug from properties where parent_property_id is null order by created_at limit 1`).split("|");
const antes = sql(`select jsonb_build_object('ai_config', ai_config, 'ai_prompt', ai_prompt, 'ai_enabled', ai_enabled, 'sub', (select subscription_status from profiles where user_id=owner_id)) from properties where id='${prop}'`);
const FONE = "5521987650001", SEM9 = "552187650001";
const hoje = sql(`select app_today()`), fim = sql(`select app_today()+3`);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
let reg, reserva;
try {
  sql(`update properties set ai_enabled=true, ai_config='{"lock":"4821#","wifi":"casa/abc","rules":"sem festa"}' where id='${prop}'`);
  sql(`update profiles set subscription_status='active' where user_id='${dono}'`);
  // numa transação só: se falhar, os gatilhos voltam sozinhos
  reserva = sql(`begin; alter table reservations disable trigger user;
    insert into reservations (property_id, checkin_date, checkout_date, status, external_uid) values ('${prop}','${hoje}','${fim}','confirmed','harness-${Date.now()}') returning id;
    alter table reservations enable trigger user; commit;`).split("\n").find((l) => /^[0-9a-f-]{36}$/.test(l));

  // ---- cadastro completo ----
  envs.WHATSAPP_ENABLED = "true";
  const cad = { property_slug: slug, checkin_date: hoje, checkout_date: fim, term_accepted: true, assinatura: PNG, selfie: PNG, locale: "pt", whatsapp_aceite: "wa-1",
    guests: [{ full_name: "Maria Harness", email: "maria@teste.invalid", phone: "+" + FONE, phone_ddi: "55", document_type: "cpf", document_number: "52998224725", document_photo: PNG }] };
  const mudou = await post("guest-register", { ...cad, term_hash: "velho" });
  ok(mudou.status === 409 && mudou.body.error.code === "term_changed", "contrato mudou enquanto lia: 409 e nada gravado");
  const hash = sql(`select contrato_do_imovel('${slug}','pt')->>'hash'`);
  const r = await post("guest-register", { ...cad, term_hash: hash });
  reg = r.body.registration_id;
  ok(r.status === 200 && r.body.session_token && r.body.termo_url, "cadastro completo com PDF" + (r.status === 200 ? "" : " " + JSON.stringify(r.body)));
  ok([...storageLog.objetos.keys()].some((k) => k.startsWith("termos/")), "PDF guardado");
  const g = JSON.parse(sql(`select to_jsonb(g) from guest_registrations g where id='${reg}'`));
  ok(g.whatsapp_aceite_versao === "wa-1" && g.whatsapp_aceite_em && g.term_version_id, "aceite do WhatsApp com data e versão");

  // ---- template de boas-vindas pela fila (só a nossa linha) ----
  sql(`update notifications set scheduled_for = now() + interval '1 day' where status='queued' and entity_id is distinct from '${reg}'`);
  sql(`update notifications set scheduled_for = now() + interval '1 day' where status='queued' and channel='email'`);
  await post("job-process-outbox", {});
  const tpl = meta.find((m) => m.type === "template");
  ok(tpl?.u.includes("/v27.0/111/") && tpl.to === "+" + FONE && tpl.template.name === "boas_vindas_hospede" && tpl.template.language.code === "pt_BR", "template de boas-vindas enviado");
  ok(tpl?.template.components[0].parameters.map((p) => p.text)[0] === "Maria" && tpl.template.components[0].parameters.length === 3, "variáveis na ordem: nome, imóvel, check-in");
  meta.length = 0;

  // ---- webhook: segurança ----
  const raw = evento({ messages: [] });
  ok((await post("whatsapp-webhook", raw)).status === 401, "sem WHATSAPP_APP_SECRET: recusa");
  ok((await post("whatsapp-webhook", raw, { "x-hub-signature-256": assinar(raw, "") })).status === 401, "sem segredo, nem assinatura vazia passa");
  envs.WHATSAPP_APP_SECRET = seg;
  ok((await post("whatsapp-webhook", raw, { "x-hub-signature-256": assinar(raw, "outro") })).status === 401, "assinatura errada: recusa");
  const get = (q) => f["whatsapp-webhook"](new Request(`http://x/?${q}`));
  ok((await get("hub.mode=subscribe&hub.verify_token=vv&hub.challenge=77")).status === 200, "verificação da Meta");
  envs.WHATSAPP_VERIFY_TOKEN = "";
  ok((await get("hub.mode=subscribe&hub.verify_token=&hub.challenge=77")).status === 403, "sem token configurado: verificação recusada");
  envs.WHATSAPP_ENABLED = "false";
  ok((await chegou("h0", FONE, "oi")).body.desligado === true && meta.length === 0 && sql(`select count(*) from whatsapp_entradas where wa_id='h0'`) === "0", "desligado: não grava nem responde");
  envs.WHATSAPP_ENABLED = "true";

  // ---- conversa ----
  await chegou("h1", "5511911112222", "qual a senha?");
  ok(meta.length === 1 && ia.length === 0 && !/4821|Harness/.test(JSON.stringify(meta)), "sem estadia: resposta genérica, sem IA e sem dados");
  meta.length = 0;
  await chegou("h2", SEM9, "posso usar a máquina?");
  ok(meta.length === 1 && meta[0].text.body === "Pode sim!", "titular (número sem o 9): IA responde");
  const p = ia[0];
  ok(p.model === "claude-haiku-5-5" && !("fallbacks" in p) && !("temperature" in p) && p.output_config.effort === "low" && p.max_tokens === 2000, "parâmetros do Haiku 5.5");
  ok(p.messages.length === 1 && p.messages[0].content === "posso usar a máquina?" && p.system[0].text.includes("4821#"), "pergunta uma vez só; senha liberada ao titular no dia");
  await chegou("h2", SEM9, "posso usar a máquina?");
  ok(meta.length === 1 && ia.length === 1, "reenvio da Meta não responde de novo");
  const sess = sql(`select id from guest_sessions where registration_id='${reg}' and canal='whatsapp'`);
  ok(sql(`select string_agg(role||':'||coalesce(envio_status,'-'), ',' order by created_at) from guest_messages where session_id='${sess}'`) === "user:-,assistant:sent", "pergunta e resposta gravadas");
  ok(sql(`select count(*) from whatsapp_entradas where session_id='${sess}' and processado_em is null`) === "0", "entrada marcada como tratada");
  const avisos = (m) => sql(`select count(*) from notifications where template='conversa-atencao' and entity_id='${sess}' and payload->>'motivo'='${m}'`);
  respostaIA = "[AVISAR] Vou confirmar com o anfitrião.";
  await chegou("h3", FONE, "tem berço?");
  ok(meta.at(-1).text.body === "Vou confirmar com o anfitrião." && avisos("nao_sabe") === "1", "IA não sabe: marca removida e anfitrião avisado");
  respostaIA = "Ligue já para o responsável.";
  await chegou("h4", FONE, "tem um vazamento na cozinha!");
  ok(avisos("emergencia") === "1", "emergência avisa mesmo sem a marca da IA");
  iaFora = true; await chegou("h5", FONE, "oi?"); iaFora = false;
  ok(/anfitrião/.test(meta.at(-1).text.body) && avisos("falha") === "1", "IA fora do ar: hóspede respondido e anfitrião avisado");
  await chegou("h6", FONE, "", { type: "audio", text: undefined });
  ok(/só consigo ler texto/.test(meta.at(-1).text.body) && avisos("midia") === "1", "áudio: pede texto e avisa");

  // ---- anfitrião ----
  const id1 = crypto.randomUUID();
  const auth = { authorization: `Bearer ${dono}` };
  const outro = sql(`select owner_id from properties where owner_id<>'${dono}' limit 1`);
  ok((await post("whatsapp-responder", { session_id: sess, id: crypto.randomUUID(), texto: "x" }, { authorization: `Bearer ${outro}` })).status === 404, "outro anfitrião não responde");
  let n = meta.length;
  ok((await post("whatsapp-responder", { session_id: sess, id: id1, texto: "Já estou indo" }, auth)).status === 200 && meta.length === n + 1, "anfitrião responde");
  await post("whatsapp-responder", { session_id: sess, id: id1, texto: "Já estou indo" }, auth);
  ok(meta.length === n + 1, "clique repetido não envia de novo");
  n = ia.length; await chegou("h7", FONE, "obrigado"); ok(ia.length === n, "conversa assumida: IA calada");
  metaFora = true;
  ok((await post("whatsapp-responder", { session_id: sess, id: crypto.randomUUID(), texto: "oi" }, auth)).status === 502, "Meta recusou: anfitrião vê o erro"); metaFora = false;
  ok(sql(`select count(*) from guest_messages where session_id='${sess}' and envio_status='failed'`) === "1", "falha fica registrada");
  const wamid = sql(`select provider_message_id from guest_messages where id='${id1}'`);
  const st = evento({ statuses: [{ id: wamid, status: "read", recipient_id: SEM9 }] });
  await post("whatsapp-webhook", st, { "x-hub-signature-256": assinar(st, seg) });
  ok(sql(`select envio_status from guest_messages where id='${id1}'`) === "read", "status de leitura gravado");
  sql(`update guest_sessions set wa_ultima_entrada_em=now()-interval '25 hours' where id='${sess}'`);
  ok((await post("whatsapp-responder", { session_id: sess, id: crypto.randomUUID(), texto: "oi" }, auth)).body.error?.code === "janela", "fora das 24h: recusado");
  await chegou("h8", FONE, "Parar"); ok(/não vai mais receber/.test(meta.at(-1).text.body), "parar confirmado");
  n = meta.length; await chegou("h9", FONE, "oi"); ok(meta.length === n, "depois de parar, silêncio");

  // ---- chat do link (o caso das 44 perguntas sem resposta) ----
  respostaIA = "Resposta do chat";
  const chat = await post("guest-chat", { message: "tem wifi?" }, { "x-guest-token": r.body.session_token });
  await new Promise((x) => setTimeout(x, 1500));
  ok(chat.status === 200 && String(chat.body).includes("Resposta do chat"), "chat do link responde");
  ok(sql(`select string_agg(role, ',' order by m.created_at) from guest_messages m join guest_sessions s on s.id=m.session_id where s.registration_id='${reg}' and s.canal='web'`) === "user,assistant", "e a resposta fica gravada");
  delete envs.ANTHROPIC_API_KEY;
  const semChave = await post("guest-chat", { message: "tem wifi?" }, { "x-guest-token": r.body.session_token });
  ok(semChave.status === 500, "sem a chave da IA: erro 500, a pergunta fica sem resposta (reproduz a produção)");
  ok(sql(`select count(*) from guest_messages m join guest_sessions s on s.id=m.session_id where s.registration_id='${reg}' and s.canal='web' and role='assistant'`) === "1", "só a pergunta foi gravada");
  ok(fora.every((u) => u.startsWith("undefined") || !/resend|sendgrid|kiper/.test(u)), "nenhum envio real tentado");
} finally {
  const a = JSON.parse(antes); const q = (v) => v === null || v === undefined ? "null" : `$q$${typeof v === "object" ? JSON.stringify(v) : v}$q$`;
  if (reg) {
    sql(`delete from notifications where entity_id in ('${reg}') or entity_id in (select id::text from guest_people where registration_id='${reg}') or entity_id in (select id::text from guest_sessions where registration_id='${reg}')`);
    sql(`delete from assinaturas where registration_id='${reg}'`);
    sql(`delete from guest_sessions where registration_id='${reg}'`);
    sql(`delete from guest_registrations where id='${reg}'`);
  }
  sql(`delete from whatsapp_contatos where phone in ('${FONE}')`); sql(`delete from whatsapp_entradas where wa_id ~ '^h[0-9]$'`); sql(`delete from suppressions where address='${FONE}'`);
  if (reserva) { sql(`begin; alter table reservations disable trigger user; delete from reservations where id='${reserva}'; alter table reservations enable trigger user; commit;`); }
  sql(`update properties set ai_config=${q(a.ai_config)}::jsonb, ai_enabled=${a.ai_enabled} where id='${prop}'`);
  sql(`update profiles set subscription_status=${q(a.sub)} where user_id='${dono}'`);
}
console.log(falhas === 0 ? "TODOS OS CASOS PASSARAM" : `${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
