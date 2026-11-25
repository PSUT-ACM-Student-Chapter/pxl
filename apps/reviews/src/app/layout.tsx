import type { Metadata } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import Link from "next/link";
import { LookFx } from "@/components/LookFx";
import { TestModeBanner } from "@/components/TestModeBanner";
import { currentAdmin, currentTrainer, hasReturnAdminSession, isTestAccount } from "@/lib/auth";
import { openTestLectureCodes, recentTestReactions } from "@/lib/test-accounts";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

export const metadata: Metadata = {
  title: "PXL Reviews · ACM PSUT",
  description: "Anonymous lecture reviews for the PSUT ACM Student Chapter problem-solving trainings.",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [admin, trainer] = await Promise.all([currentAdmin().catch(() => null), currentTrainer().catch(() => null)]);
  const testAdmin = isTestAccount(admin) ? admin : null;
  const testTrainer = isTestAccount(trainer) ? trainer : null;
  const activeTest = testAdmin
    ? { role: "admin" as const, account: testAdmin }
    : testTrainer
      ? { role: "trainer" as const, account: testTrainer }
      : null;

  const [hasReturn, openCodes, reactions] = activeTest
    ? await Promise.all([
        activeTest.role === "admin" ? hasReturnAdminSession() : Promise.resolve(true),
        activeTest.role === "trainer" ? openTestLectureCodes(activeTest.account.id) : Promise.resolve([]),
        recentTestReactions(activeTest.account.testGroupId ?? activeTest.account.id, 30),
      ])
    : [false, [], []];
  const nowMs = activeTest ? new Date().getTime() : 0;

  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`}>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <header className="border-b-[3px] border-ink bg-navy text-paper">
          <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-ink bg-acm">
                <span className="-rotate-45 font-pixel text-[7px] text-white">acm</span>
              </span>
              <span className="font-pixel text-[10px] leading-relaxed sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// REVIEWS"}</span>
              </span>
            </Link>
            <Link href="/trainer" className="ml-auto font-term text-lg text-sky hover:text-phosphor">
              staff login ▶
            </Link>
          </div>
        </header>
        <div className="checker" aria-hidden />
        {activeTest && activeTest.account.testExpiresAt && (
          <TestModeBanner
            role={activeTest.role}
            name={activeTest.account.name}
            groupId={activeTest.account.testGroupId ?? activeTest.account.id}
            expiresAtMs={activeTest.account.testExpiresAt.getTime()}
            nowMs={nowMs}
            hasReturn={hasReturn}
            openCodes={openCodes}
            reactions={reactions.map((r) => ({
              id: r.id,
              kind: r.kind,
              action: r.action,
              summary: r.summary,
              at: r.at.toISOString(),
            }))}
          />
        )}
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
        <footer className="border-t-[3px] border-ink bg-ink py-4 text-center font-term text-lg text-phosphor">
          &gt; reviews are anonymous. no names, no emails, no IPs stored.<span className="blink">_</span>{" "}
          <Link href="/privacy" className="underline hover:text-paper">privacy</Link>
        </footer>
        <LookFx />
      </body>
    </html>
  );
}
