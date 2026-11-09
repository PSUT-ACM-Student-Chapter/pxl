import type { Metadata, Viewport } from "next";
import { IBM_Plex_Mono, Press_Start_2P, VT323 } from "next/font/google";
import { LookFx } from "@/components/LookFx";
import { ThemeToggle } from "@/components/ThemeToggle";
import "./globals.css";

const pressStart = Press_Start_2P({ weight: "400", subsets: ["latin"], variable: "--font-press-start" });
const vt323 = VT323({ weight: "400", subsets: ["latin"], variable: "--font-vt323" });
const plexMono = IBM_Plex_Mono({ weight: ["400", "600"], subsets: ["latin"], variable: "--font-plex-mono" });

const DESCRIPTION = "A free online compiler for C++, Java and Python by the PSUT ACM Student Chapter. Write, run and share code in your browser: no sign-up.";

export const metadata: Metadata = {
  metadataBase: new URL("https://ide.psutacm.com"),
  title: "PXL IDE · PSUT ACM online compiler",
  description: DESCRIPTION,
  openGraph: { title: "PXL IDE · PSUT ACM online compiler", description: DESCRIPTION, url: "https://ide.psutacm.com", siteName: "PSUT ACM", type: "website" },
};

export const viewport: Viewport = { themeColor: "#0b1f4b" };

// Light/dark before the first paint: the choice saved in this browser, else the device's.
const themeScript = `try{var t=localStorage.getItem("pxl-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${pressStart.variable} ${vt323.variable} ${plexMono.variable} h-full`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="flex min-h-full flex-col font-sans antialiased">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-amber focus:p-2 focus:font-pixel focus:text-[10px]">
          Skip to the editor
        </a>
        <header className="site-header border-b-[3px] border-line bg-navy text-paper">
          <div className="mx-auto flex max-w-[1600px] items-center gap-4 px-4 py-2.5">
            <a href="https://psutacm.com" className="flex shrink-0 items-center gap-3" aria-label="PSUT ACM">
              <span className="grid h-9 w-9 rotate-45 place-items-center border-[3px] border-line bg-acm">
                <span className="font-pixel -rotate-45 text-[8px] text-white">acm</span>
              </span>
              <span className="font-pixel hidden text-[10px] leading-relaxed sm:inline sm:text-xs">
                PSUT ACM <span className="text-phosphor">{"// IDE"}</span>
              </span>
            </a>
            <p className="hidden font-term text-lg text-paper/80 md:block">&gt; write, run and share C++, Java and Python. no sign-up.</p>
            <nav aria-label="PSUT ACM" className="ml-auto flex items-center gap-3 font-term text-xl">
              <a href="https://arena.psutacm.com" className="hover:text-phosphor">
                arena ↗
              </a>
              <ThemeToggle />
            </nav>
          </div>
        </header>
        <main id="main" className="flex-1">
          {children}
        </main>
        <footer className="border-t-[3px] border-line bg-navy px-4 py-3 text-center font-term text-lg text-paper/80">
          PXL IDE by the{" "}
          <a href="https://psutacm.com" className="underline hover:text-phosphor">
            PSUT ACM Student Chapter
          </a>{" "}
          · code runs in an isolated sandbox (5 s per run, no internet) · your files stay in this browser
        </footer>
        <LookFx />
      </body>
    </html>
  );
}
