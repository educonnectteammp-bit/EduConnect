import type {
  ContactChangeRow,
  CorrectionField,
  PortalDashboard,
  PortalProfile,
  PortalQueries,
  PortalQuery,
  PortalStudent,
  ProfileUpdate,
  QueryInput,
  QueryStatus,
  StaffQuery,
  StaffQueryDetail,
  StaffQueryOptions,
  StaffQueryQuery,
} from './portal-types';
import type {
  Analytics,
  AnalyticsFilters,
  ReportDefinition,
  ReportFilters,
  ReportOptions,
  ReportResult,
} from './report-types';
import type {
  CommunicationPreferences,
  ContactIssue,
  DeliveryDetail,
  DeliveryQuery,
  DeliveryRow,
  EmailTemplateInput,
  NotificationSettings,
  NotificationSettingsInput,
  NotificationStats,
  PreferencesInput,
  PreviewInput,
  PushDevice,
  PushDeviceInput,
  PushDeviceList,
  RetryResult,
  TemplateCatalogue,
  TemplatePreview,
  WhatsAppSyncResult,
  WhatsAppTemplateInput,
} from './notification-types';
import type {
  AcademicOptions,
  AcademicRecord,
  AcademicResource,
  AdministratorInput,
  Assignment,
  AssignmentInput,
  AuditEntry,
  CollegeAdministrator,
  DashboardStats,
  GuardianLink,
  GuardianLinkInput,
  ImportReport,
  ImportResult,
  InboxCategory,
  InboxNotification,
  InstitutionDetail,
  InstitutionSettings,
  ListQuery,
  ParentDetail,
  ParentInput,
  ParentSummary,
  PermissionGrants,
  RolesMatrix,
  SearchResults,
  StudentHistory,
  StudentInput,
  StudentStatus,
  TeacherDetail,
  TeacherInput,
  TeacherSummary,
} from './admin-types';
import type {
  AttendanceOptions,
  AttendanceSessionDetail,
  AttendanceSessionSummary,
  AttendanceSheet,
  CreateSessionInput,
  DailyReport,
  MonthlyReport,
  ReportFormat,
  ShortageList,
  StudentAttendanceReport,
  SubjectReport,
  TeacherDashboard,
  UpdateSessionInput,
} from './attendance-types';
import type {
  Examination,
  ExaminationDetail,
  ExaminationInput,
  ExaminationQuery,
  ExaminationType,
  ExaminationTypeInput,
  ExamPaperInput,
  ExamReportOptions,
  GradingPreset,
  GradingScheme,
  GradingSchemeInput,
  MarkChange,
  MarkEntryInput,
  MarkSheet,
  MarkSheetSummary,
  PortalExamResult,
  PortalResultChild,
  PortalResultsView,
  ProgressView,
  PublicationDetail,
  ResultPreview,
  ResultSheetReport,
  SheetStatus,
  SubjectExamReport,
} from './exam-types';
import type {
  AdjustmentInput,
  AssignmentPreview,
  AssignmentResult,
  AssignmentTarget,
  CollectionsReport,
  DailyRunResult,
  DefaultersReport,
  FeeListSummary,
  FeePage,
  FeePayment,
  FeeReceipt,
  FeeReportKind,
  FeeStructure,
  FeeStructureInput,
  ObligationInput,
  OutstandingReport,
  PaymentInput,
  PaymentQuery,
  PaymentResult,
  PaymentSummary,
  PortalFeeChild,
  PortalFeeView,
  StructuresReport,
  StudentFee,
  StudentFeeDetail,
  StudentFeeQuery,
  StudentFeeUpdate,
} from './fee-types';
import type {
  AnnouncementDetail,
  AnnouncementDisplayStatus,
  AnnouncementInput,
  AnnouncementKind,
  AnnouncementOptions,
  AnnouncementSummary,
  DocumentAccessEntry,
  DocumentCategory,
  EventItem,
  FeedItem,
  FeedPage,
  FormAssignmentDetail,
  FormAssignmentQuery,
  FormAssignmentRow,
  FormDetail,
  FormInput,
  FormOptions,
  FormStatus,
  FormSummary,
  NoticeDetail,
  PortalFormDetail,
  PortalFormsOverview,
  ReminderCounts,
  ReminderRun,
  ReviewInput,
  StudentDocument,
  StudentDocuments,
  SubmitResult,
  SyncResult,
} from './comms-types';
import type { AuthTokens, SessionStore } from './session';
import type {
  LinkRequest,
  LinkRequestStatus,
  MyLinkRequest,
  ResetPasswordResult,
  SignupApplication,
  ClassChoice,
  ClassRequest,
  MyClass,
  MyClassRequest,
  SignupApproval,
  SignupCollege,
  SignupRequest,
  SignupRequestStatus,
  SignupRole,
  SignupSettings,
  SignupCreated,
  SignupSummary,
  AccountFilters,
  AccountRow,
  EmailLinkResult,
  EmailStatus,
  ReminderHistory,
  ReminderResult,
  VerificationSummary,
  StudentLinkCode,
  GuardianRemovalRow,
  GuardianRemovalStatus,
  MyGuardians,
} from './signup-types';
import type {
  AiChatReply,
  AiConversation,
  AiConversationSummary,
  AiFeedback,
  AiKnowledgeDetail,
  AiKnowledgeDocument,
  AiKnowledgeFields,
  AiKnowledgeList,
  AiSettings,
  AiStatus,
  AiUsage,
} from './ai-types';
import type {
  ApiEnvelope,
  ChildSummary,
  CurrentUser,
  DivisionRoster,
  HealthStatus,
  Institution,
  LoginResult,
  Page,
  Permission,
  ReadinessReport,
  Role,
  SessionInfo,
  SignInApp,
  StudentDetail,
  StudentSummary,
  TeacherAssignment,
  UserSummary,
} from './types';

/** Error thrown for any non-success response or network failure. */
export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(
    message: string,
    options: { code: string; status: number; details?: unknown; requestId?: string | null },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.requestId = options.requestId ?? null;
  }

  /** True when the request never got an HTTP response (offline, DNS, CORS, timeout). */
  get isNetworkError(): boolean {
    return this.status === 0;
  }

  /** Field -> messages map for 422 validation errors. */
  get fieldErrors(): Record<string, string[]> {
    if (typeof this.details !== 'object' || this.details === null) return {};
    const entries = Object.entries(this.details as Record<string, unknown>).filter(
      (entry): entry is [string, string[]] => Array.isArray(entry[1]),
    );
    return Object.fromEntries(entries);
  }
}

export interface ApiClientOptions {
  /** e.g. "http://localhost:5000" or "https://api.example.org" (no trailing /api/v1). */
  baseUrl: string;
  /** Signed-in session. Tokens are attached, refreshed and cleared automatically. */
  session?: SessionStore;
  /** Alternative token source (used when no session store is given). */
  getAccessToken?: () => string | null | Promise<string | null>;
  /** Called after the session was cleared because the server ended it. */
  onSessionExpired?: (reason: string) => void;
  /**
   * Institution a super administrator is working on, sent as X-Institution-ID.
   * College administrators never need it: the server always uses their own college.
   */
  getInstitutionId?: () => string | null;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** false for public endpoints (login, refresh, password reset): no token, no refresh. */
  auth?: boolean;
  /** Accept header; defaults to application/json. */
  accept?: string;
  /** Overrides the client's timeout (uploads take longer than reads). */
  timeoutMs?: number;
}

export const API_PREFIX = '/api/v1';
/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_SECONDS = 60;

type Query = Record<string, string | number | null | undefined>;

