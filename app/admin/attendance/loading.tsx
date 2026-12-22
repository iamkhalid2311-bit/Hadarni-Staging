import { PageLoadingSkeleton } from "@/components/ui/loading";

export default function AttendanceSessionsLoading() {
  return <PageLoadingSkeleton variant="attendance" label="جاري تحميل إدارة الجلسات..." />;
}
