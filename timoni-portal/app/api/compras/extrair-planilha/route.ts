import { requireModuleAuthorization } from "@/lib/authorization-server";
import { auth } from "@/lib/auth";
import { hasModuleAccess } from "@/lib/access-control";
import { google } from "googleapis";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function canonical(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function columnLetterToIndex(value: string) {
  const text = value.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(text)) return null;
  let number = 0;
  for (const char of text) number = number * 26 + char.charCodeAt(0) - 64;
  return number - 1;
}

function resolveColumn(header: unknown[], specification: string) {
  const byLetter = columnLetterToIndex(specification);
  if (byLetter !== null) return byLetter;
  const wanted = canonical(specification);
  if (!wanted) return null;
  let exact: number | null = null;
  let partial: number | null = null;
  header.forEach((cell, index) => {
    const current = canonical(cell);
    if (current === wanted && exact === null) exact = index;
    else if (
      current &&
      (current.includes(wanted) || wanted.includes(current)) &&
      partial === null
    ) {
      partial = index;
    }
  });
  return exact ?? partial;
}

function locateHeader(
  rows: unknown[][],
  mapping: { codigo: string; descricao: string; quantidade: string },
) {
  const specs = [mapping.codigo, mapping.descricao, mapping.quantidade];
  const allLetters = specs.every((spec) => columnLetterToIndex(spec) !== null);
  if (allLetters) {
    return {
      headerIndex: rows[2] ? 2 : 0,
      codeIndex: columnLetterToIndex(mapping.codigo)!,
      descriptionIndex: columnLetterToIndex(mapping.descricao)!,
      quantityIndex: columnLetterToIndex(mapping.quantidade)!,
    };
  }

  const order = rows[2] ? [2] : [];
  for (let index = 0; index < Math.min(rows.length, 30); index += 1) {
    if (index !== 2) order.push(index);
  }

  for (const headerIndex of order) {
    const header = rows[headerIndex] || [];
    const codeIndex = resolveColumn(header, mapping.codigo);
    const descriptionIndex = resolveColumn(header, mapping.descricao);
    const quantityIndex = resolveColumn(header, mapping.quantidade);
    if (
      codeIndex !== null &&
      descriptionIndex !== null &&
      quantityIndex !== null &&
      new Set([codeIndex, descriptionIndex, quantityIndex]).size === 3
    ) {
      return { headerIndex, codeIndex, descriptionIndex, quantityIndex };
    }
  }
  return null;
}

const MONTH_HEADER = /^(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\d{2,4}$/;

function indexToColumnLetter(index: number) {
  let n = index + 1;
  let text = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    text = String.fromCharCode(65 + r) + text;
    n = Math.floor((n - 1) / 26);
  }
  return text;
}

// Planilha padronizada do Rotativo: cabeçalho com COMPRA na coluna de código (linha 6).
function findStandardHeader(rows: unknown[][], codeIndex: number, descriptionIndex: number) {
  for (let index = 0; index < Math.min(rows.length, 30); index += 1) {
    const row = rows[index] || [];
    const code = canonical(row[codeIndex]);
    const description = canonical(row[descriptionIndex]);
    if (["compra", "codigo", "cod", "codigodecompra"].includes(code) || description.startsWith("descricao")) {
      return index;
    }
  }
  return null;
}

// Quantidade automática: última coluna de mês (ex.: Nov26) que tem alguma quantidade preenchida.
function findLastMonthColumn(rows: unknown[][], headerIndex: number) {
  const header = rows[headerIndex] || [];
  for (let col = header.length - 1; col >= 0; col -= 1) {
    if (!MONTH_HEADER.test(canonical(header[col]))) continue;
    const hasValue = rows
      .slice(headerIndex + 1)
      .some((row) => String(row?.[col] ?? "").trim() !== "" && String(row?.[col] ?? "").trim() !== "0");
    if (hasValue) return col;
  }
  return null;
}

function isHeaderOrSummary(item: {
  codigo: string;
  descricao: string;
  quantidade: string;
}) {
  const code = canonical(item.codigo);
  const description = canonical(item.descricao);
  const quantity = canonical(item.quantidade);

  const isHeader =
    ["codigo", "cod", "codigodecompra", "compra"].includes(code) ||
    ["descricao", "descricaodoproduto", "produto"].includes(description) ||
    MONTH_HEADER.test(quantity);

  const isSummary =
    code === "total" ||
    description === "total" ||
    code === "subtotal" ||
    description === "subtotal" ||
    code === "observacao" ||
    description === "observacao";

  return isHeader || isSummary;
}

function spreadsheetIdentity(value: string) {
  const url = new URL(value);
  const match = url.pathname.match(/\/spreadsheets\/d\/([^/]+)/);
  if (url.protocol !== "https:" || url.hostname !== "docs.google.com" || !match) {
    throw new Error("Cole um link válido do Google Sheets.");
  }
  const hashGid = (url.hash.match(/gid=(\d+)/) || [])[1];
  const gidText = url.searchParams.get("gid") || hashGid;
  return {
    spreadsheetId: match[1],
    gid: gidText ? Number(gidText) : null,
  };
}

