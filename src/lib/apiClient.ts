import type {
  AddChatAiRequest,
  AddKeyRequest,
  AddKeyResponse,
  AddProjectTaskRequest,
  AddProjectTaskResponse,
  AdminPlanChangeRequest,
  AdminPlanChangeResponse,
  AiChatResponse,
  AiReplyData,
  AiReplyRequest,
  AiUsageResponse,
  AnswerChatAiConsentRequest,
  ApiResponse,
  BlockActionResponse,
  ChatAiConsentSummary,
  ChatMemberRole,
  CreateAiRequest,
  CreateAiResponse,
  CreatePersonalityRequest,
  CreateProjectRequest,
  CreateProjectResponse,
  DecideApprovalRequest,
  DecideApprovalResponse,
  DecisionAgreeRequest,
  DeleteAiResponse,
  DeleteMessageRequest,
  DeleteMessageResponse,
  DeleteProjectTaskRequest,
  DeleteProjectTaskResponse,
  DevGatewayTestRequest,
  DevGatewayTestResponse,
  DirectChatResponse,
  EditMessageRequest,
  EditMessageResponse,
  FightTurnData,
  FightTurnRequest,
  GroupChatResponse,
  HealthData,
  HiddenRevealByIdRequest,
  HiddenRevealByIdResponse,
  InviteCodeResponse,
  JoinChatResponse,
  KeySealData,
  KeySealRequest,
  ListAisResponse,
  ListKeysResponse,
  ListPersonalitiesResponse,
  MeResponseData,
  NotificationSettingsPatch,
  PeopleLookupResponse,
  PersonalityItem,
  PlanStatusResponse,
  PrivacySettingsPatch,
  ProfileDoc,
  RemoveChatAiResponse,
  RemoveKeyResponse,
  ReplaceKeyRequest,
  ReplaceKeyResponse,
  ProfileSetupRequest,
  ProfileUpdateRequest,
  ProjectNoteActionRequest,
  ProjectNoteActionResponse,
  ReadAllChatsResponse,
  SendMessageRequest,
  SendMessageResponse,
  SessionData,
  TaskBlockActionRequest,
  TicTacToeMoveData,
  TicTacToeMoveRequest,
  UpdateAiRequest,
  UpdateAiResponse,
  UpdateAlwaysApprovedRequest,
  UpdateAlwaysApprovedResponse,
  UpdateChatAiSettingsRequest,
  UpdateChatAiSettingsResponse,
  UpdatePersonalityRequest,
  UpdateProjectRequest,
  UpdateProjectResponse,
  UpdateProjectTaskRequest,
  UpdateProjectTaskResponse,
  UserNotificationSettings,
  UserPrivacySettings,
  VoteBlockActionRequest,
  VoteCloseRequest,
  AiWakeRequest,
  AiWakeResponse,
  StopRunResponse,
  DraftBlocksRequest,
  DraftBlocksResponse,
  AiCardResponse,
  ListProjectsResponse,
  SetChatAiMemoryRequest,
  SetChatAiMemoryResponse,
  DeleteChatMemoryRequest,
  DeleteChatMemoryResponse,
  ForgetAllMemoriesRequest,
  ForgetAllMemoriesResponse,
  UpdateChatRulesRequest,
  UpdateChatRulesResponse,
  UpdateChatSummariesSettingsRequest,
  UpdateChatSummariesSettingsResponse,
  RunChatSummaryResponse,
  UpdateChatAiBotModeRequest,
  UpdateChatAiBotModeResponse,
  CreateChatReminderRequest,
  CreateChatReminderResponse,
  DeleteChatReminderRequest,
  DeleteChatReminderResponse,
  UpdateAiLimitsRequest,
  UpdateAiLimitsResponse,
  UsageSummaryResponse,
  DismissNoticeResponse,
  PresenceHeartbeatRequest,
  PresenceHeartbeatResponse,
  PresenceSeenRequest,
  PresenceSeenResponse,
  SignOutAllDevicesResponse,
  TickRunResponse,
  CreateChatGameRequest,
  CreateChatGameResponse,
  SubmitGameMoveRequest,
  SubmitGameMoveResponse,
  GetChatFightsResponse,
  GetFightResponse,
  StartFightRequest,
  StartFightResponse,
  NextFightRoundRequest,
  NextFightRoundResponse,
  VoteFightRoundRequest,
  VoteFightRoundResponse,
  ArenaPracticeRequest,
  ArenaPracticeResponse,
  ArenaPracticeVoteRequest,
  ArenaPracticeVoteResponse,
  ArenaLeaderboardResponse,
  MarketListResponse,
  MarketMyListingsResponse,
  MarketPublishRequest,
  MarketPublishResponse,
  MarketInstallResponse,
  MarketUnpublishResponse,
  UpdateAiPersonaResponse,
  CreateReportRequest,
  CreateReportResponse,
  MuteChatAiRequest,
  MuteChatAiResponse,
  BlockListResponse,
  CreateBlockRequest,
  CreateBlockResponse,
  DeleteBlockResponse,
  LeaveAndBlockGroupResponse,
  AdminMeResponse,
  AdminQueueResponse,
  AdminReportActionRequest,
  AdminReportActionResponse,
  ExportProfileResponse,
  ExportChatResponse,
  DeleteAccountRequest,
  DeleteAccountResponse,
  CancelDeleteAccountResponse,
  UploadMediaResponse,
  SignedMediaUrlResponse,
  SetProfileAvatarResponse,
} from '../types';
import { api, apiMultipart } from './api';

