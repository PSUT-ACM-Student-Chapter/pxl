import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { isLanguage } from "@/lib/ide";
import { fileForProblem } from "@/lib/ide-files";
import { problemKeyFromUrl } from "@/lib/ide-samples";

// GET /ide/open?problem=1754-A — "Open in PXL IDE" from gitguds, the Daily Gud
// and Gimme: opens your file for that problem, making it the first time.
// GET /ide/open?from=<Codeforces problem link> — the same, from the PXL ⇩
// bookmark (its samples ride along in the URL fragment, which the redirect keeps).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const problem = (from ? problemKeyFromUrl(from) : url.searchParams.get("problem")) ?? "";
  const user = await currentUser();
  if (!user?.cfHandle) redirect("/login");
  if (!/^\d{1,6}-[A-Z][0-9]?$/i.test(problem)) redirect("/ide");
  const lang = url.searchParams.get("lang");
  redirect(`/ide/${await fileForProblem(user.id, problem.toUpperCase(), isLanguage(lang) ? lang : "cpp")}`);
}
