import { diceTexturePreviewStyle } from "./dice-texture-assets";
import { canonicalRoomHref } from "./theme-location";
import { ThemeStyles, ThemeOptions, ThemeCredits } from "./ThemeDesign";
import { ThemeCatalog } from "./theme-catalog";
import { useInitialGet, useMaintenanceReadKey } from "@devils-toys/shared/maintenance";
import {
  THEME_IDS,
  watchInstalledThemes,
  handleThemeEvent,
  refreshMaintenance,
  type InstalledTheme
} from "@devils-toys/shared";
import { DccAttackActions } from "./DccWeaponAttack";
import { useDialogEscape } from "./useDialogEscape";
import { ChristmasLights } from "./ChristmasLights";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode
} from "react";
import {
  Archive,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleUserRound,
  Copy,
  CornerDownRight,
  Dices,
  DoorOpen,
  Eye,
  EyeOff,
  FileText,
  LogOut,
  Map,
  Menu,
  MessageSquare,
  Music,
  ChevronRight,
  Plus,
  LifeBuoy,
  KeyRound,
  ScrollText,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Skull,
  RotateCcw,
  Table2,
  Trash2,
  UserPlus,
  UserRound,
  Library,
  UsersRound,
  Swords,
  X
} from "lucide-react";
import type {
  Account,
  CharacterEntry,
  CharacterSheetDefinition,
  ChatDicePair,
  ChatMessage,
  CoreAttackTarget,
  CoreHeroCreation,
  CoreRoulettePending,
  DicePresentation,
  ItemTrait,
  DiceRules,
  MapNotationEvent,
  PendingMatchingResult,
  PresenceMember,
  RoomSummary,
  RoomCalendar,
  RoomRuleSettings,
  SystemId,
  SystemOptionalRule,
  ThemeId
} from "@devils-toys/shared";
import { api, ApiError, isMaintenanceError, isRoomAccessError } from "./api";
import { CliKeysPage } from "./CliKeysPage";
import { playerPreviewUrl, previewSelection } from "./player-preview";
import { roomPath, roomSlugFromPath } from "./room-path";
import { OpeningQuote } from "./OpeningQuote";
import { tablesAppUrl, type TablesApp } from "./tables-app";
import { TablesAppDialog } from "./TablesAppDialog";
import { shouldSubmitChatOnEnter } from "./chat";
import { mercurialStep } from "@devils-toys/shared";
import { DccChatMercurial, type ChatCaster } from "./DccChatMercurial";
import { PushCheck } from "./PushCheck";
import { DccThiefLuck } from "./DccThiefLuck";
import { ManeuverResult } from "./AttackManeuver";
import { RollDetail } from "./RollDetail";
import { InlineMarkdown } from "./InlineMarkdown";
import type { AudioPlaybackState, RoomAudioState } from "@devils-toys/shared";
import { InviteScreen } from "./InviteScreen";
import { MeterCheckMessage } from "./MeterCheckMessage";
import { unlockMeterCheckAudio } from "./meter-check-audio";
import { characterImpactMessage } from "./room-management";
import { BooksConfiguration } from "./BooksConfiguration";
import { CharacterModal } from "./CharacterModal";
import { CrewRollDialog, type CrewApproach } from "./CrewProfile";
import { CharacterWizardToggle } from "./CharacterWizardToggle";
import { readEntries } from "./character-entries";
import { filterRuleReference, rulesPath } from "./rules";
import { roomConfigPath } from "./room-config";
import { helpPath } from "./help";
import { MediaModal, type RoomMediaState } from "./MediaModal";
import { LibraryModal } from "./LibraryModal";
import { RulesMarkdown, type WikiMentionTarget } from "./RulesMarkdown";
import type { ScenePing } from "./SceneViewer";
import { TableMediaViewer } from "./TableMediaViewer";
import { AudioDock, AudioModal } from "./AudioPlayer";
import { ManagementWorkspace } from "./ManagementWorkspace";
import { defaultGroupView, GroupPage, type GroupView } from "./GroupPage";
import { hasRuleFeature, movedRules, PARTY_VIEW, type GroupViewOption } from "@devils-toys/shared";

import { AppearanceModal } from "./AppearanceModal";
import { effectiveTheme, readPersonalThemeForRole, writePersonalTheme } from "./personal-theme";
import { NpcModal } from "./NpcModal";
import { SpawnedNpcModal } from "./SpawnedNpcModal";
import { TablesModal } from "./TablesModal";
import { PrivateRollCleanup } from "./PrivateRollCleanup";
import { DiceModal as SystemDiceModal } from "./DiceModal";
import type { SaveRollSetup } from "./save-roll";
import type { CoreSupportingRollSource } from "@devils-toys/shared";
import { CalendarModal } from "./CalendarModal";
import { EncounterPage, type EncounterCombatant, type EncounterRecord } from "./EncounterPage";
import { CombatTracker } from "./CombatTracker";
import { CombatQuickReference, combatQuickReferenceTitle } from "./CombatQuickReference";
import { CombatantSheet } from "./CombatantSheet";
import { useTabPicker } from "./TabPicker";
import { useHoverTip } from "./HoverTip";
import { mediaLabel, sortMediaByLabel } from "./media-label";
import { describeTraits } from "@devils-toys/shared";
import { rollBodyParts } from "./weapon-roll";
import { ThemePicker, DiceThemePicker } from "./ThemePicker";
import { useThemeCatalog } from "./theme-catalog";
import { DEFAULT_DICE_PREFERENCES, diceAppearance, type DicePreferences } from "@devils-toys/shared";
import { DiceOverlay } from "./DiceOverlay";
import { receiveDice } from "./dice-events";
import { KeptMatchingRollCard, SharedMatchingRollCard } from "./MatchingRollCard";
import { RoomRules } from "./PlayRules";
interface SystemStatus {
  advancement?: boolean;
  showAllDice?: boolean;
  defaultCharacterWizardOnEntry?: boolean;
  baseProfiles?: { id: string; label: string }[];
  defaultBase?: string;
  id: SystemId;
  name: string;
  shortName: string;
  glyph: string;
  tagline: string;
  defaultTheme: ThemeId;
  rollRulesQuery: string;
  dice: DiceRules;
  groupPage: boolean;
  /** What this system offers rather than imposes, for the switches in room settings. */
  optionalRules: SystemOptionalRule[];
  /** What this system's weapon words mean, for the tooltips that show them. */
  traits: ItemTrait[];
}

interface Status {
  initialized: boolean;
  systems: SystemStatus[];
  roomSystems: SystemStatus[];
  themes: ThemeId[];
  installedThemes: InstalledTheme[];
}

interface RoomDetail {
  freeRoll?: DiceRules["freeRoll"];
  hasSupplements: boolean;
  presence?: PresenceMember[];
  room: RoomSummary & { calendar: RoomCalendar };
  members: {
    accountId: number;
    username: string;
    displayName: string;
    activeCharacterId: number | null;
    role: "gm" | "player";
    isAdmin: boolean;
  }[];
}

interface ManagedInvitation {
  id: number;
  username: string;
  expiresAt: string;
  status: "pending" | "redeemed" | "revoked" | "expired";
}

const themeNames: Record<ThemeId, string> = {
  used: "Used Universe",
  grim: "Grim Adventure",
  shinji: "Get in the VTT Shinji",
  "production-type": "Production Type",
  "roanapur-1995": "Roanapur, 1995",
  "chinese-cigarettes": "Chinese Cigarettes",
  "classic-dungeons": "Classic Dungeons",
  "christmas-town": "Christmas Town",
  paper: "Paper",
  jacaranda: "Jacaranda"
};

function emptyRoomAudio(): RoomAudioState {
  return {
    tracks: [],
    playlists: [],
    playback: {
      trackId: null,
      playing: false,
      position: 0,
      repeat: "off",
      shuffle: false,
      playlistId: null,
      updatedAt: new Date(0).toISOString()
    }
  };
}

export function App() {
  const [status, setStatus] = useState<Status>();
  const [account, setAccount] = useState<Account>();
  const [loading, setLoading] = useState(true);
  const [previewError, setPreviewError] = useState<string>();
  useEffect(() => {
    if (!account || !status) return;
    return watchInstalledThemes((installedThemes) => {
      setStatus((current) =>
        current === status
          ? {
              ...current,
              installedThemes,
              themes: [...THEME_IDS, ...installedThemes.filter((t) => t.room).map((t) => t.id)]
            }
          : current
      );
    }, status.installedThemes);
  }, [account, status]);
  const [startupRetry, setStartupRetry] = useState(0);
  const [reconnecting, setReconnecting] = useState(false);

  /**
   * The status carries which game systems this server has, and installing one
   * changes that. Everything reading it — the room-creation systems, a room's
   * glyph, the rules a sheet is drawn from — is stale until this runs again.
   */
  async function refreshStatus() {
    setStatus(await api<Status>("/api/status"));
  }

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    let failures = 0;
    async function connect() {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const nextStatus = await api<Status>("/api/status", { signal: controller.signal });
        // A restarting proxy can answer with its HTML fallback and a 200.
        if (typeof nextStatus?.initialized !== "boolean") throw new Error("Server is not ready.");
        let nextAccount: Account | undefined;
        if (nextStatus.initialized) {
          try {
            nextAccount = (await api<{ account: Account }>("/api/me", { signal: controller.signal })).account;
            if (!nextAccount) throw new Error("Server is not ready.");
          } catch (error) {
            // Only an actual expired/missing session calls for signing in.
            if (!(error instanceof ApiError && error.status === 401 && !previewSelection())) throw error;
          }
        }
        if (stopped) return;
        setStatus(nextStatus);
        setAccount(nextAccount);
        setReconnecting(false);
        setLoading(false);
      } catch (error) {
        if (stopped) return;
        if (previewSelection() && error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setPreviewError(error.message);
          return;
        }
        setReconnecting(true);
        retry = setTimeout(connect, Math.min(1000 * 2 ** failures++, 10_000));
      } finally {
        clearTimeout(timeout);
      }
    }
    void connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      controller.abort();
    };
  }, [startupRetry]);

  if (previewError)
    return (
      <main className="loading-screen">
        <p>{previewError}</p>
        <a href="/">Return to GM view</a>
      </main>
    );
  if (loading || !status)
    return <LoadingScreen reconnecting={reconnecting} onRetry={() => setStartupRetry((value) => value + 1)} />;
  const inviteToken = window.location.pathname.match(/^\/invite\/([^/]+)$/)?.[1];
  if (inviteToken) return <InviteScreen token={decodeURIComponent(inviteToken)} onSuccess={setAccount} />;
  if (!status.initialized)
    return (
      <AuthScreen
        mode="setup"
        onSuccess={(next) => {
          setAccount(next);
          setStatus({ ...status, initialized: true });
        }}
      />
    );
  if (!account) return <AuthScreen mode="login" onSuccess={setAccount} />;
  if (window.location.pathname === "/account/cli-keys") return <CliKeysPage account={account} />;
  return (
    <ThemeCatalog.Provider value={status.installedThemes ?? []}>
      <Workspace
        account={account}
        status={status}
        onSystemsChanged={refreshStatus}
        onLogout={async () => {
          await api("/api/logout", { method: "POST" });
          setAccount(undefined);
        }}
      />
    </ThemeCatalog.Provider>
  );
}

function LoadingScreen({ reconnecting, onRetry }: { reconnecting: boolean; onRetry: () => void }) {
  return (
    <main className="loading-screen">
      <div className="sigil">
        <span>DT</span>
      </div>
      <p>Setting the table</p>
      {reconnecting && <p role="status">Waiting for the server. Retrying automatically…</p>}
      <button className="secondary-button" onClick={onRetry}>
        Retry now
      </button>
    </main>
  );
}

function AuthScreen({ mode, onSuccess }: { mode: "setup" | "login"; onSuccess: (account: Account) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<{ account: Account }>(mode === "setup" ? "/api/setup" : "/api/login", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
      });
      onSuccess(result.account);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen sign-in-screen">
      <section className="auth-quote" aria-label="Opening quote">
        <div className="lobby-copy">
          <OpeningQuote />
        </div>
      </section>
      <section className="auth-panel">
        <h1>
          The Devil’s
          <br />
          Toys
        </h1>
        <form onSubmit={submit}>
          <label>
            Username
            <input name="username" autoComplete="username" minLength={2} maxLength={32} required autoFocus />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete={mode === "setup" ? "new-password" : "current-password"}
              minLength={mode === "setup" ? 14 : 1}
              required
            />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary-button" disabled={busy}>
            {busy ? "One moment…" : mode === "setup" ? "Create the first GM" : "Enter the table"}
          </button>
        </form>
        <p className="auth-note">
          {mode === "setup"
            ? "This one-time setup creates the server’s initial GM and admin."
            : "Accounts are managed by this server’s GM."}
        </p>
      </section>
    </main>
  );
}

