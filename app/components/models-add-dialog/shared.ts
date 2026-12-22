export type DraftModel = {
  id: string;
  name: string;
  contextWindow: string;
  maxTokens: string;
};

export function formatContext(value: number): string {
  if (value >= 1_000_000) return `${Number((value / 1_000_000).toFixed(1))}M`;
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
}
