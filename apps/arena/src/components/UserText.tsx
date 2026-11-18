import { cleanText } from "@/lib/user-text";

/**
 * Text a member wrote, shown in its own direction: Arabic right to left,
 * English left to right, mixed text in the order it was typed (dir="auto").
 */
export function UserText({ text, as: Tag = "p", className }: { text: string; as?: "p" | "span"; className?: string }) {
  return (
    <Tag dir="auto" className={className}>
      {cleanText(text)}
    </Tag>
  );
}
