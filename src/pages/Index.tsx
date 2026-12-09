import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, Fragment } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { useQueries } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Activity, BarChart3, Phone, Database, MapPin, ArrowLeft, ChevronRight, ChevronLeft, SlidersHorizontal, X, Wifi, ArrowUp, History, Search, BookOpen, Users, LogOut } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import QueryEditor from "@/components/QueryEditor";
import ResultsTable from "@/components/ResultsTable";
import type { BenchmarkResult } from "@/types/benchmark";
import BenchmarkCharts from "@/components/BenchmarkCharts";
import StatsCards from "@/components/StatsCards";
import CallDetail from "@/components/CallDetail";
import DataSessionDetail from "@/components/DataSessionDetail";
import DataSessionsList from "@/components/DataSessionsList";
import { StatusCountsTable } from "@/components/StatusCountsTable";
import CallsMap from "@/components/CallsMap";
import AntennasMap from "@/components/AntennasMap";
import QueryMap from "@/components/QueryMap";
import ValidationTab from "@/components/ValidationTab";
import SummaryTab from "@/components/SummaryTab";
import HistoricTab from "@/components/HistoricTab";
import UserManualTab from "@/components/UserManualTab";
import DemoTab from "@/components/DemoTab";
import UserManagementTab from "@/components/UserManagementTab";
import { useAuth } from "@/components/auth/AuthProvider";
import { useDebouncedValue } from "@/hooks/use-debounced-value"; //καθυστερεί το fetch μεχρι να ησυχασει η επιλογη
import { useLocalStorage } from "@/hooks/use-local-storage"; //βιβλιοθηκη για αποθηκευση τιμων στο local storage του browser
import { useUrlNullableStringState, useUrlStringListState, useUrlStringState } from "@/hooks/use-url-state"; //state που ζει στο URL (shareable link), με localStorage fallback
import type { CallRecord } from "@/lib/callData";
import {
  excludeCdrPingDuplicates,
  mapCapacityLinkRowsToDataCallRows,
  mapDnsRowsToDataCallRows,
  mapInteractivityRowsToDataCallRows,
  mapOoklaRowsToDataCallRows,
  mapPing1000RowsToDataCallRows,
  replaceCdrCapacityWithRaw,
} from "@/lib/attachmentC";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  ApiClientError,
  fetchAllCalls,
  sessionValidAfterComment,
  fetchCapacityLink,
  fetchCellBandCount,
  fetchDataCalls,
  fetchDns,
  fetchInteractivity,
  fetchOokla,
  fetchPing1000,
  fetchServingBandTech,
  fetchSrvcc,
  fetchTechnologyMix,
  fetchCollectionNames,
  fetchDatabases,
  fetchLocations,
  runBenchmarkApi,
  type AllCallsRow,
  type CapacityLinkRow,
  type CellBandCountRow,
  type DataCallRow,
  type DnsRow,
  type InteractivityRow,
  type OoklaRow,
  type PingRow,
  type ServingBandTechRow,
  type SrvccRow,
  type TechnologyMixRow,
} from "@/lib/api";

// Σταθερή ταυτότητα για το "δεν ήρθε ακόμα / απέτυχε" fallback κάθε summary query.
// Module-level επίτηδες: ένα inline `?? []` θα έφτιαχνε νέο array σε κάθε render και θα
// ακύρωνε κάθε useMemo μέσα στο SummaryTab (buildVoiceTable/buildDataSections κ.λπ.).
const EMPTY_ALL_CALLS_ROWS: AllCallsRow[] = [];
const EMPTY_DATA_CALL_ROWS: DataCallRow[] = [];
const EMPTY_TECHNOLOGY_MIX_ROWS: TechnologyMixRow[] = [];
const EMPTY_SERVING_BAND_TECH_ROWS: ServingBandTechRow[] = [];
const EMPTY_CELL_BAND_COUNT_ROWS: CellBandCountRow[] = [];
const EMPTY_SRVCC_ROWS: SrvccRow[] = [];
const EMPTY_OOKLA_ROWS: OoklaRow[] = [];
const EMPTY_PING_ROWS: PingRow[] = [];
const EMPTY_INTERACTIVITY_ROWS: InteractivityRow[] = [];
const EMPTY_DNS_ROWS: DnsRow[] = [];
const EMPTY_CAPACITY_LINK_ROWS: CapacityLinkRow[] = [];

/**
 * True μόνο αν το query πραγματικά περιμένει δεδομένα (queued/fetching). Ένα
 * enabled:false query (π.χ. technology_mix/dns/interactivity/capacity_link όταν
 * summaryCompact=true) μένει isPending=true ΓΙΑ ΠΑΝΤΑ χωρίς το fetchStatus check — ποτέ
 * δεν ξεκινάει fetch, οπότε δεν "τελειώνει" ποτέ — και θα κολλούσε το "Loaded n/N" chip
 * και τα loading skeletons σε μόνιμο loading (2026-08-31, βλ. summaryCompact state).
 */
const isQueryLoading = (query: { isPending: boolean; fetchStatus: string }) =>
  query.isPending && query.fetchStatus !== "idle";

const formatApiError = (error: unknown, fallbackTitle: string) => {
  if (error instanceof ApiClientError) {
    return {
      title: `${fallbackTitle} [${error.code}]`,
      description: `${error.message} — ${error.hint}`,
    };
  }

  if (error instanceof Error) {
    return {
      title: fallbackTitle,
      description: error.message,
    };
  }

  return {
    title: fallbackTitle,
    description: "Unknown error",
  };
};

const normalizeStatus = (status: string | null | undefined): CallRecord["status"] => {
  const normalized = (status || "").toLowerCase();
  if (normalized.includes("drop")) return "dropped";
  if (normalized.includes("fail")) return "failed";
  if (normalized.includes("system release") || normalized.includes("system realase")) return "system release";
  return "completed";
};

type StatusFilterKey = "completed" | "dropped" | "failed" | "system release";

/** Οι τιμές που δέχεται το `?sub=` — ό,τι άλλο (χειρόγραφο URL) πέφτει πίσω στο "list". */
const CALLS_SUB_TABS = ["list", "detail", "data-detail"] as const;

/** Το status έρχεται και ως "system realase" (τυπογραφικό του εξαγωγέα), οπότε δεχόμαστε και τις δύο γραφές. */
const isSystemReleaseStatus = (status: string | null | undefined): boolean => {
  const normalized = (status || "").toLowerCase();
  return normalized.includes("system release") || normalized.includes("system realase");
};

const matchesStatusFilter = (status: string | null | undefined, filter: StatusFilterKey): boolean => {
  const normalized = (status || "").toLowerCase();

  if (filter === "completed") {
    return normalized.includes("completed") || normalized === "";
  }
  if (filter === "dropped") {
    return normalized.includes("drop");
  }
  if (filter === "failed") {
    return normalized.includes("fail");
  }
  return isSystemReleaseStatus(status);
};

/** Κενό κελί του πίνακα "All Calls": αχνή παύλα αντί για "N/A" σε κάθε γραμμή. */
const Empty = () => <span className="text-muted-foreground/40">—</span>;

const getAllCallsRowClass = (row: AllCallsRow): string => {
  const normalized = (row.status || "").toLowerCase();
  if (isSystemReleaseStatus(row.status)) {
    return "bg-violet-500/[0.09] hover:bg-violet-500/[0.16]";
  }
  if (row.isValid === 0) {
    return "bg-red-500/[0.10] hover:bg-red-500/[0.17]";
  }
  if (normalized.includes("drop") || normalized.includes("fail")) {
    return "bg-orange-500/[0.08] hover:bg-orange-500/[0.15]";
  }
  return "hover:bg-muted/40";
};

const getAllCallsStatusStyle = (row: AllCallsRow): { label: string; className: string } => {
  // Ίδια σειρά προτεραιότητας με το getAllCallsRowClass, ώστε το badge να μη διαφωνεί με το χρώμα της γραμμής.
  if (isSystemReleaseStatus(row.status)) {
    return { label: row.status || "System release", className: "border-violet-500/40 bg-violet-500/15 text-violet-300" };
  }
  if (row.isValid === 0) {
    return { label: "Invalid", className: "border-red-500/40 bg-red-500/15 text-red-300" };
  }

  const normalized = (row.status || "").toLowerCase();
  if (normalized.includes("drop")) {
    return { label: row.status || "Dropped", className: "border-orange-500/40 bg-orange-500/15 text-orange-300" };
  }
  if (normalized.includes("fail")) {
    return { label: row.status || "Failed", className: "border-orange-500/40 bg-orange-500/15 text-orange-300" };
  }

  return { label: row.status || "Completed", className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300" };
};

const mapAllCallsRows = (rows: AllCallsRow[]): CallRecord[] => {
  return rows.map((row, index) => {
    const status = normalizeStatus(row.status);
    const callStartTime = row.callStartTimeStamp;
    const startIso = callStartTime
      ? new Date(callStartTime).toISOString()
      : new Date().toISOString();
    const durationSeconds = row.callDuration != null ? Number(row.callDuration) : 0;
    const endIso = new Date(new Date(startIso).getTime() + durationSeconds * 1000).toISOString();

    return {
      id: `session-${row.SessionId}-${index}`,
      callId: row.SessionId,
      startTime: startIso,
      endTime: endIso,
      duration_s: durationSeconds,
      operator: "N/A",
      region: row.Location || "Unknown",
      technology: row.technology || "N/A",
      callMode: row.callMode || "N/A",
      callType: row.callType || "Session",
      status,
      setupTime_s: row.setupTime != null ? Number(row.setupTime) : null,
      avgMos: row.Avg_mos != null ? Number(row.Avg_mos) : 0,
      downloadSpeed: 0,
      uploadSpeed: 0,
      latency: 0,
      jitter: 0,
      packetLoss: 0,
      latitude: row.latitude,
      longitude: row.longitude,
      comment: row.comment,
      asideFileName: row.ASideFileName ?? null,
      events: [
        {
          timestamp: new Date().toISOString(),
          event: "Session Loaded",
          duration_ms: 0,
          status: "success",
          details: `Collection: ${row.CollectionName || "N/A"} | Latitude: ${row.latitude ?? "N/A"} | Longitude: ${row.longitude ?? "N/A"}`,
        },
      ],
    };
  });
};

const formatLocationSelectionLabel = (selectedCount: number, totalCount: number) => {
  if (totalCount === 0) return "No locations";
  if (selectedCount === 0) return `All locations (${totalCount})`;
  if (selectedCount === totalCount) return `All selected (${totalCount})`;
  return `${selectedCount} selected`;
};

// Location, SessionId, Technology, Call Mode, Call Type, Call Dir, Status, Comment,
// Setup Time, Avg MOS, Call Start Time, Call Duration, CollectionName.
// Το CollectionName (null) παίρνει ό,τι περισσεύει και σπάει σε γραμμές: στο MTWS φτάνει τους
// ~65–75 χαρακτήρες. Για να του μείνει χώρος: Comment στενό (έως 30 χαρακτήρες σε 2 γραμμές,
// αλλιώς "…"), ώρα σε μορφή "dd/mm hh:mm:ss", επικεφαλίδα "Tech" αντί για "Technology".
// Οι κλήσεις έρχονται ομαδοποιημένες ανά collection, οπότε μένει και η γραμμή-επικεφαλίδα κάθε ομάδας.
const ALL_CALLS_COLUMN_WIDTHS: (number | null)[] = [126, 108, 68, 62, 48, 44, 110, 143, 54, 48, 106, 78, null];
const ALL_CALLS_COLUMN_COUNT = ALL_CALLS_COLUMN_WIDTHS.length;
const ALL_CALLS_COLLECTION_MIN_WIDTH = 200;
const ALL_CALLS_MIN_WIDTH =
  ALL_CALLS_COLUMN_WIDTHS.reduce<number>((sum, w) => sum + (w ?? ALL_CALLS_COLLECTION_MIN_WIDTH), 0);

/**
 * Κοινό πρόθεμα / κατάληξη των ονομάτων collection, σε όρια "_" (π.χ. "MTWS_" … "_MOTORWAYS_2026H2").
 * Η λίστα των φίλτρων τα γράφει μία φορά από πάνω και κάθε γραμμή δείχνει μόνο ό,τι διαφέρει —
 * έτσι τα 18 collections του MTWS χωράνε χωρίς scroll. Το πλήρες όνομα μένει στο title.
 */
const collectionAffixes = (names: string[]): { prefix: string; suffix: string } => {
  if (names.length < 2) return { prefix: "", suffix: "" };
  let prefix = names[0];
  let suffix = names[0];
  for (const name of names.slice(1)) {
    while (prefix && !name.startsWith(prefix)) prefix = prefix.slice(0, -1);
    while (suffix && !name.endsWith(suffix)) suffix = suffix.slice(1);
  }
  prefix = prefix.includes("_") ? prefix.slice(0, prefix.lastIndexOf("_") + 1) : "";
  suffix = suffix.includes("_") ? suffix.slice(suffix.indexOf("_")) : "";
  const shortest = Math.min(...names.map((name) => name.length));
  if (prefix.length + suffix.length >= shortest) return { prefix: "", suffix: "" };
  return { prefix, suffix };
};

/** "A_B_C" → A_<wbr>B_<wbr>C: το όνομα collection σπάει και μετά από "_" (π.χ. "KIMINA_MOTORWAYS_2026H2"). */
const withUnderscoreBreaks = (text: string) =>
  text.split("_").map((part, index, parts) => (
    <Fragment key={index}>
      {part}
      {index < parts.length - 1 && (
        <>
          _<wbr />
        </>
      )}
    </Fragment>
  ));

/** Τα σχόλια δεν ξεπερνούν σχεδόν ποτέ τους 30 χαρακτήρες· αν ναι, η αρχή + "…" (ολόκληρο στο title). */
const ALL_CALLS_COMMENT_MAX = 30;
const clipComment = (comment: string): string =>
  comment.length > ALL_CALLS_COMMENT_MAX ? `${comment.slice(0, ALL_CALLS_COMMENT_MAX).trimEnd()}…` : comment;

/** "dd/mm hh:mm:ss" για τη στήλη Call Start Time — το έτος μένει στο title (formatCallStartTime). */
const formatCallStartShort = (dateStr: string | null | undefined): string | null => {
  if (!dateStr) return null;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

/** Setup Time / Avg MOS με σταθερά 2 δεκαδικά (το API δίνει 4.5 δίπλα σε 4.66) — αλλιώς ό,τι ήρθε. */
const fmtFixed2 = (value: string | number | null | undefined): string | null => {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : String(value);
};

const formatCallStartTime =(dateStr: string | null | undefined): string => {
  if (!dateStr) return "N/A";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;

  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();

  return `${h}:${m}:${s} ${day}/${month}/${year}`;
};
// μετατροπη του ονόματος του αρχείου σε ημερομηνία και ώρα για να βγαζει την γραμμη end of file οταν αλλάζει το αρχείο
type AllCallsListItem =
  | { kind: "eof"; key: string }
  | { kind: "collection"; key: string; name: string; count: number }
  | { kind: "row"; row: AllCallsRow; rowId: string };

const ALL_CALLS_DESKTOP_QUERY = "(min-width: 640px)";
const LOCATIONS_KEY_SEPARATOR = "";

/** Τα μοναδικά, ταξινομημένα locations ενός συνόλου rows (π.χ. οι συσκευές με κλήσεις). */
const distinctLocations = (rows: ReadonlyArray<{ Location?: string | null }>): string[] => {
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.Location) seen.add(row.Location);
  }
  return Array.from(seen).sort((x, y) => x.localeCompare(y));
};

