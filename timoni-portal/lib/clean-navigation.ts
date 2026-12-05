import { hasModuleAccess, isCicaAccess, type PortalUser } from "./access-control";
import { canSeeMetas } from "./metas";
export type CleanNavItem = { href: string; label: string; key: string };
export function cleanNavigation(user: PortalUser): CleanNavItem[] {
  if (user.active === false) return [];
  const has = (module: Parameters<typeof hasModuleAccess>[1]) => hasModuleAccess(user.email,module,user);
  return [
    // Ordem do menu definida pela Ciça em 18/11/2026.
    {href:"/dashboard",label:"Hoje",key:"hoje",visible:true},
    // 18/11: igual à página da Agenda (Loja = Agenda CT; Minha agenda só da Ciça) — sem item que volta para o Hoje.
    {href:"/agenda",label:"Agenda",key:"agenda",visible:has("agenda-ct")||(has("agenda")&&isCicaAccess(user.email))},
    {href:"/dashboard/compras",label:"Compras",key:"compras",visible:has("compras")||has("pedido-de-compra")||has("estoque-rotativo")||has("conferencia")},
    {href:"/dashboard/motorista",label:"Motorista",key:"motorista",visible:has("motorista")},
    {href:"/dashboard/estoque",label:"Estoque",key:"estoque",visible:has("estoque")},
    {href:"/dashboard/reunioes",label:"Reuniões",key:"reunioes",visible:has("reunioes")},
    {href:"/dashboard/leads",label:"Vendas Internas",key:"comercial",visible:has("leads")},
    {href:"/colaboradores",label:"Equipe",key:"equipe",visible:has("painel")},
    // 05/12/2026: Financeiro › Metas só para os quatro e-mails de lib/metas.ts (não depende de módulo).
    {href:"/dashboard/financeiro/metas",label:"Metas",key:"metas",visible:canSeeMetas(user.email)},
  ].filter(item=>item.visible).map(({href,label,key})=>({href,label,key}));
}
export function activeNavigation(path: string) {
  if(path.startsWith("/dashboard/financeiro/metas"))return "metas";
  if(path.startsWith("/dashboard/estoque-rotativo")||path.startsWith("/dashboard/conferencia-pedidos")||path.startsWith("/dashboard/pedido-de-compra")||path.startsWith("/dashboard/compras"))return "compras";
  if(path.startsWith("/dashboard/estoque"))return "estoque";
  if(path.startsWith("/dashboard/motorista")||path.startsWith("/motorista"))return "motorista";
  if(path.startsWith("/dashboard/reunioes"))return "reunioes";
  if(path.startsWith("/agenda"))return "agenda";
  if(path.startsWith("/dashboard/leads"))return "comercial";
  if(path.startsWith("/colaboradores")||path.startsWith("/espaco-equipe"))return "equipe";
  return "hoje";
}
