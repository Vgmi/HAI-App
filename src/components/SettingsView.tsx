import React, { useState } from 'react';
import {
  Ban,
  Bell,
  ChevronRight,
  Download,
  Laptop,
  Lock,
  Moon,
  Shield,
  Smartphone,
  Sun,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { EXPORT_DATA_COPY } from '../config';
import type {
  AppearanceSettings,
  BlockEntryItem,
  DeviceListItem,
  NotificationSettingsPatch,
  PrivacySettingsPatch,
  TextSizeOption,
  ThemeMode,
  UserNotificationSettings,
  UserPlan,
  UserPrivacySettings,
  UserProfile,
} from '../types';
import { formatDeviceLastActive } from '../utils/presenceNotifications';
import { AiTag, Avatar } from './Avatar';

interface SettingsViewProps {
  profile: UserProfile;
  plan?: UserPlan;
  theme: ThemeMode;
  appearance: AppearanceSettings;
  privacy: UserPrivacySettings;
  notifications: UserNotificationSettings;
  savingSection?: 'privacy' | 'notifications' | null;
  isSignedIn: boolean;
  authBusy: boolean;
  devices?: DeviceListItem[];
  signingOutEverywhere?: boolean;
  signOutEverywhereStatus?: string | null;
  onChangeTheme: (mode: ThemeMode) => void;
  onChangeAppearance: (patch: Partial<AppearanceSettings>) => void;
  onUpdatePrivacy: (patch: PrivacySettingsPatch) => void;
  onUpdateNotifications: (patch: NotificationSettingsPatch) => void;
  onOpenEditProfile: () => void;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onSignOutEverywhere?: () => Promise<void> | void;
  blockedItems?: BlockEntryItem[];
  onUnblock?: (targetId: string) => Promise<boolean | void> | void;
  onOpenExportData?: () => void;
  onOpenDeleteAccount?: () => void;
}

type SettingsSection = 'account' | 'privacy' | 'notifications' | 'appearance';

const ToggleSwitch: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: () => void;
}> = ({ checked, disabled, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-label={label}
    aria-checked={checked}
    disabled={disabled}
    onClick={onChange}
    className={`w-10 h-6 rounded-full p-0.5 flex items-center transition-colors shrink-0 cursor-pointer disabled:opacity-50 ${
      checked ? 'bg-[var(--accent)] justify-end' : 'bg-[var(--fg3)] justify-start'
    }`}
  >
    <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  profile,
  plan = 'free',
  theme,
  appearance,
  privacy,
  notifications,
  savingSection = null,
  isSignedIn,
  authBusy,
  devices = [],
  signingOutEverywhere = false,
  signOutEverywhereStatus = null,
  onChangeTheme,
  onChangeAppearance,
  onUpdatePrivacy,
  onUpdateNotifications,
  onOpenEditProfile,
  onSignInGoogle,
  onSignOut,
  onSignOutEverywhere,
  blockedItems = [],
  onUnblock,
  onOpenExportData,
  onOpenDeleteAccount,
}) => {
  const [section, setSection] = useState<SettingsSection>('appearance');
  const [twoStep, setTwoStep] = useState(profile.twoStepEnabled);
  const [exportedNote, setExportedNote] = useState(false);
  const [confirmSignOutEverywhere, setConfirmSignOutEverywhere] = useState(false);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);

  return (
    <main
      aria-label="Settings"
      className="flex-1 h-full overflow-y-auto hai-scroll bg-[var(--surface)] pb-20 md:pb-8"
    >
      <div className="max-w-[920px] mx-auto px-4 md:px-8 py-5 space-y-5">
        <header>
          <h1 className="text-[24px] font-bold tracking-tight text-[var(--fg)] leading-tight">
            Settings
          </h1>
          <p className="text-[13.5px] text-[var(--fg2)] mt-0.5">
            Profile, privacy rules, notifications, devices, and appearance.
          </p>
        </header>

        {/* Profile summary card */}
        <section className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <Avatar
              name={profile.name}
              src={profile.avatarUrl}
              mediaId={profile.avatarMediaId}
              size="xl"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[17px] font-semibold text-[var(--fg)]">{profile.name}</h2>
                <span className="text-[13.5px] text-[var(--accent)] font-medium">
                  {profile.username}
                </span>
                <span className="text-[11.5px] font-medium uppercase tracking-wide text-[var(--fg2)] px-2 py-0.5 rounded-[6px] bg-[var(--fill)]">
                  {plan}
                </span>
              </div>
              {profile.bio && <p className="text-[13.5px] text-[var(--fg2)] mt-0.5">{profile.bio}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
            {isSignedIn ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignOut}
                className="px-3.5 py-2 rounded-[10px] border border-[var(--line)] text-[13.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] transition-colors cursor-pointer disabled:opacity-60"
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={onSignInGoogle}
                className="px-4 py-2 rounded-[10px] bg-[var(--accent)] text-white text-[13.5px] font-semibold hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
              >
                {authBusy ? 'Signing in…' : 'Sign in with Google'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenEditProfile}
              className="px-4 py-2 rounded-[10px] bg-[var(--fill)] text-[13.5px] font-medium text-[var(--fg)] hover:opacity-85 transition-opacity cursor-pointer"
            >
              Edit profile
            </button>
          </div>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-4 items-start">
          {/* Left Settings Navigation */}
          <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70 overflow-hidden">
            {[
              {
                id: 'appearance' as const,
                label: 'Appearance',
                desc: `${theme === 'dark' ? 'Dark' : 'Light'} · ${appearance.textSize.toUpperCase()}`,
                icon: theme === 'dark' ? Moon : Sun,
              },
              {
                id: 'account' as const,
                label: 'Account',
                desc: 'Email, passkeys, devices',
                icon: UserCheck,
              },
              {
                id: 'privacy' as const,
                label: 'Privacy and safety',
                desc:
                  blockedItems.length > 0
                    ? `Visibility, AI consent, ${blockedItems.length} blocked`
                    : 'Visibility, AI consent, blocked',
                icon: Shield,
              },
              {
                id: 'notifications' as const,
                label: 'Notifications',
                desc: notifications.paused ? 'Paused' : 'Chats, approvals, limit alerts',
                icon: Bell,
              },
            ].map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    active ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--fill)]/60'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon
                      className={`w-[18px] h-[18px] shrink-0 ${
                        active ? 'text-[var(--accent)]' : 'text-[var(--fg2)]'
                      }`}
                      strokeWidth={1.9}
                    />
                    <div className="min-w-0">
                      <p
                        className={`text-[14px] font-medium truncate ${
                          active ? 'text-[var(--accent)]' : 'text-[var(--fg)]'
                        }`}
                      >
                        {item.label}
                      </p>
                      <p className="text-[12px] text-[var(--fg2)] truncate">{item.desc}</p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[var(--fg3)] shrink-0" />
                </button>
              );
            })}
          </div>

          {/* Right Active Section Detail */}
          <div className="space-y-4">
            {section === 'appearance' && (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-5 space-y-4">
                <div>
                  <h3 className="text-[16px] font-semibold text-[var(--fg)]">Appearance</h3>
                  <p className="text-[13px] text-[var(--fg2)] mt-0.5">
                    Saved locally in this browser. Quiet greys carry the interface across light and
                    dark themes.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => onChangeTheme('light')}
                    aria-pressed={theme === 'light'}
                    className={`p-4 rounded-[12px] border text-left transition-colors cursor-pointer ${
                      theme === 'light'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                        : 'border-[var(--line)] hover:bg-[var(--fill)]/50'
                    }`}
                  >
                    <div className="w-full h-14 rounded-[8px] bg-[#ECEEF0] border border-[#E4E4E7] p-2 flex flex-col justify-between mb-3">
                      <div className="w-2/3 h-2.5 rounded bg-white" />
                      <div className="w-1/2 h-2.5 rounded bg-[#DDE8F8] self-end" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-semibold text-[var(--fg)]">Light</span>
                      <Sun className="w-4 h-4 text-[var(--fg2)]" />
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onChangeTheme('dark')}
                    aria-pressed={theme === 'dark'}
                    className={`p-4 rounded-[12px] border text-left transition-colors cursor-pointer ${
                      theme === 'dark'
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                        : 'border-[var(--line)] hover:bg-[var(--fill)]/50'
                    }`}
                  >
                    <div className="w-full h-14 rounded-[8px] bg-[#0D0E0F] border border-[#27282B] p-2 flex flex-col justify-between mb-3">
                      <div className="w-2/3 h-2.5 rounded bg-[#1D1E21]" />
                      <div className="w-1/2 h-2.5 rounded bg-[#1F3A5E] self-end" />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[14px] font-semibold text-[var(--fg)]">Dark</span>
                      <Moon className="w-4 h-4 text-[var(--fg2)]" />
                    </div>
                  </button>
                </div>

                {/* Text size, compact list, seen marks */}
                <div className="pt-3 border-t border-[var(--line)] divide-y divide-[var(--line)]/70">
                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-[var(--fg)]">Text size</p>
                      <p className="text-[12.5px] text-[var(--fg2)]">
                        Adjust reading scale for messages on this device.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5" role="group" aria-label="Text size">
                      {(
                        [
                          ['sm', 'Small'],
                          ['md', 'Default'],
                          ['lg', 'Large'],
                        ] as ReadonlyArray<[TextSizeOption, string]>
                      ).map(([sizeKey, label]) => (
                        <button
                          key={sizeKey}
                          type="button"
                          aria-pressed={appearance.textSize === sizeKey}
                          onClick={() => onChangeAppearance({ textSize: sizeKey })}
                          className={`h-8 px-2.5 rounded-[8px] text-[12.5px] font-medium border transition-colors cursor-pointer ${
                            appearance.textSize === sizeKey
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--line)] text-[var(--fg2)] hover:text-[var(--fg)]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-[var(--fg)]">Compact chat list</p>
                      <p className="text-[12.5px] text-[var(--fg2)]">
                        Show tighter row density in the sidebar list.
                      </p>
                    </div>
                    <ToggleSwitch
                      label="Compact chat list"
                      checked={appearance.compactList}
                      onChange={() =>
                        onChangeAppearance({ compactList: !appearance.compactList })
                      }
                    />
                  </div>

                  <div className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-[var(--fg)]">Show seen marks</p>
                      <p className="text-[12.5px] text-[var(--fg2)]">
                        Display delivery and read indicators in message bubbles.
                      </p>
                    </div>
                    <ToggleSwitch
                      label="Show seen marks"
                      checked={appearance.showSeenMarks}
                      onChange={() =>
                        onChangeAppearance({ showSeenMarks: !appearance.showSeenMarks })
                      }
                    />
                  </div>
                </div>

                {/* How your AIs appear preview */}
                <div className="pt-3 border-t border-[var(--line)]">
                  <p className="text-[11.5px] font-semibold text-[var(--fg2)] mb-2">
                    How your AIs appear
                  </p>
                  <div className="rounded-[12px] bg-[var(--chat)] p-3">
                    <div className="inline-flex items-center gap-1.5 text-[12.5px] mb-1">
                      <span className="font-semibold text-[var(--fg)]">{profile.name}</span>
                      <AiTag size="xs" />
                      <span className="text-[var(--fg2)]">Atlas</span>
                    </div>
                    <p className="text-[13.5px] text-[var(--fg)]">
                      Every message your AIs send is shown under your name with an AI tag.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {section === 'account' && (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70 overflow-hidden">
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">Email</p>
                    <p className="text-[12.5px] text-[var(--fg2)]">{profile.email}</p>
                  </div>
                  <Lock className="w-4 h-4 text-[var(--fg3)]" />
                </div>
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">Passkeys</p>
                    <p className="text-[12.5px] text-[var(--fg2)] tabular-nums">
                      {profile.passkeysCount} registered
                    </p>
                  </div>
                </div>
                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">
                      Two-step verification
                    </p>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Managed through your Google account sign-in protection.
                    </p>
                  </div>
                  <ToggleSwitch
                    label="Two-step verification"
                    checked={twoStep}
                    onChange={() => setTwoStep((v) => !v)}
                  />
                </div>

                {/* Devices */}
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <p className="text-[12px] font-semibold text-[var(--fg2)]">Devices</p>
                    {onSignOutEverywhere && !confirmSignOutEverywhere && (
                      <button
                        type="button"
                        disabled={signingOutEverywhere}
                        onClick={() => setConfirmSignOutEverywhere(true)}
                        className="text-[12.5px] font-medium text-[var(--danger)] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        Sign out everywhere
                      </button>
                    )}
                  </div>

                  {devices.length === 0 ? (
                    <p className="text-[13px] text-[var(--fg2)]">
                      No active devices recorded yet. This browser will appear shortly after sign-in.
                    </p>
                  ) : (
                    devices.map((d) => {
                      const isMobile = /iOS|Android/i.test(d.platform);
                      const Icon = isMobile ? Smartphone : Laptop;
                      const activityText = d.isCurrent
                        ? 'this session'
                        : formatDeviceLastActive(d.lastActiveAt);
                      return (
                        <div key={d.id} className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-[8px] bg-[var(--fill)] flex items-center justify-center text-[var(--fg2)] shrink-0">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-medium text-[var(--fg)] truncate">
                              {d.label}
                            </p>
                            <p className="text-[12px] text-[var(--fg2)] truncate">
                              {d.platform} · {activityText}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}

                  {confirmSignOutEverywhere && onSignOutEverywhere && (
                    <div className="rounded-[10px] border border-[var(--danger)]/30 bg-[var(--danger-soft)]/50 p-3 space-y-2.5">
                      <p className="text-[12.5px] text-[var(--fg)] leading-snug">
                        This signs out all devices, including this browser. You will sign in again with Google.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={signingOutEverywhere}
                          onClick={async () => {
                            await onSignOutEverywhere();
                            setConfirmSignOutEverywhere(false);
                          }}
                          className="h-8 px-3 rounded-[8px] bg-[var(--danger)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
                        >
                          {signingOutEverywhere ? 'Signing out…' : 'Sign out everywhere'}
                        </button>
                        <button
                          type="button"
                          disabled={signingOutEverywhere}
                          onClick={() => setConfirmSignOutEverywhere(false)}
                          className="h-8 px-3 rounded-[8px] bg-[var(--bg)] border border-[var(--line)] text-[12.5px] font-medium text-[var(--fg2)] hover:text-[var(--fg)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {signOutEverywhereStatus && (
                    <p className="text-[12.5px] text-[var(--fg2)]">{signOutEverywhereStatus}</p>
                  )}
                </div>
              </div>
            )}

            {section === 'privacy' && (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70">
                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <label
                      htmlFor="privacy-last-seen"
                      className="text-[14px] font-medium text-[var(--fg)] block"
                    >
                      Last seen
                    </label>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Contacts means people who share at least one chat with you.
                    </p>
                  </div>
                  <select
                    id="privacy-last-seen"
                    disabled={savingSection === 'privacy'}
                    value={privacy.lastSeen}
                    onChange={(e) =>
                      onUpdatePrivacy({
                        lastSeen: e.target.value as UserPrivacySettings['lastSeen'],
                      })
                    }
                    className="h-9 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] border border-[var(--line)] cursor-pointer"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="contacts">Contacts</option>
                    <option value="nobody">Nobody</option>
                  </select>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <label
                      htmlFor="privacy-add-groups"
                      className="text-[14px] font-medium text-[var(--fg)] block"
                    >
                      Who can add me to groups
                    </label>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Choose whether anyone or only chat contacts can add you.
                    </p>
                  </div>
                  <select
                    id="privacy-add-groups"
                    disabled={savingSection === 'privacy'}
                    value={privacy.addToGroups}
                    onChange={(e) =>
                      onUpdatePrivacy({
                        addToGroups: e.target.value as UserPrivacySettings['addToGroups'],
                      })
                    }
                    className="h-9 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] border border-[var(--line)] cursor-pointer"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="contacts">Contacts</option>
                  </select>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <label
                      htmlFor="privacy-message-me"
                      className="text-[14px] font-medium text-[var(--fg)] block"
                    >
                      Who can message me
                    </label>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      People find you by {profile.username} or an invite link.
                    </p>
                  </div>
                  <select
                    id="privacy-message-me"
                    disabled={savingSection === 'privacy'}
                    value={privacy.messageMe}
                    onChange={(e) =>
                      onUpdatePrivacy({
                        messageMe: e.target.value as UserPrivacySettings['messageMe'],
                      })
                    }
                    className="h-9 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] border border-[var(--line)] cursor-pointer"
                  >
                    <option value="everyone">Everyone</option>
                    <option value="contacts">Contacts</option>
                  </select>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <label
                      htmlFor="privacy-ais-join"
                      className="text-[14px] font-medium text-[var(--fg)] block"
                    >
                      AIs joining my chats
                    </label>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Auto-allow favourites applies in groups when you’ve favourited your DM with
                      the AI’s owner. Private chats always ask.
                    </p>
                  </div>
                  <select
                    id="privacy-ais-join"
                    disabled={savingSection === 'privacy'}
                    value={privacy.aisJoinMyChats}
                    onChange={(e) =>
                      onUpdatePrivacy({
                        aisJoinMyChats: e.target.value as UserPrivacySettings['aisJoinMyChats'],
                      })
                    }
                    className="h-9 px-2.5 rounded-[8px] bg-[var(--fill)] text-[13px] text-[var(--fg)] border border-[var(--line)] cursor-pointer"
                  >
                    <option value="ask">Ask every time</option>
                    <option value="auto_favourites">Auto-allow favourites</option>
                  </select>
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">Read receipts</p>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Let other members see when you have read their messages.
                    </p>
                  </div>
                  <ToggleSwitch
                    label="Read receipts"
                    disabled={savingSection === 'privacy'}
                    checked={privacy.readReceipts}
                    onChange={() => onUpdatePrivacy({ readReceipts: !privacy.readReceipts })}
                  />
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">
                      Let my AIs remember facts
                    </p>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Allow AIs you own to save chat-scoped memory facts when memory is turned on in a chat.
                    </p>
                  </div>
                  <ToggleSwitch
                    label="Let my AIs remember facts"
                    disabled={savingSection === 'privacy'}
                    checked={privacy.aisRememberFacts}
                    onChange={() =>
                      onUpdatePrivacy({ aisRememberFacts: !privacy.aisRememberFacts })
                    }
                  />
                </div>

                {/* Task 22: Settings > Privacy > Blocked */}
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Ban className="w-4 h-4 text-[var(--fg2)]" />
                      <p className="text-[14px] font-medium text-[var(--fg)]">Blocked</p>
                    </div>
                    <span className="text-[12px] text-[var(--fg2)] tabular-nums">
                      {blockedItems.length}
                    </span>
                  </div>
                  <p className="text-[12.5px] text-[var(--fg2)]">
                    Blocked people cannot wake your AIs, and their DMs stay hidden from you.
                    Blocked AIs lose consent across shared chats. Blocked groups cannot re-add you.
                  </p>
                  {blockedItems.length === 0 ? (
                    <p className="text-[13px] text-[var(--fg3)] py-1">
                      You have not blocked any people, AIs, or groups.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]/70 rounded-[10px] border border-[var(--line)] overflow-hidden">
                      {blockedItems.map((item) => (
                        <li
                          key={item.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-medium text-[var(--fg)] truncate">
                              {item.targetName}
                            </p>
                            <p className="text-[12px] text-[var(--fg2)] truncate">
                              {item.targetType === 'user'
                                ? item.targetUsername
                                  ? `@${item.targetUsername} · Person`
                                  : 'Person'
                                : item.targetType === 'ai'
                                  ? 'AI (blocked everywhere)'
                                  : 'Group chat'}
                            </p>
                          </div>
                          {onUnblock && (
                            <button
                              type="button"
                              disabled={unblockingId === item.targetId}
                              onClick={async () => {
                                setUnblockingId(item.targetId);
                                try {
                                  await onUnblock(item.targetId);
                                } finally {
                                  setUnblockingId(null);
                                }
                              }}
                              className="h-8 px-3 rounded-[8px] border border-[var(--line)] bg-[var(--bg)] text-[12.5px] font-medium text-[var(--fg)] hover:bg-[var(--fill)] disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              {unblockingId === item.targetId ? 'Unblocking…' : 'Unblock'}
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {section === 'notifications' && (
              <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70">
                <div className="px-4 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[14px] font-medium text-[var(--fg)]">
                      Pause all notifications
                    </p>
                    <p className="text-[12.5px] text-[var(--fg2)]">
                      Temporarily silence all HAI alerts across sessions.
                    </p>
                  </div>
                  <ToggleSwitch
                    label="Pause all notifications"
                    disabled={savingSection === 'notifications'}
                    checked={notifications.paused}
                    onChange={() => onUpdateNotifications({ paused: !notifications.paused })}
                  />
                </div>

                {(
                  [
                    [
                      'messages',
                      'Group messages',
                      'Notify me when new messages arrive in shared chats.',
                    ],
                    [
                      'privateChats',
                      'Direct messages',
                      'Notify me for 1:1 conversations.',
                    ],
                    [
                      'aiReplies',
                      'AI replies',
                      'Notify me when an AI posts in a thread I follow.',
                    ],
                    [
                      'aiOwnerAlerts',
                      'AI owner alerts',
                      'Alerts about AIs you own across groups.',
                    ],
                    [
                      'approvals',
                      'Approval requests',
                      'Alert me when someone mentions one of my AIs or requests consent.',
                    ],
                    [
                      'limitWarnings',
                      'Private daily limit alerts',
                      'Notify only me when an AI reaches 85% or 100% of its daily limit.',
                    ],
                    [
                      'keyErrors',
                      'Provider key errors',
                      'Alert only me if an AI key fails authentication.',
                    ],
                  ] as const
                ).map(([key, title, desc]) => (
                  <div key={key} className="px-4 py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-[var(--fg)]">{title}</p>
                      <p className="text-[12.5px] text-[var(--fg2)]">{desc}</p>
                    </div>
                    <ToggleSwitch
                      label={title}
                      disabled={savingSection === 'notifications'}
                      checked={notifications[key]}
                      onChange={() => onUpdateNotifications({ [key]: !notifications[key] })}
                    />
                  </div>
                ))}

                <div className="px-4 py-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[14px] font-medium text-[var(--fg)]">Quiet hours</p>
                      <p className="text-[12.5px] text-[var(--fg2)]">
                        Mute notifications during your daily quiet window.
                      </p>
                    </div>
                    <ToggleSwitch
                      label="Quiet hours"
                      disabled={savingSection === 'notifications'}
                      checked={notifications.quietHours.on}
                      onChange={() =>
                        onUpdateNotifications({
                          quietHours: {
                            ...notifications.quietHours,
                            on: !notifications.quietHours.on,
                          },
                        })
                      }
                    />
                  </div>

                  {notifications.quietHours.on && (
                    <div className="flex items-center gap-3 text-[13px]">
                      <label className="flex items-center gap-1.5 text-[var(--fg2)]">
                        <span>From</span>
                        <input
                          type="time"
                          disabled={savingSection === 'notifications'}
                          value={notifications.quietHours.start}
                          onChange={(e) =>
                            onUpdateNotifications({
                              quietHours: {
                                ...notifications.quietHours,
                                start: e.target.value,
                              },
                            })
                          }
                          className="h-8 px-2 rounded-[8px] bg-[var(--fill)] text-[var(--fg)] border border-[var(--line)]"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-[var(--fg2)]">
                        <span>to</span>
                        <input
                          type="time"
                          disabled={savingSection === 'notifications'}
                          value={notifications.quietHours.end}
                          onChange={(e) =>
                            onUpdateNotifications({
                              quietHours: {
                                ...notifications.quietHours,
                                end: e.target.value,
                              },
                            })
                          }
                          className="h-8 px-2 rounded-[8px] bg-[var(--fill)] text-[var(--fg)] border border-[var(--line)]"
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Settings > Data: Export my data & Delete account */}
            <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70 overflow-hidden">
              <div className="px-4 py-3 space-y-1">
                <p className="text-[13px] font-semibold text-[var(--fg)]">Data</p>
                <p className="text-[12.5px] text-[var(--fg2)] leading-relaxed">
                  {EXPORT_DATA_COPY}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (onOpenExportData) {
                    onOpenExportData();
                  } else {
                    setExportedNote(true);
                  }
                }}
                className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[var(--fill)]/60 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5 text-[14px] font-medium text-[var(--fg)]">
                  <Download className="w-4 h-4 text-[var(--fg2)]" />
                  <span>Export my data</span>
                </span>
                {exportedNote ? (
                  <span className="text-[12px] text-[var(--accent)] font-medium">
                    JSON ready
                  </span>
                ) : (
                  <ChevronRight className="w-4 h-4 text-[var(--fg3)]" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onOpenDeleteAccount?.()}
                className="w-full px-4 py-3 flex items-center justify-between text-left text-[14px] font-medium text-[var(--danger)] hover:bg-[var(--danger-soft)]/50 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Trash2 className="w-4 h-4" />
                  <span>Delete data and account</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--danger)]/70" />
              </button>
            </div>

            <p className="text-[12px] text-[var(--fg3)] text-center sm:text-left">HAI 1.4.2</p>
          </div>
        </div>
      </div>
    </main>
  );
};

