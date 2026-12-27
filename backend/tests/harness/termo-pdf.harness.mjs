// Gera o PDF REAL do termo (registrarTermo + pdf-lib) contra a CÓPIA do banco e confere:
//  - o texto do PDF é o do contrato que vale (próprio do imóvel ou padrão) e o mesmo que a tela lê;
//  - contrato já assinado não muda quando um novo é publicado.
// Pré-requisito (uma vez, fora do repo):  mkdir /tmp/pdfh && cd /tmp/pdfh && npm i pdf-lib@1.17.1 pdfjs-dist@3.11.174
//   HARNESS_MODULES=/tmp/pdfh/node_modules node backend/tests/harness/termo-pdf.harness.mjs
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import crypto from "node:crypto";
import { psql, admin, storageLog } from "./db-stub.mjs";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "../../supabase/functions");
const mods = process.env.HARNESS_MODULES || "/tmp/pdfh/node_modules";
const req = createRequire(path.join(mods, "x.js"));
const tmp = mkdtempSync(path.join(process.env.TMPDIR || tmpdir(), "harness-"));
const stub = path.join(aqui, "db-stub.mjs");

await build({
  entryPoints: [path.join(raiz, "_shared/lib/termo.ts")], outfile: path.join(tmp, "termo.mjs"),
  bundle: true, platform: "node", format: "esm", logLevel: "error", external: ["node:*"],
  plugins: [{ name: "r", setup(b) {
    b.onResolve({ filter: /^npm:pdf-lib/ }, () => ({ path: req.resolve("pdf-lib") }));
    b.onResolve({ filter: /_shared\/lib\/db\.ts$/ }, () => ({ path: stub }));
  } }],
});
globalThis.Deno = { env: { get: () => undefined }, serve: () => {} };
const { registrarTermo, resolverContrato } = await import(pathToFileURL(path.join(tmp, "termo.mjs")));
const pdfjs = req("pdfjs-dist/legacy/build/pdf.js");

