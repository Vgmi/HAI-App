import { useEffect, useMemo, useState } from 'react';
import {
  CONNECTIONS_LIST,
  INITIAL_AIS,
  INITIAL_APPROVALS,
  INITIAL_CHATS,
  INITIAL_FIGHTS,
  INITIAL_MESSAGES,
  INITIAL_PROFILE,
  INITIAL_PROJECTS,
  SAMPLE_PEOPLE,
  isSampleMode,
} from '../dev/sample';
import type {
  AI,
  Approval,
  Chat,
  FightSession,
  HookResult,
  Msg,
  Person,
  Project,
  UserProfile,
  ViewState,
} from '../types';

const EMPTY_CHATS: Chat[] = [];
const EMPTY_MESSAGES: Msg[] = [];
const EMPTY_PEOPLE: Person[] = [];
const EMPTY_AIS: AI[] = [];
const EMPTY_APPROVALS: Approval[] = [];
const EMPTY_PROJECTS: Project[] = [];
const EMPTY_FIGHTS: Record<string, FightSession> = {};
const EMPTY_MESSAGES_MAP: Record<string, Msg[]> = {};

export const DEFAULT_USER_PROFILE: UserProfile = {
  name: 'HAI Member',
  firstName: 'HAI',
  lastName: 'Member',
  username: '@member',
  bio: '',
  email: '',
  avatarUrl: '',
  passkeysCount: 0,
  twoStepEnabled: false,
};

export function useOnlineState(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}

export function resolveHookState<T>(
  online: boolean,
  hasData: boolean,
  loading = false,
  hasError = false
): ViewState {
  if (!online) return 'offline';
  if (hasError) return 'error';
  if (loading) return 'loading';
  return hasData ? 'default' : 'empty';
}

export function useSampleMode(): boolean {
  const [sample] = useState<boolean>(() => isSampleMode());
  return sample;
}

export function useChats(): HookResult<Chat[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_CHATS : EMPTY_CHATS;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample]);
}

export function useChat(chatId: string | null): HookResult<Chat | null> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample && chatId ? INITIAL_CHATS.find((c) => c.id === chatId) ?? null : null;
    return {
      data,
      state: resolveHookState(online, data !== null),
    };
  }, [online, sample, chatId]);
}

export function useMessages(chatId: string | null): HookResult<Msg[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample && chatId ? INITIAL_MESSAGES[chatId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample, chatId]);
}

export function usePeople(): HookResult<Person[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? SAMPLE_PEOPLE : EMPTY_PEOPLE;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample]);
}

export function useAIs(): HookResult<AI[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_AIS : EMPTY_AIS;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample]);
}

export function useApprovals(): HookResult<Approval[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_APPROVALS : EMPTY_APPROVALS;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample]);
}

export function useProjects(): HookResult<Project[]> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_PROJECTS : EMPTY_PROJECTS;
    return {
      data,
      state: resolveHookState(online, data.length > 0),
    };
  }, [online, sample]);
}

export function useSampleFights(): HookResult<Record<string, FightSession>> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_FIGHTS : EMPTY_FIGHTS;
    return {
      data,
      state: resolveHookState(online, Object.keys(data).length > 0),
    };
  }, [online, sample]);
}

export function useSampleProfile(): UserProfile {
  const sample = useSampleMode();
  return sample ? INITIAL_PROFILE : DEFAULT_USER_PROFILE;
}

export function useSampleMessagesMap(): HookResult<Record<string, Msg[]>> {
  const online = useOnlineState();
  const sample = useSampleMode();
  return useMemo(() => {
    const data = sample ? INITIAL_MESSAGES : EMPTY_MESSAGES_MAP;
    return {
      data,
      state: resolveHookState(online, Object.keys(data).length > 0),
    };
  }, [online, sample]);
}

export function useConnections(): HookResult<typeof CONNECTIONS_LIST> {
  const online = useOnlineState();
  return useMemo(
    () => ({
      data: CONNECTIONS_LIST,
      state: resolveHookState(online, CONNECTIONS_LIST.length > 0),
    }),
    [online]
  );
}