const getFileDateTime = (filename: string | null | undefined): string | null => {
  if (!filename) return null;
  // Extracts the prefix matching YYYY-MM-DD-HH-mm-ss
  const match = filename.match(/^(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})/);
  return match ? match[1] : null;
};

// Αρχεία (FileList) που ξεκινούν μέσα σε αυτό το διάστημα θεωρούνται το ίδιο "run" (π.χ. Cosmote Free + Vodafone Free + Data)
const FILE_GROUP_GAP_MS = 5 * 60 * 1000;

// Εύρος αρίθμησης SessionId που καλύπτει ένα cycle (ανά location).
// Το cycle ξεκινά στο πρώτο SessionId και φτάνει μέχρι και firstId + 6
// (π.χ. ...738 → ...744), ανεξάρτητα από το πόσες sessions πέφτουν μέσα.
const DATA_CYCLE_ID_SPAN = 6;

const formatGroupTimeRange = (startMs: number, endMs: number): string => {
  const fmt = (ms: number) => {
    const d = new Date(ms);
    const day = String(d.getDate()).padStart(2, "0");
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const year = d.getFullYear();
    const h = String(d.getHours()).padStart(2, "0");
    const m = String(d.getMinutes()).padStart(2, "0");
    return `${day}/${month}/${year} ${h}:${m}`;
  };
  return startMs === endMs ? fmt(startMs) : `${fmt(startMs)} – ${fmt(endMs)}`;
};

const formatGroupDeviceCount = (callDeviceCount: number, dataDeviceCount: number): string => {
  const parts: string[] = [];
  if (callDeviceCount > 0) parts.push(`${callDeviceCount} free&gsm`);
  if (dataDeviceCount > 0) parts.push(`${dataDeviceCount} data`);
  return parts.join(" + ");
};

const ADMIN_ONLY_TABS: readonly string[] = ["demo", "users"];

