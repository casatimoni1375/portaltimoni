// Conferência lida por IA (Gemini), como funcionava até 07/11/2026.
// A IA lê PDF, foto, print ou Excel e devolve a comparação item a item.
// Nada é bloqueado: o que não estiver claro vira ponto de atenção e a decisão fica com a Ciça.
import { getGeminiServerKey, redactGeminiMessage } from "@/lib/gemini-config.server";
import { addSupplierComparison } from "@/lib/order-comparison";
import type { ConferenciaResult, Divergencia } from "@/app/dashboard/conferencia-pedidos/xlsx";
import * as XLSX from "xlsx";

export const MAX_FILES = 16;
export const MAX_TOTAL_BYTES = 4_200_000;
const MAX_SPREADSHEET_TEXT_CHARS = 180_000;
const GEMINI_MODELS = ["gemini-flash-latest", "gemini-3.1-flash-lite"] as const;
const RETRYABLE_GEMINI_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const EXCEL_EXTENSIONS = new Set(["xls", "xlsx", "csv"]);
const ALLOWED_DIVERGENCES = new Set<Divergencia>(["preco", "ipi", "preco_bruto", "quantidade", "codigo", "descricao", "item_faltante", "item_extra", "pareamento_incerto", "outra"]);

export class ConferenciaError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const RESPONSE_TEMPLATE = {
  pedido_numero: "", fornecedor_curto: "", fornecedor_nome: "", data_pedido: "", data_documento_fornecedor: "",
  documentos_fornecedor: [{ arquivo: "", identificador: "", pedido_relacionado: "", gerado_em: "", status: "considerado", substitui: "" }],
  resumo_texto: "", pontos_atencao: [""],
  contagens: { itens_mcr: 0, itens_fornecedor: 0, precos_divergentes: 0, outras_divergencias: 0 },
  totais: { subtotal_mcr: null, subtotal_fornecedor: null, impostos_fornecedor: null, frete_fornecedor: null, desconto_fornecedor: null, total_fornecedor: null },
  condicoes: { pagamento_mcr: "", pagamento_fornecedor: "", entrega_mcr: "", entrega_fornecedor: "", frete_mcr: "", frete_fornecedor: "" },
  itens: [{ pl: "", codigo_mcr: "", codigo_fornecedor_pedido_mcr: "", codigo_fornecedor_documento: "", descricao: "", unidade_mcr: "", unidade_fornecedor: "", quantidade_mcr: null, quantidade_fornecedor: null, preco_mcr: null, preco_fornecedor: null, ipi_mcr: null, ipi_fornecedor: null, preco_bruto_mcr: null, preco_bruto_fornecedor: null, divergencias: ["preco"], observacao: "" }],
};

const COMMON_RULES = `
REGRAS OBRIGATÓRIAS
1. Leia todas as páginas, imagens, abas, itens e anotações (inclusive manuscritas). Não omita linhas.
2. Não usamos SKU ou EAN como padrão de pareamento.
3. Pareie primeiro pelo código do fornecedor nos dois documentos. Depois confirme pela descrição, medida, peso, volume, cor, embalagem e unidade. Não compare apenas pela ordem das linhas.
4. Preserve códigos como texto e mantenha zeros à esquerda.
5. Diferenças apenas de abreviação, acento, maiúsculas, espaços, pontos, traços ou zeros à esquerda não são divergência quando o produto estiver claramente identificado.
6. Quando o pareamento não for seguro, use "pareamento_incerto" e explique em observacao.
7. Item existente só no documento-base é "item_faltante". Item existente só no outro documento é "item_extra".
8. Para cada item, extraia unidade (UN, KG, M, CX, RL, PC, PL etc.), quantidade, preço unitário líquido e alíquota de IPI (ex.: 5 para 5%).
9. Preço bruto por unidade = preço líquido × (1 + IPI/100). Sem alíquota informada, use null no preço bruto, sem presumir 0%.
10. Em divergencias use "preco" para preço líquido unitário diferente (acima de R$ 0,05), "ipi" para alíquota diferente, "preco_bruto" para preço bruto diferente (acima de R$ 0,05), "quantidade", "codigo", "descricao", "item_faltante", "item_extra", "pareamento_incerto" e "outra". Nenhum outro código.
11. Nunca recuse a análise. Se algo estiver ilegível ou ausente, registre isso em pontos_atencao e siga com o restante. Use "NÃO INFORMADO" para texto ausente e null para número ausente; ausência não é divergência de preço.
12. Não emita classificação APROVAR, REVISAR ou BLOQUEAR. Entregue fatos e diferenças objetivas; a decisão é da compradora.
13. Mantenha os itens na ordem do documento-base; itens extras ficam no final.
14. resumo_texto: no máximo 5 linhas com o essencial (itens, diferenças, totais e principal ponto de atenção).
15. pontos_atencao: somente o que exige decisão, sem repetir informação irrelevante.
16. Retorne exclusivamente JSON válido, sem markdown, com todos os campos do modelo.
`;

