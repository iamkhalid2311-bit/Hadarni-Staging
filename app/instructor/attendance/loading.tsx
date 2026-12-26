import { PageLoadingSkeleton } from "@/components/ui/loading";

export default function InstructorAttendanceLoading() {
  return <PageLoadingSkeleton variant="attendance" label="جاري تحميل إدارة الجلسات والحضور..." />;
}
