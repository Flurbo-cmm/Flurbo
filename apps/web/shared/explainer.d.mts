export type Segment = string | { cite: number } | { text: string; href: string } | { math: string };
export type ArticleTable = { id: string; caption: string; head: string[]; rows: string[][]; rowHeaders?: boolean; numeric?: boolean };
export type Block = { p: Segment[]; eq?: undefined; table?: undefined } | { eq: string; n: number; p?: undefined; table?: undefined }
  | { table: ArticleTable; p?: undefined; eq?: undefined };
export type Reference = { id: number; authors: string; year: string; title: string; venue: string; url?: string };
export const ARTICLE: {
  path: string; title: string; headline: string; standfirst: string; published: string;
  author: { name: string; url: string };
  abstract: Segment[];
  sections: { id: string; heading: string; blocks: Block[] }[];
  references: Reference[];
};
export type MathPart = { text: string; sub?: undefined; sup?: undefined } | { sub: string; text?: undefined; sup?: undefined } | { sup: string; text?: undefined; sub?: undefined };
export function mathParts(source: string): MathPart[];
export function equation(source: string): string;
export function segmentText(segments: Segment[]): string;
export function articleText(): string;
