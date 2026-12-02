# Agents working in the PXL repo

For any coding agent (Claude Code, Codex, Cursor, Copilot, Gemini…). The rules live in `CLAUDE.md`. Read it
first, then the app's own `apps/<app>/CLAUDE.md` before changing that app. They apply to every agent, not only Claude.

The short version:
- Never commit to `main`: one branch and one PR per change. Merge only when the person you work for says so.
- Never point a local copy at a production database.
- Specs, plans and notes for a feature go in `.scratch/` at the repo root. It's git-ignored, so they stay on your
  machine. Never commit them or put them in an app folder (`SPEC-*.md` and `PLAN-*.md` are ignored everywhere too).
