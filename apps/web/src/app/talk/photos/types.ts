/** Per-session photo attachment state kept in memory (never written to localStorage). */
export type PhotoDraft = {
  images: string[];
  loading: boolean;
  error: string;
};

export const EMPTY_PHOTO_DRAFT: PhotoDraft = {
  images: [],
  loading: false,
  error: "",
};

export type PhotoDrafts = {
  get: (session: string | null) => PhotoDraft;
  add: (session: string, files: Iterable<File>) => void;
  removeAt: (session: string, index: number) => void;
  restore: (session: string, images: string[]) => void;
  clear: (session: string) => void;
  /** How many photos are held here, for every session, counting any still being prepared. */
  held: () => number;
  subscribe: (listener: () => void) => () => void;
};