const Index = () => {
  const { user: sessionUser, signOut } = useAuth();
  const [databases, setDatabases] = useState<string[]>([]);
  const [selectedDatabase, setSelectedDatabase] = useUrlStringState<string>("db", "", { storageKey: "perf-insights-selected-db" });
  const [collectionNames, setCollectionNames] = useState<string[]>([]);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [selectedCallsCollections, setSelectedCallsCollections] = useUrlStringListState("collections", [], { storageKey: "perf-insights-collections" });
  const [locations, setLocations] = useState<string[]>([]);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [selectedLocations, setSelectedLocations] = useLocalStorage<string[]>("perf-insights-locations", []);
  const [callsLoading, setCallsLoading] = useState(false);
  const [allCallsRows, setAllCallsRows] = useState<AllCallsRow[]>([]);
  const [dataCallsRows, setDataCallsRows] = useState<DataCallRow[]>([]);
  // Το ανά-band technology mix (/api/technology_mix) ΔΕΝ φορτώνεται εδώ: μόνο το SummaryTab
  // το δείχνει και το τραβάει μόνο του (summaryTechnologyMixQuery, δικό του database/collections
  // + react-query cache). Το "All Sessions" tab το ζητούσε παράλληλα και πετούσε το αποτέλεσμα —
  // ήταν το πιο αργό από τα τρία requests (~10s) και κρατούσε πίσω ολόκληρο το tab.
  // Database/collections επιλογή αποκλειστικά για το Summary tab — ΔΕΝ μοιράζεται state με το
  // selectedDatabase/selectedCallsCollections του "Edit Filters" panel / "All Calls" tab, ώστε η
  // επιλογή στο ένα tab να μην αλλάζει καθόλου το άλλο.
  const [summaryDatabase, setSummaryDatabase] = useLocalStorage<string>("perf-insights-summary-db", "");
  const [summaryCollections, setSummaryCollections] = useLocalStorage<string[]>("perf-insights-summary-collections", []);
  /**
   * Ίδιο localStorage key με το εσωτερικό `compact` state του SummaryTab (βλ. εκεί) —
   * χρειάζεται ΚΑΙ εδώ (2026-08-31) ώστε το summaryQueries useQueries παρακάτω να ξέρει αν
   * είναι Compact και να ΜΗΝ κάνει fetch technology_mix/dns/interactivity/capacity_link, που
   * σε compact πετιούνται εντελώς (δεν εμφανίζονται πουθενά — βλ. COMPACT_VOICE_ROW_ORDER/
   * COMPACT_EXCLUDED_SECTION_LABELS στο SummaryTab.tsx). Περνιέται controlled στο SummaryTab
   * (compact/onCompactChange props) ώστε να μείνει ΕΝΑ source of truth αντί δύο ασύγχρονα
   * useLocalStorage instances πάνω στο ίδιο key.
   */
  const [summaryCompact, setSummaryCompact] = useLocalStorage<boolean>("perf-insights-summary-compact", true);
  const [summaryCollectionNames, setSummaryCollectionNames] = useState<string[]>([]);
  const [summaryCollectionsLoading, setSummaryCollectionsLoading] = useState(false);
  const [dataCallsLoading, setDataCallsLoading] = useState(false);
  const [selectedDataSessionId, setSelectedDataSessionId] = useUrlNullableStringState("session");
  const [dataSessionsView, setDataSessionsView] = useLocalStorage<"flat" | "cycle">("perf-insights-data-sessions-view", "flat");
  const [callRecords, setCallRecords] = useState<CallRecord[]>([]);

  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowScrollTop(window.scrollY > 200);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const [results, setResults] = useState<BenchmarkResult[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [totalTime, setTotalTime] = useState(0);
  // Στο URL ταξιδεύει μόνο το id· το CallRecord το βρίσκουμε ξανά από τα callRecords όταν
  // φορτώσουν, ώστε ένα share link να ανοίγει το ίδιο Call Detail (και όχι άδεια οθόνη).
  const [selectedCallId, setSelectedCallId] = useUrlNullableStringState("call");
  const selectedCall = useMemo(
    () => (selectedCallId ? callRecords.find((call) => String(call.callId) === selectedCallId) ?? null : null),
    [callRecords, selectedCallId]
  );
  const [activeTab, setActiveTab] = useUrlStringState<string>("tab", "queries", { storageKey: "perf-insights-active-tab" });
  // Τα tabs Demo/Users είναι μόνο για admin· ένας απλός χρήστης που έχει αποθηκευμένο/URL tab=demo δεν πρέπει να μένει σε κενή σελίδα.
  useEffect(() => {
    if (!sessionUser?.is_admin && ADMIN_ONLY_TABS.includes(activeTab)) setActiveTab("queries");
  }, [sessionUser?.is_admin, activeTab, setActiveTab]);

  // Το ύψος του sticky header δημοσιεύεται ως CSS variable, ώστε ό,τι άλλο κολλάει στην
  // κορυφή (π.χ. το καρφιτσωμένο διάγραμμα σήματος στο Call Detail) να ξεκινά ακριβώς από
  // κάτω του αντί να μαντεύει σταθερό offset — το header ψηλώνει με τα active-filter chips.
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = headerRef.current;
    if (!element) return;
    const publish = () =>
      document.documentElement.style.setProperty("--app-header-height", `${Math.round(element.getBoundingClientRect().height)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // "Call Detail" and "Data Detail" live as a sub-navbar inside the "All Calls" tab
  const [callsSubTab, setCallsSubTab] = useUrlStringState<"list" | "detail" | "data-detail">("sub", "list", { allowed: CALLS_SUB_TABS });

  // Σχόλιο αποθηκεύτηκε στο Call Detail: το backend έγραψε μαζί και το Sessions.Valid, οπότε
  // ενημερώνουμε τη γραμμή στη λίστα (σχόλιο + Valid/Invalid χρώμα/badge/φίλτρο) και το
  // CallRecord του Call Detail — στο «Πίσω» η λίστα είναι ήδη σωστή, χωρίς refetch.
  const handleCommentSaved = useCallback((sessionId: string, comment: string) => {
    const isValid = sessionValidAfterComment(comment);
    setAllCallsRows((rows) => rows.map((row) =>
      String(row.SessionId) === String(sessionId) ? { ...row, comment, isValid } : row
    ));
    setCallRecords((records) => records.map((record) =>
      String(record.callId) === String(sessionId) ? { ...record, comment } : record
    ));
  }, []);

  const openCallDetail = (record: CallRecord) => {
    setSelectedCallId(String(record.callId));
    setActiveTab("calls");
    setCallsSubTab("detail");
  };

  const openDataSessionDetail = (sessionId: string) => {
    setSelectedDataSessionId(sessionId);
    setActiveTab("calls");
    setCallsSubTab("data-detail");
  };
  const [sessionValidFilter, setSessionValidFilter] = useState<"all" | "1" | "0">("all");
  const [statusFilters, setStatusFilters] = useState<StatusFilterKey[]>([]);
  const [lastClickedRowId, setLastClickedRowId] = useState<string | null>(null);
  const [showFilterPanel, setShowFilterPanel] = useState(false);
  const [listFiltersCollapsed, setListFiltersCollapsed] = useState(false);
  const [locationTableFilter, setLocationTableFilter] = useState<string[]>([]);
  // Το «Voice» είναι το προεπιλεγμένο location φίλτρο στην εκκίνηση (όχι το «All»).
  // Εφαρμόζεται μία φορά ανά (database + collections) και μόνο αν ο χρήστης δεν έχει
  // πειράξει το φίλτρο — βλ. effect μετά το locationGroups.
  const locationFilterTouchedRef = useRef(false);
  const voiceDefaultKeyRef = useRef<string | null>(null);
  const [selectedFileGroupIds, setSelectedFileGroupIds] = useState<string[]>([]);
  /** Free-text search πάνω στο "All Calls" table — φιλτράρει σε Location/SessionId/
   * Technology/Call Mode/Call Type/Call Dir/Status/Comment/CollectionName (βλ.
   * filteredAllCallsRows). Ανεξάρτητο από τα υπόλοιπα structured filters (status/valid/
   * location/file group) — combine με AND, ίδιο idiom με τα υπόλοιπα φίλτρα εκεί. */
  const [allCallsSearch, setAllCallsSearch] = useState("");

  const toggleCollection = (collectionName: string) => {
    setSelectedCallsCollections((prev) =>
      prev.includes(collectionName)
        ? prev.filter((item) => item !== collectionName)
        : [...prev, collectionName]
    );
  };

  const selectAllCollections = () => {
    setSelectedCallsCollections(collectionNames);
  };

  const clearCollectionSelection = () => {
    setSelectedCallsCollections([]);
  };

  // Summary tab: ίδιο μοτίβο με toggleCollection/selectAllCollections/clearCollectionSelection
  // παραπάνω, αλλά πάνω στο δικό του, ανεξάρτητο summaryCollections state.
  const toggleSummaryCollection = (collectionName: string) => {
    setSummaryCollections((prev) =>
      prev.includes(collectionName)
        ? prev.filter((item) => item !== collectionName)
        : [...prev, collectionName]
    );
  };

  const selectAllSummaryCollections = () => {
    setSummaryCollections(summaryCollectionNames);
  };

  const clearSummaryCollectionSelection = () => {
    setSummaryCollections([]);
  };

  const handleSummaryDatabaseChange = (newDb: string) => {
    setSummaryDatabase(newDb);
    setSummaryCollections([]);
  };

  const toggleLocation = (locationName: string) => {
    setSelectedLocations((prev) =>
      prev.includes(locationName)
        ? prev.filter((item) => item !== locationName)
        : [...prev, locationName],
    );
  };

  const selectAllLocations = () => {
    setSelectedLocations(locations);
  };

  const clearLocationSelection = () => {
    // Empty selection means "all locations" for backend filtering.
    setSelectedLocations([]);
  };

  const toggleStatusFilter = (filter: StatusFilterKey) => {
    setStatusFilters((prev) =>
      prev.includes(filter)
        ? prev.filter((item) => item !== filter)
        : [...prev, filter],
    );
  };

  const toggleLocationTableFilter = (loc: string) => {
    locationFilterTouchedRef.current = true;
    setLocationTableFilter((prev) =>
      prev.includes(loc) ? prev.filter((l) => l !== loc) : [...prev, loc],
    );
  };

  const showAllLocations = () => {
    locationFilterTouchedRef.current = true;
    setLocationTableFilter([]);
  };

  const toggleLocationGroup = (groupLocs: string[]) => {
    locationFilterTouchedRef.current = true;
    const allActive = groupLocs.every((l) => locationTableFilter.includes(l));
    if (allActive) {
      setLocationTableFilter((prev) => prev.filter((l) => !groupLocs.includes(l)));
    } else {
      setLocationTableFilter((prev) => [...new Set([...prev, ...groupLocs])]);
    }
  };

  const toggleFileGroup = (groupId: string) => {
    setSelectedFileGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  };

  const clearCallsFilters = () => {
    setSelectedDatabase("");
    setSelectedCallsCollections([]);
    setSelectedLocations([]);
    setSessionValidFilter("all");
    setStatusFilters([]);
    setLocationTableFilter([]);
    locationFilterTouchedRef.current = false;
    voiceDefaultKeyRef.current = null;
    setSelectedFileGroupIds([]);
  };

  const handleDatabaseChange = (newDb: string) => {
    setSelectedDatabase(newDb);
    setSelectedCallsCollections([]);
    setSelectedLocations([]);
    setSessionValidFilter("all");
    setStatusFilters([]);
    setLocationTableFilter([]);
    locationFilterTouchedRef.current = false;
    voiceDefaultKeyRef.current = null;
    setSelectedFileGroupIds([]);
    setLocations([]);
    setAllCallsRows([]);
    setCallRecords([]);
    setSelectedCallId(null);
  };

  useEffect(() => {
    const loadDatabases = async () => {
      try {
        const dbs = await fetchDatabases();
        setDatabases(dbs);
      } catch (err: any) {
        console.error("Failed to fetch databases:", err);
        const toastError = formatApiError(err, "Database Connection Error");
        toast({
          title: toastError.title,
          description: toastError.description,
          variant: "destructive",
        });
      }
    };

    loadDatabases();
  }, []);

  useEffect(() => {
    const loadCollections = async () => {
      if (!selectedDatabase) {
        setCollectionNames([]);
        return;
      }

      setCollectionsLoading(true);

      try {
        const names = await fetchCollectionNames(selectedDatabase);
        setCollectionNames(names);
      } catch (err: any) {
        console.error("Failed to fetch collections:", err);
        setCollectionNames([]);
        const toastError = formatApiError(err, "Collections Fetch Failed");
        toast({
          title: toastError.title,
          description: toastError.description,
          variant: "destructive",
        });
      } finally {
        setCollectionsLoading(false);
      }
    };

    loadCollections();
  }, [selectedDatabase]);

  // Summary tab: ίδιο fetch με το loadCollections παραπάνω, αλλά κλειδωμένο στο summaryDatabase
  // (ανεξάρτητο από το selectedDatabase του "Edit Filters" panel).
  useEffect(() => {
    const loadSummaryCollections = async () => {
      if (!summaryDatabase) {
        setSummaryCollectionNames([]);
        return;
      }

      setSummaryCollectionsLoading(true);

      try {
        const names = await fetchCollectionNames(summaryDatabase);
        setSummaryCollectionNames(names);
      } catch (err: any) {
        console.error("Failed to fetch summary collections:", err);
        setSummaryCollectionNames([]);
      } finally {
        setSummaryCollectionsLoading(false);
      }
    };

    loadSummaryCollections();
  }, [summaryDatabase]);

  useEffect(() => {
    const loadLocations = async () => {
      if (!selectedDatabase || selectedCallsCollections.length === 0) {
        setLocations([]);
        setSelectedLocations([]);
        return;
      }

      setLocationsLoading(true);

      try {
        const names = await fetchLocations(selectedDatabase, selectedCallsCollections);
        setLocations(names);
        setSelectedLocations((prev) => prev.filter((name) => names.includes(name)));
      } catch (err: any) {
        console.error("Failed to fetch locations:", err);
        setLocations([]);
        setSelectedLocations([]);
        const toastError = formatApiError(err, "Locations Fetch Failed");
        toast({
          title: toastError.title,
          description: toastError.description,
          variant: "destructive",
        });
      } finally {
        setLocationsLoading(false);
      }
    };

    loadLocations();
  }, [selectedDatabase, selectedCallsCollections]);

  // Τα locations που στέλνονται στο API. Σαν string key ώστε το effect να ξανατρέχει ΜΟΝΟ όταν
  // αλλάζει πραγματικά η λίστα — όχι κάθε φορά που φτάνει το /api/locations (προηγουμένως το
  // `locations` στα deps έδινε διπλό /api/calls + /api/data_calls και διπλασίαζε το φορτίο στο backend).
  const effectiveLocationsKey =
    selectedLocations.length === 0 || selectedLocations.length === locations.length
      ? ""
      : selectedLocations.join(LOCATIONS_KEY_SEPARATOR);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const loadAll = async () => {
      if (!selectedDatabase || selectedCallsCollections.length === 0) {
        setAllCallsRows([]);
        setCallRecords([]);
        setSelectedCallId(null);
        setDataCallsRows([]);
        return;
      }

      const effectiveLocations = effectiveLocationsKey ? effectiveLocationsKey.split(LOCATIONS_KEY_SEPARATOR) : [];

      setCallsLoading(true);
      setDataCallsLoading(true);

      const [voiceResult, dataResult] = await Promise.allSettled([
        fetchAllCalls(selectedDatabase, selectedCallsCollections, effectiveLocations, { signal: controller.signal }),
        fetchDataCalls(selectedDatabase, selectedCallsCollections, effectiveLocations, { signal: controller.signal }),
      ]);

      // Νεότερο run (άλλα φίλτρα / unmount) έχει αναλάβει: δεν γράφουμε παλιά αποτελέσματα.
      if (cancelled) return;

      if (voiceResult.status === "fulfilled") {
        const records = mapAllCallsRows(voiceResult.value);
        setAllCallsRows(voiceResult.value);
        setCallRecords(records);
        // Προεπιλογή «Voice»: μπαίνει στο ΙΔΙΟ batch με τα rows, ώστε να μην αποδοθεί ποτέ
        // (ούτε για ένα frame) η πλήρης data λίστα πριν εφαρμοστεί το φίλτρο.
        const defaultKey = `${selectedDatabase}|${selectedCallsCollections.join(",")}`;
        if (!locationFilterTouchedRef.current && voiceDefaultKeyRef.current !== defaultKey) {
          const voiceLocs = distinctLocations(voiceResult.value);
          if (voiceLocs.length > 0) {
            voiceDefaultKeyRef.current = defaultKey;
            setLocationTableFilter(voiceLocs);
          }
        }
        // Το selectedCall προκύπτει derived από τα callRecords (βλ. useMemo πάνω), οπότε δεν
        // χρειάζεται συγχρονισμός εδώ: όσο η κλήση υπάρχει στα νέα αποτελέσματα το Call Detail
        // μένει ανοιχτό — αν την έκοψαν τα φίλτρα, γίνεται από μόνο του null.
      } else {
        console.error("Failed to fetch voice calls:", voiceResult.reason);
        setAllCallsRows([]);
        setCallRecords([]);
        setSelectedCallId(null);
        const toastError = formatApiError(voiceResult.reason, "All Calls Fetch Failed");
        toast({ title: toastError.title, description: toastError.description, variant: "destructive" });
      }

      if (dataResult.status === "fulfilled") {
        setDataCallsRows(dataResult.value);
      } else {
        console.error("Failed to fetch data calls:", dataResult.reason);
        setDataCallsRows([]);
      }

      setCallsLoading(false);
      setDataCallsLoading(false);
    };

    loadAll();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedDatabase, selectedCallsCollections, effectiveLocationsKey]);

  // Summary tab: δικό του database/collections (summaryDatabase/summaryCollections, καθόλου σχέση με
  // selectedDatabase/selectedCallsCollections) και ΠΑΝΤΑ effectiveLocations = [] (όλα τα locations).
  // Έτσι δεν ξαναφορτώνει ποτέ όταν αλλάζει κάτι στο "Edit Filters" panel / "All Calls" tab.
  //
  // 10 ΞΕΧΩΡΙΣΤΑ queries, όχι ένα await Promise.allSettled([...]): έτσι κάθε πηγή βάφει το
  // δικό της κομμάτι του SummaryTab μόλις γυρίσει, αντί να περιμένουν όλες την πιο αργή
  // (το /api/srvcc είναι 3 γραμμές, το /api/calls/ping_1000 χιλιάδες). Το react-query
  // δίνει επιπλέον cache ανά (database, collections) και race-safety στη γρήγορη αλλαγή
  // επιλογής — δεν μπορεί παλιό response να γράψει πάνω σε νεότερο.
  /**
   * ΤΑ QUERIES ΚΡΕΜΟΝΤΑΙ ΑΠΟ ΑΥΤΟ, ΟΧΙ ΑΠΟ ΤΟ summaryCollections. Κάθε κλικ σε checkbox
   * άλλαζε αμέσως το queryKey και έστελνε 11 νέα βαριά SQL queries· τα προηγούμενα ΔΕΝ
   * σταματούσαν (ο SQL Server τα τελειώνει ό,τι κι αν κάνει ο browser), οπότε το
   * "Select all" πάνω σε 20 collections έριχνε ~220 queries στον server και ό,τι
   * προλάβαινε τελείωνε — από εκεί έρχονταν τα timeouts. Με 600ms ησυχία πριν το fetch,
   * ένα πέρασμα επιλογών = ένα κύμα από 11 queries.
   */
  const summaryCollectionsForQuery = useDebouncedValue(summaryCollections, 600);
  /** True όσο ο χρήστης ακόμα κλικάρει — τα skeletons πρέπει να μένουν ορατά. */
  const summarySelectionSettling = summaryCollections !== summaryCollectionsForQuery;
  const summaryEnabled = Boolean(summaryDatabase) && summaryCollectionsForQuery.length > 0;
  // Ταξινομημένα collections μέσα στο key: αλλαγή σειράς δεν είναι αλλαγή dataset.
  const summaryCollectionsKey = useMemo(() => [...summaryCollectionsForQuery].sort(), [summaryCollectionsForQuery]);

  const summaryQueries = useQueries({
    queries: [
      {
        queryKey: ["summary", "calls", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchAllCalls(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled,
      },
      {
        queryKey: ["summary", "dataCalls", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchDataCalls(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled,
      },
      {
        // "Technology mix" row δεν είναι στο COMPACT_VOICE_ROW_ORDER — άχρηστο σε compact
        // (βλ. σχόλιο στο summaryCompact state).
        queryKey: ["summary", "technologyMix", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchTechnologyMix(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled && !summaryCompact,
      },
      {
        queryKey: ["summary", "servingBandTech", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchServingBandTech(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled,
      },
      {
        queryKey: ["summary", "cellBandCount", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchCellBandCount(summaryDatabase, summaryCollectionsForQuery, { signal }),
        enabled: summaryEnabled,
      },
      {
        queryKey: ["summary", "srvcc", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchSrvcc(summaryDatabase, summaryCollectionsForQuery, { signal }),
        enabled: summaryEnabled,
      },
      {
        queryKey: ["summary", "ookla", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchOokla(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled,
      },
      {
        queryKey: ["summary", "ping1000", summaryDatabase, summaryCollectionsKey],
        // aggregate=true: το Summary θέλει μόνο Total/Success Rate/Mean RTT ανά operator
        // & packet size. Τα raw packets ήταν 63k γραμμές / ~20 MB ανά βάση και πάγωναν
        // τον browser — βλ. fetchPing1000.
        queryFn: ({ signal }) => fetchPing1000(summaryDatabase, summaryCollectionsForQuery, [], { signal }, true),
        enabled: summaryEnabled,
      },
      {
        // "Interactivity (eGaming)" section καταργείται εντελώς σε compact (βλ.
        // COMPACT_EXCLUDED_SECTION_LABELS στο SummaryTab.tsx) — άχρηστο fetch.
        queryKey: ["summary", "interactivity", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchInteractivity(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled && !summaryCompact,
      },
      {
        // "DNS Resolution" section, ίδιο σκεπτικό.
        queryKey: ["summary", "dns", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchDns(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled && !summaryCompact,
      },
      {
        // Πηγή ΚΑΙ του κύριου Capacity DL/UL (compact + full, βλ. replaceCdrCapacityWithRaw)
        // ΚΑΙ του (grx)/(akamai) breakdown (Full-only) — άρα χρειάζεται και σε compact.
        queryKey: ["summary", "capacityLink", summaryDatabase, summaryCollectionsKey],
        queryFn: ({ signal }) => fetchCapacityLink(summaryDatabase, summaryCollectionsForQuery, [], { signal }),
        enabled: summaryEnabled,
      },
    ],
  });

  const [
    summaryVoiceQuery,
    summaryDataQuery,
    summaryTechnologyMixQuery,
    summaryServingBandTechQuery,
    summaryCellBandCountQuery,
    summarySrvccQuery,
    summaryOoklaQuery,
    summaryPing1000Query,
    summaryInteractivityQuery,
    summaryDnsQuery,
    summaryCapacityLinkQuery,
  ] = summaryQueries;

  // Καμία αποτυχία δεν βγάζει toast — ίδιο σκεπτικό με πριν: το SummaryTab υποβαθμίζεται
  // σιωπηλά (το block που λείπει απλά δεν εμφανίζεται / δείχνει "—") αντί να διακόψει τη
  // σελίδα. Τα module-level EMPTY_* κρατάνε σταθερή ταυτότητα πίνακα ανάμεσα στα renders:
  // ένα inline `?? []` θα έφτιαχνε νέο array κάθε φορά και θα ακύρωνε κάθε useMemo μέσα
  // στο SummaryTab.
  const summaryAllCallsRows = summaryVoiceQuery.data ?? EMPTY_ALL_CALLS_ROWS;
  const summaryDataCallsRows = summaryDataQuery.data ?? EMPTY_DATA_CALL_ROWS;
  const summaryTechnologyMixRows = summaryTechnologyMixQuery.data ?? EMPTY_TECHNOLOGY_MIX_ROWS;
  const summaryServingBandTechRows = summaryServingBandTechQuery.data ?? EMPTY_SERVING_BAND_TECH_ROWS;
  const summaryCellBandCountRows = summaryCellBandCountQuery.data ?? EMPTY_CELL_BAND_COUNT_ROWS;
  const summarySrvccRows = summarySrvccQuery.data ?? EMPTY_SRVCC_ROWS;
  const summaryOoklaRows = summaryOoklaQuery.data ?? EMPTY_OOKLA_ROWS;
  const summaryPing1000Rows = summaryPing1000Query.data ?? EMPTY_PING_ROWS;
  const summaryInteractivityRows = summaryInteractivityQuery.data ?? EMPTY_INTERACTIVITY_ROWS;
  const summaryDnsRows = summaryDnsQuery.data ?? EMPTY_DNS_ROWS;
  const summaryCapacityLinkRows = summaryCapacityLinkQuery.data ?? EMPTY_CAPACITY_LINK_ROWS;

  /**
   * Ποιο κομμάτι του SummaryTab περιμένει ακόμα τα δικά του δεδομένα. Τα PS Data sections
   * χτίζονται από 6 πηγές μαζί (data_calls + ookla + ping_1000 + interactivity + dns +
   * capacity_link), οπότε το `data` είναι pending όσο έστω μία από αυτές τρέχει — αλλιώς
   * ο πίνακας θα εμφανιζόταν μισός σαν να ήταν πλήρης.
   */
  // Όσο τρέχει το debounce window (summarySelectionSettling) τα queries ΔΕΝ έχουν ξεκινήσει
  // ακόμα για τη νέα επιλογή, οπότε χωρίς αυτό ο πίνακας θα έδειχνε τα ΠΑΛΙΑ δεδομένα σαν
  // τελειωμένα για ~600ms μετά το κλικ.
  const voicePending = summarySelectionSettling || (summaryEnabled && summaryVoiceQuery.isPending);
  const dataPending =
    summarySelectionSettling ||
    (summaryEnabled &&
      [
        summaryDataQuery,
        summaryOoklaQuery,
        summaryPing1000Query,
        summaryInteractivityQuery,
        summaryDnsQuery,
        summaryCapacityLinkQuery,
      ].some((query) => isQueryLoading(query)));
  const technologyMixPending = summarySelectionSettling || (summaryEnabled && isQueryLoading(summaryTechnologyMixQuery));
  const servingBandTechPending = summarySelectionSettling || (summaryEnabled && summaryServingBandTechQuery.isPending);
  const summarySourcesDone = summarySelectionSettling
    ? 0
    : summaryEnabled
      ? summaryQueries.filter((query) => !isQueryLoading(query)).length
      : summaryQueries.length;
  /**
   * Πόσες πηγές τα παράτησαν (timeout/δίκτυο/SQL error). Το SummaryTab το δείχνει σαν chip
   * με Retry αντί να υποβαθμίζεται σιωπηλά — πριν, μια πηγή που έκανε timeout φαινόταν
   * ίδια με "δεν υπάρχουν δεδομένα".
   */
  const summarySourcesFailed = summaryEnabled ? summaryQueries.filter((query) => query.isError).length : 0;
  const retrySummarySources = useCallback(() => {
    for (const query of summaryQueries) {
      if (query.isError) void query.refetch();
    }
  }, [summaryQueries]);

  // Memo σε primitives (όχι στο summaryQueries array, που αλλάζει ταυτότητα κάθε render)
  // ώστε το prop να μένει σταθερό όσο δεν αλλάζει πραγματικά κάποιο loading state.
  const summaryLoading = useMemo(
    () => ({
      voice: voicePending,
      data: dataPending,
      technologyMix: technologyMixPending,
      servingBandTech: servingBandTechPending,
      done: summarySourcesDone,
      totalSources: summaryQueries.length,
      failed: summarySourcesFailed,
    }),
    [
      voicePending,
      dataPending,
      technologyMixPending,
      servingBandTechPending,
      summarySourcesDone,
      summaryQueries.length,
      summarySourcesFailed,
    ],
  );

  // "Ookla DL"/"Ookla UL" (mapOoklaRowsToDataCallRows), "Ping 40"/"Ping 800"/"Ping 1000"
  // (mapPing1000RowsToDataCallRows), "Interactivity" (mapInteractivityRowsToDataCallRows),
  // "DNS" (mapDnsRowsToDataCallRows) και "Capacity grx"/"Capacity akamai"
  // (mapCapacityLinkRowsToDataCallRows — ΕΠΙΠΛΕΟΝ breakdown δίπλα στο κύριο "Capacity",
  // όχι υποκατάστατο, βλ. σχόλιο εκεί) μπαίνουν στο ίδιο DataCallRow[] που τροφοδοτεί το
  // SummaryTab's buildDataSections — έτσι εμφανίζονται σαν ακόμα PS Data sections χωρίς
  // να αγγίξουμε καθόλου το SummaryTab. excludeCdrPingDuplicates βγάζει τα παλιά "ICMP
  // Ping 40"/"ICMP Ping 800" (CDRCombined) από το summaryDataCallsRows πρώτα — το
  // /api/ping_1000 είναι πλέον η ΜΟΝΗ πηγή και για τα δύο (βλ. mapPing1000RowsToDataCallRows),
  // αλλιώς θα μετρούσαν διπλά. Ίδιο για το κύριο Capacity: replaceCdrCapacityWithRaw
  // αντικαθιστά τα CDRCombined "Capacity" rows με τα raw /api/capacity_link (grx+akamai).
  const summaryDataCallsWithOokla = useMemo(
    () => [
      ...replaceCdrCapacityWithRaw(excludeCdrPingDuplicates(summaryDataCallsRows), summaryCapacityLinkRows),
      ...mapOoklaRowsToDataCallRows(summaryOoklaRows),
      ...mapPing1000RowsToDataCallRows(summaryPing1000Rows),
      ...mapInteractivityRowsToDataCallRows(summaryInteractivityRows),
      ...mapDnsRowsToDataCallRows(summaryDnsRows),
      ...mapCapacityLinkRowsToDataCallRows(summaryCapacityLinkRows),
    ],
    [
      summaryDataCallsRows,
      summaryOoklaRows,
      summaryPing1000Rows,
      summaryInteractivityRows,
      summaryDnsRows,
      summaryCapacityLinkRows,
    ],
  );

  const handleRunQueries = async (queries: string[]) => {
    if (!selectedDatabase) return;

    setIsRunning(true);
    setResults([]);

    try {
      const { results: newResults, totalTime: time } = await runBenchmarkApi(selectedDatabase, queries);
      setResults(newResults);
      setTotalTime(time);
      toast({ title: "Benchmark Complete", description: `${newResults.length} queries executed in ${time}ms` });
    } catch (err: any) {
      console.error("Benchmark error:", err);
      const toastError = formatApiError(err, "Benchmark Failed");
      toast({
        title: toastError.title,
        description: toastError.description,
        variant: "destructive",
      });
    } finally {
      setIsRunning(false);
    }
  };
  // Ομαδοποιεί voice calls + data sessions σε "runs" με βάση το διάστημα [start, end] τους:
  // τα data session files συνήθως ξεκινούν λίγο αργότερα από τα voice calls της ίδιας τοποθεσίας,
  // αλλά τελειώνουν περίπου την ίδια στιγμή — γι' αυτό συγκρίνουμε με το end (όχι μόνο το start)
  // του cluster, ώστε ένα αρχείο που ξεκινά ενώ το cluster είναι ακόμα "ενεργό" να μπαίνει στο ίδιο group.
  const fileGroups = useMemo(() => {
    type Interval = { kind: "voice" | "data"; sessionId: string; location: string; start: number; end: number };
    const intervals: Interval[] = [];

    for (const row of allCallsRows) {
      if (!row.callStartTimeStamp) continue;
      const start = new Date(row.callStartTimeStamp).getTime();
      if (Number.isNaN(start)) continue;
      const durationMs = row.callDuration != null && !Number.isNaN(Number(row.callDuration))
        ? Number(row.callDuration) * 1000
        : 0;
      intervals.push({ kind: "voice", sessionId: row.SessionId, location: row.Location || "Unknown", start, end: start + durationMs });
    }

    // Ένα data session αποτελείται από πολλά test rows (ping/throughput/youtube κλπ) με διαδοχικά
    // timestamps — το πραγματικό διάστημα του αρχείου είναι από το πρώτο μέχρι το τελευταίο test.
    const dataSessionRanges = new Map<string, { location: string; start: number; end: number }>();
    for (const row of dataCallsRows) {
      if (!row.callStartTimeStamp) continue;
      const t = new Date(row.callStartTimeStamp).getTime();
      if (Number.isNaN(t)) continue;
      // SessionId έρχεται ως number από το backend (BIGINT) — το κάνουμε String() ώστε να ταιριάζει
      // με τα keys του groupedDataSessions (που κάνει String(row.SessionId)) αλλιώς το Set.has() αποτυγχάνει πάντα.
      const sessionKey = String(row.SessionId);
      const existing = dataSessionRanges.get(sessionKey);
      if (!existing) {
        dataSessionRanges.set(sessionKey, { location: row.Location || "Unknown", start: t, end: t });
      } else {
        existing.start = Math.min(existing.start, t);
        existing.end = Math.max(existing.end, t);
      }
    }
    for (const [sessionId, range] of dataSessionRanges) {
      intervals.push({ kind: "data", sessionId, location: range.location, start: range.start, end: range.end });
    }

    intervals.sort((a, b) => a.start - b.start);

    const clusters: Interval[][] = [];
    let clusterEnd = -Infinity;
    for (const interval of intervals) {
      const lastCluster = clusters[clusters.length - 1];
      if (lastCluster && interval.start - clusterEnd <= FILE_GROUP_GAP_MS) {
        lastCluster.push(interval);
        clusterEnd = Math.max(clusterEnd, interval.end);
      } else {
        clusters.push([interval]);
        clusterEnd = interval.end;
      }
    }

    return clusters.map((cluster, index) => ({
      id: `group-${index + 1}`,
      start: Math.min(...cluster.map((i) => i.start)),
      end: Math.max(...cluster.map((i) => i.end)),
      locations: [...new Set(cluster.map((i) => i.location))].sort(),
      callDeviceCount: new Set(cluster.filter((i) => i.kind === "voice").map((i) => i.location)).size,
      dataDeviceCount: new Set(cluster.filter((i) => i.kind === "data").map((i) => i.location)).size,
      voiceSessionIds: new Set(cluster.filter((i) => i.kind === "voice").map((i) => i.sessionId)),
      dataSessionIds: new Set(cluster.filter((i) => i.kind === "data").map((i) => i.sessionId)),
    }));
  }, [allCallsRows, dataCallsRows]);

  const selectedFileGroupSessionIds = useMemo(() => {
    if (selectedFileGroupIds.length === 0) return null;
    const voiceIds = new Set<string>();
    const dataIds = new Set<string>();
    for (const group of fileGroups) {
      if (!selectedFileGroupIds.includes(group.id)) continue;
      group.voiceSessionIds.forEach((id) => voiceIds.add(id));
      group.dataSessionIds.forEach((id) => dataIds.add(id));
    }
    return { voiceIds, dataIds };
  }, [fileGroups, selectedFileGroupIds]);

  const allCallsSearchQuery = allCallsSearch.trim().toLowerCase();

  const filteredAllCallsRows = useMemo(() => {
    return allCallsRows.filter((row) => {
      // Filter by session valid
      if (sessionValidFilter === "1" && row.isValid !== 1) return false;
      // Το «Invalid» δείχνει ό,τι βγαίνει με κόκκινο badge — οι System Release είναι κι αυτές isValid=0,
      // αλλά έχουν δικό τους (μωβ) badge και δικό τους φίλτρο status, οπότε δεν μπαίνουν εδώ.
      if (sessionValidFilter === "0" && (row.isValid !== 0 || isSystemReleaseStatus(row.status))) return false;

      // Filter by status
      if (statusFilters.length > 0) {
        const hasMatchingStatus = statusFilters.some((filter) =>
          matchesStatusFilter(row.status, filter),
        );
        if (!hasMatchingStatus) return false;
      }

      // Filter by location chips (Data / Voice) — ίδιο φίλτρο με τη data λίστα.
      if (locationTableFilter.length > 0 && !locationTableFilter.includes(row.Location ?? "")) return false;

      // Filter by file group (time-clustered run)
      if (selectedFileGroupSessionIds && !selectedFileGroupSessionIds.voiceIds.has(row.SessionId)) return false;

      // Free-text search across the columns shown in the table
      if (allCallsSearchQuery) {
        const haystack = [
          row.Location,
          row.SessionId,
          row.technology,
          row.callMode,
          row.callType,
          row.callDir,
          row.status,
          row.comment,
          row.CollectionName,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(allCallsSearchQuery)) return false;
      }

      return true;
    });
  }, [allCallsRows, sessionValidFilter, statusFilters, locationTableFilter, selectedFileGroupSessionIds, allCallsSearchQuery]);

  // ── Virtualization του "All Calls": στο DOM μπαίνουν μόνο οι ορατές γραμμές. ──
  // Τα items περιλαμβάνουν και τις γραμμές "End of File" ως ξεχωριστά στοιχεία.
  const allCallsItems = useMemo<AllCallsListItem[]>(() => {
    const showEndOfFile = statusFilters.length === 0 && sessionValidFilter !== "0";
    const items: AllCallsListItem[] = [];
    // Πόσες συνεχόμενες γραμμές έχει κάθε ομάδα collection (για την επικεφαλίδα της).
    const runLength = new Map<number, number>();
    let runStart = 0;
    filteredAllCallsRows.forEach((row, idx) => {
      if (idx > 0 && (row.CollectionName ?? "") !== (filteredAllCallsRows[idx - 1].CollectionName ?? "")) runStart = idx;
      runLength.set(runStart, (runLength.get(runStart) ?? 0) + 1);
    });
    let prevFileTime: string | null = null;
    filteredAllCallsRows.forEach((row, idx) => {
      const currentFileTime = getFileDateTime(row.ASideFileName);
      const newCollection = idx === 0 || (row.CollectionName ?? "") !== (filteredAllCallsRows[idx - 1].CollectionName ?? "");
      if (newCollection) {
        // Η επικεφαλίδα της ομάδας σημαίνει ήδη αλλαγή αρχείου — χωρίς επιπλέον "End of File".
        items.push({
          kind: "collection",
          key: `collection-${row.SessionId}-${idx}`,
          name: row.CollectionName ?? "No collection",
          count: runLength.get(idx) ?? 0,
        });
      } else if (showEndOfFile && idx > 0 && prevFileTime !== null && currentFileTime !== null && prevFileTime !== currentFileTime) {
        items.push({ kind: "eof", key: `eof-${row.SessionId}-${idx}` });
      }
      items.push({ kind: "row", row, rowId: `call-row-${row.SessionId}-${idx}` });
      prevFileTime = currentFileTime;
    });
    return items;
  }, [filteredAllCallsRows, statusFilters, sessionValidFilter]);

  const [isDesktopList, setIsDesktopList] = useState(
    () => typeof window === "undefined" || window.matchMedia(ALL_CALLS_DESKTOP_QUERY).matches,
  );
  useEffect(() => {
    const mq = window.matchMedia(ALL_CALLS_DESKTOP_QUERY);
    const onChange = () => setIsDesktopList(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const allCallsListRef = useRef<HTMLDivElement>(null);

  // Τα φίλτρα της λίστας είναι sticky (top-24): στην κορυφή της σελίδας ξεκινάνε πιο χαμηλά,
  // οπότε ένα σταθερό calc(100vh - …) τα έκοβε στο κάτω μέρος της οθόνης. Το ύψος μετριέται
  // από τη θέση τους, ώστε να χωράνε πάντα — και η λίστα των collections παίρνει ό,τι περισσεύει.
  const listFiltersAsideRef = useRef<HTMLElement>(null);
  const [listFiltersMaxHeight, setListFiltersMaxHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = listFiltersAsideRef.current;
      if (!el) return;
      const top = Math.max(el.getBoundingClientRect().top, 96);
      const next = Math.max(360, Math.round(window.innerHeight - top - 12));
      setListFiltersMaxHeight((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [activeTab, callsSubTab, listFiltersCollapsed]);
  const collectionNameAffixes = useMemo(() => collectionAffixes(collectionNames), [collectionNames]);
  const [allCallsScrollMargin, setAllCallsScrollMargin] = useState(0);
  useLayoutEffect(() => {
    const measure = () => {
      const el = allCallsListRef.current;
      if (el) setAllCallsScrollMargin(el.getBoundingClientRect().top + window.scrollY);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [activeTab, callsSubTab, isDesktopList, callsLoading, filteredAllCallsRows.length]);

  const allCallsVirtualizer = useWindowVirtualizer({
    count: allCallsItems.length,
    estimateSize: (index) => {
      const kind = allCallsItems[index]?.kind;
      if (isDesktopList) return kind === "eof" ? 30 : kind === "collection" ? 34 : 33;
      return kind === "eof" ? 56 : kind === "collection" ? 40 : 190;
    },
    overscan: 15,
    scrollMargin: allCallsScrollMargin,
  });
  const allCallsVirtualItems = allCallsVirtualizer.getVirtualItems();
  const allCallsPaddingTop = allCallsVirtualItems.length > 0
    ? Math.max(0, allCallsVirtualItems[0].start - allCallsScrollMargin)
    : 0;
  const allCallsPaddingBottom = allCallsVirtualItems.length > 0
    ? Math.max(0, allCallsVirtualizer.getTotalSize() - (allCallsVirtualItems[allCallsVirtualItems.length - 1].end - allCallsScrollMargin))
    : 0;

  // Επιστροφή από Call Detail: η γραμμή μπορεί να μην είναι στο DOM (virtualized),
  // οπότε πρώτα κάνουμε scrollToIndex και μετά το ακριβές scrollIntoView.
  useEffect(() => {
    if (activeTab !== "calls" || callsSubTab !== "list" || !lastClickedRowId) return;
    const index = allCallsItems.findIndex((item) => item.kind === "row" && item.rowId === lastClickedRowId);
    if (index >= 0) allCallsVirtualizer.scrollToIndex(index, { align: "center" });
    const timer = setTimeout(() => {
      const el = document.getElementById(lastClickedRowId);
      if (el) el.scrollIntoView({ behavior: "auto", block: "center" });
    }, 150);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, callsSubTab, lastClickedRowId]);

  const filteredCallRecords = useMemo(() => {
    if (sessionValidFilter === "all" && statusFilters.length === 0 && locationTableFilter.length === 0 && selectedFileGroupIds.length === 0) return callRecords;
    const validIds = new Set(filteredAllCallsRows.map((r) => r.SessionId));
    return callRecords.filter((c) => validIds.has(c.callId));
  }, [callRecords, filteredAllCallsRows, sessionValidFilter, statusFilters, locationTableFilter, selectedFileGroupIds]);

  const locationSummary = useMemo(() => {
    const map = new Map<string, { complete: number; drop: number; fail: number; sysRelease: number; total: number }>();
    for (const row of filteredAllCallsRows) {
      const loc = row.Location ?? "Unknown";
      if (!map.has(loc)) map.set(loc, { complete: 0, drop: 0, fail: 0, sysRelease: 0, total: 0 });
      const entry = map.get(loc)!;
      entry.total++;
      const s = (row.status ?? "").toLowerCase();
      if (s.includes("system release") || s.includes("system realase")) entry.sysRelease++;
      else if (s.includes("drop")) entry.drop++;
      else if (s.includes("fail")) entry.fail++;
      else entry.complete++;
    }
    return Array.from(map.entries())
      .map(([location, counts]) => ({ location, ...counts }))
      .sort((a, b) => a.location.localeCompare(b.location));
  }, [filteredAllCallsRows]);

  const locationSummaryTotals = useMemo(() => {
    return locationSummary.reduce(
      (acc, r) => ({
        sysRelease: acc.sysRelease + r.sysRelease,
        complete: acc.complete + r.complete,
        drop: acc.drop + r.drop,
        fail: acc.fail + r.fail,
        total: acc.total + r.total,
      }),
      { sysRelease: 0, complete: 0, drop: 0, fail: 0, total: 0 }
    );
  }, [locationSummary]);

  const groupedDataSessions = useMemo(() => {
    const map = new Map<string, DataCallRow[]>();
    for (const row of dataCallsRows) {
      const key = String(row.SessionId);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(row);
    }

    const sessions = Array.from(map.entries()).map(([sessionId, tests]) => ({
      sessionId,
      tests,
      first: tests[0],
      location: tests[0]?.Location ?? "Unknown",
      passCount: tests.filter(r => {
        const s = (r.scoringStatus ?? r.status ?? "").toLowerCase();
        return s === "a" || s.includes("success") || s.includes("complet");
      }).length,
      failCount: tests.filter(r => {
        const s = (r.scoringStatus ?? r.status ?? "").toLowerCase();
        return s.includes("fail") || s === "f";
      }).length,
    }));

    // Ανά location: ταξινόμηση με SessionId αύξοντα (πιο παλιό πρώτα).
    const sessionKey = (id: string) => {
      const n = Number(id);
      return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
    };
    const ordered = [...sessions].sort((a, b) => {
      const byLoc = a.location.localeCompare(b.location);
      if (byLoc !== 0) return byLoc;
      const diff = sessionKey(a.sessionId) - sessionKey(b.sessionId);
      return Number.isFinite(diff) && diff !== 0 ? diff : a.sessionId.localeCompare(b.sessionId);
    });

    // Το cycle ορίζεται από την ΑΡΙΘΜΗΣΗ των SessionId, όχι από πλήθος γραμμών:
    // ξεκινά στο πρώτο SessionId της location και κλείνει στο firstId + DATA_CYCLE_ID_SPAN
    // (το τελευταίο id συμπεριλαμβάνεται). Π.χ. με first = ...738 το cycle πιάνει
    // ...738 έως ...744· η επόμενη session (...746) ανοίγει νέο cycle.
    let currentLocation: string | null = null;
    let anchorId = Number.NaN;
    let cycleNo = 1;
    let positionInCycle = 0;

    return ordered.map((item) => {
      const id = sessionKey(item.sessionId);
      const numeric = Number.isFinite(id);

      if (item.location !== currentLocation) {
        currentLocation = item.location;
        anchorId = numeric ? id : Number.NaN;
        cycleNo = 1;
        positionInCycle = 0;
      } else if (numeric && (!Number.isFinite(anchorId) || id > anchorId + DATA_CYCLE_ID_SPAN)) {
        anchorId = id;
        cycleNo += 1;
        positionInCycle = 0;
      }
      positionInCycle += 1;

      return {
        ...item,
        cycle: cycleNo,
        cyclePosition: positionInCycle,
        cycleStartId: Number.isFinite(anchorId) ? anchorId : null,
        cycleEndId: Number.isFinite(anchorId) ? anchorId + DATA_CYCLE_ID_SPAN : null,
      };
    });
  }, [dataCallsRows]);

  const dataLocationSummary = useMemo(() => {
    const map = new Map<string, { sessions: number; pass: number; fail: number }>();
    for (const item of groupedDataSessions) {
      const loc = item.first?.Location ?? "Unknown";
      if (!map.has(loc)) map.set(loc, { sessions: 0, pass: 0, fail: 0 });
      const entry = map.get(loc)!;
      entry.sessions++;
      entry.pass += item.passCount;
      entry.fail += item.failCount;
    }
    return Array.from(map.entries())
      .map(([location, counts]) => ({ location, ...counts }))
      .sort((a, b) => a.location.localeCompare(b.location));
  }, [groupedDataSessions]);

  const dataLocationSummaryTotals = useMemo(() => {
    return dataLocationSummary.reduce(
      (acc, r) => ({
        sessions: acc.sessions + r.sessions,
        pass: acc.pass + r.pass,
        fail: acc.fail + r.fail,
      }),
      { sessions: 0, pass: 0, fail: 0 }
    );
  }, [dataLocationSummary]);

  const filteredGroupedDataSessions = useMemo(() => {
    return groupedDataSessions.filter((item) => {
      if (locationTableFilter.length > 0) {
        const loc = item.first?.Location ?? "";
        if (!locationTableFilter.includes(loc)) return false;
      }
      if (selectedFileGroupSessionIds && !selectedFileGroupSessionIds.dataIds.has(item.sessionId)) return false;
      return true;
    });
  }, [groupedDataSessions, locationTableFilter, selectedFileGroupSessionIds]);

  const dataSessionCycleCount = useMemo(() => {
    const seen = new Set<string>();
    for (const item of filteredGroupedDataSessions) seen.add(`${item.location}#${item.cycle}`);
    return seen.size;
  }, [filteredGroupedDataSessions]);

  // Voice = οι συσκευές που έχουν κλήσεις στο /api/calls (τα rows του All Calls) —
  // όχι ταίριασμα ονόματος free/gsm. Έτσι «γεμίζει» όποιο κινητό γεμίζει το query.
  const voiceLocations = useMemo(() => distinctLocations(allCallsRows), [allCallsRows]);

  const locationGroups = useMemo(() => {
    const dataLocs = locations.filter((l) => l.toLowerCase().includes("data"));
    const groups: { group: string; locs: string[] }[] = [];
    if (dataLocs.length > 0) groups.push({ group: "Data", locs: dataLocs });
    if (voiceLocations.length > 0) groups.push({ group: "Voice", locs: voiceLocations });
    return groups;
  }, [locations, voiceLocations]);

  const selectedDataSessionTests = useMemo(() => {
    if (!selectedDataSessionId) return [];
    return dataCallsRows.filter(r => String(r.SessionId) === selectedDataSessionId);
  }, [dataCallsRows, selectedDataSessionId]);

  return (
    <div className="min-h-screen bg-background">
      {/* Global Filter Panel Overlay */}
      {showFilterPanel && (
        <div className="fixed inset-0 z-[100] flex">
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => setShowFilterPanel(false)}
          />
          {/* Slide-over panel */}
          <motion.aside
            initial={{ x: -320, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -320, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            className="relative z-10 w-80 h-full bg-card border-r border-border shadow-2xl flex flex-col overflow-y-auto"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/40">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-primary" />
                <span className="text-sm font-semibold text-foreground">Filters</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={clearCallsFilters}
                  className="text-[10px] px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70"
                >
                  Clear all
                </button>
                <button
                  type="button"
                  onClick={() => setShowFilterPanel(false)}
                  className="p-1 rounded hover:bg-muted/70"
                >
                  <X className="h-4 w-4 text-muted-foreground" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-4 flex-1">
              {/* Database */}
              <div>
                <label className="text-xs font-medium text-foreground">Database (Global)</label>
                <select
                  value={selectedDatabase}
                  onChange={(e) => handleDatabaseChange(e.target.value)}
                  className="mt-1 w-full bg-muted border border-border rounded-md px-3 py-2 text-sm"
                >
                  <option value="">Select database</option>
                  {databases.map((db) => (
                    <option key={db} value={db}>{db}</option>
                  ))}
                </select>
              </div>

              {/* Collections */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">Collections</label>
                  <span className="text-[10px] text-muted-foreground">
                    {formatLocationSelectionLabel(selectedCallsCollections.length, collectionNames.length)}
                  </span>
                </div>
                <div className="flex gap-1.5 mb-2">
                  <button type="button" onClick={selectAllCollections} disabled={collectionNames.length === 0 || collectionsLoading} className="text-[10px] px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50">Select all</button>
                  <button type="button" onClick={clearCollectionSelection} disabled={collectionNames.length === 0 || collectionsLoading} className="text-[10px] px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50">Clear</button>
                </div>
                <div className="w-full bg-muted/30 border border-border rounded-md p-2 text-sm h-32 overflow-y-auto space-y-1">
                  {!selectedDatabase && <p className="text-[11px] text-muted-foreground">Select database first.</p>}
                  {selectedDatabase && collectionsLoading && <p className="text-[11px] text-muted-foreground">Loading...</p>}
                  {selectedDatabase && !collectionsLoading && collectionNames.length === 0 && <p className="text-[11px] text-muted-foreground">No collections found.</p>}
                  {selectedDatabase && !collectionsLoading && collectionNames.map((name) => (
                    <label key={name} className="flex items-center gap-2 text-xs text-foreground cursor-pointer hover:bg-muted/50 p-1 rounded-sm">
                      <input type="checkbox" checked={selectedCallsCollections.includes(name)} onChange={() => toggleCollection(name)} className="h-3.5 w-3.5 rounded-sm border-primary text-primary focus:ring-primary" />
                      <span className="truncate">{name}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Locations */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-foreground">Locations</label>
                  <span className="text-[10px] text-muted-foreground">
                    {formatLocationSelectionLabel(selectedLocations.length, locations.length)}
                  </span>
                </div>
                <div className="flex gap-1.5 mb-2">
                  <button type="button" onClick={selectAllLocations} disabled={selectedCallsCollections.length === 0 || locations.length === 0 || locationsLoading} className="text-[10px] px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50">Select all</button>
                  <button type="button" onClick={clearLocationSelection} disabled={selectedCallsCollections.length === 0 || locations.length === 0 || locationsLoading} className="text-[10px] px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50">All rows</button>
                </div>
                <div className="max-h-48 overflow-auto rounded-md border border-border bg-muted/30 p-2 space-y-1">
                  {selectedCallsCollections.length === 0 && <p className="text-[11px] text-muted-foreground">Select collection first.</p>}
                  {selectedCallsCollections.length > 0 && locationsLoading && <p className="text-[11px] text-muted-foreground">Loading...</p>}
                  {selectedCallsCollections.length > 0 && !locationsLoading && locations.length === 0 && <p className="text-[11px] text-muted-foreground">No locations found.</p>}
                  {selectedCallsCollections.length > 0 && !locationsLoading && locations.map((name) => (
                    <label key={name} className="flex items-center gap-2 text-xs text-foreground cursor-pointer hover:bg-muted/50 p-1 rounded-sm">
                      <input type="checkbox" checked={selectedLocations.includes(name)} onChange={() => toggleLocation(name)} className="h-3.5 w-3.5" />
                      <span>{name}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">Empty selection = all locations.</p>
              </div>

              {/* Session Valid */}
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Session Valid</label>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => setSessionValidFilter("all")} className={`text-[10px] px-2 py-1 rounded border ${sessionValidFilter === "all" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>All</button>
                  <button type="button" onClick={() => setSessionValidFilter("1")} className={`text-[10px] px-2 py-1 rounded border ${sessionValidFilter === "1" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>Valid</button>
                  <button type="button" onClick={() => setSessionValidFilter("0")} className={`text-[10px] px-2 py-1 rounded border ${sessionValidFilter === "0" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>Invalid</button>
                </div>
              </div>

              {/* Status */}
              <div>
                <label className="text-xs font-medium text-foreground block mb-1">Status</label>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setStatusFilters([])} className={`text-[10px] px-2 py-1 rounded border ${statusFilters.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>All</button>
                  <button type="button" onClick={() => toggleStatusFilter("completed")} className={`text-[10px] px-2 py-1 rounded border ${statusFilters.includes("completed") ? "bg-success/50 text-success-foreground border-success" : "border-border bg-muted hover:bg-muted/70"}`}>Completed</button>
                  <button type="button" onClick={() => toggleStatusFilter("dropped")} className={`text-[10px] px-2 py-1 rounded border ${statusFilters.includes("dropped") ? "bg-destructive/50 text-destructive-foreground border-destructive" : "border-border bg-muted hover:bg-muted/70"}`}>Drop</button>
                  <button type="button" onClick={() => toggleStatusFilter("failed")} className={`text-[10px] px-2 py-1 rounded border ${statusFilters.includes("failed") ? "bg-warning/50 text-warning-foreground border-warning" : "border-border bg-muted hover:bg-muted/70"}`}>Fail</button>
                  <button type="button" onClick={() => toggleStatusFilter("system release")} className={`text-[10px] px-2 py-1 rounded border ${statusFilters.includes("system release") ? "bg-violet-500/50 text-violet-100 border-violet-500" : "border-border bg-muted hover:bg-muted/70"}`}>System Release</button>
                </div>
              </div>

              {/* Location table filter — grouped */}
              {locations.length > 0 && (
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">Location</label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={showAllLocations}
                      className={`text-[10px] px-2 py-1 rounded border ${locationTableFilter.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                    >
                      All
                    </button>
                    {locationGroups.map(({ group, locs }) => {
                      const allActive = locs.every((l) => locationTableFilter.includes(l));
                      const someActive = !allActive && locs.some((l) => locationTableFilter.includes(l));
                      return (
                        <button
                          key={group}
                          type="button"
                          onClick={() => toggleLocationGroup(locs)}
                          className={`text-[10px] px-2 py-1 rounded border ${
                            allActive
                              ? "bg-primary text-primary-foreground border-primary"
                              : someActive
                              ? "bg-primary/30 text-primary border-primary/60"
                              : "border-border bg-muted hover:bg-muted/70"
                          }`}
                        >
                          {group}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* File group filter — clusters voice + data files within 5 minutes of each other */}
              {fileGroups.length > 0 && (
                <div>
                  <label className="text-xs font-medium text-foreground block mb-1">File Group (±5min)</label>
                  <div className="max-h-48 overflow-auto rounded-md border border-border bg-muted/30 p-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedFileGroupIds([])}
                        className={`text-[10px] px-2 py-1 rounded border ${selectedFileGroupIds.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                      >
                        All
                      </button>
                      {fileGroups.map((group) => {
                        const active = selectedFileGroupIds.includes(group.id);
                        return (
                          <button
                            key={group.id}
                            type="button"
                            onClick={() => toggleFileGroup(group.id)}
                            title={group.locations.join(", ")}
                            className={`text-[10px] px-2 py-1 rounded border ${active ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                          >
                            {formatGroupTimeRange(group.start, group.end)} ({formatGroupDeviceCount(group.callDeviceCount, group.dataDeviceCount)})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Active filter badges */}
              <div className="pt-2 border-t border-border">
                <p className="text-[10px] text-muted-foreground mb-1.5">Active filters</p>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary" className="text-[10px]">DB: {selectedDatabase || "—"}</Badge>
                  <Badge variant="secondary" className="text-[10px]">Collections: {selectedCallsCollections.length === 0 ? "None" : selectedCallsCollections.length}</Badge>
                  <Badge variant="secondary" className="text-[10px]">Locations: {selectedLocations.length === 0 ? "All" : selectedLocations.length}</Badge>
                  {locationTableFilter.length > 0 && <Badge variant="secondary" className="text-[10px]">Loc filter: {locationTableFilter.join(", ")}</Badge>}
                  {sessionValidFilter !== "all" && <Badge variant="secondary" className="text-[10px]">Session: {sessionValidFilter === "1" ? "Valid" : "Invalid"}</Badge>}
                  {statusFilters.length > 0 && <Badge variant="secondary" className="text-[10px]">Status: {statusFilters.join(", ")}</Badge>}
                  {selectedFileGroupIds.length > 0 && <Badge variant="secondary" className="text-[10px]">File groups: {selectedFileGroupIds.length}</Badge>}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-border">
              <p className="text-[11px] text-muted-foreground text-center">
                {filteredCallRecords.length} κλήσεις ταιριάζουν
              </p>
            </div>
          </motion.aside>
        </div>
      )}

      <header ref={headerRef} className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-50">
        <div className="w-full px-3 sm:px-6 lg:px-10 mx-auto flex items-center justify-between gap-2 py-3">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <div className="h-8 w-8 rounded-md bg-primary/10 flex items-center justify-center glow-primary">
              <Activity className="h-4 w-4 text-red-500" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-foreground tracking-tight">
                FASMETRICS <span className="text-red-500">Analytics</span>
              </h1>
              <p className="hidden sm:block text-[10px] text-muted-foreground uppercase tracking-widest">
                Network Quality Benchmarking
              </p>
            </div>
          </div>

          {!["queries", "query-map", "map2", "validation", "Summary", "manual", "demo", "users"].includes(activeTab) && (
            <div className="flex items-center gap-2">
              {/* Edit Filters button */}
              <button
                type="button"
                onClick={() => setShowFilterPanel(true)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md border border-border bg-muted hover:bg-muted/70 text-xs font-medium text-foreground transition-colors"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline">Edit Filters</span>
                {(selectedCallsCollections.length > 0 || sessionValidFilter !== "all" || statusFilters.length > 0 || selectedFileGroupIds.length > 0) && (
                  <span className="ml-1 h-4 w-4 rounded-full bg-primary text-primary-foreground text-[9px] flex items-center justify-center font-bold">
                    {selectedCallsCollections.length + (sessionValidFilter !== "all" ? 1 : 0) + statusFilters.length + selectedFileGroupIds.length}
                  </span>
                )}
              </button>

              <div className="hidden xl:block bg-card border border-border rounded-lg px-3 py-2">
                <p className="text-[11px] text-muted-foreground mb-1">Active filters</p>
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary" className="text-[10px]">DB: {selectedDatabase || "—"}</Badge>
                  <Badge variant="secondary" className="text-[10px]">Collections: {selectedCallsCollections.length === 0 ? "None" : selectedCallsCollections.length === 1 ? selectedCallsCollections[0] : `${selectedCallsCollections.length} selected`}</Badge>
                  <Badge variant="secondary" className="text-[10px]">Locations: {selectedLocations.length === 0 ? "All" : selectedLocations.length}</Badge>
                </div>
              </div>
            </div>
          )}

          <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
            <span className="hidden sm:inline" title={sessionUser?.is_admin ? "Administrator" : undefined}>
              {sessionUser?.username}
            </span>
            <button
              type="button"
              onClick={() => signOut()}
              className="flex items-center gap-1.5 px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 text-xs"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
            {!["queries", "query-map", "map2", "validation", "Summary", "manual", "demo", "users"].includes(activeTab) && (
              <button
                type="button"
                onClick={clearCallsFilters}
                className="hidden lg:block text-xs px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70"
              >
                Clear filters
              </button>
            )}
            <AnimatePresence>
              {showScrollTop && (
                <motion.button
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ duration: 0.15 }}
                  type="button"
                  onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                  className="flex items-center gap-1.5 px-2 py-1 rounded border border-border bg-muted hover:bg-muted/70 text-xs"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Scroll up</span>
                </motion.button>
              )}
            </AnimatePresence>
            {!["queries", "query-map", "map2", "validation", "Summary", "manual", "demo", "users"].includes(activeTab) && (
              <span className="hidden xl:inline">{filteredCallRecords.length} calls recorded</span>
            )}
          </div>
        </div>
      </header>

      <main className="w-full px-3 sm:px-6 lg:px-10 mx-auto py-4 sm:py-6">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="-mx-3 mb-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
            <TabsList className="w-max bg-muted border border-border">
              <TabsTrigger value="Summary" className="gap-1.5 text-xs">
                <Activity className="h-3.5 w-3.5 " /> Summary
              </TabsTrigger>
              <TabsTrigger value="calls" className="gap-1.5 text-xs">
                <Phone className="h-3.5 w-3.5" /> All Sessions
              </TabsTrigger>
              <TabsTrigger value="map" className="gap-1.5 text-xs">
                <MapPin className="h-3.5 w-3.5" /> Map
              </TabsTrigger>
              <TabsTrigger value="query-map" className="gap-1.5 text-xs">
                <MapPin className="h-3.5 w-3.5 text-emerald-400" /> Query Map
              </TabsTrigger>
              <TabsTrigger value="queries" className="gap-1.5 text-xs">
                <Database className="h-3.5 w-3.5" /> Queries
              </TabsTrigger>
              <TabsTrigger value="validation" className="gap-1.5 text-xs">
                <Activity className="h-3.5 w-3.5 text-orange-400" /> Validation
              </TabsTrigger>
              <TabsTrigger value="map2" className="gap-1.5 text-xs">
                <MapPin className="h-3.5 w-3.5 text-cyan-400" /> Antennas
              </TabsTrigger>
              <TabsTrigger value="historic" className="gap-1.5 text-xs">
                <History className="h-3.5 w-3.5 text-yellow-400" /> Historic
              </TabsTrigger>
              <TabsTrigger value="manual" className="gap-1.5 text-xs">
                <BookOpen className="h-3.5 w-3.5 text-sky-400" /> User Manual
              </TabsTrigger>
              {sessionUser?.is_admin && (
                <TabsTrigger value="demo" className="gap-1.5 text-xs">
                  <Activity className="h-3.5 w-3.5 text-rose-400" /> Demo
                </TabsTrigger>
              )}
              {sessionUser?.is_admin && (
                <TabsTrigger value="users" className="gap-1.5 text-xs">
                  <Users className="h-3.5 w-3.5 text-violet-400" /> Users
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          <TabsContent value="Summary">
            {/* Attachment C δεν έχει ΚΑΜΙΑ σχέση με το "Edit Filters" panel / "All Sessions" tab:
                δικό του database/collections state (summaryDatabase/summaryCollections — βλ. πιο πάνω),
                δικό του dataset (summaryAllCallsRows/summaryDataCallsRows/summaryTechnologyMixRows, fetch
                με effectiveLocations πάντα []). Αλλάζοντας db/collection εδώ ΔΕΝ αγγίζει το selectedDatabase/
                selectedCallsCollections του άλλου tab, και το αντίστροφο. Το "Valid calls" checkbox μέσα
                στο SummaryTab είναι δικό του, ανεξάρτητο φίλτρο. */}
            <SummaryTab
              allCallsRows={summaryAllCallsRows}
              dataCallsRows={summaryDataCallsWithOokla}
              technologyMixRows={summaryTechnologyMixRows}
              servingBandTechRows={summaryServingBandTechRows}
              cellBandCountRows={summaryCellBandCountRows}
              srvccRows={summarySrvccRows}
              loading={summaryLoading}
              compact={summaryCompact}
              onCompactChange={setSummaryCompact}
              database={summaryDatabase}
              collections={summaryCollections}
              databases={databases}
              onDatabaseChange={handleSummaryDatabaseChange}
              collectionNames={summaryCollectionNames}
              collectionsLoading={summaryCollectionsLoading}
              onToggleCollection={toggleSummaryCollection}
              onSelectAllCollections={selectAllSummaryCollections}
              onClearCollections={clearSummaryCollectionSelection}
              onRetryFailedSources={retrySummarySources}
            />
          </TabsContent>

          <TabsContent value="queries" className="space-y-6">
            <section className="bg-card border border-border rounded-lg p-4 space-y-4">
              <div>
                <label className="text-sm font-medium">Database</label>
                <select
                  value={selectedDatabase}
                  onChange={(e) => handleDatabaseChange(e.target.value)}
                  className="mt-2 w-full bg-muted border border-border rounded-md px-3 py-2 text-sm"
                >
                  <option value="">Select database</option>
                  {databases.map((db) => (
                    <option key={db} value={db}>
                      {db}
                    </option>
                  ))}
                </select>
                <p className="mt-2 text-xs text-muted-foreground">
                  If the list is empty, check the toast error code. <span className="font-medium">NET-001</span> means the preview cannot reach your local Python server on <span className="font-medium">localhost:8000</span>.
                </p>
              </div>

              <QueryEditor
                onRunQueries={handleRunQueries}
                isRunning={isRunning}
                collectionNames={collectionNames}
                collectionsLoading={collectionsLoading}
                results={results.map(r => ({ ...r, label: r.queryLabel }))}
                totalTime={totalTime}
              />
            </section>

            {isRunning && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center justify-center py-10">
                <div className="flex flex-col items-center gap-3">
                  <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  <p className="text-sm text-muted-foreground">Running queries…</p>
                </div>
              </motion.div>
            )}
          </TabsContent>

          <TabsContent value="calls" className="space-y-4">
            <div className="grid w-full grid-cols-3 items-center gap-1 rounded-lg border border-border bg-muted p-1 sm:flex sm:w-fit">
              <button
                type="button"
                onClick={() => setCallsSubTab("list")}
                className={`flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 sm:px-3 py-1.5 text-xs transition-colors ${
                  callsSubTab === "list"
                    ? "bg-background text-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Phone className="h-3.5 w-3.5" /> All Sessions
              </button>
              <button
                type="button"
                onClick={() => setCallsSubTab("detail")}
                disabled={!selectedCall}
                className={`flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 sm:px-3 py-1.5 text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  callsSubTab === "detail"
                    ? "bg-background text-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" /> Call Detail
              </button>
              <button
                type="button"
                onClick={() => setCallsSubTab("data-detail")}
                disabled={!selectedDataSessionId}
                className={`flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 sm:px-3 py-1.5 text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                  callsSubTab === "data-detail"
                    ? "bg-background text-foreground font-semibold shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Wifi className="h-3.5 w-3.5" /> Data Detail
              </button>
            </div>

            {callsSubTab === "list" && (
            <div className="flex flex-col gap-4 items-start lg:flex-row">
              <motion.aside
                initial={false}
                animate={{ width: listFiltersCollapsed ? 40 : 280 }}
                transition={{ type: "spring", stiffness: 320, damping: 32 }}
                ref={listFiltersAsideRef}
                className="hidden shrink-0 overflow-hidden lg:sticky lg:top-24 lg:block"
              >
              {listFiltersCollapsed ? (
                <button
                  type="button"
                  onClick={() => setListFiltersCollapsed(false)}
                  title="Show filters"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:bg-muted/70 hover:text-foreground transition-colors"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              ) : (
              <div className="flex w-[280px] flex-col gap-2" style={{ maxHeight: listFiltersMaxHeight ?? "calc(100vh - 7rem)" }}>
                <div className="flex min-h-0 flex-1 flex-col bg-card border border-border rounded-lg p-2">
                  <div className="mb-1.5 flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Filters
                    </h3>
                    <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={clearCallsFilters}
                      className="text-[10px] px-2 py-0.5 rounded border border-border bg-muted hover:bg-muted/70"
                    >
                      Clear filters
                    </button>
                    <button
                      type="button"
                      onClick={() => setListFiltersCollapsed(true)}
                      title="Hide filters"
                      className="p-1 rounded border border-border bg-muted hover:bg-muted/70 text-muted-foreground"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    </div>
                  </div>

                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground">Database</label>
                      <select
                        value={selectedDatabase}
                        onChange={(e) => handleDatabaseChange(e.target.value)}
                        className="mt-0.5 w-full bg-muted border border-border rounded-md px-2 py-1 text-xs"
                      >
                        <option value="">Select database</option>
                        {databases.map((db) => (
                          <option key={db} value={db}>
                            {db}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Η λίστα των collections απλώνεται σε όλο το ύψος που περισσεύει (min 8rem) */}
                    <div className="flex min-h-[8rem] flex-1 flex-col">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-muted-foreground">Collections</label>
                        <span className="text-[10px] text-muted-foreground">
                          {formatLocationSelectionLabel(selectedCallsCollections.length, collectionNames.length)}
                        </span>
                      </div>

                      <div className="flex gap-1 mb-1">
                        <button
                          type="button"
                          onClick={selectAllCollections}
                          disabled={collectionNames.length === 0 || collectionsLoading}
                          className="text-[10px] px-2 py-0.5 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={clearCollectionSelection}
                          disabled={collectionNames.length === 0 || collectionsLoading}
                          className="text-[10px] px-2 py-0.5 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50"
                        >
                          Clear
                        </button>
                      </div>

                      <div className="min-h-0 w-full flex-1 overflow-y-auto rounded-md border border-border bg-muted/30 p-1.5 text-sm space-y-px">
                        {!selectedDatabase && (
                          <p className="text-[11px] text-muted-foreground">Select database first.</p>
                        )}
                        {selectedDatabase && collectionsLoading && (
                          <p className="text-[11px] text-muted-foreground">Loading...</p>
                        )}
                        {selectedDatabase && !collectionsLoading && collectionNames.length === 0 && (
                          <p className="text-[11px] text-muted-foreground">No collections found.</p>
                        )}
                        {selectedDatabase && !collectionsLoading && (collectionNameAffixes.prefix || collectionNameAffixes.suffix) && (
                          <p className="px-1 pb-0.5 text-[10px] text-muted-foreground" title="Κοινό σε όλα τα collections">
                            {collectionNameAffixes.prefix}<span className="text-muted-foreground/60">…</span>{collectionNameAffixes.suffix}
                          </p>
                        )}
                        {selectedDatabase && !collectionsLoading && collectionNames.map((name) => (
                          <label key={name} title={name} className="flex items-start gap-2 text-[11px] leading-tight text-foreground cursor-pointer hover:bg-muted/50 px-1 py-px rounded-sm">
                            <input
                              type="checkbox"
                              checked={selectedCallsCollections.includes(name)}
                              onChange={() => toggleCollection(name)}
                              className="mt-px h-3 w-3 shrink-0 rounded-sm border-primary text-primary focus:ring-primary"
                            />
                            <span className="min-w-0 break-words">
                              {name.slice(collectionNameAffixes.prefix.length, name.length - collectionNameAffixes.suffix.length)}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-medium text-muted-foreground">Locations</label>
                        <span className="text-[10px] text-muted-foreground">
                          {formatLocationSelectionLabel(selectedLocations.length, locations.length)}
                        </span>
                      </div>

                      <div className="mt-1 flex gap-1">
                        <button
                          type="button"
                          onClick={selectAllLocations}
                          disabled={selectedCallsCollections.length === 0 || locations.length === 0 || locationsLoading}
                          className="text-[10px] px-2 py-0.5 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={clearLocationSelection}
                          disabled={selectedCallsCollections.length === 0 || locations.length === 0 || locationsLoading}
                          className="text-[10px] px-2 py-0.5 rounded border border-border bg-muted hover:bg-muted/70 disabled:opacity-50"
                        >
                          All rows
                        </button>
                      </div>

                      <div className="mt-1 max-h-20 overflow-auto rounded-md border border-border bg-muted/30 p-1.5 space-y-0.5">
                        {selectedCallsCollections.length === 0 && (
                          <p className="text-[11px] text-muted-foreground">Select collection first.</p>
                        )}
                        {selectedCallsCollections.length > 0 && locationsLoading && (
                          <p className="text-[11px] text-muted-foreground">Loading...</p>
                        )}
                        {selectedCallsCollections.length > 0 && !locationsLoading && locations.length === 0 && (
                          <p className="text-[11px] text-muted-foreground">No locations found.</p>
                        )}
                        {selectedCallsCollections.length > 0 && !locationsLoading && locations.map((name) => (
                          <label key={name} className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedLocations.includes(name)}
                              onChange={() => toggleLocation(name)}
                              className="h-3 w-3"
                            />
                            <span>{name}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* Session Valid και Location δίπλα-δίπλα: λιγότερο ύψος, περισσότερο για τα collections */}
                    <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-medium text-muted-foreground">Session Valid</label>
                      </div>
                      <div className="flex gap-1">
                        <button type="button" onClick={() => setSessionValidFilter("all")} className={`text-[10px] px-2 py-0.5 rounded border ${sessionValidFilter === "all" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>All</button>
                        <button type="button" onClick={() => setSessionValidFilter("1")} className={`text-[10px] px-2 py-0.5 rounded border ${sessionValidFilter === "1" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>Valid</button>
                        <button type="button" onClick={() => setSessionValidFilter("0")} className={`text-[10px] px-2 py-0.5 rounded border ${sessionValidFilter === "0" ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>Invalid</button>
                      </div>
                    </div>
                    {locations.length > 0 && (
                      <div>
                        <label className="text-[11px] font-medium text-muted-foreground block mb-1">Location</label>
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={showAllLocations}
                            className={`text-[10px] px-2 py-0.5 rounded border ${locationTableFilter.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                          >
                            All
                          </button>
                          {locationGroups.map(({ group, locs }) => {
                            const allActive = locs.every((l) => locationTableFilter.includes(l));
                            const someActive = !allActive && locs.some((l) => locationTableFilter.includes(l));
                            return (
                              <button
                                key={group}
                                type="button"
                                onClick={() => toggleLocationGroup(locs)}
                                className={`text-[10px] px-2 py-0.5 rounded border ${
                                  allActive
                                    ? "bg-primary text-primary-foreground border-primary"
                                    : someActive
                                    ? "bg-primary/30 text-primary border-primary/60"
                                    : "border-border bg-muted hover:bg-muted/70"
                                }`}
                              >
                                {group}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">Status</label>
                      <div className="flex flex-wrap gap-1">
                        <button type="button" onClick={() => setStatusFilters([])} className={`text-[10px] px-1.5 py-0.5 rounded border ${statusFilters.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}>All</button>
                        <button type="button" onClick={() => toggleStatusFilter("completed")} className={`text-[10px] px-1.5 py-0.5 rounded border ${statusFilters.includes("completed") ? "bg-success/50 text-success-foreground border-success" : "border-border bg-muted hover:bg-muted/70"}`}>Completed</button>
                        <button type="button" onClick={() => toggleStatusFilter("dropped")} className={`text-[10px] px-1.5 py-0.5 rounded border ${statusFilters.includes("dropped") ? "bg-destructive/50 text-destructive-foreground border-destructive" : "border-border bg-muted hover:bg-muted/70"}`}>Drop</button>
                        <button type="button" onClick={() => toggleStatusFilter("failed")} className={`text-[10px] px-1.5 py-0.5 rounded border ${statusFilters.includes("failed") ? "bg-warning/50 text-warning-foreground border-warning" : "border-border bg-muted hover:bg-muted/70"}`}>Fail</button>
                        <button type="button" onClick={() => toggleStatusFilter("system release")} className={`text-[10px] px-1.5 py-0.5 rounded border ${statusFilters.includes("system release") ? "bg-violet-500/50 text-violet-100 border-violet-500" : "border-border bg-muted hover:bg-muted/70"}`}>Sys Release</button>
                      </div>
                    </div>

                    {fileGroups.length > 0 && (
                      <div>
                        <label className="text-[11px] font-medium text-muted-foreground block mb-1">File Group (±5min)</label>
                        <div className="mt-1 max-h-20 overflow-auto rounded-md border border-border bg-muted/30 p-1.5">
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              onClick={() => setSelectedFileGroupIds([])}
                              className={`text-[10px] px-2 py-0.5 rounded border ${selectedFileGroupIds.length === 0 ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                            >
                              All
                            </button>
                            {fileGroups.map((group) => {
                              const active = selectedFileGroupIds.includes(group.id);
                              return (
                                <button
                                  key={group.id}
                                  type="button"
                                  onClick={() => toggleFileGroup(group.id)}
                                  title={group.locations.join(", ")}
                                  className={`text-[10px] px-2 py-0.5 rounded border ${active ? "bg-primary text-primary-foreground border-primary" : "border-border bg-muted hover:bg-muted/70"}`}
                                >
                                  {formatGroupTimeRange(group.start, group.end)} ({formatGroupDeviceCount(group.callDeviceCount, group.dataDeviceCount)})
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Το "Active filters" του header δείχνει ήδη DB / Collections / Locations· τα υπόλοιπα
                    (status, session, location) φαίνονται στα κουμπιά από πάνω. Ο χώρος πάει στα collections. */}
              </div>
              )}
              </motion.aside>

              <div className="w-full min-w-0 flex-1 space-y-4">

              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="flex flex-col gap-3 border-b border-border px-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-8 sm:px-4 sm:py-2.5">
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary/10">
                      <Phone className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <h2 className="text-[15px] font-semibold tracking-tight text-foreground">All Calls</h2>
                      <p className="text-xs text-muted-foreground">
                        {callsLoading ? "Loading..." : `${filteredAllCallsRows.length} rows`}
                      </p>
                    </div>
                  </div>

                  {/* ── Location Summary inline ── */}
                  {locationSummary.length > 0 && (
                    <div className="hidden overflow-x-auto sm:block">
                      <StatusCountsTable
                        columns={locationSummary.map((loc) => loc.location)}
                        rows={[
                          { key: "complete", label: "Complete", dotClassName: "bg-emerald-400", toneClassName: "text-emerald-400", bandClassName: "bg-emerald-500/[0.07]", values: locationSummary.map((loc) => loc.complete), total: locationSummaryTotals.complete },
                          { key: "sysRelease", label: "Sys Rel", dotClassName: "bg-violet-400", toneClassName: "text-violet-400", bandClassName: "bg-violet-500/[0.08]", values: locationSummary.map((loc) => loc.sysRelease), total: locationSummaryTotals.sysRelease },
                          { key: "drop", label: "Drop", dotClassName: "bg-orange-400", toneClassName: "text-orange-400", bandClassName: "bg-orange-500/[0.08]", values: locationSummary.map((loc) => loc.drop), total: locationSummaryTotals.drop },
                          { key: "fail", label: "Fail", dotClassName: "bg-red-400", toneClassName: "text-red-400", bandClassName: "bg-red-500/[0.08]", values: locationSummary.map((loc) => loc.fail), total: locationSummaryTotals.fail },
                          { key: "total", label: "Total", values: locationSummary.map((loc) => loc.total), total: locationSummaryTotals.total, isTotal: true },
                        ]}
                      />
                    </div>
                  )}

                  {locationSummary.length > 0 && (
                    <div className="grid grid-cols-4 gap-1.5 sm:hidden">
                      {[
                        { label: "Complete", value: locationSummaryTotals.complete, className: "text-emerald-300 bg-emerald-500/10 border-emerald-500/20" },
                        { label: "Sys rel", value: locationSummaryTotals.sysRelease, className: "text-violet-300 bg-violet-500/10 border-violet-500/20" },
                        { label: "Drop", value: locationSummaryTotals.drop, className: "text-orange-300 bg-orange-500/10 border-orange-500/20" },
                        { label: "Fail", value: locationSummaryTotals.fail, className: "text-red-300 bg-red-500/10 border-red-500/20" },
                      ].map((item) => (
                        <div key={item.label} className={`rounded-lg border px-1.5 py-2 text-center ${item.className}`}>
                          <p className="font-mono text-sm font-bold leading-none">{item.value}</p>
                          <p className="mt-1 truncate text-[9px] font-semibold uppercase tracking-wide">{item.label}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="border-b border-border px-3 py-2 sm:px-4">
                  <div className="relative max-w-sm">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={allCallsSearch}
                      onChange={(e) => setAllCallsSearch(e.target.value)}
                      placeholder="Search location, status, comment…"
                      className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                    />
                    {allCallsSearch && (
                      <button
                        type="button"
                        onClick={() => setAllCallsSearch("")}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div ref={allCallsListRef}>
                  {!isDesktopList && (
                    <div>
                      {!callsLoading && filteredAllCallsRows.length === 0 && (
                        <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                          {allCallsRows.length === 0
                            ? "Select a collection to load calls."
                            : allCallsSearch
                              ? "No rows match your search."
                              : "No rows match the selected filters."}
                        </p>
                      )}

                      <div style={{ height: allCallsVirtualizer.getTotalSize(), position: "relative" }}>
                        {allCallsVirtualizer.getVirtualItems().map((virtualItem) => {
                          const item = allCallsItems[virtualItem.index];
                          if (!item) return null;
                          const positionStyle = {
                            position: "absolute" as const,
                            top: 0,
                            left: 0,
                            width: "100%",
                            transform: `translateY(${virtualItem.start - allCallsScrollMargin}px)`,
                          };

                          if (item.kind === "collection") {
                            return (
                              <div
                                key={item.key}
                                data-index={virtualItem.index}
                                ref={allCallsVirtualizer.measureElement}
                                style={positionStyle}
                                className="flex items-baseline gap-2 border-y border-border bg-muted px-3 py-2"
                              >
                                <span className="min-w-0 break-words text-[11px] font-semibold text-foreground">{item.name}</span>
                                <span className="shrink-0 text-[10px] text-muted-foreground">{item.count.toLocaleString("en-US")} calls</span>
                              </div>
                            );
                          }

                          if (item.kind === "eof") {
                            return (
                              <div
                                key={item.key}
                                data-index={virtualItem.index}
                                ref={allCallsVirtualizer.measureElement}
                                style={positionStyle}
                                className="border-y border-border bg-muted/40 px-3 py-2 text-center text-[10px] font-medium uppercase tracking-[0.18em] text-red-400/90"
                              >
                                End of File
                              </div>
                            );
                          }

                          const { row, rowId } = item;
                          const statusStyle = getAllCallsStatusStyle(row);
                          const openRow = () => {
                            setLastClickedRowId(rowId);
                            const record = callRecords.find((call) => call.callId === row.SessionId);
                            if (record) openCallDetail(record);
                          };

                          return (
                            <button
                              key={rowId}
                              id={rowId}
                              data-index={virtualItem.index}
                              ref={allCallsVirtualizer.measureElement}
                              style={positionStyle}
                              type="button"
                              onClick={openRow}
                              className={`block border-b border-border/60 p-3 text-left transition-colors active:brightness-110 ${getAllCallsRowClass(row)}`}
                              aria-label={`Open call ${row.SessionId}`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-sm font-semibold text-foreground">{row.Location ?? "Unknown location"}</span>
                                    <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${statusStyle.className}`}>
                                      {statusStyle.label}
                                    </span>
                                  </div>
                                  <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">Session {row.SessionId}</p>
                                </div>
                                <ChevronRight className={`mt-1 h-4 w-4 shrink-0 ${lastClickedRowId === rowId ? "text-primary" : "text-muted-foreground"}`} />
                              </div>

                              <div className="mt-3 grid grid-cols-3 gap-1.5">
                                <div className="rounded-lg border border-border/70 bg-background/30 px-2 py-2">
                                  <p className="text-[9px] uppercase tracking-wide text-muted-foreground">Setup</p>
                                  <p className="mt-0.5 truncate font-mono text-xs text-foreground">{row.setupTime ?? "N/A"}</p>
                                </div>
                                <div className="rounded-lg border border-border/70 bg-background/30 px-2 py-2">
                                  <p className="text-[9px] uppercase tracking-wide text-muted-foreground">Duration</p>
                                  <p className="mt-0.5 truncate font-mono text-xs text-foreground">{row.callDuration ?? "N/A"}</p>
                                </div>
                                <div className="rounded-lg border border-border/70 bg-background/30 px-2 py-2">
                                  <p className="text-[9px] uppercase tracking-wide text-muted-foreground">Avg MOS</p>
                                  <p className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground">{row.Avg_mos ?? "N/A"}</p>
                                </div>
                              </div>

                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {[row.technology, row.callMode, row.callType, row.callDir].filter(Boolean).map((value, valueIndex) => (
                                  <span key={`${value}-${valueIndex}`} className="rounded-md border border-border/70 bg-muted/50 px-2 py-1 text-[10px] text-foreground">
                                    {value}
                                  </span>
                                ))}
                              </div>

                              <div className="mt-3 flex items-end justify-between gap-3 border-t border-border/50 pt-2">
                                <div className="min-w-0">
                                  {/* Το collection φαίνεται ολόκληρο στην επικεφαλίδα της ομάδας */}
                                  {row.comment && <p className="mt-0.5 line-clamp-2 text-[11px] text-foreground/80">{row.comment}</p>}
                                </div>
                                <time className="shrink-0 font-mono text-[10px] text-muted-foreground">
                                  {formatCallStartTime(row.callStartTimeStamp)}
                                </time>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {isDesktopList && (
                    <div className="overflow-x-auto">
                      {/* Fixed layout: με virtualization μόνο ~30 γραμμές είναι στο DOM, άρα το auto layout
                          άλλαζε πλάτη στηλών στο scroll. Τα πλάτη ορίζονται από το colgroup. */}
                      <table
                        className="w-full text-xs"
                        style={{ tableLayout: "fixed", minWidth: ALL_CALLS_MIN_WIDTH }}
                      >
                        <colgroup>
                          {ALL_CALLS_COLUMN_WIDTHS.map((w, i) => (
                            <col key={i} style={w == null ? undefined : { width: w }} />
                          ))}
                        </colgroup>
                        <thead>
                          <tr className="border-b border-border bg-muted text-left text-[11px] text-muted-foreground uppercase tracking-wide [&>th]:px-1.5 [&>th]:py-1.5 [&>th]:align-bottom [&>th]:font-medium [&>th]:leading-tight">
                            <th>Location</th>
                            <th>SessionId</th>
                            <th title="Technology">Tech</th>
                            <th>Call Mode</th>
                            <th>Call Type</th>
                            <th>Call Dir</th>
                            <th>Status</th>
                            <th>Comment</th>
                            <th className="text-right">Setup Time</th>
                            <th className="text-right">Avg MOS</th>
                            <th>Call Start Time</th>
                            <th className="text-right" title="Call Duration (s)">Call Duration</th>
                            <th>CollectionName</th>
                          </tr>
                        </thead>
                        <tbody>
                          {!callsLoading && filteredAllCallsRows.length === 0 && (
                            <tr>
                              <td colSpan={ALL_CALLS_COLUMN_COUNT} className="px-2 py-6 text-center text-muted-foreground">
                                {allCallsRows.length === 0
                                  ? "Select a collection to load calls."
                                  : allCallsSearch
                                    ? "No rows match your search."
                                    : "No rows match the selected filters."}
                              </td>
                            </tr>
                          )}
                          {allCallsPaddingTop > 0 && (
                            <tr aria-hidden="true"><td colSpan={ALL_CALLS_COLUMN_COUNT} style={{ height: allCallsPaddingTop, padding: 0 }} /></tr>
                          )}
                          {/* Virtualized: μόνο οι ορατές γραμμές (+overscan) υπάρχουν στο DOM. */}
                          {allCallsVirtualizer.getVirtualItems().map((virtualItem) => {
                            const item = allCallsItems[virtualItem.index];
                            if (!item) return null;

                            if (item.kind === "collection") {
                              return (
                                <tr
                                  key={item.key}
                                  data-index={virtualItem.index}
                                  ref={allCallsVirtualizer.measureElement}
                                  className="border-y border-border bg-muted"
                                >
                                  <td colSpan={ALL_CALLS_COLUMN_COUNT} className="px-2 py-2">
                                    <div className="flex items-baseline gap-2 pl-5">
                                      <span className="break-words text-xs font-semibold text-foreground">{item.name}</span>
                                      <span className="shrink-0 text-[11px] text-muted-foreground">{item.count.toLocaleString("en-US")} calls</span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            }

                            if (item.kind === "eof") {
                              return (
                                <tr
                                  key={item.key}
                                  data-index={virtualItem.index}
                                  ref={allCallsVirtualizer.measureElement}
                                  className="border-y border-border bg-muted/40"
                                >
                                  <td colSpan={ALL_CALLS_COLUMN_COUNT} className="px-1.5 py-1.5 text-center text-[10px] font-medium uppercase tracking-[0.18em] text-red-400/90">
                                    End of File
                                  </td>
                                </tr>
                              );
                            }

                            const { row, rowId } = item;
                            return (
                              <tr
                                key={rowId}
                                id={rowId}
                                data-index={virtualItem.index}
                                ref={allCallsVirtualizer.measureElement}
                                className={`border-b border-border/60 ${getAllCallsRowClass(row)} cursor-pointer transition-colors`}
                                onClick={() => {
                                  setLastClickedRowId(rowId);
                                  const record = callRecords.find((c) => c.callId === row.SessionId);
                                  if (record) {
                                    openCallDetail(record);
                                  }
                                }}
                              >
                                <td className="px-1.5 py-1.5 text-foreground">
                                  <div className="flex min-w-0 items-center gap-1">
                                    {lastClickedRowId === rowId ? (
                                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-primary" />
                                    ) : (
                                      <div className="h-3.5 w-3.5 shrink-0" />
                                    )}
                                    <span className="truncate">{row.Location ?? "N/A"}</span>
                                  </div>
                                </td>
                                <td className="truncate px-1.5 py-1.5 font-mono text-foreground">{row.SessionId}</td>
                                <td className="break-words px-1.5 py-1.5 leading-snug text-foreground">{row.technology ?? <Empty />}</td>
                                <td className="break-words px-1.5 py-1.5 leading-snug text-foreground">{row.callMode ?? <Empty />}</td>
                                <td className="break-words px-1.5 py-1.5 leading-snug text-foreground">{row.callType ?? <Empty />}</td>
                                <td className="break-words px-1.5 py-1.5 leading-snug text-foreground">{row.callDir ?? <Empty />}</td>
                                <td className="px-1.5 py-1.5">
                                  {/* Completed = απλό κείμενο· το pill μόνο εκεί που θέλει προσοχή */}
                                  {(() => {
                                    const statusStyle = getAllCallsStatusStyle(row);
                                    const isPlain = statusStyle.className.includes("emerald");
                                    // Το κείμενο είναι πάντα το status της γραμμής (όπως πριν)· το "invalid"
                                    // (isValid = 0) μπαίνει δίπλα, δεν το αντικαθιστά.
                                    const statusText = row.status || statusStyle.label;
                                    // Τα System Release είναι πάντα isValid = 0 — εκεί το "invalid" δεν λέει τίποτα.
                                    const markInvalid = row.isValid === 0 && !isSystemReleaseStatus(row.status);
                                    return isPlain ? (
                                      <span className="text-muted-foreground">{statusText}</span>
                                    ) : (
                                      <span className="inline-flex max-w-full flex-col items-start gap-0.5" title={row.isValid === 0 ? "isValid = 0" : undefined}>
                                        <span className={`inline-flex max-w-full items-center truncate rounded-full border px-2 py-px text-[10px] font-semibold ${statusStyle.className}`}>
                                          {statusText}
                                        </span>
                                        {markInvalid && <span className="pl-2 text-[10px] leading-none text-red-300/90">invalid</span>}
                                      </span>
                                    );
                                  })()}
                                </td>
                                <td className="px-1.5 py-1.5 text-foreground" title={row.comment ?? undefined}>
                                  {row.comment ? <div className="line-clamp-2 break-words leading-snug">{clipComment(row.comment)}</div> : <Empty />}
                                </td>
                                <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-foreground">{fmtFixed2(row.setupTime) ?? <Empty />}</td>
                                <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-foreground">{fmtFixed2(row.Avg_mos) ?? <Empty />}</td>
                                <td className="whitespace-nowrap px-1.5 py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground" title={formatCallStartTime(row.callStartTimeStamp)}>{formatCallStartShort(row.callStartTimeStamp) ?? <Empty />}</td>
                                <td className="px-1.5 py-1.5 text-right font-mono tabular-nums text-foreground">{row.callDuration ?? <Empty />}</td>
                                <td className="px-1.5 py-1.5 text-[10px] leading-snug text-muted-foreground" title={row.CollectionName ?? undefined}>
                                  {row.CollectionName ? <div className="break-words">{withUnderscoreBreaks(row.CollectionName)}</div> : <Empty />}
                                </td>
                              </tr>
                            );
                          })}
                          {allCallsPaddingBottom > 0 && (
                            <tr aria-hidden="true"><td colSpan={ALL_CALLS_COLUMN_COUNT} style={{ height: allCallsPaddingBottom, padding: 0 }} /></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* ── DATA CALLS LIST (distinct sessions) ── */}
              <div className="bg-card border border-border rounded-lg overflow-hidden">
                <div className="px-3 py-3 sm:px-4 sm:py-2.5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-7 w-7 rounded-md bg-primary/10 flex items-center justify-center shrink-0">
                      <Wifi className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-semibold tracking-tight text-foreground">Data Session</h2>
                      {!dataCallsLoading && groupedDataSessions.length > 0 && (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                          {locationTableFilter.length > 0
                            ? `${filteredGroupedDataSessions.length} / ${groupedDataSessions.length}`
                            : groupedDataSessions.length} sessions
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {dataCallsLoading
                        ? "Loading mobile data sessions..."
                        : locationTableFilter.length > 0
                          ? "Filtered by the selected A-side location"
                          : "Performance, technology and test results per session"}
                      {!dataCallsLoading && dataSessionsView === "cycle"
                        ? ` · ${dataSessionCycleCount} cycles · ${DATA_CYCLE_ID_SPAN} SessionIds each`
                        : ""}
                    </p>
                    </div>
                  </div>

                  {/* ── Queries count ανά location (Pass / Fail / Total) ── */}
                  {!dataCallsLoading && dataLocationSummary.length > 0 && (
                    <div className="overflow-x-auto">
                      <StatusCountsTable
                        columns={dataLocationSummary.map((loc) => loc.location)}
                        rows={[
                          { key: "pass", label: "Pass", dotClassName: "bg-emerald-400", toneClassName: "text-emerald-400", bandClassName: "bg-emerald-500/[0.07]", values: dataLocationSummary.map((loc) => loc.pass), total: dataLocationSummaryTotals.pass },
                          { key: "fail", label: "Fail", dotClassName: "bg-red-400", toneClassName: "text-red-400", bandClassName: "bg-red-500/[0.08]", values: dataLocationSummary.map((loc) => loc.fail), total: dataLocationSummaryTotals.fail },
                          { key: "sessions", label: "Sessions", values: dataLocationSummary.map((loc) => loc.sessions), total: dataLocationSummaryTotals.sessions, isTotal: true },
                        ]}
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 items-center gap-0.5 rounded-md border border-border bg-background p-0.5 shrink-0 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => setDataSessionsView("flat")}
                      aria-pressed={dataSessionsView === "flat"}
                      className={`h-7 rounded px-3 text-[11px] transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                        dataSessionsView === "flat"
                          ? "bg-primary/15 text-primary font-semibold"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      Sessions
                    </button>
                    <button
                      type="button"
                      onClick={() => setDataSessionsView("cycle")}
                      aria-pressed={dataSessionsView === "cycle"}
                      className={`h-7 rounded px-3 text-[11px] transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                        dataSessionsView === "cycle"
                          ? "bg-primary/15 text-primary font-semibold"
                          : "text-muted-foreground hover:bg-muted hover:text-foreground"
                      }`}
                    >
                      Group by cycle
                    </button>
                  </div>
                </div>
                {!dataCallsLoading && groupedDataSessions.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                    Select a collection to load data calls.
                  </p>
                ) : !dataCallsLoading && filteredGroupedDataSessions.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                    No data sessions match the selected location filter.
                  </p>
                ) : (
                  <DataSessionsList
                    sessions={filteredGroupedDataSessions}
                    groupByCycle={dataSessionsView === "cycle"}
                    selectedSessionId={selectedDataSessionId}
                    onSelectSession={(id) => {
                      openDataSessionDetail(id);
                    }}
                  />
                )}
              </div>
              </div>
            </div>
            )}

            {callsSubTab === "detail" && (
              selectedCall ? (
                <CallDetail
                  call={selectedCall}
                  database={selectedDatabase}
                  onBack={() => setCallsSubTab("list")}
                  onCommentSaved={handleCommentSaved}
                  onNavigateToCall={(sessionId) => {
                    const record = callRecords.find((c) => String(c.callId) === String(sessionId));
                    if (record) {
                      setSelectedCallId(String(record.callId));
                    } else {
                      toast({
                        title: "Η κλήση δεν βρέθηκε",
                        description: `Το session ${sessionId} δεν υπάρχει στην τρέχουσα λίστα κλήσεων (φίλτρα collection/location).`,
                        variant: "destructive",
                      });
                    }
                  }}
                />
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <Phone className="h-10 w-10 text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">
                    Επιλέξτε μια κλήση από τη λίστα "All Calls" για να δείτε λεπτομέρειες.
                  </p>
                </div>
              )
            )}

            {callsSubTab === "data-detail" && (
              selectedDataSessionId ? (
                <DataSessionDetail
                  sessionId={selectedDataSessionId}
                  tests={selectedDataSessionTests}
                  onBack={() => setCallsSubTab("list")}
                  database={selectedDatabase}
                />
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <Wifi className="h-10 w-10 text-muted-foreground mb-3" />
                  <p className="text-sm text-muted-foreground">
                    Επιλέξτε μια data session από τη λίστα "All Calls" για να δείτε λεπτομέρειες.
                  </p>
                </div>
              )
            )}
          </TabsContent>

          <TabsContent value="map">
            <CallsMap
              calls={filteredCallRecords}
              onSelectCall={(call) => {
                openCallDetail(call);
              }}
              dataSessions={groupedDataSessions}
            />
          </TabsContent>

          <TabsContent value="map2">
            <AntennasMap />
          </TabsContent>

          <TabsContent value="query-map">
            <QueryMap
              databases={databases}
              defaultDatabase={selectedDatabase}
            />
          </TabsContent>

          <TabsContent value="validation">
            <ValidationTab
              databases={databases}
              defaultDatabase={selectedDatabase}
              collectionNames={collectionNames}
              collectionsLoading={collectionsLoading}
              onDatabaseChange={handleDatabaseChange}
            />
          </TabsContent>

          <TabsContent value="historic">
            <HistoricTab />
          </TabsContent>

          <TabsContent value="manual">
            <UserManualTab />
          </TabsContent>

          {sessionUser?.is_admin && (
            <TabsContent value="demo">
              <DemoTab databases={databases} />
            </TabsContent>
          )}

          {sessionUser?.is_admin && (
            <TabsContent value="users">
              <UserManagementTab />
            </TabsContent>
          )}
        </Tabs>
      </main>
    </div>
  );
};

export default Index;
