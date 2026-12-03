export const languages: Array<Record<string, unknown>>;
export const parsers: Record<string, Record<string, unknown>>;
export const printers: Record<string, Record<string, unknown>>;

declare const plugin: {
  languages: typeof languages;
  parsers: typeof parsers;
  printers: typeof printers;
};

export default plugin;
