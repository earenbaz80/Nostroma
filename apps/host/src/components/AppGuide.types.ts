/** One translated section of the App guide. Keys match the English source. */
export type GuideTranslation = Record<string, {
  title: string;
  intro: string;
  items: Record<string, { name: string; text?: string }>;
}>;
