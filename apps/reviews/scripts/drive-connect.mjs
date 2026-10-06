// One-time setup: connects the chapter's Google account for Drive exports.
//
//   npm run drive:connect
//
// Asks for the OAuth client ID/secret (from Google Cloud Console), opens the
// Google consent screen, creates an "ACM Trainer Reviews" folder, writes the
// GOOGLE_* variables into .env.local, and stores them in the linked Vercel
// project's Production environment. Secrets are never printed.

import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline/promises";
import { google } from "googleapis";

const ENV_FILE = ".env.local";
const SCOPES = ["https://www.googleapis.com/auth/drive.file"];
const ROOT_NAME = "ACM Trainer Reviews";

if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const rl = createInterface({ input: process.stdin, output: process.stdout });
async function ask(label, current) {
  if (current) return current;
  const v = (await rl.question(`${label}: `)).trim();
  if (!v) throw new Error(`${label} is required`);
  return v;
}

function saveEnv(values) {
  let text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const re = new RegExp(`^${key}=.*$`, "m");
    text = re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, "\n")}${line}\n`;
  }
  writeFileSync(ENV_FILE, text, { mode: 0o600 });
}

// Pipes each value through stdin so it never appears in the process list or output.
function saveToVercel(values) {
  if (!existsSync(".vercel/project.json")) {
    console.log("! No linked Vercel project here; skipped Vercel. Add the GOOGLE_* values in the dashboard.");
    return false;
  }
  for (const [key, value] of Object.entries(values)) {
    const r = spawnSync("npx", ["vercel", "env", "add", key, "production", "--sensitive", "--force", "--non-interactive"], {
      input: value,
      encoding: "utf8",
    });
    if (r.status !== 0) {
      console.error(`✖ Couldn't save ${key} to Vercel. Add the GOOGLE_* values in the Vercel dashboard instead.`);
      return false;
    }
  }
  return true;
}

function waitForCode(server) {
  return new Promise((resolve, reject) => {
    server.on("request", (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const code = url.searchParams.get("code");
      const error = url.searchParams.get("error");
      if (!code && !error) return res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        error
          ? "<h1>Access was not granted.</h1><p>You can close this tab.</p>"
          : "<h1>PXL is connected to Google Drive ✔</h1><p>You can close this tab and go back to the terminal.</p>",
      );
      if (error) reject(new Error(`Google returned: ${error}`));
      else resolve(code);
    });
  });
}

console.log("\n▣ PXL → Google Drive setup\n");
console.log("Paste the OAuth client from Google Cloud Console (type: Desktop app).\n");
let clientId, clientSecret;
try {
  clientId = await ask("Client ID", process.env.GOOGLE_CLIENT_ID);
  clientSecret = await ask("Client secret", process.env.GOOGLE_CLIENT_SECRET);
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exit(1);
} finally {
  rl.close();
}

const server = createServer().listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const redirectUri = `http://127.0.0.1:${server.address().port}`;

const auth = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
const consentUrl = auth.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: SCOPES });

console.log("\nOpening Google in your browser. Sign in with the CHAPTER account (not your personal one).");
console.log(`If it doesn't open, visit:\n${consentUrl}\n`);
execFile(process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open", [consentUrl], () => {});

try {
  const code = await waitForCode(server);
  const { tokens } = await auth.getToken(code);
  if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Run the script again.");
  auth.setCredentials(tokens);
  const drive = google.drive({ version: "v3", auth });

  // Reuse the folder from a previous run if the app can still see it.
  let folderId = process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID;
  if (folderId) {
    try {
      await drive.files.get({ fileId: folderId, fields: "id" });
    } catch {
      folderId = undefined;
    }
  }
  if (!folderId) {
    const res = await drive.files.create({
      requestBody: { name: ROOT_NAME, mimeType: "application/vnd.google-apps.folder" },
      fields: "id",
    });
    folderId = res.data.id;
  }

  const about = await drive.about.get({ fields: "user(emailAddress)" });
  const values = {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    GOOGLE_REFRESH_TOKEN: tokens.refresh_token,
    GOOGLE_DRIVE_ROOT_FOLDER_ID: folderId,
  };
  saveEnv(values);

  console.log(`✔ Connected as ${about.data.user?.emailAddress}`);
  console.log(`✔ Reviews folder: https://drive.google.com/drive/folders/${folderId}`);
  console.log(`✔ Saved GOOGLE_* settings to ${ENV_FILE}`);
  console.log("… Saving them to Vercel (Production)…");
  if (saveToVercel(values)) console.log("✔ Saved to Vercel. Redeploy so the live site picks them up.\n");
} catch (e) {
  console.error(`✖ ${e.message}`);
  process.exitCode = 1;
} finally {
  server.close();
}
