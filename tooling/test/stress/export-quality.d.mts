export function referenceOnlyOption(args: readonly string[]): boolean;

export function saveResults(
  report: {
    results: readonly {
      name: string;
      error?: string;
      trials?: readonly object[];
      metrics?: object;
    }[];
  },
  images: Readonly<Record<string, string>>
): Promise<{ out: string; ok: boolean }>;
