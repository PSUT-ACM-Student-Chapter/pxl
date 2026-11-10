import { redirect } from "next/navigation";

// Practice tools moved into the GIT GUD page; keep old links working.
export default async function PracticeRedirect({ searchParams }: PageProps<"/practice">) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v ? [v] : []) q.append(k, x);
  if (!q.has("tab")) q.set("tab", "gimme");
  redirect(`/gitgud?${q}`);
}
