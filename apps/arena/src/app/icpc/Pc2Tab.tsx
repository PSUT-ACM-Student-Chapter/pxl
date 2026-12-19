import { Window } from "@/components/Window";
import { resolvePc2Url } from "@/lib/pc2-config";
import { Pc2ConfigHelper } from "./Pc2ConfigHelper";
import { Pc2ExportHelper, type Pc2ContestOption } from "./Pc2ExportHelper";
import { Pc2LaunchpadStatus, type Pc2EndpointCard } from "./Pc2LaunchpadStatus";

/** Standalone PC² backup stack launchpad, live status badges, pc2v9.ini editor, and accounts/CDP export helpers. */
export function Pc2Tab({
  contests = [],
  canManage = false,
}: {
  contests?: Pc2ContestOption[];
  canManage?: boolean;
}) {
  const filesUrl = resolvePc2Url(process.env.PC2_FILES_URL);
  const endpoints: Pc2EndpointCard[] = [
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
      description: "Drag-and-drop uploads for problem packages, test data, and live config/*.pc2v9.ini overrides (/home/pc2/files).",
      envName: "PC2_FILES_URL",
      exampleUrl: "https://pc2-files.psutacm.com",
      cta: "OPEN PC² FILES ▶",
      url: filesUrl,
    },
  ];

  return (
    <div className="space-y-6">
      <Window title="PC² BACKUP LAUNCHPAD">
        <Pc2LaunchpadStatus endpoints={endpoints} />
      </Window>

      <Window title="ACCOUNTS & CONTEST PACKAGE (CDP) EXPORT">
        <Pc2ExportHelper contests={contests} canManage={canManage} filesUrl={filesUrl} />
      </Window>

      <Window title="PC² CONFIG (pc2v9.ini) EDITOR">
        <Pc2ConfigHelper filesUrl={filesUrl} />
      </Window>

      <Window title="QUICK SETUP & TROUBLESHOOTING">
        <ul className="list-disc space-y-2 pl-5 text-sm text-ink/85">
          <li>
            <strong>Live <code className="font-mono text-xs">pc2v9.ini</code> overrides:</strong> upload or edit{" "}
            <code className="font-mono text-xs">config/wti.pc2v9.ini</code> or{" "}
            <code className="font-mono text-xs">config/server.pc2v9.ini</code> in <strong>PC² Files</strong>, then restart the service in Coolify.
            Delete the file to fall back to Coolify env vars.
          </li>
          <li>
            <strong>WTI 503 / scoreboard login failed:</strong> PC² logins use{" "}
            <code className="font-mono text-xs">&lt;type&gt;&lt;Account Id&gt;</code> (not Display Name).{" "}
            <code className="font-mono text-xs">scoreboard2</code> requires <strong>Account Id 2</strong> in PC² Admin (or set{" "}
            <code className="font-mono text-xs">WTI_SCOREBOARD_ACCOUNT=scoreboard1</code> for Account Id 1).
          </li>
          <li>
            <strong>Admin noVNC password:</strong> standard VNC auth truncates <code className="font-mono text-xs">VNC_PASSWORD</code> to the
            first <strong>8 characters</strong>.
          </li>
          <li>
            <strong>Healthy containers returning 503:</strong> in Coolify, run <strong>Servers → Proxy → Restart Proxy</strong> if{" "}
            <code className="font-mono text-xs">coolify-proxy</code> lost its Docker socket connection.
          </li>
        </ul>
      </Window>
    </div>
  );
}