const textoDoPdf = async (bytes) => {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  let t = "";
  for (let i = 1; i <= doc.numPages; i++) t += (await (await doc.getPage(i)).getTextContent()).items.map((x) => x.str).join(" ") + " ";
  return t;
};
const sem = (s) => s.replace(/\s+/g, "");
let falhas = 0;
const ok = (c, m) => { if (c) console.log("ok:", m); else { falhas++; console.log("FALHOU:", m); } };
const sql = (s) => { const r = psql(s); if (r.error) throw new Error(r.error.message); return r.out; };

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const db = admin();
const [prop, dono] = sql(`select p.id||'|'||p.owner_id from properties p order by created_at limit 1`).split("|");
const nomeImovel = sql(`select name from properties where id='${prop}'`);
sql(`delete from contratos_imovel_versoes where property_id='${prop}'`);
const comoDono = (corpo) => sql(`begin; set local role authenticated; select set_config('request.jwt.claims','{"sub":"${dono}","role":"authenticated"}',true);\n${corpo}\ncommit;`);
const registro = async (locale) => {
  const reg = sql(`insert into guest_registrations (property_id, checkin_date, checkout_date, term_version_id)
    select '${prop}', current_date, current_date+2, id from term_versions where kind='cadastro_hospede' and active and locale='pt' limit 1 returning id`).split("\n")[0];
  const contrato = await resolverContrato(db, prop, locale);
  const r = await registrarTermo(db, { kind: "cadastro_hospede", propertyId: prop, registrationId: reg, signerName: "Maria Teste",
    assinaturaDataUrl: PNG, locale, contrato, detalhes: [["Imóvel", nomeImovel]] });
  return { reg, contrato, r, linha: JSON.parse(sql(`select to_jsonb(a) from assinaturas a where id='${r.id}'`)) };
};
const criados = [];
try {
  // A. sem contrato próprio: vale o padrão
  const padrao = sql(`select body from term_versions where kind='cadastro_hospede' and active and locale='pt'`);
  const A = await registro("pt"); criados.push(A.reg);
  const pdfA = await textoDoPdf(storageLog.objetos.get(`termos/${A.r.pdfPath}`).bytes);
  ok(A.contrato.origem === "padrao" && A.linha.term_texto === padrao && A.linha.contrato_versao_id === null, "A: sem contrato próprio, o texto assinado é o padrão");
  ok(sem(pdfA).includes(sem(padrao.split("\n\n")[1])) && /Maria Teste/.test(pdfA), "A: o PDF traz o texto do padrão e o nome de quem assinou");

  // B. contrato próprio publicado: PDF = o que a tela lê
  comoDono(`select contrato_rascunho_salvar('${prop}', 'Contrato do ${nomeImovel.replace(/'/g, "")}', '[{"titulo":"Silencio","texto":"Silencio total apos as 22h, sem excecao."},{"titulo":"Animais","texto":"Nao sao permitidos animais de estimacao."}]'::jsonb); select contrato_publicar('${prop}');`);
  const telaB = JSON.parse(sql(`select public.contrato_do_imovel((select public_slug from properties where id='${prop}'),'pt')`));
  const B = await registro("pt"); criados.push(B.reg);
  const pdfB = await textoDoPdf(storageLog.objetos.get(`termos/${B.r.pdfPath}`).bytes);
  ok(B.contrato.origem === "imovel" && B.linha.term_texto === telaB.corpo, "B: texto gravado na assinatura = texto que a tela do hóspede mostra");
  ok(B.linha.contrato_versao_id && B.linha.contrato_versao_id === B.contrato.contrato_versao_id, "B: assinatura aponta a versão do contrato do imóvel");
  ok(sem(pdfB).includes(sem("Silencio total apos as 22h, sem excecao.")) && sem(pdfB).includes(sem("Nao sao permitidos animais de estimacao.")), "B: o PDF traz as cláusulas do imóvel");
  ok(/IDENTIFICA/.test(pdfB) && /ASSINATURA/.test(pdfB) && /CONFIRMA/.test(pdfB), "B: blocos fixos (identificação, imagem, assinatura) presentes no PDF");
  ok(!sem(pdfB).includes(sem("RESSARCIMENTO DE DANOS")), "B: cláusulas do padrão que o anfitrião removeu não vão para o PDF");

  // C. inglês: contrato próprio só existe em PT -> PDF em PT (a tela mostra o aviso)
  const C = await registro("en"); criados.push(C.reg);
  ok(C.contrato.aviso_idioma === true && C.contrato.locale_usado === "pt" && sem(await textoDoPdf(storageLog.objetos.get(`termos/${C.r.pdfPath}`).bytes)).includes(sem("Silencio total apos as 22h")), "C: EN sem tradução: PDF em PT (a tela avisa)");

  // D. assinado nunca muda: publica versão nova e confere a assinatura e o PDF antigos
  const hashAntes = crypto.createHash("sha256").update(storageLog.objetos.get(`termos/${B.r.pdfPath}`).bytes).digest("hex");
  comoDono(`select contrato_rascunho_salvar('${prop}', 'Contrato v2', '[{"titulo":"Silencio","texto":"Agora o silencio comeca as 21h."}]'::jsonb); select contrato_publicar('${prop}');`);
  const Bdepois = JSON.parse(sql(`select to_jsonb(a) from assinaturas a where id='${B.r.id}'`));
  ok(Bdepois.term_texto === B.linha.term_texto && Bdepois.pdf_path === B.linha.pdf_path, "D: assinatura já feita não muda quando sai versão nova");
  ok(crypto.createHash("sha256").update(storageLog.objetos.get(`termos/${B.r.pdfPath}`).bytes).digest("hex") === hashAntes, "D: o PDF assinado continua byte a byte igual");
  const E2 = await registro("pt"); criados.push(E2.reg);
  ok(E2.linha.term_texto.includes("21h") && !E2.linha.term_texto.includes("22h"), "D: o próximo hóspede assina a versão nova");

  // E. restaurar padrão: volta ao termo global
  comoDono(`select contrato_restaurar_padrao('${prop}');`);
  ok((await resolverContrato(db, prop, "pt")).origem === "padrao", "E: restaurar padrão devolve o termo global");
} finally {
  for (const r of criados) sql(`delete from assinaturas where registration_id='${r}'; delete from guest_registrations where id='${r}'`);
  sql(`delete from contratos_imovel_versoes where property_id='${prop}'`);
  console.log("limpeza feita; assinaturas de teste restantes:", sql(`select count(*) from assinaturas where signer_name='Maria Teste'`));
}
console.log(falhas === 0 ? "TODOS OS CASOS PASSARAM" : `${falhas} FALHA(S)`);
process.exit(falhas === 0 ? 0 : 1);
