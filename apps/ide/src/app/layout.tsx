import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import { connection } from "next/server";
import { LookFx } from "@pxl/ui/LookFx";
import { OfflineShellRegister } from "@/components/OfflineShellRegister";
import { PostHogAnalytics } from "@/components/PostHogAnalytics";
import { readPostHogConfig } from "@/lib/posthog";
import { themeScript } from "@/lib/themes";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start", preload: false });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323", preload: false });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

const DESCRIPTION = "A free online compiler for C++, Java and Python by the PSUT ACM Student Chapter. Write, run and share code in your browser: no sign-up.";

export const metadata: Metadata = {
  metadataBase: new URL("https://ide.psutacm.com"),
  title: "PXL IDE · PSUT ACM online compiler",
  description: DESCRIPTION,
  openGraph: { title: "PXL IDE · PSUT ACM online compiler", description: DESCRIPTION, url: "https://ide.psutacm.com", siteName: "PSUT ACM", type: "website" },
};

export const viewport: Viewport = { themeColor: "#0b1f4b" };


const RUN_ORIGIN = new URL(process.env.NEXT_PUBLIC_RUN_URL?.trim() || "https://arena.psutacm.com/api/ide/public-run").origin;
const CF_BEACON_TOKEN = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim();

export default async function RootLayout({ children }: LayoutProps<"/">) {
  await connection();
  const posthog = readPostHogConfig();

  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`} suppressHydrationWarning>
      <head>
        <link rel="preconnect" href={RUN_ORIGIN} crossOrigin="anonymous" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-dvh flex-col font-sans antialiased md:h-dvh md:overflow-hidden">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to the editor
        </a>
        {/* The IDE is the whole window (its own title and status bars). */}
        <main id="main" className="flex min-h-0 flex-1 flex-col">
          {children}
        </main>
        <LookFx mode="outfit-only" />
        <OfflineShellRegister />
        {posthog && <PostHogAnalytics apiKey={posthog.apiKey} uiHost={posthog.hosts.uiHost} />}
        {CF_BEACON_TOKEN && (
          <script
            defer
            src="https://static.cloudflareinsights.com/beacon.min.js"
            data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN })}
          />
        )}
      </body>
    </html>
  );
}
