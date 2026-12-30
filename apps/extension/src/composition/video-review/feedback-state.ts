export type ReviewToastTone = 'info' | 'success' | 'warning';

type Issue = {
  source: string;
  id: string;
  priority: number;
};

interface Toast {
  revision: number;
  tone: ReviewToastTone;
  message: string;
}

export interface FeedbackState {
  issues: readonly Issue[];
  active: string | null;
  collapsed: readonly string[];
  revision: number;
  toast: Toast | null;
}

export const initialFeedback: FeedbackState = {
  issues: [],
  active: null,
  collapsed: [],
  revision: 0,
  toast: null,
};

export type FeedbackEvent =
  | { type: 'show'; issue: Issue }
  | { type: 'resolve'; source: string }
  | { type: 'collapse'; id: string }
  | { type: 'select'; id: string }
  | { type: 'toast'; tone: ReviewToastTone; message: string }
  | { type: 'expire'; revision: number };

/** Multiple views of the same failure share a single acknowledgement and recovery slot. */
export function reviewFeedbackState(state: FeedbackState, event: FeedbackEvent): FeedbackState {
  switch (event.type) {
    case 'show': {
      const current = state.issues.find((item) => item.id === state.active);
      const issues = [...state.issues, event.issue].sort((a, b) => b.priority - a.priority);
      if (state.issues.some((item) => item.id === event.issue.id)) return { ...state, issues };
      const active =
        !current || event.issue.priority > current.priority ? event.issue.id : current.id;
      return { ...state, issues, active, toast: null };
    }
    case 'resolve': {
      const issues = state.issues.filter((item) => item.source !== event.source);
      const collapsed = state.collapsed.filter((id) => issues.some((item) => item.id === id));
      const active = issues.some((item) => item.id === state.active)
        ? state.active
        : (issues.find((item) => !collapsed.includes(item.id))?.id ?? null);
      return { ...state, issues, active, collapsed };
    }
    case 'collapse': {
      const collapsed = [...state.collapsed, event.id];
      const active = state.issues.find((item) => !collapsed.includes(item.id))?.id ?? null;
      return { ...state, active, collapsed };
    }
    case 'select':
      return {
        ...state,
        active: event.id,
        collapsed: state.active ? state.collapsed.filter((id) => id !== event.id) : [],
        toast: null,
      };
    case 'toast': {
      if (state.active || !event.message) return state;
      const revision = state.revision + 1;
      return { ...state, revision, toast: { revision, tone: event.tone, message: event.message } };
    }
    case 'expire':
      return state.toast?.revision === event.revision ? { ...state, toast: null } : state;
  }
}
