import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { METAS_ABAS, METAS_SPREADSHEET_ID, canSeeMetas, linhasDaAba, type MetasAba } from "@/lib/metas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const semCache = { "Cache-Control": "no-store" };

// Metas: só os quatro e-mails de lib/metas.ts. A planilha é lida com o token Google de quem está logado.
export async function GET() {
  const session = await auth();
  if (session?.collaboratorSubject) return NextResponse.json({ error: "Acesso não permitido." }, { status: 403, headers: semCache });
  const email = session?.user?.email;
  if (!email) return NextResponse.json({ error: "Entre novamente no Portal." }, { status: 401, headers: semCache });
  if (!canSeeMetas(email)) return NextResponse.json({ error: "Acesso não permitido." }, { status: 403, headers: semCache });
  if (session.error === "RefreshAccessTokenError" || !session.accessToken) {
    return NextResponse.json({ error: "Entre novamente no Portal para renovar a conexão com o Google." }, { status: 401, headers: semCache });
  }

  const chaves = Object.keys(METAS_ABAS) as MetasAba[];
  const url = new URL(`https://sheets.googleapis.com/v4/spreadsheets/${METAS_SPREADSHEET_ID}/values:batchGet`);
  for (const chave of chaves) url.searchParams.append("ranges", `'${METAS_ABAS[chave].aba}'!A1:Z2000`);
  url.searchParams.set("valueRenderOption", "FORMATTED_VALUE");

  let resposta: Response;
  try {
    resposta = await fetch(url, { headers: { Authorization: `Bearer ${session.accessToken}` }, cache: "no-store" });
  } catch {
    return NextResponse.json({ error: "Não foi possível falar com o Google agora. Tente de novo." }, { status: 503, headers: semCache });
  }
  if (resposta.status === 403 || resposta.status === 404) {
    return NextResponse.json({ error: "Sua conta Google não tem acesso à planilha \"Acompanhamento de Metas - Casa Timoni\". Peça para compartilhar com este e-mail." }, { status: 403, headers: semCache });
  }
  if (resposta.status === 401) return NextResponse.json({ error: "Entre novamente no Portal para renovar a conexão com o Google." }, { status: 401, headers: semCache });
  if (resposta.status === 429) return NextResponse.json({ error: "O Google pediu uma pausa. Tente de novo em um minuto." }, { status: 503, headers: semCache });
  if (!resposta.ok) return NextResponse.json({ error: "Não foi possível ler a planilha de metas." }, { status: 502, headers: semCache });

  const corpo = await resposta.json() as { valueRanges?: { values?: unknown[][] }[] };
  const dados = Object.fromEntries(chaves.map((chave, i) => [chave, linhasDaAba(chave, corpo.valueRanges?.[i]?.values)]));
  return NextResponse.json({ ...dados, lidoEm: new Date().toISOString() }, { headers: semCache });
}
