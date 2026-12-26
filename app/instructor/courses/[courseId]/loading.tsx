import { PageLoadingSkeleton } from "@/components/ui/loading";

export default function InstructorCourseDetailLoading() {
  return <PageLoadingSkeleton variant="course-detail" label="جاري تحميل تفاصيل المادة..." />;
}