function escapeSheetTitle(value: string) {
  return value.replace(/'/g, "''");
}

export async function POST(request: Request) {
  const central = await requireModuleAuthorization("compras", "visualizar");
  if (!central.current) return central.errorResponse;
  const session = await auth();
  if (!session?.user?.email || !session.accessToken) {
    return NextResponse.json(
      { error: "Sessão expirada. Entre novamente no Portal." },
      { status: 401 },
    );
  }
  if (!hasModuleAccess(session.user.email, "compras", session.portalUser)) {
    return NextResponse.json(
      { error: "Acesso não autorizado ao módulo Compras." },
      { status: 403 },
    );
  }
  if (session.error === "RefreshAccessTokenError") {
    return NextResponse.json(
      { error: "Sessão Google expirada. Saia e entre novamente no Portal." },
      { status: 401 },
    );
  }

  try {
    const body = (await request.json()) as {
      url?: string;
      aba?: string;
      codigo?: string;
      descricao?: string;
      quantidade?: string;
      linhaInicial?: string;
    };
    const url = body.url?.trim() || "";
    const requestedSheet = body.aba?.trim() || "";
    // Padrão das planilhas padronizadas: código em B (COMPRA), descrição em C, quantidade = último mês.
    const mapping = {
      codigo: body.codigo?.trim() || "B",
      descricao: body.descricao?.trim() || "C",
      quantidade: body.quantidade?.trim() || "",
    };
    const autoQuantity = !mapping.quantidade;
    if (!url) {
      throw new Error("Cole o link da planilha.");
    }
    const startRowText = body.linhaInicial?.trim() || "";
    const startRow = startRowText ? Number(startRowText) : null;
    if (
      startRow !== null &&
      (!Number.isInteger(startRow) || startRow < 1)
    ) {
      throw new Error("Informe uma linha inicial válida.");
    }

    const { spreadsheetId, gid } = spreadsheetIdentity(url);
    const oauth = new google.auth.OAuth2();
    oauth.setCredentials({ access_token: session.accessToken });
    const sheets = google.sheets({ version: "v4", auth: oauth });
    const metadata = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: "properties.title,sheets.properties(sheetId,title,index,hidden)",
    });
    const availableSheets = (metadata.data.sheets || []).filter(
      (sheet) => !sheet.properties?.hidden,
    );
    const requestedTarget = requestedSheet
      ? availableSheets.find(
          (sheet) => canonical(sheet.properties?.title) === canonical(requestedSheet),
        )
      : null;
    if (requestedSheet && !requestedTarget) {
      throw new Error(`A aba "${requestedSheet}" não foi encontrada na planilha.`);
    }
    // Aba em branco = primeira aba (a padronizada, com o nome do fornecedor).
    void gid;
    const target = requestedTarget || availableSheets[0];
    const title = target?.properties?.title;
    if (!title) throw new Error("Não foi possível identificar a aba da planilha.");

    const response = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${escapeSheetTitle(title)}'!A:ZZ`,
      majorDimension: "ROWS",
      valueRenderOption: "FORMATTED_VALUE",
    });
    const rows = (response.data.values || []) as unknown[][];
    if (rows.length < 2) throw new Error("A planilha não possui linhas suficientes.");

    let columns: { headerIndex: number; codeIndex: number; descriptionIndex: number; quantityIndex: number } | null = null;
    if (autoQuantity) {
      const codeIndex = columnLetterToIndex(mapping.codigo);
      const descriptionIndex = columnLetterToIndex(mapping.descricao);
      if (codeIndex === null || descriptionIndex === null) {
        throw new Error("Com a quantidade automática, informe Código e Descrição pela letra da coluna (ex.: B e C).");
      }
      const headerIndex = findStandardHeader(rows, codeIndex, descriptionIndex);
      if (headerIndex === null) {
        throw new Error("Não achei o cabeçalho da planilha padronizada (COMPRA / DESCRIÇÃO). Preencha a coluna da quantidade.");
      }
      const quantityIndex = findLastMonthColumn(rows, headerIndex);
      if (quantityIndex === null) {
        throw new Error("Não achei coluna de mês com quantidade preenchida (ex.: Nov26). Preencha a coluna da quantidade.");
      }
      columns = { headerIndex, codeIndex, descriptionIndex, quantityIndex };
    } else {
      columns = locateHeader(rows, mapping);
      if (columns && columnLetterToIndex(mapping.codigo) !== null && columnLetterToIndex(mapping.descricao) !== null) {
        const standardHeader = findStandardHeader(rows, columns.codeIndex, columns.descriptionIndex);
        if (standardHeader !== null) columns = { ...columns, headerIndex: standardHeader };
      }
    }
    if (!columns) {
      throw new Error(
        "Não encontrei as colunas informadas. Use o nome exato do cabeçalho ou a letra da coluna.",
      );
    }

    const firstItemIndex = startRow === null
      ? columns.headerIndex + 1
      : startRow - 1;
    const items = rows
      .slice(firstItemIndex)
      .map((row) => ({
        codigo: String(row[columns.codeIndex] ?? "").trim(),
        descricao: String(row[columns.descriptionIndex] ?? "").trim(),
        quantidade: String(row[columns.quantityIndex] ?? "").trim(),
      }))
      .filter((item) => item.codigo && item.descricao && item.quantidade && item.quantidade !== "0")
      .filter((item) => !isHeaderOrSummary(item));

    if (!items.length) {
      throw new Error("Nenhum item com código, descrição e quantidade foi encontrado.");
    }

    return NextResponse.json({
      ok: true,
      spreadsheetTitle: metadata.data.properties?.title || "Planilha",
      sheetTitle: title,
      quantityHeader: String(rows[columns.headerIndex]?.[columns.quantityIndex] ?? mapping.quantidade),
      quantityColumn: indexToColumnLetter(columns.quantityIndex),
      totalItems: items.length,
      items,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Não foi possível extrair a planilha.";
    const needsConsent = /insufficient|permission|scope|forbidden|403/i.test(message);
    return NextResponse.json(
      {
        error: needsConsent
          ? "Autorize o acesso às planilhas: saia do Portal e entre novamente."
          : message,
      },
      { status: needsConsent ? 403 : 400 },
    );
  }
}
