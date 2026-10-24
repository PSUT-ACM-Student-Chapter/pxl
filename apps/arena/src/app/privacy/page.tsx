import { Window } from "@/components/Window";

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="font-pixel text-lg text-title">PRIVACY</h1>
      <Window title="WHAT_ARENA_STORES.TXT">
        <ul className="list-disc space-y-2 pl-5">
          <li>From Google: your <strong>name and university email</strong>. Nothing else (no contacts, no Drive, no password).</li>
          <li>From Codeforces: your <strong>public</strong> profile, rating history and accepted problems — the same things anyone can see on codeforces.com.</li>
          <li>Your duels and their results, plus your batch year if you enter one.</li>
          <li>
            Only if you run <strong>/link</strong> in the club Discord: your <strong>Discord user ID</strong>, so the PXL bot knows which Arena account is yours. Not
            your messages, servers or friends.
          </li>
          <li>
            Code you save in the <strong>PXL IDE</strong>, with its input and tests. It&apos;s private unless you turn on a share link, which anyone with the link
            can read. Your code runs in an isolated machine with no internet and is not kept there after it finishes.
          </li>
          <li>
            What you send from <strong>Help</strong> (add-on ideas and bug reports, and the page you were on), linked to your account so the committee can
            follow up. Only admins see them; you see their status and any reply.
          </li>
          <li>
            When you <strong>Ask PXL</strong> in the IDE: your question, your code and the test or error you asked about are sent to an AI service to write the
            answer: Google&apos;s Gemini (free tier), or Groq as a backup. On Google&apos;s free tier, Google may use what you send to improve its products, and people
            at Google may review it, so don&apos;t put personal information in your questions. The Arena itself stores only how many questions you asked, never the
            questions or your code.
          </li>
          <li>A login cookie for this site only.</li>
        </ul>
      </Window>
      <Window title="WHAT_IT_DOESNT.TXT">
        <ul className="list-disc space-y-2 pl-5">
          <li>Your source code (Codeforces doesn&apos;t share it).</li>
          <li>IP addresses, attendance, or anything about lectures.</li>
          <li>Your Discord messages: the bot only sees the commands you send it.</li>
          <li>
            <strong>Anything from PXL Reviews.</strong> The Arena and Reviews are separate apps with separate databases
            and logins. Your Arena login is never sent to Reviews, and Reviews never learns who you are.
          </li>
        </ul>
      </Window>
      <Window title="YOUR_CONTROLS.TXT">
        <ul className="list-disc space-y-2 pl-5">
          <li>Hide yourself from public scoreboards and profiles any time in your settings.</li>
          <li>Disconnect your Discord account any time in your settings.</li>
          <li>Ask the committee to delete your account and everything linked to it.</li>
        </ul>
      </Window>
    </div>
  );
}
