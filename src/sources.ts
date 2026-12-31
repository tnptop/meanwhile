export type Candidate = {
  source: string;
  sessionId: string;
  location: string;
  title?: string;
  activityAt?: string;
  directory?: string;
  linkedClaudeId?: string;
  linkedLocation?: string;
  linkedTitle?: string;
  anchorPath?: string;
};

export type History = {
  messages: { role: "user" | "assistant"; text: string; time?: string }[];
  warnings: string[];
};
