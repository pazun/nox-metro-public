export interface ValidatorCity {
  slug: string; name: string; countryPage: string;
  found: Record<'sub' | 'lr' | 'st' | 'int', [number, number]>; errors: string[]; warnings: number;
}
export interface SystemDef {
  id: string; city: string; cityArticle: string; country: string;
  /** Public name of the network. When absent the pipeline builds "<city> rail transit" style names from operators. */
  name?: string;
  /** Slugs in the discovery index. */
  sources: string[];
  /** Matching rows of the independent metro list, used for cross-checks and for the metro category. */
  metros: string[];
  /** Curated line overrides, keyed by generated line id. */
  lines?: Record<string, { drop?: boolean; name?: string; color?: string; mode?: string; ref?: string }>;
  notes?: string;
}
export interface WikiMetro {
  name: string; article: string; city: string; country: string; opened?: number; stations?: number; lengthKm?: number;
  qid?: string; operators?: string[]; website?: string; labels?: Record<string, string>;
}
