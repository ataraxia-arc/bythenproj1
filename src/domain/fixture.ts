import { hmToIso } from "./time.ts";
import type { CoverageDeclaration, DataProvenance, EvidenceDataAdapter, ProviderSnapshot, SourceRecord } from "./types.ts";

function at(hm: string): string {
  const iso = hmToIso(hm);
  if (!iso) throw new Error(`Invalid fixture time ${hm}`);
  return iso;
}

const FICTIONAL =
  "Fictional demonstration record. Not a Centaur post, account, or brokerage execution.";

/**
 * Canonical development fixture from the Phase 0 specification.
 * Outcomes must be derived by the analysis functions, not hardcoded in the UI.
 */
export const FIXTURE_RECORDS: readonly SourceRecord[] = [
  {
    id: "rec-a-0832",
    traderId: "A",
    asset: "BTC",
    direction: "long",
    classification: "explicit_opening",
    publicationTime: at("08:32"),
    reportedEventTime: at("08:32"),
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "Publication time and reported event time coincide."],
  },
  {
    id: "rec-a-0840",
    traderId: "A",
    asset: "BTC",
    direction: "long",
    classification: "second_qualifying_report",
    publicationTime: at("08:40"),
    reportedEventTime: at("08:40"),
    fictional: true,
    sourceUrl: null,
    limitations: [
      FICTIONAL,
      "A repeated qualifying report can preserve the trader if an earlier report is excluded. It does not add a second trader.",
    ],
  },
  {
    id: "rec-b-0846",
    traderId: "B",
    asset: "BTC",
    direction: "long",
    classification: "directional_opinion",
    publicationTime: at("08:46"),
    reportedEventTime: null,
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "No reported event time is present.", "A directional opinion is not an explicit opening."],
  },
  {
    id: "rec-c-0849",
    traderId: "C",
    asset: "BTC",
    direction: "long",
    classification: "inferred_opening",
    publicationTime: at("08:49"),
    reportedEventTime: at("08:49"),
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "An inferred opening is not an explicit opening."],
  },
  {
    id: "rec-d-0856",
    traderId: "D",
    asset: "BTC",
    direction: "long",
    classification: "explicit_opening",
    publicationTime: at("08:56"),
    reportedEventTime: at("08:56"),
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "Publication time and reported event time coincide."],
  },
  {
    id: "rec-d-0858",
    traderId: "D",
    asset: "BTC",
    direction: "long",
    classification: "position_increase",
    publicationTime: at("08:58"),
    reportedEventTime: at("08:58"),
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "A position increase is not a new explicit opening."],
  },
  {
    id: "rec-e-0907",
    traderId: "E",
    asset: "BTC",
    direction: "long",
    classification: "retrospective_explicit_opening",
    publicationTime: at("09:07"),
    reportedEventTime: at("08:52"),
    fictional: true,
    sourceUrl: null,
    limitations: [
      FICTIONAL,
      "Publication time and reported event time differ. Only the publication time can support a cutoff.",
    ],
  },
  {
    id: "rec-f-0911",
    traderId: "F",
    asset: "BTC",
    direction: "long",
    classification: "explicit_opening",
    publicationTime: at("09:11"),
    reportedEventTime: at("09:11"),
    fictional: true,
    sourceUrl: null,
    limitations: [FICTIONAL, "Publication time and reported event time coincide."],
  },
];

export const FIXTURE_COVERAGE: CoverageDeclaration = {
  mode: "fixture",
  assets: ["BTC"],
  directions: ["long"],
  windowStart: at("08:00"),
  windowEnd: at("09:15"),
  statement:
    "The demo fixture covers reported BTC long activity published from 08:00 to 09:15 UTC on 2026-01-15. It does not cover other assets, shorts, or times outside that window.",
};

export const FIXTURE_PROVENANCE: DataProvenance = {
  origin: "fictional-fixture",
  adapterId: "phase0-fixture",
  label: "Demo data",
  statement:
    "Fictional demonstration records. They do not originate from Centaur and are not authenticated brokerage executions.",
};

export const FIXTURE_ASSET_OPTIONS = [
  { id: "BTC", label: "BTC", covered: true },
  { id: "ETH", label: "ETH", covered: false },
] as const;

export const INITIAL_DRAFT = {
  asset: "BTC",
  direction: "long" as const,
  start: "08:00",
  cutoff: "09:00",
  reviewEnd: "09:15",
  countRaw: "3",
};

export function assertFixtureSafe(records: readonly SourceRecord[]): void {
  const ids = new Set<string>();
  for (const record of records) {
    if (record.fictional !== true) {
      throw new Error(`Record ${record.id} is not labeled fictional.`);
    }
    if (record.sourceUrl !== null) {
      throw new Error(`Record ${record.id} includes a source URL. Phase 0 must not invent links.`);
    }
    if (ids.has(record.id)) {
      throw new Error(`Duplicate record id ${record.id}.`);
    }
    ids.add(record.id);
  }
}

/** Engineering fixture. The public client must not import this module. */
export const fixtureAdapter: EvidenceDataAdapter = {
  id: "fixture",
  async load(): Promise<ProviderSnapshot> {
    assertFixtureSafe(FIXTURE_RECORDS);
    return {
      state: "ready",
      mode: "fixture",
      records: FIXTURE_RECORDS,
      coverage: FIXTURE_COVERAGE,
      provenance: FIXTURE_PROVENANCE,
    };
  },
};
