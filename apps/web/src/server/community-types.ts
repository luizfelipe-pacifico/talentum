/* Formas das respostas do Worker usadas pelas páginas da comunidade e da conta
   (contrato em docs/ARCHITECTURE.md, §3.5). */

export type Author = { profileId: string; publicName: string };

export type PostSummary = {
  id: string;
  title: string;
  excerpt: string;
  status: 'PUBLISHED' | 'CLOSED' | 'HIDDEN' | 'DELETED';
  createdAt: string;
  updatedAt: string;
  author: Author;
  voteCount: number;
  commentCount: number;
  viewerHasVoted: boolean;
  viewerIsAuthor: boolean;
};

export type PostDetail = PostSummary & { body: string };

export type Comment = {
  id: string;
  parentCommentId: string | null;
  body: string | null;
  status: 'PUBLISHED' | 'HIDDEN' | 'DELETED';
  createdAt: string;
  author: Author | null;
  voteCount: number;
  viewerHasVoted: boolean;
  viewerIsAuthor: boolean;
  /** O comentário é de quem vê e está oculto pela moderação: o texto vem para a autora. */
  viewerOwnsHidden?: boolean;
};

export type PostPage = { post: PostDetail; comments: Comment[]; viewerCanModerate: boolean };
export type PostList = { posts: PostSummary[]; nextCursor: string | null };
export type ProfilePage = { profile: { profileId: string; publicName: string; memberSince: string }; posts: PostSummary[] };

export type Report = {
  id: string;
  reason: string;
  createdAt: string;
  target: { type: 'POST' | 'COMMENT'; id: string; postId: string; preview: string; status: string };
};

export type Me = { user: { profileId: string; publicName: string; isModerator: boolean; memberSince: string } };
export type Session = { id: string; createdAt: string; lastSeenAt: string | null; current: boolean };
export type MfaStatus = { totp: 'NONE' | 'PENDING' | 'ACTIVE'; recoveryCodesRemaining: number; recoveryCodesToReveal: boolean };

/* Decisões da moderação e pedidos de revisão (contrato em docs/ARCHITECTURE.md, §3.5). */
export type AppealStatus = 'OPEN' | 'UPHELD' | 'RESTORED' | 'WITHDRAWN';

export type Decision = {
  id: string;
  action: 'HIDE' | 'DELETE';
  rule: string | null;
  reason: string;
  createdAt: string;
  appealUntil: string;
  target: {
    type: 'POST' | 'COMMENT';
    postId: string | null;
    commentId: string | null;
    preview: string | null;
    state: 'MODERATED' | 'RESTORED' | 'REMOVED' | 'SUPERSEDED';
  };
  canAppeal: boolean;
  appeal: { id: string; status: AppealStatus; statement: string; createdAt: string; decidedAt: string | null; response: string | null } | null;
};

export type DecisionList = { decisions: Decision[]; appealWindowDays: number };

export type QueuedAppeal = {
  id: string;
  statement: string;
  createdAt: string;
  decision: { id: string; action: 'HIDE' | 'DELETE'; rule: string | null; reason: string; createdAt: string; byViewer: boolean };
  target: { type: 'POST' | 'COMMENT'; postId: string | null; commentId: string | null; title: string | null; body: string; status: string };
};
