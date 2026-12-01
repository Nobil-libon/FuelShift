import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth/session";
import { roleHome } from "@/lib/auth/profile";
export const dynamic = "force-dynamic";
export default async function Home() { const profile = await requireProfile(); redirect(roleHome(profile.role)); }