function Workspace({
  account,
  status,
  onSystemsChanged,
  onLogout
}: {
  account: Account;
  status: Status;
  onSystemsChanged: () => Promise<void>;
  onLogout: () => void;
}) {
  const [rooms, setRooms] = useState<RoomSummary[]>();
  const [roomsError, setRoomsError] = useState("");
  const readKey = useMaintenanceReadKey();
  const preview = previewSelection();
  const slug = roomSlugFromPath(window.location.pathname);
  const legacyId = window.location.pathname === "/" ? new URLSearchParams(window.location.search).get("room") : null;
  const [showCreate, setShowCreate] = useState(false);
  const [showPlayer, setShowPlayer] = useState(false);
  const [document, setDocument] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [autoClosingRail, setAutoClosingRail] = useState(false);
  const railTimer = useRef<number | undefined>(undefined);
  const [tablesApp, setTablesApp] = useState<TablesApp>();
  const [tablesPrompt, setTablesPrompt] = useState(false);
  const [checkingTables, setCheckingTables] = useState(false);
  const managementOpen = window.location.pathname === "/management";
  const [roomThemePreview, setRoomThemePreview] = useState<ThemeId>();
  // Bumped when a player picks their own theme, to re-read what is stored.
  const [themeChoiceRevision, setThemeChoiceRevision] = useState(0);

  const roomListGeneration = useRef(0);
  async function loadRooms() {
    const generation = ++roomListGeneration.current;
    try {
      const next = preview
        ? [(await api<RoomDetail>(`/api/rooms/${preview.roomId}`)).room]
        : (await api<{ rooms: RoomSummary[] }>("/api/rooms")).rooms;
      if (generation !== roomListGeneration.current) return;
      const legacyRoom = legacyId && next.find((room) => room.id === Number(legacyId));
      const canonical = preview ? playerPreviewUrl(next[0], preview.player) : legacyRoom && roomPath(legacyRoom);
      if (canonical) {
        const href = canonicalRoomHref(canonical);
        if (href !== window.location.pathname + window.location.search + window.location.hash)
          window.history.replaceState(null, "", href);
      }
      setRooms(next);
      setRoomsError("");
    } catch (cause) {
      if (generation === roomListGeneration.current && !isMaintenanceError(cause))
        setRoomsError((cause as Error).message);
    }
  }
  useEffect(() => {
    if (readKey !== null) void loadRooms();
  }, [readKey]);

  // Only the accounts that see the link need to know whether the editor is up.
  const loadTablesApp = useCallback(async () => {
    if (account.role === "player") return;
    setCheckingTables(true);
    try {
      const next = await api<TablesApp>("/api/tables-app");
      setTablesApp(next);
      return next;
    } catch {
      setTablesApp(undefined);
    } finally {
      setCheckingTables(false);
    }
  }, [account.role]);

  useEffect(() => {
    loadTablesApp();
  }, [loadTablesApp]);

  const active = rooms?.find((room) => room.slug === slug);
  useEffect(() => {
    window.document.title = active ? `${active.name} · The Devil's Toys` : "The Devil's Toys";
  }, [active?.name]);
  const canManage = account.role !== "player";
  const tablesUrl = tablesAppUrl(tablesApp, window.location, import.meta.env.DEV ? 10667 : undefined);
  const browserStorage = typeof localStorage === "undefined" ? undefined : localStorage;
  // Read on render rather than in an effect so opening a room never shows one
  // theme before settling on another.
  const personalTheme = useMemo(
    () => readPersonalThemeForRole(active?.role, browserStorage, active?.id, status.themes),
    [active?.id, active?.role, themeChoiceRevision, status.themes]
  );
  const displayedTheme = roomThemePreview ?? effectiveTheme(active?.theme, personalTheme);
  const activeRoomId = active?.id;
  useEffect(() => {
    setAutoClosingRail(false);
    setRailCollapsed(false);
    setMenuOpen(activeRoomId !== undefined);
    if (activeRoomId === undefined) return;
    railTimer.current = window.setTimeout(() => {
      railTimer.current = undefined;
      setAutoClosingRail(true);
      setRailCollapsed(true);
      setMenuOpen(false);
    }, 5000);
    return () => window.clearTimeout(railTimer.current);
  }, [activeRoomId]);

  function moveRail(collapsed: boolean) {
    window.clearTimeout(railTimer.current);
    setAutoClosingRail(false);
    setRailCollapsed(collapsed);
    setMenuOpen(!collapsed);
  }
  return (
    <main
      data-ui="application"
      data-theme-protected={managementOpen ? "" : undefined}
      className={`workspace theme-${managementOpen ? "used" : displayedTheme}${railCollapsed ? " rail-collapsed" : ""}${autoClosingRail ? " rail-auto-closing" : ""}`}
    >
      <ThemeStyles active={managementOpen ? "used" : displayedTheme} />
      {displayedTheme === "christmas-town" && <ChristmasLights />}
      <aside className={`rail ${menuOpen ? "rail-open" : ""}`}>
        <a className="brand" href="/" aria-label="The Devil's Toys home">
          <span className="brand-mark">DT</span>
          <span>
            The Devil’s
            <br />
            Toys
          </span>
        </a>
        <nav className="room-list" aria-label="Rooms">
          <p className="nav-label">Your tables</p>
          {rooms
            ?.filter((room) => !room.archived)
            .map((room) => (
              <a
                key={room.id}
                href={preview ? playerPreviewUrl(room, preview.player) : roomPath(room)}
                className={`room-link theme-${room.theme}${active?.id === room.id ? " room-active" : ""}`}
                aria-current={active?.id === room.id ? "page" : undefined}
                aria-label={`${room.name}, ${room.role === "gm" ? "Game master" : room.system}`}
                title={room.name}
              >
                <span className="system-glyph">
                  {status.roomSystems.find((system) => system.id === room.system)?.glyph ?? "?"}
                </span>
                <span>
                  {room.name}
                  <small>{room.role === "gm" ? "Game master" : room.system}</small>
                </span>
                {room.theme === "christmas-town" && <ChristmasLights compact />}
              </a>
            ))}
          {account.role !== "player" && (
            <button className="new-room" onClick={() => setShowCreate(true)} title="New room">
              <Plus size={16} /> <span>New room</span>
            </button>
          )}
          {canManage && (
            <>
              <p className="nav-label management-nav-label">Manage</p>
              {/*
                Named for what is behind it. An admin also installs game systems
                here, and "Players & characters" hid that — nobody goes looking
                for a game system under the people.
              */}
              <a
                className={`management-nav-button ${managementOpen ? "room-active" : ""}`}
                href="/management"
                title={account.isAdmin ? "Accounts, characters, and game systems" : "Players and characters"}
              >
                <UsersRound size={18} />
                <span>
                  {account.isAdmin ? "Management" : "Players & characters"}
                  {/* The rail truncates, so this stays as short as its neighbours. */}
                  <small>{account.isAdmin ? "Setup & systems" : "Company setup"}</small>
                </span>
              </a>
              {/*
                Room Config is a page of this same application at an address of
                its own, so it opens in a new tab beside the game rather than
                replacing it — and carries the open room, since configuring the
                room you are sitting in is the ordinary case.
              */}
              <a
                className="management-nav-button"
                href={roomConfigPath(active?.role === "gm" ? active.id : undefined)}
                target="_blank"
                rel="noreferrer"
                title="Room Config, the GM control panel"
              >
                <SlidersHorizontal size={18} />
                <span>
                  Room Config
                  <small>{active?.role === "gm" ? active.name : "Choose a room"}</small>
                </span>
              </a>
              {tablesUrl &&
                // The editor is its own application on its own port, so a link
                // leaves the game rather than opening a screen inside it. When
                // that process is not running the link would simply fail, so it
                // becomes a button that says how to start it instead.
                (tablesApp?.running ? (
                  <a
                    className="management-nav-button"
                    href={tablesUrl}
                    target="_blank"
                    rel="noreferrer"
                    title="The Devil's Tables, the random-table editor"
                  >
                    <Library size={18} />
                    <span>
                      The Devil’s Tables
                      <small>Build random tables</small>
                    </span>
                  </a>
                ) : (
                  <button
                    className="management-nav-button tables-nav-stopped"
                    title="The Devil's Tables is not running"
                    onClick={() => {
                      setTablesPrompt(true);
                      if (window.matchMedia("(max-width: 760px)").matches) moveRail(true);
                    }}
                  >
                    <Library size={18} />
                    <span>
                      The Devil’s Tables
                      <small>Not running</small>
                    </span>
                  </button>
                ))}
            </>
          )}
        </nav>
        {displayedTheme === "jacaranda" && <div className="jacaranda-vine" aria-hidden="true" />}
        {displayedTheme === "paper" && <div className="paper-imprint" aria-hidden="true" />}
        <div className="rail-footer">
          {/*
            The written guides, at an address of their own so they open beside
            the game rather than over it. Which one opens is read from the
            account's role, and any of them can be switched to from the page.
          */}
          <a href={helpPath()} target="_blank" rel="noreferrer" title="Help and guides">
            <LifeBuoy size={16} /> <span>Help</span>
          </a>
          <button onClick={() => setDocument("credits")} title="Credits">
            <Sparkles size={16} /> <span>Credits</span>
          </button>
          <a
            href="https://github.com/tpskowski/the-devils-toys/issues"
            target="_blank"
            rel="noopener noreferrer"
            title="Issues and planned work"
          >
            <ScrollText size={16} /> <span>Issues</span>
          </a>
          <button onClick={() => setDocument("changelog")} title="Changelog">
            <FileText size={16} /> <span>Changelog</span>
          </button>
          {!previewSelection() && (
            <a href="/account/cli-keys" target="_blank" rel="noreferrer" title="Manage CLI keys">
              <KeyRound size={16} /> <span>CLI keys</span>
            </a>
          )}
          <button onClick={onLogout} title="Sign out">
            <LogOut size={16} /> <span>Sign out</span>
          </button>
          <div className="account-chip">
            <CircleUserRound size={18} />
            <span>
              {account.username}
              <small>
                {account.role === "admin" ? "Server admin" : account.role === "gm" ? "Game master" : "Player"}
              </small>
            </span>
            <button
              className="rail-collapse"
              type="button"
              onClick={() => moveRail(true)}
              aria-label="Collapse left navigation"
              title="Collapse navigation"
            >
              <ChevronLeft />
            </button>
          </div>
        </div>
      </aside>
      {railCollapsed && (
        <button
          className="rail-expand"
          type="button"
          onClick={() => moveRail(false)}
          aria-label="Expand left navigation"
          title="Expand navigation"
        >
          <ChevronRight />
        </button>
      )}
      <button className="mobile-menu" onClick={() => moveRail(menuOpen)} aria-label="Toggle rooms">
        <Menu />
      </button>
      {roomsError && !(managementOpen && canManage) && (
        <section className={rooms ? "room-refresh-error" : "table-loading"} role="alert">
          <span>Couldn’t refresh your tables. {roomsError}</span>
          <button className="secondary-button" onClick={() => void loadRooms()}>
            Retry
          </button>
        </section>
      )}
      {managementOpen && canManage ? (
        <ManagementWorkspace onSystemsChanged={onSystemsChanged} onRoomsChanged={loadRooms} />
      ) : !rooms ? (
        !roomsError && <div className="table-loading">Loading tables…</div>
      ) : active ? (
        <TableRoom
          displayedTheme={displayedTheme}
          key={`${account.id}:${active.id}:${active.role}`}
          room={active}
          systemDefinition={status.roomSystems.find((system) => system.id === active.system)!}
          isAdmin={account.isAdmin}
          accountId={account.id}
          hasGroupPage={status.roomSystems.find((system) => system.id === active.system)?.groupPage ?? false}
          onRoomChange={loadRooms}
          onAccessChange={() => {
            setShowPlayer(false);
            setRoomThemePreview(undefined);
            setRooms(undefined);
            void loadRooms();
          }}
          onRoomThemePreview={setRoomThemePreview}
          onCreatePlayer={() => setShowPlayer(true)}
          personalTheme={personalTheme}
          onPersonalTheme={(theme) => {
            writePersonalTheme(browserStorage, active.id, theme);
            setThemeChoiceRevision((current) => current + 1);
          }}
        />
      ) : slug !== undefined || legacyId !== null ? (
        <section className="table-loading">
          <p>This room is unavailable.</p>
          <a href="/">Return to your tables</a>
        </section>
      ) : (
        <Lobby
          rooms={rooms}
          systems={status.roomSystems}
          canCreate={account.role !== "player"}
          onCreate={() => setShowCreate(true)}
        />
      )}
      {menuOpen && <button className="rail-scrim" onClick={() => moveRail(true)} aria-label="Close menu" />}
      {showCreate && account.role !== "player" && (
        <CreateRoom
          status={status}
          onClose={() => setShowCreate(false)}
          onCreated={(room) => window.location.assign(roomPath(room))}
        />
      )}
      {showPlayer && active?.role === "gm" && <CreatePlayer roomId={active.id} onClose={() => setShowPlayer(false)} />}
      {document && <DocumentModal name={document} onClose={() => setDocument(undefined)} />}
      {tablesPrompt && (
        <TablesAppDialog
          command={tablesApp?.command || "npm run dev:tables"}
          url={tablesUrl}
          checking={checkingTables}
          onRecheck={async () => {
            // Stay open while it is still down, so the command remains readable.
            if ((await loadTablesApp())?.running) setTablesPrompt(false);
          }}
          onClose={() => setTablesPrompt(false)}
        />
      )}
    </main>
  );
}

