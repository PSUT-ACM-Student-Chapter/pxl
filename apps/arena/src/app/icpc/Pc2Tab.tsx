import { Window } from "@/components/Window";

function resolvePc2Url(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLocal && process.env.NODE_ENV !== "production")) {
      return null;
    }
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return cleanPath ? `${parsed.origin}${cleanPath}` : parsed.origin;
  } catch {
    return null;
  }
}

type Pc2Endpoint = {
  key: string;
  title: string;
  description: string;
  envName: string;
  exampleUrl: string;
  cta: string;
  url: string | null;
};

/** Standalone PC² backup stack launchpad (WTI, Admin noVNC, Files) — direct domain links only, no Arena integration. */
export function Pc2Tab() {
  const endpoints: Pc2Endpoint[] = [
    {
      key: "wti",
      title: "WEB TEAM INTERFACE (WTI)",
      description: "Student and team portal for submitting solutions, clarifications, and viewing the PC² scoreboard.",
      envName: "PC2_WTI_URL",
      exampleUrl: "https://pc2.psutacm.com",
      cta: "OPEN PC² WTI ▶",
      url: resolvePc2Url(process.env.PC2_WTI_URL),
    },
    {
      key: "admin",
      title: "ADMIN & JUDGE CONSOLE (noVNC)",
      description: "Browser desktop for pc2admin and pc2judge. Protected by Traefik Basic Auth and VNC password.",
      envName: "PC2_ADMIN_URL",
      exampleUrl: "https://pc2-admin.psutacm.com",
      cta: "OPEN PC² ADMIN ▶",
      url: resolvePc2Url(process.env.PC2_ADMIN_URL),
    },
    {
      key: "files",
      title: "FILES MANAGER",
      description: "Drag-and-drop uploads for problem packages and test data mounted at /home/pc2/files.",
      envName: "PC2_FILES_URL",
      exampleUrl: "https://pc2-files.psutacm.com",
      cta: "OPEN PC² FILES ▶",
      url: resolvePc2Url(process.env.PC2_FILES_URL),
    },
  ];

  return (
    <div className="space-y-6">
      <Window title="PC² BACKUP LAUNCHPAD">
        <p className="mb-4 text-sm text-ink/80">
          Standalone <strong>PC²</strong> backup stack (no Arena SSO or database integration). Uses its own Traefik Basic Auth, VNC, and PC²
          contest credentials.
        </p>

        <div className="space-y-3">
          {endpoints.map((ep) => (
            <div
              key={ep.key}
              className="flex flex-wrap items-center justify-between gap-4 border-[3px] border-line bg-surface p-3"
            >
              <div className="min-w-56 flex-1 space-y-1">
                <p className="font-pixel text-[9px] tracking-wider text-title">{ep.title}</p>
                <p className="text-sm text-ink/80">{ep.description}</p>
                {ep.url ? (
                  <p className="font-term text-lg text-acm-dark">&gt; target: {ep.url}</p>
                ) : (
                  <p className="font-term text-lg text-signal">
                    &gt; not configured yet: set <code className="font-mono text-xs">{ep.envName}={ep.exampleUrl}</code> in Coolify.
                  </p>
                )}
              </div>

              {ep.url ? (
                <a href={ep.url} target="_blank" rel="noopener noreferrer" className="btn">
                  {ep.cta}
                </a>
              ) : (
                <span className="border-[3px] border-line bg-panel px-3 py-2 font-pixel text-[9px] text-ink/50">UNCONFIGURED</span>
              )}
            </div>
          ))}
        </div>
      </Window>
    </div>
  );
}
