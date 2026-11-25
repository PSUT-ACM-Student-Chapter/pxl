import { CopyButton } from "@/components/CopyButton";
import { parseMarkdown, type InlineNode } from "@/lib/markdown";

function Inlines({ nodes }: { nodes: InlineNode[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        if (n.type === "text") return <span key={i}>{n.text}</span>;
        if (n.type === "code") {
          return (
            <code key={i} className="border border-line/40 bg-beige/70 px-1 py-0.5 font-mono text-[0.85em]">
              {n.text}
            </code>
          );
        }
        if (n.type === "strong") return <strong key={i} className="font-semibold">{n.text}</strong>;
        if (n.type === "em") return <em key={i}>{n.text}</em>;
        return (
          <a key={i} href={n.url} target="_blank" rel="noreferrer noopener" className="font-semibold text-acm-dark underline hover:text-acm">
            {n.label} ↗
          </a>
        );
      })}
    </>
  );
}

/** Safe Markdown renderer for lecture notes, walkthroughs and hints. */
export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  const blocks = parseMarkdown(text);
  if (!blocks.length) return null;
  return (
    <div className={`space-y-3 text-sm leading-relaxed ${className}`}>
      {blocks.map((b, i) => {
        if (b.type === "heading") {
          const cls =
            b.level === 1
              ? "font-pixel text-sm text-title pt-2"
              : b.level === 2
                ? "font-pixel text-xs text-title pt-1.5"
                : "font-semibold text-base text-title pt-1";
          return (
            <h3 key={i} className={cls}>
              <Inlines nodes={b.inlines} />
            </h3>
          );
        }
        if (b.type === "code") {
          return (
            <div key={i} className="border-2 border-line bg-navy text-paper">
              <div className="flex items-center justify-between border-b-2 border-line/50 bg-ink/30 px-2.5 py-1">
                <span className="font-pixel text-[8px] uppercase text-paper/75">{b.lang || "code"}</span>
                <CopyButton text={b.code} label="COPY" />
              </div>
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
                <code>{b.code}</code>
              </pre>
            </div>
          );
        }
        if (b.type === "quote") {
          return (
            <blockquote key={i} className="border-l-4 border-acm bg-sky/20 px-3 py-2 text-ink/90">
              {b.lines.map((line, j) => (
                <p key={j} dir="auto">
                  <Inlines nodes={line} />
                </p>
              ))}
            </blockquote>
          );
        }
        if (b.type === "list") {
          const Tag = b.ordered ? "ol" : "ul";
          return (
            <Tag key={i} className={`space-y-1 pl-5 ${b.ordered ? "list-decimal" : "list-disc"}`}>
              {b.items.map((item, j) => (
                <li key={j} dir="auto">
                  <Inlines nodes={item} />
                </li>
              ))}
            </Tag>
          );
        }
        if (b.type === "hr") return <hr key={i} className="border-t-2 border-line/20" />;
        return (
          <p key={i} dir="auto" className="whitespace-pre-line">
            <Inlines nodes={b.inlines} />
          </p>
        );
      })}
    </div>
  );
}