export function fetchHealth(): Promise<ApiResponse<HealthData>> {
  return api<HealthData>('/api/health', undefined, { method: 'GET', requireAuth: false });
}

export function fetchVerifiedSession(): Promise<ApiResponse<SessionData>> {
  return api<SessionData>('/api/session', undefined, { method: 'GET', requireAuth: true });
}

export function fetchMe(): Promise<ApiResponse<MeResponseData>> {
  return api<MeResponseData>('/api/me', undefined, { method: 'GET', requireAuth: true });
}

export function submitProfileSetup(
  payload: ProfileSetupRequest
): Promise<ApiResponse<Extract<MeResponseData, { needsSetup: false }>>> {
  return api<Extract<MeResponseData, { needsSetup: false }>>('/api/profile/setup', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updateUserProfile(
  payload: ProfileUpdateRequest
): Promise<ApiResponse<{ profile: ProfileDoc }>> {
  return api<{ profile: ProfileDoc }>('/api/profile/update', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updatePrivacySettings(
  patch: PrivacySettingsPatch
): Promise<ApiResponse<{ privacy: UserPrivacySettings }>> {
  return api<{ privacy: UserPrivacySettings }>('/api/settings/privacy', patch, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updateNotificationSettings(
  patch: NotificationSettingsPatch
): Promise<ApiResponse<{ notifications: UserNotificationSettings }>> {
  return api<{ notifications: UserNotificationSettings }>('/api/settings/notifications', patch, {
    method: 'POST',
    requireAuth: true,
  });
}

/* Task 5 — Chats, Groups, Invites, Members, Clear, Read-All & People Lookup */

export function lookupPersonByUsername(
  username: string
): Promise<ApiResponse<PeopleLookupResponse>> {
  const qs = new URLSearchParams({ username: username.trim() }).toString();
  return api<PeopleLookupResponse>(`/api/people/lookup?${qs}`, undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function createDirectChat(otherUid: string): Promise<ApiResponse<DirectChatResponse>> {
  return api<DirectChatResponse>('/api/chats/direct', { otherUid }, { method: 'POST', requireAuth: true });
}

export function createGroupChat(
  title: string,
  memberUids: string[]
): Promise<ApiResponse<GroupChatResponse>> {
  return api<GroupChatResponse>(
    '/api/chats/group',
    { title, memberUids },
    { method: 'POST', requireAuth: true }
  );
}

export function createAiChat(aiId: string): Promise<ApiResponse<AiChatResponse>> {
  return api<AiChatResponse>('/api/chats/ai', { aiId }, { method: 'POST', requireAuth: true });
}

export function createChatInvite(chatId: string): Promise<ApiResponse<InviteCodeResponse>> {
  return api<InviteCodeResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/invite`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function joinChatWithCode(code: string): Promise<ApiResponse<JoinChatResponse>> {
  return api<JoinChatResponse>('/api/chats/join', { code }, { method: 'POST', requireAuth: true });
}

export function leaveGroupChat(chatId: string): Promise<ApiResponse<{ chatId: string }>> {
  return api<{ chatId: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/leave`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function setChatMemberRole(
  chatId: string,
  uid: string,
  role: ChatMemberRole
): Promise<ApiResponse<{ chatId: string; uid: string; role: ChatMemberRole }>> {
  return api<{ chatId: string; uid: string; role: ChatMemberRole }>(
    `/api/chats/${encodeURIComponent(chatId)}/members/${encodeURIComponent(uid)}/role`,
    { role },
    { method: 'POST', requireAuth: true }
  );
}

export function removeChatMember(
  chatId: string,
  uid: string
): Promise<ApiResponse<{ chatId: string; removedUid: string }>> {
  return api<{ chatId: string; removedUid: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/members/${encodeURIComponent(uid)}/remove`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function updateChatSettings(
  chatId: string,
  patch: { title?: string }
): Promise<ApiResponse<{ chatId: string; title: string }>> {
  return api<{ chatId: string; title: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/settings`,
    patch,
    { method: 'POST', requireAuth: true }
  );
}

export function clearChatHistory(
  chatId: string
): Promise<ApiResponse<{ chatId: string; clearedAt: string }>> {
  return api<{ chatId: string; clearedAt: string }>(
    `/api/chats/${encodeURIComponent(chatId)}/clear`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function markAllChatsRead(): Promise<ApiResponse<ReadAllChatsResponse>> {
  return api<ReadAllChatsResponse>('/api/chats/read-all', {}, { method: 'POST', requireAuth: true });
}

/* Task 6 — Sending, Editing, and Deleting Block Messages */

export function sendChatMessage(
  chatId: string,
  payload: SendMessageRequest
): Promise<ApiResponse<SendMessageResponse>> {
  return api<SendMessageResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/messages`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function editChatMessage(
  payload: EditMessageRequest
): Promise<ApiResponse<EditMessageResponse>> {
  return api<EditMessageResponse>('/api/messages/edit', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function deleteChatMessage(
  payload: DeleteMessageRequest
): Promise<ApiResponse<DeleteMessageResponse>> {
  return api<DeleteMessageResponse>('/api/messages/delete', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function requestAiReply(
  payload: AiReplyRequest,
  signal?: AbortSignal
): Promise<ApiResponse<AiReplyData>> {
  return api<AiReplyData>('/api/ai/reply', payload, {
    method: 'POST',
    requireAuth: true,
    signal,
  });
}

export function requestFightTurn(
  payload: FightTurnRequest,
  signal?: AbortSignal
): Promise<ApiResponse<FightTurnData>> {
  return api<FightTurnData>('/api/ai/fight-turn', payload, {
    method: 'POST',
    requireAuth: true,
    signal,
  });
}

/* Task 7 — Live Blocks (Tasks, Votes, Decisions, Hidden Reveal) */

export function updateTaskBlock(
  payload: TaskBlockActionRequest
): Promise<ApiResponse<BlockActionResponse>> {
  return api<BlockActionResponse>('/api/blocks/task', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function castVoteBlock(
  payload: VoteBlockActionRequest
): Promise<ApiResponse<BlockActionResponse>> {
  return api<BlockActionResponse>('/api/blocks/vote', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function closeVoteBlock(
  payload: VoteCloseRequest
): Promise<ApiResponse<BlockActionResponse>> {
  return api<BlockActionResponse>('/api/blocks/vote/close', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function agreeDecisionBlock(
  payload: DecisionAgreeRequest
): Promise<ApiResponse<BlockActionResponse>> {
  return api<BlockActionResponse>('/api/blocks/decision/agree', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function revealHiddenBlock(
  payload: HiddenRevealByIdRequest
): Promise<ApiResponse<HiddenRevealByIdResponse>> {
  return api<HiddenRevealByIdResponse>('/api/hidden/reveal', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

/* Task 8 — Projects (Create, Update, Tasks, Notes) */

export function fetchProjectsApi(): Promise<ApiResponse<ListProjectsResponse>> {
  return api<ListProjectsResponse>('/api/projects', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function createProjectApi(
  payload: CreateProjectRequest
): Promise<ApiResponse<CreateProjectResponse>> {
  return api<CreateProjectResponse>('/api/projects', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updateProjectApi(
  projectId: string,
  payload: UpdateProjectRequest
): Promise<ApiResponse<UpdateProjectResponse>> {
  return api<UpdateProjectResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/update`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function addProjectTaskApi(
  projectId: string,
  payload: AddProjectTaskRequest
): Promise<ApiResponse<AddProjectTaskResponse>> {
  return api<AddProjectTaskResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function updateProjectTaskApi(
  projectId: string,
  payload: UpdateProjectTaskRequest
): Promise<ApiResponse<UpdateProjectTaskResponse>> {
  return api<UpdateProjectTaskResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/update`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function deleteProjectTaskApi(
  projectId: string,
  payload: DeleteProjectTaskRequest
): Promise<ApiResponse<DeleteProjectTaskResponse>> {
  return api<DeleteProjectTaskResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/tasks/delete`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function mutateProjectNoteApi(
  projectId: string,
  payload: ProjectNoteActionRequest
): Promise<ApiResponse<ProjectNoteActionResponse>> {
  return api<ProjectNoteActionResponse>(
    `/api/projects/${encodeURIComponent(projectId)}/notes`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function requestSealProviderKey(
  payload: KeySealRequest
): Promise<ApiResponse<KeySealData>> {
  return api<KeySealData>('/api/ais/keys/seal', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function requestValidatedTicTacToeMove(
  payload: TicTacToeMoveRequest
): Promise<ApiResponse<TicTacToeMoveData>> {
  return api<TicTacToeMoveData>('/api/blocks/tictactoe/move', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

/* Task 9 — AI Profiles, Personalities, Usage & Plans */

export function fetchOwnerAisApi(): Promise<ApiResponse<ListAisResponse>> {
  return api<ListAisResponse>('/api/ais', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function createAiApi(payload: CreateAiRequest): Promise<ApiResponse<CreateAiResponse>> {
  return api<CreateAiResponse>('/api/ais', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updateAiApi(
  aiId: string,
  payload: UpdateAiRequest
): Promise<ApiResponse<UpdateAiResponse>> {
  return api<UpdateAiResponse>(`/api/ais/${encodeURIComponent(aiId)}/update`, payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function deleteAiApi(aiId: string): Promise<ApiResponse<DeleteAiResponse>> {
  return api<DeleteAiResponse>(`/api/ais/${encodeURIComponent(aiId)}/delete`, {}, {
    method: 'POST',
    requireAuth: true,
  });
}

export function fetchAiUsageApi(
  aiId: string,
  days = 7
): Promise<ApiResponse<AiUsageResponse>> {
  return api<AiUsageResponse>(
    `/api/ais/${encodeURIComponent(aiId)}/usage?days=${encodeURIComponent(String(days))}`,
    undefined,
    {
      method: 'GET',
      requireAuth: true,
    }
  );
}

export function fetchPersonalitiesApi(): Promise<ApiResponse<ListPersonalitiesResponse>> {
  return api<ListPersonalitiesResponse>('/api/personalities', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function createPersonalityApi(
  payload: CreatePersonalityRequest
): Promise<ApiResponse<{ personality: PersonalityItem }>> {
  return api<{ personality: PersonalityItem }>('/api/personalities', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updatePersonalityApi(
  personalityId: string,
  payload: Omit<UpdatePersonalityRequest, 'id'>
): Promise<ApiResponse<{ personality: PersonalityItem }>> {
  return api<{ personality: PersonalityItem }>(
    `/api/personalities/${encodeURIComponent(personalityId)}/update`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function deletePersonalityApi(
  personalityId: string
): Promise<ApiResponse<{ personalityId: string }>> {
  return api<{ personalityId: string }>(
    `/api/personalities/${encodeURIComponent(personalityId)}/delete`,
    {},
    {
      method: 'POST',
      requireAuth: true,
    }
  );
}

export function fetchPlanStatusApi(): Promise<ApiResponse<PlanStatusResponse>> {
  return api<PlanStatusResponse>('/api/plan', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function adminSetPlanApi(
  payload: AdminPlanChangeRequest
): Promise<ApiResponse<AdminPlanChangeResponse>> {
  return api<AdminPlanChangeResponse>('/api/admin/plan', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

// ============================================================================
// Task 10: Provider keys (encrypted server-side BYO keys)
// ============================================================================

export function fetchKeysApi(): Promise<ApiResponse<ListKeysResponse>> {
  return api<ListKeysResponse>('/api/keys', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function addProviderKeyApi(
  payload: AddKeyRequest
): Promise<ApiResponse<AddKeyResponse>> {
  return api<AddKeyResponse>('/api/keys', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function replaceProviderKeyApi(
  keyId: string,
  payload: ReplaceKeyRequest
): Promise<ApiResponse<ReplaceKeyResponse>> {
  return api<ReplaceKeyResponse>(`/api/keys/${encodeURIComponent(keyId)}/replace`, payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function removeProviderKeyApi(
  keyId: string
): Promise<ApiResponse<RemoveKeyResponse>> {
  return api<RemoveKeyResponse>(`/api/keys/${encodeURIComponent(keyId)}/remove`, {}, {
    method: 'POST',
    requireAuth: true,
  });
}

// ============================================================================
// Task 11: Developer-only Model Gateway tester (?dev=1)
// ============================================================================

export function runDevGatewayTestApi(
  payload: DevGatewayTestRequest
): Promise<ApiResponse<DevGatewayTestResponse>> {
  return api<DevGatewayTestResponse>('/api/dev/gateway-test', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

// ============================================================================
// Task 12: AI membership and consent
// ============================================================================

export function addChatAiApi(
  chatId: string,
  payload: AddChatAiRequest
): Promise<ApiResponse<ChatAiConsentSummary>> {
  return api<ChatAiConsentSummary>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/add`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function answerChatAiConsentApi(
  chatId: string,
  aiId: string,
  payload: AnswerChatAiConsentRequest
): Promise<ApiResponse<ChatAiConsentSummary>> {
  return api<ChatAiConsentSummary>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/consent`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function withdrawChatAiConsentApi(
  chatId: string,
  aiId: string
): Promise<ApiResponse<ChatAiConsentSummary>> {
  return api<ChatAiConsentSummary>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/withdraw`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function removeChatAiApi(
  chatId: string,
  aiId: string
): Promise<ApiResponse<RemoveChatAiResponse>> {
  return api<RemoveChatAiResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/remove`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

// ============================================================================
// Task 13: Triggers, approval policy, wake gate & Always approved
// ============================================================================

export function updateChatAiSettingsApi(
  chatId: string,
  aiId: string,
  payload: UpdateChatAiSettingsRequest
): Promise<ApiResponse<UpdateChatAiSettingsResponse>> {
  return api<UpdateChatAiSettingsResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/settings`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function decideApprovalApi(
  payload: DecideApprovalRequest
): Promise<ApiResponse<DecideApprovalResponse>> {
  return api<DecideApprovalResponse>('/api/approvals/decide', payload, {
    method: 'POST',
    requireAuth: true,
  });
}

export function updateAiAlwaysApprovedApi(
  aiId: string,
  payload: UpdateAlwaysApprovedRequest
): Promise<ApiResponse<UpdateAlwaysApprovedResponse>> {
  return api<UpdateAlwaysApprovedResponse>(
    `/api/ais/${encodeURIComponent(aiId)}/always-approved`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

// ============================================================================
// Task 14: AI wake, Stop run, draft blocks, and minimal AI card
// ============================================================================

export function wakeChatAisApi(
  chatId: string,
  payload: AiWakeRequest
): Promise<ApiResponse<AiWakeResponse>> {
  return api<AiWakeResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/ai-wake`,
    payload,
    { method: 'POST', requireAuth: true, retries: 0 }
  );
}

export function stopChatRunApi(
  chatId: string,
  runId: string
): Promise<ApiResponse<StopRunResponse>> {
  return api<StopRunResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/runs/${encodeURIComponent(runId)}/stop`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

export function draftBlocksApi(
  payload: DraftBlocksRequest
): Promise<ApiResponse<DraftBlocksResponse>> {
  return api<DraftBlocksResponse>('/api/ai/draft-blocks', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function fetchAiCardApi(aiId: string): Promise<ApiResponse<AiCardResponse>> {
  return api<AiCardResponse>(`/api/ais/${encodeURIComponent(aiId)}/card`, undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

// ============================================================================
// Task 15: Chat AI memory (toggle, delete fact, forget all)
// ============================================================================

export function setChatAiMemoryApi(
  chatId: string,
  aiId: string,
  payload: SetChatAiMemoryRequest
): Promise<ApiResponse<SetChatAiMemoryResponse>> {
  return api<SetChatAiMemoryResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/memory`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function deleteChatMemoryApi(
  chatId: string,
  payload: DeleteChatMemoryRequest
): Promise<ApiResponse<DeleteChatMemoryResponse>> {
  return api<DeleteChatMemoryResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/memories/delete`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function forgetAllMemoriesApi(
  chatId: string,
  payload: ForgetAllMemoriesRequest
): Promise<ApiResponse<ForgetAllMemoriesResponse>> {
  return api<ForgetAllMemoriesResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/memories/forget-all`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

// ============================================================================
// Task 16: Group rules, daily summaries, bot mode, and reminders
// ============================================================================

export function updateChatRulesApi(
  chatId: string,
  payload: UpdateChatRulesRequest
): Promise<ApiResponse<UpdateChatRulesResponse>> {
  return api<UpdateChatRulesResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/rules`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function updateChatSummariesSettingsApi(
  chatId: string,
  payload: UpdateChatSummariesSettingsRequest
): Promise<ApiResponse<UpdateChatSummariesSettingsResponse>> {
  return api<UpdateChatSummariesSettingsResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/summaries/settings`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function runChatSummaryApi(
  chatId: string
): Promise<ApiResponse<RunChatSummaryResponse>> {
  return api<RunChatSummaryResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/summaries/run`,
    {},
    { method: 'POST', requireAuth: true, retries: 0 }
  );
}

export function updateChatAiBotModeApi(
  chatId: string,
  aiId: string,
  payload: UpdateChatAiBotModeRequest
): Promise<ApiResponse<UpdateChatAiBotModeResponse>> {
  return api<UpdateChatAiBotModeResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/ais/${encodeURIComponent(aiId)}/botmode`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function createChatReminderApi(
  chatId: string,
  payload: CreateChatReminderRequest
): Promise<ApiResponse<CreateChatReminderResponse>> {
  return api<CreateChatReminderResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/reminders`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function deleteChatReminderApi(
  chatId: string,
  payload: DeleteChatReminderRequest
): Promise<ApiResponse<DeleteChatReminderResponse>> {
  return api<DeleteChatReminderResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/reminders/delete`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

// ============================================================================
// Task 17: Limits, monthly usage summary, and owner-only notices
// ============================================================================

export function updateAiLimitsApi(
  aiId: string,
  payload: UpdateAiLimitsRequest
): Promise<ApiResponse<UpdateAiLimitsResponse>> {
  return api<UpdateAiLimitsResponse>(
    `/api/ais/${encodeURIComponent(aiId)}/limits`,
    payload,
    { method: 'POST', requireAuth: true }
  );
}

export function fetchUsageSummaryApi(): Promise<ApiResponse<UsageSummaryResponse>> {
  return api<UsageSummaryResponse>('/api/usage/summary', undefined, {
    method: 'GET',
    requireAuth: true,
  });
}

export function dismissNoticeApi(
  noticeId: string
): Promise<ApiResponse<DismissNoticeResponse>> {
  return api<DismissNoticeResponse>(
    `/api/notices/${encodeURIComponent(noticeId)}/dismiss`,
    {},
    { method: 'POST', requireAuth: true }
  );
}

// ============================================================================
// Task 18: Presence heartbeat, last seen, devices sign-out-all, and lazy tick
// ============================================================================

export function sendPresenceHeartbeatApi(
  payload: PresenceHeartbeatRequest
): Promise<ApiResponse<PresenceHeartbeatResponse>> {
  return api<PresenceHeartbeatResponse>('/api/presence/heartbeat', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function fetchPresenceSeenApi(
  payload: PresenceSeenRequest
): Promise<ApiResponse<PresenceSeenResponse>> {
  return api<PresenceSeenResponse>('/api/presence/seen', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function signOutAllDevicesApi(): Promise<ApiResponse<SignOutAllDevicesResponse>> {
  return api<SignOutAllDevicesResponse>(
    '/api/devices/sign-out-all',
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function triggerTickApi(): Promise<ApiResponse<TickRunResponse>> {
  return api<TickRunResponse>(
    '/api/tick',
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

// ============================================================================
// Task 19: Server-refereed in-chat games (Tic-tac-toe & Rock Paper Scissors)
// ============================================================================

export function createChatGameApi(
  chatId: string,
  payload: CreateChatGameRequest
): Promise<ApiResponse<CreateChatGameResponse>> {
  return api<CreateChatGameResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/games`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function submitGameMoveApi(
  chatId: string,
  gameId: string,
  payload: SubmitGameMoveRequest
): Promise<ApiResponse<SubmitGameMoveResponse>> {
  return api<SubmitGameMoveResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/games/${encodeURIComponent(gameId)}/move`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

// ============================================================================
// Task 20: Fights, scoreboard, Arena practice and leaderboard
// ============================================================================

export function fetchChatFightsApi(chatId: string): Promise<ApiResponse<GetChatFightsResponse>> {
  return api<GetChatFightsResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/fights`,
    undefined,
    {
      method: 'GET',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function fetchChatFightApi(
  chatId: string,
  fightId: string
): Promise<ApiResponse<GetFightResponse>> {
  return api<GetFightResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/fights/${encodeURIComponent(fightId)}`,
    undefined,
    {
      method: 'GET',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function startChatFightApi(
  chatId: string,
  payload: StartFightRequest
): Promise<ApiResponse<StartFightResponse>> {
  return api<StartFightResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/fights`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function nextFightRoundApi(
  chatId: string,
  fightId: string,
  payload: NextFightRoundRequest
): Promise<ApiResponse<NextFightRoundResponse>> {
  return api<NextFightRoundResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/fights/${encodeURIComponent(fightId)}/next`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function voteFightRoundApi(
  chatId: string,
  fightId: string,
  roundNumber: number,
  payload: VoteFightRoundRequest
): Promise<ApiResponse<VoteFightRoundResponse>> {
  return api<VoteFightRoundResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/fights/${encodeURIComponent(fightId)}/rounds/${roundNumber}/vote`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function runArenaPracticeApi(
  payload: ArenaPracticeRequest
): Promise<ApiResponse<ArenaPracticeResponse>> {
  return api<ArenaPracticeResponse>('/api/arena/practice', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function voteArenaPracticeApi(
  payload: ArenaPracticeVoteRequest
): Promise<ApiResponse<ArenaPracticeVoteResponse>> {
  return api<ArenaPracticeVoteResponse>('/api/arena/practice/vote', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function fetchArenaLeaderboardApi(): Promise<ApiResponse<ArenaLeaderboardResponse>> {
  return api<ArenaLeaderboardResponse>('/api/arena/leaderboard', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 0,
  });
}

/* ============================================================================
 * TASK 21 — Marketplace (browse, publish, install, unpublish, update-persona)
 * ============================================================================ */

export function fetchMarketListingsApi(params: {
  tag?: string;
  q?: string;
  after?: string;
  limit?: number;
} = {}): Promise<ApiResponse<MarketListResponse>> {
  const qs = new URLSearchParams();
  if (params.tag) qs.set('tag', params.tag);
  if (params.q) qs.set('q', params.q);
  if (params.after) qs.set('after', params.after);
  if (params.limit) qs.set('limit', String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return api<MarketListResponse>(`/api/market${suffix}`, undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 1,
  });
}

export function fetchMyMarketListingsApi(): Promise<ApiResponse<MarketMyListingsResponse>> {
  return api<MarketMyListingsResponse>('/api/market/mine', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 1,
  });
}

export function publishMarketListingApi(
  payload: MarketPublishRequest
): Promise<ApiResponse<MarketPublishResponse>> {
  return api<MarketPublishResponse>('/api/market/publish', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function installMarketListingApi(
  listingId: string
): Promise<ApiResponse<MarketInstallResponse>> {
  return api<MarketInstallResponse>(
    `/api/market/${encodeURIComponent(listingId)}/install`,
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function unpublishMarketListingApi(
  listingId: string
): Promise<ApiResponse<MarketUnpublishResponse>> {
  return api<MarketUnpublishResponse>(
    `/api/market/${encodeURIComponent(listingId)}/unpublish`,
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function updateAiPersonaApi(
  aiId: string
): Promise<ApiResponse<UpdateAiPersonaResponse>> {
  return api<UpdateAiPersonaResponse>(
    `/api/ais/${encodeURIComponent(aiId)}/update-persona`,
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

/* ============================================================================
 * TASK 22 — Reports, Mute AI, Blocks, Leave-and-Block, and Admin Moderation
 * ============================================================================ */

export function createReportApi(
  payload: CreateReportRequest
): Promise<ApiResponse<CreateReportResponse>> {
  return api<CreateReportResponse>('/api/reports', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function muteChatAiApi(
  chatId: string,
  payload: MuteChatAiRequest
): Promise<ApiResponse<MuteChatAiResponse>> {
  return api<MuteChatAiResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/mute-ai`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function fetchBlocksApi(): Promise<ApiResponse<BlockListResponse>> {
  return api<BlockListResponse>('/api/blocks', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 1,
  });
}

export function createBlockApi(
  payload: CreateBlockRequest
): Promise<ApiResponse<CreateBlockResponse>> {
  return api<CreateBlockResponse>('/api/blocks', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function deleteBlockApi(
  targetId: string
): Promise<ApiResponse<DeleteBlockResponse>> {
  return api<DeleteBlockResponse>(`/api/blocks/${encodeURIComponent(targetId)}`, undefined, {
    method: 'DELETE',
    requireAuth: true,
    retries: 0,
  });
}

export function leaveAndBlockGroupApi(
  chatId: string
): Promise<ApiResponse<LeaveAndBlockGroupResponse>> {
  return api<LeaveAndBlockGroupResponse>(
    `/api/chats/${encodeURIComponent(chatId)}/leave-and-block`,
    {},
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function fetchAdminMeApi(): Promise<ApiResponse<AdminMeResponse>> {
  return api<AdminMeResponse>('/api/admin/me', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 0,
  });
}

export function fetchAdminQueueApi(): Promise<ApiResponse<AdminQueueResponse>> {
  return api<AdminQueueResponse>('/api/admin/queue', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 0,
  });
}

export function applyAdminReportActionApi(
  reportId: string,
  payload: AdminReportActionRequest
): Promise<ApiResponse<AdminReportActionResponse>> {
  return api<AdminReportActionResponse>(
    `/api/admin/reports/${encodeURIComponent(reportId)}`,
    payload,
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

export function applyAdminListingActionApi(
  listingId: string,
  action: 'approve_listing' | 'remove_listing'
): Promise<ApiResponse<{ listingId: string; action: 'approve_listing' | 'remove_listing'; status: string }>> {
  return api<{ listingId: string; action: 'approve_listing' | 'remove_listing'; status: string }>(
    `/api/admin/listings/${encodeURIComponent(listingId)}`,
    { action },
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}

/* ============================================================================
 * Task 23: Data Export & Account Deletion API Client
 * ============================================================================ */

export function exportProfileDataApi(): Promise<ApiResponse<ExportProfileResponse>> {
  return api<ExportProfileResponse>('/api/export/profile', undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 0,
  });
}

export function exportChatDataApi(
  chatId: string,
  after?: string | null
): Promise<ApiResponse<ExportChatResponse>> {
  const qs = after ? `?after=${encodeURIComponent(after)}` : '';
  return api<ExportChatResponse>(`/api/export/chat/${encodeURIComponent(chatId)}${qs}`, undefined, {
    method: 'GET',
    requireAuth: true,
    retries: 0,
  });
}

export function requestAccountDeletionApi(
  payload: DeleteAccountRequest
): Promise<ApiResponse<DeleteAccountResponse>> {
  return api<DeleteAccountResponse>('/api/account/delete', payload, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

export function cancelAccountDeletionApi(): Promise<ApiResponse<CancelDeleteAccountResponse>> {
  return api<CancelDeleteAccountResponse>('/api/account/delete/cancel', {}, {
    method: 'POST',
    requireAuth: true,
    retries: 0,
  });
}

/* ============================================================================
 * Task 24: Optional Private S3-Compatible Media Uploads, Signed URLs & Avatars
 * ============================================================================ */

export function uploadMediaApi(file: File): Promise<ApiResponse<UploadMediaResponse>> {
  const formData = new FormData();
  formData.append('file', file);
  return apiMultipart<UploadMediaResponse>('/api/media', formData);
}

export function getSignedMediaUrlApi(
  mediaId: string,
  chatId?: string | null
): Promise<ApiResponse<SignedMediaUrlResponse>> {
  const qs = chatId ? `?chatId=${encodeURIComponent(chatId)}` : '';
  return api<SignedMediaUrlResponse>(
    `/api/media/${encodeURIComponent(mediaId)}/url${qs}`,
    undefined,
    {
      method: 'GET',
      requireAuth: true,
      retries: 1,
    }
  );
}

export function setProfileAvatarApi(
  mediaId: string
): Promise<ApiResponse<SetProfileAvatarResponse>> {
  return api<SetProfileAvatarResponse>(
    '/api/profile/avatar',
    { mediaId },
    {
      method: 'POST',
      requireAuth: true,
      retries: 0,
    }
  );
}