function instructions(mode: "order" | "suppliers") {
  if (mode === "suppliers") return `
Você é o motor de comparação de cotações da Casa Timoni.
GRUPO A = cotação do fornecedor 1 (documento-base). GRUPO B = cotação do fornecedor 2.
Compare as duas cotações item a item para apoiar a escolha de compra.
Use os campos terminados em _mcr para a cotação 1 e os terminados em _fornecedor para a cotação 2.
codigo_fornecedor_pedido_mcr = código na cotação 1; codigo_fornecedor_documento = código na cotação 2.
pl e codigo_mcr: use "NÃO INFORMADO" se não existirem.
fornecedor_curto: "NOME1 x NOME2". Em condicoes, *_mcr = cotação 1 e *_fornecedor = cotação 2 (pagamento, prazo de entrega e frete).
Em totais, subtotal_mcr = subtotal da cotação 1 e subtotal_fornecedor = subtotal da cotação 2.
Em pontos_atencao, destaque diferenças de prazo de pagamento, entrega, frete e itens que só um fornecedor cotou.
${COMMON_RULES}`;
  return `
Você é o motor de conferência de pedidos da Casa Timoni.
GRUPO A = pedido de compra Casa Timoni (MCR/Rodini), sempre o documento-base. GRUPO B = documento(s) do fornecedor (orçamento, pedido de venda, cotação, NF-e, print ou foto).
Se houver vários pedidos-base e vários documentos do fornecedor, relacione cada documento ao pedido correto e produza uma conferência consolidada.
Preencha documentos_fornecedor com exatamente o nome de cada arquivo do GRUPO B, identificador do fornecedor, nosso pedido relacionado e data/hora de geração.
Se houver duas versões do mesmo documento do fornecedor, considere só a mais recente ("considerado") e marque a anterior como "substituido". Se não der para saber qual é a mais recente, registre em pontos_atencao.
Extraia o P-L (local.) exclusivamente do pedido Casa Timoni, no formato impresso (ex.: "P52 L39"), em "pl"; se ausente use "NÃO INFORMADO".
Compare também subtotal, impostos, ST, IPI, frete, desconto, total, pagamento e entrega.
${COMMON_RULES}`;
}

function extension(file: File) { return file.name.split(".").pop()?.toLowerCase() || ""; }
function mimeOf(file: File) {
  const ext = extension(file);
  if (file.type === "application/pdf" || ext === "pdf") return "application/pdf";
  if (IMAGE_TYPES.has(file.type)) return file.type;
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  return "";
}

export function validateFiles(groupA: File[], groupB: File[]) {
  if (!groupA.length || !groupB.length) throw new ConferenciaError("Selecione os arquivos dos dois lados para comparar.");
  const all = [...groupA, ...groupB];
  if (all.length > MAX_FILES) throw new ConferenciaError(`Máximo de ${MAX_FILES} arquivos por conferência.`);
  for (const file of all) if (!EXCEL_EXTENSIONS.has(extension(file)) && !mimeOf(file)) throw new ConferenciaError(`${file.name}: use PDF, foto (JPG, PNG, WEBP) ou Excel (XLSX, XLS, CSV).`);
  if (all.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) throw new ConferenciaError("Os arquivos ultrapassam 4,2 MB. Reduza o tamanho ou envie menos arquivos.");
}

