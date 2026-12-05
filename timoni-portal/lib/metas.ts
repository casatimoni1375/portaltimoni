// Módulo Metas (Financeiro) — pedido da Ciça em 05/12/2026.
// Acesso restrito a estes quatro e-mails, só para Metas: o Marcelo entra aqui
// sem ganhar nenhum outro acesso. Sem dependências, para ser usado no middleware,
// no menu, na página e na API.
export const METAS_EMAILS = [
  "mcrodini@gmail.com",
  "cecilia@casatimoni.com.br",
  "mrodini@gmail.com",
  "marcelo@casatimoni.com.br",
] as const;

export const METAS_SPREADSHEET_ID = "1RfC3pzQpcJA-tNKqt0yhengOrF-FBtGzwQwOTcv0pow";

export function canSeeMetas(email: string | null | undefined) {
  const value = String(email ?? "").trim().toLowerCase();
  return (METAS_EMAILS as readonly string[]).includes(value);
}

export const METAS_ABAS = {
  fechamento: { aba: "FECHAMENTO", colunas: ["mes", "loja", "linha", "meta", "realizado", "vendas", "ticket", "pct"], numeros: ["meta", "realizado", "vendas", "ticket", "pct"] },
  empresas: { aba: "EMPRESAS RC", colunas: ["mes", "rodini", "mcr", "diferenca", "dif_pct", "fonte"], numeros: ["rodini", "mcr", "diferenca", "dif_pct"] },
  equipeAraras: { aba: "EQUIPE ARARAS", colunas: ["mes", "linha", "colaborador", "meta", "realizado", "vendas", "pct", "atendimentos", "obs"], numeros: ["meta", "realizado", "vendas", "pct", "atendimentos"] },
  equipeRioClaro: { aba: "EQUIPE RIO CLARO", colunas: ["mes", "linha", "colaborador", "meta", "realizado", "vendas", "pct", "atendimentos", "obs"], numeros: ["meta", "realizado", "vendas", "pct", "atendimentos"] },
  observacoes: { aba: "OBSERVACOES", colunas: ["mes", "loja", "tipo", "registro", "fonte"], numeros: [] as string[] },
  diario: { aba: "DIARIO", colunas: ["data_email", "data_atualizacao", "loja", "linha", "meta", "realizado", "vendas", "pct", "pct_deveria", "situacao", "resumo"], numeros: ["meta", "realizado", "vendas", "pct", "pct_deveria"] },
} as const;

export type MetasAba = keyof typeof METAS_ABAS;
export type MetasLinha = Record<string, string | number | null>;

/** "R$ 1.234,56" → 1234.56; "101,1%" → 1.011; vazio → null. */
export function numeroBR(valor: unknown): number | null {
  if (valor == null || valor === "") return null;
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  let texto = String(valor).replace(/R\$/g, "").replace(/\s/g, "");
  const percentual = texto.endsWith("%");
  texto = texto.replace("%", "").replace(/\./g, "").replace(",", ".");
  if (texto === "") return null;
  const numero = Number(texto);
  if (!Number.isFinite(numero)) return null;
  return percentual ? numero / 100 : numero;
}

/** Primeira linha da aba é o cabeçalho; linhas vazias são ignoradas. */
export function linhasDaAba(aba: MetasAba, valores: unknown[][] | null | undefined): MetasLinha[] {
  const { colunas, numeros } = METAS_ABAS[aba];
  return (valores ?? []).slice(1)
    .filter(linha => Array.isArray(linha) && linha.some(celula => celula !== "" && celula != null))
    .map(linha => {
      const item: MetasLinha = {};
      colunas.forEach((coluna, i) => {
        const celula = linha[i];
        item[coluna] = (numeros as readonly string[]).includes(coluna)
          ? numeroBR(celula)
          : celula == null || celula === "" ? null : String(celula).trim();
      });
      return item;
    });
}

const MESES: Record<string, number> = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };
/** "NOV/2026" → 202611, para ordenar meses. */
export function ordemMes(mes: unknown) {
  const [nome, ano] = String(mes ?? "").toUpperCase().split("/");
  return Number(ano || 0) * 100 + (MESES[nome] || 0);
}

export function mesesDisponiveis(fechamento: MetasLinha[]) {
  return [...new Set(fechamento.map(r => r.mes).filter((m): m is string => typeof m === "string" && ordemMes(m) > 0))]
    .sort((a, b) => ordemMes(a) - ordemMes(b));
}

export type MetasLoja = {
  mes: string; loja: string; meta: number; realizado: number; vendas: number;
  pct: number | null; falta: number; ticket: number | null;
  mesAnterior: string | null; realizadoAnterior: number | null; variacao: number | null;
};

/** Soma as linhas (Balcão + Vendas internas) de cada loja no mês e compara com o mês anterior. */
export function totaisPorLoja(fechamento: MetasLinha[]): MetasLoja[] {
  const grupos = new Map<string, MetasLoja>();
  for (const r of fechamento) {
    if (typeof r.mes !== "string" || typeof r.loja !== "string") continue;
    const chave = `${r.mes}|${r.loja}`;
    const atual = grupos.get(chave) ?? { mes: r.mes, loja: r.loja, meta: 0, realizado: 0, vendas: 0, pct: null, falta: 0, ticket: null, mesAnterior: null, realizadoAnterior: null, variacao: null };
    atual.meta += Number(r.meta) || 0;
    atual.realizado += Number(r.realizado) || 0;
    atual.vendas += Number(r.vendas) || 0;
    grupos.set(chave, atual);
  }
  const meses = mesesDisponiveis(fechamento);
  const lista = [...grupos.values()];
  for (const r of lista) {
    const i = meses.indexOf(r.mes);
    const anterior = i > 0 ? lista.find(x => x.mes === meses[i - 1] && x.loja === r.loja) : undefined;
    r.pct = r.meta ? r.realizado / r.meta : null;
    r.falta = Math.max(0, r.meta - r.realizado);
    r.ticket = r.vendas ? r.realizado / r.vendas : null;
    r.mesAnterior = anterior ? anterior.mes : null;
    r.realizadoAnterior = anterior ? anterior.realizado : null;
    r.variacao = anterior && anterior.realizado ? r.realizado / anterior.realizado - 1 : null;
  }
  return lista.sort((a, b) => ordemMes(a.mes) - ordemMes(b.mes));
}