function toQuery(params: Query = {}): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** DOMException is missing in React Native (the mobile app shares this client). */
function timeoutError(): Error {
  if (typeof DOMException === 'function') return new DOMException('Timeout', 'TimeoutError');
  const error = new Error('Timeout');
  error.name = 'TimeoutError';
  return error;
}

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 15_000;
  const session = options.session;
  // Resolve fetch at call time so polyfills and test doubles installed later are used.
  const fetchImpl: typeof fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  async function accessToken(): Promise<string | null> {
    if (session) return session.get()?.access_token ?? null;
    return (await options.getAccessToken?.()) ?? null;
  }

  async function send(path: string, init: RequestOptions, token: string | null) {
    const headers: Record<string, string> = { Accept: init.accept ?? 'application/json' };
    const isForm = typeof FormData !== 'undefined' && init.body instanceof FormData;
    // FormData sets its own multipart Content-Type (with the boundary).
    if (init.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const institutionId = init.auth === false ? null : options.getInstitutionId?.();
    if (institutionId) headers['X-Institution-ID'] = institutionId;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(timeoutError()), init.timeoutMs ?? timeoutMs);
    const abortFromCaller = () => controller.abort(init.signal?.reason);
    init.signal?.addEventListener('abort', abortFromCaller, { once: true });

    try {
      return await fetchImpl(`${baseUrl}${API_PREFIX}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body:
          init.body === undefined
            ? undefined
            : isForm
              ? (init.body as FormData)
              : JSON.stringify(init.body),
        signal: controller.signal,
      });
    } catch (cause) {
      if (init.signal?.aborted) throw cause;
      const timedOut = cause instanceof Error && cause.name === 'TimeoutError';
      throw new ApiClientError(
        timedOut
          ? 'The server took too long to respond.'
          : 'Could not reach the EduConnect server. Check your connection and try again.',
        { code: timedOut ? 'timeout' : 'network_error', status: 0 },
      );
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', abortFromCaller);
    }
  }

  async function parse<T>(response: Response): Promise<ApiEnvelope<T>> {
    const requestId = response.headers.get('X-Request-ID');
    try {
      return (await response.json()) as ApiEnvelope<T>;
    } catch {
      // While the server starts or is replaced, the hosting service answers with a page of its own.
      throw new ApiClientError(
        response.status >= 500
          ? 'EduConnect is not available right now. Please try again in a minute.'
          : 'The server sent a response we could not read.',
        { code: 'invalid_response', status: response.status, requestId },
      );
    }
  }

  function toError(response: Response, envelope: ApiEnvelope<unknown>): ApiClientError {
    if (!envelope.success) {
      return new ApiClientError(envelope.error.message, {
        code: envelope.error.code,
        status: response.status,
        details: envelope.error.details,
        requestId: envelope.request_id,
      });
    }
    return new ApiClientError('Unexpected response from the server.', {
      code: 'invalid_response',
      status: response.status,
      requestId: envelope.request_id,
    });
  }

  function expire(reason: string) {
    if (!session?.get()) return;
    session.clear();
    options.onSessionExpired?.(reason);
  }

  /**
   * refreshed: new tokens stored. ended: the server refused, the session is gone.
   * unavailable: the server could not be asked (offline, 5xx); the session is kept.
   */
  type RefreshOutcome = 'refreshed' | 'ended' | 'unavailable';

  // One refresh at a time: parallel requests that all hit an expired token share it.
  let refreshing: Promise<RefreshOutcome> | null = null;

  function refreshSession(): Promise<RefreshOutcome> {
    const current = session?.get();
    if (!session || !current) return Promise.resolve('ended');
    refreshing ??= (async () => {
      try {
        const response = await send(
          '/auth/refresh',
          { method: 'POST', body: { refresh_token: current.refresh_token } },
          null,
        );
        const envelope = await parse<AuthTokens>(response);
        if (response.ok && envelope.success) {
          // Another tab may have signed out meanwhile; do not resurrect the session.
          if (session.get()?.refresh_token === current.refresh_token) session.set(envelope.data);
          return session.get() !== null ? 'refreshed' : 'ended';
        }
        if (response.status === 401 || response.status === 422) {
          expire(envelope.success ? 'expired' : envelope.error.code);
          return 'ended';
        }
        return 'unavailable';
      } catch {
        return 'unavailable'; // network trouble: keep the session for a later retry
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  function nearExpiry(): boolean {
    const tokens = session?.get();
    return !!tokens && tokens.expires_at - Date.now() / 1000 < REFRESH_MARGIN_SECONDS;
  }

  async function requestEnvelope<T>(
    path: string,
    init: RequestOptions = {},
  ): Promise<{ data: T; meta: Record<string, unknown> | undefined }> {
    const authenticated = init.auth !== false;
    if (authenticated && nearExpiry()) await refreshSession();

    let token = authenticated ? await accessToken() : null;
    let response = await send(path, init, token);

    if (response.status === 401 && authenticated && token && session) {
      const envelope = await parse<T>(response);
      const code = envelope.success ? 'unauthorized' : envelope.error.code;
      const outcome = code === 'invalid_token' ? await refreshSession() : 'ended';
      if (outcome === 'refreshed') {
        token = await accessToken();
        response = await send(path, init, token);
      } else if (outcome === 'unavailable') {
        throw new ApiClientError(
          'Could not reach the EduConnect server. Check your connection and try again.',
          { code: 'network_error', status: 0 },
        );
      } else {
        expire(code);
        throw toError(response, envelope);
      }
    }

    const envelope = await parse<T>(response);
    if (response.ok && envelope.success) return { data: envelope.data, meta: envelope.meta };
    if (response.status === 401 && authenticated && session) {
      expire(envelope.success ? 'unauthorized' : envelope.error.code);
    }
    throw toError(response, envelope);
  }

  /** Perform a request and return `data`, or throw ApiClientError. */
  async function request<T>(path: string, init?: RequestOptions): Promise<T> {
    return (await requestEnvelope<T>(path, init)).data;
  }

  async function page<T>(path: string, query: Query, signal?: AbortSignal): Promise<Page<T>> {
    const { data, meta } = await requestEnvelope<T[]>(`${path}${toQuery(query)}`, { signal });
    return {
      items: data,
      page: Number(meta?.page ?? 1),
      page_size: Number(meta?.page_size ?? data.length),
      total: Number(meta?.total ?? data.length),
    };
  }

  /** Fetch a file (CSV template, export). Returns the bytes and the server's file name. */
  async function download(
    path: string,
    signal?: AbortSignal,
  ): Promise<{ blob: Blob; fileName: string | null }> {
    const init: RequestOptions = { signal, accept: '*/*' };
    if (nearExpiry()) await refreshSession();
    let response = await send(path, init, await accessToken());
    if (response.status === 401 && session && (await refreshSession()) === 'refreshed') {
      response = await send(path, init, await accessToken());
    }
    if (!response.ok) throw toError(response, await parse<unknown>(response));
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    return { blob: await response.blob(), fileName: match?.[1] ?? null };
  }

  const enc = encodeURIComponent;

  function uploadForm(file: File | Blob, fileName: string, fields: Record<string, string> = {}) {
    const form = new FormData();
    form.append('file', file, fileName);
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    return form;
  }

  async function summaryPage<T, S>(
    path: string,
    query: Query,
    signal?: AbortSignal,
  ): Promise<FeePage<T, S>> {
    const { data, meta } = await requestEnvelope<T[]>(`${path}${toQuery(query)}`, { signal });
    return {
      items: data,
      page: Number(meta?.page ?? 1),
      page_size: Number(meta?.page_size ?? data.length),
      total: Number(meta?.total ?? data.length),
      summary: (meta?.summary ?? {}) as S,
      today: typeof meta?.today === 'string' ? meta.today : undefined,
    };
  }

  /**
   * Fee management (Phase 5). Office staff record payments; there is no online
   * payment call. Portal reads go through `fees.portal`.
   */
  const fees = {
    structures: {
      list: (
        query: {
          academic_year_id?: string;
          course_id?: string;
          semester_number?: number | string;
          active?: 'true' | 'false' | '';
          q?: string;
          page?: number;
          page_size?: number;
        } = {},
        signal?: AbortSignal,
      ) => page<FeeStructure>('/admin/fees/structures', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<FeeStructure>(`/admin/fees/structures/${enc(id)}`, { signal }),
      create: (body: FeeStructureInput) =>
        request<FeeStructure>('/admin/fees/structures', { method: 'POST', body }),
      update: (id: string, body: FeeStructureInput) =>
        request<FeeStructure>(`/admin/fees/structures/${enc(id)}`, { method: 'PATCH', body }),
      remove: (id: string) =>
        request<null>(`/admin/fees/structures/${enc(id)}`, { method: 'DELETE' }),
      preview: (id: string, body: AssignmentTarget) =>
        request<AssignmentPreview>(`/admin/fees/structures/${enc(id)}/assignment-preview`, {
          method: 'POST',
          body,
        }),
      assign: (id: string, body: AssignmentTarget) =>
        request<AssignmentResult>(`/admin/fees/structures/${enc(id)}/assign`, {
          method: 'POST',
          body,
        }),
    },
    studentFees: {
      list: (query: StudentFeeQuery = {}, signal?: AbortSignal) =>
        summaryPage<StudentFee, FeeListSummary>('/admin/fees/student-fees', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<StudentFeeDetail>(`/admin/fees/student-fees/${enc(id)}`, { signal }),
      create: (body: ObligationInput) =>
        request<StudentFeeDetail>('/admin/fees/student-fees', { method: 'POST', body }),
      update: (id: string, body: StudentFeeUpdate) =>
        request<StudentFeeDetail>(`/admin/fees/student-fees/${enc(id)}`, {
          method: 'PATCH',
          body,
        }),
      cancel: (id: string, reason: string) =>
        request<null>(`/admin/fees/student-fees/${enc(id)}/cancel`, {
          method: 'POST',
          body: { reason },
        }),
      recordPayment: (id: string, body: PaymentInput) =>
        request<PaymentResult>(`/admin/fees/student-fees/${enc(id)}/payments`, {
          method: 'POST',
          body,
        }),
      adjust: (id: string, body: AdjustmentInput) =>
        request<StudentFeeDetail>(`/admin/fees/student-fees/${enc(id)}/adjustments`, {
          method: 'POST',
          body,
        }),
    },
    reverseAdjustment: (id: string, reason: string) =>
      request<StudentFeeDetail>(`/admin/fees/adjustments/${enc(id)}/reverse`, {
        method: 'POST',
        body: { reason },
      }),
    payments: {
      list: (query: PaymentQuery = {}, signal?: AbortSignal) =>
        summaryPage<FeePayment, PaymentSummary>('/admin/fees/payments', query, signal),
      clear: (id: string, clearedOn?: string) =>
        request<PaymentResult>(`/admin/fees/payments/${enc(id)}/clear`, {
          method: 'POST',
          body: clearedOn ? { cleared_on: clearedOn } : {},
        }),
      bounce: (id: string, reason: string) =>
        request<PaymentResult>(`/admin/fees/payments/${enc(id)}/bounce`, {
          method: 'POST',
          body: { reason },
        }),
      reverse: (id: string, reason: string) =>
        request<PaymentResult>(`/admin/fees/payments/${enc(id)}/reverse`, {
          method: 'POST',
          body: { reason },
        }),
    },
    reports: {
      outstanding: (query: StudentFeeQuery = {}, signal?: AbortSignal) =>
        request<OutstandingReport>(`/admin/fees/reports/outstanding${toQuery(query)}`, {
          signal,
        }),
      defaulters: (
        query: {
          academic_year_id?: string;
          course_id?: string;
          division_id?: string;
          min_days?: number | string;
        } = {},
        signal?: AbortSignal,
      ) => request<DefaultersReport>(`/admin/fees/reports/defaulters${toQuery(query)}`, { signal }),
      collections: (
        query: { from?: string; to?: string; method?: string } = {},
        signal?: AbortSignal,
      ) =>
        request<CollectionsReport>(`/admin/fees/reports/collections${toQuery(query)}`, {
          signal,
        }),
      structures: (query: { academic_year_id?: string } = {}, signal?: AbortSignal) =>
        request<StructuresReport>(`/admin/fees/reports/structures${toQuery(query)}`, { signal }),
      download: (kind: FeeReportKind, query: Query, format: 'csv' | 'pdf', signal?: AbortSignal) =>
        download(`/admin/fees/reports/${kind}${toQuery({ ...query, format })}`, signal),
    },
    runDaily: () => request<DailyRunResult>('/admin/fees/run-daily', { method: 'POST', body: {} }),
    portal: {
      overview: (signal?: AbortSignal) => request<PortalFeeChild[]>('/fees/overview', { signal }),
      student: (id: string, signal?: AbortSignal) =>
        request<PortalFeeView>(`/fees/students/${enc(id)}`, { signal }),
    },
    receipt: (id: string, signal?: AbortSignal) =>
      request<FeeReceipt>(`/fees/payments/${enc(id)}/receipt`, { signal }),
    receiptPdf: (id: string, signal?: AbortSignal) =>
      download(`/fees/payments/${enc(id)}/receipt?format=pdf`, signal),
  };

  /**
   * Examinations and results (Phase 6). Administrators manage examinations under
   * `exams.admin`; staff enter marks through `exams.sheets`; families read published
   * results through `exams.portal`.
   */
  const sheetPath = (paperId: string, divisionId: string) =>
    `/exams/papers/${enc(paperId)}/divisions/${enc(divisionId)}/marks`;
  const exams = {
    admin: {
      list: (query: ExaminationQuery = {}, signal?: AbortSignal) =>
        page<Examination>('/admin/exams', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}`, { signal }),
      create: (body: ExaminationInput) =>
        request<ExaminationDetail>('/admin/exams', { method: 'POST', body }),
      update: (id: string, body: ExaminationInput) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}`, { method: 'PATCH', body }),
      remove: (id: string) => request<null>(`/admin/exams/${enc(id)}`, { method: 'DELETE' }),
      schedule: (id: string) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}/schedule`, {
          method: 'POST',
          body: {},
        }),
      cancel: (id: string, reason: string) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}/cancel`, {
          method: 'POST',
          body: { reason },
        }),
      addPaper: (id: string, body: ExamPaperInput) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}/papers`, { method: 'POST', body }),
      addAllPapers: (id: string) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}/papers/add-all`, {
          method: 'POST',
          body: {},
        }),
      updatePaper: (paperId: string, body: ExamPaperInput) =>
        request<ExaminationDetail>(`/admin/exams/papers/${enc(paperId)}`, {
          method: 'PATCH',
          body,
        }),
      removePaper: (paperId: string) =>
        request<ExaminationDetail>(`/admin/exams/papers/${enc(paperId)}`, { method: 'DELETE' }),
      results: (id: string, signal?: AbortSignal) =>
        request<ResultPreview>(`/admin/exams/${enc(id)}/results`, { signal }),
      publish: (id: string) =>
        request<ExaminationDetail>(`/admin/exams/${enc(id)}/publish`, {
          method: 'POST',
          body: {},
          timeoutMs: LONG_ACTION_TIMEOUT_MS,
        }),
      publications: (id: string, signal?: AbortSignal) =>
        request<PublicationDetail[]>(`/admin/exams/${enc(id)}/publications`, { signal }),
      types: {
        list: (signal?: AbortSignal) =>
          request<ExaminationType[]>('/admin/exams/types', { signal }),
        create: (body: ExaminationTypeInput) =>
          request<ExaminationType>('/admin/exams/types', { method: 'POST', body }),
        update: (id: string, body: ExaminationTypeInput) =>
          request<ExaminationType>(`/admin/exams/types/${enc(id)}`, { method: 'PATCH', body }),
      },
      grading: {
        list: (signal?: AbortSignal) =>
          request<GradingScheme[]>('/admin/exams/grading-schemes', { signal }),
        presets: (signal?: AbortSignal) =>
          request<GradingPreset[]>('/admin/exams/grading-presets', { signal }),
        create: (body: GradingSchemeInput) =>
          request<GradingScheme>('/admin/exams/grading-schemes', { method: 'POST', body }),
        update: (id: string, body: GradingSchemeInput) =>
          request<GradingScheme>(`/admin/exams/grading-schemes/${enc(id)}`, {
            method: 'PATCH',
            body,
          }),
        remove: (id: string) =>
          request<null>(`/admin/exams/grading-schemes/${enc(id)}`, { method: 'DELETE' }),
      },
    },
    sheets: {
      list: (
        query: { examination_id?: string; status?: SheetStatus | '' } = {},
        signal?: AbortSignal,
      ) => request<MarkSheetSummary[]>(`/exams/mark-sheets${toQuery(query)}`, { signal }),
      get: (paperId: string, divisionId: string, signal?: AbortSignal) =>
        request<MarkSheet>(sheetPath(paperId, divisionId), { signal }),
      save: (paperId: string, divisionId: string, entries: MarkEntryInput[], reason?: string) =>
        request<MarkSheet>(sheetPath(paperId, divisionId), {
          method: 'PUT',
          body: reason ? { entries, reason } : { entries },
        }),
      submit: (paperId: string, divisionId: string) =>
        request<MarkSheet>(`${sheetPath(paperId, divisionId)}/submit`, {
          method: 'POST',
          body: {},
        }),
      reopen: (paperId: string, divisionId: string, reason: string) =>
        request<MarkSheet>(`${sheetPath(paperId, divisionId)}/reopen`, {
          method: 'POST',
          body: { reason },
        }),
      history: (paperId: string, divisionId: string, signal?: AbortSignal) =>
        request<MarkChange[]>(`${sheetPath(paperId, divisionId)}/history`, { signal }),
    },
    reports: {
      options: (signal?: AbortSignal) =>
        request<ExamReportOptions>('/exams/reports/options', { signal }),
      subject: (
        query: { examination_subject_id: string; division_id?: string },
        signal?: AbortSignal,
      ) => request<SubjectExamReport>(`/exams/reports/subject${toQuery(query)}`, { signal }),
      resultSheet: (
        query: { examination_id: string; division_id?: string },
        signal?: AbortSignal,
      ) => request<ResultSheetReport>(`/exams/reports/result-sheet${toQuery(query)}`, { signal }),
      progress: (studentId: string, signal?: AbortSignal) =>
        request<ProgressView>(`/exams/reports/progress/${enc(studentId)}`, { signal }),
      /** `kind` is subject, result-sheet or progress/<student id>. */
      download: (kind: string, query: Query, format: 'csv' | 'pdf', signal?: AbortSignal) =>
        download(`/exams/reports/${kind}${toQuery({ ...query, format })}`, signal),
    },
    portal: {
      overview: (signal?: AbortSignal) =>
        request<PortalResultChild[]>('/results/overview', { signal }),
      student: (id: string, signal?: AbortSignal) =>
        request<PortalResultsView>(`/results/students/${enc(id)}`, { signal }),
      exam: (studentId: string, examId: string, signal?: AbortSignal) =>
        request<PortalExamResult>(`/results/students/${enc(studentId)}/exams/${enc(examId)}`, {
          signal,
        }),
      progress: (id: string, signal?: AbortSignal) =>
        request<ProgressView>(`/results/students/${enc(id)}/progress`, { signal }),
      progressFile: (id: string, format: 'csv' | 'pdf', signal?: AbortSignal) =>
        download(`/results/students/${enc(id)}/progress${toQuery({ format })}`, signal),
    },
  };

  /** Attendance (Phase 4). Reports return JSON, or a file when `format` is given. */
  const attendance = {
    options: (signal?: AbortSignal) =>
      request<AttendanceOptions>('/attendance/options', { signal }),
    sheet: (
      query: { division_id: string; subject_id: string; date: string; period: number },
      signal?: AbortSignal,
    ) => request<AttendanceSheet>(`/attendance/sheet${toQuery(query)}`, { signal }),
    createSession: (body: CreateSessionInput) =>
      request<AttendanceSessionDetail>('/attendance/sessions', { method: 'POST', body }),
    sessions: (
      query: {
        division_id?: string;
        subject_id?: string;
        from?: string;
        to?: string;
        status?: 'submitted' | 'cancelled' | '';
        page?: number;
        page_size?: number;
      } = {},
      signal?: AbortSignal,
    ) => page<AttendanceSessionSummary>('/attendance/sessions', query, signal),
    session: (id: string, signal?: AbortSignal) =>
      request<AttendanceSessionDetail>(`/attendance/sessions/${enc(id)}`, { signal }),
    updateSession: (id: string, body: UpdateSessionInput) =>
      request<AttendanceSessionDetail>(`/attendance/sessions/${enc(id)}`, {
        method: 'PUT',
        body,
      }),
    cancelSession: (id: string, reason: string) =>
      request<AttendanceSessionDetail>(`/attendance/sessions/${enc(id)}/cancel`, {
        method: 'POST',
        body: { reason },
      }),
    shortages: (query: { division_id?: string } = {}, signal?: AbortSignal) =>
      request<ShortageList>(`/attendance/shortages${toQuery(query)}`, { signal }),
    reports: {
      daily: (
        query: { date: string; division_id?: string; subject_id?: string },
        signal?: AbortSignal,
      ) => request<DailyReport>(`/attendance/reports/daily${toQuery(query)}`, { signal }),
      monthly: (
        query: { division_id: string; month: string; subject_id?: string },
        signal?: AbortSignal,
      ) => request<MonthlyReport>(`/attendance/reports/monthly${toQuery(query)}`, { signal }),
      subject: (
        query: { division_id: string; subject_id: string; from?: string; to?: string },
        signal?: AbortSignal,
      ) => request<SubjectReport>(`/attendance/reports/subject${toQuery(query)}`, { signal }),
      student: (
        id: string,
        query: { semester_id?: string; from?: string; to?: string } = {},
        signal?: AbortSignal,
      ) =>
        request<StudentAttendanceReport>(
          `/attendance/reports/students/${enc(id)}${toQuery(query)}`,
          { signal },
        ),
      /** Download a report as CSV or PDF; `kind` is daily, monthly, subject or students/<id>. */
      download: (kind: string, query: Query, format: ReportFormat, signal?: AbortSignal) =>
        download(`/attendance/reports/${kind}${toQuery({ ...query, format })}`, signal),
    },
  };

  const admin = {
    dashboard: (signal?: AbortSignal) => request<DashboardStats>('/admin/dashboard', { signal }),

    search: (q: string, signal?: AbortSignal) =>
      request<SearchResults>(`/admin/search${toQuery({ q })}`, { signal }),

    institution: {
      get: (signal?: AbortSignal) => request<InstitutionDetail>('/admin/institution', { signal }),
      update: (body: Partial<InstitutionDetail>) =>
        request<InstitutionDetail>('/admin/institution', { method: 'PATCH', body }),
      updateSettings: (body: InstitutionSettings) =>
        request<InstitutionDetail>('/admin/institution/settings', { method: 'PATCH', body }),
      /** Super administrators only. */
      list: (signal?: AbortSignal) =>
        request<InstitutionDetail[]>('/admin/institutions', { signal }),
      create: (body: Partial<InstitutionDetail>) =>
        request<InstitutionDetail>('/admin/institutions', { method: 'POST', body }),
    },

    /** Super administrators only. Deactivate and activate are in `users`. */
    administrators: {
      list: (
        query: {
          q?: string;
          institution_id?: string;
          status?: string;
          page?: number;
          page_size?: number;
        } = {},
        signal?: AbortSignal,
      ) => page<CollegeAdministrator>('/admin/administrators', query, signal),
      create: (body: AdministratorInput) =>
        request<CollegeAdministrator>('/admin/administrators', { method: 'POST', body }),
      update: (id: string, body: AdministratorInput) =>
        request<CollegeAdministrator>(`/admin/administrators/${enc(id)}`, {
          method: 'PATCH',
          body,
        }),
      resendInvite: (id: string) =>
        request<{ invite_sent: boolean }>(`/admin/administrators/${enc(id)}/invite`, {
          method: 'POST',
          body: {},
        }),
      remove: (id: string, reason?: string) =>
        request<CollegeAdministrator>(`/admin/administrators/${enc(id)}/remove`, {
          method: 'POST',
          body: reason ? { reason } : {},
        }),
      restore: (id: string) =>
        request<CollegeAdministrator>(`/admin/administrators/${enc(id)}/restore`, {
          method: 'POST',
          body: {},
        }),
      replace: (id: string, body: AdministratorInput) =>
        request<CollegeAdministrator>(`/admin/administrators/${enc(id)}/replace`, {
          method: 'POST',
          body,
        }),
    },

    academics: {
      options: (signal?: AbortSignal) =>
        request<AcademicOptions>('/admin/academics/options', { signal }),
      list: (resource: AcademicResource, query: ListQuery = {}, signal?: AbortSignal) =>
        page<AcademicRecord>(`/admin/academics/${resource}`, query, signal),
      get: (resource: AcademicResource, id: string, signal?: AbortSignal) =>
        request<AcademicRecord>(`/admin/academics/${resource}/${enc(id)}`, { signal }),
      create: (resource: AcademicResource, body: Record<string, unknown>) =>
        request<AcademicRecord>(`/admin/academics/${resource}`, { method: 'POST', body }),
      update: (resource: AcademicResource, id: string, body: Record<string, unknown>) =>
        request<AcademicRecord>(`/admin/academics/${resource}/${enc(id)}`, {
          method: 'PATCH',
          body,
        }),
      remove: (resource: AcademicResource, id: string) =>
        request<{ deleted: boolean }>(`/admin/academics/${resource}/${enc(id)}`, {
          method: 'DELETE',
        }),
    },

    teachers: {
      list: (query: ListQuery = {}, signal?: AbortSignal) =>
        page<TeacherSummary>('/admin/teachers', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<TeacherDetail>(`/admin/teachers/${enc(id)}`, { signal }),
      create: (body: TeacherInput) =>
        request<TeacherDetail>('/admin/teachers', { method: 'POST', body }),
      update: (id: string, body: TeacherInput) =>
        request<TeacherDetail>(`/admin/teachers/${enc(id)}`, { method: 'PATCH', body }),
      resendInvite: (id: string) =>
        request<{ invite_sent: boolean }>(`/admin/teachers/${enc(id)}/invite`, {
          method: 'POST',
          body: {},
        }),
    },

    assignments: {
      list: (
        query: {
          teacher_id?: string;
          division_id?: string;
          semester_id?: string;
          active?: 'true' | 'false' | 'any';
        } = {},
        signal?: AbortSignal,
      ) => request<Assignment[]>(`/admin/assignments${toQuery(query)}`, { signal }),
      create: (body: AssignmentInput) =>
        request<Assignment>('/admin/assignments', { method: 'POST', body }),
      end: (id: string) =>
        request<Assignment>(`/admin/assignments/${enc(id)}/end`, { method: 'POST', body: {} }),
    },

    students: {
      create: (body: StudentInput) =>
        request<{ id: string; invite_sent?: boolean }>('/admin/students', {
          method: 'POST',
          body,
        }),
      update: (id: string, body: StudentInput) =>
        request<{ id: string }>(`/admin/students/${enc(id)}`, { method: 'PATCH', body }),
      setStatus: (id: string, status: StudentStatus, reason?: string) =>
        request<{ id: string; status: StudentStatus }>(`/admin/students/${enc(id)}/status`, {
          method: 'POST',
          body: reason ? { status, reason } : { status },
        }),
      history: (id: string, signal?: AbortSignal) =>
        request<StudentHistory>(`/admin/students/${enc(id)}/history`, { signal }),
      addEnrollment: (
        id: string,
        body: { semester_id: string; division_id: string; roll_no: number | string },
      ) =>
        request<{ id: string }>(`/admin/students/${enc(id)}/enrollments`, {
          method: 'POST',
          body,
        }),
      updateEnrollment: (
        id: string,
        enrollmentId: string,
        body: { roll_no?: number | string; division_id?: string; status?: string },
      ) =>
        request<{ id: string }>(`/admin/students/${enc(id)}/enrollments/${enc(enrollmentId)}`, {
          method: 'PATCH',
          body,
        }),
      grantPortalAccess: (id: string) =>
        request<{ invite_sent: boolean }>(`/admin/students/${enc(id)}/portal-access`, {
          method: 'POST',
          body: {},
        }),
      linkGuardian: (id: string, body: GuardianLinkInput) =>
        request<GuardianLink>(`/admin/students/${enc(id)}/guardians`, { method: 'POST', body }),
      updateGuardian: (id: string, parentId: string, body: GuardianLinkInput) =>
        request<GuardianLink>(`/admin/students/${enc(id)}/guardians/${enc(parentId)}`, {
          method: 'PATCH',
          body,
        }),
      unlinkGuardian: (id: string, parentId: string) =>
        request<{ unlinked: boolean }>(`/admin/students/${enc(id)}/guardians/${enc(parentId)}`, {
          method: 'DELETE',
        }),
    },

    parents: {
      list: (query: ListQuery = {}, signal?: AbortSignal) =>
        page<ParentSummary>('/admin/parents', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<ParentDetail>(`/admin/parents/${enc(id)}`, { signal }),
      create: (body: ParentInput) =>
        request<ParentDetail>('/admin/parents', { method: 'POST', body }),
      update: (id: string, body: ParentInput) =>
        request<ParentDetail>(`/admin/parents/${enc(id)}`, { method: 'PATCH', body }),
      remove: (id: string) =>
        request<{ deleted: boolean }>(`/admin/parents/${enc(id)}`, { method: 'DELETE' }),
      grantPortalAccess: (id: string) =>
        request<{ invite_sent: boolean }>(`/admin/parents/${enc(id)}/portal-access`, {
          method: 'POST',
          body: {},
        }),
    },

    imports: {
      template: (signal?: AbortSignal) => download('/admin/imports/students/template', signal),
      preview: (file: File | Blob, fileName: string) =>
        request<ImportReport>('/admin/imports/students/preview', {
          method: 'POST',
          body: uploadForm(file, fileName),
          timeoutMs: LONG_ACTION_TIMEOUT_MS,
        }),
      commit: (
        file: File | Blob,
        fileName: string,
        mode: 'all_or_nothing' | 'valid_only',
        confirmWarnings: boolean,
      ) =>
        request<ImportResult>('/admin/imports/students/commit', {
          method: 'POST',
          body: uploadForm(file, fileName, {
            mode,
            confirm_warnings: confirmWarnings ? 'true' : 'false',
          }),
          timeoutMs: LONG_ACTION_TIMEOUT_MS,
        }),
    },

    roles: (signal?: AbortSignal) => request<RolesMatrix>('/admin/roles', { signal }),
    grants: {
      get: (profileId: string, signal?: AbortSignal) =>
        request<PermissionGrants>(`/admin/users/${enc(profileId)}/permissions`, { signal }),
      set: (profileId: string, permissions: Permission[]) =>
        request<PermissionGrants>(`/admin/users/${enc(profileId)}/permissions`, {
          method: 'PUT',
          body: { permissions },
        }),
    },

    auditLogs: {
      list: (query: ListQuery = {}, signal?: AbortSignal) =>
        page<AuditEntry>('/admin/audit-logs', query, signal),
      facets: (signal?: AbortSignal) =>
        request<{ actions: string[]; entity_types: string[] }>('/admin/audit-logs/facets', {
          signal,
        }),
      /** CSV or PDF of the entries matching the filters (the export is audited). */
      download: (query: ListQuery, format: 'csv' | 'pdf', signal?: AbortSignal) =>
        download(`/admin/audit-logs${toQuery({ ...query, format })}`, signal),
    },

    /** The 14 central reports (Phase 10). Administrators only. */
    reports: {
      catalogue: (signal?: AbortSignal) => request<ReportDefinition[]>('/reports', { signal }),
      options: (signal?: AbortSignal) => request<ReportOptions>('/reports/options', { signal }),
      run: (key: string, filters: ReportFilters, signal?: AbortSignal) =>
        request<ReportResult>(`/reports/${enc(key)}${toQuery({ ...filters })}`, { signal }),
      /** CSV or PDF of the same report (the download is audited). */
      download: (
        key: string,
        filters: ReportFilters,
        format: 'csv' | 'pdf',
        signal?: AbortSignal,
      ) => download(`/reports/${enc(key)}${toQuery({ ...filters, format })}`, signal),
    },

    analytics: {
      get: (filters: AnalyticsFilters = {}, signal?: AbortSignal) =>
        request<Analytics>(`/analytics${toQuery({ ...filters })}`, { signal }),
    },
  };

  /** Uploads get a minute: a 10 MB file on a slow college connection takes a while. */
  const UPLOAD_TIMEOUT_MS = 60_000;
  // The server may retry the model twice before answering (S-94).
  const AI_TIMEOUT_MS = 75_000;
  /**
   * Actions that write one row per student (publishing results, importing students)
   * get a minute too: the 15 s default is for ordinary requests, and the server's own
   * limit is 60 s. Shorter, a slow publish was reported as "Could not reach the
   * EduConnect server" although it succeeded (TESTING_REPORT F-1).
   */
  const LONG_ACTION_TIMEOUT_MS = 60_000;

  /**
   * Forms (Phase 7). Staff build, publish and review forms; students and parents fill
   * them in through `forms.portal`. Submissions are multipart: the answers as JSON in
   * `response` and one file per required document in `doc_<key>`.
   */
  const forms = {
    list: (
      query: { status?: FormStatus | ''; q?: string; page?: number; page_size?: number } = {},
      signal?: AbortSignal,
    ) => page<FormSummary>('/forms', query, signal),
    options: (signal?: AbortSignal) => request<FormOptions>('/forms/options', { signal }),
    get: (id: string, signal?: AbortSignal) => request<FormDetail>(`/forms/${enc(id)}`, { signal }),
    create: (body: FormInput) => request<FormDetail>('/forms', { method: 'POST', body }),
    update: (id: string, body: FormInput) =>
      request<FormDetail>(`/forms/${enc(id)}`, { method: 'PATCH', body }),
    remove: (id: string) =>
      request<{ deleted: boolean }>(`/forms/${enc(id)}`, { method: 'DELETE' }),
    publish: (id: string) =>
      request<FormDetail>(`/forms/${enc(id)}/publish`, { method: 'POST', body: {} }),
    close: (id: string) =>
      request<FormDetail>(`/forms/${enc(id)}/close`, { method: 'POST', body: {} }),
    reopen: (id: string) =>
      request<FormDetail>(`/forms/${enc(id)}/reopen`, { method: 'POST', body: {} }),
    archive: (id: string) =>
      request<FormDetail>(`/forms/${enc(id)}/archive`, { method: 'POST', body: {} }),
    sync: (id: string) =>
      request<SyncResult>(`/forms/${enc(id)}/sync`, { method: 'POST', body: {} }),
    remind: (id: string) =>
      request<{ notifications: number }>(`/forms/${enc(id)}/remind`, {
        method: 'POST',
        body: {},
      }),
    assignments: (id: string, query: FormAssignmentQuery = {}, signal?: AbortSignal) =>
      page<FormAssignmentRow>(`/forms/${enc(id)}/assignments`, { ...query }, signal),
    report: (
      id: string,
      query: { status?: FormAssignmentQuery['status']; format: 'csv' | 'pdf' },
      signal?: AbortSignal,
    ) => download(`/forms/${enc(id)}/report${toQuery(query)}`, signal),
    assignment: (id: string, signal?: AbortSignal) =>
      request<FormAssignmentDetail>(`/forms/assignments/${enc(id)}`, { signal }),
    review: (id: string, body: ReviewInput) =>
      request<FormAssignmentDetail>(`/forms/assignments/${enc(id)}/review`, {
        method: 'POST',
        body,
      }),
    reopenAssignment: (id: string, body: { reason: string; until: string }) =>
      request<FormAssignmentDetail>(`/forms/assignments/${enc(id)}/reopen`, {
        method: 'POST',
        body,
      }),
    portal: {
      list: (query: { student_id?: string } = {}, signal?: AbortSignal) =>
        request<PortalFormsOverview>(`/portal/forms${toQuery(query)}`, { signal }),
      get: (id: string, signal?: AbortSignal) =>
        request<PortalFormDetail>(`/portal/forms/${enc(id)}`, { signal }),
      submit: (
        id: string,
        response: Record<string, string | number | boolean>,
        files: Record<string, File | Blob> = {},
      ) => {
        const form = new FormData();
        form.append('response', JSON.stringify(response));
        for (const [key, file] of Object.entries(files)) {
          form.append(`doc_${key}`, file, file instanceof File ? file.name : key);
        }
        return request<SubmitResult>(`/portal/forms/${enc(id)}/submit`, {
          method: 'POST',
          body: form,
          timeoutMs: UPLOAD_TIMEOUT_MS,
        });
      },
      /** Save the answers so far without submitting (S-49). */
      saveDraft: (id: string, response: Record<string, string | number | boolean>) =>
        request<{
          id: string;
          draft: Record<string, string | number | boolean>;
          draft_saved_at: string;
        }>(`/portal/forms/${enc(id)}/draft`, { method: 'PUT', body: { response } }),
      discardDraft: (id: string) =>
        request<{ discarded: boolean }>(`/portal/forms/${enc(id)}/draft`, { method: 'DELETE' }),
    },
  };

  /** Student documents (Phase 7). Every file goes through the server, which logs it. */
  const documents = {
    queue: (
      query: {
        status?: 'pending' | 'verified' | 'rejected' | '';
        category?: DocumentCategory | '';
        q?: string;
        page?: number;
        page_size?: number;
      } = {},
      signal?: AbortSignal,
    ) => page<StudentDocument>('/documents', query, signal),
    forStudent: (studentId: string, signal?: AbortSignal) =>
      request<StudentDocuments>(`/documents/students/${enc(studentId)}`, { signal }),
    upload: (
      studentId: string,
      file: File,
      fields: { title: string; category: DocumentCategory },
    ) =>
      request<StudentDocument>(`/documents/students/${enc(studentId)}`, {
        method: 'POST',
        body: uploadForm(file, file.name, fields),
        timeoutMs: UPLOAD_TIMEOUT_MS,
      }),
    file: (id: string, signal?: AbortSignal) => download(`/documents/${enc(id)}/file`, signal),
    verify: (id: string, body: { status: 'verified' | 'rejected'; remarks?: string }) =>
      request<StudentDocument>(`/documents/${enc(id)}/verify`, { method: 'POST', body }),
    remove: (id: string) =>
      request<{ deleted: boolean }>(`/documents/${enc(id)}`, { method: 'DELETE' }),
    accessLog: (id: string, signal?: AbortSignal) =>
      request<DocumentAccessEntry[]>(`/documents/${enc(id)}/access-log`, { signal }),
  };

  /**
   * Announcements, notices, examination schedules and events (Phase 7). Authors use
   * the top-level calls; every signed-in reader uses `feed`, `read` and `events`.
   */
  const announcements = {
    list: (
      query: {
        status?: AnnouncementDisplayStatus | '';
        kind?: AnnouncementKind | '';
        q?: string;
        page?: number;
        page_size?: number;
      } = {},
      signal?: AbortSignal,
    ) => page<AnnouncementSummary>('/announcements', query, signal),
    options: (signal?: AbortSignal) =>
      request<AnnouncementOptions>('/announcements/options', { signal }),
    get: (id: string, signal?: AbortSignal) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}`, { signal }),
    create: (body: AnnouncementInput) =>
      request<AnnouncementDetail>('/announcements', { method: 'POST', body }),
    update: (id: string, body: AnnouncementInput) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}`, { method: 'PATCH', body }),
    remove: (id: string) =>
      request<{ deleted: boolean }>(`/announcements/${enc(id)}`, { method: 'DELETE' }),
    publish: (id: string) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/publish`, {
        method: 'POST',
        body: {},
      }),
    schedule: (id: string, publishAt: string) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/schedule`, {
        method: 'POST',
        body: { publish_at: publishAt },
      }),
    unschedule: (id: string) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/unschedule`, {
        method: 'POST',
        body: {},
      }),
    archive: (id: string) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/archive`, {
        method: 'POST',
        body: {},
      }),
    addAttachment: (id: string, file: File) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/attachments`, {
        method: 'POST',
        body: uploadForm(file, file.name),
        timeoutMs: UPLOAD_TIMEOUT_MS,
      }),
    removeAttachment: (id: string, attachmentId: string) =>
      request<AnnouncementDetail>(`/announcements/${enc(id)}/attachments/${enc(attachmentId)}`, {
        method: 'DELETE',
      }),
    async feed(
      query: {
        kind?: AnnouncementKind | '';
        unread?: boolean;
        page?: number;
        page_size?: number;
      } = {},
      signal?: AbortSignal,
    ): Promise<FeedPage> {
      const { data, meta } = await requestEnvelope<FeedItem[]>(
        `/announcements/feed${toQuery({ ...query, unread: query.unread ? 'true' : undefined })}`,
        { signal },
      );
      return {
        items: data,
        page: Number(meta?.page ?? 1),
        page_size: Number(meta?.page_size ?? data.length),
        total: Number(meta?.total ?? data.length),
        unread: Number(meta?.unread ?? 0),
      };
    },
    read: (id: string, signal?: AbortSignal) =>
      request<NoticeDetail>(`/announcements/feed/${enc(id)}`, { signal }),
    events: (query: { past?: boolean; q?: string; category?: string } = {}, signal?: AbortSignal) =>
      request<EventItem[]>(
        `/announcements/events${toQuery({
          past: query.past ? 'true' : undefined,
          q: query.q?.trim() || undefined,
          category: query.category || undefined,
        })}`,
        { signal },
      ),
    attachmentFile: (attachmentId: string, signal?: AbortSignal) =>
      download(`/announcements/attachments/${enc(attachmentId)}/file`, signal),
  };

  /** The reminder job (administrators): run it for the college now, or see recent runs. */
  const reminders = {
    run: () =>
      request<{ id: string; started_at: string; counts: ReminderCounts }>('/admin/reminders/run', {
        method: 'POST',
        body: {},
      }),
    runs: (signal?: AbortSignal) => request<ReminderRun[]>('/admin/reminders/runs', { signal }),
  };

  const notifications = {
    async list(
      query: {
        unread?: boolean;
        page?: number;
        page_size?: number;
        q?: string;
        category?: InboxCategory;
        archived?: boolean;
      } = {},
      signal?: AbortSignal,
    ) {
      const { data, meta } = await requestEnvelope<InboxNotification[]>(
        `/me/notifications${toQuery({
          ...query,
          unread: query.unread ? 'true' : undefined,
          archived: query.archived ? 'true' : undefined,
          q: query.q?.trim() || undefined,
        })}`,
        { signal },
      );
      return {
        items: data,
        page: Number(meta?.page ?? 1),
        page_size: Number(meta?.page_size ?? data.length),
        total: Number(meta?.total ?? data.length),
        unread: Number(meta?.unread ?? 0),
      };
    },
    markRead: (id: string) =>
      request<{ read: boolean }>(`/me/notifications/${enc(id)}/read`, { method: 'POST', body: {} }),
    markAllRead: () =>
      request<{ updated: number }>('/me/notifications/read-all', { method: 'POST', body: {} }),
    /** File a message away (it is also marked read), or bring it back (S-41). */
    archive: (id: string) =>
      request<{ archived: boolean }>(`/me/notifications/${enc(id)}/archive`, {
        method: 'POST',
        body: {},
      }),
    unarchive: (id: string) =>
      request<{ archived: boolean }>(`/me/notifications/${enc(id)}/unarchive`, {
        method: 'POST',
        body: {},
      }),

    /** Own email categories and WhatsApp consent (guardians, students, staff). */
    preferences: (signal?: AbortSignal) =>
      request<CommunicationPreferences>('/me/notification-preferences', { signal }),
    updatePreferences: (body: Omit<PreferencesInput, 'consent_source'>) =>
      request<CommunicationPreferences>('/me/notification-preferences', { method: 'PUT', body }),

    /** Mobile push (Phase 12): this person's phones with push on; tokens never come back. */
    pushDevices: (signal?: AbortSignal) => request<PushDeviceList>('/me/push-devices', { signal }),
    /** Mobile app sessions only; repeat it at every app start (it updates the same row). */
    registerPushDevice: (body: PushDeviceInput) =>
      request<{ device: PushDevice; push_enabled: boolean }>('/me/push-devices', {
        method: 'POST',
        body,
      }),
    /** Idempotent: removing an unknown or already removed token is not an error. */
    removePushDevice: (token: string, reason?: 'signed_out') =>
      request<{ removed: boolean }>('/me/push-devices', {
        method: 'DELETE',
        body: { token, ...(reason ? { reason } : {}) },
      }),
  };

  /**
   * The notification engine for administrators (Phase 8): delivery dashboard, log,
   * manual retry, triggers and channels, templates, guardian consent.
   */
  const notificationAdmin = {
    stats: (query: { from?: string; to?: string } = {}, signal?: AbortSignal) =>
      request<NotificationStats>(`/admin/notifications/stats${toQuery(query)}`, { signal }),
    deliveries: (query: DeliveryQuery = {}, signal?: AbortSignal) =>
      page<DeliveryRow>('/admin/notifications/deliveries', { ...query }, signal),
    delivery: (id: string, signal?: AbortSignal) =>
      request<DeliveryDetail>(`/admin/notifications/deliveries/${enc(id)}`, { signal }),
    retry: (id: string) =>
      request<RetryResult>(`/admin/notifications/deliveries/${enc(id)}/retry`, {
        method: 'POST',
        body: {},
      }),
    retryMany: (ids: string[]) =>
      request<RetryResult>('/admin/notifications/deliveries/retry', {
        method: 'POST',
        body: { ids },
      }),
    report: (query: { from?: string; to?: string }, format: 'csv' | 'pdf', signal?: AbortSignal) =>
      download(`/admin/notifications/report${toQuery({ ...query, format })}`, signal),
    contactIssues: (signal?: AbortSignal) =>
      request<ContactIssue[]>('/admin/notifications/contact-issues', { signal }),
    settings: (signal?: AbortSignal) =>
      request<NotificationSettings>('/admin/notifications/settings', { signal }),
    saveSettings: (body: NotificationSettingsInput) =>
      request<NotificationSettings>('/admin/notifications/settings', { method: 'PUT', body }),
    templates: (signal?: AbortSignal) =>
      request<TemplateCatalogue>('/admin/notifications/templates', { signal }),
    saveEmailTemplate: (code: string, body: EmailTemplateInput) =>
      request<TemplateCatalogue>(`/admin/notifications/templates/${enc(code)}/email`, {
        method: 'PUT',
        body,
      }),
    saveWhatsAppTemplate: (code: string, body: WhatsAppTemplateInput) =>
      request<TemplateCatalogue>(`/admin/notifications/templates/${enc(code)}/whatsapp`, {
        method: 'PUT',
        body,
      }),
    resetTemplate: (code: string, channel: 'email' | 'whatsapp', language = 'en') =>
      request<TemplateCatalogue>(
        `/admin/notifications/templates/${enc(code)}/${channel}${toQuery({ language })}`,
        { method: 'DELETE' },
      ),
    syncWhatsApp: () =>
      request<WhatsAppSyncResult>('/admin/notifications/templates/whatsapp/sync', {
        method: 'POST',
        body: {},
      }),
    preview: (body: PreviewInput) =>
      request<TemplatePreview>('/admin/notifications/templates/preview', { method: 'POST', body }),
    parentPreferences: (parentId: string, signal?: AbortSignal) =>
      request<CommunicationPreferences>(
        `/admin/notifications/parents/${enc(parentId)}/preferences`,
        { signal },
      ),
    updateParentPreferences: (parentId: string, body: PreferencesInput) =>
      request<CommunicationPreferences>(
        `/admin/notifications/parents/${enc(parentId)}/preferences`,
        { method: 'PUT', body },
      ),
  };

  /** Sign-up answers with a session (stored here) unless the email must be verified first. */
  async function createAccount(path: string, body: object): Promise<SignupCreated> {
    const result = await request<
      | (LoginResult & { message: string })
      | Extract<SignupCreated, { email_verification_required: true }>
    >(path, { method: 'POST', body, auth: false });
    if ('access_token' in result) {
      const { user, message, ...tokens } = result;
      session?.set(tokens);
      return { message, user };
    }
    return result;
  }

  const auth = {
    /** Signs in and stores the session. Throws ApiClientError on failure. */
    async login(email: string, password: string, app: SignInApp): Promise<CurrentUser> {
      const result = await request<LoginResult>('/auth/login', {
        method: 'POST',
        // `login` takes an email or a mobile number (the API finds the account).
        body: { login: email, password, app },
        auth: false,
      });
      const { user, ...tokens } = result;
      session?.set(tokens);
      return user;
    },

    /** Ends this session (or every session with scope "global"). Always clears locally. */
    async logout(scope: 'local' | 'global' = 'local'): Promise<void> {
      try {
        if (session?.get()) await request('/auth/logout', { method: 'POST', body: { scope } });
      } catch {
        /* the server-side session may already be gone */
      } finally {
        session?.clear();
      }
    },

    forgotPassword: (email: string) =>
      request<{ message: string }>('/auth/password/forgot', {
        method: 'POST',
        body: { email },
        auth: false,
      }),

    /** Forgot password, step 1: a 6-digit code to the account's email. */
    forgotPasswordCode: (login: string) =>
      request<{ message: string }>('/auth/password/forgot-code', {
        method: 'POST',
        body: { login },
        auth: false,
      }),

    /** Step 2: is the code right? (It stays usable for step 3.) */
    checkResetCode: (login: string, code: string) =>
      request<{ valid: boolean }>('/auth/password/check-code', {
        method: 'POST',
        body: { login, code },
        auth: false,
      }),

    /** Step 3: the new password. */
    resetPasswordWithCode: (login: string, code: string, newPassword: string) =>
      request<{ message: string }>('/auth/password/reset-code', {
        method: 'POST',
        body: { login, code, new_password: newPassword },
        auth: false,
      }),

    resetPassword: (tokenHash: string, newPassword: string) =>
      request<ResetPasswordResult>('/auth/password/reset', {
        method: 'POST',
        body: { token_hash: tokenHash, new_password: newPassword },
        auth: false,
      }),

    changePassword: (currentPassword: string, newPassword: string) =>
      request<{ message: string }>('/auth/password/change', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      }),

    sessions: (signal?: AbortSignal) => request<SessionInfo[]>('/auth/sessions', { signal }),

    /** Self sign-up (ADR-055): colleges taking applications. */
    signupColleges: (signal?: AbortSignal) =>
      request<SignupCollege[]>('/auth/signup/colleges', { signal, auth: false }),

    /** Create the account and sign in at once (design v3); stores the session. */
    signup: (application: SignupApplication) => createAccount('/auth/signup', application),

    /** The same as signup, at the per-role address the spec names (POST /auth/<role>/register). */
    register: (role: SignupApplication['role'], application: Omit<SignupApplication, 'role'>) =>
      createAccount(`/auth/${encodeURIComponent(role)}/register`, application),

    /** A waiting applicant answers "The college needs more information" (Phase 2). */
    replyToCollege: (message: string) =>
      request<{ id: string; status: 'pending'; replied_at: string }>('/me/signup/reply', {
        method: 'POST',
        body: { message },
      }),

    /** Who is signed in, at /auth/me (the same answer as /me). */
    currentUser: (signal?: AbortSignal) => request<CurrentUser>('/auth/me', { signal }),

    /** Email verification, read from the sign-in service. */
    emailStatus: (signal?: AbortSignal) => request<EmailStatus>('/auth/email-status', { signal }),

    /** Email a verification link to the signed-in person (they stay signed in). */
    sendVerification: () =>
      request<{ message: string; email: string }>('/auth/send-verification', { method: 'POST' }),

    /** The link from the email: the sign-in service checks the token. */
    verifyEmail: (tokenHash: string, type: string, profileHint?: string | null) =>
      request<EmailLinkResult>('/auth/verify-email-callback', {
        method: 'POST',
        body: { token_hash: tokenHash, type, ...(profileHint ? { u: profileHint } : {}) },
        auth: false,
      }),

    /** A new email address; it replaces the login only after its link is used. */
    changeEmail: (newEmail: string, password: string) =>
      request<{ message: string; pending_email: string }>('/auth/email/change', {
        method: 'POST',
        body: { new_email: newEmail, password },
      }),

    cancelEmailChange: () => request<EmailStatus>('/auth/email/change', { method: 'DELETE' }),

    revokeSession: (id: string) =>
      request<{ revoked: boolean }>(`/auth/sessions/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),

    /** Signs out every other device; this one stays signed in (S-73). */
    signOutOthers: () =>
      request<{ signed_out: boolean; sessions: number }>('/auth/logout', {
        method: 'POST',
        body: { scope: 'others' },
      }),
  };

  return {
    baseUrl,
    request,
    get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
    auth,

    health: (signal?: AbortSignal) => request<HealthStatus>('/health', { signal, auth: false }),

    /** Readiness returns the report for both 200 (ready) and 503 (not ready). */
    async readiness(signal?: AbortSignal): Promise<ReadinessReport> {
      try {
        return await request<ReadinessReport>('/health/ready', { signal, auth: false });
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 503 && isReadiness(error.details)) {
          return error.details;
        }
        throw error;
      }
    },

    me: (signal?: AbortSignal) => request<CurrentUser>('/me', { signal }),
    notifications,
    admin,
    download,

    institutions: (signal?: AbortSignal) => request<Institution[]>('/institutions', { signal }),

    students: {
      list: (
        query: {
          q?: string;
          division_id?: string;
          course_id?: string;
          semester_id?: string;
          status?: StudentStatus | '';
          sort?: string;
          page?: number;
          page_size?: number;
        } = {},
        signal?: AbortSignal,
      ) => page<StudentSummary>('/students', query, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<StudentDetail>(`/students/${encodeURIComponent(id)}`, { signal }),
    },

    divisions: {
      roster: (id: string, signal?: AbortSignal) =>
        request<DivisionRoster>(`/divisions/${encodeURIComponent(id)}/students`, { signal }),
    },

    teacher: {
      assignments: (signal?: AbortSignal) =>
        request<TeacherAssignment[]>('/teacher/assignments', { signal }),
      dashboard: (signal?: AbortSignal) =>
        request<TeacherDashboard>('/teacher/dashboard', { signal }),
    },

    attendance,

    fees,

    exams,

    forms,

    documents,

    announcements,

    reminders,

    notificationAdmin,

    parent: {
      children: (signal?: AbortSignal) => request<ChildSummary[]>('/parent/children', { signal }),
    },

    /** Parent and student portal (Phase 9). Every student id is checked by the server. */
    portal: {
      dashboard: (studentId?: string | null, signal?: AbortSignal) =>
        request<PortalDashboard>(
          `/portal/dashboard${toQuery({ student_id: studentId ?? undefined })}`,
          { signal },
        ),
      students: (signal?: AbortSignal) => request<PortalStudent[]>('/portal/students', { signal }),
      profile: (signal?: AbortSignal) => request<PortalProfile>('/portal/profile', { signal }),
      updateProfile: (body: ProfileUpdate) =>
        request<PortalProfile>('/portal/profile', { method: 'PATCH', body }),
      requestEmailChange: (body: { email: string; note?: string }) =>
        request<PortalProfile>('/portal/profile/email-request', { method: 'POST', body }),
      withdrawEmailChange: () =>
        request<PortalProfile>('/portal/profile/email-request', { method: 'DELETE' }),
      /** Students ask the office to correct their name, date of birth or email (S-56). */
      requestCorrection: (body: { field: CorrectionField; value: string; note?: string }) =>
        request<PortalProfile>('/portal/profile/corrections', { method: 'POST', body }),
      withdrawCorrection: (id: string) =>
        request<PortalProfile>(`/portal/profile/corrections/${enc(id)}`, { method: 'DELETE' }),
      queries: {
        list: (signal?: AbortSignal) => request<PortalQueries>('/portal/queries', { signal }),
        get: (id: string, signal?: AbortSignal) =>
          request<PortalQuery>(`/portal/queries/${enc(id)}`, { signal }),
        create: (body: QueryInput) =>
          request<PortalQuery>('/portal/queries', { method: 'POST', body }),
        close: (id: string) =>
          request<PortalQuery>(`/portal/queries/${enc(id)}/close`, { method: 'POST', body: {} }),
        /** Write again on an open or answered question (S-54). */
        followUp: (id: string, message: string) =>
          request<PortalQuery>(`/portal/queries/${enc(id)}/messages`, {
            method: 'POST',
            body: { message },
          }),
        attach: (id: string, file: File | Blob) => {
          const form = new FormData();
          form.append('file', file, file instanceof File ? file.name : 'file');
          return request<PortalQuery>(`/portal/queries/${enc(id)}/attachments`, {
            method: 'POST',
            body: form,
            timeoutMs: UPLOAD_TIMEOUT_MS,
          });
        },
        attachmentFile: (attachmentId: string, signal?: AbortSignal) =>
          download(`/portal/queries/attachments/${enc(attachmentId)}/file`, signal),
      },
    },

    /** Queries from families: the office queue, and teachers' assigned queries. */
    staffQueries: {
      async list(query: StaffQueryQuery = {}, signal?: AbortSignal) {
        const { data, meta } = await requestEnvelope<StaffQuery[]>(
          `/staff/queries${toQuery({ ...query })}`,
          { signal },
        );
        const counts = (meta?.counts ?? {}) as Record<string, number>;
        return {
          items: data,
          page: Number(meta?.page ?? 1),
          page_size: Number(meta?.page_size ?? data.length),
          total: Number(meta?.total ?? data.length),
          counts: {
            open: Number(counts.open ?? 0),
            in_progress: Number(counts.in_progress ?? 0),
            unassigned: Number(counts.unassigned ?? 0),
          },
        };
      },
      options: (signal?: AbortSignal) =>
        request<StaffQueryOptions>('/staff/queries/options', { signal }),
      attachmentFile: (attachmentId: string, signal?: AbortSignal) =>
        download(`/staff/queries/attachments/${enc(attachmentId)}/file`, signal),
      get: (id: string, signal?: AbortSignal) =>
        request<StaffQueryDetail>(`/staff/queries/${enc(id)}`, { signal }),
      assign: (id: string, body: { assigned_to: string | null; priority?: string }) =>
        request<StaffQueryDetail>(`/staff/queries/${enc(id)}/assign`, { method: 'POST', body }),
      respond: (id: string, body: { response: string; resolve: boolean }) =>
        request<StaffQueryDetail>(`/staff/queries/${enc(id)}/respond`, { method: 'POST', body }),
      /** An internal note: staff only, never shown to the family. */
      addNote: (id: string, note: string) =>
        request<StaffQueryDetail>(`/staff/queries/${enc(id)}/notes`, {
          method: 'POST',
          body: { note },
        }),
      setStatus: (id: string, status: Exclude<QueryStatus, 'resolved'>) =>
        request<StaffQueryDetail>(`/staff/queries/${enc(id)}/status`, {
          method: 'POST',
          body: { status },
        }),
    },

    /** Guardians' email change requests, decided by the office. */
    contactRequests: {
      async list(
        query: { status?: string; page?: number; page_size?: number } = {},
        signal?: AbortSignal,
      ) {
        const { data, meta } = await requestEnvelope<ContactChangeRow[]>(
          `/admin/contact-requests${toQuery({ ...query })}`,
          { signal },
        );
        return {
          items: data,
          page: Number(meta?.page ?? 1),
          page_size: Number(meta?.page_size ?? data.length),
          total: Number(meta?.total ?? data.length),
          pending: Number(meta?.pending ?? 0),
        };
      },
      approve: (id: string, note?: string) =>
        request<{ id: string; status: string }>(`/admin/contact-requests/${enc(id)}/approve`, {
          method: 'POST',
          body: note ? { note } : {},
        }),
      reject: (id: string, note: string) =>
        request<{ id: string; status: string }>(`/admin/contact-requests/${enc(id)}/reject`, {
          method: 'POST',
          body: { note },
        }),
    },

    /** The student's class: choose one once the email is verified; an admin confirms. */
    myClass: {
      get: (signal?: AbortSignal) => request<MyClass>('/me/class', { signal }),
      request: (choice: ClassChoice) =>
        request<{ id: string; state: 'requested'; request: MyClassRequest }>('/me/class-request', {
          method: 'POST',
          body: choice,
        }),
      withdraw: () =>
        request<{ id: string; status: 'withdrawn' }>('/me/class-request', { method: 'DELETE' }),
    },
    /** Admins: students' class requests (A-195). */
    classRequests: {
      list: (status?: ClassRequest['status'], signal?: AbortSignal) =>
        request<ClassRequest[]>(`/admin/class-requests${toQuery({ status })}`, { signal }),
      approve: (id: string, changes: Partial<ClassChoice> = {}) =>
        request<{ id: string; status: 'approved'; enrollment_id: string }>(
          `/admin/class-requests/${encodeURIComponent(id)}/approve`,
          { method: 'POST', body: changes },
        ),
      reject: (id: string, reason?: string) =>
        request<{ id: string; status: 'rejected' }>(
          `/admin/class-requests/${encodeURIComponent(id)}/reject`,
          { method: 'POST', body: reason ? { reason } : {} },
        ),
    },

    /** The signed-in student's parent link code, and the parent's link requests. */
    linkCode: {
      get: (signal?: AbortSignal) => request<StudentLinkCode>('/me/link-code', { signal }),
      regenerate: () =>
        request<StudentLinkCode>('/me/link-code/regenerate', { method: 'POST', body: {} }),
    },
    /** The student's linked guardians and requests to remove one (S-70). */
    /** EduConnect AI for students (S-81..S-95). */
    ai: {
      status: (signal?: AbortSignal) => request<AiStatus>('/student/ai/status', { signal }),
      chat: (message: string, conversationId?: string) =>
        request<AiChatReply>('/student/ai/chat', {
          method: 'POST',
          body: conversationId ? { message, conversation_id: conversationId } : { message },
          timeoutMs: AI_TIMEOUT_MS,
        }),
      conversations: (signal?: AbortSignal) =>
        request<AiConversationSummary[]>('/student/ai/conversations', { signal }),
      conversation: (id: string, signal?: AbortSignal) =>
        request<AiConversation>(`/student/ai/conversations/${enc(id)}`, { signal }),
      deleteConversation: (id: string) =>
        request<{ deleted: boolean }>(`/student/ai/conversations/${enc(id)}`, {
          method: 'DELETE',
        }),
      feedback: (messageId: string, feedback: AiFeedback | null) =>
        request<{ id: string; feedback: AiFeedback | null }>(
          `/student/ai/messages/${enc(messageId)}/feedback`,
          { method: 'POST', body: { feedback } },
        ),
    },
    /** EduConnect AI for college admins (ai.manage). */
    aiAdmin: {
      settings: (signal?: AbortSignal) => request<AiSettings>('/admin/ai/settings', { signal }),
      updateSettings: (body: { ai_enabled?: boolean; ai_daily_limit?: number }) =>
        request<AiSettings>('/admin/ai/settings', { method: 'PUT', body }),
      usage: (days = 30, signal?: AbortSignal) =>
        request<AiUsage>(`/admin/ai/usage${toQuery({ days })}`, { signal }),
      knowledge: (signal?: AbortSignal) =>
        request<AiKnowledgeList>('/admin/ai/knowledge', { signal }),
      knowledgeSource: (id: string, signal?: AbortSignal) =>
        request<AiKnowledgeDetail>(`/admin/ai/knowledge/${enc(id)}`, { signal }),
      /** Add a source as pasted text. */
      addText: (body: AiKnowledgeFields & { title: string; content: string }) =>
        request<AiKnowledgeDocument>('/admin/ai/knowledge', { method: 'POST', body }),
      /** Add a source from a PDF, TXT or Markdown file. */
      addFile: (file: File | Blob, fields: Record<string, string> = {}) =>
        request<AiKnowledgeDocument>('/admin/ai/knowledge', {
          method: 'POST',
          body: uploadForm(file, file instanceof File ? file.name : 'source.txt', fields),
          timeoutMs: UPLOAD_TIMEOUT_MS,
        }),
      updateSource: (id: string, body: AiKnowledgeFields) =>
        request<AiKnowledgeDocument>(`/admin/ai/knowledge/${enc(id)}`, { method: 'PATCH', body }),
      deleteSource: (id: string) =>
        request<{ deleted: boolean }>(`/admin/ai/knowledge/${enc(id)}`, { method: 'DELETE' }),
      reindex: (id: string) =>
        request<AiKnowledgeDocument>(`/admin/ai/knowledge/${enc(id)}/reindex`, {
          method: 'POST',
          body: {},
        }),
    },
    guardians: {
      mine: (signal?: AbortSignal) => request<MyGuardians>('/me/guardians', { signal }),
      requestRemoval: (parentId: string, reason: string) =>
        request<MyGuardians>(`/me/guardians/${encodeURIComponent(parentId)}/removal-request`, {
          method: 'POST',
          body: { reason },
        }),
      withdrawRemoval: (id: string) =>
        request<MyGuardians>(`/me/guardian-removals/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),
    },
    linkRequests: {
      mine: (signal?: AbortSignal) => request<MyLinkRequest[]>('/me/link-requests', { signal }),
      /** Add a child by their 6-digit code (a string) or { admission_no }. */
      submit: (child: string | { code?: string; admission_no?: string }, relationship: string) =>
        request<{ id: string; status: string }>('/me/link-requests', {
          method: 'POST',
          body: { ...(typeof child === 'string' ? { code: child } : child), relationship },
        }),
      withdraw: (id: string) =>
        request<{ withdrawn: boolean }>(`/me/link-requests/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),
    },

    /** Account Management: email, identity and approval status; reminders (design v3). */
    accounts: {
      list: (query: AccountFilters = {}, signal?: AbortSignal) =>
        page<AccountRow>('/admin/accounts', query, signal),
      summary: (
        query: Pick<AccountFilters, 'since' | 'until' | 'institution_id'> = {},
        signal?: AbortSignal,
      ) =>
        request<VerificationSummary>(`/admin/accounts/verification-summary${toQuery(query)}`, {
          signal,
        }),
      /** The same list, unverified emails only. */
      unverified: (query: Omit<AccountFilters, 'email'> = {}, signal?: AbortSignal) =>
        page<AccountRow>('/admin/accounts/unverified', query, signal),
      sendReminder: (id: string) =>
        request<ReminderResult>(
          `/admin/accounts/${encodeURIComponent(id)}/send-verification-reminder`,
          { method: 'POST' },
        ),
      reminderHistory: (id: string, signal?: AbortSignal) =>
        request<ReminderHistory>(`/admin/accounts/${encodeURIComponent(id)}/reminder-history`, {
          signal,
        }),
    },

    /** Approval queues for admins and anyone with signups.approve. */
    signups: {
      list: (
        query: {
          status?: SignupRequestStatus;
          role?: SignupRole;
          page?: number;
          page_size?: number;
        } = {},
        signal?: AbortSignal,
      ) => page<SignupRequest>('/admin/signup-requests', query, signal),
      summary: (signal?: AbortSignal) =>
        request<SignupSummary>('/admin/signup-requests/summary', { signal }),
      get: (id: string, signal?: AbortSignal) =>
        request<SignupRequest>(`/admin/signup-requests/${encodeURIComponent(id)}`, { signal }),
      approve: (id: string, body: SignupApproval = {}) =>
        request<{ id: string; status: string }>(
          `/admin/signup-requests/${encodeURIComponent(id)}/approve`,
          { method: 'POST', body },
        ),
      reject: (id: string, reason?: string) =>
        request<{ id: string; status: string }>(
          `/admin/signup-requests/${encodeURIComponent(id)}/reject`,
          { method: 'POST', body: reason ? { reason } : {} },
        ),
      /** Send the application back with a question; the applicant applies again. */
      requestInfo: (id: string, message: string) =>
        request<{ id: string; status: string }>(
          `/admin/signup-requests/${encodeURIComponent(id)}/request-info`,
          { method: 'POST', body: { message } },
        ),
      links: (
        query: { status?: LinkRequestStatus; page?: number; page_size?: number } = {},
        signal?: AbortSignal,
      ) => page<LinkRequest>('/admin/link-requests', query, signal),
      approveLink: (
        id: string,
        body: { is_primary?: boolean; receives_notifications?: boolean } = {},
      ) =>
        request<{ id: string; status: string }>(
          `/admin/link-requests/${encodeURIComponent(id)}/approve`,
          { method: 'POST', body },
        ),
      rejectLink: (id: string, reason?: string) =>
        request<{ id: string; status: string }>(
          `/admin/link-requests/${encodeURIComponent(id)}/reject`,
          { method: 'POST', body: reason ? { reason } : {} },
        ),
      removals: (
        query: { status?: GuardianRemovalStatus; page?: number; page_size?: number } = {},
        signal?: AbortSignal,
      ) => page<GuardianRemovalRow>('/admin/guardian-removals', query, signal),
      /** Removes the guardian link (S-70). */
      approveRemoval: (id: string, note?: string) =>
        request<{ id: string; status: string }>(
          `/admin/guardian-removals/${encodeURIComponent(id)}/approve`,
          { method: 'POST', body: note ? { note } : {} },
        ),
      rejectRemoval: (id: string, note?: string) =>
        request<{ id: string; status: string }>(
          `/admin/guardian-removals/${encodeURIComponent(id)}/reject`,
          { method: 'POST', body: note ? { note } : {} },
        ),
      settings: (signal?: AbortSignal) =>
        request<SignupSettings>('/admin/signup-settings', { signal }),
      updateSettings: (body: Partial<SignupSettings>) =>
        request<SignupSettings>('/admin/signup-settings', { method: 'PUT', body }),
    },

    users: {
      list: (
        query: {
          q?: string;
          role?: Role;
          status?: string;
          institution_id?: string;
          page?: number;
          page_size?: number;
        } = {},
        signal?: AbortSignal,
      ) => page<UserSummary>('/admin/users', query, signal),
      deactivate: (id: string, reason?: string) =>
        request<UserSummary>(`/admin/users/${encodeURIComponent(id)}/deactivate`, {
          method: 'POST',
          body: reason ? { reason } : {},
        }),
      activate: (id: string) =>
        request<UserSummary>(`/admin/users/${encodeURIComponent(id)}/activate`, {
          method: 'POST',
          body: {},
        }),
    },
  };
}

function isReadiness(value: unknown): value is ReadinessReport {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'checks' in value &&
    typeof (value as { checks: unknown }).checks === 'object'
  );
}

export type ApiClient = ReturnType<typeof createApiClient>;