async function fileToPart(file: File) {
  const bytes = Buffer.from(await file.arrayBuffer());
  if (EXCEL_EXTENSIONS.has(extension(file))) {
    let workbook: XLSX.WorkBook;
    try { workbook = XLSX.read(bytes, { type: "buffer", cellDates: true }); }
    catch { throw new ConferenciaError(`${file.name}: não foi possível abrir a planilha (arquivo corrompido ou com senha).`); }
    const text = workbook.SheetNames.map(name => `ABA: ${name}\n${XLSX.utils.sheet_to_csv(workbook.Sheets[name], { FS: "\t", blankrows: false }) || "(aba vazia)"}`).join("\n\n");
    if (text.length > MAX_SPREADSHEET_TEXT_CHARS) throw new ConferenciaError(`${file.name}: a planilha tem dados demais. Remova abas ou linhas que não fazem parte do pedido.`);
    return { text: `CONTEÚDO DA PLANILHA\n${text}` };
  }
  return { inlineData: { mimeType: mimeOf(file), data: bytes.toString("base64") } };
}

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const asObject = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown) => (typeof value === "string" ? value.trim() : String(value ?? "").trim()) || "NÃO INFORMADO";
function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(/R\$/gi, "").replace(/%/g, "").replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}
const asInteger = (value: unknown, fallback: number) => { const n = asNumber(value); return n === null ? fallback : Math.max(0, Math.round(n)); };
const unitText = (value: unknown) => { const t = asText(value); return t === "NÃO INFORMADO" ? "" : t; };

function parseJson(text: string) {
  const parsed: unknown = JSON.parse(text.trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/, ""));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("sem objeto JSON");
  return parsed as Record<string, unknown>;
}

export function normalizeResult(value: Record<string, unknown>, groupA: File[], groupB: File[]): ConferenciaResult {
  const counts = asObject(value.contagens), totals = asObject(value.totais), conditions = asObject(value.condicoes);
  const rawDocs = Array.isArray(value.documentos_fornecedor) ? value.documentos_fornecedor.map(asObject) : [];
  const itens = (Array.isArray(value.itens) ? value.itens : []).map(entry => {
    const item = asObject(entry);
    const divergencias = (Array.isArray(item.divergencias) ? item.divergencias : []).map(d => String(d || "").trim()).filter((d): d is Divergencia => ALLOWED_DIVERGENCES.has(d as Divergencia));
    return {
      pl: asText(item.pl), codigo_mcr: asText(item.codigo_mcr), codigo_fornecedor_pedido_mcr: asText(item.codigo_fornecedor_pedido_mcr), codigo_fornecedor_documento: asText(item.codigo_fornecedor_documento),
      descricao: asText(item.descricao), unidade_mcr: unitText(item.unidade_mcr), unidade_fornecedor: unitText(item.unidade_fornecedor),
      quantidade_mcr: asNumber(item.quantidade_mcr), quantidade_fornecedor: asNumber(item.quantidade_fornecedor),
      preco_mcr: asNumber(item.preco_mcr), preco_fornecedor: asNumber(item.preco_fornecedor), ipi_mcr: asNumber(item.ipi_mcr), ipi_fornecedor: asNumber(item.ipi_fornecedor),
      preco_bruto_mcr: asNumber(item.preco_bruto_mcr), preco_bruto_fornecedor: asNumber(item.preco_bruto_fornecedor), divergencias, observacao: asText(item.observacao) === "NÃO INFORMADO" ? "" : asText(item.observacao),
    };
  });
  return {
    pedido_numero: asText(value.pedido_numero), fornecedor_curto: asText(value.fornecedor_curto), fornecedor_nome: asText(value.fornecedor_nome),
    data_pedido: asText(value.data_pedido), data_documento_fornecedor: asText(value.data_documento_fornecedor),
    documentos_pedido: groupA.map(file => file.name),
    documentos_fornecedor: groupB.map(file => {
      const matched = rawDocs.find(doc => String(doc.arquivo || "").trim() === file.name);
      const status = String(matched?.status || "").trim().toLowerCase();
      return { arquivo: file.name, identificador: asText(matched?.identificador), pedido_relacionado: asText(matched?.pedido_relacionado), gerado_em: asText(matched?.gerado_em), status: status === "substituido" ? "substituido" as const : status === "indeterminado" ? "indeterminado" as const : "considerado" as const, substitui: asText(matched?.substitui) };
    }),
    resumo_texto: asText(value.resumo_texto),
    pontos_atencao: Array.isArray(value.pontos_atencao) ? value.pontos_atencao.map(asText).filter(p => p !== "NÃO INFORMADO") : [],
    contagens: {
      itens_mcr: asInteger(counts.itens_mcr, itens.filter(i => !i.divergencias.includes("item_extra")).length),
      itens_fornecedor: asInteger(counts.itens_fornecedor, itens.filter(i => !i.divergencias.includes("item_faltante")).length),
      precos_divergentes: itens.filter(i => i.divergencias.includes("preco")).length,
      outras_divergencias: itens.filter(i => i.divergencias.some(d => d !== "preco")).length,
    },
    totais: { subtotal_mcr: asNumber(totals.subtotal_mcr), subtotal_fornecedor: asNumber(totals.subtotal_fornecedor), impostos_fornecedor: asNumber(totals.impostos_fornecedor), frete_fornecedor: asNumber(totals.frete_fornecedor), desconto_fornecedor: asNumber(totals.desconto_fornecedor), total_fornecedor: asNumber(totals.total_fornecedor) },
    condicoes: { pagamento_mcr: asText(conditions.pagamento_mcr), pagamento_fornecedor: asText(conditions.pagamento_fornecedor), entrega_mcr: asText(conditions.entrega_mcr), entrega_fornecedor: asText(conditions.entrega_fornecedor), frete_mcr: asText(conditions.frete_mcr), frete_fornecedor: asText(conditions.frete_fornecedor) },
    itens,
  };
}

