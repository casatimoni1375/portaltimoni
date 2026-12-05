import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Kanit } from "next/font/google";
import { getPortalSession as auth } from "@/lib/portal-session";
import { canSeeMetas } from "@/lib/metas";
import MetasClient from "./metas-client";
import "./metas.css";

export const metadata: Metadata = { title: "Metas" };
export const dynamic = "force-dynamic";

const kanit = Kanit({ subsets: ["latin"], weight: ["400", "500", "700"], display: "swap", variable: "--ct-font-kanit" });

// Financeiro › Metas: só os quatro e-mails de lib/metas.ts (bloqueio também no middleware e na API).
export default async function MetasPage() {
  const session = await auth();
  if (session?.collaboratorSubject || !canSeeMetas(session?.user?.email)) redirect("/dashboard");
  return <div className={`ct-modern-workspace pb-10 ${kanit.variable}`}><MetasClient /></div>;
}
