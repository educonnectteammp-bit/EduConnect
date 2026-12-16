/** EduConnect AI (S-81..S-95, A-208). */

export interface AiStatus {
  /** The college turned the assistant on. */
  enabled: boolean;
  /** The server has a Groq key and model. */
  configured: boolean;
  available: boolean;
  daily_limit: number;
  used_today: number;
  remaining_today: number;
}

export interface AiSource {
  kind: 'data' | 'guide' | 'college';
  title: string;
  /** An in-app path such as /attendance, when the source is a screen. */
  link?: string;
}

export type AiAnswerKind = 'model' | 'cache' | 'refusal' | 'not_found';
export type AiFeedback = 'helpful' | 'unhelpful';

export interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources: AiSource[];
  answer_kind: AiAnswerKind | null;
  feedback: AiFeedback | null;
  created_at: string;
}

export interface AiChatReply {
  conversation_id: string;
  conversation_title: string;
  question: AiMessage;
  message: AiMessage;
}

export interface AiConversationSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface AiConversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: AiMessage[];
}

export interface AiSettings {
  ai_enabled: boolean;
  ai_daily_limit: number;
  configured: boolean;
  model: string | null;
}

export interface AiUsageDay {
  day: string;
  requests: number;
  tokens_in: number;
  tokens_out: number;
  students: number;
}

export interface AiUsage {
  from: string;
  days: AiUsageDay[];
  totals: { requests: number; tokens_in: number; tokens_out: number };
  answers: {
    helpful: number;
    unhelpful: number;
    not_found: number;
    refused: number;
    cached: number;
  };
}

export type AiSourceType =
  | 'college_info'
  | 'calendar'
  | 'exam_rules'
  | 'attendance_policy'
  | 'fee_policy'
  | 'handbook'
  | 'faq'
  | 'procedure'
  | 'course_info'
  | 'public_document'
  | 'other';

export type AiKnowledgeStatus = 'draft' | 'published' | 'archived';

export interface AiKnowledgeDocument {
  id: string;
  title: string;
  source_type: AiSourceType;
  original_name: string | null;
  status: AiKnowledgeStatus;
  expires_at: string | null;
  chunk_count: number;
  indexed_at: string | null;
  created_at: string;
  updated_at: string;
  characters: number;
  created_by_name: string | null;
  updated_by_name: string | null;
}

export interface AiKnowledgeDetail extends AiKnowledgeDocument {
  content: string;
}

export interface AiKnowledgeList {
  documents: AiKnowledgeDocument[];
  source_types: AiSourceType[];
  max_file_mb: number;
}

export interface AiKnowledgeFields {
  title?: string;
  source_type?: AiSourceType;
  status?: AiKnowledgeStatus;
  expires_at?: string | null;
  content?: string;
}
