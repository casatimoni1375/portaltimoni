import { requireModuleAuthorization } from "@/lib/authorization-server";
import { compareOrderDocuments, compareSupplierDocuments, validateComparisonDocument } from "@/lib/order-comparison";
import { NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
const noStore = { "Cache-Control": "private, no-store" };
const isFile = (value: FormDataEntryValue): value is File => typeof value !== "string" && value.size > 0;
export async function POST(request: Request) {
 const gate = await requireModuleAuthorization("conferencia", "visualizar"); if (!gate.current) return gate.errorResponse;
 const type = request.headers.get("content-type") || "";
 // Caminho principal: arquivos (PDF, foto, Excel) lidos pela IA, sem bloqueio por formato.
 if (type.includes("multipart/form-data")) {
  const { conferirComIA, ConferenciaError } = await import("@/lib/conferencia-ia.server");
  try {
   const form = await request.formData(), mode = form.get("modo") === "suppliers" ? "suppliers" : "order";
   const result = await conferirComIA(form.getAll("grupoA").filter(isFile), form.getAll("grupoB").filter(isFile), mode);
   return NextResponse.json(result, { headers: noStore });
  } catch (error) {
   const status = error instanceof ConferenciaError ? error.status : 500;
   return NextResponse.json({ error: error instanceof Error && error instanceof ConferenciaError ? error.message : "Não foi possível concluir a conferência. Tente de novo." }, { status, headers: noStore });
  }
 }
 // Caminho antigo por colunas de planilha (mantido para compatibilidade).
 try {
 if (!type.includes("application/json")) return NextResponse.json({ error: "Envie os arquivos para conferir." }, { status: 415 });
 const text = await request.text(); if (Buffer.byteLength(text, "utf8") > 2_000_000) return NextResponse.json({ error: "As planilhas têm dados demais para esta conferência." }, { status: 413 });
 const body = JSON.parse(text); if (body.mode !== undefined && !["order", "suppliers"].includes(body.mode)) return NextResponse.json({ error: "Tipo de comparação inválido." }, { status: 400 });
 const first = validateComparisonDocument(body.order), second = validateComparisonDocument(body.supplier);
 const result = body.mode === "suppliers" ? compareSupplierDocuments(first, second) : compareOrderDocuments(first, second, { matchDescriptions: true });
 return NextResponse.json(result, { headers: noStore });
 } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Não foi possível comparar as planilhas." }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
}
