export interface LiveAttendeeItem {
  status: string;
  attendance_source?: string;
  manual_reason?: string | null;
  recorded_at: string;
  students: {
    id: string;
    name: string;
    student_code: string;
    academic_year: string | null;
  } | null;
}

export interface ManualCandidateItem {
  id: string;
  student_code: string;
  name: string;
  academic_year: string | null;
}

function toTimestampMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Deduplicates attendance entries by `students.id` (keeping the newest record if
 * Realtime and polling/manual payloads overlap) and orders newest-first.
 */
export function dedupeAttendeesByStudent(
  rows: readonly LiveAttendeeItem[]
): LiveAttendeeItem[] {
  const byStudent = new Map<string, LiveAttendeeItem>();
  const anonymous: LiveAttendeeItem[] = [];

  for (const row of rows) {
    const stuId = row.students?.id;
    if (!stuId) {
      anonymous.push(row);
      continue;
    }

    const existing = byStudent.get(stuId);
    if (!existing) {
      byStudent.set(stuId, row);
      continue;
    }

    if (toTimestampMs(row.recorded_at) >= toTimestampMs(existing.recorded_at)) {
      byStudent.set(stuId, row);
    }
  }

  return [...byStudent.values(), ...anonymous].sort(
    (a, b) => toTimestampMs(b.recorded_at) - toTimestampMs(a.recorded_at)
  );
}

/**
 * Merges a server-confirmed attendance record returned directly by the database RPC
 * into the current list without speculative placeholders or duplicates.
 */
export function mergeServerConfirmedAttendee(
  prev: readonly LiveAttendeeItem[],
  confirmed: LiveAttendeeItem
): LiveAttendeeItem[] {
  return dedupeAttendeesByStudent([confirmed, ...prev]);
}

/**
 * Ensures older/out-of-order polling snapshots cannot clobber newer client state.
 */
export function shouldApplyAttendanceSnapshot(
  incomingSeq: number,
  latestAppliedSeq: number
): boolean {
  return incomingSeq > latestAppliedSeq;
}

/**
 * Filters eligible manual attendance candidates cleanly in memory with zero extra queries.
 */
export function filterManualCandidates(
  candidates: readonly ManualCandidateItem[],
  searchQuery: string
): ManualCandidateItem[] {
  const q = searchQuery.trim().toLowerCase();
  if (!q) return [...candidates];

  return candidates.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.student_code.toLowerCase().includes(q) ||
      (c.academic_year && c.academic_year.toLowerCase().includes(q))
  );
}