export async function conferirComIA(groupA: File[], groupB: File[], mode: "order" | "suppliers", fetcher: typeof fetch = fetch): Promise<ConferenciaResult> {
  const apiKey = getGeminiServerKey();
  if (!apiKey) throw new ConferenciaError("A leitura por IA (Gemini) não está configurada no portal. Avise a administração.", 503);
  validateFiles(groupA, groupB);
  const labels = mode === "suppliers" ? ["GRUPO A — COTAÇÃO DO FORNECEDOR 1", "GRUPO B — COTAÇÃO DO FORNECEDOR 2"] : ["GRUPO A — PEDIDO CASA TIMONI", "GRUPO B — DOCUMENTO(S) DO FORNECEDOR"];
  const parts: Array<Record<string, unknown>> = [{ text: `${instructions(mode)}\n\nMODELO OBRIGATÓRIO DE RESPOSTA:\n${JSON.stringify(RESPONSE_TEMPLATE)}` }];
  for (const [index, group] of [groupA, groupB].entries()) {
    parts.push({ text: labels[index] });
    for (const file of group) { parts.push({ text: `Arquivo: ${file.name}` }); parts.push(await fileToPart(file)); }
  }

  let parsed: Record<string, unknown> | null = null, lastStatus = 502, lastMessage = "";
  for (let attempt = 0; attempt < GEMINI_MODELS.length; attempt++) {
    const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODELS[attempt]}:generateContent`, {
      method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey }, cache: "no-store",
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature: 0, maxOutputTokens: attempt === 0 ? 16000 : 24000, responseMimeType: "application/json" } }),
    });
    const payload = await response.json().catch(() => ({})) as { candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }>; error?: { message?: string } };
    if (response.ok) {
      lastStatus = 422;
      const text = payload.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("").trim() || "";
      if (payload.candidates?.[0]?.finishReason === "MAX_TOKENS") lastMessage = "O pedido é grande demais para uma resposta só. Divida em duas conferências.";
      else if (!text) lastMessage = "A leitura terminou sem resultado.";
      else { try { parsed = parseJson(text); break; } catch { lastMessage = "A leitura devolveu um resultado incompleto."; } }
    } else {
      lastStatus = response.status; lastMessage = payload.error?.message || "";
      if (!RETRYABLE_GEMINI_STATUS.has(response.status)) break;
    }
    if (attempt < GEMINI_MODELS.length - 1) await wait(1200);
  }
  if (!parsed) {
    const busy = RETRYABLE_GEMINI_STATUS.has(lastStatus);
    const message = lastStatus === 422 ? `${lastMessage} Tente de novo.` : busy ? "O serviço de leitura está ocupado agora. Aguarde um minuto e tente de novo." : lastMessage || "Não foi possível ler os documentos. Tente de novo.";
    throw new ConferenciaError(redactGeminiMessage(message), busy ? 503 : 502);
  }

  const result = normalizeResult(parsed, groupA, groupB);
  if (mode === "suppliers") {
    addSupplierComparison(result, [groupA.map(f => f.name).join(" + "), groupB.map(f => f.name).join(" + ")]);
    result.pontos_atencao.push("O menor preço destacado é líquido. Frete, impostos, descontos e condições comerciais entram na sua decisão.");
  }
  return result;
}
