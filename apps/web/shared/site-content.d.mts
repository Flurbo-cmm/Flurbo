export type FaqPart = string | { text: string; href: string };
export type FaqEntry = { question: string; answer: FaqPart[] };
export type PageMeta = { title: string; description: string; index: boolean; theme: string };
export const DEFINITION: string;
export const PROFILES: { x: string };
export const FOUNDER: { name: string; url: string };
export const PROOF: { pool: string; questionTx: string };
export const LANDING: {
  title: string; lede: string; waysTitle: string; close: string;
  ways: { title: string; text: string }[];
  proof: { title: string; text: string };
};
export const DOCS_INTRO: { title: string; lede: string };
export const DOCS_SECTIONS: [string, [string, string][]][];
export const DOCS_FAQ: FaqEntry[];
export function faqText(entry: FaqEntry): string;
export const PAGES: Record<string, PageMeta>;
export function pageTitle(location: string): string;
