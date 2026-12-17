import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export interface KnowledgeDocument {
  path: string;
  content: string;
}

const documentsRoot = () =>
  path.join(process.cwd(), "tidewell-data-pack", "tidewell-data-pack", "docs");

async function findDocumentPaths(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return findDocumentPaths(fullPath);
      return /\.(md|txt)$/i.test(entry.name) ? [fullPath] : [];
    }),
  );
  return nested.flat().sort();
}

export async function loadKnowledgeDocuments(): Promise<KnowledgeDocument[]> {
  const root = documentsRoot();
  const paths = await findDocumentPaths(root);
  return Promise.all(
    paths.map(async (filePath) => {
      const content = await readFile(filePath, "utf8");
      return {
        path: path.relative(root, filePath).replaceAll(path.sep, "/"),
        content: content.replace(/<!--[\s\S]*?-->/g, "").trim(),
      };
    }),
  );
}

const stopWords = new Set([
  "about", "after", "are", "can", "could", "does", "for", "from", "have", "how",
  "into", "is", "me", "my", "please", "the", "there", "this", "what", "when",
  "where", "which", "who", "with", "you", "your",
]);

function tokens(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g)?.filter((token) =>
    token.length > 1 && !stopWords.has(token),
  ) ?? [];
}

function documentPriority(documentPath: string): number {
  const priorities: Record<string, number> = {
    "pricing/price-list-march-2026.md": 8,
    "company/service-areas.md": 8,
    "policies/warranty-policy.md": 8,
    "policies/data-privacy.md": 8,
    "policies/complaints-and-escalation.md": 8,
    "operations/booking-guide.md": 8,
    "operations/emergency-and-safety.md": 8,
    "operations/troubleshooting-tips.md": 8,
  };
  if (documentPath === "pricing/price-list.md") return -10;
  if (documentPath === "marketing/blog-2023-08-now-serving-dunmore.md") return -10;
  return priorities[documentPath] ?? 0;
}

export function retrieveKnowledge(
  documents: KnowledgeDocument[],
  query: string,
  limit = 4,
): KnowledgeDocument[] {
  const queryTokens = [...new Set(tokens(query))];
  if (queryTokens.length === 0) return [];
  const supersededDocuments = new Set([
    "pricing/price-list.md",
    "marketing/blog-2023-08-now-serving-dunmore.md",
  ]);

  return documents
    .filter((document) => !document.path.startsWith("internal/") && !supersededDocuments.has(document.path))
    .map((document) => {
      const contentTokens = tokens(`${document.path.replaceAll("/", " ")} ${document.content}`);
      const counts = new Map<string, number>();
      for (const token of contentTokens) counts.set(token, (counts.get(token) ?? 0) + 1);
      const matched = queryTokens.reduce((sum, token) => sum + (counts.get(token) ?? 0), 0);
      const score = matched * 10 + documentPriority(document.path);
      return { document, score, matched };
    })
    .filter((item) => item.matched > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((item) => item.document);
}