function Lobby({
  rooms,
  systems,
  canCreate,
  onCreate
}: {
  rooms: RoomSummary[];
  systems: SystemStatus[];
  canCreate: boolean;
  onCreate: () => void;
}) {
  const joined = rooms.filter((room) => !room.archived);
  const archived = rooms.filter((room) => room.archived);
  return (
    <section className="lobby">
      <div className="lobby-copy">
        <OpeningQuote />
        <section className="lobby-rooms" aria-label="Your tables">
          <p className="nav-label">Your tables</p>
          {joined.length > 0 ? (
            <div className="lobby-room-list">
              {joined.map((room) => (
                <a
                  className={`lobby-room room-link theme-${room.theme}`}
                  key={room.id}
                  href={roomPath(room)}
                  aria-label={`Open ${room.name}, ${room.role === "gm" ? "Game master" : "Player"}`}
                >
                  <span className="system-glyph">
                    {systems.find((system) => system.id === room.system)?.glyph ?? "?"}
                  </span>
                  <span className="lobby-room-name">
                    {room.name}
                    <small>
                      {room.role === "gm" ? "Game master" : "Player"} · {room.system}
                    </small>
                  </span>
                  <DoorOpen size={17} />
                  {room.theme === "christmas-town" && <ChristmasLights compact />}
                </a>
              ))}
            </div>
          ) : (
            <p className="empty-note">
              {canCreate
                ? "You are not in any rooms yet. Create one to start a table."
                : "You are not in any rooms yet. Your GM can add you to a table."}
            </p>
          )}
        </section>
        {canCreate && (
          <button className="primary-button" onClick={onCreate}>
            <Plus size={18} /> Create a room
          </button>
        )}
      </div>
      {archived.length > 0 && (
        <div className="archived-list">
          <p className="nav-label">Archived</p>
          {archived.map((room) => (
            <a key={room.id} href={roomPath(room)}>
              {room.name}
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

type ChatUpdate = (current: ChatMessage[]) => ChatMessage[];

function TableRoom({
  displayedTheme,
  room,
  systemDefinition,
  isAdmin,
  accountId,
  hasGroupPage,
  onRoomChange,
  onAccessChange,
  onRoomThemePreview,
  onCreatePlayer,
  personalTheme,
  onPersonalTheme
}: {
  room: RoomSummary;
  displayedTheme: ThemeId;
  systemDefinition: SystemStatus;
  isAdmin: boolean;
  accountId: number;
  hasGroupPage: boolean;
  onRoomChange: () => void;
  onAccessChange: () => void;
  onRoomThemePreview: (theme: ThemeId | undefined) => void;
  onCreatePlayer: () => void;
  personalTheme: ThemeId | undefined;
  onPersonalTheme: (theme: ThemeId | undefined) => void;
}) {
  const [detail, setDetail] = useState<RoomDetail>();
  const latestCalendar = useRef<RoomCalendar | undefined>(undefined);
  const [confirmAdmin, setConfirmAdmin] = useState(false);
  const [changingAccess, setChangingAccess] = useState(false);
  const [accessError, setAccessError] = useState("");

  async function changeAdminAccess(enabled: boolean) {
    setChangingAccess(true);
    setAccessError("");
    try {
      await api(`/api/rooms/${room.id}/admin-access`, {
        method: "PUT",
        body: JSON.stringify(enabled ? { enabled, confirmed: true } : { enabled })
      });
      onAccessChange();
    } catch (cause) {
      setAccessError((cause as Error).message);
      setChangingAccess(false);
    }
  }
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const clearedPrivateThrough = useRef(0);
  const historyRequest = useRef(0);
  const pendingHistory = useRef(new globalThis.Map<number, ChatUpdate[]>());
  const [roomReadError, setRoomReadError] = useState("");
  const liveMeterChecks = useRef(new Set<number>());
  const playedMeterChecks = useRef(new Set<number>());
  useEffect(() => {
    window.addEventListener("pointerdown", unlockMeterCheckAudio);
    window.addEventListener("keydown", unlockMeterCheckAudio);
    return () => {
      window.removeEventListener("pointerdown", unlockMeterCheckAudio);
      window.removeEventListener("keydown", unlockMeterCheckAudio);
    };
  }, []);
  useEffect(() => {
    liveMeterChecks.current.clear();
    playedMeterChecks.current.clear();
  }, [room.id]);
  const [presence, setPresence] = useState<PresenceMember[]>([]);
  const [panel, setPanel] = useState<"scene" | "chat" | "combat">("chat");
  const [diceRoomId, setDiceRoomId] = useState<number>();
  const [heldDice, setHeldDice] = useState<DicePresentation>();
  const diceOpen = diceRoomId === room.id;
  const [chatRollHost, setChatRollHost] = useState<HTMLDivElement | null>(null);
  const [localRollToken, setLocalRollToken] = useState<string>();
  const localRollTokenRef = useRef(localRollToken);
  localRollTokenRef.current = localRollToken;
  const [closedResults, setClosedResults] = useState<string[]>([]);
  const [rollRevision, setRollRevision] = useState(0);
  const [pendingResults, setPendingResults] = useState<{ roomId: number; rolls: PendingMatchingResult[] }>();
  const currentRoomId = useRef(room.id);
  currentRoomId.current = room.id;
  const [diceInitialSave, setDiceInitialSave] = useState<SaveRollSetup>();
  const [diceInitialTarget, setDiceInitialTarget] = useState<CoreAttackTarget>();
  const [diceSupporting, setDiceSupporting] = useState<CoreSupportingRollSource>();
  const { dice: diceThemes } = useThemeCatalog();
  const installedThemes = useContext(ThemeCatalog);
  const [dicePreferences, setDicePreferences] = useState<DicePreferences>();
  useEffect(() => {
    let stopped = false;
    if (previewSelection()) return;
    const refresh = () =>
      api<{ preferences: DicePreferences }>("/api/me/dice")
        .then(({ preferences }) => {
          if (!stopped) setDicePreferences(preferences);
        })
        .catch(() => {
          if (!stopped) setDicePreferences(undefined);
        });
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      stopped = true;
      window.removeEventListener("focus", refresh);
    };
  }, [accountId, installedThemes]);
  const [rollError, setRollError] = useState<{ room: number; text: string }>();
  const [activeCrew, setActiveCrew] = useState<{ roomId: number; id: number; target: number }>();
  const [chatCrewId, setChatCrewId] = useState<number>();
  useEffect(() => setChatCrewId(undefined), [room.id, activeCrew?.id]);
  const [charactersOpen, setCharactersOpen] = useState(false);
  const [characterToOpen, setCharacterToOpen] = useState<number>();
  const [charactersRevision, setCharactersRevision] = useState(0);
  const [rouletteRescues, setRouletteRescues] = useState<{ roomId: number; pending: CoreRoulettePending[] }>();
  const [invitationRoom, setInvitationRoom] = useState<number>();
  const [invitationDismissed, setInvitationDismissed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [media, setMedia] = useState<RoomMediaState>({ map: null, scene: null, references: [] });
  const [mediaOpen, setMediaOpen] = useState(false);
  const [wikiPageToOpen, setWikiPageToOpen] = useState<string>();
  const [wikiAssetToOpen, setWikiAssetToOpen] = useState<number>();
  // Wiki changes are deliberately coarse-grained. Open readers refetch while
  // an editor keeps its local draft until its normal revision-aware save.
  const [wikiRevision, setWikiRevision] = useState(0);
  const [pings, setPings] = useState<ScenePing[]>([]);
  const [audio, setAudio] = useState<RoomAudioState>(emptyRoomAudio);
  const [audioOpen, setAudioOpen] = useState(false);
  const [npcOpen, setNpcOpen] = useState(false);
  const [spawnedOpen, setSpawnedOpen] = useState(false);
  const [npcRevision, setNpcRevision] = useState(0);
  const [tablesOpen, setTablesOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [groupRevision, setGroupRevision] = useState(0);
  const [encounters, setEncounters] = useState<EncounterRecord[]>([]);
  const [encounterRevision, setEncounterRevision] = useState(0);
  const [selectedEncounterId, setSelectedEncounterId] = useState<number>();
  const [inspecting, setInspecting] = useState<EncounterCombatant>();
  const [combatReferenceOpen, setCombatReferenceOpen] = useState(false);
  const [sheetDefinitions, setSheetDefinitions] = useState<{
    character?: CharacterSheetDefinition;
    hireling?: CharacterSheetDefinition;
    coreHero?: boolean;
  }>({});
  const [activeFeats, setActiveFeats] = useState<{
    roomId: number;
    characterId: number;
    name: string;
    entries: CharacterEntry[];
  }>();
  const [mapNotationSyncRevision, setMapNotationSyncRevision] = useState(0);
  const [mapNotationChange, setMapNotationChange] = useState<MapNotationEvent>();
  const [groupView, setGroupView] = useState<GroupView>(defaultGroupView);
  // Reported by the group page once its definition has loaded; until then the
  // only tab anyone can be on is the party.
  const [groupViews, setGroupViews] = useState<GroupViewOption[]>([PARTY_VIEW]);
  const [requestedTableTab, setRequestedTableTab] = useState<{ tab: "rules" | "group"; revision: number }>();
  /** The tracker sits above chat; collapsing it leaves only its header. */
  const [trackerOpen, setTrackerOpen] = useState(true);

  const [connection, setConnection] = useState<"loading" | "success" | "warning">("loading");
  const socketRef = useRef<WebSocket | null>(null);
  const readKey = useMaintenanceReadKey();
  const paused = readKey === null;
  const lastReadKey = useRef(readKey);
  const preview = previewSelection();
  const previewing = Boolean(preview);
  const matchingEnabled = Boolean(systemDefinition.dice.matchingPool);
  useEffect(() => {
    if (previewing || systemDefinition.id !== "outgunned") return;
    let active = true;
    void api<{ pending: CoreRoulettePending[] }>(`/api/rooms/${room.id}/roulette`)
      .then(({ pending }) => {
        if (active) setRouletteRescues({ roomId: room.id, pending });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [room.id, previewing, systemDefinition.id, charactersRevision]);
  function refreshPendingRolls() {
    setRollRevision((current) => current + 1);
  }
  useEffect(() => {
    if (previewing || !matchingEnabled) return;
    let cancelled = false;
    const localToken = localRollTokenRef.current;
    void api<{ rolls: PendingMatchingResult[] }>(`/api/rooms/${room.id}/rolls/pending`)
      .then(({ rolls }) => {
        if (cancelled || currentRoomId.current !== room.id) return;
        setPendingResults({ roomId: room.id, rolls });
        if (localToken && !rolls.some(({ token }) => token === localToken)) {
          setClosedResults((current) => (current.includes(localToken) ? current : [...current.slice(-31), localToken]));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [room.id, previewing, matchingEnabled, rollRevision]);
  const sharedRolls =
    pendingResults?.roomId === room.id && !previewing
      ? pendingResults.rolls.filter(({ token }) => token !== localRollToken && !closedResults.includes(token))
      : [];
  const playerView = room.role === "player" && !preview;
  const crewRoom = room.system === "boy-problems" && !preview;
  const [chatRoster, setChatRoster] = useState<{ room: number; casters: ChatCaster[] }>();
  const dccChat = !!systemDefinition.advancement;
  const [advancement, setAdvancement] = useState<import("@devils-toys/shared").DccAdvancement>();
  const rosterRevision = playerView || crewRoom || dccChat ? charactersRevision : 0;
  const [previewPlayer, setPreviewPlayer] = useState(preview?.player ?? "generic");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewFailure, setPreviewFailure] = useState<string>();
  // Requests cannot be cancelled; a room switch or disabling music makes every
  // earlier result irrelevant and prevents it from restoring a cleared player.
  const audioLoadGeneration = useRef(0);
  // The dock owns the audio element; the playlist needs its live position so its
  // commands do not seek the room back to the last command's position.
  const audioPosition = useRef(0);

  // A roll response or history read can arrive after the clear notification.
  function retainedMessage(message: ChatMessage) {
    return !message.private || message.id > clearedPrivateThrough.current;
  }
  function clearPrivateMessages(throughId: number) {
    clearedPrivateThrough.current = Math.max(clearedPrivateThrough.current, throughId);
    setMessages((current) => current.filter(retainedMessage));
  }

  // An HTTP snapshot may predate any live change received while it was in
  // flight. Apply the same pure updates in order to both views of the chat.
  function updateChat(update: ChatUpdate) {
    for (const changes of pendingHistory.current.values()) changes.push(update);
    setMessages(update);
  }

  /** A roll arrives both in its response and over the socket; take it once. */
  function noteMessage(message: ChatMessage) {
    if (message.roomId !== room.id || !retainedMessage(message)) return;
    if (message.meterCheck) liveMeterChecks.current.add(message.id);
    updateChat((current) => {
      if (current.some((entry) => entry.id === message.id && Boolean(entry.private) === Boolean(message.private)))
        return [...current];
      const burn = message.dccSkill;
      if (burn?.sourceId) {
        return [
          ...current.map((entry) =>
            !entry.private && entry.id === burn.sourceId && entry.dccSkill
              ? { ...entry, dccSkill: { ...entry.dccSkill, spent: burn.spent, revisedTotal: burn.total } }
              : entry
          ),
          message
        ];
      }
      const followUp = message.dccAttack?.followUp;
      const updated = followUp
        ? current.map((entry) => {
            if (entry.private || entry.id !== followUp.attackId || !entry.dccAttack) return entry;
            if (followUp.action === "miss" || followUp.criticalMiss)
              return { ...entry, dccAttack: { ...entry.dccAttack, outcome: "Miss" as const, actions: {} } };
            const actions = { ...entry.dccAttack.actions };
            delete actions[followUp.action];
            if (
              message.dccAttack?.damageFor === followUp.attackId ||
              followUp.action === "damage" ||
              followUp.action === "backstab"
            ) {
              delete actions.damage;
              delete actions.backstab;
            }
            return { ...entry, dccAttack: { ...entry.dccAttack, actions } };
          })
        : current;
      return [...updated, message];
    });
  }

  function trackSheetRoll(pending: Promise<{ message: ChatMessage }>) {
    setRollError(undefined);
    void pending
      .then(({ message }) => {
        if (currentRoomId.current === message.roomId) noteMessage(message);
      })
      .catch((cause: Error) => {
        if (currentRoomId.current === room.id) setRollError({ room: room.id, text: cause.message });
      });
  }

  function rollCrewDie(crewCharacterId: number, crewApproach: CrewApproach) {
    setChatCrewId(undefined);
    setPanel("chat");
    trackSheetRoll(
      api<{ message: ChatMessage }>(`/api/rooms/${room.id}/rolls`, {
        method: "POST",
        body: JSON.stringify({ expression: "1d6", crewCharacterId, crewApproach })
      })
    );
  }

  function openDice(initialSave?: SaveRollSetup, supporting?: CoreSupportingRollSource, target?: CoreAttackTarget) {
    if (diceOpen || sharedRolls.some((roll) => roll.accountId === accountId)) {
      setPanel("chat");
      chatRollHost?.querySelector(".chat-roll-follow-up")?.scrollIntoView({ block: "nearest" });
      return;
    }
    setDiceInitialSave(initialSave);
    setDiceInitialTarget(target);
    setDiceSupporting(supporting);
    setDiceRoomId(room.id);
  }

  function closeDice() {
    setDiceRoomId(undefined);
    setLocalRollToken(undefined);
    setHeldDice(undefined);
    setDiceInitialSave(undefined);
    setDiceInitialTarget(undefined);
    setDiceSupporting(undefined);
    refreshPendingRolls();
  }

  /** Wiki pages own page navigation; room-level targets reopen the surface the
   * table already uses. NPCs and items remain label-only in the wiki because
   * there is no player-safe detail payload for either one. */
  function openWikiMention(mention: WikiMentionTarget) {
    if (mention.kind === "page") {
      setWikiAssetToOpen(undefined);
      setWikiPageToOpen(mention.target);
      setMediaOpen(true);
      return;
    }
    if (mention.kind === "asset") {
      const mediaId = Number(mention.target);
      if (Number.isSafeInteger(mediaId) && mediaId > 0) {
        setWikiPageToOpen(undefined);
        setWikiAssetToOpen(mediaId);
        setMediaOpen(true);
      }
      return;
    }
    if (mention.kind === "pc") {
      const characterId = Number(mention.target);
      if (Number.isSafeInteger(characterId) && characterId > 0) {
        setMediaOpen(false);
        setWikiPageToOpen(undefined);
        setWikiAssetToOpen(undefined);
        setCharacterToOpen(characterId);
        setCharactersOpen(true);
      }
      return;
    }
    if (mention.kind === "follower") {
      setMediaOpen(false);
      setWikiPageToOpen(undefined);
      setWikiAssetToOpen(undefined);
      setGroupView("hirelings");
      setRequestedTableTab((current) => ({ tab: "group", revision: (current?.revision ?? 0) + 1 }));
    }
  }

  async function loadMedia() {
    try {
      const next = await api<RoomMediaState>(`/api/rooms/${room.id}/media`);
      setMedia(next);
    } catch (cause) {
      if (!isMaintenanceError(cause)) throw cause;
    }
  }

  async function loadAudio(generation = audioLoadGeneration.current) {
    try {
      const next = await api<RoomAudioState>(`/api/rooms/${room.id}/audio`);
      if (audioLoadGeneration.current === generation) setAudio(next);
    } catch {
      if (audioLoadGeneration.current === generation) setAudio(emptyRoomAudio());
    }
  }

  async function loadEncounters() {
    try {
      const response = await api<{ encounters: EncounterRecord[] }>(`/api/rooms/${room.id}/encounters`);
      setEncounters(response.encounters);
      setEncounterRevision((current) => current + 1);
      setSelectedEncounterId((current) =>
        current && response.encounters.some((encounter) => encounter.id === current)
          ? current
          : response.encounters[0]?.id
      );
    } catch {
      // A socket refresh can race room teardown or a failed initial load. Keep
      // the last useful roster rather than creating an unhandled rejection.
    }
  }

  useEffect(() => {
    let current = true;
    api<{
      sheetDefinition?: CharacterSheetDefinition;
      dccAdvancement?: import("@devils-toys/shared").DccAdvancement;
      coreHeroCreation?: CoreHeroCreation;
      creationDefinition?: { label: string } | null;
      dccFunnel?: boolean;

      activeCharacterId: number | null;
      characters: {
        id: number;
        name: string;
        ownerAccountId: number | null;
        sheet: Record<string, unknown>;
        sheetDefinition?: CharacterSheetDefinition;
      }[];
    }>(`/api/rooms/${room.id}/characters`)
      .then((result) => {
        if (!current) return;
        setSheetDefinitions((definitions) => ({
          ...definitions,
          character: result.sheetDefinition,
          coreHero: Boolean(result.coreHeroCreation)
        }));
        setAdvancement(result.dccAdvancement);
        if (dccChat)
          setChatRoster({
            room: room.id,
            casters: result.characters.filter((c) => c.ownerAccountId === null || c.ownerAccountId === accountId)
          });
        const active =
          playerView || crewRoom
            ? result.characters.find(
                ({ id, ownerAccountId }) => id === result.activeCharacterId && ownerAccountId === accountId
              )
            : undefined;
        const target = Number(active?.sheet.number);
        setActiveCrew(
          crewRoom && active && [2, 3, 4, 5].includes(target) ? { roomId: room.id, id: active.id, target } : undefined
        );
        const definition = active?.sheetDefinition ?? result.sheetDefinition;
        const hasFeats = definition?.sections.some(({ fields }) => fields.some(({ key }) => key === "feats"));
        setActiveFeats(
          playerView && active && hasFeats
            ? { roomId: room.id, characterId: active.id, name: active.name, entries: readEntries(active.sheet.feats) }
            : undefined
        );
        // Check the actual builders available in this room and to this player.
        // Roster updates must never reopen a dismissed invitation.
        const available =
          result.coreHeroCreation || result.creationDefinition || (result.dccFunnel && result.dccAdvancement);
        if (playerView && result.activeCharacterId != null) setInvitationDismissed(true);
        setInvitationRoom(playerView && available && result.activeCharacterId == null ? room.id : undefined);
      })
      .catch(() => {
        if (current) {
          setInvitationRoom(undefined);
          setActiveFeats(undefined);
          setActiveCrew(undefined);
        }
      });
    return () => {
      current = false;
    };
  }, [room.id, accountId, playerView, crewRoom, rosterRevision, dccChat]);

  useEffect(() => {
    if (paused) return;
    let current = true;
    api<{ definition?: { hirelings?: { sheet?: CharacterSheetDefinition } } }>(`/api/rooms/${room.id}/group`)
      .then(({ definition }) => {
        if (current) setSheetDefinitions((definitions) => ({ ...definitions, hireling: definition?.hirelings?.sheet }));
      })
      .catch(() => {
        if (current) setSheetDefinitions((definitions) => ({ ...definitions, hireling: undefined }));
      });
    return () => {
      current = false;
    };
  }, [room.id, readKey]);

  async function updatePlayback(state: Omit<AudioPlaybackState, "updatedAt">) {
    const result = await api<{ playback: AudioPlaybackState }>(`/api/rooms/${room.id}/audio/playback`, {
      method: "PATCH",
      body: JSON.stringify(state)
    });
    setAudio((current) => ({ ...current, playback: result.playback }));
  }

  async function load() {
    const request = ++historyRequest.current;
    const changes: ChatUpdate[] = [];
    const pending = pendingHistory.current;
    pending.set(request, changes);
    try {
      const [nextDetail, nextMessages] = await Promise.all([
        api<RoomDetail>(`/api/rooms/${room.id}`),
        api<{ messages: ChatMessage[]; clearedPrivateThrough: number }>(`/api/rooms/${room.id}/messages`)
      ]);
      // Only a successful newer read supersedes this one. In particular,
      // the first join refresh can fail while the initial read is still good.
      if (!pending.has(request)) return;
      for (const id of pending.keys()) if (id < request) pending.delete(id);
      if (nextDetail.room.role !== room.role) return onAccessChange();
      if (request === historyRequest.current) setRoomReadError("");
      const calendar = rememberCalendar(nextDetail.room.calendar);
      setDetail({ ...nextDetail, room: { ...nextDetail.room, calendar } });
      if (previewSelection() && nextDetail.presence) setPresence(nextDetail.presence);
      // Rejoining may be the only way we learn of a clear. Keep the limit for
      // roll requests that were committed before the disconnect but reply later.
      clearedPrivateThrough.current = Math.max(clearedPrivateThrough.current, nextMessages.clearedPrivateThrough ?? 0);
      const history = changes.reduce((current, update) => update(current), nextMessages.messages);
      setMessages(history.filter(retainedMessage));
    } catch (cause) {
      if (request !== historyRequest.current || isMaintenanceError(cause)) return;
      if (isRoomAccessError(cause)) {
        pending.clear();
        if (previewSelection()) return setPreviewFailure(cause.message);
        return onAccessChange();
      }
      setRoomReadError(cause instanceof Error ? cause.message : "Room unavailable.");
    } finally {
      pending.delete(request);
    }
  }

  // Calendar events can arrive while either half of the first load or a
  // reconnect is still pending, even before the first detail is rendered.
  function rememberCalendar(next: RoomCalendar) {
    const latest = latestCalendar.current;
    if (latest && latest.revision > next.revision) return latest;
    latestCalendar.current = next;
    return next;
  }

  function applyCalendar(next: RoomCalendar) {
    const calendar = rememberCalendar(next);
    setDetail((current) => (current ? { ...current, room: { ...current.room, calendar } } : current));
  }
  useEffect(() => {
    // A blocked GET can arrive after the pause has ended. The read key
    // advances in that case even though this tab never saw a null key.
    const resuming = lastReadKey.current !== readKey;
    lastReadKey.current = readKey;
    if (paused) return;
    void load();
    void loadMedia();
    void loadEncounters();
    // Rejoining an existing seat is a no-op. Catch up on missed changes
    // without resetting the open panels or resubmitting any edits.
    if (resuming) {
      setCharactersRevision((current) => current + 1);
      setGroupRevision((current) => current + 1);
      setNpcRevision((current) => current + 1);
      setWikiRevision((current) => current + 1);
      setMapNotationSyncRevision((current) => current + 1);
      refreshPendingRolls();
    }
  }, [room.id, readKey]);
  useEffect(() => {
    setInvitationDismissed(false);
    setInvitationRoom(undefined);
    closeDice();
    setGroupView(defaultGroupView());
    setGroupViews([PARTY_VIEW]);
  }, [room.id]);
  useEffect(() => {
    const generation = ++audioLoadGeneration.current;
    if (paused || !detail || detail.room.id !== room.id) return;
    if (detail.room.musicEnabled) void loadAudio(generation);
    else {
      setAudio(emptyRoomAudio());
      setAudioOpen(false);
    }
  }, [room.id, detail?.room.musicEnabled, readKey]);
  useEffect(() => {
    let stopped = false;
    if (previewSelection()) {
      // Preview never joins presence or sends pings. Refresh through the same
      // scoped read boundary, including rechecking GM and player membership.
      let busy = false;
      const refreshPreview = async () => {
        if (busy || stopped || lastReadKey.current === null) return;
        busy = true;
        try {
          await load();
          await Promise.all([loadMedia(), loadEncounters(), loadAudio()]);
          if (!stopped) {
            setCharactersRevision((value) => value + 1);
            setGroupRevision((value) => value + 1);
            setWikiRevision((value) => value + 1);
            setMapNotationSyncRevision((value) => value + 1);
          }
        } catch (error) {
          // An instance pause is temporary. Keep the preview alive for the next read.
          if (!stopped && !(error instanceof ApiError && error.status === 503))
            setPreviewFailure(error instanceof Error ? error.message : "Preview unavailable.");
        } finally {
          busy = false;
        }
      };
      const timer = window.setInterval(refreshPreview, 3000);
      return () => {
        stopped = true;
        window.clearInterval(timer);
      };
    }
    let retry: number;
    const connect = () => {
      let awaitingPresence = true;
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(`${protocol}//${location.host}/ws`);
      socketRef.current = socket;
      socket.onopen = () => {
        if (stopped) return;
        setConnection("success");
        socket.send(JSON.stringify({ type: "join", roomId: room.id }));
        if (lastReadKey.current === null) return;
        refreshPendingRolls();
        setMapNotationSyncRevision((current) => current + 1);
      };
      socket.onmessage = (event) => {
        if (stopped) return;
        const data = JSON.parse(event.data);
        if (data.type === "maintenance") {
          refreshMaintenance();
          // A socket that reconnected during downtime may have missed its join.
          if (!data.enabled) socket.send(JSON.stringify({ type: "join", roomId: room.id }));
          return;
        }
        if (handleThemeEvent(data.type)) return;
        // Drop all previously loaded room state, including private rolls and hidden media,
        // when a handoff changes the seat or a reconnect finds it gone.
        if (data.type === "room-access-removed" || (data.type === "presence" && data.role && data.role !== room.role))
          return onAccessChange();
        if (lastReadKey.current === null && (data.type?.endsWith("-updated") || data.type === "matching-rolls-changed"))
          return;
        if (data.type === "dice-roll") receiveDice(data.animation);
        if (data.type === "matching-rolls-changed" && data.roomId === room.id) {
          if (typeof data.closedToken === "string")
            setClosedResults((current) =>
              current.includes(data.closedToken) ? current : [...current.slice(-31), data.closedToken]
            );
          refreshPendingRolls();
        }
        if (data.type === "message" || data.type === "presence-notice") noteMessage(data.message);
        if (data.type === "private-rolls-cleared") clearPrivateMessages(data.throughId);
        if (data.type === "messages-cleared") {
          liveMeterChecks.current.clear();
          playedMeterChecks.current.clear();
          updateChat((current) => current.filter((message) => message.private));
        }
        if (data.type === "presence") {
          setPresence(data.members);
          // The first history read can precede registration in the room.
          // Reconcile once per socket, including its very first join.
          if (awaitingPresence) {
            awaitingPresence = false;
            if (lastReadKey.current !== null) void load();
          }
        }
        if (data.type === "characters-updated") {
          setCharactersRevision((current) => current + 1);
          load();
          loadEncounters();
        }
        if (data.type === "media-updated") {
          loadMedia();
          loadEncounters();
        }
        if (data.type === "wiki-updated") {
          setWikiRevision((current) => current + 1);
          // A legend is a wiki page bound to a map, so its title, visibility,
          // or binding can change even though the media row did not.
          loadMedia();
        }
        if (data.type === "audio-updated") loadAudio();
        if (data.type === "audio-playback") setAudio((current) => ({ ...current, playback: data.playback }));
        if (data.type === "npcs-updated") {
          setNpcRevision((current) => current + 1);
          loadEncounters();
        }
        if (data.type === "group-updated") {
          setGroupRevision((current) => current + 1);
          loadEncounters();
        }
        // The room's own gear changed in Room Config; the sheet and group
        // pickers read it from their payloads, so both are refetched.
        if (data.type === "items-updated") {
          setCharactersRevision((current) => current + 1);
          setGroupRevision((current) => current + 1);
          load();
        }
        if (data.type === "encounters-updated") {
          loadEncounters();
        }
        // Tags are read by the panels that show what they are on, and all three
        // of them are told to read themselves again: the sheet, the cast, and
        // the group page, which carries the hirelings' own tags.
        if (data.type === "tags-updated") {
          setCharactersRevision((current) => current + 1);
          setNpcRevision((current) => current + 1);
          setGroupRevision((current) => current + 1);
        }
        if (data.type === "map-notations-updated") setMapNotationSyncRevision((current) => current + 1);
        if (data.type === "calendar-updated") applyCalendar(data.calendar as RoomCalendar);
        if (
          data.type === "map-notation-added" ||
          data.type === "map-notation-removed" ||
          data.type === "map-notations-cleared"
        )
          setMapNotationChange(data as MapNotationEvent);
        if (data.type === "scene-ping") {
          const ping = data.ping as ScenePing;
          setPings((current) => [...current, ping]);
          window.setTimeout(() => setPings((current) => current.filter((item) => item.id !== ping.id)), 2500);
        }
        if (data.type === "room-updated") {
          if (playerView) setCharactersRevision((current) => current + 1);
          load();
          onRoomChange();
        }
      };
      socket.onclose = () => {
        if (!stopped) {
          setConnection("warning");
          retry = window.setTimeout(connect, 1500);
        }
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      socketRef.current?.close();
    };
  }, [room.id, playerView]);

  // The rail's combat tab carries the encounter switcher, in the same drop-down
  // the table's own tabs use: click the active tab again to choose.
  const combatPicker = useTabPicker({
    options: encounters.map((encounter) => ({
      id: String(encounter.id),
      label: encounter.active ? encounter.name : `${encounter.name} (inactive)`
    })),
    selected: selectedEncounterId === undefined ? undefined : String(selectedEncounterId),
    label: "Encounter",
    onSelect: (id) => setSelectedEncounterId(Number(id))
  });
  useEffect(combatPicker.close, [panel]);

  const hasActiveEncounters = encounters.some((encounter) => encounter.active);
  useEffect(() => {
    if (!hasActiveEncounters) setPanel("chat");
  }, [hasActiveEncounters]);

  if (previewFailure)
    return (
      <div className="table-loading" role="alert">
        <p>{previewFailure}</p>
        <a className="secondary-button" href={roomPath(room)}>
          Stop simulating
        </a>
      </div>
    );
  const readError = roomReadError && (
    <section className={detail ? "room-refresh-error" : "table-loading"} role="alert">
      <span>
        Couldn’t refresh {room.name}. {roomReadError}
      </span>
      <button type="button" className="secondary-button" onClick={() => void load()}>
        Retry
      </button>
    </section>
  );
  if (!detail || detail.room.id !== room.id)
    return readError || <div className="table-loading">Opening {room.name}…</div>;
  const showInvitation =
    playerView &&
    detail.room.role === "player" &&
    !detail.room.archived &&
    detail.room.characterWizardOnEntry &&
    !invitationDismissed &&
    !charactersOpen &&
    invitationRoom === room.id &&
    detail.members.find((member) => member.accountId === accountId)?.activeCharacterId === null;
  const selectedEncounter = encounters.find((encounter) => encounter.id === selectedEncounterId);
  // The combat rail is live-only. The GM may still select and edit an inactive
  // encounter in the central tab without replacing the table's active tracker.
  const railEncounter = selectedEncounter?.active
    ? selectedEncounter
    : encounters.find((encounter) => encounter.active);
  const activeHeroId = detail.members.find((member) => member.accountId === accountId)?.activeCharacterId;
  const chatCrew =
    crewRoom && activeCrew?.roomId === room.id && activeCrew.id === activeHeroId ? activeCrew : undefined;
  const optionalRules = systemDefinition.optionalRules;
  const combatRollsEnabled =
    !optionalRules.some(({ feature }) => feature === "core-combat-rolls") ||
    hasRuleFeature(optionalRules, detail.room.rules, "core-combat-rolls");
  const canStartAttack = Boolean(
    !preview &&
    combatRollsEnabled &&
    sheetDefinitions.coreHero &&
    activeHeroId &&
    railEncounter?.combatants.some(
      (entry) =>
        entry.kind === "character" && entry.sourceId === activeHeroId && entry.included && entry.side === "party"
    )
  );
  const hasAudioDock = detail.room.musicEnabled && audio.tracks.length > 0;
  const roomDiceTheme =
    detail.room.dice3dTheme && detail.room.dice3dTheme !== "room" ? detail.room.dice3dTheme : detail.room.theme;
  const table = (
    <section className={`table-shell${hasAudioDock ? " has-audio-dock" : ""}`}>
      {readError}
      <DiceOverlay
        roomId={room.id}
        enabled={Boolean(detail.room.dice3dEnabled && dicePreferences?.enabled && !preview)}
        retained={heldDice?.roomId === room.id ? heldDice : undefined}
      />
      <header className="table-header">
        <div>
          <p className="eyebrow" data-ui="connection" data-state={preview ? undefined : connection}>
            {displayedTheme === "jacaranda" ? (
              <>
                <span className="jacaranda-system">{systemDefinition.name}</span>
                <span className="jacaranda-short">{systemDefinition.shortName ?? systemDefinition.name}</span>
                <span aria-hidden="true"> ♥ </span>
              </>
            ) : (
              room.system + " · "
            )}
            {preview
              ? "Player · Read-only"
              : room.assumedAdmin
                ? "Admin"
                : detail.room.role === "gm"
                  ? "Game master"
                  : "Player"}
          </p>
          <h1 title={room.name}>{room.name}</h1>
        </div>
        <div className="header-actions">
          {isAdmin && !preview && (room.role === "player" || room.assumedAdmin) && (
            <button
              data-theme-protected=""
              className={`secondary-button simulation-action admin-access-action${room.assumedAdmin ? " simulation-stop" : ""}`}
              disabled={changingAccess}
              title={room.assumedAdmin ? "Return to player" : "Assume admin"}
              aria-label={room.assumedAdmin ? "Return to player" : "Assume admin"}
              onClick={() => (room.assumedAdmin ? void changeAdminAccess(false) : setConfirmAdmin(true))}
            >
              {room.assumedAdmin ? <RotateCcw size={16} /> : <ShieldCheck size={16} />}
              <span>{room.assumedAdmin ? "Return to player" : "Assume admin"}</span>
            </button>
          )}
          {(detail.room.role === "gm" || preview) && (
            <button
              className={`secondary-button simulation-action${preview ? " simulation-switch" : ""}`}
              onClick={() => setPreviewOpen(true)}
              aria-label={preview ? "Change simulated player" : "Simulate"}
              title={preview ? "Change simulated player" : "Simulate"}
            >
              <Eye size={16} /> {!preview && <span>Simulate</span>}
            </button>
          )}
          {preview && (
            <a
              className="secondary-button simulation-action simulation-stop"
              href={roomPath(room)}
              aria-label="Stop simulating"
              title="Stop simulating"
            >
              <X size={16} /> <span className="simulation-label-long">Stop simulating</span>
              <span className="simulation-label-short">Stop</span>
            </a>
          )}
          {detail.room.role === "gm" && (
            <button
              data-theme-protected=""
              className="icon-button invite-player-button"
              onClick={onCreatePlayer}
              title="Create player"
            >
              <UserPlus />
            </button>
          )}
          <button
            className="icon-button desktop-duplicate-action"
            onClick={() => {
              setCharacterToOpen(undefined);
              setCharactersOpen(true);
            }}
            title="Manage characters"
          >
            <FileText />
          </button>

          {detail.room.musicEnabled && (detail.room.role === "gm" || audio.tracks.length > 0) && (
            <button className="icon-button" onClick={() => setAudioOpen(true)} title="Shared audio">
              <Music />
            </button>
          )}
          {detail.room.role === "gm" && (
            <button className="icon-button" onClick={() => setNpcOpen(true)} title="Bestiary">
              <Skull />
            </button>
          )}
          {detail.room.role === "gm" && (
            <button className="icon-button" onClick={() => setSpawnedOpen(true)} title="Spawned NPCs">
              <UserRound />
            </button>
          )}
          {detail.room.role === "gm" && (
            <button className="icon-button" onClick={() => setTablesOpen(true)} title="Random tables">
              <Table2 />
            </button>
          )}
          {detail.room.calendarEnabled && (
            <button className="icon-button" onClick={() => setCalendarOpen(true)} title="Calendar">
              <CalendarDays />
            </button>
          )}
          {detail.room.role === "gm" ? (
            <button
              data-theme-protected=""
              className="icon-button"
              onClick={() => setSettingsOpen(true)}
              title="Room settings"
            >
              <Settings2 />
            </button>
          ) : (
            <button
              data-theme-protected=""
              className="icon-button"
              onClick={() => setAppearanceOpen(true)}
              title="Your view"
            >
              <Settings2 />
            </button>
          )}
        </div>
      </header>
      {rollError?.room === room.id && (
        <div role="alert" className="error">
          {rollError.text} <button onClick={() => setRollError(undefined)}>Dismiss</button>
        </div>
      )}
      <div className="table-grid">
        <section className="scene-stage">
          <TableMediaViewer
            roomId={room.id}
            onMediaChanged={loadMedia}
            accountId={accountId}
            media={media}
            isGm={detail.room.role === "gm"}
            mapNotationEnabled={detail.room.mapNotationEnabled}
            mapNotationSyncRevision={mapNotationSyncRevision}
            mapNotationChange={mapNotationChange}
            wikiEnabled={detail.room.wikiEnabled}
            wikiRevision={wikiRevision}
            requestedTab={requestedTableTab}
            onOpenWikiMention={openWikiMention}
            rulesPage={<Rules roomId={room.id} system={room.system} isGm={detail.room.role === "gm"} />}
            pings={pings}
            groupPage={
              hasGroupPage ? (
                <GroupPage
                  roomId={room.id}
                  system={room.system}
                  revision={groupRevision}
                  characterRevision={charactersRevision}
                  hidden={false}
                  viewerId={accountId}
                  role={detail.room.role}
                  readOnly={Boolean(preview)}
                  onOpenDice={() => openDice()}
                  onSupportingRoll={(supporting) => openDice(undefined, supporting)}
                  onOpenCharacter={(characterId) => {
                    setCharacterToOpen(characterId);
                    setCharactersOpen(true);
                  }}
                  onRolled={noteMessage}
                  traits={systemDefinition.traits}
                  view={groupView}
                  onViewsChange={setGroupViews}
                  presence={presence.length ? presence : detail.members.map((member) => ({ ...member, online: false }))}
                />
              ) : undefined
            }
            groupPicker={
              hasGroupPage
                ? {
                    options: groupViews,
                    selected: groupView,
                    onSelect: (id) => setGroupView(id as GroupView)
                  }
                : undefined
            }
            encounterEnabled={encounters.length > 0 || detail.room.role === "gm"}
            encounterPage={
              <EncounterPage
                onCreated={async (id) => {
                  await loadEncounters();
                  setSelectedEncounterId(id);
                }}
                roomId={room.id}
                encounter={selectedEncounter}
                isGm={detail.room.role === "gm"}
                npcRevision={npcRevision}
                readOnly={Boolean(preview)}
                viewerId={accountId}
                maps={sortMediaByLabel(media.library ?? [])
                  .filter((asset) => asset.kind === "map")
                  .map((asset) => ({ id: asset.id, label: mediaLabel(asset) }))}
                onChanged={loadEncounters}
              />
            }
            encounterPicker={
              encounters.length
                ? {
                    options: encounters.map((encounter) => ({ id: String(encounter.id), label: encounter.name })),
                    selected: selectedEncounter ? String(selectedEncounter.id) : "",
                    onSelect: (id) => setSelectedEncounterId(Number(id))
                  }
                : undefined
            }
            onManage={() => setMediaOpen(true)}
            onPing={(x, y) => socketRef.current?.send(JSON.stringify({ type: "scene-ping", x, y }))}
          />
        </section>
        <aside className={`context-panel panel-${panel}`}>
          {hasActiveEncounters && (
            <section
              className={`rail-encounter${trackerOpen ? "" : " rail-encounter-collapsed"}`}
              aria-label="Combat tracker"
            >
              <header className="rail-encounter-header">
                <div className="rail-encounter-heading">
                  <button
                    className="rail-encounter-toggle"
                    aria-expanded={trackerOpen}
                    aria-controls="rail-encounter-body"
                    title={trackerOpen ? "Collapse the tracker" : "Expand the tracker"}
                    onClick={() => setTrackerOpen((current) => !current)}
                  >
                    {trackerOpen ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
                    <Swords aria-hidden="true" />
                    <span>Combat</span>
                  </button>
                  {room.system === "outgunned" && sheetDefinitions.coreHero && (
                    <button
                      type="button"
                      aria-label={combatQuickReferenceTitle}
                      title={combatQuickReferenceTitle}
                      aria-haspopup="dialog"
                      onClick={() => setCombatReferenceOpen(true)}
                    >
                      <BookOpen aria-hidden="true" />
                    </button>
                  )}
                </div>
                {/* Switching encounters, in the same drop-down the table's tabs use. */}
                <button
                  ref={combatPicker.toggleRef}
                  className={`rail-encounter-switch${combatPicker.open ? " picker-open" : ""}`}
                  aria-haspopup="listbox"
                  aria-expanded={combatPicker.open}
                  title="Choose encounter"
                  onClick={(event) => combatPicker.toggle(event)}
                >
                  <span>{railEncounter?.name}</span>
                  <ChevronDown className={`tab-picker-chevron${encounters.length > 1 ? "" : " picker-empty"}`} />
                </button>
              </header>
              {trackerOpen && (
                <div className="rail-encounter-body" id="rail-encounter-body">
                  <CombatTracker
                    roomId={room.id}
                    encounter={railEncounter}
                    viewer={{ accountId, role: detail.room.role }}
                    readOnly={Boolean(preview)}
                    onInspect={setInspecting}
                    onAttack={canStartAttack ? (target) => openDice(undefined, undefined, target) : undefined}
                    onRolled={noteMessage}
                    traits={systemDefinition.traits}
                    onChanged={loadEncounters}
                  />
                </div>
              )}
            </section>
          )}
          {combatPicker.menu}
          <Chat
            jacaranda={displayedTheme === "jacaranda" ? { members: detail.members, presence } : undefined}
            onRolled={noteMessage}
            onPrivateRollsCleared={clearPrivateMessages}
            roomId={room.id}
            messages={messages}
            casters={dccChat && chatRoster?.room === room.id ? chatRoster.casters : undefined}
            accountId={accountId}
            liveMeterChecks={liveMeterChecks.current}
            playedMeterChecks={playedMeterChecks.current}
            director={detail.room.role === "gm"}
            readOnly={Boolean(preview)}
            traits={systemDefinition.traits}
            onDice={() => {
              if (chatCrew) setChatCrewId(chatCrew.id);
              else openDice();
            }}
            onRollHost={setChatRollHost}
            pendingRolls={sharedRolls}
            canActOnRoll={(roll) => detail.room.role === "gm" || roll.accountId === accountId}
            onRollChanged={refreshPendingRolls}
            roulettePending={rouletteRescues?.roomId === room.id && !previewing ? rouletteRescues.pending : []}
            onRouletteResolved={(message, checkId) => {
              if (message.roomId !== currentRoomId.current) return;
              noteMessage(message);
              setRouletteRescues((current) =>
                current?.roomId === message.roomId
                  ? { ...current, pending: current.pending.filter((roll) => roll.checkId !== checkId) }
                  : current
              );
            }}
          />
        </aside>
      </div>
      <nav className="mobile-tabs">
        <button className={panel === "scene" ? "active" : ""} onClick={() => setPanel("scene")}>
          <Map />
          <span>Scene</span>
        </button>
        <button className={panel === "chat" ? "active" : ""} onClick={() => setPanel("chat")}>
          <MessageSquare />
          <span>Chat</span>
        </button>
        {hasActiveEncounters && (
          <button
            className={panel === "combat" ? "active" : ""}
            onClick={() => {
              setPanel("combat");
              setTrackerOpen(true);
            }}
          >
            <Swords />
            <span>Combat</span>
          </button>
        )}
        <button onClick={() => setCharactersOpen(true)}>
          <FileText />
          <span>Sheet</span>
        </button>
        {!preview && (
          <button onClick={() => openDice()}>
            <Dices />
            <span>Dice</span>
          </button>
        )}
        <button onClick={() => setMediaOpen(true)}>
          <Eye />
          <span>Refs</span>
        </button>
      </nav>
      {(confirmAdmin || accessError) && (
        <Modal
          title={confirmAdmin ? "Assume admin access?" : "Could not return to player"}
          onClose={() => {
            if (changingAccess) return;
            setConfirmAdmin(false);
            setAccessError("");
          }}
        >
          <div data-theme-protected="" className="stack-form">
            {confirmAdmin && (
              <>
                <p>
                  You’ll have full control of <strong>{room.name}</strong> and see private rolls, GM notes and hidden
                  content.
                </p>
                <p>
                  The GM keeps their seat. Access lasts across tabs for this sign-in until you select{" "}
                  <strong>Return to player</strong> or sign out.
                </p>
              </>
            )}
            {accessError && (
              <p className="form-error" role="alert">
                {accessError}
              </p>
            )}
            <div className="player-preview-actions">
              <button
                className="secondary-button"
                autoFocus
                disabled={changingAccess}
                onClick={() => {
                  setConfirmAdmin(false);
                  setAccessError("");
                }}
              >
                Cancel
              </button>
              <button
                className="primary-button"
                disabled={changingAccess}
                onClick={() => void changeAdminAccess(confirmAdmin)}
              >
                {changingAccess ? "Changing access…" : confirmAdmin ? "Assume admin" : "Try again"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {previewOpen && (
        <Modal title="Simulate a player" onClose={() => setPreviewOpen(false)}>
          <div className="stack-form">
            <div className="player-preview-controls">
              <label>
                View as
                <select
                  aria-label="Player to preview"
                  value={previewPlayer}
                  onChange={(event) => setPreviewPlayer(event.target.value)}
                  autoFocus
                >
                  <option value="generic">Generic player (shared content)</option>
                  {detail.members
                    .filter((member) => member.role === "player")
                    .map((member) => (
                      <option key={member.accountId} value={member.accountId}>
                        {member.displayName}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="player-preview-actions">
              {preview && (
                <a className="secondary-button" href={roomPath(room)}>
                  Stop simulating
                </a>
              )}
              <a
                className="primary-button"
                href={playerPreviewUrl(room, previewPlayer)}
                onClick={() => setPreviewOpen(false)}
              >
                <Eye size={16} /> {preview ? "View as player" : "Start simulating"}
              </a>
            </div>
          </div>
        </Modal>
      )}
      {chatCrew && chatCrewId === chatCrew.id && (
        <CrewRollDialog
          target={chatCrew.target}
          onCancel={() => setChatCrewId(undefined)}
          onRoll={(approach) => rollCrewDie(chatCrew.id, approach)}
          onOtherDice={() => {
            setChatCrewId(undefined);
            openDice();
          }}
        />
      )}
      {(charactersOpen || showInvitation) && (
        <CharacterModal
          key={room.id}
          diceLook={diceAppearance(dicePreferences ?? DEFAULT_DICE_PREFERENCES, roomDiceTheme, true, diceThemes)}
          onCrewRoll={rollCrewDie}
          roomId={room.id}
          system={room.system}
          role={detail.room.role}
          readOnly={Boolean(preview)}
          accountId={accountId}
          revision={charactersRevision}
          activeEncounter={encounters.find((entry) => entry.active)}
          initialCharacterId={characterToOpen}
          onAcceptInvitation={
            showInvitation
              ? () => {
                  setInvitationDismissed(true);
                  setCharacterToOpen(undefined);
                  setCharactersOpen(true);
                }
              : undefined
          }

          onRollSave={(setup) => {
            setCharactersOpen(false);
            setCharacterToOpen(undefined);
            setInvitationDismissed(true);
            openDice(setup);
          }}
          onRolled={noteMessage}
          traits={systemDefinition.traits}
          onClose={() => {
            setCharactersOpen(false);
            setCharacterToOpen(undefined);
            setInvitationDismissed(true);
          }}
        />
      )}
      {mediaOpen &&
        (detail.room.role === "gm" ? (
          <LibraryModal
            roomId={room.id}
            media={media}
            wikiEnabled={detail.room.wikiEnabled}
            wikiRevision={wikiRevision}
            onChanged={loadMedia}
            onClose={() => {
              setMediaOpen(false);
              setWikiPageToOpen(undefined);
              setWikiAssetToOpen(undefined);
            }}
            onOpenMention={openWikiMention}
            wikiPageSlug={wikiPageToOpen}
            assetToOpen={wikiAssetToOpen}
          />
        ) : (
          <MediaModal
            roomId={room.id}
            role={detail.room.role}
            accountId={accountId}
            media={media}
            wikiEnabled={detail.room.wikiEnabled}
            wikiRevision={wikiRevision}
            onChanged={loadMedia}
            onClose={() => {
              setMediaOpen(false);
              setWikiPageToOpen(undefined);
              setWikiAssetToOpen(undefined);
            }}
            onOpenMention={openWikiMention}
            wikiPageSlug={wikiPageToOpen}
            assetToOpen={wikiAssetToOpen}
          />
        ))}
      {audioOpen && detail.room.musicEnabled && (
        <AudioModal
          roomId={room.id}
          audio={audio}
          isGm={detail.room.role === "gm"}
          onChanged={loadAudio}
          onPlayback={updatePlayback}
          onClose={() => setAudioOpen(false)}
          livePosition={() => audioPosition.current}
        />
      )}
      {appearanceOpen && (
        <AppearanceModal
          roomTheme={room.theme}
          themeNames={themeNames}
          personalTheme={personalTheme}
          onChoose={onPersonalTheme}
          onPreviewTheme={onRoomThemePreview}
          presentation={detail.room.dice3dPresentation}
          dice={
            detail.room.dice3dEnabled
              ? {
                  preferences: dicePreferences,
                  roomTheme: roomDiceTheme,
                  preview: Boolean(preview),
                  onChanged: setDicePreferences
                }
              : undefined
          }
          onClose={() => setAppearanceOpen(false)}
        />
      )}
      {inspecting && (
        <CombatantSheet
          combatant={inspecting}
          system={room.system}
          characterSheet={sheetDefinitions.character}
          hirelingSheet={sheetDefinitions.hireling}
          npcStatblock={railEncounter?.npcStatblock}
          roomId={room.id}
          encounterId={railEncounter?.id}
          isGm={detail.room.role === "gm"}
          onChanged={loadEncounters}
          onClose={() => setInspecting(undefined)}
        />
      )}
      {npcOpen && <NpcModal key={room.id} roomId={room.id} revision={npcRevision} onClose={() => setNpcOpen(false)} />}
      {combatReferenceOpen && (
        <CombatQuickReference key={room.id} roomId={room.id} onClose={() => setCombatReferenceOpen(false)} />
      )}
      {spawnedOpen && (
        <SpawnedNpcModal
          roomId={room.id}
          npcRevision={npcRevision}
          encounterRevision={encounterRevision}
          onClose={() => setSpawnedOpen(false)}
        />
      )}
      {tablesOpen && (
        <TablesModal
          roomId={room.id}
          isGm={detail.room.role === "gm"}
          onRolled={noteMessage}
          onClose={() => setTablesOpen(false)}
        />
      )}
      {calendarOpen && (
        <CalendarModal
          roomId={room.id}
          calendar={detail.room.calendar}
          isGm={detail.room.role === "gm"}
          onChanged={applyCalendar}
          onClose={() => setCalendarOpen(false)}
        />
      )}
      {diceOpen && (
        <SystemDiceModal
          roomId={room.id}
          accountId={accountId}
          alwaysShowAllDice={!!systemDefinition.showAllDice}
          room3dEnabled={detail.room.dice3dEnabled}
          preferences={dicePreferences ?? DEFAULT_DICE_PREFERENCES}
          onPreferences={setDicePreferences}
          theme={roomDiceTheme}
          presentation={detail.room.dice3dPresentation}
          groupRevision={groupRevision}
          encounterRevision={encounterRevision}
          characterRevision={charactersRevision}
          readOnly={Boolean(preview)}
          diceRules={{ ...systemDefinition.dice, freeRoll: detail?.freeRoll ?? systemDefinition.dice.freeRoll }}
          combatRollsEnabled={combatRollsEnabled}
          isGm={detail.room.role === "gm"}
          characterFeats={
            detail.room.role === "player" && activeFeats?.roomId === room.id && activeFeats.characterId === activeHeroId
              ? activeFeats
              : undefined
          }
          initialSave={diceInitialSave}
          initialTarget={diceInitialTarget}
          supporting={diceSupporting}
          resultHost={chatRollHost}
          closedResults={closedResults}
          onResultToken={setLocalRollToken}
          onRolled={(message, keepOpen, retained) => {
            if (message.roomId !== currentRoomId.current) return;
            noteMessage(message);
            refreshPendingRolls();
            setHeldDice(retained);
            if (!keepOpen) closeDice();
            setPanel("chat");
          }}
          rollRulesQuery={systemDefinition.rollRulesQuery}
          onClose={closeDice}
        />
      )}
      {settingsOpen && detail.room.role === "gm" && (
        <RoomSettings
          room={detail.room}
          optionalRules={systemDefinition.optionalRules}
          hasSupplements={detail.hasSupplements}
          isAdmin={isAdmin}
          onChanged={async () => {
            await load();
            await onRoomChange();
          }}
          onDeleted={() => window.location.replace("/")}
          onThemePreview={onRoomThemePreview}
          onClose={() => {
            setSettingsOpen(false);
            onRoomThemePreview(undefined);
          }}
        />
      )}
      {hasAudioDock && (
        <AudioDock
          audio={audio}
          isGm={detail.room.role === "gm"}
          onPlayback={updatePlayback}
          onOpen={() => setAudioOpen(true)}
          onPosition={(seconds) => {
            audioPosition.current = seconds;
          }}
        />
      )}
    </section>
  );
  return <RoomRules.Provider value={{ system: room.system, advancement }}>{table}</RoomRules.Provider>;
}

/** A roll's bracketed words, with what this system says each of them means. */
function RollTraits({ traits, written }: { traits: readonly ItemTrait[]; written: string }) {
  const tip = useHoverTip(
    describeTraits(written.split(", "), traits)
      .map((trait) => trait.summary)
      .join("\n")
  );
  return (
    <span className="message-traits" tabIndex={0} {...tip.props}>
      [{written}]{tip.node}
    </span>
  );
}

function ChatDice({ pair }: { pair: ChatDicePair }) {
  const { values, appearance, check } = pair;
  const ciruela = appearance.texture === "ciruela-v1";
  return (
    <span
      className={`chat-dice-pair${ciruela ? " ciruela-pair" : ""}`}
      data-check={check || undefined}
      aria-hidden="true"
    >
      {values.map((value, index) => {
        if (ciruela)
          return <i key={index} style={{ backgroundPosition: `${(value - 1) * 20}% ${index ? "bottom" : "top"}` }} />;
        const texture = diceTexturePreviewStyle(appearance.texture, value);
        return (
          <i
            key={index}
            style={{
              backgroundColor: appearance.body,
              color: appearance.ink,
              borderColor: appearance.accent,
              ...texture
            }}
          >
            {!texture && value}
          </i>
        );
      })}
    </span>
  );
}

function Chat({
  jacaranda,
  onRolled,
  onPrivateRollsCleared,
  casters,
  accountId,
  roomId,
  messages,
  liveMeterChecks,
  playedMeterChecks,
  director,
  readOnly,
  traits,
  onDice,
  onRollHost,
  pendingRolls,
  canActOnRoll,
  onRollChanged,
  roulettePending,
  onRouletteResolved
}: {
  roomId: number;
  jacaranda?: { members: RoomDetail["members"]; presence: PresenceMember[] };
  messages: ChatMessage[];
  onRolled: (message: ChatMessage) => void;
  onPrivateRollsCleared: (throughId: number) => void;
  casters?: ChatCaster[];
  accountId: number;
  liveMeterChecks: Set<number>;
  playedMeterChecks: Set<number>;
  director: boolean;
  readOnly: boolean;
  /** The system's own definitions, so a roll's bracketed words can be read. */
  traits: readonly ItemTrait[];
  onDice: () => void;
  onRollHost: (host: HTMLDivElement | null) => void;
  pendingRolls: PendingMatchingResult[];
  canActOnRoll: (roll: PendingMatchingResult) => boolean;
  onRollChanged: () => void;
  roulettePending: CoreRoulettePending[];
  onRouletteResolved: (message: ChatMessage, checkId: string) => void;
}) {
  const [error, setError] = useState("");
  const [reviewingRolls, setReviewingRolls] = useState(false);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const rolledEffects = useMemo(() => {
    const byMessage = new globalThis.Map<number, Set<string>>();
    for (const { mercurialSource } of messages) {
      if (!mercurialSource) continue;
      const { messageId, index, option } = mercurialSource;
      const effects = byMessage.get(messageId) ?? new Set<string>();
      effects.add(mercurialStep(index, option, mercurialSource.target));
      if (mercurialSource.noSpellLost) effects.add(mercurialStep(index, 1));
      byMessage.set(messageId, effects);
    }
    return byMessage;
  }, [messages]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages.length, pendingRolls.length]);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = String(data.get("body") ?? "").trim();
    if (!body) return;
    setError("");
    try {
      await api(`/api/rooms/${roomId}/messages`, { method: "POST", body: JSON.stringify({ body }) });
      form.reset();
      const field = form.elements.namedItem("body");
      if (field instanceof HTMLTextAreaElement) field.style.height = "";
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function handleChatKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (!shouldSubmitChatOnEnter(event.key, event.shiftKey, event.nativeEvent.isComposing)) return;
    event.preventDefault();
    event.currentTarget.form?.requestSubmit();
  }

  async function clearChat() {
    if (!window.confirm("Permanently delete this room’s entire public chat history?")) return;
    setError("");
    try {
      await api(`/api/rooms/${roomId}/messages`, { method: "DELETE" });
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  const clearButton = !readOnly && director && messages.some((message) => !message.private) && (
    <button className="chat-clear" type="button" onClick={clearChat}>
      <Trash2 size={13} /> Clear chat permanently
    </button>
  );
  // Players receive player presence only. Membership identifies the GM independently of who is online.
  const gmIds =
    jacaranda && new Set(jacaranda.members.filter((member) => member.role === "gm").map((member) => member.accountId));
  const playersOnline = jacaranda?.presence.filter((member) => member.online && member.role === "player").length;
  return (
    <div className="chat">
      {jacaranda && (
        <div className="jacaranda-chat-heading">
          <strong>
            <MessageSquare size={15} /> Table chat
          </strong>
          {clearButton}
          {jacaranda.presence.length > 0 && (
            <span>
              {playersOnline} {playersOnline === 1 ? "player" : "players"} online
            </span>
          )}
        </div>
      )}

      {reviewingRolls && !readOnly && director && (
        <PrivateRollCleanup
          roomId={roomId}
          onCleared={onPrivateRollsCleared}
          onClose={() => {
            setReviewingRolls(false);
            reviewButton.current?.focus();
          }}
        />
      )}
      <div className="message-list">
        {!readOnly && director && (
          <div className="chat-clear-actions">
            {!jacaranda && clearButton}
            <button ref={reviewButton} className="chat-clear" type="button" onClick={() => setReviewingRolls(true)}>
              <EyeOff size={13} /> Clear private rolls…
            </button>
          </div>
        )}
        {messages.length === 0 && (
          <div className="empty-copy">
            <MessageSquare />
            <h3>No words yet</h3>
            {!readOnly && (
              <p>
                Say something, or type <code>/r d20</code>.
              </p>
            )}
          </div>
        )}
        {messages.map((message) => (
          <article
            data-ui="chat-message"
            data-kind={message.kind}
            data-author-color={message.accountId % 3}
            data-roll-class={message.rollClass}
            data-gm={gmIds?.has(message.accountId) || undefined}
            data-initial={
              jacaranda && message.kind === "chat"
                ? (message.displayName.match(/[\p{L}\p{N}]/u)?.[0] ?? "?")
                : undefined
            }

            className={`message message-${message.kind}${message.private ? " message-private" : ""}`}
            id={`chat-${message.private ? "private" : "public"}-${message.id}`}
            key={`${message.private ? "private" : "public"}-${message.id}`}
          >
            <div>
              <strong>{message.meterCheck ? "Game bot" : message.displayName}</strong>
              <span className="message-meta">
                {message.private && (
                  <span
                    className={`private-marker${message.rollVisibility === "invisible" ? " invisible-marker" : ""}`}
                  >
                    {message.rollVisibility === "invisible" ? "Invisible" : "Private"}
                  </span>
                )}
                <time>
                  {new Date(`${message.createdAt}Z`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                </time>
              </span>
            </div>
            {jacaranda && message.dicePair && !message.private && <ChatDice pair={message.dicePair} />}
            {message.keptMatchingResult ? (
              <KeptMatchingRollCard result={message.keptMatchingResult} />
            ) : (
              <p>
                {/* A roll's own words are set apart from the weapon traits inside it,
                  and both are still authored Markdown. */}
                {message.kind === "roll" ? (
                  rollBodyParts(message.body, message.rollClass).map((part, index) =>
                    part.traits ? (
                      <RollTraits traits={traits} written={part.traits} key={index} />
                    ) : part.critTitle ? (
                      <span key={index}>
                        {" "}
                        <span className="roll-crit-title">{part.critTitle}</span>{" "}
                      </span>
                    ) : (
                      <InlineMarkdown key={index}>{part.text ?? ""}</InlineMarkdown>
                    )
                  )
                ) : (
                  <InlineMarkdown>{message.body}</InlineMarkdown>
                )}
              </p>
            )}
            {message.meterCheck && (
              <MeterCheckMessage
                message={message}
                live={liveMeterChecks.has(message.id)}
                played={playedMeterChecks}
                pending={readOnly ? undefined : roulettePending.find(({ messageId }) => messageId === message.id)}
                director={!readOnly && director}
                onResolved={onRouletteResolved}
              />
            )}
            {message.detail && !message.keptMatchingResult && (
              <small>
                <RollDetail detail={message.detail} dccAttack={!!message.dccAttack} />
              </small>
            )}
            {message.dccAttack?.mightyDeed && message.dccAttack.deed && (
              <ManeuverResult
                maneuver={message.dccAttack.mightyDeed}
                outcome={message.dccAttack.outcome}
                pendingDamage={!!message.dccAttack.actions.damage}
                total={message.dccAttack.deed.total}
              />
            )}
            {!readOnly && message.pushReview && <PushCheck message={message} onRolled={onRolled} />}
            {message.pushSourceId &&
              messages.some(
                (m) => m.id === message.pushSourceId && Boolean(m.private) === Boolean(message.private)
              ) && (
                <a href={`#chat-${message.private ? "private" : "public"}-${message.pushSourceId}`}>Original check</a>
              )}
            {!readOnly && message.dccSkill && message.accountId === accountId && (
              <DccThiefLuck message={message} onRolled={onRolled} />
            )}
            {!readOnly && message.dccAttack && message.accountId === accountId && (
              <DccAttackActions message={message} onRolled={onRolled} />
            )}
            {!readOnly && casters && message.accountId === accountId && (
              <DccChatMercurial message={message} casters={casters} completed={rolledEffects.get(message.id)} />
            )}
          </article>
        ))}
        <div ref={onRollHost} className="chat-roll-host">
          {pendingRolls.map((roll) => (
            <SharedMatchingRollCard
              key={roll.token}
              roomId={roomId}
              roll={roll}
              canAct={!readOnly && canActOnRoll(roll)}
              onChanged={onRollChanged}
            />
          ))}
        </div>
        <div ref={end} />
      </div>
      {!readOnly && (
        <form className="chat-form" onSubmit={send}>
          <textarea
            name="body"
            rows={1}
            maxLength={2000}
            placeholder={jacaranda ? "Message the table…" : undefined}
            aria-label="Chat message"
            onKeyDown={handleChatKeyDown}
            onInput={(event) => {
              event.currentTarget.style.height = "auto";
              event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 120)}px`;
            }}
          />
          <button className="chat-send-button" aria-label="Send message" title="Send message">
            <CornerDownRight size={18} />
          </button>
          <button className="chat-dice-button" type="button" onClick={onDice} aria-label="Roll dice" title="Roll dice">
            <Dices size={18} />
          </button>
          {error && <p className="form-error">{error}</p>}
        </form>
      )}
    </div>
  );
}

const Rules = memo(function Rules({ roomId, system, isGm }: { roomId: number; system: SystemId; isGm: boolean }) {
  const { data, error: loadError } = useInitialGet<string>(api, `/api/rooms/${roomId}/rules`);
  const loading = data === undefined && !loadError;
  const markdown = data ?? "";
  const [query, setQuery] = useState("");
  const rulesReading = useRef<HTMLDivElement>(null);

  const { markdown: filtered, headings } = useMemo(() => filterRuleReference(markdown, query), [markdown, query]);
  const toc = headings.filter((heading) => heading.level <= 2);
  const renderRulesContent = (idPrefix: string) =>
    loading ? (
      <p className="rules-status">Loading rules…</p>
    ) : loadError ? (
      <p className="form-error rules-status">Rules could not be loaded: {loadError}</p>
    ) : filtered ? (
      <RulesMarkdown markdown={filtered} headings={headings} idPrefix={idPrefix} roomId={roomId} isGm={isGm} />
    ) : (
      <p className="rules-status">{query ? "No matching sections." : "This rules reference is empty."}</p>
    );
  return (
    <div className="rules-panel">
      <div className="rules-search">
        <BookOpen size={17} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find in rules…"
          aria-label="Find in rules"
        />
        <a href={rulesPath(system, roomId)} target="_blank" rel="noreferrer" title="Open rules in a new tab">
          <ArrowUpRight size={17} />
          <span className="sr-only">Open rules in a new tab</span>
        </a>
      </div>
      <div className="rules-reference-layout">
        <nav className="rules-toc" aria-label="Rules headings">
          <p className="rules-toc-label">On this page</p>
          {toc.length > 0 ? (
            toc.map((heading) => (
              <button
                type="button"
                className={`rules-toc-level-${heading.level}`}
                key={`${heading.line}-${heading.id}`}
                onClick={() =>
                  rulesReading.current
                    ?.querySelector<HTMLElement>(`#center-rule-${heading.id}`)
                    ?.scrollIntoView({ behavior: "smooth", block: "start" })
                }
              >
                {heading.text}
              </button>
            ))
          ) : (
            <p className="rules-toc-empty">
              {loading ? "Loading headings…" : loadError ? "Rules unavailable." : "No headings to show."}
            </p>
          )}
        </nav>
        <div className="rules-reading markdown" ref={rulesReading}>
          {renderRulesContent("center-rule")}
        </div>
      </div>
    </div>
  );
});

function DiceModal({
  roomId,
  isGm,
  onPrivate,
  onClose,
  onRules
}: {
  roomId: number;
  isGm: boolean;
  onPrivate: (result: string) => void;
  onClose: () => void;
  onRules: () => void;
}) {
  const [count, setCount] = useState(1);
  const [sides, setSides] = useState(20);
  const [modifier, setModifier] = useState(0);
  const [privateRoll, setPrivateRoll] = useState(false);
  const [result, setResult] = useState<{ total: number; detail: string }>();
  const [error, setError] = useState("");
  async function roll() {
    setError("");
    const expression = `${count}d${sides}${modifier ? `${modifier > 0 ? "+" : ""}${modifier}` : ""}`;
    try {
      const response = await api<{ roll: { total: number; detail: string } }>(`/api/rooms/${roomId}/rolls`, {
        method: "POST",
        body: JSON.stringify({ expression, private: privateRoll })
      });
      setResult(response.roll);
      if (privateRoll) onPrivate(`${expression} → ${response.roll.total}`);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  return (
    <Modal title="Roll dice" onClose={onClose}>
      <div className="dice-builder">
        <label>
          Dice
          <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
        <div className="die-row">
          {[4, 6, 8, 10, 12, 20, 44, 66, 100].map((die) => (
            <button key={die} className={sides === die ? "selected" : ""} onClick={() => setSides(die)}>
              d{die}
            </button>
          ))}
        </div>
        <label>
          Modifier
          <input
            type="number"
            min={-100}
            max={100}
            value={modifier}
            onChange={(e) => setModifier(Number(e.target.value))}
          />
        </label>
        {isGm && (
          <label className="check-row">
            <input type="checkbox" checked={privateRoll} onChange={(e) => setPrivateRoll(e.target.checked)} /> Roll
            privately
          </label>
        )}
        {result && (
          <div className="roll-result">
            <span>{result.total}</span>
            <small>{result.detail}</small>
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
        <button className="rules-link" type="button" onClick={onRules}>
          <BookOpen /> Read rolling rules
        </button>
        <button className="primary-button" onClick={roll}>
          <Dices /> Roll {count}d{sides}
        </button>
      </div>
    </Modal>
  );
}

function CreateRoom({
  status,
  onClose,
  onCreated
}: {
  status: Status;
  onClose: () => void;
  onCreated: (room: RoomSummary) => void;
}) {
  // Whatever the server offered first, rather than a system this build happens
  // to ship — an installation may not have that one, or may not offer it.
  const firstSystem = status.systems[0];
  const [{ system, base }, setChoice] = useState({ system: firstSystem?.id, base: firstSystem?.defaultBase });
  const wizardDefault = status.systems.find((item) => item.id === system)?.defaultCharacterWizardOnEntry;
  const [wizard, setWizard] = useState<boolean>();
  const choices = status.systems.flatMap((item) => {
    const profiles = item.baseProfiles ?? [];
    return profiles.length > 1
      ? profiles.map((profile) => ({ item, base: profile.id, label: `${item.name} — ${profile.label}` }))
      : [{ item, base: item.defaultBase, label: item.name }];
  });
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status.systems.length) return;
    const data = new FormData(event.currentTarget);
    try {
      const result = await api<{ room: RoomSummary }>("/api/rooms", {
        method: "POST",
        body: JSON.stringify({
          name: data.get("name"),
          system,
          characterWizardOnEntry: wizard === wizardDefault ? undefined : wizard,
          ...(base ? { configuration: { base, modules: [], resolutions: {} } } : {})
        })
      });
      onCreated(result.room);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  return (
    <Modal title="Create a room" onClose={onClose}>
      <form className="stack-form" onSubmit={submit}>
        <label>
          Room name
          <input name="name" required minLength={2} maxLength={80} autoFocus placeholder="The Moss-Covered Door" />
        </label>
        <fieldset>
          <legend>Game system</legend>
          {status.systems.length ? (
            choices.map(({ item, base: choiceBase, label }) => (
              <button
                type="button"
                key={JSON.stringify([item.id, choiceBase])}
                className={`system-choice ${system === item.id && base === choiceBase ? "selected" : ""}`}
                aria-pressed={system === item.id && base === choiceBase}
                onClick={() => {
                  if (system !== item.id) setWizard(undefined);
                  setChoice({ system: item.id, base: choiceBase });
                }}
              >
                <span>{item.glyph}</span>
                <div>
                  <strong>{label}</strong>
                  <small>{item.tagline}</small>
                </div>
              </button>
            ))
          ) : (
            <p className="form-error">
              This server has no game system yet. The Devil's Toys is the tabletop; a game system is installed into it.
              An administrator can add one under Management → Systems, and a retired system is restored from the same
              place.
            </p>
          )}
        </fieldset>
        <CharacterWizardToggle enabled={wizard ?? wizardDefault} onChange={setWizard} />
        {error && <p className="form-error">{error}</p>}
        <button className="primary-button" disabled={!status.systems.length}>
          Create room
        </button>
      </form>
    </Modal>
  );
}

function InvitationLink({ link }: { link: string }) {
  const [status, setStatus] = useState<"idle" | "copying" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("idle"), 1500);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (status === "copying") return;
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(link);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="invite-link">
      <span>Share this link once</span>
      <input value={link} readOnly aria-label="Invitation link" onClick={(event) => event.currentTarget.select()} />
      <button type="button" aria-disabled={status === "copying"} onClick={copy}>
        {status === "copied" ? (
          <>
            <Check className="invite-copy-check" size={15} aria-hidden="true" /> Copied
          </>
        ) : (
          <>
            <Copy size={15} aria-hidden="true" /> Copy link
          </>
        )}
      </button>
      <p role="status" className={status === "failed" ? "invite-copy-error" : "sr-only"}>
        {status === "copied" && "Invitation link copied."}
        {status === "failed" && "Couldn't copy the link. Select the link above and copy it manually."}
      </p>
    </div>
  );
}

export function CreatePlayer({ roomId, onClose }: { roomId: number; onClose: () => void }) {
  const [invitations, setInvitations] = useState<ManagedInvitation[]>([]);
  const [createdLink, setCreatedLink] = useState("");
  const [error, setError] = useState("");

  async function loadInvitations() {
    const result = await api<{ invitations: ManagedInvitation[] }>(`/api/rooms/${roomId}/invitations`);
    setInvitations(result.invitations);
  }

  useEffect(() => {
    loadInvitations().catch((cause: Error) => setError(cause.message));
  }, [roomId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    try {
      const result = await api<{ invitation: ManagedInvitation & { token: string } }>(
        `/api/rooms/${roomId}/invitations`,
        {
          method: "POST",
          body: JSON.stringify({ username: data.get("username") })
        }
      );
      setCreatedLink(`${window.location.origin}/invite/${result.invitation.token}`);
      form.reset();
      await loadInvitations();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function revoke(invitationId: number) {
    setError("");
    try {
      await api(`/api/rooms/${roomId}/invitations/${invitationId}`, { method: "DELETE" });
      await loadInvitations();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  return (
    <Modal title="Invite a player" onClose={onClose}>
      <form data-theme-protected="" className="stack-form" onSubmit={submit}>
        <p className="modal-intro">
          Create a private, single-use link. The player chooses their own password when they join this room.
        </p>
        <label>
          Username
          <input name="username" required minLength={2} maxLength={32} autoFocus />
        </label>
        {error && <p className="form-error">{error}</p>}
        {createdLink && <InvitationLink key={createdLink} link={createdLink} />}
        <button className="primary-button">
          <UserPlus /> Create invitation
        </button>
        {invitations.length > 0 && (
          <section className="invite-list" aria-label="Room invitations">
            <p className="eyebrow">Invitation history</p>
            {invitations.map((invitation) => (
              <div className="invite-row" key={invitation.id}>
                <div>
                  <strong>{invitation.username}</strong>
                  <small>{invitation.status}</small>
                </div>
                {invitation.status === "pending" && (
                  <button type="button" onClick={() => revoke(invitation.id)}>
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </section>
        )}
      </form>
    </Modal>
  );
}

export function RoomSettings({
  room,
  hasSupplements = false,
  optionalRules,
  isAdmin,
  onChanged,
  onDeleted,
  onThemePreview,
  onClose
}: {
  room: RoomSummary;
  hasSupplements?: boolean;
  /** What the room's system offers rather than imposes, straight from its definition. */
  optionalRules: readonly SystemOptionalRule[];
  isAdmin: boolean;
  onChanged: () => void | Promise<void>;
  onDeleted: () => void | Promise<void>;
  onThemePreview: (theme: ThemeId) => void;
  onClose: () => void;
}) {
  const [theme, setTheme] = useState(room.theme);
  const [calendarEnabled, setCalendarEnabled] = useState(room.calendarEnabled);
  const [mapNotationEnabled, setMapNotationEnabled] = useState(room.mapNotationEnabled);
  const [musicEnabled, setMusicEnabled] = useState(room.musicEnabled);
  const [showOtherRoomCharacters, setShowOtherRoomCharacters] = useState(room.showOtherRoomCharacters ?? false);
  const [wizard, setWizard] = useState(room.characterWizardOnEntry);
  const [wikiEnabled, setWikiEnabled] = useState(room.wikiEnabled);
  const [dice3dEnabled, setDice3dEnabled] = useState(Boolean(room.dice3dEnabled));
  const [dice3dTheme, setDice3dTheme] = useState(room.dice3dTheme ?? "room");
  const [rules, setRules] = useState<RoomRuleSettings>(room.rules);
  const [confirmName, setConfirmName] = useState("");
  const [error, setError] = useState("");

  // Only what this panel actually moved. A room records where it has moved a
  // rule and nothing else, so sending every switch back would record a setting
  // against rules the GM never touched — and pin them against a default the
  // system might change later, which is the one thing recording a move avoids.
  const moved = movedRules(optionalRules, room.rules, rules);

  async function save() {
    setError("");
    try {
      await api(`/api/rooms/${room.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          theme,
          calendarEnabled,
          mapNotationEnabled,
          musicEnabled,
          showOtherRoomCharacters,
          characterWizardOnEntry: wizard === room.characterWizardOnEntry ? undefined : wizard,
          wikiEnabled,
          dice3dEnabled,
          dice3dTheme,
          rules: moved
        })
      });
      await onChanged();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function setArchived(archived: boolean) {
    setError("");
    try {
      await api(`/api/rooms/${room.id}`, {
        method: "PATCH",
        body: JSON.stringify({ archived, expectedCharacterCount: room.affectedCharacterCount })
      });
      await onChanged();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  async function deleteRoom() {
    if (confirmName !== room.name) return;
    setError("");
    try {
      await api(`/api/rooms/${room.id}`, {
        method: "DELETE",
        body: JSON.stringify({ expectedCharacterCount: room.affectedCharacterCount })
      });
      await onDeleted();
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  return (
    <Modal title="Room settings" onClose={onClose}>
      <div className="settings-list">
        <div className="theme-field">
          <span>Theme</span>
          <ThemePicker
            value={theme}
            names={themeNames}
            presentation={room.dice3dPresentation}
            onChange={(nextTheme) => {
              setTheme(nextTheme);
              onThemePreview(nextTheme);
            }}
          />
        </div>
        <ThemeOptions id={theme} />
        {dice3dEnabled && (
          <div className="theme-field dice-theme-field room-dice-theme">
            <span>Dice theme</span>
            <DiceThemePicker
              value={dice3dTheme}
              roomTheme={theme}
              onChange={setDice3dTheme}
              presentation={room.dice3dPresentation}
            />
          </div>
        )}
        <p className="modal-intro">The game system is fixed as {room.system}. Themes can change at any time.</p>
        {hasSupplements && (
          <details>
            <summary>Rules supplements</summary>
            <BooksConfiguration roomId={room.id} onChanged={onChanged} />
          </details>
        )}
        <label className={`toggle-row ${calendarEnabled ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>Calendar</strong>
            <small>Show the shared in-game calendar to everyone in this room.</small>
          </span>
          <span className="toggle-control">
            <input
              type="checkbox"
              checked={calendarEnabled}
              onChange={(event) => setCalendarEnabled(event.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </label>
        <label className={`toggle-row ${mapNotationEnabled ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>Map notation</strong>
            <small>Let everyone draw, label, and mark up maps together.</small>
          </span>
          <span className="toggle-control">
            <input
              type="checkbox"
              checked={mapNotationEnabled}
              onChange={(event) => setMapNotationEnabled(event.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </label>
        <label className={`toggle-row ${musicEnabled ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>Music playback</strong>
            <small>Show shared music controls and playback to everyone in this room.</small>
          </span>
          <span className="toggle-control">
            <input type="checkbox" checked={musicEnabled} onChange={(event) => setMusicEnabled(event.target.checked)} />
            <span aria-hidden="true" />
          </span>
        </label>
        <CharacterWizardToggle enabled={wizard} onChange={setWizard} />
        <label className={`toggle-row ${showOtherRoomCharacters ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>Show characters from other rooms</strong>
            <small>
              Let members bring compatible characters from other tables. You see visiting characters once they are
              active here.
            </small>
          </span>
          <span className="toggle-control">
            <input
              type="checkbox"
              checked={showOtherRoomCharacters}
              onChange={(event) => setShowOtherRoomCharacters(event.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </label>
        <label className={`toggle-row ${wikiEnabled ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>Wiki</strong>
            <small>Show the room notebook and its shared and private pages.</small>
          </span>
          <span className="toggle-control">
            <input type="checkbox" checked={wikiEnabled} onChange={(event) => setWikiEnabled(event.target.checked)} />
            <span aria-hidden="true" />
          </span>
        </label>
        <label className={`toggle-row ${dice3dEnabled ? "enabled" : ""}`}>
          <span className="toggle-copy">
            <strong>3D dice</strong>
            <small>
              Roll dice across the table. Each person can turn animations off and choose their own dice set.
            </small>
          </span>
          <span className="toggle-control">
            <input
              type="checkbox"
              checked={dice3dEnabled}
              onChange={(event) => setDice3dEnabled(event.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </label>
        {optionalRules.map((rule) =>
          rule.required ? (
            // A switch that cannot move is a lie, so a required rule is stated
            // rather than drawn as one: this is the game the room is playing.
            <p className="modal-intro" key={rule.id}>
              <strong>{rule.label}</strong> is part of {room.systemName}
              {rule.hint ? `. ${rule.hint}` : "."}
            </p>
          ) : (
            <label className={`toggle-row ${(rules[rule.id] ?? rule.default) ? "enabled" : ""}`} key={rule.id}>
              <span className="toggle-copy">
                <strong>{rule.label}</strong>
                <small>{rule.hint ?? `An optional rule ${room.systemName} offers.`}</small>
              </span>
              <span className="toggle-control">
                <input
                  type="checkbox"
                  checked={rules[rule.id] ?? rule.default}
                  onChange={(event) => setRules((current) => ({ ...current, [rule.id]: event.target.checked }))}
                />
                <span aria-hidden="true" />
              </span>
            </label>
          )
        )}
        {error && <p className="form-error">{error}</p>}
        <button className="primary-button" onClick={save}>
          Save changes
        </button>
        {!room.archived && <p>{characterImpactMessage(room.affectedCharacterCount ?? 0, "archived")}</p>}
        {room.archived ? (
          <button className="secondary-button" onClick={() => setArchived(false)}>
            <RotateCcw size={17} /> Restore room
          </button>
        ) : (
          <button className="danger-button" onClick={() => setArchived(true)}>
            <Archive size={17} /> Archive room
          </button>
        )}
        {isAdmin && (
          <details className="danger-zone">
            <summary>Permanent deletion</summary>
            <p>{characterImpactMessage(room.affectedCharacterCount ?? 0, "deleted")}</p>
            <p>Delete this room and all of its messages, memberships, and stored room data. This cannot be undone.</p>
            <label>
              Type {room.name} to confirm
              <input value={confirmName} onChange={(event) => setConfirmName(event.target.value)} autoComplete="off" />
            </label>
            <button className="danger-button" onClick={deleteRoom} disabled={confirmName !== room.name}>
              <Trash2 size={17} /> Delete room permanently
            </button>
          </details>
        )}
      </div>
    </Modal>
  );
}

function DocumentModal({ name, onClose }: { name: string; onClose: () => void }) {
  const [content, setContent] = useState("");
  useEffect(() => {
    api<string>(`/api/project/${name}`).then(setContent);
  }, [name]);
  return (
    <Modal title={name[0].toUpperCase() + name.slice(1)} onClose={onClose} wide>
      <div className="markdown project-document">
        {name === "credits" && <ThemeCredits />}
        <RulesMarkdown markdown={content} idPrefix={`project-${name}`} />
      </div>
    </Modal>
  );
}

function Modal({
  title,
  onClose,
  children,
  wide = false,
  className = ""
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const escapeRef = useDialogEscape(onClose);
  return (
    <div
      ref={escapeRef}
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className={["modal", wide ? "modal-wide" : "", className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <p className="eyebrow">The Devil’s Toys</p>
          <h2 data-ui="window-title">{title}</h2>
          <button onClick={onClose} aria-label="Close">
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
