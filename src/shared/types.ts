export type PredictorMode =
  | 'builtin_panel'
  | 'builtin_ask_question'
  | 'subscription'
  | 'custom_api';

export type CustomApiProtocol = 'gemini' | 'openai_compatible' | 'anthropic';

export type OutputLanguage = 'auto' | 'zh' | 'en';

export type SendShortcut = 'ctrl_enter' | 'enter';

export interface PromptSuggestion {
  id: string;
  label: string;
  prompt: string;
  rationale?: string;
}

export interface CustomApiConfig {
  protocol: CustomApiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface SubscriptionConfig {
  model: string;
  timeoutMs: number;
}

export interface PluginConfig {
  mode: PredictorMode;
  autoTrigger: boolean;
  panelCompact: boolean;
  sendShortcut: SendShortcut;
  suggestionCount: number;
  contextTurns: number;
  maxCharsPerMessage: number;
  language: OutputLanguage;
  customSystemPrompt: string;
  subscription: SubscriptionConfig;
  customApi: CustomApiConfig;
}

/**
 * Redacted config safe to send to UI surfaces without exposing raw API keys.
 */
export interface PublicCustomApiConfig {
  protocol: CustomApiProtocol;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  hasApiKey: boolean;
  apiKeyMasked: string;
}

export interface PublicPluginConfig extends Omit<PluginConfig, 'customApi'> {
  customApi: PublicCustomApiConfig;
}

export interface ConfigUpdatePatch {
  mode?: PredictorMode;
  autoTrigger?: boolean;
  panelCompact?: boolean;
  sendShortcut?: SendShortcut;
  suggestionCount?: number;
  contextTurns?: number;
  maxCharsPerMessage?: number;
  language?: OutputLanguage;
  customSystemPrompt?: string;
  subscription?: Partial<SubscriptionConfig>;
  customApi?: Partial<CustomApiConfig> & { clearApiKey?: boolean };
}

export interface SubscriptionModelInfo {
  id: string;
  label: string;
}

export interface AgyEnvironmentStatus {
  installed: boolean;
  authenticated: boolean;
  executablePath?: string;
  message: string;
  checkedAt: string;
  models: SubscriptionModelInfo[];
}

export interface TurnTriggerEvent {
  eventId: string;
  conversationId: string;
  transcriptPath: string;
  lastUserInput: string;
  modelName?: string;
  cwd?: string;
  timestamp: string;
}

export type PredictionStatus = 'idle' | 'generating' | 'ready' | 'error';

export interface PredictionState {
  status: PredictionStatus;
  conversationId?: string;
  transcriptPath?: string;
  lastUserInput?: string;
  suggestions: PromptSuggestion[];
  sourceMode?: PredictorMode;
  sourceModel?: string;
  updatedAt?: string;
  error?: string;
  latencyMs?: number;
}

export interface ConversationSessionState {
  conversationId: string;
  title: string;
  transcriptPath?: string;
  lastUserInput?: string;
  cwd?: string;
  prediction: PredictionState;
  updatedAt: string;
}

export interface ConversationSessionSummary {
  conversationId: string;
  title: string;
  recentContent?: string;
  status: PredictionStatus;
  suggestionCount: number;
  updatedAt: string;
  cwd?: string;
  hasTranscriptContext: boolean;
}

export interface SessionStoreState {
  version: 2;
  activeConversationId?: string;
  sessions: Record<string, ConversationSessionState>;
}

export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface PanelStatePayload {
  config: PublicPluginConfig;
  prediction: PredictionState;
  agyStatus: AgyEnvironmentStatus;
  hasTranscriptContext: boolean;
  activeConversationId?: string;
  hostFocusedConversationId?: string;
  sessions: ConversationSessionSummary[];
}

export interface ProviderResult {
  suggestions: PromptSuggestion[];
  modelUsed: string;
  latencyMs: number;
}

export interface WorkspaceFileItem {
  name: string;
  relativePath: string;
  fullPath: string;
  kind: 'file' | 'dir';
  ext?: string;
}

export interface SearchFilesPayload {
  cwd: string;
  items: WorkspaceFileItem[];
}

export type SlashItemSource = 'workspace' | 'user' | 'plugin' | 'builtin' | 'command';

export interface SlashCommandItem {
  name: string;
  description: string;
  kind: 'skill' | 'command';
  source: SlashItemSource;
  sourceLabel: string;
  requiresCopy: boolean;
}

export interface ListSlashItemsPayload {
  cwd?: string;
  items: SlashCommandItem[];
}
