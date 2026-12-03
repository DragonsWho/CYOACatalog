// Shared types of the review queue (PipelineReviewPanel list + one-game-at-a-time stream).

export interface ReviewTag { id: string; name: string; }

export interface ReviewItem {
  id: string;
  slug: string;
  title: string;
  author: string;
  type: string;  // "SFW" | "NSFW" | ""
  hosted_url: string;
  description: string;
  publish_mode: string;  // create | update | skip
  review_reasons: string[];  // dedup ambiguity flags (s06b, dedup v3)
  dedup_note: string;
  dedup_candidate: string;  // suspected-duplicate games record id
  dedup_candidate_title: string;
  moderator_note: string;
  image: string;  // staged cover filename ("" if none) — see ReviewScreenshot
  tags: ReviewTag[];  // resolved catalog tags (relation), editable
  authors: ReviewTag[];  // resolved authors (relation) — source of truth for `author`
  aliases: string;  // aliases, one per line
  has_aliases: boolean;  // the aliases field may not exist in the queue schema yet
  source_url: string;  // original link the game was harvested from
  original_url: string;  // canonical fallback for source_url
  nsfw: boolean;
  community: boolean;  // suggested by a user via /add-next (server sorts these first)
  submitter: string;
  created: string;
}

export type ReviewFlagKind = 'junk' | 'escalate' | 'ready';

export interface ReviewFlag { kind: ReviewFlagKind; note?: string; by?: string; at?: string; }

// Light per-item facts from Go /api/review/overview (kind, pages, rework, split, flag) — the JSVM
// list doesn't parse `data`. Also carries awaiting_split items, which the JSVM list omits.
export interface OverviewItem {
  id: string; slug: string; title: string; author: string; state: string;
  kind: string;  // img | link
  pages: number; previews: number; created: string;
  rework?: { note?: string; by?: string; at?: string };
  split_plan: boolean; version?: string; archive_dir?: string;
  markup?: { at?: string; pages?: number; cards?: number };  // card markup done (laptop Sol shift)
  flag?: ReviewFlag;  // moderator verdict short of approve/reject (review_workbench.go rwFlag)
}

export const FLAG_TEXT: Record<ReviewFlagKind, string> = {
  junk: '🗑 Probably junk',
  escalate: '⬆ Passed up',
  ready: '✓ Checked – waits for card markup',
};
